const fs = require("node:fs/promises");
const {
  assertIsoDate,
  framePaths,
  parseHHmm,
  httpError,
  SESSION_START_MIN,
} = require("./marketUtils");
const {
  buildRow,
  parseFilters,
  parseSort,
  applyFilters,
  sortRows,
  countBuilds,
} = require("./marketMetrics");

const { membersOn } = require("../universe/nifty50.service");

const cache = new Map();
const CACHE_LIMIT = 3;

async function loadDay(date) {
  assertIsoDate(date);
  const p = framePaths(date);

  let stat;
  try {
    stat = await fs.stat(p.ndjson);
  } catch {
    throw httpError(
      404,
      `Frames not built for ${date}. Run POST /api/market/build-frames first.`,
    );
  }

  const cached = cache.get(date);
  if (cached && cached.mtimeMs === stat.mtimeMs) return cached;

  const text = await fs.readFile(p.ndjson, "utf8");
  const frames = text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const f = JSON.parse(line);
      return { t: f.t, m: parseHHmm(f.t), s: f.s };
    });

  const meta = JSON.parse(await fs.readFile(p.meta, "utf8"));

  const entry = { mtimeMs: stat.mtimeMs, frames, meta };
  cache.delete(date);
  cache.set(date, entry);
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);

  return entry;
}

// Index of the last frame whose minute is <= target, or -1
function lastFrameAtOrBefore(frames, targetMinute) {
  let lo = 0;
  let hi = frames.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].m <= targetMinute) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return idx;
}

async function getTimeline(date) {
  const { frames, meta } = await loadDay(date);
  return {
    date,
    frame_count: frames.length,
    first_time: frames[0]?.t ?? null,
    last_time: frames[frames.length - 1]?.t ?? null,
    minutes: frames.map((f) => f.t),
    symbol_count: meta.symbol_count,
    previous_session: meta.previous_session,
    rvol_sessions: meta.rvol_sessions,
    skipped: meta.skipped,
  };
}

async function getSnapshot(date, query = {}) {
  const { frames, meta } = await loadDay(date);

  const requestedMinute = query.time ? parseHHmm(query.time) : Infinity;
  const filters = parseFilters(query.filters, query.build);
  const { field: sortField, order } = parseSort(query.sort, query.order);
  const search = query.search ? String(query.search).trim().toUpperCase() : "";
  const limit = query.limit ? Math.max(1, Number(query.limit)) : null;

  const idx = lastFrameAtOrBefore(frames, requestedMinute);
  if (idx === -1) {
    return {
      date,
      time: null,
      requested_time: query.time ?? null,
      counts: countBuilds([]),
      total: 0,
      rows: [],
    };
  }

  const frame = frames[idx];
  const slot = frame.m - SESSION_START_MIN;

  const all = Object.entries(frame.s).map(([symbol, state]) =>
    buildRow({
      symbol,
      state,
      ref: meta.reference?.[symbol] ?? null,
      rvolBase: meta.rvol_baseline?.[symbol]?.[slot] ?? null,
      info: meta.symbols?.[symbol] ?? null,
    }),
  );

  let list = all;
if (query.universe === "nifty50") {
  const set = membersOn(date);
  list = all.filter((r) => set.has(r.symbol))
    .map((r) => ({ ...r, oi: null, oi_change_pct: null, build: null }));
}

const counts = countBuilds(list);        // list, not all

let rows = list.filter(                  // list, not all
  (r) => (!search || r.symbol.includes(search)) && applyFilters(r, filters)
);
  sortRows(rows, sortField, order);

  const total = rows.length;
  if (limit) rows = rows.slice(0, limit);

  return {
    date,
    time: frame.t,
    requested_time: query.time ?? null,
    previous_session: meta.previous_session,
    counts,
    total,
    rows,
  };
}

module.exports = { getTimeline, getSnapshot };
