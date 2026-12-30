const fs = require("node:fs/promises");
const zlib = require("node:zlib");

const { getBuffer, NSE_ARCHIVES } = require("../../clients/nse.client");
const { toNseDate, parseIsoDate } = require("../../utils/dateUtils");
const { parseCsv } = require("../../utils/csvUtils");
const { dataPath, exists, writeText } = require("../../utils/fileUtils");
const httpError = require("../../utils/httpError");

// NSE contract master column names
const SYMBOL_HEADERS = [
  "TCKRSYMB",
  "SYMBOL",
  "UNDERLYING",
  "UNDERLYINGSYMBOL",
];

const INSTRUMENT_HEADERS = [
  "FININSTRMNM",
  "FININSTRMTP",
  "INSTRUMENT",
  "INSTRUMENTTYPE",
];

const EXPIRY_HEADERS = [
  "XPRYDT",
  "EXPIRY",
  "EXPIRYDATE",
  "EXPIRYDT",
];

const FUTURE_TYPES = new Set(["FUTSTK"]);

// NSE master files count time in seconds from 1 Jan 1980, not 1970.
const NSE_EPOCH_MS = Date.UTC(1980, 0, 1);

function normalize(value) {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function clean(value) {
  return String(value ?? "").trim().toUpperCase();
}

function findColumn(headers, candidates) {
  const normalizedHeaders = new Map(
    headers.map((header) => [normalize(header), header])
  );

  for (const candidate of candidates) {
    const found = normalizedHeaders.get(normalize(candidate));
    if (found) return found;
  }

  return null;
}

function toIsoExpiry(value) {
  if (value == null || value === "") return null;

  const text = String(value).trim();

  // Numeric XpryDt: seconds since the NSE epoch (1 Jan 1980).
  if (/^\d+$/.test(text)) {
    const date = new Date(NSE_EPOCH_MS + Number(text) * 1000);

    if (Number.isNaN(date.getTime())) return null;

    return date.toISOString().slice(0, 10);
  }

  // YYYY-MM-DD
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  // DD-MM-YYYY
  const dmy = text.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;

  // DD-MMM-YYYY
  const named = text.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (named) {
    const months = {
      JAN: "01", FEB: "02", MAR: "03", APR: "04",
      MAY: "05", JUN: "06", JUL: "07", AUG: "08",
      SEP: "09", OCT: "10", NOV: "11", DEC: "12",
    };

    const month = months[named[2].toUpperCase()];
    if (!month) return null;

    return `${named[3]}-${month}-${named[1].padStart(2, "0")}`;
  }

  return null;
}

async function loadExactContractCsv(referenceDate) {
  parseIsoDate(referenceDate);

  const cacheFile = dataPath(
    "raw",
    "nse",
    "contract_master",
    `NSE_FO_contract_${referenceDate}.csv`
  );

  if (await exists(cacheFile)) {
    console.log(`[NSE] Using cached contract master: ${cacheFile}`);
    return fs.readFile(cacheFile, "utf8");
  }

  const url =
    `${NSE_ARCHIVES}/content/fo/` +
    `NSE_FO_contract_${toNseDate(referenceDate)}.csv.gz`;

  console.log(`[NSE] Downloading contract master: ${url}`);

  const response = await getBuffer(url);
  const buffer = Buffer.isBuffer(response)
    ? response
    : Buffer.from(response);

  let csv;

  try {
    csv = zlib.gunzipSync(buffer).toString("utf8");
  } catch (error) {
    throw httpError(
      422,
      `Could not decompress NSE contract master for ${referenceDate}: ${error.message}`
    );
  }

  if (!csv.trim()) {
    throw httpError(422, "Downloaded NSE contract master is empty");
  }

  await writeText(cacheFile, csv);

  return csv;
}

// Today's file can be late or unavailable: use the latest earlier one.
async function loadContractMasterCsv(referenceDate) {
  try {
    return await loadExactContractCsv(referenceDate);
  } catch (error) {
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    if (referenceDate !== today) throw error;

    for (let back = 1; back <= 7; back++) {
      const day = new Date(Date.parse(referenceDate) - back * 86400000)
        .toISOString()
        .slice(0, 10);
      try {
        const csv = await loadExactContractCsv(day);
        console.warn(`[NSE] No contract file for ${referenceDate}, using ${day}`);
        return csv;
      } catch {
        // holiday or weekend: try the day before
      }
    }
    throw error;
  }
}

function parseContractRows(csv) {
  const rows = parseCsv(csv);

  if (!Array.isArray(rows) || rows.length === 0) {
    throw httpError(422, "NSE contract master contains no rows");
  }

  return rows;
}

function getContractColumns(rows) {
  const headers = Object.keys(rows[0]);

  const symbolCol = findColumn(headers, SYMBOL_HEADERS);
  const instrumentCol = findColumn(headers, INSTRUMENT_HEADERS);
  const expiryCol = findColumn(headers, EXPIRY_HEADERS);

  if (!symbolCol || !instrumentCol) {
    throw httpError(
      422,
      `NSE columns not recognised. Found: ${headers.join(", ")}`
    );
  }

  return {
    headers,
    symbolCol,
    instrumentCol,
    expiryCol,
  };
}

function getInstrumentDiagnostics(rows, instrumentCol) {
  const counts = new Map();

  for (const row of rows) {
    const value = clean(row[instrumentCol]);
    counts.set(value, (counts.get(value) || 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([value, count]) => `${value || "(blank)"}: ${count}`)
    .join(", ");
}

function extractStockSymbols(csv) {
  const rows = parseContractRows(csv);
  const columns = getContractColumns(rows);

  const symbols = new Set();

  for (const row of rows) {
    // IMPORTANT: FUTSTK is read from FININSTRMNM.
    const instrument = clean(row[columns.instrumentCol]);

    if (!FUTURE_TYPES.has(instrument)) continue;

    const symbol = clean(row[columns.symbolCol]);

    if (!symbol || symbol.includes("NSETEST")) continue;

    symbols.add(symbol);
  }

  if (symbols.size === 0) {
    const diagnostics = getInstrumentDiagnostics(
      rows,
      columns.instrumentCol
    );

    throw httpError(
      422,
      `No stock FUTSTK contracts found in ${columns.instrumentCol}. ` +
      `Actual values: ${diagnostics}`
    );
  }

  return [...symbols].sort();
}

async function getStockFnoSymbols(referenceDate) {
  const csv = await loadContractMasterCsv(referenceDate);
  return extractStockSymbols(csv);
}

/**
 * Finds the earliest valid stock-futures expiry on or after tradeDate.
 *
 * Returns:
 * Map {
 *   "RELIANCE" => "2026-12-29",
 *   "TCS" => "2026-12-29"
 * }
 */
function extractFrontExpiries(csv, tradeDate) {
  parseIsoDate(tradeDate);

  const rows = parseContractRows(csv);
  const columns = getContractColumns(rows);

  if (!columns.expiryCol) {
    throw httpError(
      422,
      `NSE expiry column not recognised. Found: ${columns.headers.join(", ")}`
    );
  }

  const frontExpiries = new Map();

  for (const row of rows) {
    // Use FININSTRMNM, not FININSTRMTP.
    const instrument = clean(row[columns.instrumentCol]);

    if (!FUTURE_TYPES.has(instrument)) continue;

    const symbol = clean(row[columns.symbolCol]);
    const expiry = toIsoExpiry(row[columns.expiryCol]);

    if (!symbol || symbol.includes("NSETEST") || !expiry) continue;

    if (expiry < tradeDate) continue;

    const existingExpiry = frontExpiries.get(symbol);

    if (!existingExpiry || expiry < existingExpiry) {
      frontExpiries.set(symbol, expiry);
    }
  }

  if (frontExpiries.size === 0) {
    const diagnostics = getInstrumentDiagnostics(
      rows,
      columns.instrumentCol
    );

    throw httpError(
      422,
      `No stock futures expiring on or after ${tradeDate}. ` +
      `Instrument values in ${columns.instrumentCol}: ${diagnostics}`
    );
  }

  return frontExpiries;
}

module.exports = {
  getStockFnoSymbols,
  extractStockSymbols,
  loadContractMasterCsv,
  extractFrontExpiries,
  toIsoExpiry,
};