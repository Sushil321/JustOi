const MODES = [
  { value: "historical", label: "Historical" },
  { value: "live", label: "Live" },
];

export default function ModeToggle({ mode, onChange }) {
  return (
    <div className="mode-toggle" role="tablist">
      {MODES.map((m) => (
        <button
          key={m.value}
          type="button"
          role="tab"
          aria-selected={mode === m.value}
          className={mode === m.value ? "active" : ""}
          onClick={() => onChange(m.value)}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}