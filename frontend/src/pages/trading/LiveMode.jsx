import { useEffect, useState } from "react";
import MoversPanel from "../../components/movers/MoversPanel";
import MomentumPanel from "../../components/momentum/MomentumPanel";
import ViewTabs from "../../components/trading/ViewTabs";
import ReplayBar from "../../components/replay/ReplayBar";
import { useReplay } from "../../hooks/useReplay";
import { getIstNow, getLiveMaxSlot } from "../../utils/marketTime";

export default function LiveMode() {
  const [view, setView] = useState("movers");
  const [clock, setClock] = useState(() => ({
    date: getIstNow().date,
    maxSlot: getLiveMaxSlot(),
  }));

  // Refresh the "current minute" every 5 seconds.
  useEffect(() => {
    const id = setInterval(() => {
      setClock({ date: getIstNow().date, maxSlot: getLiveMaxSlot() });
    }, 5000);
    return () => clearInterval(id);
  }, []);

  const replay = useReplay({
    maxSlot: clock.maxSlot,
    initialSlot: clock.maxSlot,
    followEnd: true,
  });

  const replayBar = (
    <ReplayBar
      slot={replay.slot}
      maxSlot={replay.maxSlot}
      time={replay.time}
      onChange={replay.setSlot}
      onStep={replay.step}
      onStart={replay.start}
      onEnd={replay.end}
      rightAction={
        <button
          type="button"
          className={`live-btn ${replay.atEnd ? "on" : ""}`}
          onClick={replay.end}
        >
          ● Live
        </button>
      }
    />
  );

  return (
    <>
      <div className="mode-toolbar">
        <span className="live-date">Today: {clock.date}</span>
        <span className="hint">
          Bar follows the current minute. You can scrub backward; use ● Live to return.
        </span>
      </div>

      <ViewTabs view={view} onChange={setView} />

      <div hidden={view !== "movers"}>
        <MoversPanel date={clock.date} time={replay.time} />
      </div>
      <div hidden={view !== "momentum"}>
        <MomentumPanel
          date={clock.date}
          time={replay.time}
          replayBar={view === "momentum" ? replayBar : null}
        />
      </div>

      {view === "movers" && replayBar}
    </>
  );
}
