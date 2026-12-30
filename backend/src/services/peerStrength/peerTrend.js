// The trend turns only when a candle CLOSES beyond where the move started.
const NEAR_PCT = 0.1; // bullish/bearish only if the close is within this % of the high/low
const SMALL_PCT = 0.2; // pullback close under this % from the highest/lowest body is small
const MAX_GIVEBACK = 0.5; // of the move
const FLAT_BARS = 6; // 30 minutes without progress...
const FLAT_RANGE = 2.5; // ...inside this many average candles = sideways

// s = 1 bullish, -1 bearish (mirrored, so rules are written once)
const view = (c, s) => ({
  open: s * c.open,
  close: s * c.close,
  high: s > 0 ? c.high : -c.low,
  low: s > 0 ? c.low : -c.high,
});

// bars = completed 5m candles, minutes = 1m candles after the last 5m bar
function judge(bars, minutes, average) {
  let dir = 0;
  let hi = bars[0].high;
  let lo = bars[0].low;
  let protect = null; // direction flips only if a candle closes beyond this
  let event = null;
  let top = -Infinity; // highest candle body of the move (in dir space)
  let resting, run, maxRun, counter, since, dip;
  const reset = () => {
    resting = false; run = 0; maxRun = 0; counter = false; since = 0; dip = 0;
  };
  reset();

  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i];
    event = null;
    const flipped = dir && bar.close * dir < protect * dir;
    const fresh = !dir && (bar.close > hi || bar.close < lo);

    if (fresh || flipped) {
      const next = flipped ? -dir : bar.close > hi ? 1 : -1;
      protect = next > 0 ? lo : hi; // where the new move started
      dir = next;
      event = "break";
      top = -Infinity;
      reset();
    } else if (dir) {
      const now = view(bar, dir);
      const before = view(bars[i - 1], dir);
      const extreme = dir * (dir > 0 ? hi : lo);

      // No opposite candle yet: a same-colour candle making a new high continues it.
      const extends_ = !resting && now.close > now.open && now.high > extreme;

      // A breakout needs a close beyond the high/low of the whole move.
      if (now.close > extreme || extends_) {
        event = now.close > extreme && resting ? "break" : "impulse";
        reset();
      } else {
        // A new high/low (even a wick) is still progress, not sideways.
        since = now.high > extreme ? 0 : since + 1;
        // 2nd opposite candle counts only if it closes beyond the 1st one's low (bearish: high).
        // Only an opposite-colour candle is a pullback.
        const against = now.close < now.open;
        if (!against) run = 0;
        else run = run && now.close < before.low ? run + 1 : 1;
        maxRun = Math.max(maxRun, run);
        if (against) counter = true;
        // Deepest close of this pullback, measured from the highest body.
        if (counter) dip = Math.max(dip, top - now.close);
        resting = counter || since >= FLAT_BARS;
      }
    }

    if (dir) top = Math.max(top, dir * bar.open, dir * bar.close);
    hi = Math.max(hi, bar.high);
    lo = Math.min(lo, bar.low);
  }

  const price = minutes.at(-1)?.close ?? bars.at(-1).close;
  const recent = bars.slice(-FLAT_BARS).map((b) => b.close);
  const flat =
    recent.length === FLAT_BARS &&
    Math.max(...recent) - Math.min(...recent) <= FLAT_RANGE * average;
  // trend = the underlying move, direction = the signal used for the score
  const trend = dir > 0 ? "bullish" : dir < 0 ? "bearish" : null;
  const neutral = (setup) => ({ trend, direction: "neutral", setup });

  // 1-minute check: price is across a level but the 5m candle is still open.
  // It scores early; trend and "closed" still wait for the 5m close.
  const early = (direction, setup) => ({ trend, direction, setup });
  const up = dir < 0 ? protect : hi;
  const down = dir > 0 ? protect : lo;
  if (minutes.length) {
    if (price > up && (dir <= 0 || resting)) return early("bullish", "Bullish breakout phase (wait for close)");
    if (price < down && (dir >= 0 || resting)) return early("bearish", "Bearish breakdown phase (wait for close)");
  }

  if (!dir) {
    if (flat) return neutral("Sideways");
    // "Near" is judged on the 5-minute close only.
    const last = bars.at(-1).close;
    if (price <= hi && last <= hi && hi - last <= (NEAR_PCT / 100) * hi) return { trend: "bullish", direction: "bullish", setup: "Approaching breakout" };
    if (price >= lo && last >= lo && last - lo <= (NEAR_PCT / 100) * lo) return { trend: "bearish", direction: "bearish", setup: "Approaching breakdown" };
    return neutral("No trend yet");
  }

  const name = dir > 0 ? "Bullish" : "Bearish";
  const signal = (setup) => ({ trend, direction: trend, setup });
  if (event === "break") return signal(dir > 0 ? "Breakout closed" : "Breakdown closed");

  // Distance of the 5m close from the high (bullish) / low (bearish) wick.
  const peak = dir * (dir > 0 ? hi : lo);
  const close = dir * bars.at(-1).close;
  const given = peak - close;
  const size = peak - dir * protect;
  const near = given <= (NEAR_PCT / 100) * Math.abs(peak);

  if (event === "impulse") return signal(`${name} impulse`);
  if (near && run < 2) {
    return signal(dir > 0 ? "Approaching breakout" : "Approaching breakdown");
  }
  if (since >= FLAT_BARS && flat) return neutral("Sideways");
  if (maxRun >= 2 || (counter && given > MAX_GIVEBACK * size)) {
    return neutral(`${name} deep pullback`);
  }
  if (counter) {
    // Small as long as no close in this pullback reached SMALL_PCT.
    const small = dip < (SMALL_PCT / 100) * Math.abs(close);
    return small ? signal(`${name} small pullback`) : neutral(`${name} pullback`);
  }
  return neutral(`${name}, away from ${dir > 0 ? "high" : "low"}`);
}

module.exports = { judge };