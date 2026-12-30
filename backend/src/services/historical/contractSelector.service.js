const path = require("node:path");

const upstox = require("./limitedUpstox");
const {
  getLiveFuturesIndex,
  toIsoDateFromUpstox,
} = require("../monthlyMaster/upstoxInstrument.service");
const {
  dataPath,
  exists,
  readJson,
  writeJson,
  ensureDir,
} = require("../../utils/fileUtils");
const { mapWithConcurrency } = require("../../utils/concurrencyUtils");

const LOOKUP_CONCURRENCY = 8;

// Current date in Indian Standard Time.
function todayIst() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Cache of "SYMBOL|EXPIRY" -> futures key for expired contracts.
const keyCacheFile = () => dataPath("raw", "upstox", "futures_keys.json");

async function loadKeyCache() {
  return (await exists(keyCacheFile())) ? readJson(keyCacheFile()) : {};
}

async function saveKeyCache(cache) {
  await ensureDir(path.dirname(keyCacheFile()));
  await writeJson(keyCacheFile(), cache);
}

// Exact expiry match only.
async function lookupExpiredKey(equityKey, expiry) {
  const body = await upstox.get("/v2/expired-instruments/future/contract", {
    instrument_key: equityKey,
    expiry_date: expiry,
  });

  const match = (body.data || []).find(
    (contract) =>
      contract.instrument_key && toIsoDateFromUpstox(contract.expiry) === expiry
  );

  return match?.instrument_key ?? null;
}

// Order: live instrument file -> disk cache -> Upstox expired lookup.
async function resolveFutureKeys(requests, todayDate) {
  const live = await getLiveFuturesIndex(todayDate);
  const cache = await loadKeyCache();
  const resolved = new Map();
  let added = false;

  await mapWithConcurrency(requests, LOOKUP_CONCURRENCY, async (request) => {
    const { symbol, equity_key, expiry_date } = request;
    const id = `${symbol}|${expiry_date}`;

    const liveHit = (live.bySymbol.get(symbol) || []).find(
      (contract) => contract.expiry_date === expiry_date
    );

    if (liveHit) {
      resolved.set(id, { futures_key: liveHit.instrument_key, expiry_source: "live" });
      return;
    }

    if (cache[id]?.futures_key) {
      resolved.set(id, cache[id]);
      return;
    }

    if (!equity_key) {
      resolved.set(id, { error: "No equity key available for expired contract lookup" });
      return;
    }

    try {
      const key = await lookupExpiredKey(equity_key, expiry_date);

      if (!key) {
        resolved.set(id, { error: `No expired contract key for expiry ${expiry_date}` });
        return;
      }

      cache[id] = { futures_key: key, expiry_source: "expired" };
      resolved.set(id, cache[id]);
      added = true;
    } catch (error) {
      resolved.set(id, { error: `Expired contract lookup failed: ${error.message}` });
    }
  });

  if (added) await saveKeyCache(cache);
  return resolved;
}

module.exports = { resolveFutureKeys, todayIst };
