const upstox = require("./limitedUpstox");
const { toCandleObjects } = require("../common/candle.schema");

async function getFuturesCandles(futuresKey, date, expirySource) {
  if (!futuresKey) {
    throw new Error("Missing futures instrument key");
  }

  const key = encodeURIComponent(futuresKey);
  const url =
    expirySource === "live"
      ? `/v3/historical-candle/${key}/minutes/1/${date}/${date}`
      : `/v2/expired-instruments/historical-candle/${key}/1minute/${date}/${date}`;

  const body = await upstox.get(url);

  return toCandleObjects(body.data?.candles || [], { withOi: true });
}

module.exports = { getFuturesCandles };
