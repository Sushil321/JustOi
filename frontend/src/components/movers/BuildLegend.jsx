import { BUILD_TYPES } from "../../config/buildTypes";

export default function BuildLegend({ counts = {}, activeBuilds = [], onToggle }) {
  return (
    <div className="build-legend">
      {BUILD_TYPES.map((b) => {
        const count = counts[b.key] ?? 0;
        const active = activeBuilds.includes(b.key);

        return (
          <button
            key={b.key}
            type="button"
            className={`legend-item ${active ? "active" : ""}`}
            onClick={() => onToggle(b.key)}
          >
            <span className="legend-dot" style={{ background: b.color }} />
            {b.label} {count > 0 ? count : "-"}
          </button>
        );
      })}
    </div>
  );
}