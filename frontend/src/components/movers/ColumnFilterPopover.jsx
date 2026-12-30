import { useState } from "react";
import { FILTER_OPS } from "../../config/filterFields";

export default function ColumnFilterPopover({ field, label, current, onApply, onClear, onClose }) {
  const isBetween = current?.op === "between";
  const [op, setOp] = useState(current?.op ?? "gt");
  const [a, setA] = useState(
    current ? String(isBetween ? current.value[0] : current.value) : ""
  );
  const [b, setB] = useState(isBetween ? String(current.value[1]) : "");

  const apply = () => {
    const x = Number(a);
    if (a.trim() === "" || Number.isNaN(x)) return;

    if (op === "between") {
      const y = Number(b);
      if (b.trim() === "" || Number.isNaN(y)) return;
      onApply({ field, op, value: [Math.min(x, y), Math.max(x, y)] });
    } else {
      onApply({ field, op, value: x });
    }
    onClose();
  };

  const clear = () => {
    onClear(field);
    onClose();
  };

  return (
    <div className="filter-popover" onClick={(e) => e.stopPropagation()}>
      <div className="popover-title">
        <span>{label}</span>
        <button type="button" onClick={onClose} aria-label="Close">×</button>
      </div>

      <select value={op} onChange={(e) => setOp(e.target.value)}>
        {FILTER_OPS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>

      <input
        type="number"
        step="any"
        placeholder={op === "between" ? "Min" : "Filter value"}
        value={a}
        onChange={(e) => setA(e.target.value)}
        autoFocus
      />

      {op === "between" && (
        <input
          type="number"
          step="any"
          placeholder="Max"
          value={b}
          onChange={(e) => setB(e.target.value)}
        />
      )}

      <div className="popover-actions">
        <button type="button" onClick={clear}>Clear</button>
        <button type="button" className="primary" onClick={apply}>Apply</button>
      </div>
    </div>
  );
}