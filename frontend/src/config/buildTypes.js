export const BUILD_TYPES = [
  {
    key: "LONG_BUILDUP",
    label: "Long",
    short: "L",
    arrow: "↗",
    color: "#15803d",
    bg: "#dcfce7",
  },
  {
    key: "SHORT_COVERING",
    label: "Short Covering",
    short: "SC",
    arrow: "↑",
    color: "#047857",
    bg: "#d1fae5",
  },
  {
    key: "SHORT_BUILDUP",
    label: "Short",
    short: "S",
    arrow: "↘",
    color: "#b91c1c",
    bg: "#fee2e2",
  },
  {
    key: "LONG_UNWINDING",
    label: "Long Unwinding",
    short: "LU",
    arrow: "↓",
    color: "#c2410c",
    bg: "#ffedd5",
  },
  {
    key: "NEUTRAL",
    label: "Neutral",
    short: "N",
    arrow: "—",
    color: "#475569",
    bg: "#f1f5f9",
  },
];

export const BUILD_MAP = Object.fromEntries(BUILD_TYPES.map((b) => [b.key, b]));