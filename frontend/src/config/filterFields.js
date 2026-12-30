export const FILTER_OPS = [
  { value: "gt", label: "Greater than" },
  { value: "gte", label: "Greater or equal" },
  { value: "lt", label: "Less than" },
  { value: "lte", label: "Less or equal" },
  { value: "eq", label: "Equals" },
  { value: "between", label: "Between" },
];

export const NUMERIC_FILTER_FIELDS = [
  { field: "price", label: "Price" },
  { field: "price_change_pct", label: "Price %" },
  { field: "oi", label: "OI" },
  { field: "oi_change_pct", label: "OI %" },
  { field: "volume", label: "Volume" },
  { field: "volume_change_pct", label: "Vol %" },
  { field: "rvol_20d", label: "RVOL 20D" },
];

export const FIELD_LABEL_MAP = Object.fromEntries(
  NUMERIC_FILTER_FIELDS.map((f) => [f.field, f.label])
);