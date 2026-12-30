export default function ReplayBar({
  slot,
  maxSlot,
  time,
  onChange,
  onStep,
  onStart,
  onEnd,
  rightAction,
}) {
  return (
    <div className="replay-bar">
      <div className="replay-controls">
        <button type="button" onClick={onStart} title="Start of day">⏮</button>
        <button type="button" onClick={() => onStep(-5)} title="Back 5 min">⏪</button>
        <button type="button" onClick={() => onStep(-1)} title="Back 1 min">◀</button>
        <button type="button" onClick={() => onStep(1)} title="Forward 1 min">▶</button>
        <button type="button" onClick={() => onStep(5)} title="Forward 5 min">⏩</button>
        <button type="button" onClick={onEnd} title="Latest">⏭</button>
      </div>

      <div className="replay-track">
        <span className="replay-edge">09:15</span>
        <input
          type="range"
          min={0}
          max={maxSlot}
          step={1}
          value={slot}
          onChange={(e) => onChange(Number(e.target.value))}
        />
        <span className="replay-edge">15:30</span>
      </div>

      <div className="replay-time">{time}</div>
      {rightAction}
    </div>
  );
}