import { useState } from "react";
import { useMomentum } from "../../hooks/useMomentum";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import {
  WINDOWS,
  TOGGLES,
  MOMENTUM_COLUMNS,
} from "../../config/momentumColumns";
import { FILTER_OPS } from "../../config/filterFields";
import StatusMessage from "../common/StatusMessage";
import MomentumTable from "./MomentumTable";
import "./momentum.css";
import "./momentumLayout.css";

const NEXT_STATE = { off: "up", up: "down", down: "off" };
const ARROW = { off: "", up: " ↑", down: " ↓" };
const MIN_WINDOW = 5;
const MAX_WINDOW = 375;

const labelOf = (field) =>
  MOMENTUM_COLUMNS.find((c) => c.key === field)?.label ?? field;
const opLabel = (op) => FILTER_OPS.find((o) => o.value === op)?.label ?? op;

export default function MomentumPanel({ date, time, replayBar }) {
  const [windowSize, setWindowSize] = useState(null); // null = from 09:15
  const [custom, setCustom] = useState("");
  const [toggles, setToggles] = useState({});
  const [filters, setFilters] = useState([]);
  const [modes, setModes] = useState({}); // key -> "loose", default strict
  const [sort, setSort] = useState("rvol");
  const [order, setOrder] = useState("desc");
  const [looseFirst, setLooseFirst] = useState(true);
  const [search, setSearch] = useState("");

  const debouncedTime = useDebouncedValue(time, 150);

  // Toggles and column filters in one list, each Strict or Loose.
  const conditions = [
    ...TOGGLES.filter((t) => toggles[t.id] && toggles[t.id] !== "off").map(
      (t) => ({
        key: `t:${t.id}`,
        text: `${t.label}${ARROW[toggles[t.id]]}`,
        query: t[toggles[t.id]],
        remove: () => setToggles((prev) => ({ ...prev, [t.id]: "off" })),
      }),
    ),
    ...filters.map((f) => ({
      key: `f:${f.field}`,
      text: `${labelOf(f.field)} ${opLabel(f.op)} ${
        Array.isArray(f.value) ? f.value.join(" – ") : f.value
      }`,
      query: [
        f.field,
        f.op === "between"
          ? `between:${f.value[0]}:${f.value[1]}`
          : `${f.op}:${f.value}`,
      ],
      remove: () => clearFilter(f.field),
    })),
  ];
  const isLoose = (c) => modes[c.key] === "loose";

  const { data, error, loading } = useMomentum({
    date,
    time: debouncedTime,
    window: windowSize,
    sort,
    order,
    looseFirst,
    filters: conditions.filter((c) => !isLoose(c)).map((c) => c.query),
    loose: conditions.filter(isLoose).map((c) => c.query.join(":")),
  });

  const rows = data?.rows ?? [];

  // Search works on the rows already loaded; separate names with commas.
  const terms = search
    .toUpperCase()
    .split(",")
    .map((term) => term.trim())
    .filter(Boolean);
  const shownRows = terms.length
    ? rows.filter((r) => terms.some((term) => r.symbol.includes(term)))
    : rows;

  // Quick buttons: clicking the selected one again goes back to "from 09:15".
  const selectWindow = (w) => {
    setWindowSize(w === windowSize ? null : w);
    setCustom("");
  };

  const applyCustom = () => {
    const n = Math.round(Number(custom));
    if (n >= MIN_WINDOW && n <= MAX_WINDOW) setWindowSize(n);
  };

  const handleSort = (key) => {
    setLooseFirst(false); // clicked column decides the order
    if (sort === key) {
      setOrder((o) => (o === "asc" ? "desc" : "asc"));
    } else {
      setSort(key);
      setOrder(key === "symbol" ? "asc" : "desc");
    }
  };

  const setFilter = (f) =>
    setFilters((prev) => [...prev.filter((x) => x.field !== f.field), f]);
  const clearFilter = (field) =>
    setFilters((prev) => prev.filter((x) => x.field !== field));
  const clearAll = () => {
    setFilters([]);
    setToggles({});
    setModes({});
  };

  return (
    <section className="movers-panel momentum-full">
      <label className="toolbar-field">
        Search:
        <input
          type="text"
          placeholder="e.g. SBIN, LUPIN"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>

      <div className="movers-toolbar">
        <div className="mode-toggle">
          <button
            type="button"
            className={windowSize === null ? "active" : ""}
            onClick={() => selectWindow(null)}
          >
            From 09:15
          </button>
          {WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              className={w === windowSize ? "active" : ""}
              onClick={() => selectWindow(w)}
            >
              {w} min
            </button>
          ))}
        </div>

        <input
          type="number"
          min={MIN_WINDOW}
          max={MAX_WINDOW}
          placeholder="Custom min"
          aria-label="Custom minutes"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && applyCustom()}
          style={{ width: 120 }}
        />
        <button type="button" className="link-btn" onClick={applyCustom}>
          Apply
        </button>
      </div>

      <div className="build-legend">
        {TOGGLES.map((t) => {
          const state = toggles[t.id] ?? "off";
          return (
            <button
              key={t.id}
              type="button"
              className={`legend-item ${state !== "off" ? "active" : ""}`}
              onClick={() =>
                setToggles((prev) => ({ ...prev, [t.id]: NEXT_STATE[state] }))
              }
            >
              {t.label}
              {ARROW[state]}
            </button>
          );
        })}
      </div>

      <div className="filter-chips">
        {conditions.map((c) => (
          <span key={c.key} className="chip">
            {c.text}
            <button
              type="button"
              className="link-btn"
              title="Click to switch Strict / Loose"
              onClick={() => {
                setModes((prev) => ({
                  ...prev,
                  [c.key]: isLoose(c) ? "strict" : "loose",
                }));
                if (!isLoose(c)) setLooseFirst(true);
              }}
            >
              {isLoose(c) ? "Loose" : "Strict"}
            </button>
            <button type="button" onClick={c.remove} aria-label="Remove filter">
              ×
            </button>
          </span>
        ))}
        {conditions.some(isLoose) && (
          <button
            type="button"
            className="link-btn"
            onClick={() => setLooseFirst((v) => !v)}
          >
            Loose on top: {looseFirst ? "ON" : "OFF"}
          </button>
        )}
        {conditions.length > 0 && (
          <button type="button" className="link-btn" onClick={clearAll}>
            Clear filters
          </button>
        )}
      </div>

      {replayBar && <div className="momentum-replay">{replayBar}</div>}

      {time <= "09:15" && (
        <StatusMessage type="empty" message="Move the replay bar past 09:15." />
      )}
      {error && <StatusMessage type="error" message={error.message} />}
      {!data && loading && (
        <StatusMessage type="loading" message="Loading momentum…" />
      )}

      {/* The table stays visible with no matches, so filters can still be changed. */}
      {data && (
        <MomentumTable
          rows={shownRows}
          sort={sort}
          order={order}
          onSort={handleSort}
          filters={filters}
          onSetFilter={setFilter}
          onClearFilter={clearFilter}
        />
      )}

      {data && (
        <div className="movers-footer">
          {rows.length === 0 ? "No symbols match these filters. " : ""}
          {rows.length > 0 && shownRows.length === 0
            ? "No symbol matches your search. "
            : ""}
          {shownRows.length} of {data.total} symbols · {data.from} to{" "}
          {data.time} · RVOL from {data.rvol_sessions} sessions
          {loading ? " · updating…" : ""}
        </div>
      )}
    </section>
  );
}