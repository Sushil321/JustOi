const fs = require("node:fs/promises");
const path = require("node:path");
const env = require("../../config/env");
const upstox = require("../../clients/upstox.client");
const { groupsFor } = require("../../config/peerGroups");
const { loadNseInstruments, buildEquityKeyMap } = require("../monthlyMaster/upstoxInstrument.service");
const { toCandleObjects } = require("../common/candle.schema");
const { mapWithConcurrency } = require("../../utils/concurrencyUtils");
const { assertIsoDate, framePaths, parseHHmm, httpError } = require("../market/marketUtils");
const { judge } = require("./peerTrend");

const TOP_COUNT = 20; // size of top gainers / losers

const root = path.resolve(env.dataDir);
const todayIst = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const readJson = async (file) => JSON.parse(await fs.readFile(file, "utf8").catch(() => "null"));

// Keep results in memory. A failed load is forgotten so it can be retried.
const memory = new Map();
function remember(key, load, maxAge = Infinity) {
  const hit = memory.get(key);
  if (hit && Date.now() - hit.at < maxAge) return hit.value;
  if (memory.size > 2000) memory.clear();
  const value = load();
  memory.set(key, { at: Date.now(), value });
  value.catch(() => memory.delete(key));
  return value;
}

async function fetchCandles(url) {
  const body = await upstox.get(url);
  return toCandleObjects(body.data?.candles || []);
}

async function saved(file, load) {
  const old = await readJson(file);
  if (old?.length) return old;
  const candles = await load();
  if (candles.length) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(candles));
  }
  return candles;
}

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// 1-minute candles with their IST minute, in time order (plain arithmetic: fast).
function prepare(list) {
  return list
    .map((c) => {
      const stamp = Date.parse(c.time);
      return { ...c, stamp, minute: Math.floor((stamp + 19800000) / 60000) % 1440 };
    })
    .sort((a, b) => a.stamp - b.stamp);
}

// 5-minute candles from 09:15 to 15:15.
function fiveMinute(minutes) {
  const bars = [];
  for (const c of minutes) {
    if (c.minute < 555 || c.minute >= 915) continue;
    const start = 555 + Math.floor((c.minute - 555) / 5) * 5;
    const bar = bars.at(-1);
    if (bar?.start !== start) {
      bars.push({
        start,
        end: start + 5,
        startTime: hhmm(start),
        endTime: hhmm(start + 5),
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
      });
    } else {
      bar.high = Math.max(bar.high, Number(c.high));
      bar.low = Math.min(bar.low, Number(c.low));
      bar.close = Number(c.close);
    }
  }
  return bars;
}

const candleUrl = (key) => `/v3/historical-candle/${encodeURIComponent(key)}/minutes/1`;

// Previous session, used for the average candle size. Never changes.
function previousBars(symbol, key, date) {
  return remember(`prev|${date}|${symbol}`, async () => {
    const back = (n) => new Date(Date.parse(date) - n * 86400000).toISOString().slice(0, 10);
    const file = path.join(root, "peers", date, `${symbol}.prev.json`);
    const older = await saved(file, () => fetchCandles(`${candleUrl(key)}/${back(1)}/${back(10)}`));
    const all = prepare(older);
    const lastDay = all.at(-1)?.time.slice(0, 10);
    return fiveMinute(all.filter((c) => c.time.startsWith(lastDay))).slice(-14);
  });
}

// Selected day. Live data is refreshed every 30 seconds.
function dayCandles(symbol, key, date) {
  const isLive = date === todayIst();
  return remember(
    `day|${date}|${symbol}`,
    async () => {
      let list;
      if (isLive) {
        list = await fetchCandles(`/v3/historical-candle/intraday/${encodeURIComponent(key)}/minutes/1`);
      } else {
        const doc = await readJson(path.join(root, "historical", date.slice(0, 7), date, `${symbol}.json`));
        list = doc?.equity?.candles?.length
          ? doc.equity.candles
          : await saved(path.join(root, "peers", date, `${symbol}.json`), () => fetchCandles(`${candleUrl(key)}/${date}/${date}`));
      }
      if (!list.length) throw new Error("no candles");
      const minutes = prepare(list);
      return { minutes, bars: fiveMinute(minutes) };
    },
    isLive ? 30000 : Infinity,
  );
}

function instrumentKeys(month) {
  return remember(`keys|${month}`, async () => buildEquityKeyMap(await loadNseInstruments(month)), 3600000);
}

// The frames file is large, so read and parse it only when it changes.
async function dayFrames(date) {
  const paths = framePaths(date);
  const { mtimeMs } = await fs.stat(paths.ndjson);
  return remember(`frames|${date}|${mtimeMs}`, async () => {
    const meta = JSON.parse(await fs.readFile(paths.meta, "utf8"));
    const text = await fs.readFile(paths.ndjson, "utf8");
    return { meta, frames: text.trim().split("\n").map(JSON.parse) };
  });
}

// Top gainers / losers among F&O stocks at that time.
async function topMovers(date, time) {
  const out = { gainers: new Set(), losers: new Set() };
  try {
    const { meta, frames } = await dayFrames(date);
    const end = parseHHmm(time) - 1;
    const frame = frames.filter((l) => parseHHmm(l.t) <= end).at(-1);
    const ranked = Object.entries(frame.s)
      .filter(([sym, x]) => x.p && meta.reference?.[sym]?.p)
      .map(([sym, x]) => [sym, x.p / meta.reference[sym].p - 1])
      .sort((a, b) => b[1] - a[1]);
    ranked.slice(0, TOP_COUNT).filter((r) => r[1] > 0).forEach((r) => out.gainers.add(r[0]));
    ranked.slice(-TOP_COUNT).filter((r) => r[1] < 0).forEach((r) => out.losers.add(r[0]));
  } catch {
    // no frames for this date: show peers without the tags
  }
  return out;
}

async function getPeerStrength(symbol, date, time) {
  assertIsoDate(date);
  if (!/^\d{2}:\d{2}$/.test(time || "")) throw httpError(400, "time must be HH:mm");
  if (time < "09:20") throw httpError(400, "Wait for the first 5-minute candle (09:20)");
  const groups = groupsFor(symbol);
  if (!groups.length) throw httpError(404, `No peer group for ${symbol}. Add it in peerGroups.js`);

  const started = Date.now();
  const [keys, movers] = await Promise.all([instrumentKeys(date.slice(0, 7)), topMovers(date, time)]);
  const now = parseHHmm(time);
  const names = [...new Set([symbol, ...groups.flatMap((g) => [...g.close, ...g.related])])];
  const info = new Map();

  await mapWithConcurrency(names, 8, async (name) => {
    const tag = movers.gainers.has(name) ? "Top gainer" : movers.losers.has(name) ? "Top loser" : "";
    try {
      if (!keys.has(name)) throw new Error("symbol not found");
      const key = keys.get(name);
      const [older, today] = await Promise.all([
        previousBars(name, key, date),
        dayCandles(name, key, date),
      ]);
      const bars = today.bars.filter((b) => b.end <= now);
      if (!bars.length) throw new Error("no candles");
      const sample = [...older, ...bars].slice(-14);
      const average = sample.reduce((sum, c) => sum + c.high - c.low, 0) / sample.length;
      // 1-minute candles of the 5-minute candle that is still forming.
      const from = bars.at(-1).end;
      const minutes = today.minutes.filter((c) => c.minute >= from && c.minute < now);

      info.set(name, { symbol: name, tag, ...judge(bars, minutes, average) });
    } catch (error) {
      info.set(name, { symbol: name, tag, direction: null, setup: `No data (${error.message})` });
    }
  });
  console.log(`peers ${symbol} ${time}: ${Date.now() - started} ms`);

  const own = info.get(symbol);
  const trending = own.direction === "bullish" || own.direction === "bearish";
  const side = (list) => {
    const rows = list.map((name) => {
      const row = info.get(name);
      return { ...row, score: trending && row.direction ? Number(row.direction === own.direction) : null };
    });
    const valid = rows.filter((r) => r.direction);
    return { agree: trending ? valid.filter((r) => r.score).length : null, total: valid.length, rows };
  };

  let result = groups.map((g) => {
    const close = side(g.close);
// Count the clicked stock too. It always agrees with its own direction.
if (trending) {
  close.agree += 1;
  close.total += 1;
}
    const half = (set) => close.rows.length && close.rows.filter((r) => set.has(r.symbol)).length * 2 >= close.rows.length;
    const badge = half(movers.gainers) ? "Peers in top gainers" : half(movers.losers) ? "Peers in top losers" : "";
    return { name: g.name, badge, close, related: side(g.related) };
  });
  // Strongest agreeing group first; a neutral stock shows one group only.
  const ratio = (g) => (g.close.total ? g.close.agree / g.close.total : 0);
  result = trending ? result.sort((a, b) => ratio(b) - ratio(a)) : result.slice(0, 1);

  return { ...own, date, time, groups: result };
}

module.exports = { getPeerStrength };