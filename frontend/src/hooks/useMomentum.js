import { useEffect, useState } from "react";
import { getMomentum } from "../api/momentumApi";


// The API needs at least one finished minute after 09:15.
const isReady = (p) => Boolean(p.date && p.time && p.time > "09:15");


export function useMomentum(params) {
  const key = JSON.stringify(params);
  const [state, setState] = useState({
    key: null,
    data: null,
    error: null,
    loading: false,
  });


  useEffect(() => {
    const p = JSON.parse(key);
    if (!isReady(p)) return undefined;


    const controller = new AbortController();


    getMomentum(p.date, p, { signal: controller.signal })
      .then((data) => setState({ key, data, error: null, loading: false }))
      .catch((error) => {
        if (error.name === "AbortError") return;
        setState({ key, data: null, error, loading: false });
      });


    return () => controller.abort();
  }, [key]);


  // Derived during render, so no setState is needed in the effect body.
  if (!isReady(JSON.parse(key))) {
    return { data: null, error: null, loading: false };
  }


  // A new request is in flight: keep the previous data on screen, as before.
  if (state.key !== key) {
    return { data: state.data, error: null, loading: true };
  }


  return { data: state.data, error: state.error, loading: false };
}