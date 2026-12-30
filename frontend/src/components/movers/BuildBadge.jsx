import { BUILD_MAP } from "../../config/buildTypes";

export default function BuildBadge({ build }) {
  const info = BUILD_MAP[build];
  if (!info) return <span className="muted">—</span>;

  return (
    <span
      className="build-badge"
      style={{ color: info.color, background: info.bg }}
      title={info.label}
    >
      {info.arrow} {info.short}
    </span>
  );
}