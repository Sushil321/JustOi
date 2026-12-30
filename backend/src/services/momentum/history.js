// Spike = today's highest Day RVOL so far, compared with each previous day's highest.
// Day RVOL = volume since 09:15 / usual volume by the same minute.
const fs = require("node:fs/promises");
const {
  framePaths,
  parseHHmm,
  toHHmm,
  round,
  SESSION_START_MIN,
  SESSION_SLOTS,
} = require("../market/marketUtils");

const MIN_SESSIONS = 5; // a day's own average needs at least this many sessions
const cache = new Map(); // ndjson file -> { stamp, day }

// Highest Day RVOL in a list of [slot, cumulative volume] points.
function highest(points, baseline) {
  let peak = null;
  let slot = null;
  for (const [i, volume] of points) {
    const usual = baseline?.[i];
    if (!(usual > 0)) continue;
    const rvol = volume / usual;
    if (peak === null || rvol > peak) {
      peak = rvol;
      slot = i;
    }
  }
  return { peak, slot };
}

// One previous day: each symbol's highest RVOL against that day's own average.
async function loadPreviousDay(date) {
  const paths = framePaths(date);
  const [frames, built] = await Promise.all([fs.stat(paths.ndjson), fs.stat(paths.meta)]);
  const stamp = `${frames.mtimeMs}|${built.mtimeMs}`;
  if (cache.get(paths.ndjson)?.stamp === stamp) return cache.get(paths.ndjson).day;

  const meta = JSON.parse(await fs.readFile(paths.meta, "utf8"));
  const points = new Map(); // symbol -> [[slot, cumulative volume]]
  for (const line of (await fs.readFile(paths.ndjson, "utf8")).split("\n")) {
    if (!line.trim()) continue;
    const frame = JSON.parse(line);
    const slot = parseHHmm(frame.t) - SESSION_START_MIN;
    if (slot < 0 || slot >= SESSION_SLOTS) continue;
    for (const [symbol, state] of Object.entries(frame.s || {})) {
      if (state.v == null) continue;
      if (!points.has(symbol)) points.set(symbol, []);
      points.get(symbol).push([slot, Number(state.v)]);
    }
  }

  const enough = (meta.rvol_sessions?.length || 0) >= MIN_SESSIONS;
  const day = new Map();
  for (const [symbol, list] of points) {
    const { peak } = enough ? highest(list, meta.rvol_baseline?.[symbol]) : { peak: null };
    // Without its own average, keep the volumes and use today's average later.
    day.set(symbol, peak === null ? { points: list } : { peak });
  }
  cache.set(paths.ndjson, { stamp, day });
  return day;
}

// Every built day before the date, newest first.
async function loadHistory(date) {
  const names = await fs.readdir(framePaths(date).framesDir).catch(() => []);
  const dates = names
    .filter((n) => /^\d{4}-\d{2}-\d{2}\.meta\.json$/.test(n))
    .map((n) => n.slice(0, 10))
    .filter((d) => d < date)
    .sort()
    .reverse();
  const days = [];
  for (const d of dates) days.push(await loadPreviousDay(d));
  return days;
}

// spikeDays = how many previous days in a row had a lower high than today.
function spikeOf(history, frames, symbol, baseline, end) {
  const empty = { spikeDays: null, spikeAvailable: 0, peakRvol: null, peakTime: null };
  if (!baseline) return empty;

  // Today's high up to the selected minute. It stays until a higher one appears.
  const today = [];
  for (const frame of frames) {
    const v = frame.s[symbol]?.v;
    if (frame.minute < SESSION_START_MIN || frame.minute > end || v == null) continue;
    today.push([frame.minute - SESSION_START_MIN, v]);
  }
  const { peak, slot } = highest(today, baseline);
  if (peak === null) return empty;

  const earlier = history
    .filter((day) => day.has(symbol))
    .map((day) => {
      const d = day.get(symbol);
      return d.peak ?? highest(d.points, baseline).peak;
    })
    .filter((p) => p !== null);
  const firstHigher = earlier.findIndex((p) => p >= peak);

  return {
    spikeDays: !earlier.length ? null : firstHigher < 0 ? earlier.length : firstHigher,
    spikeAvailable: earlier.length,
    peakRvol: round(peak, 2),
    peakTime: toHHmm(SESSION_START_MIN + slot),
  };
}

module.exports = { loadHistory, spikeOf };