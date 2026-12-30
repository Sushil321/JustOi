// Today's data in memory, saved in the same format as build-frames.
const fs = require("node:fs/promises");
const { framePaths, toHHmm, RVOL_LOOKBACK } = require("../market/marketUtils");

const emptyQuote = () => ({ p: null, v: null, oi: null, f: null });

function createStore(stocks) {
  return new Map(
    stocks.map((s) => [s.symbol, { eq: new Map(), fut: new Map(), quote: emptyQuote() }])
  );
}

async function atomicWrite(file, text) {
  await fs.writeFile(`${file}.tmp`, text);
  await fs.rename(`${file}.tmp`, file);
}

async function writeNow(session) {
  const { date, stocks, data, ref, rvol } = session;
  const minutes = new Set();
  for (const d of data.values()) {
    for (const m of d.eq.keys()) minutes.add(m);
    for (const m of d.fut.keys()) minutes.add(m);
  }
  if (!minutes.size) return;

  const sorted = [...minutes].sort((a, b) => a - b);
  const state = new Map();
  const lines = sorted.map((minute) => {
    const s = {};
    for (const [symbol, d] of data) {
      const next = {
        ...(state.get(symbol) || { p: null, oi: null, v: 0 }),
        ...d.eq.get(minute),
        ...d.fut.get(minute),
      };
      state.set(symbol, next);
      if (next.p != null || next.oi != null) s[symbol] = next;
    }
    return JSON.stringify({ t: toHHmm(minute), s });
  });

  const symbols = {};
  const reference = {};
  let previous = null;
  for (const stock of stocks) {
    const r = ref[stock.symbol];
    if (r) {
      reference[stock.symbol] = { p: r.p, v: r.v, oi: r.oi };
      if (r.date && (!previous || r.date > previous)) previous = r.date;
    }
    symbols[stock.symbol] = {
      futures_key: stock.futures_key,
      expiry_date: stock.expiry_date,
      reference_status: r ? "previous_session_same_contract" : "missing",
      oi_reference_status: r?.oi ? "valid_same_contract" : "unavailable_contract_roll_or_missing_oi",
    };
  }

  const meta = {
    schema_version: 2,
    live: true,
    date,
    built_at: new Date().toISOString(),
    first_time: toHHmm(sorted[0]),
    last_time: toHHmm(sorted[sorted.length - 1]),
    frame_count: lines.length,
    symbol_count: stocks.length,
    previous_session: previous,
    rvol_sessions: rvol.dates,
    rvol_lookback: RVOL_LOOKBACK,
    skipped: [],
    symbols,
    reference,
    rvol_baseline: rvol.baseline,
  };

  const paths = framePaths(date);
  await fs.mkdir(paths.framesDir, { recursive: true });
  await atomicWrite(paths.meta, JSON.stringify(meta));
  await atomicWrite(paths.ndjson, `${lines.join("\n")}\n`);
}

// One write at a time.
let queue = Promise.resolve();
function writeFrames(session) {
  queue = queue.catch(() => {}).then(() => writeNow(session));
  return queue;
}

module.exports = { createStore, writeFrames };
