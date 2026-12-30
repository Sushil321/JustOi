// Quick buttons only. No button is selected at start (= from 09:15).
export const WINDOWS = [15, 30, 60, 90, 120];

// key = field name in the momentum API
export const MOMENTUM_COLUMNS = [
  { key: "symbol", label: "Symbol", filterable: false, align: "left" },
 
  {
    key: "dayRvolMove",
    label: "Day RVOL 09:15 → Now",
    filterable: true,
    align: "right",
  },
  { key: "spikeDays", label: "Spike (days)", filterable: true, align: "right" },
  { key: "price", label: "Price", filterable: true, align: "right" },
  { key: "priceChg", label: "Price Chg %", filterable: true, align: "right" },
  
  { key: "rvolChg", label: "RVOL Chg %", filterable: true, align: "right" },
  { key: "dayRvol", label: "Day RVOL", filterable: true, align: "right" },
  { key: "volume", label: "Volume", filterable: true, align: "right" },
  { key: "volChg", label: "Vol Chg %", filterable: true, align: "right" },
  { key: "oi", label: "OI", filterable: true, align: "right" },
  { key: "oiChg", label: "OI Chg %", filterable: true, align: "right" },
  { key: "oiChgDiff", label: "OI vs Prev", filterable: true, align: "right" },
  {
    key: "build",
    label: "Build",
    filterable: false,
    sortable: false,
    align: "center",
  },
  { key: "basis", label: "Basis ₹", filterable: true, align: "right" },
  { key: "basisChg", label: "Basis Chg %", filterable: true, align: "right" },
  
  { key: "buyPct", label: "Buy %", filterable: true, align: "right" },
  { key: "buyPctChg", label: "Buy % Chg", filterable: true, align: "right" },
  { key: "spreadPct", label: "Spread %", filterable: true, align: "right" },
];

// up = steadily increasing (1), down = steadily decreasing (-1)
const trend = (field) => ({ up: [field, "eq:1"], down: [field, "eq:-1"] });

export const TOGGLES = [
  { id: "price", label: "Price", ...trend("priceTrend") },
  { id: "volume", label: "Volume", ...trend("volTrend") },
  { id: "rvol", label: "RVOL", ...trend("rvolTrend") },
  { id: "oi", label: "OI", ...trend("oiTrend") },
  { id: "basis", label: "Basis", ...trend("basisTrend") },
  { id: "dayRvol", label: "Day RVOL", ...trend("dayRvolTrend") },
  {
    id: "oiFaster",
    label: "OI vs previous",
    up: ["oiChgDiff", "gt:0"],
    down: ["oiChgDiff", "lt:0"],
  },
  
];
