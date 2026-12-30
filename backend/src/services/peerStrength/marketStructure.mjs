const SESSION_START_MINUTES = 9 * 60 + 15;
const SESSION_END_MINUTES = 15 * 60 + 15;

function getIndiaTimeParts(timestamp) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(timestamp));

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return {
    hour: Number(values.hour),
    minute: Number(values.minute),
  };
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function timeLabel(totalMinutes) {
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(
    totalMinutes % 60,
  ).padStart(2, "0")}`;
}

function timeToMinutes(value) {
  if (value == null) return null;

  const text = String(value);
  const match = text.match(/^(\d{2}):(\d{2})$/);

  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);

    if (hour > 23 || minute > 59) return null;

    return hour * 60 + minute;
  }

  if (text.includes("T")) {
    const date = new Date(text);

    if (Number.isNaN(date.getTime())) return null;

    const { hour, minute } = getIndiaTimeParts(date.getTime());
    return hour * 60 + minute;
  }

  return null;
}

/**
 * Aggregate one-minute candles into completed five-minute candles.
 *
 * Minute timestamps represent the start of each minute.
 * A five-minute candle is completed only when its end time is at or
 * before replayTime (the 10:00 candle appears at 10:05, not before).
 *
 * A bucket is not thrown away when one or two minute candles are missing
 * from the API data. `minuteCount` and `missingMinutes` tell you when this
 * happened.
 */
export function buildCompletedFiveMinuteCandles(
  minuteCandles,
  date,
  replayTime,
) {
  const cutoff = new Date(`${date}T${replayTime}:00+05:30`).getTime();
  const replayMinutes = timeToMinutes(replayTime);

  if (!Number.isFinite(cutoff) || replayMinutes === null) {
    throw new Error("Invalid replay date or time.");
  }

  const buckets = new Map();

  for (const candle of minuteCandles) {
    const timestamp = new Date(candle.timestamp).getTime();

    if (!Number.isFinite(timestamp) || timestamp >= cutoff) continue;

    const { hour, minute } = getIndiaTimeParts(timestamp);
    const minutesSinceMidnight = hour * 60 + minute;

    if (
      minutesSinceMidnight < SESSION_START_MINUTES ||
      minutesSinceMidnight >= SESSION_END_MINUTES
    ) {
      continue;
    }

    const sessionOffset = minutesSinceMidnight - SESSION_START_MINUTES;
    const bucketIndex = Math.floor(sessionOffset / 5);

    if (!buckets.has(bucketIndex)) buckets.set(bucketIndex, []);

    buckets.get(bucketIndex).push({
      ...candle,
      timestampMs: timestamp,
      minuteOfSession: sessionOffset,
    });
  }

  const completed = [];

  for (const [bucketIndex, minutes] of buckets) {
    const startMinutes = SESSION_START_MINUTES + bucketIndex * 5;
    const endMinutes = startMinutes + 5;

    // Candle is still forming at replayTime.
    if (endMinutes > replayMinutes) continue;

    minutes.sort((a, b) => a.timestampMs - b.timestampMs);

    const open = toNumber(minutes[0].open);
    const close = toNumber(minutes[minutes.length - 1].close);
    const highs = minutes
      .map((candle) => toNumber(candle.high))
      .filter((value) => value !== null);
    const lows = minutes
      .map((candle) => toNumber(candle.low))
      .filter((value) => value !== null);
    const volumes = minutes.map((candle) => toNumber(candle.volume));

    if (
      open === null ||
      close === null ||
      highs.length === 0 ||
      lows.length === 0
    ) {
      continue;
    }

    completed.push({
      timestamp: minutes[0].timestamp,
      startTime: timeLabel(startMinutes),
      endTime: timeLabel(endMinutes),
      open,
      high: Math.max(...highs),
      low: Math.min(...lows),
      close,
      volume: volumes.reduce((total, value) => total + (value ?? 0), 0),
      minuteCount: minutes.length,
      missingMinutes: 5 - minutes.length,
      confirmed: true,
    });
  }

  return completed.sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
}

/**
 * A swing requires two completed candles on either side.
 * It becomes available when the second following candle closes.
 */
/** Two-left / two-right swing test for one candle (needs 2 candles each side). */
function swingTypesAt(candles, index) {
  const current = candles[index];
  const previous = candles.slice(index - 2, index);
  const next = candles.slice(index + 1, index + 3);

  return {
    high:
      previous.every((candle) => current.high > candle.high) &&
      next.every((candle) => current.high > candle.high),
    low:
      previous.every((candle) => current.low < candle.low) &&
      next.every((candle) => current.low < candle.low),
  };
}

export function detectConfirmedSwings(candles) {
  const swings = [];

  for (let index = 2; index < candles.length - 2; index += 1) {
    const current = candles[index];
    const types = swingTypesAt(candles, index);
    const confirmedAt = candles[index + 2].endTime;

    if (types.high) {
      swings.push({
        type: "high",
        index,
        time: current.endTime,
        confirmedAt,
        price: current.high,
      });
    }

    if (types.low) {
      swings.push({
        type: "low",
        index,
        time: current.endTime,
        confirmedAt,
        price: current.low,
      });
    }
  }

  return swings.sort((a, b) => a.index - b.index);
}

function removeRepeatedSwingTypes(swings) {
  const result = [];

  for (const swing of swings) {
    const previous = result[result.length - 1];

    if (!previous || previous.type !== swing.type) {
      result.push(swing);
      continue;
    }

    const isMoreExtreme =
      swing.type === "high"
        ? swing.price > previous.price
        : swing.price < previous.price;

    if (isMoreExtreme) result[result.length - 1] = swing;
  }

  return result;
}

function makeImpulse({
  candles,
  direction,
  startIndex,
  endIndex,
  startPrice,
  endPrice,
  confirmedAt,
  source,
}) {
  const size = Math.abs(endPrice - startPrice);

  if (size <= 0 || startPrice <= 0 || startIndex >= endIndex) {
    return null;
  }

  return {
    type: source,
    direction,
    startIndex,
    endIndex,
    startTime: candles[startIndex].startTime,
    endTime: candles[endIndex].endTime,
    confirmedAt,
    startPrice,
    endPrice,
    size,
    sizePercent: Number(((size / startPrice) * 100).toFixed(4)),
    candleCount: endIndex - startIndex + 1,
    confirmed: true,
  };
}

/**
 * Research hypothesis: select the largest percentage move
 * from an earlier session extreme to a confirmed swing.
 * (Legacy candidate list, kept for compatibility. The engine does not use it.)
 */
export function detectPrimaryImpulse(candles, swings) {
  const candidates = [];

  for (const swing of swings) {
    if (swing.index <= 0) continue;

    if (swing.type === "high") {
      let lowestLow = Infinity;
      let lowestIndex = -1;

      for (let index = 0; index < swing.index; index += 1) {
        if (candles[index].low < lowestLow) {
          lowestLow = candles[index].low;
          lowestIndex = index;
        }
      }

      if (lowestIndex >= 0) {
        const candidate = makeImpulse({
          candles,
          direction: "bullish",
          startIndex: lowestIndex,
          endIndex: swing.index,
          startPrice: lowestLow,
          endPrice: swing.price,
          confirmedAt: swing.confirmedAt,
          source: "primary",
        });

        if (candidate) candidates.push(candidate);
      }
    }

    if (swing.type === "low") {
      let highestHigh = -Infinity;
      let highestIndex = -1;

      for (let index = 0; index < swing.index; index += 1) {
        if (candles[index].high > highestHigh) {
          highestHigh = candles[index].high;
          highestIndex = index;
        }
      }

      if (highestIndex >= 0) {
        const candidate = makeImpulse({
          candles,
          direction: "bearish",
          startIndex: highestIndex,
          endIndex: swing.index,
          startPrice: highestHigh,
          endPrice: swing.price,
          confirmedAt: swing.confirmedAt,
          source: "primary",
        });

        if (candidate) candidates.push(candidate);
      }
    }
  }

  if (candidates.length === 0) {
    return {
      selected: null,
      candidates: [],
      definition: "largest_confirmed_session_extreme_to_swing_percentage_move",
    };
  }

  candidates.sort((a, b) => {
    if (b.sizePercent !== a.sizePercent) {
      return b.sizePercent - a.sizePercent;
    }

    return a.endIndex - b.endIndex;
  });

  return {
    selected: candidates[0],
    candidates,
    definition: "largest_confirmed_session_extreme_to_swing_percentage_move",
  };
}

/**
 * Internal impulse: latest adjacent alternating pair of swings.
 */
export function detectLatestImpulse(candles, swings) {
  const alternatingSwings = removeRepeatedSwingTypes(swings);
  const candidates = [];

  for (let index = 0; index < alternatingSwings.length - 1; index += 1) {
    const first = alternatingSwings[index];
    const second = alternatingSwings[index + 1];

    let direction;
    let lowSwing;
    let highSwing;

    if (first.type === "low" && second.type === "high") {
      direction = "bullish";
      lowSwing = first;
      highSwing = second;
    } else if (first.type === "high" && second.type === "low") {
      direction = "bearish";
      highSwing = first;
      lowSwing = second;
    } else {
      continue;
    }

    const startIndex = Math.min(lowSwing.index, highSwing.index);
    const endIndex = Math.max(lowSwing.index, highSwing.index);

    const candidate = makeImpulse({
      candles,
      direction,
      startIndex,
      endIndex,
      startPrice: direction === "bullish" ? lowSwing.price : highSwing.price,
      endPrice: direction === "bullish" ? highSwing.price : lowSwing.price,
      confirmedAt:
        direction === "bullish" ? highSwing.confirmedAt : lowSwing.confirmedAt,
      source: "internal",
    });

    if (candidate) candidates.push(candidate);
  }

  return candidates[candidates.length - 1] ?? null;
}

/* ------------------------------------------------------------------ */
/*  CONFIGURATION                                                      */
/*  Every number below is a RESEARCH ASSUMPTION. None of it is         */
/*  validated, none of it is a proven trading edge. Change it through  */
/*  the `config` option, never by editing the engine.                  */
/* ------------------------------------------------------------------ */

const EPSILON = 1e-9;
const round2 = (value) => Number(value.toFixed(2));

function finiteNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;

  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  return null;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deepFreeze(object) {
  Object.values(object).forEach((value) => {
    if (value && typeof value === "object") deepFreeze(value);
  });

  return Object.freeze(object);
}

function cloneJson(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function mergeConfig(base, overrides) {
  const merged = {};

  for (const key of Object.keys(base)) {
    const baseValue = base[key];
    const override = overrides ? overrides[key] : undefined;

    if (isPlainObject(baseValue)) {
      merged[key] = mergeConfig(
        baseValue,
        isPlainObject(override) ? override : {},
      );
    } else if (override !== undefined) {
      merged[key] = Array.isArray(override) ? [...override] : override;
    } else {
      merged[key] = Array.isArray(baseValue) ? [...baseValue] : baseValue;
    }
  }

  return merged;
}

export const DEFAULT_MARKET_STRUCTURE_CONFIG = deepFreeze({
  version: "market-structure-v7",

  impulseStart: {
    // How Impulse 1 is identified (no seed given).
    //
    // "two_candle_momentum" (default):
    //   The first `momentumCandles` completed candles of the session are all
    //   green (bullish impulse) or all red (bearish impulse). Impulse 1 then
    //   exists as soon as the last of those candles CLOSES (09:25 for two
    //   candles from 09:15) and keeps developing with every new candle. It
    //   uses only candles that already exist, so there is no look-ahead.
    //   If the opening candles are mixed (or not consecutive) the engine
    //   falls back to the swing rule below and reports an
    //   AWAITING_IMPULSE_DIRECTION diagnostic until something qualifies.
    //
    // "swing":
    //   The first confirmed 2-left/2-right swing (known 2 candles later).
    mode: "two_candle_momentum",
    momentumCandles: 2,
    // true: the first candle must be the 09:15 session-open candle, so a
    // data set that starts mid-day is never labelled as an opening impulse.
    requireSessionOpen: true,
    openingBreak: true,
    openingBreakCandles: 3,
    openingBreakBasis: "close",
    firstCandleImpulse: true,
    firstCandleMinMovePct: 1,
    firstCandleMoveBasis: "range",
    openingEngulf: true,
  },

  pullback: {
    // A breakout qualifies only after this many COUNTED pullback candles.
    minCountedCandles: 2,
    // From this impulse number on, a correction must contain at least one
    // opposite-colour candle. Same-colour "extension" candles only count
    // once that candle exists.
    minImpulseNumberRequiringOppositeCandle: 2,
    // In Impulse 1 a same-colour candle whose low (bullish) / high (bearish)
    // goes beyond the PREVIOUS candle's may open a correction by itself.
    allowExtensionCandidateInInitialImpulse: true,
  },

  breakout: {
    // A close beyond the frozen level is a NEW breakout event only when the
    // previous close was not already beyond it. This stops "re-breaking" a
    // level that price never came back inside of (after a nonqualifying
    // breakout the frozen level is kept, so price can sit beyond it).
    requireLevelCross: true,
    // false: a close exactly at the frozen level is recorded as an
    // EQUAL_LEVEL_CLOSE boundary event and does not count as a breakout.
    // true: it is handled like a strict close-breakout (lower quality).
    equalCloseCountsAsBreakout: false,
    // false (spec): the frozen level never moves after a nonqualifying
    // breakout, even if the impulse then makes a higher high.
    // true: when the NEXT pullback opens and the impulse has meanwhile
    // developed a more extreme high/low than the frozen level, the level is
    // re-frozen there and a LEVEL_REFROZEN event records the old price.
    refreezeAfterNonqualifyingBreakout: true,
  },

  structure: {
    // Not in the original spec: halt when a candle CLOSES beyond the start of
    // the active impulse (the whole impulse has been retraced). Without it
    // retracement would run past 100% and counts would keep growing on a
    // dead structure. Needs the owner's approval.
    invalidateOnCloseBeyondImpulseStart: true,
  },

  retracement: {
    thresholds: [10, 20, 30, 40, 50],
    extendedThresholds: [10, 20, 30, 40, 50, 60],
    extendedFromImpulseNumber: 3,
  },

  quality: {
    // Volume, OI, RVOL, breadth and peer data are deliberately excluded.
    weights: { bodyPosition: 0.7, extension: 0.3 },
    // Body outside the level >= this percent earns the full body score.
    bodyOutsideFullScorePct: 80,
    // Score used when the body has zero length (open === close).
    zeroBodyScore: 40,
    extension: {
      // extension = |close - level| / impulse range (level - impulse start)
      fullScoreAtOrBelow: 0.25,
      zeroScoreAtOrAbove: 1.0,
      extendedClassificationAt: 0.5,
    },
    // An equal-level close can never score above this.
    equalCloseMaxScore: 40,
    grades: { high: 70, medium: 40 },
  },

  postBreakout: {
    // null = metrics are always provisional. A number = measure over the
    // first N candles and report "horizon_complete" once N exist.
    horizonCandles: null,
  },
});

/* ------------------------------------------------------------------ */
/*  CANDLE VALIDATION                                                  */
/* ------------------------------------------------------------------ */

function coerceCandle(raw) {
  if (!isPlainObject(raw)) return { error: "NOT_AN_OBJECT" };

  const open = finiteNumber(raw.open);
  const high = finiteNumber(raw.high);
  const low = finiteNumber(raw.low);
  const close = finiteNumber(raw.close);

  if (open === null || high === null || low === null || close === null) {
    return { error: "NON_NUMERIC_OHLC" };
  }

  if (open <= 0 || high <= 0 || low <= 0 || close <= 0) {
    return { error: "NON_POSITIVE_PRICE" };
  }

  if (
    high < low ||
    high < Math.max(open, close) ||
    low > Math.min(open, close)
  ) {
    return { error: "INCONSISTENT_OHLC" };
  }

  let startMinutes = timeToMinutes(raw.startTime);
  let endMinutes = timeToMinutes(raw.endTime);

  if (startMinutes === null && endMinutes === null && raw.timestamp != null) {
    startMinutes = timeToMinutes(raw.timestamp);
  }

  if (endMinutes === null && startMinutes !== null)
    endMinutes = startMinutes + 5;
  if (startMinutes === null && endMinutes !== null)
    startMinutes = endMinutes - 5;

  if (startMinutes === null || endMinutes === null) {
    return { error: "MISSING_OR_INVALID_TIME" };
  }

  return {
    value: {
      timestamp: raw.timestamp ?? null,
      startTime: timeLabel(startMinutes),
      endTime: timeLabel(endMinutes),
      startMinutes,
      endMinutes,
      open,
      high,
      low,
      close,
      volume: raw.volume ?? null, // carried through, never used for decisions
      zeroRange: high === low,
      index: -1,
    },
  };
}

/**
 * Validates and orders candles. Deterministic rules:
 *  - malformed candles are dropped with a diagnostic
 *  - input is sorted by completion time (stable)
 *  - duplicate completion times: the FIRST occurrence is kept
 *  - candles completed after `asOf` are ignored
 *  - gaps (not 5 minutes apart) and zero-range candles are reported, kept
 */
export function normalizeCandles(candles, { asOf = null } = {}) {
  if (!Array.isArray(candles)) throw new TypeError("candles must be an array");

  const diagnostics = [];
  const asOfMinutes =
    asOf === null || asOf === undefined ? null : timeToMinutes(asOf);

  if (asOf !== null && asOf !== undefined && asOfMinutes === null) {
    throw new Error("Invalid asOf time. Expected HH:mm.");
  }

  const parsed = [];

  candles.forEach((raw, inputIndex) => {
    const result = coerceCandle(raw);

    if (result.error) {
      diagnostics.push({
        code: "MALFORMED_CANDLE",
        reason: result.error,
        inputIndex,
      });
      return;
    }

    parsed.push({ ...result.value, inputIndex });
  });

  for (let i = 1; i < parsed.length; i += 1) {
    if (parsed[i].endMinutes < parsed[i - 1].endMinutes) {
      diagnostics.push({ code: "OUT_OF_ORDER_INPUT_SORTED" });
      break;
    }
  }

  const sorted = [...parsed].sort(
    (a, b) => a.endMinutes - b.endMinutes || a.inputIndex - b.inputIndex,
  );

  const unique = [];

  for (const candle of sorted) {
    const last = unique[unique.length - 1];

    if (last && last.endMinutes === candle.endMinutes) {
      diagnostics.push({
        code: "DUPLICATE_CANDLE",
        endTime: candle.endTime,
        inputIndex: candle.inputIndex,
        kept: "first",
      });
      continue;
    }

    unique.push(candle);
  }

  const visible =
    asOfMinutes === null
      ? unique
      : unique.filter((candle) => candle.endMinutes <= asOfMinutes);

  if (visible.length !== unique.length) {
    diagnostics.push({
      code: "CANDLES_AFTER_REPLAY_TIME_IGNORED",
      count: unique.length - visible.length,
    });
  }

  visible.forEach((candle, index) => {
    candle.index = index;

    if (index > 0 && candle.endMinutes - visible[index - 1].endMinutes !== 5) {
      diagnostics.push({
        code: "GAP_BEFORE_CANDLE",
        endTime: candle.endTime,
        index,
      });
    }

    if (candle.zeroRange) {
      diagnostics.push({
        code: "ZERO_RANGE_CANDLE",
        endTime: candle.endTime,
        index,
      });
    }
  });

  return { candles: visible, diagnostics };
}

/* ------------------------------------------------------------------ */
/*  GEOMETRY, RETRACEMENT, QUALITY SCORE (pure functions)              */
/* ------------------------------------------------------------------ */

/**
 * Where the candle BODY [open, close] sits relative to the frozen level.
 *
 * Bullish: the level is the impulse high; "inside" is the part of the body
 * at or below it, "outside" the part above it. Bearish is the mirror image
 * around the impulse low.
 *  - body entirely beyond the level -> 0% inside / 100% outside
 *  - body entirely on the pre-breakout side -> 100% inside / 0% outside
 *  - open === close -> zero body: percentages are null, reason ZERO_BODY
 *  - non-finite input or inconsistent high/low -> status "invalid"
 * Candle high/low are used only to validate input, never for the split.
 */
export function computeBodyPosition(candle, level, direction) {
  const invalid = (reason) => ({
    status: "invalid",
    reason,
    bodyLength: null,
    insideLength: null,
    outsideLength: null,
    insidePercent: null,
    outsidePercent: null,
    position: null,
    closeSide: null,
  });

  if (!candle || (direction !== "bullish" && direction !== "bearish")) {
    return invalid("INVALID_INPUT");
  }

  const open = finiteNumber(candle.open);
  const close = finiteNumber(candle.close);
  const levelPrice = finiteNumber(level);

  if (open === null || close === null || levelPrice === null) {
    return invalid("INVALID_INPUT");
  }

  if (candle.high !== undefined || candle.low !== undefined) {
    const high = finiteNumber(candle.high);
    const low = finiteNumber(candle.low);

    if (
      high === null ||
      low === null ||
      high < low ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    ) {
      return invalid("INVALID_RANGE");
    }
  }

  const sign = direction === "bullish" ? 1 : -1;
  const o = sign * open;
  const c = sign * close;
  const l = sign * levelPrice;
  const bodyLow = Math.min(o, c);
  const bodyHigh = Math.max(o, c);
  const length = bodyHigh - bodyLow;

  const closeSide =
    c > l + EPSILON
      ? "beyond"
      : Math.abs(c - l) <= EPSILON
        ? "at_level"
        : "inside";

  if (length <= EPSILON) {
    return {
      status: "ok",
      reason: "ZERO_BODY",
      bodyLength: 0,
      insideLength: null,
      outsideLength: null,
      insidePercent: null,
      outsidePercent: null,
      position: "zero_body",
      closeSide,
    };
  }

  const inside = Math.max(0, Math.min(bodyHigh, l) - bodyLow);
  const outside = Math.max(0, bodyHigh - Math.max(bodyLow, l));

  return {
    status: "ok",
    reason: null,
    bodyLength: round2(length),
    insideLength: round2(inside),
    outsideLength: round2(outside),
    insidePercent: round2((inside / length) * 100),
    outsidePercent: round2((outside / length) * 100),
    position:
      outside <= EPSILON
        ? "entirely_inside"
        : inside <= EPSILON
          ? "entirely_outside"
          : "straddles_level",
    closeSide,
  };
}

/** Which retracement reference thresholds apply to an impulse number. */
export function retracementThresholdsFor(
  impulseNumber,
  config = DEFAULT_MARKET_STRUCTURE_CONFIG,
) {
  return impulseNumber >= config.retracement.extendedFromImpulseNumber
    ? [...config.retracement.extendedThresholds]
    : [...config.retracement.thresholds];
}

/**
 * Retracement of a correction against the active impulse.
 *   range = |established extreme - impulse start|   (denominator)
 *   depth = distance the correction extreme went back from that extreme
 * Zero/negative range or bad input returns percent null WITH a reason.
 * Thresholds are measurements only. They never reject anything.
 */
export function measureRetracement(
  {
    direction,
    impulseStart,
    extremeAtStart,
    correctionExtreme,
    impulseNumber = 1,
  },
  config = DEFAULT_MARKET_STRUCTURE_CONFIG,
) {
  const list = retracementThresholdsFor(impulseNumber, config);

  const empty = (reason) => ({
    percent: null,
    reason,
    impulseRange: null,
    depth: null,
    thresholds: list.map((threshold) => ({
      threshold,
      reached: null,
      withinThreshold: null,
    })),
    thresholdsPassed: null,
  });

  const start = finiteNumber(impulseStart);
  const extreme = finiteNumber(extremeAtStart);
  const correction = finiteNumber(correctionExtreme);

  if (
    start === null ||
    extreme === null ||
    correction === null ||
    (direction !== "bullish" && direction !== "bearish")
  ) {
    return empty("INVALID_INPUT");
  }

  const range = direction === "bullish" ? extreme - start : start - extreme;

  if (!(range > 0)) return empty("NON_POSITIVE_IMPULSE_RANGE");

  const rawDepth =
    direction === "bullish" ? extreme - correction : correction - extreme;
  const depth = Math.max(0, rawDepth);
  const exact = (depth / range) * 100;

  const thresholds = list.map((threshold) => ({
    threshold,
    reached: exact >= threshold - EPSILON,
    withinThreshold: exact <= threshold + EPSILON,
  }));

  return {
    percent: round2(exact),
    reason: rawDepth < 0 ? "CORRECTION_BEYOND_EXTREME_CLAMPED_TO_ZERO" : null,
    impulseRange: round2(range),
    depth: round2(depth),
    thresholds,
    thresholdsPassed: Object.fromEntries(
      thresholds.map((item) => [item.threshold, item.withinThreshold]),
    ),
  };
}

/**
 * Transparent 0-100 research score of ONE breakout candle. Not a win
 * probability and not a trading accuracy.
 *
 *  body component      = min(outside% / bodyOutsideFullScorePct, 1) * 100
 *                        (zero body -> zeroBodyScore)
 *  extension component = |close - level| / impulse range
 *                        100 at or below fullScoreAtOrBelow, 0 at or above
 *                        zeroScoreAtOrAbove, linear in between.
 *                        Impulse range <= 0 -> component skipped.
 *  score = weighted mean of the available components (weights renormalised)
 *  equal-level close  -> score capped at equalCloseMaxScore
 * Volume, OI, RVOL, breadth, peers and future candles are never used.
 */
export function scoreBreakoutQuality(input, qualityConfig) {
  const q = qualityConfig ?? DEFAULT_MARKET_STRUCTURE_CONFIG.quality;
  const reasonCodes = [];
  const body = computeBodyPosition(input, input.level, input.direction);
  const sign = input.direction === "bullish" ? 1 : -1;

  const level = finiteNumber(input.level);
  const start = finiteNumber(input.impulseStart);
  const close = finiteNumber(input.close);

  const range =
    level !== null && start !== null ? sign * (level - start) : null;
  const extension =
    range !== null && range > 0 && close !== null
      ? (sign * (close - level)) / range
      : null;

  if (range === null || !(range > 0))
    reasonCodes.push("EXTENSION_RANGE_UNAVAILABLE");

  const components = [];

  let bodyScore = null;

  if (body.status !== "ok") {
    reasonCodes.push(`BODY_${body.reason}`);
  } else if (body.outsidePercent === null) {
    bodyScore = q.zeroBodyScore;
    reasonCodes.push("ZERO_BODY");
  } else {
    bodyScore =
      Math.min(body.outsidePercent / q.bodyOutsideFullScorePct, 1) * 100;
  }

  components.push({
    name: "bodyPosition",
    weight: q.weights.bodyPosition,
    input: {
      outsidePercent: body.outsidePercent,
      insidePercent: body.insidePercent,
    },
    score: bodyScore === null ? null : round2(bodyScore),
  });

  let extensionScore = null;

  if (extension !== null) {
    const full = q.extension.fullScoreAtOrBelow;
    const zero = q.extension.zeroScoreAtOrAbove;

    if (extension <= full) extensionScore = 100;
    else if (extension >= zero) extensionScore = 0;
    else extensionScore = (1 - (extension - full) / (zero - full)) * 100;
  }

  components.push({
    name: "extension",
    weight: q.weights.extension,
    input: {
      extensionRatio: extension === null ? null : Number(extension.toFixed(4)),
    },
    score: extensionScore === null ? null : round2(extensionScore),
  });

  const available = components.filter((component) => component.score !== null);
  const weightSum = available.reduce(
    (total, component) => total + component.weight,
    0,
  );

  let score = null;

  if (available.length === 0 || weightSum <= 0) {
    reasonCodes.push("NO_SCORABLE_COMPONENTS");
  } else {
    score =
      available.reduce(
        (total, component) => total + component.score * component.weight,
        0,
      ) / weightSum;
  }

  let classification = "normal";

  if (extension !== null && extension >= q.extension.extendedClassificationAt) {
    classification = "extended";
    reasonCodes.push("EXTENDED_BREAKOUT");
  }

  if (input.closeRelation === "equal") {
    classification = "equal_level";
    reasonCodes.push("EQUAL_LEVEL_CLOSE");

    if (score !== null) score = Math.min(score, q.equalCloseMaxScore);
  }

  const finalScore = score === null ? null : round2(score);

  let grade = null;

  if (finalScore !== null) {
    grade =
      finalScore >= q.grades.high
        ? "high"
        : finalScore >= q.grades.medium
          ? "medium"
          : "low";
  }

  return {
    score: finalScore,
    grade,
    classification,
    components,
    reasonCodes,
    inputs: {
      direction: input.direction,
      level,
      impulseStart: start,
      close,
      impulseRange: range !== null && range > 0 ? round2(range) : null,
      extensionRatio: extension === null ? null : Number(extension.toFixed(4)),
      closeRelation: input.closeRelation ?? "strict_beyond",
    },
    body,
    scoreVersion: "quality-v1-research",
  };
}

/* ------------------------------------------------------------------ */
/*  THE ENGINE                                                         */
/* ------------------------------------------------------------------ */

/**
 * Forward-only market-structure state machine.
 *
 * Input: completed 5-minute candles. Output: an append-only event log plus
 * impulse / pullback / breakout records. Candles are consumed strictly in
 * order and state is never revised by later candles, so the output for a
 * candle prefix equals the full-run output restricted to events whose
 * `knownAt` is inside that prefix.
 *
 * STATES  AWAITING_IMPULSE -> IMPULSE_DEVELOPING <-> CORRECTION
 *         -> STRUCTURE_BROKEN (halts)
 *
 * IMPULSE 1 (when nothing is seeded)
 *   Default rule ("two_candle_momentum"): the first N (2) completed candles
 *   of the session are all green -> bullish, all red -> bearish. Impulse 1
 *   starts at the lowest low (bullish) / highest high (bearish) of those
 *   candles and is known when the N-th candle closes. It then keeps
 *   developing: every later candle may extend its extreme. It is not
 *   re-selected and never waits for a pullback.
 *   If the opening candles are mixed, the engine falls back to the first
 *   confirmed 2-left/2-right swing (swing high -> bullish, swing low ->
 *   bearish; start at the session extreme before the swing) and meanwhile
 *   reports AWAITING_IMPULSE_DIRECTION (a provisional "no direction yet"
 *   state, not an error).
 *   Set impulseStart.mode = "swing" for the swing rule only.
 *
 * IMPULSE NUMBERING
 *   A pullback, a wick attempt, an equal-level close and a nonqualifying
 *   breakout never create a new impulse. Only a QUALIFYING breakout does.
 *   Impulse number, pullback number (global) and breakout counters are
 *   independent counters.
 *
 * FROZEN LEVEL
 *   The level is frozen when the first correction of an impulse is
 *   established, at the impulse extreme developed up to that moment. Wicks,
 *   nonqualifying breakouts and later extremes never move it. It changes
 *   only when a QUALIFYING breakout starts the next impulse.
 *
 * PULLBACK CANDLES (bullish; bearish is mirrored)
 *   counted  = a red candle, or a candle of any colour whose low is lower
 *              than the last counted candle's low ("extension"). From
 *              Impulse 2 on, extension candles count only after the
 *              correction already holds a red candle.
 *   A correction opens at its first counted candle, gets the next global
 *   pullback number, and stays ONE continuous correction until a close
 *   beyond the level (or the structure breaks). Neutral candles (neither
 *   counted) change nothing except the correction extremes.
 *
 * CLOSE-BREAKOUT
 *   close strictly beyond the frozen level (and, with requireLevelCross,
 *   the previous close was not already beyond it).
 *   qualifying     counted candles >= minCountedCandles, plus a red candle
 *                  from Impulse 2 on. Increments the breakout number and
 *                  starts the next impulse at the correction extreme.
 *   nonqualifying  recorded as a Breakout Attempt. Impulse number and
 *                  frozen level stay; price continues, and the next counted
 *                  candle opens the next numbered pullback.
 *   wick attempt   high/low crosses the level but the close stays inside.
 *   equal-level    close exactly at the level: EQUAL_LEVEL_CLOSE event.
 *
 * The breakout candle is never counted as a pullback candle and never
 * moves the correction extreme. It does count toward the next impulse's
 * developing extreme, but the next impulse still starts at the correction
 * extreme.
 */
export function runMarketStructureEngine(inputCandles, options = {}) {
  const config = mergeConfig(
    DEFAULT_MARKET_STRUCTURE_CONFIG,
    options.config ?? {},
  );
  const normalized = normalizeCandles(inputCandles, {
    asOf: options.asOf ?? null,
  });
  const candles = normalized.candles;
  const diagnostics = [...normalized.diagnostics];
  const seed = options.seedImpulse ?? null;

  if (seed && candles.length !== inputCandles.length) {
    diagnostics.push({ code: "SEED_INDEX_MAY_BE_MISALIGNED" });
  }

  const events = [];
  const impulses = [];
  const pullbacks = [];
  const breakoutEvents = [];
  const wickAttempts = [];
  const equalLevelCloses = [];

  let state = "AWAITING_IMPULSE";
  let direction = null;
  let sgn = 1;
  let knownFloorMinutes = -Infinity;
  let pullbackCounter = 0;
  let qualifyingCount = 0;
  let attemptCount = 0;
  let ignoredAfterBreak = 0;

  let impulse = null;
  let startT = 0;
  let levelT = null;
  let extremeT = 0;
  let extremeIndex = -1;
  let extremeTime = null;
  let sinceWorst = { priceT: Infinity, candle: null };
  let sinceBest = { priceT: -Infinity, candle: null };
  let pb = null;
  let lastCounted = null;

  // Trend space: every price is multiplied by `sgn`, so all logic below is
  // written once as "bullish". `real()` converts back for output.
  const hi = (c) => (sgn === 1 ? c.high : -c.low);
  const lo = (c) => (sgn === 1 ? c.low : -c.high);
  const cl = (c) => sgn * c.close;
  const real = (t) => sgn * t;
  const isOpposite = (c) => (sgn === 1 ? c.close < c.open : c.close > c.open);

  const knownAtLabel = (c) =>
    timeLabel(Math.max(c.endMinutes, knownFloorMinutes));

  const emit = (type, t, fields) => {
    const c = candles[t];
    const event = {
      seq: events.length + 1,
      type,
      eventTime: c.endTime,
      knownAt: knownAtLabel(c),
      candleIndex: t,
      ...fields,
    };

    events.push(event);
    return event;
  };

  const candleInfo = (c) => ({
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    startTime: c.startTime,
    endTime: c.endTime,
  });

  const resetSince = () => {
    sinceWorst = { priceT: Infinity, candle: null };
    sinceBest = { priceT: -Infinity, candle: null };
  };

  // Extremes of the whole correction span, independent of counting.
  const noteSince = (c) => {
    if (lo(c) < sinceWorst.priceT) sinceWorst = { priceT: lo(c), candle: c };
    if (hi(c) > sinceBest.priceT) sinceBest = { priceT: hi(c), candle: c };
  };

  const syncExtreme = () => {
    if (impulse) {
      impulse.extreme = {
        price: real(extremeT),
        time: extremeTime,
        candleStartTime:
          extremeIndex >= 0 && candles[extremeIndex]
            ? candles[extremeIndex].startTime
            : null,
        index: extremeIndex,
      };
    }
  };

  const makeImpulseRecord = ({
    number,
    source,
    startPrice,
    startCandle,
    knownAt,
    derivedFrom,
  }) => ({
    number,
    direction,
    source,
    status: "active",
    startPrice,
    startTime: startCandle.startTime,
    startIndex: startCandle.index,
    knownAt,
    frozenLevel: null,
    extreme: null,
    completedByBreakoutNumber: null,
    completedAt: null,
    derivedFrom: derivedFrom ?? null,
  });

  const refreshPullback = () => {
    if (!pb) return;

    const worst = real(sinceWorst.priceT);
    const best = real(sinceBest.priceT);

    pb.correctionExtreme = round2(worst);
    pb.correctionExtremeTime = sinceWorst.candle
      ? sinceWorst.candle.endTime
      : null;
    pb.correctionExtremeCandleStartTime = sinceWorst.candle
      ? sinceWorst.candle.startTime
      : null;
    pb.correctionHigh = round2(Math.max(worst, best));
    pb.correctionLow = round2(Math.min(worst, best));
    pb.countedCandleCount = pb.countedCandles.length;

    pb.qualificationMet =
      pb.countedCandleCount >= config.pullback.minCountedCandles &&
      (impulse.number <
        config.pullback.minImpulseNumberRequiringOppositeCandle ||
        pb.oppositeCandleCount >= 1);

    pb.retracement = measureRetracement(
      {
        direction,
        impulseStart: impulse.startPrice,
        extremeAtStart: pb.extremeAtStart,
        correctionExtreme: worst,
        impulseNumber: impulse.number,
      },
      config,
    );
  };

  const addCounted = (t, c, reason) => {
    pb.countedCandles.push({
      index: t,
      startTime: c.startTime,
      endTime: c.endTime,
      reason,
    });

    if (reason === "opposite") pb.oppositeCandleCount += 1;
    else pb.extensionCandleCount += 1;

    pb.lastCountedEndTime = c.endTime;
    lastCounted = c;

    emit("PULLBACK_CANDLE_COUNTED", t, {
      pullbackNumber: pb.number,
      impulseNumber: impulse.number,
      reason,
      countedSoFar: pb.countedCandles.length,
      oppositeSoFar: pb.oppositeCandleCount,
    });
  };

  const breaks = (c) =>
    config.structure.invalidateOnCloseBeyondImpulseStart &&
    cl(c) < startT - EPSILON;

  const halt = (t, c) => {
    if (pb) {
      noteSince(c);
      refreshPullback();
      pb.status = "ended";
      pb.outcome = "structure_broken";
      pb.endedAt = c.endTime;
    }

    impulse.status = "broken";
    state = "STRUCTURE_BROKEN";

    emit("STRUCTURE_BROKEN", t, {
      impulseNumber: impulse.number,
      impulseStartPrice: impulse.startPrice,
      close: c.close,
      pullbackNumber: pb ? pb.number : null,
    });
  };

  const establish = (t, c, reason) => {
    noteSince(c);

    if (!impulse.frozenLevel) {
      levelT = extremeT;
      impulse.frozenLevel = {
        price: real(levelT),
        levelTime: extremeTime,
        levelCandleStartTime: candles[extremeIndex].startTime,
        frozenAt: c.endTime,
        knownAt: knownAtLabel(c),
      };

      emit("LEVEL_FROZEN", t, {
        impulseNumber: impulse.number,
        frozenLevel: { ...impulse.frozenLevel },
      });
    } else if (
      config.breakout.refreezeAfterNonqualifyingBreakout &&
      extremeT > levelT + EPSILON
    ) {
      const previousPrice = impulse.frozenLevel.price;

      levelT = extremeT;
      impulse.frozenLevel = {
        price: real(levelT),
        levelTime: extremeTime,
        levelCandleStartTime: candles[extremeIndex].startTime,
        frozenAt: c.endTime,
        knownAt: knownAtLabel(c),
        previousPrice,
      };

      emit("LEVEL_REFROZEN", t, {
        impulseNumber: impulse.number,
        frozenLevel: { ...impulse.frozenLevel },
      });
    }

    pullbackCounter += 1;

    pb = {
      number: pullbackCounter,
      impulseNumber: impulse.number,
      direction,
      status: "active",
      outcome: null,
      establishedBy: reason,
      establishedAt: c.endTime,
      firstCandleStartTime: c.startTime,
      lastCountedEndTime: c.endTime,
      countedCandles: [],
      countedCandleCount: 0,
      oppositeCandleCount: 0,
      extensionCandleCount: 0,
      neutralCandleCount: 0,
      correctionExtreme: null,
      correctionExtremeTime: null,
      correctionHigh: null,
      correctionLow: null,
      frozenLevel: { ...impulse.frozenLevel },
      impulseStartPrice: impulse.startPrice,
      extremeAtStart: real(extremeT),
      retracement: null,
      qualificationMet: false,
      wickAttemptCount: 0,
      endedAt: null,
      endedByEventSeq: null,
      endedByLabel: null,
    };

    pullbacks.push(pb);
    state = "CORRECTION";
    lastCounted = null;

    emit("PULLBACK_STARTED", t, {
      pullbackNumber: pb.number,
      impulseNumber: impulse.number,
      establishedBy: reason,
      frozenLevel: { ...impulse.frozenLevel },
    });

    addCounted(t, c, reason);
    refreshPullback();
  };

  const recordWickAttempt = (t, c) => {
    const levelPrice = real(levelT);

    const attempt = emit("WICK_ATTEMPT", t, {
      impulseNumber: impulse.number,
      pullbackNumber: pb.number,
      direction,
      candle: candleInfo(c),
      frozenLevel: { ...impulse.frozenLevel },
      wickExtreme: real(hi(c)),
      beyondBy: round2(hi(c) - levelT),
      closeVersusLevel: { distance: round2(sgn * (c.close - levelPrice)) },
    });

    wickAttempts.push(attempt);
    pb.wickAttemptCount += 1;
  };

  const recordEqualLevelClose = (t, c) => {
    const levelPrice = real(levelT);

    const quality = scoreBreakoutQuality(
      {
        direction,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        level: levelPrice,
        impulseStart: impulse.startPrice,
        closeRelation: "equal",
      },
      config.quality,
    );

    const event = emit("EQUAL_LEVEL_CLOSE", t, {
      impulseNumber: impulse.number,
      pullbackNumber: pb.number,
      direction,
      closeRelation: "equal",
      qualification: "boundary_only",
      candle: candleInfo(c),
      frozenLevel: { ...impulse.frozenLevel },
      closeVersusLevel: { distance: 0, percentOfLevel: 0 },
      body: quality.body,
      quality,
    });

    equalLevelCloses.push(event);
  };

  const closeBreakout = (t, c, closeRelation) => {
    const rec = pb;
    const reasons = [];

    if (rec.countedCandleCount < config.pullback.minCountedCandles) {
      reasons.push("INSUFFICIENT_PULLBACK_CANDLES");
    }

    if (
      impulse.number >=
        config.pullback.minImpulseNumberRequiringOppositeCandle &&
      rec.oppositeCandleCount < 1
    ) {
      reasons.push("NO_OPPOSITE_COLOUR_CANDLE");
    }

    const qualifying = reasons.length === 0;
    const levelPrice = real(levelT);

    const quality = scoreBreakoutQuality(
      {
        direction,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        level: levelPrice,
        impulseStart: impulse.startPrice,
        closeRelation,
      },
      config.quality,
    );

    if (qualifying) qualifyingCount += 1;
    else attemptCount += 1;

    const distance = sgn * (c.close - levelPrice);

    const event = emit(
      qualifying ? "BREAKOUT_QUALIFIED" : "BREAKOUT_ATTEMPT",
      t,
      {
        label: qualifying
          ? `Breakout ${qualifyingCount}`
          : `Breakout Attempt ${attemptCount}`,
        breakoutNumber: qualifying ? qualifyingCount : null,
        attemptNumber: qualifying ? null : attemptCount,
        qualification: qualifying ? "qualifying" : "nonqualifying",
        qualificationReasonCodes: reasons,
        closeRelation,
        direction,
        impulseNumber: impulse.number,
        pullbackNumber: rec.number,
        countedPullbackCandles: rec.countedCandleCount,
        oppositeColourCandles: rec.oppositeCandleCount,
        extensionCandles: rec.extensionCandleCount,
        candle: candleInfo(c),
        frozenLevel: { ...impulse.frozenLevel },
        closeVersusLevel: {
          distance: round2(distance),
          percentOfLevel: Number(((distance / levelPrice) * 100).toFixed(4)),
        },
        body: quality.body,
        quality,
        impulseStartPrice: impulse.startPrice,
        correctionExtreme: rec.correctionExtreme,
        retracementPercent: rec.retracement.percent,
        retracementThresholds: cloneJson(rec.retracement.thresholds),
        wickAttemptsInPullback: rec.wickAttemptCount,
      },
    );

    breakoutEvents.push(event);

    rec.status = "ended";
    rec.outcome = qualifying ? "qualifying_breakout" : "nonqualifying_breakout";
    rec.endedAt = c.endTime;
    rec.endedByEventSeq = event.seq;
    rec.endedByLabel = event.label;

    pb = null;
    lastCounted = null;

    if (!qualifying) {
      // Same impulse, same frozen level. The breakout candle only feeds the
      // developing extreme; the next correction span starts after it.
      state = "IMPULSE_DEVELOPING";

      if (hi(c) > extremeT) {
        extremeT = hi(c);
        extremeIndex = t;
        extremeTime = c.endTime;
      }

      resetSince();
      return;
    }

    // Qualifying: the next impulse starts at the CORRECTION extreme
    // (not at the breakout candle) and gets a fresh frozen level later.
    const finished = impulse;
    finished.status = "completed";
    finished.completedByBreakoutNumber = qualifyingCount;
    finished.completedAt = c.endTime;

    const startCandle = sinceWorst.candle;

    impulse = makeImpulseRecord({
      number: finished.number + 1,
      source: "qualifying_breakout",
      startPrice: real(sinceWorst.priceT),
      startCandle,
      knownAt: c.endTime,
      derivedFrom: {
        pullbackNumber: rec.number,
        breakoutNumber: qualifyingCount,
      },
    });

    impulses.push(impulse);

    startT = sinceWorst.priceT;
    levelT = null;
    extremeT = hi(c);
    extremeIndex = t;
    extremeTime = c.endTime;
    resetSince();
    state = "IMPULSE_DEVELOPING";
    syncExtreme();

    emit("IMPULSE_STARTED", t, {
      impulseNumber: impulse.number,
      direction,
      source: "qualifying_breakout",
      startPrice: impulse.startPrice,
      startTime: impulse.startTime,
      derivedFrom: { ...impulse.derivedFrom },
    });
  };

  const developingStep = (t, c) => {
    if (breaks(c)) {
      halt(t, c);
      return;
    }

    if (hi(c) > extremeT) {
      extremeT = hi(c);
      extremeIndex = t;
      extremeTime = c.endTime;
      resetSince();
    } else {
      noteSince(c);
    }

    let reason = null;

    if (isOpposite(c)) {
      reason = "opposite";
    } else if (
      config.pullback.allowExtensionCandidateInInitialImpulse &&
      impulse.number <
        config.pullback.minImpulseNumberRequiringOppositeCandle &&
      t > extremeIndex &&
      lo(c) < lo(candles[t - 1])
    ) {
      reason = "extension";
    }

    if (reason) establish(t, c, reason);
  };

  const correctionStep = (t, c) => {
    if (breaks(c)) {
      halt(t, c);
      return;
    }

    const closeT = cl(c);
    const previousBeyond = cl(candles[t - 1]) > levelT + EPSILON;
    const eligible = !config.breakout.requireLevelCross || !previousBeyond;
    const beyond = closeT > levelT + EPSILON;
    const equal = Math.abs(closeT - levelT) <= EPSILON;

    if (
      eligible &&
      (beyond || (equal && config.breakout.equalCloseCountsAsBreakout))
    ) {
      closeBreakout(t, c, beyond ? "strict_beyond" : "equal");
      return;
    }

    if (eligible && equal) {
      recordEqualLevelClose(t, c);
    } else if (
      eligible &&
      hi(c) > levelT + EPSILON &&
      closeT < levelT - EPSILON
    ) {
      recordWickAttempt(t, c);
    }

    noteSince(c);

    const opposite = isOpposite(c);
    let reason = null;

    if (opposite) {
      reason = "opposite";
    } else if (lastCounted && lo(c) < lo(lastCounted)) {
      const needsOpposite =
        impulse.number >=
        config.pullback.minImpulseNumberRequiringOppositeCandle;

      if (!needsOpposite || pb.oppositeCandleCount >= 1) reason = "extension";
    }

    if (reason) addCounted(t, c, reason);
    else pb.neutralCandleCount += 1;

    refreshPullback();
  };

  const extremeCandleStep = (t) => {
    const c = candles[t];

    if (breaks(c)) {
      halt(t, c);
      return;
    }

    // The extreme candle counts only if it closes against the trend.
    if (isOpposite(c)) establish(t, c, "opposite");
  };

  const processCandle = (t) => {
    const c = candles[t];

    if (state === "IMPULSE_DEVELOPING") developingStep(t, c);
    else if (state === "CORRECTION") correctionStep(t, c);

    syncExtreme();
  };

  const candidateFromSwing = (j, swingDirection) => {
    const bullish = swingDirection === "bullish";
    let startPrice = bullish ? Infinity : -Infinity;
    let startIndex = -1;

    // Start = lowest low (bullish) / highest high (bearish) before the swing.
    for (let i = 0; i < j; i += 1) {
      if (
        bullish ? candles[i].low < startPrice : candles[i].high > startPrice
      ) {
        startPrice = bullish ? candles[i].low : candles[i].high;
        startIndex = i;
      }
    }

    if (startIndex < 0) return null;

    // End = highest high (bullish) / lowest low (bearish) from the start
    // THROUGH the swing candle, not just the swing candle itself.
    let endPrice = bullish ? -Infinity : Infinity;
    let endIndex = j;

    for (let i = startIndex; i <= j; i += 1) {
      if (bullish ? candles[i].high > endPrice : candles[i].low < endPrice) {
        endPrice = bullish ? candles[i].high : candles[i].low;
        endIndex = i;
      }
    }

    const size = Math.abs(endPrice - startPrice);

    if (!(size > 0) || !(startPrice > 0)) return null;

    return {
      direction: swingDirection,
      source: "first_confirmed_swing",
      startIndex,
      endIndex,
      startPrice,
      endPrice,
      sizePercent: size / startPrice,
    };
  };

  const swingCandidate = (k) => {
    const j = k - 2;

    if (j < 2) return null;

    const types = swingTypesAt(candles, j);
    const found = [];

    if (types.high) {
      const candidate = candidateFromSwing(j, "bullish");
      if (candidate) found.push(candidate);
    }

    if (types.low) {
      const candidate = candidateFromSwing(j, "bearish");
      if (candidate) found.push(candidate);
    }

    if (found.length === 0) return null;

    found.sort(
      (a, b) =>
        b.sizePercent - a.sizePercent || (a.direction === "bullish" ? -1 : 1),
    );

    return found[0];
  };

  // Opening-momentum rule: the first N completed candles all share a colour.
  // Evaluated only when exactly N candles exist (k === N - 1), using nothing
  // later than the N-th candle's close.
  const momentumCandidate = (k) => {
    if (config.impulseStart.mode !== "two_candle_momentum") return null;

    const n = Math.max(1, Math.floor(config.impulseStart.momentumCandles));

    if (k !== n - 1) return null;

    const first = candles.slice(0, n);

    if (first.length < n) return null;

    if (
      config.impulseStart.requireSessionOpen &&
      first[0].startMinutes !== SESSION_START_MINUTES
    ) {
      return null;
    }

    for (let i = 1; i < n; i += 1) {
      if (first[i].endMinutes - first[i - 1].endMinutes !== 5) return null;
    }

    const allBull = first.every((c) => c.close > c.open);
    const allBear = first.every((c) => c.close < c.open);

    if (!allBull && !allBear) return null;

    const dir = allBull ? "bullish" : "bearish";
    let startIndex = 0;
    let endIndex = 0;

    first.forEach((c, i) => {
      if (dir === "bullish") {
        if (c.low < first[startIndex].low) startIndex = i;
        if (c.high >= first[endIndex].high) endIndex = i;
      } else {
        if (c.high > first[startIndex].high) startIndex = i;
        if (c.low <= first[endIndex].low) endIndex = i;
      }
    });

    // The start must not come after the extreme (odd gap-style opening).
    if (startIndex > endIndex) return null;

    const startPrice =
      dir === "bullish" ? first[startIndex].low : first[startIndex].high;
    const endPrice =
      dir === "bullish" ? first[endIndex].high : first[endIndex].low;

    if (!(Math.abs(endPrice - startPrice) > 0) || !(startPrice > 0))
      return null;

    return {
      direction: dir,
      source: "two_candle_momentum",
      startIndex,
      endIndex,
      startPrice,
      endPrice,
    };
  };

  const firstCandleCandidate = (k) => {
    if (!config.impulseStart.firstCandleImpulse || k !== 0) return null;

    const c = candles[0];

    if (
      config.impulseStart.requireSessionOpen &&
      c.startMinutes !== SESSION_START_MINUTES
    ) {
      return null;
    }

    const movePct =
      config.impulseStart.firstCandleMoveBasis === "body"
        ? (Math.abs(c.close - c.open) / c.open) * 100
        : ((c.high - c.low) / c.open) * 100;

    if (movePct < config.impulseStart.firstCandleMinMovePct) return null;

    if (c.close === c.open) return null;

    const bullish = c.close > c.open;

    return {
      direction: bullish ? "bullish" : "bearish",
      source: "first_candle_move",
      startIndex: 0,
      endIndex: 0,
      startPrice: bullish ? c.low : c.high,
      endPrice: bullish ? c.high : c.low,
    };
  };

  const openingBreakCandidate = (k) => {
    if (!config.impulseStart.openingBreak) return null;

    const limit = Math.max(
      2,
      Math.floor(config.impulseStart.openingBreakCandles),
    );

    if (k < 1 || k >= limit) return null;

    if (
      config.impulseStart.requireSessionOpen &&
      candles[0].startMinutes !== SESSION_START_MINUTES
    ) {
      return null;
    }

    for (let i = 1; i <= k; i += 1) {
      if (candles[i].endMinutes - candles[i - 1].endMinutes !== 5) return null;
    }

    const c = candles[k];
    const prev = candles[k - 1];
    const useWick = config.impulseStart.openingBreakBasis === "wick";

    let dir = null;

    if ((useWick ? c.low : c.close) < prev.low) dir = "bearish";
    else if ((useWick ? c.high : c.close) > prev.high) dir = "bullish";

    if (!dir && config.impulseStart.openingEngulf) {
      const prevRed = prev.close < prev.open;
      const prevGreen = prev.close > prev.open;

      if (prevRed && c.close > c.open && c.close > prev.open) dir = "bullish";
      else if (prevGreen && c.close < c.open && c.close < prev.open)
        dir = "bearish";
    }

    if (!dir) return null;

    const bearish = dir === "bearish";
    const first = candles[0];

    // Impulse 1 is anchored to the FIRST candle: its high (bearish) / low (bullish).
    const startIndex = 0;
    const startPrice = bearish ? first.high : first.low;

    // End = most extreme price from the first candle through candle k.
    let endIndex = 0;

    for (let i = 0; i <= k; i += 1) {
      if (
        bearish
          ? candles[i].low < candles[endIndex].low
          : candles[i].high > candles[endIndex].high
      ) {
        endIndex = i;
      }
    }

    const endPrice = bearish ? candles[endIndex].low : candles[endIndex].high;

    if (
      !(bearish ? endPrice < startPrice : endPrice > startPrice) ||
      !(startPrice > 0)
    ) {
      return null;
    }

    return {
      direction: dir,
      source: "opening_break",
      startIndex,
      endIndex,
      startPrice,
      endPrice,
    };
  };

  const seedCandidate = (k) => {
    if (!seed || k !== seed.endIndex + 2) return null;

    const direction_ = seed.direction;
    const start = finiteNumber(seed.startPrice);
    const end = finiteNumber(seed.endPrice);

    if (
      (direction_ !== "bullish" && direction_ !== "bearish") ||
      start === null ||
      end === null ||
      !candles[seed.startIndex] ||
      !candles[seed.endIndex]
    ) {
      diagnostics.push({ code: "INVALID_SEED_IMPULSE" });
      return null;
    }

    return {
      direction: direction_,
      startIndex: seed.startIndex,
      endIndex: seed.endIndex,
      startPrice: start,
      endPrice: end,
    };
  };

  const startInitialImpulse = (candidate, k, source) => {
    direction = candidate.direction;
    sgn = direction === "bullish" ? 1 : -1;
    knownFloorMinutes = candles[k].endMinutes;

    impulse = makeImpulseRecord({
      number: seed && Number.isInteger(seed.number) ? seed.number : 1,
      source,
      startPrice: candidate.startPrice,
      startCandle: candles[candidate.startIndex],
      knownAt: candles[k].endTime,
    });

    impulses.push(impulse);

    startT = sgn * candidate.startPrice;
    extremeT = sgn * candidate.endPrice;
    extremeIndex = candidate.endIndex;
    extremeTime = candles[candidate.endIndex].endTime;
    state = "IMPULSE_DEVELOPING";
    syncExtreme();

    emit("IMPULSE_STARTED", k, {
      impulseNumber: impulse.number,
      direction,
      source,
      startPrice: impulse.startPrice,
      startTime: impulse.startTime,
      extremeAtIdentification: { price: candidate.endPrice, time: extremeTime },
    });

    // Catch up on the extreme candle and the candles that confirmed it.
    // Their facts carry knownAt = the identification candle's end time.
    extremeCandleStep(candidate.endIndex);

    for (
      let t = candidate.endIndex + 1;
      t <= k && state !== "STRUCTURE_BROKEN";
      t += 1
    ) {
      processCandle(t);
    }

    syncExtreme();
  };

  for (let k = 0; k < candles.length; k += 1) {
    if (state === "STRUCTURE_BROKEN") {
      ignoredAfterBreak += 1;
      continue;
    }

    if (state === "AWAITING_IMPULSE") {
      const candidate = seed
        ? seedCandidate(k)
        : (firstCandleCandidate(k) ??
          momentumCandidate(k) ??
          openingBreakCandidate(k) ??
          swingCandidate(k));

      if (candidate) {
        startInitialImpulse(
          candidate,
          k,
          seed ? "seed" : (candidate.source ?? "first_confirmed_swing"),
        );
      }

      continue;
    }

    processCandle(k);
  }

  if (ignoredAfterBreak > 0) {
    diagnostics.push({
      code: "CANDLES_IGNORED_AFTER_STRUCTURE_BROKEN",
      count: ignoredAfterBreak,
    });
  }

  // Provisional "no direction yet" state: say why instead of returning null.
  if (state === "AWAITING_IMPULSE" && !seed) {
    const n = Math.max(1, Math.floor(config.impulseStart.momentumCandles));

    diagnostics.push({
      code: "AWAITING_IMPULSE_DIRECTION",
      mode: config.impulseStart.mode,
      candlesAvailable: candles.length,
      message:
        config.impulseStart.mode === "two_candle_momentum"
          ? candles.length < n
            ? `Waiting for the first ${n} completed candles of the session.`
            : `The first ${n} candles are not all the same colour, so direction is not established. Waiting for an opening-candle break or the first confirmed 2-left/2-right swing`
          : "No strict 2-left/2-right swing has been confirmed yet, so Impulse 1 has not started.",
    });
  }

  return {
    asOf:
      options.asOf ??
      (candles.length ? candles[candles.length - 1].endTime : null),
    config,
    state,
    direction,
    candleCount: candles.length,
    candles,
    diagnostics,
    events,
    impulses,
    pullbacks,
    breakoutEvents,
    wickAttempts,
    equalLevelCloses,
    counts: {
      impulseCount: impulses.length,
      pullbackCount: pullbackCounter,
      qualifyingBreakoutCount: qualifyingCount,
      breakoutAttemptCount: attemptCount,
      closeBreakoutEventCount: breakoutEvents.length,
      wickAttemptCount: wickAttempts.length,
      equalLevelCloseCount: equalLevelCloses.length,
    },
    activeImpulse: impulse && impulse.status === "active" ? impulse : null,
    activePullback: pb && pb.status === "active" ? pb : null,
    frozenLevel: impulse ? impulse.frozenLevel : null,
  };
}

/* ------------------------------------------------------------------ */
/*  VIEWS AND BACKWARD-COMPATIBLE EXPORTS                              */
/*  Everything below only READS engine output. The engine never reads  */
/*  anything from here, so views cannot influence structure decisions. */
/* ------------------------------------------------------------------ */

function isCounterTrendCandle(candle, direction) {
  return direction === "bullish"
    ? candle.close < candle.open
    : candle.close > candle.open;
}

const capitalise = (text) =>
  typeof text === "string" && text
    ? text[0].toUpperCase() + text.slice(1)
    : null;

function legacyPullbackView(record) {
  const outcome = record.outcome;

  const status =
    record.status === "active"
      ? "pullback_started"
      : outcome === "qualifying_breakout"
        ? "completed"
        : outcome === "nonqualifying_breakout"
          ? "completed_nonqualifying"
          : "failed";

  const retracement = record.retracement;

  return {
    number: record.number,
    status,
    outcome,
    pullbackStarted: true,
    pullbackEligible: record.qualificationMet && outcome !== "structure_broken",
    tradeEligible: record.qualificationMet && outcome !== "structure_broken",
    qualificationMet: record.qualificationMet,
    label:
      record.countedCandleCount === 1
        ? "single_candle_pullback"
        : record.qualificationMet
          ? "pullback"
          : "short_pullback",
    impulseNumber: record.impulseNumber,
    legNumber: record.impulseNumber,
    pullbackStartTime: record.firstCandleStartTime,
    pullbackEndTime: record.lastCountedEndTime,
    candleCount: record.countedCandleCount,
    countedCandleCount: record.countedCandleCount,
    oppositeCandleCount: record.oppositeCandleCount,
    extensionCandleCount: record.extensionCandleCount,
    neutralCandleCount: record.neutralCandleCount,
    pullbackCandles: record.countedCandles,
    pullbackExtremePrice: record.correctionExtreme,
    pullbackExtremeTime: record.correctionExtremeTime,
    pullbackExtremeCandleStartTime:
      record.correctionExtremeCandleStartTime ?? null,
    endedAt: record.endedAt,
    correctionHigh: record.correctionHigh,
    correctionLow: record.correctionLow,
    retracementPercent: retracement ? retracement.percent : null,
    retracementReason: retracement ? retracement.reason : null,
    retracementImpulseRange: retracement ? retracement.impulseRange : null,
    retracementThresholds: retracement ? retracement.thresholds : [],
    thresholdsPassed: retracement ? retracement.thresholdsPassed : null,
    pullbackLevel: record.frozenLevel.price,
    frozenLevel: record.frozenLevel,
    wickAttemptCount: record.wickAttemptCount,
    endedByBreakout:
      outcome === "qualifying_breakout" || outcome === "nonqualifying_breakout",
    endedByLabel: record.endedByLabel,
  };
}

function emptyBreakoutView(status, direction) {
  return {
    status,
    direction,
    breakoutNumber: 0,
    attemptNumber: null,
    label: null,
    qualification: null,
    qualified: false,
    tradeEligible: false,
    qualificationReasonCodes: [],
    pullbackNumber: null,
    pullbackNumbers: [],
    qualifyingPullbackNumber: null,
    impulseNumber: null,
    legNumber: null,
    newLegNumber: null,
    breakoutStartTime: null,
    breakoutTime: null,
    breakoutPrice: null,
    breakoutLevel: null,
    breakoutIndex: null,
    confirmedAt: null,
    knownAt: null,
    closeRelation: null,
    closeVersusLevel: null,
    retracementPercent: null,
    thresholdsPassed: null,
    stopPrice: null,
    riskPoints: null,
    riskPercent: null,
    wickAttempts: [],
    wickAttemptCount: 0,
    impulseStartPrice: null,
    quality: null,
    bodyPosition: null,
  };
}

function legacyBreakoutView(event, engine) {
  const qualified = event.qualification === "qualifying";
  const close = event.candle.close;
  const stop = event.correctionExtreme;
  const risk = Math.abs(close - stop);

  const thresholdsPassed = event.retracementThresholds
    ? Object.fromEntries(
        event.retracementThresholds.map((item) => [
          item.threshold,
          item.withinThreshold,
        ]),
      )
    : null;

  const attempts = engine.wickAttempts
    .filter(
      (attempt) =>
        attempt.pullbackNumber === event.pullbackNumber &&
        attempt.candleIndex < event.candleIndex,
    )
    .map((attempt) => ({
      startTime: attempt.candle.startTime,
      endTime: attempt.candle.endTime,
      extremePrice: attempt.wickExtreme,
      beyondBy: attempt.beyondBy,
    }));

  return {
    status: "confirmed",
    direction: event.direction,
    breakoutNumber: event.breakoutNumber ?? 0,
    attemptNumber: event.attemptNumber,
    label: event.label,
    qualification: event.qualification,
    qualified,
    tradeEligible: qualified,
    qualificationReasonCodes: event.qualificationReasonCodes,
    pullbackNumber: event.pullbackNumber,
    pullbackNumbers: [event.pullbackNumber],
    qualifyingPullbackNumber: qualified ? event.pullbackNumber : null,
    impulseNumber: event.impulseNumber,
    legNumber: event.impulseNumber,
    newLegNumber: qualified ? event.impulseNumber + 1 : null,
    breakoutStartTime: event.candle.startTime,
    breakoutTime: event.candle.endTime,
    breakoutPrice: close,
    breakoutLevel: event.frozenLevel.price,
    breakoutIndex: event.candleIndex,
    confirmedAt: event.eventTime,
    knownAt: event.knownAt,
    closeRelation: event.closeRelation,
    closeVersusLevel: event.closeVersusLevel,
    retracementPercent: event.retracementPercent,
    thresholdsPassed,
    stopPrice: stop,
    riskPoints: risk > 0 ? round2(risk) : null,
    riskPercent: risk > 0 ? round2((risk / close) * 100) : null,
    wickAttempts: attempts,
    wickAttemptCount: event.wickAttemptsInPullback,
    impulseStartPrice: event.impulseStartPrice,
    quality: event.quality,
    bodyPosition: event.body,
  };
}

function pullbackViewFromEngine(engine, thresholdPercent) {
  const latest = engine.pullbacks[engine.pullbacks.length - 1] ?? null;

  let base;

  if (latest) {
    base = legacyPullbackView(latest);
  } else {
    base = {
      number: 0,
      status:
        engine.state === "AWAITING_IMPULSE"
          ? "no_confirmed_impulse"
          : engine.state === "STRUCTURE_BROKEN"
            ? "structure_broken"
            : "waiting_for_pullback",
      outcome: null,
      pullbackStarted: false,
      pullbackEligible: false,
      tradeEligible: false,
      qualificationMet: false,
      label: null,
      impulseNumber: engine.activeImpulse ? engine.activeImpulse.number : null,
      legNumber: engine.activeImpulse ? engine.activeImpulse.number : null,
      pullbackStartTime: null,
      pullbackEndTime: null,
      candleCount: 0,
      countedCandleCount: 0,
      oppositeCandleCount: 0,
      extensionCandleCount: 0,
      neutralCandleCount: 0,
      pullbackCandles: [],
      pullbackExtremePrice: null,
      pullbackExtremeTime: null,
      correctionHigh: null,
      correctionLow: null,
      retracementPercent: engine.activeImpulse ? 0 : null,
      retracementReason: null,
      retracementImpulseRange: null,
      retracementThresholds: [],
      thresholdsPassed: null,
      pullbackLevel: null,
      frozenLevel: engine.frozenLevel,
      wickAttemptCount: 0,
      endedByBreakout: false,
      endedByLabel: null,
    };
  }

  const thresholdValid =
    base.retracementPercent === null
      ? null
      : base.retracementPercent <= thresholdPercent;

  return {
    ...base,
    thresholdPercent,
    thresholdValid,
    // A measurement label only. The status is never overwritten by depth.
    isDeep: thresholdValid === null ? null : !thresholdValid,
    state: engine.state,
    phase: phaseOf(engine),
    pullbackCount: engine.counts.pullbackCount,
    breakoutCount: engine.counts.qualifyingBreakoutCount,
    breakoutAttemptCount: engine.counts.breakoutAttemptCount,
  };
}

function breakoutViewFromEngine(engine) {
  const latest =
    engine.breakoutEvents[engine.breakoutEvents.length - 1] ?? null;

  if (latest) {
    return {
      ...legacyBreakoutView(latest, engine),
      breakoutCount: engine.counts.qualifyingBreakoutCount,
      breakoutAttemptCount: engine.counts.breakoutAttemptCount,
    };
  }

  const status =
    engine.state === "AWAITING_IMPULSE"
      ? "no_confirmed_impulse"
      : engine.state === "STRUCTURE_BROKEN"
        ? "structure_broken"
        : engine.state === "CORRECTION"
          ? "waiting_for_breakout"
          : "waiting_for_pullback";

  const pending = engine.activePullback;

  return {
    ...emptyBreakoutView(status, engine.direction),
    wickAttemptCount: pending ? pending.wickAttemptCount : 0,
    breakoutCount: engine.counts.qualifyingBreakoutCount,
    breakoutAttemptCount: engine.counts.breakoutAttemptCount,
  };
}

function phaseOf(engine) {
  if (engine.state === "AWAITING_IMPULSE") return "no_confirmed_impulse";
  if (engine.state === "STRUCTURE_BROKEN") return "failed";
  if (engine.state === "CORRECTION") return "pullback";
  return "trend_leg";
}

function legacyImpulseView(engine, kind) {
  const impulse =
    engine.activeImpulse ?? engine.impulses[engine.impulses.length - 1] ?? null;

  if (!impulse) return null;

  const endPrice = impulse.extreme ? impulse.extreme.price : null;
  const size =
    endPrice === null ? null : Math.abs(endPrice - impulse.startPrice);
  const endIndex = impulse.extreme ? impulse.extreme.index : null;

  return {
    type: kind,
    number: impulse.number,
    direction: impulse.direction,
    source: impulse.source,
    status: impulse.status,
    // true while an opening-momentum impulse has not yet seen its first
    // correction (so no frozen level exists). Informational only.
    provisional:
      (impulse.source === "two_candle_momentum" ||
        impulse.source === "opening_break" ||
        impulse.source === "first_candle_move") &&
      !impulse.frozenLevel,
    startIndex: impulse.startIndex,
    endIndex,
    startTime: impulse.startTime,
    endTime: impulse.extreme ? impulse.extreme.time : null,
    confirmedAt: impulse.knownAt,
    startPrice: impulse.startPrice,
    endPrice,
    size: size === null ? null : round2(size),
    sizePercent:
      size === null
        ? null
        : Number(((size / impulse.startPrice) * 100).toFixed(4)),
    candleCount: endIndex === null ? null : endIndex - impulse.startIndex + 1,
    confirmed: true,
    frozenLevel: impulse.frozenLevel,
  };
}

function legsView(engine) {
  return engine.impulses.map((impulse) => {
    const endPrice = impulse.extreme
      ? impulse.extreme.price
      : impulse.frozenLevel
        ? impulse.frozenLevel.price
        : null;
    const size =
      endPrice === null ? null : Math.abs(endPrice - impulse.startPrice);

    return {
      number: impulse.number,
      direction: impulse.direction,
      startPrice: impulse.startPrice,
      startTime: impulse.startTime,
      endPrice,
      endTime: impulse.extreme ? impulse.extreme.time : null,
      endCandleStartTime: impulse.extreme
        ? impulse.extreme.candleStartTime
        : null,
      size: size === null ? null : round2(size),
      sizePercent:
        size === null
          ? null
          : Number(((size / impulse.startPrice) * 100).toFixed(4)),
      status: impulse.status,
      confirmedByBreakout: impulse.derivedFrom
        ? impulse.derivedFrom.breakoutNumber
        : null,
      frozenLevel: impulse.frozenLevel,
    };
  });
}

function terminatedView(engine) {
  const event = engine.events.find((item) => item.type === "STRUCTURE_BROKEN");

  return event
    ? {
        reason: "structure_broken",
        time: event.eventTime,
        legNumber: event.impulseNumber,
        legStart: event.impulseStartPrice,
      }
    : null;
}

/** Legacy tracked shape built from the engine (single source of truth). */
function legacyTracked(engine) {
  const cycles = engine.pullbacks.map((record) => {
    const event = record.endedByEventSeq
      ? engine.events.find((item) => item.seq === record.endedByEventSeq)
      : null;

    const breakout = event ? legacyBreakoutView(event, engine) : null;

    return {
      number: record.number,
      pullback: legacyPullbackView(record),
      breakout,
      breakoutQuality: event
        ? analyzeBreakoutQuality(engine.candles, breakout)
        : null,
      postBreakout: event
        ? analyzePostBreakout(engine.candles, breakout, {
            horizonCandles: engine.config.postBreakout.horizonCandles,
          })
        : null,
      tradeEligible: breakout ? breakout.tradeEligible : false,
    };
  });

  const pullbacks = cycles.map((cycle) => cycle.pullback);
  const latestBreakoutCycle = [...cycles]
    .reverse()
    .find((cycle) => cycle.breakout);
  const active = engine.activePullback;

  return {
    direction: engine.direction,
    phase: phaseOf(engine),
    state: engine.state,
    impulseNumber: engine.activeImpulse ? engine.activeImpulse.number : null,
    pullbackCount: engine.counts.pullbackCount,
    eligiblePullbackCount: pullbacks.filter((item) => item.qualificationMet)
      .length,
    breakoutCount: engine.counts.qualifyingBreakoutCount,
    breakoutAttemptCount: engine.counts.breakoutAttemptCount,
    closeBreakoutEventCount: engine.counts.closeBreakoutEventCount,
    wickAttemptCount: engine.counts.wickAttemptCount,
    tradeEligibleBreakoutCount: engine.counts.qualifyingBreakoutCount,
    legCount: engine.impulses.length,
    legs: legsView(engine),
    cycles,
    latestPullback: pullbacks[pullbacks.length - 1] ?? null,
    latestBreakout: latestBreakoutCycle ? latestBreakoutCycle.breakout : null,
    pending: active
      ? {
          swingLevel: active.frozenLevel.price,
          correctionExtreme: active.correctionExtreme,
          segmentOpen: true,
          pullbackNumbers: [active.number],
          countedCandleCount: active.countedCandleCount,
          wickAttempts: engine.wickAttempts
            .filter((attempt) => attempt.pullbackNumber === active.number)
            .map((attempt) => ({
              startTime: attempt.candle.startTime,
              endTime: attempt.candle.endTime,
              extremePrice: attempt.wickExtreme,
              beyondBy: attempt.beyondBy,
            })),
        }
      : null,
    terminated: terminatedView(engine),
  };
}

/** Public: legacy-shaped pullback/breakout tracker for a given impulse. */
export function trackPullbackCycles(candles, impulse, options = {}) {
  const engine = impulse
    ? runMarketStructureEngine(candles, { ...options, seedImpulse: impulse })
    : runMarketStructureEngine([], options);

  return legacyTracked(engine);
}

/** Latest pullback (any size) with a measurement flag for one threshold. */
export function detectPullback(
  candles,
  impulse,
  thresholdPercent = 40,
  options = {},
) {
  const engine = impulse
    ? runMarketStructureEngine(candles, { ...options, seedImpulse: impulse })
    : runMarketStructureEngine([], options);

  return pullbackViewFromEngine(engine, thresholdPercent);
}

/** Latest confirmed close-breakout (qualifying or not), or what we wait for. */
export function detectBreakout(candles, impulse, options = {}) {
  const engine = impulse
    ? runMarketStructureEngine(candles, { ...options, seedImpulse: impulse })
    : runMarketStructureEngine([], options);

  return breakoutViewFromEngine(engine);
}

/** Kept for compatibility: latest pullback + latest breakout. */
export function trackPullbackAndBreakout(candles, impulse, options = {}) {
  const engine = impulse
    ? runMarketStructureEngine(candles, { ...options, seedImpulse: impulse })
    : runMarketStructureEngine([], options);

  return {
    pullback: pullbackViewFromEngine(engine, 40),
    breakout: breakoutViewFromEngine(engine),
  };
}

/* ------------------------------------------------------------------ */
/*  BREAKOUT QUALITY (legacy-shaped wrapper around the new score)      */
/* ------------------------------------------------------------------ */

export function analyzeBreakoutQuality(candles, breakout) {
  if (
    !breakout ||
    breakout.status !== "confirmed" ||
    breakout.breakoutIndex == null
  ) {
    return { status: "not_available", reason: "No confirmed breakout candle." };
  }

  const candle = candles[breakout.breakoutIndex];

  if (!candle) {
    return {
      status: "not_available",
      reason: "Breakout candle was not found.",
    };
  }

  const quality =
    breakout.quality ??
    scoreBreakoutQuality(
      {
        direction: breakout.direction,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
        level: breakout.breakoutLevel,
        impulseStart: breakout.impulseStartPrice,
        closeRelation: breakout.closeRelation ?? "strict_beyond",
      },
      DEFAULT_MARKET_STRUCTURE_CONFIG.quality,
    );

  const range = candle.high - candle.low;
  const bullish = breakout.direction === "bullish";
  const body = Math.abs(candle.close - candle.open);
  const upperWick = candle.high - Math.max(candle.open, candle.close);
  const lowerWick = Math.min(candle.open, candle.close) - candle.low;
  const closeBeyondLevel = bullish
    ? candle.close - breakout.breakoutLevel
    : breakout.breakoutLevel - candle.close;
  const hasRange = range > 0;

  return {
    status: "measured",
    score: quality.score,
    grade: capitalise(quality.grade),
    classification: quality.classification,
    scoreComponents: quality.components,
    reasonCodes: quality.reasonCodes,
    scoreVersion: quality.scoreVersion,
    bodyPosition: quality.body,
    extensionRatio: quality.inputs.extensionRatio,
    candleTime: candle.endTime,
    direction: breakout.direction,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    range: round2(range),
    body: round2(body),
    bodyPercentOfRange: hasRange ? round2((body / range) * 100) : null,
    upperWickPercent: hasRange ? round2((upperWick / range) * 100) : null,
    lowerWickPercent: hasRange ? round2((lowerWick / range) * 100) : null,
    breakoutLevel: breakout.breakoutLevel,
    closeBeyondLevel: round2(closeBeyondLevel),
    closeBeyondLevelPercent: Number(
      ((closeBeyondLevel / breakout.breakoutLevel) * 100).toFixed(4),
    ),
    closeBeyondRangePercent: hasRange
      ? round2((closeBeyondLevel / range) * 100)
      : null,
  };
}

/* ------------------------------------------------------------------ */
/*  POST-BREAKOUT MOVEMENT                                             */
/* ------------------------------------------------------------------ */

/**
 * MFE / MAE after a breakout using ONLY candles after it that exist in
 * `candles` (the caller passes the candles available at replay time).
 * No later candle -> every metric is null, never zero.
 * `options` may also be a number (end index, exclusive) for old callers.
 */
export function analyzePostBreakout(candles, breakout, options = {}) {
  const settings =
    typeof options === "number"
      ? { endIndexExclusive: options }
      : (options ?? {});
  const horizon =
    settings.horizonCandles !== undefined
      ? settings.horizonCandles
      : DEFAULT_MARKET_STRUCTURE_CONFIG.postBreakout.horizonCandles;

  const nullMetrics = (status) => ({
    status,
    measurementStatus: "provisional",
    candlesAfterBreakout: 0,
    horizonCandles: horizon,
    mfe: null,
    mfePercent: null,
    mae: null,
    maePercent: null,
    mfeR: null,
    maeR: null,
  });

  const index = breakout?.breakoutIndex ?? breakout?.candleIndex;
  const price = breakout?.breakoutPrice ?? breakout?.candle?.close;

  if (
    !breakout ||
    index === undefined ||
    index === null ||
    !Number.isFinite(price) ||
    (breakout.direction !== "bullish" && breakout.direction !== "bearish")
  ) {
    return nullMetrics("no_confirmed_breakout");
  }

  const endExclusive = settings.endIndexExclusive ?? candles.length;
  const later = candles.slice(index + 1, endExclusive);

  if (later.length === 0) return nullMetrics("no_post_breakout_candles");

  const window = horizon ? later.slice(0, horizon) : later;
  const bullish = breakout.direction === "bullish";

  const favorable = Math.max(
    0,
    ...window.map((candle) =>
      bullish ? candle.high - price : price - candle.low,
    ),
  );
  const adverse = Math.max(
    0,
    ...window.map((candle) =>
      bullish ? price - candle.low : candle.high - price,
    ),
  );

  const stop = breakout.stopPrice ?? breakout.correctionExtreme;
  const risk = Number.isFinite(stop) ? Math.abs(price - stop) : null;

  return {
    status: "measured",
    measurementStatus:
      horizon && later.length >= horizon ? "horizon_complete" : "provisional",
    candlesAfterBreakout: window.length,
    horizonCandles: horizon,
    mfe: round2(favorable),
    mfePercent: round2((favorable / price) * 100),
    mae: round2(adverse),
    maePercent: round2((adverse / price) * 100),
    mfeR: risk && risk > 0 ? round2(favorable / risk) : null,
    maeR: risk && risk > 0 ? round2(adverse / risk) : null,
  };
}

/* ------------------------------------------------------------------ */
/*  SETUP VIEW                                                         */
/* ------------------------------------------------------------------ */

function describeImpulseCandles(candles, impulse) {
  if (!impulse || impulse.startIndex == null || impulse.endIndex == null)
    return null;

  const extremeCandle = candles[impulse.endIndex];

  if (!extremeCandle) return null;

  const extremeIsPullbackCandle = isCounterTrendCandle(
    extremeCandle,
    impulse.direction,
  );
  const lastIndex = extremeIsPullbackCandle
    ? impulse.endIndex - 1
    : impulse.endIndex;

  if (lastIndex < impulse.startIndex) return null;

  return {
    count: lastIndex - impulse.startIndex + 1,
    startTime: candles[impulse.startIndex].startTime,
    endTime: candles[lastIndex].endTime,
    extremeCandleStartTime: extremeCandle.startTime,
    extremeCandleIsPullbackCandle: extremeIsPullbackCandle,
  };
}

function buildSetupView(engine, thresholdPercent = 40, kind = "primary") {
  const tracked = legacyTracked(engine);
  const impulse = legacyImpulseView(engine, kind);
  const latestBreakout = breakoutViewFromEngine(engine);
  const latestQualifying = [...engine.breakoutEvents]
    .reverse()
    .find((event) => event.qualification === "qualifying");
  const latestEvent =
    engine.breakoutEvents[engine.breakoutEvents.length - 1] ?? null;

  const thresholdList = retracementThresholdsFor(
    impulse ? impulse.number : 1,
    engine.config,
  );

  return {
    impulse,
    // Explains a null `impulse` (provisional "direction not established").
    impulseStatus:
      engine.state === "AWAITING_IMPULSE"
        ? (engine.diagnostics.find(
            (d) => d.code === "AWAITING_IMPULSE_DIRECTION",
          ) ?? null)
        : null,
    impulseCandles: describeImpulseCandles(engine.candles, impulse),
    state: engine.state,
    phase: tracked.phase,
    impulseNumber: tracked.impulseNumber,
    legCount: tracked.legCount,
    legs: tracked.legs,
    pending: tracked.pending,
    pullbackCount: tracked.pullbackCount,
    eligiblePullbackCount: tracked.eligiblePullbackCount,
    breakoutCount: tracked.breakoutCount,
    breakoutAttemptCount: tracked.breakoutAttemptCount,
    closeBreakoutEventCount: tracked.closeBreakoutEventCount,
    wickAttemptCount: tracked.wickAttemptCount,
    tradeEligibleBreakoutCount: tracked.tradeEligibleBreakoutCount,
    terminated: tracked.terminated,
    cycles: tracked.cycles,
    pullback: pullbackViewFromEngine(engine, thresholdPercent),
    thresholdComparison: thresholdList.map((thresholdPercentValue) => ({
      thresholdPercent: thresholdPercentValue,
      result: pullbackViewFromEngine(engine, thresholdPercentValue),
    })),
    breakout: latestBreakout,
    qualifyingBreakout: latestQualifying
      ? legacyBreakoutView(latestQualifying, engine)
      : null,
    breakoutQuality: latestEvent
      ? analyzeBreakoutQuality(engine.candles, latestBreakout)
      : { status: "not_available", reason: "No confirmed breakout candle." },
    postBreakout: latestEvent
      ? analyzePostBreakout(engine.candles, latestBreakout, {
          horizonCandles: engine.config.postBreakout.horizonCandles,
        })
      : analyzePostBreakout(engine.candles, null),
  };
}

/**
 * Legacy entry point: engine seeded with a given impulse, setup view out.
 */
export function analyzeSetup(candles, impulse, options = {}) {
  const engine = impulse
    ? runMarketStructureEngine(candles, {
        asOf: options.asOf,
        config: options.config,
        seedImpulse: impulse,
      })
    : runMarketStructureEngine([], {});

  return buildSetupView(
    engine,
    options.thresholdPercent ?? 40,
    options.kind ?? "internal",
  );
}

/**
 * Detect independent breaks of confirmed swing levels.
 *
 * Important timing rule:
 * A swing level must already be confirmed by the PREVIOUS candle's
 * close before the current candle can generate a crossing event.
 *
 * This avoids retroactively reporting a break when a level becomes
 * known only at the same close that price crosses it.
 */
export function detectConfirmedSwingBreakouts(
  completedCandles,
  swings,
  replayTime,
) {
  const replayMinutes = timeToMinutes(replayTime);

  if (replayMinutes === null) {
    throw new Error("Invalid replayTime. Expected HH:mm.");
  }

  const visibleCandles = completedCandles
    .filter((candle) => {
      const endMinutes = timeToMinutes(candle.endTime);

      return (
        endMinutes !== null &&
        endMinutes <= replayMinutes &&
        candle.confirmed === true &&
        Number.isFinite(candle.close)
      );
    })
    .sort((a, b) => timeToMinutes(a.endTime) - timeToMinutes(b.endTime));

  const validSwings = swings.filter((swing) => {
    const swingMinutes = timeToMinutes(swing.time);
    const confirmedMinutes = timeToMinutes(swing.confirmedAt);

    return (
      (swing.type === "high" || swing.type === "low") &&
      Number.isFinite(swing.price) &&
      Number.isInteger(swing.index) &&
      swingMinutes !== null &&
      confirmedMinutes !== null
    );
  });

  const events = [];

  for (let i = 1; i < visibleCandles.length; i += 1) {
    const previousCandle = visibleCandles[i - 1];
    const currentCandle = visibleCandles[i];

    const previousEndMinutes = timeToMinutes(previousCandle.endTime);
    const currentEndMinutes = timeToMinutes(currentCandle.endTime);

    // Only levels known by the previous candle's close are eligible.
    const knownSwings = validSwings.filter(
      (swing) =>
        timeToMinutes(swing.confirmedAt) <= previousEndMinutes &&
        timeToMinutes(swing.time) < currentEndMinutes,
    );

    const latestSwing = (type) => {
      const candidates = knownSwings
        .filter((swing) => swing.type === type)
        .sort((a, b) => {
          if (b.index !== a.index) return b.index - a.index;

          return timeToMinutes(b.time) - timeToMinutes(a.time);
        });

      return candidates[0] ?? null;
    };

    const swingLow = latestSwing("low");
    const swingHigh = latestSwing("high");

    // A bearish event requires a close crossing below the same,
    // already-known swing-low level.
    if (
      swingLow &&
      previousCandle.close >= swingLow.price &&
      currentCandle.close < swingLow.price
    ) {
      events.push({
        direction: "bearish",
        eventType: "SWING_LOW_BREAKDOWN",
        level: swingLow.price,
        swingTime: swingLow.time,
        swingConfirmedAt: swingLow.confirmedAt,
        previousClose: previousCandle.close,
        candleStartTime: currentCandle.startTime,
        candleEndTime: currentCandle.endTime,
        close: currentCandle.close,
        confirmationTime: currentCandle.endTime,
        candleIndex: i,
      });
    }

    // A bullish event requires a close crossing above the same,
    // already-known swing-high level.
    if (
      swingHigh &&
      previousCandle.close <= swingHigh.price &&
      currentCandle.close > swingHigh.price
    ) {
      events.push({
        direction: "bullish",
        eventType: "SWING_HIGH_BREAKOUT",
        level: swingHigh.price,
        swingTime: swingHigh.time,
        swingConfirmedAt: swingHigh.confirmedAt,
        previousClose: previousCandle.close,
        candleStartTime: currentCandle.startTime,
        candleEndTime: currentCandle.endTime,
        close: currentCandle.close,
        confirmationTime: currentCandle.endTime,
        candleIndex: i,
      });
    }
  }

  return {
    replayTime,
    eventCount: events.length,
    events,
    latestEvent: events[events.length - 1] ?? null,
  };
}

/* ------------------------------------------------------------------ */
/*  SHORT SUMMARY (default API output)                                 */
/*  Reads engine output only. Candle labels are candle START times     */
/*  (what a chart shows). `knownAt` / `closedAt` are completion times. */
/*  Pass { detail: "full" } to analyzeMarketStructure for everything.  */
/* ------------------------------------------------------------------ */

const pctOf = (part, whole) =>
  Number.isFinite(part) && Number.isFinite(whole) && whole > 0
    ? Number(((part / whole) * 100).toFixed(2))
    : null;

function buildSummary(engine, thresholdPercent = 40) {
  const seqOf = (type, key, value) =>
    engine.events.find((event) => event.type === type && event[key] === value)
      ?.seq ?? 0;

  const impulses = engine.impulses.map((imp) => {
    const extreme = imp.extreme;
    const movePoints = extreme
      ? Math.abs(extreme.price - imp.startPrice)
      : null;
    const ownPullbacks = engine.pullbacks.filter(
      (p) => p.impulseNumber === imp.number,
    );
    const lastPullback = ownPullbacks[ownPullbacks.length - 1] ?? null;

    return {
      number: imp.number,
      direction: imp.direction,
      status: imp.status,
      provisional:
        (imp.source === "two_candle_momentum" ||
          imp.source === "opening_break" ||
          imp.source === "first_candle_move") &&
        !imp.frozenLevel,
      startedBy: imp.derivedFrom
        ? `Breakout ${imp.derivedFrom.breakoutNumber} (low/high of Pullback ${imp.derivedFrom.pullbackNumber})`
        : imp.source === "first_candle_move"
          ? "opening candle move"
          : imp.source === "two_candle_momentum"
            ? "opening momentum"
            : imp.source === "opening_break"
              ? "opening break"
              : imp.source === "first_confirmed_swing"
                ? "first confirmed swing"
                : imp.source,

      start: { price: imp.startPrice, candle: imp.startTime },
      extreme: extreme
        ? { price: extreme.price, candle: extreme.candleStartTime }
        : null,
      movePoints: movePoints === null ? null : round2(movePoints),
      movePercent: pctOf(movePoints, imp.startPrice),
      candleCount: extreme ? extreme.index - imp.startIndex + 1 : null,
      frozenLevel: imp.frozenLevel
        ? {
            price: imp.frozenLevel.price,
            candle: imp.frozenLevel.levelCandleStartTime ?? null,
          }
        : null,
      latestRetracementPercent:
        lastPullback && lastPullback.retracement
          ? lastPullback.retracement.percent
          : null,
      pullbacks: ownPullbacks.map((p) => p.number),
      completedBy: imp.completedByBreakoutNumber
        ? `Breakout ${imp.completedByBreakoutNumber}`
        : null,
      knownAt: imp.knownAt,
      _seq: seqOf("IMPULSE_STARTED", "impulseNumber", imp.number),
    };
  });

  const pullbacks = engine.pullbacks.map((p) => {
    const r = p.retracement;

    return {
      number: p.number,
      impulseNumber: p.impulseNumber,
      status: p.status === "active" ? "active" : p.outcome,
      candles: p.countedCandleCount,
      oppositeCandles: p.oppositeCandleCount,
      extensionCandles: p.extensionCandleCount,
      neutralCandles: p.neutralCandleCount,
      countedCandles: p.countedCandles.map((c) => ({
        candle: c.startTime,
        type: c.reason,
      })),
      startedAt: p.firstCandleStartTime,
      extreme: {
        price: p.correctionExtreme,
        candle: p.correctionExtremeCandleStartTime ?? null,
      },
      retracementPercent: r ? r.percent : null,
      retracementFrom: {
        impulseStart: p.impulseStartPrice,
        impulseExtreme: p.extremeAtStart,
      },
      thresholdsReached: r
        ? r.thresholds.filter((t) => t.reached).map((t) => t.threshold)
        : [],
      deep: r && r.percent !== null ? r.percent > thresholdPercent : null,
      qualified: p.qualificationMet,
      frozenLevel: p.frozenLevel.price,
      wickAttempts: p.wickAttemptCount,
      endedBy: p.endedByLabel,
      _seq: seqOf("PULLBACK_STARTED", "pullbackNumber", p.number),
    };
  });

  const breakouts = engine.breakoutEvents.map((e) => {
    const view = legacyBreakoutView(e, engine);
    const qualified = e.qualification === "qualifying";
    const post = analyzePostBreakout(engine.candles, view, {
      horizonCandles: engine.config.postBreakout.horizonCandles,
    });

    return {
      label: e.label,
      type: qualified ? "qualified" : "attempt",
      impulseNumber: e.impulseNumber,
      pullbackNumber: e.pullbackNumber,
      candle: e.candle.startTime,
      closedAt: e.candle.endTime,
      close: e.candle.close,
      level: e.frozenLevel.price,
      closeBeyondPoints: e.closeVersusLevel.distance,
      closeBeyondPercent: e.closeVersusLevel.percentOfLevel,
      qualified,
      reasons: e.qualificationReasonCodes,
      countedPullbackCandles: e.countedPullbackCandles,
      retracementPercent: e.retracementPercent,
      body: {
        position: e.body.position,
        insidePercent: e.body.insidePercent,
        outsidePercent: e.body.outsidePercent,
      },
      quality: {
        score: e.quality.score,
        grade: e.quality.grade,
        classification: e.quality.classification,
      },
      stopPrice: e.correctionExtreme,
      riskPercent: view.riskPercent,
      startsImpulse: qualified ? e.impulseNumber + 1 : null,
      afterBreakout:
        post.status === "measured"
          ? {
              candles: post.candlesAfterBreakout,
              mfePercent: post.mfePercent,
              maePercent: post.maePercent,
              mfeR: post.mfeR,
              maeR: post.maeR,
              measurement: post.measurementStatus,
            }
          : null,
      _seq: e.seq,
    };
  });

  const wickAttempts = engine.wickAttempts.map((w) => ({
    candle: w.candle.startTime,
    pullbackNumber: w.pullbackNumber,
    level: w.frozenLevel.price,
    wickExtreme: w.wickExtreme,
    beyondByPoints: w.beyondBy,
    close: w.candle.close,
    _seq: w.seq,
  }));

  const equalLevelCloses = engine.equalLevelCloses.map((e) => ({
    candle: e.candle.startTime,
    pullbackNumber: e.pullbackNumber,
    level: e.frozenLevel.price,
    close: e.candle.close,
  }));

  const broken =
    engine.events.find((e) => e.type === "STRUCTURE_BROKEN") ?? null;

  const readable = [
    ...impulses.map((i) => ({
      seq: i._seq,
      text: `Impulse ${i.number} ${i.direction}: ${i.start.price} (${i.start.candle}) -> ${
        i.extreme ? `${i.extreme.price} (${i.extreme.candle})` : "?"
      } = ${i.movePercent}% in ${i.candleCount} candles, ${i.status}${i.provisional ? ", provisional" : ""}`,
    })),
    ...pullbacks.map((p) => ({
      seq: p._seq,
      text: `Pullback ${p.number} (Impulse ${p.impulseNumber}): ${p.candles} counted candle${
        p.candles === 1 ? "" : "s"
      } (${p.oppositeCandles} opposite, ${p.extensionCandles} extension), retracement ${
        p.retracementPercent
      }%, ${p.status}`,
    })),
    ...wickAttempts.map((w) => ({
      seq: w._seq,
      text: `Wick attempt at ${w.candle} candle: high ${w.wickExtreme}, close ${w.close}, level ${w.level}`,
    })),
    ...breakouts.map((b) => ({
      seq: b._seq,
      text: `${b.label} at ${b.candle} candle: close ${b.close} vs level ${b.level} (${
        b.closeBeyondPercent
      }% beyond), ${
        b.qualified
          ? `qualified, starts Impulse ${b.startsImpulse}`
          : `nonqualifying (${b.reasons.join(", ")})`
      }, quality ${b.quality.score}`,
    })),
    ...(broken
      ? [
          {
            seq: broken.seq,
            text: `Structure broken at ${engine.candles[broken.candleIndex].startTime} candle: close ${broken.close} beyond impulse start ${broken.impulseStartPrice}`,
          },
        ]
      : []),
  ]
    .sort((a, b) => a.seq - b.seq)
    .map((item) => item.text);

  const strip = (list) =>
    list.map((item) => {
      const { _seq, seq, ...rest } = item;
      return rest;
    });

  const awaiting =
    engine.diagnostics.find((d) => d.code === "AWAITING_IMPULSE_DIRECTION") ??
    null;

  const waitingFor =
    engine.state === "AWAITING_IMPULSE"
      ? awaiting
        ? awaiting.message
        : "an impulse"
      : engine.state === "STRUCTURE_BROKEN"
        ? "nothing: structure is broken"
        : engine.state === "CORRECTION"
          ? engine.frozenLevel
            ? `a close beyond ${engine.frozenLevel.price} (breakout)`
            : "a close beyond the frozen level"
          : "the next counted pullback candle";

  return {
    detail: "summary",
    asOf: engine.asOf,
    timeframe: "5m",
    candlesUsed: engine.candleCount,
    state: engine.state,
    direction: engine.direction,
    lastCandle: engine.candles.length
      ? (({ open, high, low, close, startTime, endTime }) => ({
          open,
          high,
          low,
          close,
          startTime,
          endTime,
        }))(engine.candles[engine.candles.length - 1])
      : null,
    current: {
      impulseNumber: engine.activeImpulse ? engine.activeImpulse.number : null,
      pullbackNumber: engine.activePullback
        ? engine.activePullback.number
        : null,
      frozenLevel: engine.frozenLevel ? engine.frozenLevel.price : null,
      waitingFor,
    },
    counts: {
      impulses: engine.counts.impulseCount,
      pullbacks: engine.counts.pullbackCount,
      breakouts: engine.counts.qualifyingBreakoutCount,
      breakoutAttempts: engine.counts.breakoutAttemptCount,
      wickAttempts: engine.counts.wickAttemptCount,
      equalLevelCloses: engine.counts.equalLevelCloseCount,
    },
    readable,
    impulses: strip(impulses),
    pullbacks: strip(pullbacks),
    breakouts: strip(breakouts),
    wickAttempts: strip(wickAttempts),
    equalLevelCloses,
    thresholdPercent,
    researchThresholds: retracementThresholdsFor(
      engine.activeImpulse ? engine.activeImpulse.number : 1,
      engine.config,
    ),
    diagnostics: engine.diagnostics,
    configVersion: engine.config.version,
  };
}

/**
 * Shared market-structure analysis.
 *
 * `primary` is the forward-only engine (Impulse 1 = first established
 * directional structure, then numbered impulses / pullbacks / breakouts).
 * `internal` runs the SAME rules seeded from the latest alternating swing
 * pair. That seed is re-selected at every replay time, so `internal` is a
 * convenience view and not part of the deterministic event history.
 */
export function analyzeMarketStructure(
  minuteCandles,
  date,
  replayTime,
  thresholdPercent = 40,
  options = {},
) {
  const fiveMinuteCandles = buildCompletedFiveMinuteCandles(
    minuteCandles,
    date,
    replayTime,
  );

  const engineOptions = { asOf: replayTime, config: options.config };

  const primaryEngine = runMarketStructureEngine(
    fiveMinuteCandles,
    engineOptions,
  );

  // Default output is the short summary. Pass { detail: "full" } for the
  // complete (long) structure used by the older callers.
  if (options.detail !== "full") {
    return buildSummary(primaryEngine, thresholdPercent);
  }

  const swings = detectConfirmedSwings(fiveMinuteCandles);
  const legacyPrimary = detectPrimaryImpulse(fiveMinuteCandles, swings);
  const internalImpulse = detectLatestImpulse(fiveMinuteCandles, swings);

  const internalEngine = internalImpulse
    ? runMarketStructureEngine(fiveMinuteCandles, {
        ...engineOptions,
        seedImpulse: internalImpulse,
      })
    : runMarketStructureEngine([], {});

  const swingBreakouts = detectConfirmedSwingBreakouts(
    fiveMinuteCandles,
    swings,
    replayTime,
  );

  const primary = buildSetupView(primaryEngine, thresholdPercent, "primary");
  const internal = buildSetupView(internalEngine, thresholdPercent, "internal");

  primary.pullbackAtRequestedThreshold = pullbackViewFromEngine(
    primaryEngine,
    thresholdPercent,
  );
  internal.pullbackAtRequestedThreshold = pullbackViewFromEngine(
    internalEngine,
    thresholdPercent,
  );

  return {
    asOf: replayTime,
    timeframe: "5m",
    completedCandleCount: fiveMinuteCandles.length,
    fiveMinuteCandles,
    swingBreakouts,
    confirmedSwings: swings,
    primary,
    primaryImpulseCandidates: legacyPrimary.candidates,
    primaryImpulseDefinition:
      primaryEngine.config.impulseStart.mode === "two_candle_momentum"
        ? "opening_same_colour_candles_then_first_confirmed_swing"
        : "first_confirmed_swing_session_extreme_to_swing",
    legacyLargestImpulseDefinition: legacyPrimary.definition,
    internal,
    engine: {
      state: primaryEngine.state,
      counts: primaryEngine.counts,
      events: primaryEngine.events,
      impulses: primaryEngine.impulses,
      pullbacks: primaryEngine.pullbacks,
      breakoutEvents: primaryEngine.breakoutEvents,
      wickAttempts: primaryEngine.wickAttempts,
      equalLevelCloses: primaryEngine.equalLevelCloses,
      diagnostics: primaryEngine.diagnostics,
      configVersion: primaryEngine.config.version,
    },
    breakoutPhase: "research_definition_v7",
    researchThresholds: retracementThresholdsFor(
      primary.impulseNumber ?? 1,
      primaryEngine.config,
    ),
  };
}
