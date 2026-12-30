const fs = require("node:fs");
const path = require("node:path");
const env = require("../src/config/env");
const { membersOn } = require("../src/services/universe/nifty50.service");

const CONFIG = { topN: 2, minBodyPct: 70, entry: "09:20", exit: "15:10" };
const FIRST_FIVE = ["09:15", "09:16", "09:17", "09:18", "09:19"];
const root = path.join(env.dataDir, "historical");

function loadDay(date) {
  const day = new Map();
  for (const symbol of membersOn(date)) {
    const file = path.join(root, date.slice(0, 7), date, `${symbol}.json`);
    if (!fs.existsSync(file)) continue;
    const candles = JSON.parse(fs.readFileSync(file, "utf8")).equity?.candles ?? [];
    if (candles.length) day.set(symbol, new Map(candles.map((c) => [c.time.slice(11, 16), c])));
  }
  return day;
}

function firstCandle(bars) {
  const c = FIRST_FIVE.map((t) => bars.get(t));
  if (c.some((x) => !x)) return null;
  return {
    open: c[0].open,
    high: Math.max(...c.map((x) => x.high)),
    low: Math.min(...c.map((x) => x.low)),
    close: c[4].close,
  };
}

function simulate(bars, first, side) {
  const dir = side === "BUY" ? 1 : -1;
  const entry = bars.get(CONFIG.entry)?.open;
  const stop = side === "BUY" ? first.low : first.high;
  const risk = (entry - stop) * dir;
  if (!(risk > 0)) return null;

  let exit = bars.get(CONFIG.exit)?.open;
  let exitTime = CONFIG.exit;
  let reason = "TIME";
  for (const t of [...bars.keys()].sort()) {
    if (t < CONFIG.entry || t >= CONFIG.exit) continue;
    const c = bars.get(t);
    if (side === "BUY" ? c.low <= stop : c.high >= stop) {
      // If price gapped past the stop, use the worse opening price
      exit = side === "BUY" ? Math.min(c.open, stop) : Math.max(c.open, stop);
      exitTime = t;
      reason = "STOP";
      break;
    }
  }
  if (exit == null) return null;
  return { entry, stop, exit, exitTime, reason, R: +(((exit - entry) * dir) / risk).toFixed(2) };
}

const months = process.argv.slice(2);
if (!months.length) {
  console.error("Usage: node scripts/runOpeningMomentum.js 2026-11 2026-12");
  process.exit(1);
}

const dates = months
  .flatMap((m) => (fs.existsSync(path.join(root, m)) ? fs.readdirSync(path.join(root, m)) : []))
  .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
  .sort();

const trades = [];
const checks = [];
let previous = null;
let tested = 0;

for (const date of dates) {
  const day = loadDay(date);
  if (!day.size) continue;
  if (previous) {
    tested++;
    const ranked = [];
    for (const [symbol, bars] of day) {
      const prevClose = previous.get(symbol);
      const first = firstCandle(bars);
      if (!prevClose || !first) continue;
      ranked.push({ symbol, bars, first, change: (first.close / prevClose - 1) * 100 });
    }
    ranked.sort((a, b) => b.change - a.change);

    for (const side of ["BUY", "SELL"]) {
      const dir = side === "BUY" ? 1 : -1;
      const list = side === "BUY" ? ranked : [...ranked].reverse();
      for (const [i, s] of list.slice(0, CONFIG.topN).entries()) {
        const { open, high, low, close } = s.first;
        const body = high > low ? (Math.abs(close - open) / (high - low)) * 100 : 0;
        const pass =
          s.change * dir > 0 && (close - open) * dir > 0 && body >= CONFIG.minBodyPct;
        const info = {
          date, side, rank: i + 1, symbol: s.symbol,
          change: +s.change.toFixed(2), body: +body.toFixed(1),
        };
        checks.push({ ...info, result: pass ? "SELECTED" : "REJECTED" });
        if (!pass) continue;
        const trade = simulate(s.bars, s.first, side);
        if (trade) trades.push({ ...info, ...trade });
        else checks[checks.length - 1].result = "NO VALID ENTRY";
        break;
      }
    }
  }
  // Provisional: last 1-minute close, not the official daily close
  previous = new Map([...day].map(([s, bars]) => [s, bars.get([...bars.keys()].sort().pop()).close]));
}

console.table(checks);
console.table(trades);
const sum = (list) => list.reduce((n, t) => n + t.R, 0);
const wins = trades.filter((t) => t.R > 0);
const losses = trades.filter((t) => t.R < 0);
console.log({
  daysTested: tested,
  trades: trades.length,
  winRate: trades.length ? `${((wins.length / trades.length) * 100).toFixed(1)}%` : "-",
  netR: +sum(trades).toFixed(2),
  profitFactor: losses.length ? +(sum(wins) / -sum(losses)).toFixed(2) : null,
});