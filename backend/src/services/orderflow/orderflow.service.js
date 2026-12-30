// Records buy/sell volume and bid-ask spread from the live feed, and reads it back.
const fsSync = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const env = require("../../config/env");
const {
  toHHmm, parseHHmm, round, istMinuteOfDay, SESSION_START_MIN, SESSION_END_MIN,
} = require("../market/marketUtils");

const DIR = path.resolve(env.dataDir, "derived", "orderflow");
const MAX_GAP_MS = 120000; // after a longer silence, don't guess the side

const todayIst = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);

// ---------- recording ----------
const last = new Map(); // symbol -> previous update
const buckets = new Map(); // "date|minute" -> Map(symbol -> [buy, sell, spreadSum, spreadCount])

function record(symbol, ff) {
  const now = Date.now();
  const top = ff.marketLevel?.bidAskQuote?.[0] || {};
  const bid = Number(top.bidP) || 0;
  const ask = Number(top.askP) || 0;
  const price = Number(ff.ltpc?.ltp) || 0;
  const total = Number(ff.vtt) || 0;

  const prev = last.get(symbol);
  last.set(symbol, { bid, ask, total: total || prev?.total || 0, at: now });

  const minute = istMinuteOfDay(new Date(now));
  if (minute < SESSION_START_MIN || minute >= SESSION_END_MIN) return;

  const key = `${todayIst()}|${minute}`;
  if (!buckets.has(key)) buckets.set(key, new Map());
  const bucket = buckets.get(key);
  if (!bucket.has(symbol)) bucket.set(symbol, [0, 0, 0, 0]);
  const row = bucket.get(symbol);

  // Compare the trade with the quote that was showing before it.
  if (prev && now - prev.at < MAX_GAP_MS && prev.total && total > prev.total && price) {
    const traded = total - prev.total;
    if (prev.ask && price >= prev.ask) row[0] += traded;
    else if (prev.bid && price <= prev.bid) row[1] += traded;
  }
  if (bid > 0 && ask >= bid) {
    row[2] += ((ask - bid) / ((ask + bid) / 2)) * 100;
    row[3] += 1;
  }
}

// Save finished minutes.
function flush() {
  const nowKey = `${todayIst()}|${istMinuteOfDay(new Date())}`;
  for (const [key, bucket] of buckets) {
    if (key === nowKey) continue;
    const [date, minute] = key.split("|");
    try {
      fsSync.mkdirSync(DIR, { recursive: true });
      fsSync.appendFileSync(
        path.join(DIR, `${date}.ndjson`),
        `${JSON.stringify({ t: toHHmm(Number(minute)), s: Object.fromEntries(bucket) })}\n`
      );
      buckets.delete(key);
    } catch (error) {
      console.warn(`[orderflow] could not save: ${error.message}`);
    }
  }
}
setInterval(flush, 5000).unref();

// ---------- reading ----------
const cache = new Map(); // date -> { mtime, lines }

async function loadLines(date) {
  const file = path.join(DIR, `${date}.ndjson`);
  let mtime;
  try {
    mtime = (await fs.stat(file)).mtimeMs;
  } catch {
    return [];
  }
  if (cache.get(date)?.mtime === mtime) return cache.get(date).lines;

  const lines = [];
  for (const text of (await fs.readFile(file, "utf8")).split("\n")) {
    if (!text.trim()) continue;
    try {
      const line = JSON.parse(text);
      lines.push({ minute: parseHHmm(line.t), s: line.s });
    } catch {
      // half-written line after a crash
    }
  }
  cache.set(date, { mtime, lines });
  if (cache.size > 3) cache.delete(cache.keys().next().value);
  return lines;
}

const share = ([buy, sell]) => (buy + sell > 0 ? (buy / (buy + sell)) * 100 : null);

// Returns (symbol) => { buyPct, buyPctChg, spreadPct } for the chosen range.
async function loadFlow(date, end, window) {
  const start = window ? Math.max(end - window + 1, SESSION_START_MIN) : SESSION_START_MIN;
  const middle = start + (end - start + 1) / 2;
  const lines = (await loadLines(date)).filter((l) => l.minute >= start && l.minute <= end);

  return (symbol) => {
    const all = [0, 0];
    const first = [0, 0];
    const second = [0, 0];
    let spread = 0;
    let count = 0;
    for (const line of lines) {
      const row = line.s[symbol];
      if (!row) continue;
      const half = line.minute < middle ? first : second;
      for (const target of [all, half]) {
        target[0] += row[0];
        target[1] += row[1];
      }
      if (line.minute > end - 5) {
        spread += row[2];
        count += row[3];
      }
    }
    const before = share(first);
    const after = share(second);
    return {
      buyPct: round(share(all), 1),
      buyPctChg: before != null && after != null ? round(after - before, 1) : null,
      spreadPct: count ? round(spread / count, 3) : null,
    };
  };
}

module.exports = { record, flush, loadFlow };