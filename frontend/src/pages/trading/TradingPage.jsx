import { useState } from "react";
import { Link } from "react-router-dom";
import PageHeader from "../../components/layout/PageHeader";
import ModeToggle from "../../components/trading/ModeToggle";
import HistoricalMode from "./HistoricalMode";
import LiveMode from "./LiveMode";

export default function TradingPage() {
  const [mode, setMode] = useState("historical");

  return (
    <div className="page trading-page">
      <Link to="/" className="back-link">← Home</Link>

      <PageHeader title="Live Future Market Movers – NSE Futures Top Gainers & Losers">
        <ModeToggle mode={mode} onChange={setMode} />
      </PageHeader>

      {mode === "historical" ? <HistoricalMode /> : <LiveMode />}
    </div>
  );
}