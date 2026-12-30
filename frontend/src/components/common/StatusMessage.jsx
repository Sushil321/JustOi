const DEFAULT_TEXT = {
  loading: "Loading…",
  error: "Something went wrong",
  empty: "No data",
};

export default function StatusMessage({ type = "loading", message }) {
  return (
    <div className={`status-message status-${type}`}>
      {message || DEFAULT_TEXT[type]}
    </div>
  );
}