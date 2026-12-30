const upstox = require("./limitedUpstox");
const { toCandleObjects } = require("../common/candle.schema");

async function getEquityCandles(equityKey, date) {
  if (!equityKey) {
    throw new Error("Missing equity instrument key");
  }

  const key = encodeURIComponent(equityKey);
  const body = await upstox.get(`/v3/historical-candle/${key}/minutes/1/${date}/${date}`);

  return toCandleObjects(body.data?.candles || []);
}

module.exports = { getEquityCandles };
