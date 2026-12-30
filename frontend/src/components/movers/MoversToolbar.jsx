import { BUILD_TYPES } from "../../config/buildTypes";
import { FIELD_LABEL_MAP, FILTER_OPS } from "../../config/filterFields";

const opLabel = (op) => FILTER_OPS.find((o) => o.value === op)?.label ?? op;
const formatValue = (v) => (Array.isArray(v) ? v.join(" – ") : v);

export default function MoversToolbar({
  search,
  onSearchChange,
  build,
  onBuildChange,
  filters,
  onRemoveFilter,
  onClearFilters,
}) {
  const selectableBuilds = BUILD_TYPES.filter((b) => b.key !== "NEUTRAL");

  return (
    <div className="movers-toolbar">
      <label className="toolbar-field">
        Search:
        <input
          type="text"
          placeholder="Search symbol"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </label>

      <label className="toolbar-field">
        Filter:
        <select value={build ?? ""} onChange={(e) => onBuildChange(e.target.value || null)}>
          <option value="">All</option>
          {selectableBuilds.map((b) => (
            <option key={b.key} value={b.key}>
              {b.label}
            </option>
          ))}
        </select>
      </label>

      <div className="filter-chips">
        {filters.map((f, i) => (
          <span key={`${f.field}-${i}`} className="chip">
            {FIELD_LABEL_MAP[f.field] ?? f.field} {opLabel(f.op)} {formatValue(f.value)}
            <button type="button" onClick={() => onRemoveFilter(i)} aria-label="Remove filter">
              ×
            </button>
          </span>
        ))}
        {filters.length > 0 && (
          <button type="button" className="link-btn" onClick={onClearFilters}>
            Clear filters
          </button>
        )}
      </div>
    </div>
  );
}