import { useCallback, useEffect, useRef, useState } from "react";
import { slotToTime } from "../utils/marketTime";

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function useReplay({ maxSlot, initialSlot = 0, followEnd = false }) {
  const [rawSlot, setRawSlot] = useState(() => clamp(initialSlot, 0, maxSlot));
  const prevMaxRef = useRef(maxSlot);

  // Keep the bar inside range when maxSlot changes.
  // In live mode, a bar sitting at the latest minute moves along with the new maximum.
  useEffect(() => {
    const prevMax = prevMaxRef.current;
    prevMaxRef.current = maxSlot;
    setRawSlot((prev) => {
      if (followEnd && prev >= prevMax) return maxSlot;
      return clamp(prev, 0, maxSlot);
    });
  }, [maxSlot, followEnd]);

  const setSlot = useCallback(
    (next) => setRawSlot(clamp(next, 0, maxSlot)),
    [maxSlot]
  );

  const step = useCallback(
    (delta) => setRawSlot((prev) => clamp(prev + delta, 0, maxSlot)),
    [maxSlot]
  );

  const start = useCallback(() => setRawSlot(0), []);
  const end = useCallback(() => setRawSlot(maxSlot), [maxSlot]);

  return {
    slot: rawSlot,
    time: slotToTime(rawSlot),
    maxSlot,
    atEnd: rawSlot >= maxSlot,
    setSlot,
    step,
    start,
    end,
  };
}