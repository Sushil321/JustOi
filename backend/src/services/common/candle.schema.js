
// Upstox candle format:
// [timestamp, open, high, low, close, volume, oi]
//
// Equity candles normally do not contain OI.
// Futures candles should contain OI.

function toCandleObjects(
  rawCandles,
  { withOi = false } = {}
) {
  if (!Array.isArray(rawCandles)) {
    return [];
  }

  return rawCandles
    .filter(
      (row) =>
        Array.isArray(row) &&
        row.length >= 6
    )
    .map((row) => {
      const [
        time,
        open,
        high,
        low,
        close,
        volume,
        oi,
      ] = row;

      const candle = {
        time: String(time),
        open: Number(open),
        high: Number(high),
        low: Number(low),
        close: Number(close),
        volume: Number(volume) || 0,
      };

      if (withOi) {
        candle.oi =
          oi === null ||
          oi === undefined ||
          oi === ""
            ? null
            : Number.isFinite(Number(oi))
              ? Number(oi)
              : null;
      }

      return candle;
    })
    .filter(
      (c) =>
        c.time &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close)
    )
    .sort(
      (a, b) =>
        a.time.localeCompare(b.time)
    );
}

module.exports = {
  toCandleObjects,
};
