/*
 * Support / resistance zones on 15-minute candles.
 *
 *   node scripts/supportResistance.js                      (RELIANCE 2026-11 to 2026-12)
 *   node scripts/supportResistance.js RELIANCE 2026-11 2026-12
 */
const fs = require('node:fs');
const path = require('node:path');
const env = require('../src/config/env');

const CFG = {
  widthPct: 0.20,     // zone width
  minTouches: 3,
  pivotBars: 2,       // turning point: beyond 2 candles on each side
  reactionPct: 0.30,  // price must move this far away to count as a reversal
  reactionBars: 8,    // within this many candles (2 hours)
  minGapBars: 4,      // touches closer than 1 hour count once
};

const [symbol = 'RELIANCE', from = '2026-11', to = '2026-12'] = process.argv.slice(2);
const ROOT = path.join(env.dataDir, 'historical');
const OUT = path.join(__dirname, 'output', 'support-resistance');

// 1-minute candles -> 15-minute candles from 09:15.
function loadCandles() {
  const candles = [];
  const months = fs.readdirSync(ROOT).filter(m => m >= from && m <= to).sort();
  for (const month of months) {
    for (const date of fs.readdirSync(path.join(ROOT, month)).sort()) {
      const file = path.join(ROOT, month, date, `${symbol}.json`);
      if (!fs.existsSync(file)) continue;
      const minutes = JSON.parse(fs.readFileSync(file, 'utf8'))?.equity?.candles || [];
      const buckets = new Map();
      for (const c of [...minutes].sort((a, b) => String(a.time).localeCompare(String(b.time)))) {
        const t = String(c.time).match(/(?:T| )(\d{2}):(\d{2})/);
        if (!t) continue;
        const minute = Number(t[1]) * 60 + Number(t[2]) - 555;
        if (minute < 0 || minute >= 375) continue;
        const k = Math.floor(minute / 15);
        const bar = buckets.get(k);
        if (!bar) {
          const start = 555 + k * 15;
          buckets.set(k, {
            date,
            time: `${String(start / 60 | 0).padStart(2, '0')}:${String(start % 60).padStart(2, '0')}`,
            open: +c.open, high: +c.high, low: +c.low, close: +c.close,
          });
        } else {
          bar.high = Math.max(bar.high, +c.high);
          bar.low = Math.min(bar.low, +c.low);
          bar.close = +c.close;
        }
      }
      candles.push(...[...buckets.keys()].sort((a, b) => a - b).map(k => buckets.get(k)));
    }
  }
  return candles;
}

// Swing highs and lows after which price actually moved away.
function findReversals(candles) {
  const out = [];
  const n = CFG.pivotBars;
  for (let i = n; i < candles.length - n; i++) {
    const around = [...candles.slice(i - n, i), ...candles.slice(i + 1, i + n + 1)];
    const after = candles.slice(i + 1, i + 1 + CFG.reactionBars);
    const c = candles[i];
    if (around.every(x => c.high >= x.high) &&
        after.some(x => (c.high - x.low) / c.high * 100 >= CFG.reactionPct)) {
      out.push({ index: i, price: c.high, type: 'resistance' });
    }
    if (around.every(x => c.low <= x.low) &&
        after.some(x => (x.high - c.low) / c.low * 100 >= CFG.reactionPct)) {
      out.push({ index: i, price: c.low, type: 'support' });
    }
  }
  return out;
}

// Keep the strongest 0.20% windows that do not overlap each other.
function findZones(reversals) {
  const windows = reversals.map(start => {
    const low = start.price;
    const high = low * (1 + CFG.widthPct / 100);
    const touches = [];
    for (const r of reversals.filter(r => r.price >= low && r.price <= high)
      .sort((a, b) => a.index - b.index)) {
      if (!touches.length || r.index - touches[touches.length - 1].index >= CFG.minGapBars) touches.push(r);
    }
    return { low, high, touches };
  })
    .filter(z => z.touches.length >= CFG.minTouches)
    .sort((a, b) => b.touches.length - a.touches.length ||
      b.touches[b.touches.length - 1].index - a.touches[a.touches.length - 1].index);

  const zones = [];
  for (const z of windows) {
    if (!zones.some(k => z.low <= k.high && z.high >= k.low)) zones.push(z);
  }
  return zones.sort((a, b) => b.low - a.low);
}

function drawChart(candles, zones) {
  const step = 7, height = 760, pad = 30, right = 210;
  const width = candles.length * step + right;
  const min = Math.min(...candles.map(c => c.low)) * 0.998;
  const max = Math.max(...candles.map(c => c.high)) * 1.002;
  const y = p => pad + (max - p) / (max - min) * (height - 2 * pad);
  const x = i => i * step + step / 2;
  const colour = { SUPPORT: '#15803d', RESISTANCE: '#b91c1c', 'PRICE INSIDE': '#64748b' };

  const svg = [];
  candles.forEach((c, i) => {
    if (i && c.date === candles[i - 1].date) return;
    svg.push(`<line x1="${x(i) - step / 2}" x2="${x(i) - step / 2}" y1="${pad}" y2="${height - pad}" stroke="#e2e8f0"/>`,
      `<text x="${x(i)}" y="${height - 10}">${c.date.slice(5)}</text>`);
  });
  for (const z of zones) {
    const col = colour[z.role];
    svg.push(`<rect x="0" y="${y(z.high)}" width="${width - right}" height="${y(z.low) - y(z.high)}" fill="${col}" opacity="0.18"/>`,
      `<text x="${width - right + 6}" y="${y((z.low + z.high) / 2) + 4}" fill="${col}">${z.role} ${z.low.toFixed(2)}-${z.high.toFixed(2)} (${z.touches.length})</text>`);
  }
  candles.forEach((c, i) => {
    const col = c.close >= c.open ? '#16a34a' : '#dc2626';
    svg.push(`<g><title>${c.date} ${c.time}  O ${c.open} H ${c.high} L ${c.low} C ${c.close}</title>` +
      `<line x1="${x(i)}" x2="${x(i)}" y1="${y(c.high)}" y2="${y(c.low)}" stroke="${col}"/>` +
      `<rect x="${x(i) - 2.5}" y="${y(Math.max(c.open, c.close))}" width="5" height="${Math.max(1, Math.abs(y(c.open) - y(c.close)))}" fill="${col}"/></g>`);
  });
  for (const z of zones) {
    for (const t of z.touches) {
      svg.push(`<circle cx="${x(t.index)}" cy="${y(t.price)}" r="3.5" fill="none" stroke="#0f172a"/>`);
    }
  }

  return `<!doctype html><meta charset="utf-8"><title>${symbol} 15m zones</title>
<body style="margin:0;font:12px system-ui">
<h3 style="margin:10px">${symbol} 15-minute, ${from} to ${to} (scroll sideways, hover a candle for prices)</h3>
<div style="overflow-x:auto"><svg width="${width}" height="${height}" font-size="11">${svg.join('')}</svg></div>
<script>document.querySelector('div').scrollLeft = 1e9;</script>`;
}

function main() {
  const candles = loadCandles();
  if (!candles.length) {
    console.error(`No ${symbol} candles found in ${ROOT} for ${from} to ${to}`);
    process.exitCode = 1;
    return;
  }
  const last = candles[candles.length - 1].close;
  const zones = findZones(findReversals(candles));
  for (const z of zones) {
    z.role = z.low > last ? 'RESISTANCE' : z.high < last ? 'SUPPORT' : 'PRICE INSIDE';
  }

  const rows = zones.map(z => {
    const final = z.touches[z.touches.length - 1];
    return {
      type: z.role,
      from: +z.low.toFixed(2),
      to: +z.high.toFixed(2),
      touches: z.touches.length,
      asSupport: z.touches.filter(t => t.type === 'support').length,
      asResistance: z.touches.filter(t => t.type === 'resistance').length,
      lastTouch: `${candles[final.index].date} ${candles[final.index].time}`,
    };
  });

  console.log(`\n${symbol} | ${candles.length} candles (${candles[0].date} to ${candles[candles.length - 1].date}) | last close ${last}`);
  if (rows.length) console.table(rows);
  else console.log('No zone has 3 or more reversals.');

  fs.mkdirSync(OUT, { recursive: true });
  const prefix = path.join(OUT, `${symbol}-${from}_${to}`);
  const keys = Object.keys(rows[0] || { type: '' });
  fs.writeFileSync(`${prefix}.csv`, [keys.join(','), ...rows.map(r => keys.map(k => r[k]).join(','))].join('\n'));
  fs.writeFileSync(`${prefix}.html`, drawChart(candles, zones));
  console.log(`Chart:  ${prefix}.html\nLevels: ${prefix}.csv`);
}

main();