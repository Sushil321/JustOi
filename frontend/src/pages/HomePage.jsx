import { Link } from "react-router-dom";
import PageHeader from "../components/layout/PageHeader";

const OPTIONS = [
  {
    to: "/trading",
    title: "Trading",
    desc: "NSE futures movers with historical replay and live view",
  },
  {
    to: "/investing",
    title: "Investing",
    desc: "Coming soon",
  },
];

export default function HomePage() {
  return (
    <div className="page">
      <PageHeader title="Market Dashboard" />

      <div className="home-grid">
        {OPTIONS.map((o) => (
          <Link key={o.to} to={o.to} className="home-card">
            <h2>{o.title}</h2>
            <p>{o.desc}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}