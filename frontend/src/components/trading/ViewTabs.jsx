const VIEWS = [
  { value: "movers", label: "Market Movers" },
  { value: "momentum", label: "Momentum Gainers" },
];

export default function ViewTabs({ view, onChange }) {
  return (
    <div
      className="mode-toggle"
      role="tablist"
      style={{ alignSelf: "flex-start" }}
    >
      {VIEWS.map((v) => (
        <button
          key={v.value}
          type="button"
          role="tab"
          aria-selected={view === v.value}
          className={view === v.value ? "active" : ""}
          onClick={() => onChange(v.value)}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}
