import { useEffect, useState } from "react";
import { getPeers } from "../../api/peerApi";
import StatusMessage from "../common/StatusMessage";
import "./peer.css";

const tone = (direction) =>
  direction === "bullish" ? "bull" : direction === "bearish" ? "bear" : "flat";

function ScoreCard({ label, agree, total }) {
  const known = agree != null && total > 0;
  const pct = known ? Math.round((agree / total) * 100) : 0;
  return (
    <div className="peer-score">
      <span className="peer-score-label">{label}</span>
      <span className="peer-score-value">
        {known ? `${agree}/${total}` : "—"}
      </span>
      <div className="peer-bar">
        <div style={{ width: `${pct}%` }} />
      </div>
      <span className="peer-score-label">
        {known ? `${pct}% agree` : "no score"}
      </span>
    </div>
  );
}

function Row({ row, score, selected }) {
  return (
    <tr className={selected ? "peer-selected" : ""}>
      <td>
        <b>{row.symbol}</b>
        {selected && <span className="peer-tag">selected</span>}
      </td>
      <td>
        <span className={`peer-pill ${tone(row.trend)}`}>
          {row.trend ?? "—"}
        </span>
      </td>
      <td>
        <span className={`peer-pill ${tone(row.direction)}`}>
          {row.direction ?? "no data"}
        </span>
      </td>
      <td>{row.setup}</td>
      <td>{row.tag || "—"}</td>
      <td>
        <span
          className={`peer-dot ${score === 1 ? tone(row.direction) : "flat"}`}
        >
          {score ?? "—"}
        </span>
      </td>
    </tr>
  );
}

function Group({ group, own }) {
  const { close, related } = group;
  const hasScore = close.agree != null;
  const both = hasScore ? close.agree + related.agree : null;
  const ownScore =
    own.direction === "bullish" || own.direction === "bearish" ? 1 : 0;
  const sections = [
    ["Close peers", close.rows],
    ["Related stocks", related.rows],
  ];

  return (
    <div className="peer-group">
      <div className="peer-group-title">
        <b>{group.name}</b>
        {group.badge && <span className="peer-tag">{group.badge}</span>}
      </div>

      <div className="peer-scores">
        <ScoreCard label="Close" agree={close.agree} total={close.total} />
        <ScoreCard
          label="Related"
          agree={related.agree}
          total={related.total}
        />
        <ScoreCard
          label="Combined"
          agree={both}
          total={close.total + related.total}
        />
      </div>

      <div className="peer-table-wrap">
        <table className="peer-table">
          <colgroup>
            <col style={{ width: "22%" }} />
            <col style={{ width: "14%" }} />
            <col style={{ width: "14%" }} />
            <col style={{ width: "26%" }} />
            <col style={{ width: "15%" }} />
            <col style={{ width: "9%" }} />
          </colgroup>
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Trend</th>
              <th>Signal</th>
              <th>Setup</th>
              <th>Today</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            <Row row={own} score={ownScore} selected />
          </tbody>
          {sections.map(
            ([title, rows]) =>
              rows.length > 0 && (
                <tbody key={title}>
                  <tr className="peer-section">
                    <td colSpan={6}>{title}</td>
                  </tr>
                  {rows.map((r) => (
                    <Row key={r.symbol} row={r} score={r.score} />
                  ))}
                </tbody>
              ),
          )}
        </table>
      </div>
    </div>
  );
}

export default function PeerPanel({ symbol, date, time, onClose }) {
  // One state object holds the result and the keys it belongs to.
  // Old results are ignored by comparing keys, so no setState is needed in the effect body.
  const [state, setState] = useState({
    dayKey: null,
    reqKey: null,
    data: null,
    error: null,
  });

  const dayKey = `${symbol}|${date}`;
  const reqKey = `${dayKey}|${time}`;

  // Refresh every minute so a level crossing shows early.
  useEffect(() => {
    const controller = new AbortController();
    getPeers(symbol, date, time, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        setState({ dayKey, reqKey, data, error: null });
      })
      .catch((error) => {
        if (error.name === "AbortError") return;
        setState((prev) => ({
          dayKey,
          reqKey,
          data: prev.dayKey === dayKey ? prev.data : null,
          error,
        }));
      });
    return () => controller.abort();
  }, [symbol, date, time, dayKey, reqKey]);

  // Data resets when the symbol or date changes (same as before).
  // Errors clear when the request changes (same as before).
  const data = state.dayKey === dayKey ? state.data : null;
  const error = state.reqKey === reqKey ? state.error : null;

  return (
    <div className="peer-panel">
      <div className="peer-head">
        <div>
          <b className="peer-symbol">{symbol}</b>{" "}
          <span className="muted">peers at {time}</span>
        </div>
        <button type="button" className="link-btn" onClick={onClose}>
          Close ×
        </button>
      </div>
      {error && <StatusMessage type="error" message={error.message} />}
      {!data && !error && (
        <StatusMessage type="loading" message="Loading peers…" />
      )}
      {data && data.direction !== "bullish" && data.direction !== "bearish" && (
        <p className="muted">
          {symbol} has no active signal, so peers are not scored.
        </p>
      )}
      {data?.groups.map((g) => (
        <Group key={g.name} group={g} own={data} />
      ))}
    </div>
  );
}