const fs = require("node:fs/promises");
const path = require("node:path");
const zlib = require("node:zlib");
const { downloadNseInstrumentMaster } = require("../../clients/upstox.client");
const { dataPath, exists, ensureDir } = require("../../utils/fileUtils");
const httpError = require("../../utils/httpError");


// One cached file per month: NSE.json.gz changes daily, but equity keys are stable.
async function loadNseInstruments(month) {
  const dir = dataPath("raw", "upstox", "instrument_master");
  const file = path.join(dir, `NSE_${month}.json.gz`);


  let gzipped;
  if (await exists(file)) {
    gzipped = await fs.readFile(file);
  } else {
    gzipped = await downloadNseInstrumentMaster();
    await ensureDir(dir);
    await fs.writeFile(file, gzipped);
  }


  return JSON.parse(zlib.gunzipSync(gzipped).toString("utf8"));
}


// NSE symbol -> Upstox equity instrument key.
function buildEquityKeyMap(instruments) {
  const map = new Map();


  for (const inst of instruments) {
    if (inst.segment !== "NSE_EQ" || inst.instrument_type !== "EQ" || !inst.trading_symbol) {
      continue;
    }
    const symbol = inst.trading_symbol.toUpperCase();
    if (!map.has(symbol)) map.set(symbol, inst.instrument_key);
  }


  return map;
}


// Upstox expiry can be epoch milliseconds, "YYYY-MM-DD" or "DD-MM-YYYY".
// Returns "YYYY-MM-DD" in IST.
function toIsoDateFromUpstox(value) {
  if (value == null || value === "") return null;


  const text = String(value).trim();
  if (/^\d+$/.test(text)) {
    const istShifted = new Date(Number(text) + 5.5 * 60 * 60 * 1000);
    return istShifted.toISOString().slice(0, 10);
  }


  const iso = text.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];


  const dmy = text.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;


  return null;
}


// Stock futures in the instrument file, grouped by underlying symbol.
function buildFuturesIndex(instruments) {
  const bySymbol = new Map();
  let futuresCount = 0;


  for (const inst of instruments) {
    if (inst.segment !== "NSE_FO" || inst.instrument_type !== "FUT") continue;


    const symbol = String(
      inst.underlying_symbol || String(inst.trading_symbol || "").split(" ")[0]
    ).toUpperCase();
    const expiryDate = toIsoDateFromUpstox(inst.expiry);
    if (!symbol || !expiryDate || !inst.instrument_key) continue;


    futuresCount++;
    if (!bySymbol.has(symbol)) bySymbol.set(symbol, []);
    bySymbol.get(symbol).push({
      expiry_date: expiryDate,
      instrument_key: inst.instrument_key,
    });
  }


  return { bySymbol, futuresCount };
}


// Live futures list. Cached per IST day, so the file is downloaded once a day.
let liveCache = { date: null, index: null };


async function getLiveFuturesIndex(todayIst) {
  if (liveCache.date === todayIst && liveCache.index) return liveCache.index;


  const dir = dataPath("raw", "upstox", "instrument_master");
  const file = path.join(dir, `NSE_live_${todayIst}.json.gz`);


  let gzipped;
  if (await exists(file)) {
    gzipped = await fs.readFile(file);
  } else {
    gzipped = await downloadNseInstrumentMaster();
    await ensureDir(dir);
    await fs.writeFile(file, gzipped);
  }


  const instruments = JSON.parse(zlib.gunzipSync(gzipped).toString("utf8"));
  const index = buildFuturesIndex(instruments);


  if (index.futuresCount === 0) {
    throw httpError(
      502,
      `Upstox NSE instrument file has no NSE_FO FUT rows. Delete ${path.basename(
        file
      )} and retry. If it happens again, the file format has changed.`
    );
  }


  liveCache = { date: todayIst, index };
  return index;
}


module.exports = {
  loadNseInstruments,
  buildEquityKeyMap,
  getLiveFuturesIndex,
  toIsoDateFromUpstox,
};