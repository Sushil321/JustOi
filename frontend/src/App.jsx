import { Navigate, Route, Routes } from "react-router-dom";
import HomePage from "./pages/HomePage";
import InvestingPage from "./pages/InvestingPage";
import TradingPage from "./pages/trading/TradingPage";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/investing" element={<InvestingPage />} />
      <Route path="/trading" element={<TradingPage />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}