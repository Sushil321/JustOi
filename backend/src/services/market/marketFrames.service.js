const env = require("../../config/env");
const fs = require("node:fs/promises");
const path = require("node:path");

const {
  assertIsoDate,
  framePaths,
  istMinuteOfDay,
  toHHmm,
  parseHHmm,
  round,
  SESSION_START_MIN,
  SESSION_END_MIN,
  SESSION_SLOTS,
  RVOL_LOOKBACK,
  httpError,
} = require("./marketUtils");

const SKIP_FILES = new Set([
  "status.json",
  "daily_stock_list.json",
  "excluded_stocks.json",
  "excluded_ban_stocks.json",
  "download_summary.json",
]);

const HISTORICAL_ROOT = path.resolve(env.dataDir, "historical");

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function writeAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, data, "utf8");
  await fs.rename(tmp, file);
}

// Earlier dates that already have frame metadata.
async function listSessionDates(framesDir, beforeDate) {
  let names;
  try {
    names = await fs.readdir(framesDir);
  } catch {
    return [];
  }

  return names
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.meta\.json$/.test(name))
    .map((name) => name.slice(0, 10))
    .filter((date) => date < beforeDate)
    .sort()
    .reverse();
}

// Cumulative volume curves from one previous session.
async function readSessionCurves(file) {
  const contents = await fs.readFile(file, "utf8");
  const curves = new Map();

  for (const line of contents.split("\n")) {
    if (!line.trim()) continue;

    const frame = JSON.parse(line);
    const slot = parseHHmm(frame.t) - SESSION_START_MIN;
    if (slot < 0 || slot >= SESSION_SLOTS) continue;

    for (const [symbol, state] of Object.entries(frame.s || {})) {
      let curve = curves.get(symbol);
      if (!curve) {
        curve = new Float64Array(SESSION_SLOTS).fill(NaN);
        curves.set(symbol, curve);
      }
      curve[slot] = Number(state.v) || 0;
    }
  }

  // Carry the last cumulative volume across missing minutes.
  for (const curve of curves.values()) {
    let last = 0;
    for (let i = 0; i < SESSION_SLOTS; i++) {
      if (Number.isNaN(curve[i])) curve[i] = last;
      else last = curve[i];
    }
  }

  return curves;
}

// Average cumulative volume at each minute over previous sessions.
async function computeRvolBaseline(dates, symbolsWanted) {
  const sums = new Map();
  const counts = new Map();

  for (const date of dates) {
    const curves = await readSessionCurves(framePaths(date).ndjson);

    for (const [symbol, curve] of curves) {
      if (!symbolsWanted.has(symbol)) continue;

      if (!sums.has(symbol)) {
        sums.set(symbol, new Float64Array(SESSION_SLOTS));
        counts.set(symbol, 0);
      }

      const acc = sums.get(symbol);
      for (let i = 0; i < SESSION_SLOTS; i++) acc[i] += curve[i];
      counts.set(symbol, counts.get(symbol) + 1);
    }
  }

  const baseline = {};
  for (const [symbol, acc] of sums) {
    const n = counts.get(symbol);
    baseline[symbol] = Array.from(acc, (value) => round(value / n, 2));
  }

  return baseline;
}

// Most recent earlier downloaded session.
async function findPreviousDownloadedDay(date) {
  let months;
  try {
    months = await fs.readdir(HISTORICAL_ROOT);
  } catch {
    return null;
  }

  const days = [];
  for (const month of months) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue;

    const names = await fs
      .readdir(path.join(HISTORICAL_ROOT, month))
      .catch(() => []);
    for (const name of names) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(name) && name < date) days.push(name);
    }
  }

  days.sort().reverse();

  for (const day of days) {
    const summary = path.join(
      HISTORICAL_ROOT,
      day.slice(0, 7),
      day,
      "download_summary.json",
    );
    if (await exists(summary)) return day;
  }

  return null;
}

function lastSessionCandles(candles) {
  return (candles || []).filter((candle) => {
    const minute = istMinuteOfDay(candle.time);
    return (
      minute != null && minute >= SESSION_START_MIN && minute <= SESSION_END_MIN
    );
  });
}

// p = previous equity close, v = previous equity volume,
// oi = previous futures OI, expiry = previous contract expiry
async function loadPreviousReference(previousDate) {
  const out = new Map();
  if (!previousDate) return out;

  const dir = path.join(
    HISTORICAL_ROOT,
    previousDate.slice(0, 7),
    previousDate,
  );
  const files = await fs.readdir(dir).catch(() => []);

  for (const name of files) {
    if (!name.endsWith(".json") || SKIP_FILES.has(name)) continue;

    let doc;
    try {
      doc = await readJson(path.join(dir, name));
    } catch {
      continue;
    }

    const equity = lastSessionCandles(doc.equity?.candles);
    const futures = lastSessionCandles(doc.futures?.candles);
    if (!equity.length && !futures.length) continue;

    const lastEquity = equity[equity.length - 1];
    const lastFuture = futures[futures.length - 1];

    out.set(doc.symbol, {
      p: lastEquity ? Number(lastEquity.close) : null,
      v: equity.reduce((sum, candle) => sum + (Number(candle.volume) || 0), 0),
      oi: lastFuture && lastFuture.oi != null ? Number(lastFuture.oi) : null,
      expiry: doc.expiry_date || null,
    });
  }

  return out;
}

// Minute-indexed map: equity holds close and volume, futures holds OI.
function makeMinuteMap(candles, includeOi = false) {
  const map = new Map();

  for (const candle of candles || []) {
    const minute = istMinuteOfDay(candle.time);
    if (
      minute == null ||
      minute < SESSION_START_MIN ||
      minute > SESSION_END_MIN
    )
      continue;

    const current = map.get(minute) || {};
    if (includeOi) {
      current.close = Number(candle.close); // new: futures price
      current.oi = candle.oi == null ? null : Number(candle.oi); // keep this
    } else {
      current.close = Number(candle.close);
      current.volume = Number(candle.volume) || 0;
    }
    map.set(minute, current);
  }

  return map;
}

async function buildFrames(date) {
  assertIsoDate(date);
  const paths = framePaths(date);

  let files;
  try {
    files = await fs.readdir(paths.historicalDir);
  } catch {
    throw httpError(
      404,
      `No downloaded data for ${date}. Run download-day first.`,
    );
  }

  const stockFiles = files.filter(
    (file) => file.endsWith(".json") && !SKIP_FILES.has(file),
  );

  const bySymbol = new Map();
  const skipped = [];
  const allMinutes = new Set();

  for (const file of stockFiles) {
    let doc;
    try {
      doc = await readJson(path.join(paths.historicalDir, file));
    } catch {
      skipped.push({ symbol: file, reason: "unreadable_json" });
      continue;
    }

    const symbol = doc.symbol;
    const equityCandles = doc.equity?.candles || [];
    const futuresCandles = doc.futures?.candles || [];

    if (!symbol || !equityCandles.length) {
      skipped.push({
        symbol: symbol || file,
        reason: "missing_equity_candles",
      });
      continue;
    }
    if (!futuresCandles.length) {
      skipped.push({ symbol, reason: "missing_futures_candles" });
      continue;
    }

    const equityByMinute = makeMinuteMap(equityCandles, false);
    const futuresByMinute = makeMinuteMap(futuresCandles, true);

    for (const minute of equityByMinute.keys()) allMinutes.add(minute);
    for (const minute of futuresByMinute.keys()) allMinutes.add(minute);

    bySymbol.set(symbol, {
      futuresKey: doc.futures_key || null,
      expiryDate: doc.expiry_date || null,
      equityByMinute,
      futuresByMinute,
    });
  }

  if (!bySymbol.size) {
    throw httpError(
      422,
      `No usable equity + futures candles for ${date}. Check daily JSON files.`,
    );
  }

  const sortedMinutes = [...allMinutes].sort((a, b) => a - b);
  const state = new Map();
  const lines = [];

  // Merge equity and futures data by IST minute.
  for (const minute of sortedMinutes) {
    const stocks = {};

    for (const [symbol, data] of bySymbol) {
      const equityCandle = data.equityByMinute.get(minute);
      const futuresCandle = data.futuresByMinute.get(minute);
      const previous = state.get(symbol) || { p: null, oi: null, v: 0 };
      const next = { ...previous };

      if (equityCandle) {
        next.p = equityCandle.close;
        next.v = previous.v + (equityCandle.volume || 0);
      }

      if (
        futuresCandle &&
        futuresCandle.oi != null &&
        Number.isFinite(futuresCandle.oi)
      ) {
        next.oi = futuresCandle.oi;
      }

      if (futuresCandle && Number.isFinite(futuresCandle.close))
        next.f = futuresCandle.close;
      state.set(symbol, next);
      if (next.p != null || next.oi != null) stocks[symbol] = next;
    }

    lines.push(JSON.stringify({ t: toHHmm(minute), s: stocks }));
  }

  const previousDate = await findPreviousDownloadedDay(date);
  const previousBySymbol = await loadPreviousReference(previousDate);
  const frameDates = await listSessionDates(paths.framesDir, date);
  const rvolDates = frameDates.slice(0, RVOL_LOOKBACK);
  const rvolBaseline = await computeRvolBaseline(
    rvolDates,
    new Set(bySymbol.keys()),
  );

  const reference = {};
  const symbols = {};

  for (const [symbol, data] of bySymbol) {
    const previous = previousBySymbol.get(symbol);

    // Compare by expiry: a contract's Upstox key changes once it expires.
    const sameContract =
      !!previous?.expiry && previous.expiry === data.expiryDate;

    if (previous) {
      reference[symbol] = {
        p: previous.p,
        v: previous.v,
        oi: sameContract ? previous.oi : null,
      };
    }

    symbols[symbol] = {
      futures_key: data.futuresKey,
      expiry_date: data.expiryDate,
      reference_status: !previous
        ? "missing"
        : sameContract
          ? "previous_session_same_contract"
          : "previous_session_contract_changed",
      oi_reference_status: !previous
        ? "missing"
        : sameContract && previous.oi != null
          ? "valid_same_contract"
          : "unavailable_contract_roll_or_missing_oi",
    };
  }

  const meta = {
    schema_version: 2,
    date,
    built_at: new Date().toISOString(),
    first_time: toHHmm(sortedMinutes[0]),
    last_time: toHHmm(sortedMinutes[sortedMinutes.length - 1]),
    frame_count: lines.length,
    symbol_count: Object.keys(symbols).length,
    previous_session: previousDate,
    rvol_sessions: rvolDates,
    rvol_lookback: RVOL_LOOKBACK,
    skipped,
    symbols,
    reference,
    rvol_baseline: rvolBaseline,
    data_sources: {
      price: "equity candles",
      volume: "equity candles",
      open_interest: "exact-expiry futures candles",
    },
  };

  await fs.mkdir(paths.framesDir, { recursive: true });
  await writeAtomic(paths.ndjson, `${lines.join("\n")}\n`);
  await writeAtomic(paths.meta, JSON.stringify(meta));

  return {
    date,
    frame_count: meta.frame_count,
    symbol_count: meta.symbol_count,
    first_time: meta.first_time,
    last_time: meta.last_time,
    previous_session: previousDate,
    rvol_sessions: rvolDates.length,
    reference_available: Object.keys(reference).length,
    skipped,
  };
}

module.exports = { buildFrames, computeRvolBaseline, listSessionDates };
