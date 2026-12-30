const path = require("node:path");
const upstox = require("../../clients/upstox.client");
const {
  getLiveFuturesIndex,
  toIsoDateFromUpstox,
} = require("../monthlyMaster/upstoxInstrument.service");
const { dataPath, exists, readJson, writeJson, ensureDir } = require("../../utils/fileUtils");

function todayIst() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Cache of "SYMBOL|EXPIRY" -> instrument key for contracts that have expired.
// Past contract keys never change, so each one is looked up once.
const keyCacheFile = () => dataPath("raw", "upstox", "futures_keys.json");

async function loadKeyCache() {
  return (await exists(keyCacheFile())) ? readJson(keyCacheFile()) : {};
}

async function saveKeyCache(cache) {
  await ensureDir(path.dirname(keyCacheFile()));
  await writeJson(keyCacheFile(), cache);
}

// Returns the key only if the contract's expiry matches exactly. Never falls back to another expiry.
async function lookupExpiredKey(equityKey, expiry) {
  const body = await upstox.get("/v2/expired-instruments/future/contract", {
    instrument_key: equityKey,
    expiry_date: expiry,
  });
  const match = (body.data || []).find(
    (c) => c.instrument_key && toIsoDateFromUpstox(c.expiry) === expiry
  );
  return match?.instrument_key ?? null;
}

/**
 * requests: [{ symbol, equity_key, expiry_date }]  (expiry_date comes from NSE for that trading day)
 * Returns Map<"SYMBOL|EXPIRY", { futures_key, expiry_source } | { error }>
 *
 * Order: live instrument file (no API call) -> disk cache -> Upstox expired lookup (once per contract).
 */
async function resolveFutureKeys(requests, todayDate) {
  const live = await getLiveFuturesIndex(todayDate);
  const cache = await loadKeyCache();
  const resolved = new Map();
  let added = false;

  for (const { symbol, equity_key, expiry_date } of requests) {
    const id = `${symbol}|${expiry_date}`;

    const liveHit = (live.bySymbol.get(symbol) || []).find((c) => c.expiry_date === expiry_date);
    if (liveHit) {
      resolved.set(id, { futures_key: liveHit.instrument_key, expiry_source: "live" });
      continue;
    }

    if (cache[id]) {
      resolved.set(id, cache[id]);
      continue;
    }

    if (!equity_key) {
      resolved.set(id, { error: "no equity key to look up expired contract" });
      continue;
    }

    try {
      const key = await lookupExpiredKey(equity_key, expiry_date);
      if (!key) {
        resolved.set(id, { error: `no expired contract key for expiry ${expiry_date}` });
        continue;
      }
      cache[id] = { futures_key: key, expiry_source: "expired" };
      resolved.set(id, cache[id]);
      added = true;
    } catch (error) {
      resolved.set(id, { error: `lookup failed: ${error.message}` });
    }
  }

  if (added) await saveKeyCache(cache);
  return resolved;
}

module.exports = { resolveFutureKeys, todayIst };