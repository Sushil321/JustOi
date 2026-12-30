const { httpError, round } = require("./marketUtils");

const BUILDS = ["LONG_BUILDUP", "SHORT_BUILDUP", "SHORT_COVERING", "LONG_UNWINDING", "NEUTRAL"];
const NUMERIC_FIELDS = [
  "price", "price_change", "price_change_pct",
  "oi", "oi_change", "oi_change_pct",
  "volume", "volume_change", "volume_change_pct",
  "rvol_20d",
];
const SORT_FIELDS = ["symbol", "build", ...NUMERIC_FIELDS];
const NUMERIC_OPS = ["gt", "gte", "lt", "lte", "eq", "between"];

function classifyBuild(priceChange, oiChange) {
  if (priceChange == null || oiChange == null) return null;
  if (priceChange === 0 || oiChange === 0) return "NEUTRAL";
  if (priceChange > 0 && oiChange > 0) return "LONG_BUILDUP";
  if (priceChange < 0 && oiChange > 0) return "SHORT_BUILDUP";
  if (priceChange > 0 && oiChange < 0) return "SHORT_COVERING";
  return "LONG_UNWINDING";
}

function pct(change, base) {
  if (change == null || !base) return null;
  return round((change / base) * 100, 2);
}

// state: { p: price, oi, v: cumulative futures volume }
// ref:   { p: prev close, oi: prev last OI, v: prev total volume } or null
function buildRow({ symbol, state, ref, rvolBase, info }) {
  const price = state.p;
  const oi = state.oi ?? null;
  const volume = state.v;

  const priceChange = ref ? price - ref.p : null;
  const oiChange = ref && ref.oi != null && oi != null ? oi - ref.oi : null;
  const volumeChange = ref && ref.v != null ? volume - ref.v : null;

  return {
    symbol,
    expiry_date: info?.expiry_date ?? null,
    price: round(price, 2),
    prev_close: ref ? round(ref.p, 2) : null,
    price_change: round(priceChange, 2),
    price_change_pct: pct(priceChange, ref?.p),
    oi,
    prev_oi: ref?.oi ?? null,
    oi_change: round(oiChange, 0),
    oi_change_pct: pct(oiChange, ref?.oi),
    build: classifyBuild(priceChange, oiChange),
    volume: Math.round(volume),
    volume_change: round(volumeChange, 0),
    volume_change_pct: pct(volumeChange, ref?.v),
    rvol_20d: rvolBase > 0 ? round(volume / rvolBase, 2) : null,
  };
}

function validateFilter(f) {
  if (!f || typeof f !== "object") throw httpError(400, "each filter must be an object");
  const { field, op } = f;

  if (field === "build") {
    const values = (Array.isArray(f.value) ? f.value : [f.value]).map((v) => String(v).toUpperCase());
    if (values.some((v) => !BUILDS.includes(v))) throw httpError(400, `invalid build value; use one of ${BUILDS.join(", ")}`);
    return { field, op: "in", value: values };
  }

  if (!NUMERIC_FIELDS.includes(field)) {
    throw httpError(400, `filter field must be one of: build, ${NUMERIC_FIELDS.join(", ")}`);
  }
  if (!NUMERIC_OPS.includes(op)) throw httpError(400, `op must be one of: ${NUMERIC_OPS.join(", ")}`);

  if (op === "between") {
    const nums = (Array.isArray(f.value) ? f.value : []).map(Number);
    if (nums.length !== 2 || !nums.every(Number.isFinite)) throw httpError(400, "between needs [min, max]");
    return { field, op, value: nums };
  }

  const value = Number(f.value);
  if (!Number.isFinite(value)) throw httpError(400, "filter value must be a number");
  return { field, op, value };
}

function parseFilters(filtersParam, buildParam) {
  const filters = [];

  if (filtersParam) {
    let parsed;
    try {
      parsed = typeof filtersParam === "string" ? JSON.parse(filtersParam) : filtersParam;
    } catch {
      throw httpError(400, "filters must be a JSON array");
    }
    if (!Array.isArray(parsed)) throw httpError(400, "filters must be a JSON array");
    for (const f of parsed) filters.push(validateFilter(f));
  }

  if (buildParam) {
    const values = String(buildParam).split(",").map((v) => v.trim().toUpperCase()).filter(Boolean);
    const invalid = values.filter((v) => !BUILDS.includes(v));
    if (invalid.length) throw httpError(400, `unknown build: ${invalid.join(", ")}`);
    filters.push({ field: "build", op: "in", value: values });
  }

  return filters;
}

function parseSort(sort, order) {
  const field = sort || "price_change_pct";
  if (!SORT_FIELDS.includes(field)) throw httpError(400, `sort must be one of: ${SORT_FIELDS.join(", ")}`);
  return { field, order: order === "asc" ? "asc" : "desc" };
}

function matchFilter(row, f) {
  if (f.field === "build") return row.build != null && f.value.includes(row.build);

  const v = row[f.field];
  if (v == null) return false;

  switch (f.op) {
    case "gt": return v > f.value;
    case "gte": return v >= f.value;
    case "lt": return v < f.value;
    case "lte": return v <= f.value;
    case "eq": return v === f.value;
    case "between": return v >= f.value[0] && v <= f.value[1];
    default: return false;
  }
}

function applyFilters(row, filters) {
  return filters.every((f) => matchFilter(row, f));
}

// Nulls always go last, regardless of direction
function sortRows(rows, field, order) {
  const dir = order === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const x = a[field];
    const y = b[field];
    if (x == null && y == null) return a.symbol.localeCompare(b.symbol);
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === "string") return x.localeCompare(y) * dir || a.symbol.localeCompare(b.symbol);
    return (x - y) * dir || a.symbol.localeCompare(b.symbol);
  });
  return rows;
}

function countBuilds(rows) {
  const counts = Object.fromEntries(BUILDS.map((b) => [b, 0]));
  for (const row of rows) if (row.build) counts[row.build]++;
  return counts;
}

module.exports = {
  BUILDS,
  NUMERIC_FIELDS,
  SORT_FIELDS,
  buildRow,
  parseFilters,
  parseSort,
  applyFilters,
  sortRows,
  countBuilds,
};