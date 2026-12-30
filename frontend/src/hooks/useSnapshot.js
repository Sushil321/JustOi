import { useEffect, useState } from "react";
import { getSnapshot } from "../api/marketApi";


// params: { date, time, search, build, filters, sort, order }
export function useSnapshot(params) {
  // Serialising the params keeps the effect stable when callers pass new array objects.
  const key = JSON.stringify(params ?? {});
  const [state, setState] = useState({ key: null, data: null, error: null });


  useEffect(() => {
    const p = JSON.parse(key);
    if (!p.date || !p.time) return undefined;


    const controller = new AbortController();


    getSnapshot(p.date, p, { signal: controller.signal })
      .then((data) => setState({ key, data, error: null }))
      .catch((error) => {
        if (error.name === "AbortError") return;
        setState((s) => ({ key, data: s.data, error }));
      });


    return () => controller.abort();
  }, [key]);


  // Derived during render, so no setState is needed in the effect body.
  const p = JSON.parse(key);
  const ready = Boolean(p.date && p.time);
  const current = state.key === key;


  return {
    data: state.data,
    error: current ? state.error : null,
    loading: ready && !current,
  };
}