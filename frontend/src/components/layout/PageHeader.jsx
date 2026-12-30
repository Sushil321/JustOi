export default function PageHeader({ title, children }) {
  return (
    <header className="page-header">
      <div className="page-title">
        <TrendDownIcon />
        <h1>{title}</h1>
      </div>
      {children && <div className="page-header-actions">{children}</div>}
    </header>
  );
}

function TrendDownIcon() {
  return (
    <svg
      width="26"
      height="20"
      viewBox="0 0 26 20"
      fill="none"
      stroke="#e11d74"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="2,2 10,10 14,6 24,18" />
      <polyline points="18,18 24,18 24,12" />
    </svg>
  );
}