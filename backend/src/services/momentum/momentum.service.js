const fs = require("node:fs/promises");
const {
  assertIsoDate,
  framePaths,
  parseHHmm,
  toHHmm,
  round,
  SESSION_START_MIN,
  SESSION_END_MIN,
  SESSION_SLOTS,
  httpError,
} = require("../market/marketUtils");
const { loadHistory, spikeOf } = require("./history");
const { loadFlow } = require("../orderflow/orderflow.service");

const OPERATORS = {
  gt: (x, a) => x > a,
  gte: (x, a) => x >= a,
  lt: (x, a) => x < a,
  lte: (x, a) => x <= a,
  eq: (x, a) => x === a,
  between: (x, a, b) => x >= a && x <= b,
};

const FIELDS = [
  "price",
  "priceChg",
  "priceDayPct",
  "priceTrend",
  "rvol",
  "rvolChg",
  "rvolTrend",
  "dayRvol",
  "volume",
  "volChg",
  "volTrend",
  "volDayPct",
  "oi",
  "oiChg",
  "oiTrend",
  "oiDayPct",
  "basis",
  "basisPct",
  "basisChg",
  "basisTrend",
  "depth",
  "oiChgDiff",
  "dayRvolMove",
  "dayRvolTrend",
  "spikeDays",
  "buyPct",
  "buyPctChg",
  "spreadPct",
];

// Trend settings (tune these)
const TREND_STEPS = 12; // maximum pieces the range is split into
const MIN_STEPS = 4; // fewer than this is too early to call a trend
const MIN_WITH = 0.6; // 60% of the moves must be in the trend direction
const PULLBACK = { smooth: 0.35, noisy: 0.6 }; // allowed correction vs net move

const cache = new Map(); // date -> parsed frames

async function loadDay(date) {
  const paths = framePaths(date);
  let meta, text;
  try {
    meta = JSON.parse(await fs.readFile(paths.meta, "utf8"));
    if (cache.get(date)?.meta.built_at === meta.built_at)
      return cache.get(date);
    text = await fs.readFile(paths.ndjson, "utf8");
  } catch {
    throw httpError(404, `No frames for ${date}. Run build-frames first.`);
  }
  const frames = text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const frame = JSON.parse(line);
      return { minute: parseHHmm(frame.t), s: frame.s };
    });
  const day = { meta, frames };
  cache.set(date, day);
  if (cache.size > 3) cache.delete(cache.keys().next().value);
  return day;
}

// Last frame at or before the given minute.
function frameAt(frames, minute) {
  for (let i = frames.length - 1; i >= 0; i--) {
    if (frames[i].minute <= minute) return frames[i];
  }
  return null;
}

const pct = (now, before) =>
  now != null && before ? (now / before - 1) * 100 : null;
const clean = (x) => (x == null || !Number.isFinite(x) ? null : round(x, 2));
const basisPctOf = (s) => (s?.p && s?.f ? ((s.f - s.p) / s.p) * 100 : null);

function buildType(price, oi) {
  if (price == null || oi == null) return null;
  if (Math.abs(price) < 0.1 || Math.abs(oi) < 0.1) return "Neutral";
  if (oi > 0) return price > 0 ? "Long Build-up" : "Short Build-up";
  return price > 0 ? "Short Covering" : "Long Unwinding";
}

// 1 = steadily up, -1 = steadily down, 0 = mixed, null = not enough data
function trendOf(values, maxPullback) {
  if (values.length < MIN_STEPS || values.some((v) => v == null)) return null;
  const change = values[values.length - 1] - values[0];
  const dir = Math.sign(change);
  if (!dir) return 0;

  let best = values[0] * dir;
  let pullback = 0;
  let withIt = 0;
  let against = 0;
  for (let i = 1; i < values.length; i++) {
    const move = (values[i] - values[i - 1]) * dir;
    if (move > 0) withIt++;
    else if (move < 0) against++;
    best = Math.max(best, values[i] * dir);
    pullback = Math.max(pullback, best - values[i] * dir);
  }

  const steady =
    pullback <= Math.abs(change) * maxPullback &&
    withIt / (withIt + against) >= MIN_WITH;
  return steady ? dir : 0;
}

// Day RVOL from the 09:15 candle to the selected minute.
function dayRvolPath(frames, symbol, baseline, end) {
  const length = end - SESSION_START_MIN;
  const steps = Math.min(length, TREND_STEPS);
  const values = Array.from({ length: steps + 1 }, (_, i) => {
    const minute =
      SESSION_START_MIN + (steps ? Math.round((i * length) / steps) : 0);
    const v = frameAt(frames, minute)?.s[symbol]?.v;
    const usual = baseline?.[minute - SESSION_START_MIN];
    return v != null && usual > 0 ? v / usual : null;
  });
  const first = values[0];
  const last = values[values.length - 1];
  return {
    dayRvolFirst: clean(first),
    dayRvolMove: clean(pct(last, first)),
    dayRvolTrend: trendOf(values, PULLBACK.noisy),
  };
}

// Used for historical frames now; live frames can use it later.
// window = null means from market open
function computeRows({ meta, frames }, end, window, history = []) {
  const open = SESSION_START_MIN - 1; // nothing traded yet
  const start = window ? Math.max(end - window, open) : open;
  const length = end - start;
  const steps = Math.min(
    length,
    Math.max(MIN_STEPS, Math.min(TREND_STEPS, Math.floor(length / 3))),
  );
  const marks = Array.from(
    { length: steps + 1 },
    (_, i) => start + Math.round((i * length) / steps),
  );

  const volFrames = marks.map((m) => frameAt(frames, m));
  const valueFrames = marks.map((m) =>
    frameAt(frames, Math.max(m, SESSION_START_MIN)),
  );

  // Previous same-length window, only for "OI vs Prev".
  const prevStart = window ? end - 2 * window : null;
  const prevFrame =
    window && prevStart >= open
      ? frameAt(frames, Math.max(prevStart, SESSION_START_MIN))
      : null;

  return Object.keys(meta.symbols).map((symbol) => {
    const points = valueFrames.map((f) => f?.s[symbol]);
    const now = points[steps] || {};
    const then = points[0] || {};
    const ref = meta.reference?.[symbol] || {};
    const baseline = meta.rvol_baseline?.[symbol];

    // Cumulative values; before 09:15 the volume is zero.
    const cumVol = volFrames.map((f) => f?.s[symbol]?.v ?? 0);
    const cumBase = marks.map((m) =>
      m < SESSION_START_MIN ? 0 : baseline?.[m - SESSION_START_MIN],
    );
    const ratio = (volume, usual) => (usual > 0 ? volume / usual : null);

    const volRates = []; // volume per minute in each piece
    const rvols = []; // RVOL in each piece
    for (let i = 1; i <= steps; i++) {
      const vol = cumVol[i] - cumVol[i - 1];
      volRates.push(vol / (marks[i] - marks[i - 1]));
      rvols.push(ratio(vol, cumBase[i] - cumBase[i - 1]));
    }

    const hasVol = now.v != null;
    const volume = hasVol ? cumVol[steps] - cumVol[0] : null;
    const priceChg = pct(now.p, then.p);
    const oiChg = pct(now.oi, then.oi);
    const basisPct = basisPctOf(now);
    const basisBefore = basisPctOf(then);

    const prevOiChg = pct(then.oi, prevFrame?.s[symbol]?.oi);

    return {
      symbol,
      ...dayRvolPath(frames, symbol, baseline, end),
      ...spikeOf(history, frames, symbol, baseline, end),
      oiChgDiff: clean(
        oiChg != null && prevOiChg != null ? oiChg - prevOiChg : null,
      ),
      price: now.p ?? null,
      priceChg: clean(priceChg),
      priceDayPct: clean(pct(now.p, ref.p)),
      priceTrend: trendOf(
        points.map((s) => s?.p ?? null),
        PULLBACK.smooth,
      ),
      rvol: clean(hasVol ? ratio(volume, cumBase[steps] - cumBase[0]) : null),
      rvolChg: clean(pct(rvols[steps - 1], rvols[0])),
      rvolTrend: hasVol ? trendOf(rvols, PULLBACK.noisy) : null,
      dayRvol: clean(
        hasVol ? ratio(now.v, baseline?.[end - SESSION_START_MIN]) : null,
      ),
      volume,
      volChg: clean(hasVol ? pct(volRates[steps - 1], volRates[0]) : null),
      volTrend: hasVol ? trendOf(volRates, PULLBACK.noisy) : null,
      volDayPct: clean(pct(now.v, ref.v)),
      oi: now.oi ?? null,
      oiChg: clean(oiChg),
      oiTrend: trendOf(
        points.map((s) => s?.oi ?? null),
        PULLBACK.smooth,
      ),
      oiDayPct: clean(pct(now.oi, ref.oi)),
      basis: clean(now.f && now.p ? now.f - now.p : null),
      basisPct: clean(basisPct),
      basisChg: clean(
        basisPct != null && basisBefore != null ? basisPct - basisBefore : null,
      ),
      basisTrend: trendOf(points.map(basisPctOf), PULLBACK.smooth),
      depth: null, // needs live order book data
      build: buildType(priceChg, oiChg),
    };
  });
}

// "gt:2" or "between:1:3"
function parseFilters(query) {
  const filters = [];
  for (const field of FIELDS) {
    if (query[field] === undefined) continue;
    for (const condition of [].concat(query[field])) {
      const [op, ...raw] = String(condition).split(":");
      const values = raw.map(Number);
      const needed = op === "between" ? 2 : 1;
      if (
        !Object.hasOwn(OPERATORS, op) ||
        raw.length !== needed ||
        raw.some((v) => v.trim() === "") ||
        !values.every(Number.isFinite)
      ) {
        throw httpError(
          400,
          `Bad filter ${field}=${condition}. Example: ${field}=gt:2`,
        );
      }
      filters.push({ field, test: OPERATORS[op], values });
    }
  }
  return filters;
}

// loose=rvolChg:gt:100 - does not remove rows, only ranks matches higher
function parseLoose(query) {
  return [].concat(query.loose || []).flatMap((item) => {
    const [field, ...condition] = String(item).split(":");
    if (!FIELDS.includes(field))
      throw httpError(400, `Bad loose filter ${item}`);
    return parseFilters({ [field]: condition.join(":") });
  });
}

const passes = (row, { field, test, values }) =>
  row[field] != null && test(row[field], ...values);

async function getMomentum(date, query = {}) {
  assertIsoDate(date);

  // No window = from 09:15 to the selected time.
  const window = query.window ? Number(query.window) : null;
  if (
    window !== null &&
    (!Number.isInteger(window) || window < 5 || window > SESSION_SLOTS)
  ) {
    throw httpError(
      400,
      `window must be a whole number from 5 to ${SESSION_SLOTS}`,
    );
  }

  const sort = query.sort || "symbol";
  if (![...FIELDS, "symbol"].includes(sort))
    throw httpError(400, `Cannot sort by ${sort}`);
  const direction =
    query.order === "asc" || (!query.order && sort === "symbol") ? 1 : -1;
  const filters = parseFilters(query);

  const loose = parseLoose(query);

  const day = await loadDay(date);
  if (
    day.frames.some((f) => Object.values(f.s).some((s) => s.f != null)) ===
    false
  ) {
    throw httpError(
      409,
      `Frames for ${date} have no futures price. Run build-frames again.`,
    );
  }

  let end = SESSION_END_MIN;
  if (query.time) {
    if (!/^\d{2}:\d{2}$/.test(query.time))
      throw httpError(400, "time must be HH:mm");
    end = parseHHmm(query.time) - 1; // 11:00 means up to the 10:59 candle
  }
  end = Math.min(end, day.frames[day.frames.length - 1].minute);
  if (end < SESSION_START_MIN)
    throw httpError(400, "time is before market open");

  const history = await loadHistory(date);
  const all = computeRows(day, end, window, history);
  const flowOf = await loadFlow(date, end, window);
  all.forEach((row) => Object.assign(row, flowOf(row.symbol)));
  const rows = all.filter((row) => filters.every((c) => passes(row, c)));
  rows.forEach((row) => {
    row.looseMatched = loose.filter((c) => passes(row, c)).length;
    row.looseTotal = loose.length;
  });

  // Missing values always go to the bottom.
  rows.sort((a, b) => {
    // Loose matches first, unless a column header was clicked (looseFirst=0).
    if (query.looseFirst !== "0" && a.looseMatched !== b.looseMatched)
      return b.looseMatched - a.looseMatched;
    const x = a[sort];
    const y = b[sort];
    if (x == null || y == null) return (x == null) - (y == null);
    return sort === "symbol"
      ? direction * x.localeCompare(y)
      : direction * (x - y);
  });

  return {
    date,
    from: toHHmm(
      window
        ? Math.max(end - window + 1, SESSION_START_MIN)
        : SESSION_START_MIN,
    ),
    time: toHHmm(end + 1),
    window,
    rvol_sessions: day.meta.rvol_sessions?.length || 0,
    total: all.length,
    count: rows.length,
    rows,
  };
}

module.exports = { getMomentum, computeRows };
