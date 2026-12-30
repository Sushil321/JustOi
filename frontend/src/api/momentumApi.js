import { apiGet } from "./client";

// filters = strict: [["priceChg", "gt:1"], ...]
// loose: ["rvolChg:gt:100", ...]
export function getMomentum(
  date,
  { time, window, sort, order, filters = [], loose = [], looseFirst },
  options,
) {
  const qs = new URLSearchParams({ time, sort, order });
  if (window) qs.set("window", String(window)); // none = from 09:15
  filters.forEach(([field, condition]) => qs.append(field, condition));
  if (looseFirst === false) qs.set("looseFirst", "0");
  loose.forEach((item) => qs.append("loose", item));
  return apiGet(`/momentum/${encodeURIComponent(date)}?${qs}`, options);
}