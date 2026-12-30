import { useEffect, useState } from "react";
import DatePickerField from "../../components/common/DatePickerField";
import StatusMessage from "../../components/common/StatusMessage";
import MoversPanel from "../../components/movers/MoversPanel";
import MomentumPanel from "../../components/momentum/MomentumPanel";
import ViewTabs from "../../components/trading/ViewTabs";
import ReplayBar from "../../components/replay/ReplayBar";
import { useReplay } from "../../hooks/useReplay";
import { getDates } from "../../api/marketApi";
import { TOTAL_SLOTS } from "../../utils/marketTime";

export default function HistoricalMode() {
  const [dates, setDates] = useState(null); // null = still loading
  const [date, setDate] = useState("");
  const [datesError, setDatesError] = useState(null);
  const [view, setView] = useState("movers");

  const replay = useReplay({ maxSlot: TOTAL_SLOTS - 1, initialSlot: 0 });

  useEffect(() => {
    const controller = new AbortController();
    getDates({ signal: controller.signal })
      .then((res) => {
        const list = res.dates ?? [];
        setDates(list);
        // Default to the most recent built day
        setDate((prev) => prev || list[list.length - 1] || "");
      })
      .catch((err) => {
        if (err.name !== "AbortError") setDatesError(err);
      });
    return () => controller.abort();
  }, []);

  if (datesError) {
    return <StatusMessage type="error" message={datesError.message} />;
  }
  if (dates === null) {
    return <StatusMessage type="loading" message="Loading available dates…" />;
  }
  if (dates.length === 0) {
    return (
      <StatusMessage
        type="empty"
        message="No built days found. Run POST /api/market/build-frames for a date first."
      />
    );
  }

  const replayBar = (
    <ReplayBar
      slot={replay.slot}
      maxSlot={replay.maxSlot}
      time={replay.time}
      onChange={replay.setSlot}
      onStep={replay.step}
      onStart={replay.start}
      onEnd={replay.end}
    />
  );

  return (
    <>
      <div className="mode-toolbar">
        <DatePickerField
          value={date}
          onChange={setDate}
          availableDates={dates}
        />
        <span className="hint">
          Only days with built frames can be selected. Drag the replay bar to any
          minute from 09:15 to 15:30.
        </span>
      </div>

      <ViewTabs view={view} onChange={setView} />

      {/* Both stay mounted so each tab keeps its own filters. */}
      <div hidden={view !== "movers"}>
        <MoversPanel date={date} time={replay.time} />
      </div>
      <div hidden={view !== "momentum"}>
        <MomentumPanel
          date={date}
          time={replay.time}
          replayBar={view === "momentum" ? replayBar : null}
        />
      </div>

      {/* Market Movers keeps the bar where it was. */}
      {view === "movers" && replayBar}
    </>
  );
}