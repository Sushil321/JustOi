import { apiGet } from "./client";

export function getTimeline(date, options) {
  return apiGet(`/market/timeline/${encodeURIComponent(date)}`, options);
}

export function getSnapshot(date, params = {}, options) {
  const qs = new URLSearchParams();

  if (params.time) qs.set("time", params.time);
  if (params.sort) qs.set("sort", params.sort);
  if (params.order) qs.set("order", params.order);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.universe) qs.set("universe", params.universe);
  if (params.build?.length) qs.set("build", params.build.join(","));
  if (params.filters?.length) qs.set("filters", JSON.stringify(params.filters));
  if (params.limit) qs.set("limit", String(params.limit));

  const query = qs.toString();
  return apiGet(`/market/snapshot/${encodeURIComponent(date)}${query ? `?${query}` : ""}`, options);
}

export function getDates(options) {
  return apiGet("/market/dates", options);
}