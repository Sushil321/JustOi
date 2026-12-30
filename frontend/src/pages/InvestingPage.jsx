import { Link } from "react-router-dom";
import PageHeader from "../components/layout/PageHeader";

export default function InvestingPage() {
  return (
    <div className="page">
      <Link to="/" className="back-link">← Home</Link>
      <PageHeader title="Investing" />
      <div className="card placeholder">Investing tools will be added here later.</div>
    </div>
  );
}