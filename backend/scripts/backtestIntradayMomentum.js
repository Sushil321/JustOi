/*
 * RELIANCE first 5-minute candle ORB, max 1 trade a day.
 *   node scripts/backtestRelianceORB.js            (all months)
 *   node scripts/backtestRelianceORB.js 2026-11    (chosen months)
 */
const fs = require('node:fs');
const path = require('node:path');
const env = require('../src/config/env');

const ROOT = path.join(env.dataDir, 'historical');
const CFG = {
  minBody: 0.65,        // body at least 65% of the candle range (so wicks <= 35%)
  maxBackWick: 0.20,    // BUY: lower wick, SELL: upper wick
  lastEntry: '10:30', timeExit: '15:10',
  targetR: 2, breakevenR: 1, maxRiskPct: 1.5,
  costPct: 0.10, slipPct: 0.03,
  capital: 100000, riskPct: 0.5, maxLeverage: 2,
};

const toMin = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const toTime = m => `${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const OPEN = toMin('09:15');

function readBars(file) {
  if (!fs.existsSync(file)) return [];
  const candles = JSON.parse(fs.readFileSync(file, 'utf8')).equity?.candles ?? [];
  return candles.map(c => ({
    m: toMin(String(c.time).match(/(?:^|T| )(\d{2}:\d{2})/)[1]),
    open: +c.open, high: +c.high, low: +c.low, close: +c.close,
  })).filter(b => b.m >= OPEN && b.m < toMin('15:30') && b.open > 0 && b.low > 0)
    .sort((a, b) => a.m - b.m);
}

// usePD = true: price must also break the previous day high (BUY) or low (SELL).
function testDay(bars, prev, usePD) {
  const first = bars.filter(b => b.m < OPEN + 5);
  if (first.length < 5) return { note: 'first 5 minutes incomplete' };
  if (!prev) return { note: 'no previous day' };

  const open = first[0].open, close = first[4].close;
  const high = Math.max(...first.map(b => b.high));
  const low = Math.min(...first.map(b => b.low));
  const range = high - low;
  const dir = close > open ? 1 : close < open ? -1 : 0;
  if (!range || !dir) return { note: 'doji' };

  const body = Math.abs(close - open) / range;
  const backWick = (dir === 1 ? open - low : high - open) / range;
  const shape = { side: dir === 1 ? 'BUY' : 'SELL', bodyPct: Math.round(body * 100), backWickPct: Math.round(backWick * 100) };
  if (body < CFG.minBody) return { ...shape, note: 'body below 65%' };
  if (backWick > CFG.maxBackWick) return { ...shape, note: 'back wick too big' };

  let trigger = dir === 1 ? high : low;
  const pdLevel = dir === 1 ? prev.high : prev.low;
  if (usePD) trigger = dir === 1 ? Math.max(trigger, pdLevel) : Math.min(trigger, pdLevel);

  const i = bars.findIndex(b => b.m >= OPEN + 5 && b.m <= toMin(CFG.lastEntry) &&
    ((dir === 1 ? b.high : b.low) - trigger) * dir > 0);
  if (i < 0) return { ...shape, note: 'no breakout by 10:30' };

  const slip = CFG.slipPct / 100;
  const raw = (bars[i].open - trigger) * dir > 0 ? bars[i].open : trigger;
  const entry = raw * (1 + dir * slip);
  const initialStop = dir === 1 ? low : high;
  const risk = (entry - initialStop) * dir;
  if (risk / entry * 100 > CFG.maxRiskPct) return { ...shape, note: 'stop too wide' };
  const target = entry + dir * CFG.targetR * risk;

  let stop = initialStop, exit, exitBar, reason;
  for (let j = i; j < bars.length; j++) {
    const b = bars[j];
    if (b.m >= toMin(CFG.timeExit)) { exit = b.open; exitBar = b; reason = 'TIME'; break; }
    if (((dir === 1 ? b.low : b.high) - stop) * dir <= 0) {
      exit = j > i && (b.open - stop) * dir < 0 ? b.open : stop;
      exitBar = b; reason = stop === initialStop ? 'STOP' : 'BREAKEVEN'; break;
    }
    if (j === i) continue; // order inside the entry candle is unknown
    const best = dir === 1 ? b.high : b.low;
    if ((best - target) * dir >= 0) { exit = target; exitBar = b; reason = 'TARGET'; break; }
    if ((best - entry) * dir >= CFG.breakevenR * risk) stop = entry;
  }
  if (exit === undefined) { exitBar = bars.at(-1); exit = exitBar.close; reason = 'DATA_END'; }

  const qty = Math.floor(Math.min(
    CFG.capital * CFG.riskPct / 100 / risk, CFG.capital * CFG.maxLeverage / entry));
  const perShare = (exit * (1 - dir * slip) - entry) * dir - entry * CFG.costPct / 100;
  return {
    ...shape, note: 'TRADE',
    pdBreak: (raw - pdLevel) * dir >= 0 ? 'YES' : 'NO',
    qty, entryTime: toTime(bars[i].m), entry: +entry.toFixed(2), stop: +initialStop.toFixed(2),
    exitTime: toTime(exitBar.m), exit: +exit.toFixed(2), reason,
    netR: +(perShare / risk).toFixed(2), pnlRs: Math.round(perShare * qty),
  };
}

function summary(trades) {
  let eq = 0, peak = 0, dd = 0;
  for (const t of trades) { eq += t.netR; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  const sum = a => a.reduce((s, t) => s + t.netR, 0);
  const wins = trades.filter(t => t.netR > 0);
  const loss = -sum(trades.filter(t => t.netR <= 0));
  return {
    trades: trades.length, wins: wins.length, losses: trades.length - wins.length,
    winPct: trades.length ? +(wins.length / trades.length * 100).toFixed(1) : 0,
    netR: +eq.toFixed(2), avgR: trades.length ? +(eq / trades.length).toFixed(3) : 0,
    pnlRs: trades.reduce((s, t) => s + t.pnlRs, 0),
    profitFactor: loss ? +(sum(wins) / loss).toFixed(2) : null,
    maxDrawdownR: +dd.toFixed(2),
  };
}

const months = process.argv.slice(2);
const days = fs.readdirSync(ROOT).filter(m => /^\d{4}-\d{2}$/.test(m))
  .flatMap(m => fs.readdirSync(path.join(ROOT, m)).map(d => ({ d, file: path.join(ROOT, m, d, 'RELIANCE.json') })))
  .filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.d))
  .sort((a, b) => a.d.localeCompare(b.d));

const modes = { 'ORB only': [], 'ORB + previous day high/low': [] };
let prev = null;
for (const { d, file } of days) {
  const bars = readBars(file);
  if (!bars.length) continue;
  if (!months.length || months.includes(d.slice(0, 7))) {
    modes['ORB only'].push({ date: d, ...testDay(bars, prev, false) });
    modes['ORB + previous day high/low'].push({ date: d, ...testDay(bars, prev, true) });
  }
  prev = { high: Math.max(...bars.map(b => b.high)), low: Math.min(...bars.map(b => b.low)) };
}

const totals = {};
for (const [name, rows] of Object.entries(modes)) {
  const trades = rows.filter(r => r.note === 'TRADE');
  console.log(`\n===== ${name} : every day =====`);
  console.table(rows, ['date', 'side', 'bodyPct', 'backWickPct', 'note']);
  console.log('Trades:');
  console.table(trades, ['date', 'side', 'pdBreak', 'entryTime', 'entry', 'stop', 'exitTime', 'exit', 'reason', 'netR', 'pnlRs']);
  totals[name] = summary(trades);
  for (const side of ['BUY', 'SELL']) totals[`${name} | ${side}`] = summary(trades.filter(t => t.side === side));
}
const plain = modes['ORB only'].filter(r => r.note === 'TRADE');
totals['ORB only, entry NOT beyond previous day level'] = summary(plain.filter(t => t.pdBreak === 'NO'));
console.log('\n===== COMPARISON =====');
console.table(totals);