import { useState } from "react";
import { MOMENTUM_COLUMNS } from "../../config/momentumColumns";
import {
  formatPrice,
  formatIndianUnit,
  formatSignedPct,
  formatRvol,
  pctClass,
} from "../../utils/formatters";
import BuildBadge from "../movers/BuildBadge";
import ColumnFilterPopover from "../movers/ColumnFilterPopover";

const BUILD_KEYS = {
  "Long Build-up": "LONG_BUILDUP",
  "Short Build-up": "SHORT_BUILDUP",
  "Short Covering": "SHORT_COVERING",
  "Long Unwinding": "LONG_UNWINDING",
  Neutral: "NEUTRAL",
};

// Each click on the "Build" header moves to the next one. null = no filter.
const BUILD_CYCLE = [
  null,
  "Long Build-up",
  "Short Build-up",
  "Short Covering",
  "Long Unwinding",
];

const STEADY = { 1: " ▲", "-1": " ▼" };
const dash = <span className="muted">—</span>;

function renderCell(row, key) {
  const value = row[key];
  if (key === "build") return <BuildBadge build={BUILD_KEYS[value]} />;
  if (key === "looseMatched")
    return row.looseTotal ? `${value}/${row.looseTotal}` : dash;
  if (key === "dayRvolMove") {
    if (value == null) return dash;
    return (
      <span
        className={pctClass(value)}
        title={`${formatSignedPct(value)} since 09:15`}
      >
        {formatRvol(row.dayRvolFirst)} → {formatRvol(row.dayRvol)}
        {STEADY[row.dayRvolTrend]}
      </span>
    );
  }
  if (key === "spikeDays") {
    if (row.peakRvol == null) return dash;
    const all = value > 0 && value === row.spikeAvailable;
    return (
      <span style={{ fontWeight: value >= 20 ? 700 : 400 }}>
        {value > 0 ? `⚡ ${all ? "all " : ""}${value}D · ` : ""}
        {formatRvol(row.peakRvol)} @ {row.peakTime}
      </span>
    );
  }
  if (value == null) return dash;

  switch (key) {
    case "symbol":
      return <span className="symbol-cell">{value}</span>;
    case "price":
      return formatPrice(value);
    case "volume":
    case "oi":
      return formatIndianUnit(value);
    case "rvol":
      return `${formatRvol(value)}${STEADY[row.rvolTrend] ?? ""}`;
    case "dayRvol":
      return formatRvol(value);
    case "basis":
      return <span className={pctClass(value)}>{value.toFixed(2)}</span>;
    case "buyPct":
      return `${value.toFixed(1)}%`;
    case "spreadPct":
      return `${value.toFixed(3)}%`;
    default:
      return <span className={pctClass(value)}>{formatSignedPct(value)}</span>;
  }
}

export default function MomentumTable({
  rows,
  sort,
  order,
  onSort,
  filters,
  onSetFilter,
  onClearFilter,
}) {
  const [openField, setOpenField] = useState(null);
  const [buildStep, setBuildStep] = useState(0);

  const build = BUILD_CYCLE[buildStep];
  const shownRows = build ? rows.filter((row) => row.build === build) : rows;
  const nextBuild = () => setBuildStep((i) => (i + 1) % BUILD_CYCLE.length);

  return (
    <div className="table-wrap momentum-table-wrap">
      <table className="movers-table">
        <thead>
          <tr>
            {MOMENTUM_COLUMNS.map((col) => {
              const current = filters.find((f) => f.field === col.key);
              const isBuild = col.key === "build";
              return (
                <th key={col.key} className={`align-${col.align}`}>
                  <div className="th-inner">
                    <button
                      type="button"
                      className="sort-btn"
                      disabled={!isBuild && col.sortable === false}
                      title={isBuild ? "Click to filter by build" : undefined}
                      style={isBuild ? { cursor: "pointer" } : undefined}
                      onClick={() => (isBuild ? nextBuild() : onSort(col.key))}
                    >
                      {col.label}
                      {isBuild && build && (
                        <span className="sort-arrow">
                          {" "}
                          : {build} ({shownRows.length})
                        </span>
                      )}
                      {sort === col.key && (
                        <span className="sort-arrow">
                          {order === "asc" ? " ▲" : " ▼"}
                        </span>
                      )}
                    </button>
                    {col.filterable && (
                      <button
                        type="button"
                        className={`filter-btn ${current ? "on" : ""}`}
                        onClick={() =>
                          setOpenField(openField === col.key ? null : col.key)
                        }
                        title="Filter"
                      >
                        ▿
                      </button>
                    )}
                  </div>
                  {openField === col.key && (
                    <ColumnFilterPopover
                      field={col.key}
                      label={col.label}
                      current={current}
                      onApply={onSetFilter}
                      onClear={onClearFilter}
                      onClose={() => setOpenField(null)}
                    />
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {shownRows.map((row) => (
            <tr key={row.symbol}>
              {MOMENTUM_COLUMNS.map((col) => (
                <td key={col.key} className={`align-${col.align}`}>
                  {renderCell(row, col.key)}
                </td>
              ))}
            </tr>
          ))}
          {build && shownRows.length === 0 && (
            <tr>
              <td colSpan={MOMENTUM_COLUMNS.length} className="muted">
                No stocks in {build}. Click Build again.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}