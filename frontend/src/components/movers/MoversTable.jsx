import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { MOVERS_COLUMNS } from "../../config/columns";
import {
  formatPrice,
  formatIndianUnit,
  formatSignedPct,
  formatRvol,
  pctClass,
} from "../../utils/formatters";
import BuildBadge from "./BuildBadge";
import ColumnFilterPopover from "./ColumnFilterPopover";
import PeerPanel from "../peer/PeerPanel";
import "./moversPeer.css";

function renderCell(row, key) {
  switch (key) {
    case "symbol":
      return <span className="symbol-cell">{row.symbol}</span>;
    case "price":
      return formatPrice(row.price);
    case "price_change_pct":
      return <span className={pctClass(row.price_change_pct)}>{formatSignedPct(row.price_change_pct)}</span>;
    case "oi":
      return formatIndianUnit(row.oi);
    case "oi_change_pct":
      return <span className={pctClass(row.oi_change_pct)}>{formatSignedPct(row.oi_change_pct)}</span>;
    case "build":
      return <BuildBadge build={row.build} />;
    case "volume":
      return formatIndianUnit(row.volume);
    case "volume_change_pct":
      return <span className={pctClass(row.volume_change_pct)}>{formatSignedPct(row.volume_change_pct)}</span>;
    case "rvol_20d":
      return formatRvol(row.rvol_20d);
    default:
      return "—";
  }
}

export default function MoversTable({
  rows,
  sort,
  order,
  onSort,
  filters,
  onSetFilter,
  onClearFilter,
  selected,
  onSelect,
  date,
  time,
}) {
  const [openField, setOpenField] = useState(null);
  const bodyRef = useRef(null);
  const restore = useRef(null); // where the clicked row was on screen

  const rowOf = (symbol) =>
    bodyRef.current?.querySelector(`tr[data-symbol="${CSS.escape(symbol)}"]`);
  const selectedIndex = rows.findIndex((r) => r.symbol === selected);

  // Open: bring the stock to the top. Also follows it if the sort order moves it.
  useLayoutEffect(() => {
    if (selected) {
      const row = rowOf(selected);
      if (!row) return;
      const bar = document.querySelector(".replay-bar")?.offsetHeight ?? 0;
      bodyRef.current.style.setProperty(
        "--peer-height",
        `${window.innerHeight - bar - row.offsetHeight - 8}px`,
      );
      row.scrollIntoView({ block: "start" });
    } else if (restore.current) {
      // Close: put the row back where it was when clicked.
      const row = rowOf(restore.current.symbol);
      if (row) window.scrollBy(0, row.getBoundingClientRect().top - restore.current.top);
      restore.current = null;
    }
  }, [selected, selectedIndex]);

  const toggle = (symbol, event) => {
    if (symbol === selected) {
      onSelect(null);
      return;
    }
    restore.current = { symbol, top: event.currentTarget.getBoundingClientRect().top };
    onSelect(symbol);
  };

  return (
    <div className="table-wrap">
      <table className="movers-table">
        <thead>
          <tr>
            {MOVERS_COLUMNS.map((col) => {
              const current = filters.find((f) => f.field === col.key);

              return (
                <th key={col.key} className={`align-${col.align}`}>
                  <div className="th-inner">
                    <button
                      type="button"
                      className="sort-btn"
                      disabled={!col.sortable}
                      onClick={() => onSort(col.key)}
                    >
                      {col.label}
                      {sort === col.key && (
                        <span className="sort-arrow">{order === "asc" ? " ▲" : " ▼"}</span>
                      )}
                    </button>

                    {col.filterable && (
                      <button
                        type="button"
                        className={`filter-btn ${current ? "on" : ""}`}
                        onClick={() => setOpenField(openField === col.key ? null : col.key)}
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

        <tbody ref={bodyRef}>
          {rows.map((row) => (
            <Fragment key={row.symbol}>
              <tr
                data-symbol={row.symbol}
                className={row.symbol === selected ? "movers-row-open" : ""}
                onClick={(e) => toggle(row.symbol, e)}
                style={{ cursor: "pointer" }}
                title="Show peers"
              >
                {MOVERS_COLUMNS.map((col) => (
                  <td key={col.key} className={`align-${col.align}`}>
                    {renderCell(row, col.key)}
                  </td>
                ))}
              </tr>

              {row.symbol === selected && (
                <tr className="movers-peer-row">
                  <td colSpan={MOVERS_COLUMNS.length}>
                    <div className="movers-peer-box">
                      <PeerPanel
                        symbol={row.symbol}
                        date={date}
                        time={time}
                        onClose={() => onSelect(null)}
                      />
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}