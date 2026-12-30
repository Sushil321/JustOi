import { apiGet } from "./client";

export function getPeers(symbol, date, time, options) {
  return apiGet(`/peer-strength/${encodeURIComponent(symbol)}?${new URLSearchParams({ date, time })}`, options);
}
