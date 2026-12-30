import { useState } from "react";
import { useSnapshot } from "../../hooks/useSnapshot";
import { useDebouncedValue } from "../../hooks/useDebouncedValue";
import StatusMessage from "../common/StatusMessage";
import MoversToolbar from "./MoversToolbar";
import BuildLegend from "./BuildLegend";
import MoversTable from "./MoversTable";

export default function MoversPanel({ date, time }) {
  const [search, setSearch] = useState("");
  const [builds, setBuilds] = useState([]);
  const [filters, setFilters] = useState([]);
  const [sort, setSort] = useState("price_change_pct");
  const [order, setOrder] = useState("desc");
  const [selected, setSelected] = useState(null);
  const [universe, setUniverse] = useState("fno");

  const debouncedSearch = useDebouncedValue(search, 300);
  const debouncedTime = useDebouncedValue(time, 150);

  const { data, error, loading } = useSnapshot({
    date,
    universe,
    time: debouncedTime,
    search: debouncedSearch,
    build: builds,
    filters,
    sort,
    order,
  });

  const rows = data?.rows ?? [];

  const toggleBuild = (key) =>
    setBuilds((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );

  const handleSort = (key) => {
    if (sort === key) {
      setOrder((o) => (o === "asc" ? "desc" : "asc"));
    } else {
      setSort(key);
      setOrder(key === "symbol" || key === "build" ? "asc" : "desc");
    }
  };

  const setFilter = (f) =>
    setFilters((prev) => [...prev.filter((x) => x.field !== f.field), f]);

  const clearFilter = (field) =>
    setFilters((prev) => prev.filter((x) => x.field !== field));

  return (
    <section className="movers-panel">
      <div className="mode-toggle" style={{ alignSelf: "flex-start" }}>
        {[
          ["fno", "F&O"],
          ["nifty50", "Nifty 50"],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={universe === key ? "active" : ""}
            onClick={() => setUniverse(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <MoversToolbar
        search={search}
        onSearchChange={setSearch}
        build={builds[0] ?? null}
        onBuildChange={(v) => setBuilds(v ? [v] : [])}
        filters={filters}
        onRemoveFilter={(i) =>
          setFilters((prev) => prev.filter((_, idx) => idx !== i))
        }
        onClearFilters={() => setFilters([])}
      />

      <BuildLegend
        counts={data?.counts}
        activeBuilds={builds}
        onToggle={toggleBuild}
      />

      {error && <StatusMessage type="error" message={error.message} />}

      {!data && loading && (
        <StatusMessage type="loading" message="Loading snapshot…" />
      )}

      {data && !data.previous_session && (
        <StatusMessage
          type="empty"
          message="No previous session for this date. Price %, OI % and Vol % are unavailable."
        />
      )}

      {data && rows.length > 0 && (
        <MoversTable
          rows={rows}
          sort={sort}
          order={order}
          onSort={handleSort}
          filters={filters}
          onSetFilter={setFilter}
          onClearFilter={clearFilter}
          selected={selected}
          onSelect={setSelected}
          date={date}
          time={debouncedTime}
        />
      )}

      {data && rows.length === 0 && (
        <StatusMessage type="empty" message="No symbols match these filters." />
      )}

      {data && (
        <div className="movers-footer">
          {rows.length} of {data.total} symbols at {data.time}
          {loading ? " · updating…" : ""}
        </div>
      )}
    </section>
  );
}
