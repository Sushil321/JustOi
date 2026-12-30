// WebSocket (the SDK authorizes, connects and decodes) plus today's candles from 09:15.
const UpstoxClient = require("upstox-js-sdk");
const env = require("../../config/env");
const upstox = require("../../clients/upstox.client");
const { toCandleObjects } = require("../common/candle.schema");
const { istMinuteOfDay, SESSION_START_MIN, SESSION_END_MIN } = require("../market/marketUtils");
const { mapWithConcurrency } = require("../../utils/concurrencyUtils");
const orderflow = require("../orderflow/orderflow.service");


const istNow = () => istMinuteOfDay(new Date());

function connect(stocks, data, onMessage) {
  const keys = new Map();
  for (const s of stocks) {
    keys.set(s.equity_key, { symbol: s.symbol, type: "eq" });
    keys.set(s.futures_key, { symbol: s.symbol, type: "fut" });
  }

  UpstoxClient.ApiClient.instance.authentications["OAUTH2"].accessToken = env.upstoxAccessToken;
  const streamer = new UpstoxClient.MarketDataStreamerV3();
  streamer.autoReconnect(true, 5, 1000);
  streamer.on("open", () => streamer.subscribe([...keys.keys()], "full"));
  streamer.on("error", (error) => console.warn(`[live] socket: ${error.message || error}`));
  streamer.on("message", (buffer) => {
    const message = JSON.parse(buffer.toString("utf-8"));
    for (const [key, feed] of Object.entries(message.feeds || {})) {
      const info = keys.get(key);
      const ff = feed.fullFeed?.marketFF;
      if (!info || !ff) continue;
      onMessage();

      const quote = data.get(info.symbol).quote;
      const price = Number(ff.ltpc?.ltp);
      if (info.type === "eq") {
        orderflow.record(info.symbol, ff);
        if (price > 0) quote.p = price;
        if (ff.vtt != null) quote.v = Number(ff.vtt);
        
      } else {
        if (price > 0) quote.f = price;
        if (Number(ff.oi) > 0) quote.oi = Number(ff.oi);
      }
    }
  });
  streamer.connect();
  return streamer;
}

// Completed minutes only; the current minute comes from the socket.
async function fetchToday(key, withOi) {
  const body = await upstox.get(
    `/v3/historical-candle/intraday/${encodeURIComponent(key)}/minutes/1`
  );
  const now = istNow();
  return toCandleObjects(body.data?.candles || [], { withOi })
    .map((c) => ({ ...c, minute: istMinuteOfDay(c.time) }))
    .filter((c) => c.minute >= SESSION_START_MIN && c.minute <= SESSION_END_MIN && c.minute < now);
}

async function backfill(stocks, data, progress) {
  Object.assign(progress, { done: 0, total: stocks.length, failed: [] });
  await mapWithConcurrency(stocks, 8, async (s) => {
    const d = data.get(s.symbol);
    try {
      let volume = 0;
      for (const c of await fetchToday(s.equity_key, false)) {
        volume += c.volume;
        d.eq.set(c.minute, { p: c.close, v: volume });
      }
      for (const c of await fetchToday(s.futures_key, true)) {
        d.fut.set(c.minute, c.oi > 0 ? { f: c.close, oi: c.oi } : { f: c.close });
      }
    } catch (error) {
      progress.failed.push({ symbol: s.symbol, reason: error.message });
    }
    progress.done++;
  });
}

module.exports = { connect, backfill, istNow };
