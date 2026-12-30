/*
 * Reversal zones (boxes) on 30-minute candles.
 *
 *   node scripts/zones30m.js 2026-11 2026-12              (RELIANCE)
 *   node scripts/zones30m.js 2025-11 2026-11 TCS
 *   node scripts/zones30m.js 2026-11 2026-12 RELIANCE --min=2 --width=1 --move=2
 *
 * A zone is only resistance (highs) or only support (lows). It ends at the first
 * close beyond it and is never reused.  --active shows only unbroken zones.
 *
 * --min    reversals needed for a zone (default 3)
 * --width  largest zone height in %   (default: 2.5 x a typical 30m candle)
 * --gap    a zone accepts a new reversal up to this many candles later (default 100)
 * --move   % price must reverse to mark a turning point (default: from volatility)
 */
const fs = require('node:fs');
const path = require('node:path');
const env = require('../src/config/env');

const args = process.argv.slice(2);
const option = name => Number(args.find(a => a.startsWith(`--${name}=`))?.split('=')[1]) || null;
const months = args.filter(a => /^\d{4}-\d{2}$/.test(a));
const [from, to = from] = months;
const symbol = args.find(a => !a.startsWith('--') && !months.includes(a)) || 'RELIANCE';
const ROOT = path.join(env.dataDir, 'historical');
const OUT = path.join(__dirname, 'output', 'zones30m');
const BREAK_PCT = 0.1; // a close this far beyond the zone breaks it

// 1-minute candles -> 30-minute candles from 09:15.
function loadCandles() {
  const candles = [];
  for (const month of fs.readdirSync(ROOT).filter(m => m >= from && m <= to).sort()) {
    for (const date of fs.readdirSync(path.join(ROOT, month)).sort()) {
      const file = path.join(ROOT, month, date, `${symbol}.json`);
      if (!fs.existsSync(file)) continue;
      const minutes = JSON.parse(fs.readFileSync(file, 'utf8'))?.equity?.candles || [];
      const day = [];
      for (const c of [...minutes].sort((a, b) => String(a.time).localeCompare(String(b.time)))) {
        const t = String(c.time).match(/(?:T| )(\d{2}):(\d{2})/);
        if (!t) continue;
        const minute = Number(t[1]) * 60 + Number(t[2]) - 555;
        if (minute < 0 || minute >= 375) continue;
        const k = Math.floor(minute / 30);
        if (!day[k]) {
          const start = 555 + k * 30;
          day[k] = {
            date,
            time: `${String(start / 60 | 0).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`,
            open: +c.open, high: +c.high, low: +c.low, close: +c.close,
          };
        } else {
          day[k].high = Math.max(day[k].high, +c.high);
          day[k].low = Math.min(day[k].low, +c.low);
          day[k].close = +c.close;
        }
      }
      candles.push(...day.filter(Boolean));
    }
  }
  return candles;
}

// Turning points: an extreme followed by a move of `move` % the other way.
function turningPoints(candles, move) {
  const points = [];
  let dir = 0, hi = 0, lo = 0;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    if (c.high >= candles[hi].high) hi = i;
    if (c.low <= candles[lo].low) lo = i;
    const fell = (candles[hi].high - c.close) / candles[hi].high * 100 >= move;
    const rose = (c.close - candles[lo].low) / candles[lo].low * 100 >= move;
    if (dir >= 0 && fell && hi < i) {
      points.push({ index: hi, price: candles[hi].high, type: 'high', knownAt: i });
      dir = -1; lo = i;
    } else if (dir <= 0 && rose && lo < i) {
      points.push({ index: lo, price: candles[lo].low, type: 'low', knownAt: i });
      dir = 1; hi = i;
    }
  }
  return points;
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// Where the candle bodies stopped at a turning point (not the wick tip).
function bodyEdge(candles, p) {
  const near = candles.slice(Math.max(0, p.index - 1), p.index + 2);
  return p.type === 'high'
    ? Math.max(...near.map(c => Math.max(c.open, c.close)))
    : Math.min(...near.map(c => Math.min(c.open, c.close)));
}

// Box from the wick tips to the usual body level, at least one typical candle tall.
function edges(z, typical, width) {
  const prices = z.touches.map(t => t.price);
  const isTop = z.type === 'high';
  const tip = isTop ? Math.max(...prices) : Math.min(...prices);
  const body = median(z.touches.map(t => t.body));
  const height = Math.min(tip * width / 100, Math.max(tip * typical / 100, Math.abs(tip - body)));
  return isTop ? [tip - height, tip] : [tip, tip + height];
}

// Walk forward: break first, then add the turning points confirmed on this candle.
function findZones(candles, points, typical, width, minTouches, maxGap) {
  const zones = [];
  const final = candles.length - 1;
  for (let i = 0; i <= final; i++) {
    const close = candles[i].close;
    for (const z of zones) {
      if (z.end !== null) continue;
      const broken = z.type === 'high'
        ? close > z.max * (1 + BREAK_PCT / 100)
        : close < z.min * (1 - BREAK_PCT / 100);
      if (broken) z.end = i;
    }
    for (const p of points.filter(p => p.knownAt === i)) {
      p.body = bodyEdge(candles, p);
      const z = zones
        .filter(z => z.end === null && z.type === p.type && p.index - z.last <= maxGap &&
          (Math.max(z.max, p.price) - Math.min(z.min, p.price)) / p.price * 100 <= width)
        .sort((a, b) => Math.abs((a.min + a.max) / 2 - p.price) - Math.abs((b.min + b.max) / 2 - p.price))[0];
      if (z) {
        z.touches.push(p);
        z.min = Math.min(z.min, p.price);
        z.max = Math.max(z.max, p.price);
        z.last = p.index;
        if (z.touches.length === minTouches) z.confirmed = i;
      } else {
        zones.push({ type: p.type, touches: [p], min: p.price, max: p.price, last: p.index, end: null, confirmed: null });
      }
    }
  }

  const ready = zones.filter(z => z.confirmed !== null);
  for (const z of ready) {
    [z.low, z.high] = edges(z, typical, width);
    z.start = z.touches[0].index;
  }

  // Unbroken first, then most touches; no two boxes on top of each other.
  const kept = [];
  ready.sort((a, b) => (a.end !== null) - (b.end !== null) ||
    b.touches.length - a.touches.length || b.last - a.last);
  for (const z of ready) {
    const overlaps = kept.some(k => z.low <= k.high && z.high >= k.low &&
      z.start <= (k.end ?? final) && (z.end ?? final) >= k.start);
    if (!overlaps) kept.push(z);
  }
  return kept;
}

function drawChart(candles, zones) {
  const step = candles.length > 1500 ? 4 : 9, height = 760, pad = 30, right = 130;
  const width = candles.length * step + right;
  const min = Math.min(...candles.map(c => c.low)) * 0.995;
  const max = Math.max(...candles.map(c => c.high)) * 1.005;
  const y = p => pad + (max - p) / (max - min) * (height - 2 * pad);
  const x = i => i * step + step / 2;
  const svg = [];
  let month = '';
  candles.forEach((c, i) => {
    if (c.date.slice(0, 7) === month) return;
    month = c.date.slice(0, 7);
    svg.push(`<line x1="${x(i)}" x2="${x(i)}" y1="${pad}" y2="${height - pad}" stroke="#2a2f3d"/>`,
      `<text x="${x(i) + 3}" y="${height - 10}" fill="#94a3b8">${month}</text>`);
  });
  for (const z of zones) {
    const end = x(z.end ?? candles.length - 1);
    svg.push(`<rect x="${x(z.start)}" y="${y(z.high)}" width="${end - x(z.start)}" height="${y(z.low) - y(z.high)}" fill="#22c55e" opacity="${z.end === null ? 0.35 : 0.18}"/>`,
      `<text x="${end + 4}" y="${y((z.low + z.high) / 2) + 4}" fill="#e2e8f0">${z.low.toFixed(1)}-${z.high.toFixed(1)}</text>`);
  }
  candles.forEach((c, i) => {
    const col = c.close >= c.open ? '#10b981' : '#ef4444';
    svg.push(`<g><title>${c.date} ${c.time}  H ${c.high} L ${c.low} C ${c.close}</title>` +
      `<line x1="${x(i)}" x2="${x(i)}" y1="${y(c.high)}" y2="${y(c.low)}" stroke="${col}"/>` +
      `<line x1="${x(i)}" x2="${x(i)}" y1="${y(c.open)}" y2="${y(c.close) + 0.5}" stroke="${col}" stroke-width="${step * 0.7}"/></g>`);
  });
  return `<!doctype html><meta charset="utf-8"><title>${symbol} 30m zones</title>
<body style="margin:0;background:#11131c;color:#e2e8f0;font:12px system-ui">
<h3 style="margin:10px">${symbol} 30-minute, ${from} to ${to}</h3>
<div style="overflow-x:auto"><svg width="${width}" height="${height}" font-size="11">${svg.join('')}</svg></div>`;
}

function main() {
  if (!from) {
    console.error('Usage: node scripts/zones30m.js FROM TO [SYMBOL]   e.g. 2026-11 2026-12 RELIANCE');
    process.exitCode = 1;
    return;
  }
  const candles = loadCandles();
  if (!candles.length) {
    console.error(`No ${symbol} candles in ${ROOT} from ${from} to ${to}`);
    process.exitCode = 1;
    return;
  }
  const found = new Set(candles.map(c => c.date.slice(0, 7)));
  console.log(`Months with data: ${[...found].join(', ')}`);
  for (let i = 1; i < candles.length; i++) {
    if (Math.abs(candles[i].open / candles[i - 1].close - 1) > 0.15) {
      console.warn(`Warning: price jump on ${candles[i].date} (split or bonus?). Zones across it are unreliable.`);
    }
  }

  const ranges = candles.map(c => (c.high - c.low) / c.close * 100).sort((a, b) => a - b);
  const typical = ranges[Math.floor(ranges.length / 2)];
  const width = option('width') ?? +Math.min(2, Math.max(0.6, typical * 2.5)).toFixed(2);
  const move = option('move') ?? +Math.max(0.8, typical * 2.5).toFixed(2);
  const gap = option('gap') ?? 100;
  const minTouches = option('min') ?? 3;

  let zones = findZones(candles, turningPoints(candles, move), typical, width, minTouches, gap);
  if (args.includes('--active')) zones = zones.filter(z => z.end === null);
  const lastClose = candles[candles.length - 1].close;
  const day = i => `${candles[i].date} ${candles[i].time}`;
  const rows = zones.map(z => ({
    type: z.type === 'high' ? 'RESISTANCE' : 'SUPPORT',
    status: z.end === null ? 'ACTIVE' : 'BROKEN',
    from: +z.low.toFixed(2),
    to: +z.high.toFixed(2),
    reversals: z.touches.length,
    started: day(z.start),
    confirmed: day(z.confirmed),
    broken: z.end === null ? '' : day(z.end),
  }));

  console.log(`${symbol}: ${candles.length} candles | zone width up to ${width}% | reversal ${move}% | last close ${lastClose}`);
  if (rows.length) console.table(rows);
  else console.log(`No zone with ${minTouches} reversals. Try --min=2 or a larger --width.`);

  fs.mkdirSync(OUT, { recursive: true });
  const prefix = path.join(OUT, `${symbol}-${from}_${to}`);
  const keys = Object.keys(rows[0] || { type: '' });
  fs.writeFileSync(`${prefix}.csv`, [keys.join(','), ...rows.map(r => keys.map(k => r[k]).join(','))].join('\n'));
  fs.writeFileSync(`${prefix}.html`, drawChart(candles, zones));
  console.log(`Chart:  ${prefix}.html\nLevels: ${prefix}.csv`);
}

main();