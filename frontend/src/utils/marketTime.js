export const SESSION_START_MIN = 9 * 60 + 15; // 09:15 -> 555
export const SESSION_END_MIN = 15 * 60 + 30;  // 15:30 -> 930
export const TOTAL_SLOTS = SESSION_END_MIN - SESSION_START_MIN + 1; // 376

export function slotToTime(slot) {
  const clamped = Math.max(0, Math.min(TOTAL_SLOTS - 1, Math.round(slot)));
  const totalMin = SESSION_START_MIN + clamped;
  const hh = String(Math.floor(totalMin / 60)).padStart(2, "0");
  const mm = String(totalMin % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function timeToSlot(hhmm) {
  if (!hhmm || !hhmm.includes(":")) return 0;
  const [h, m] = hhmm.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  const min = h * 60 + m;
  return Math.max(0, Math.min(TOTAL_SLOTS - 1, min - SESSION_START_MIN));
}

export function getIstNow() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const get = (type) => parts.find((p) => p.type === type)?.value;
  const date = `${get("year")}-${get("month")}-${get("day")}`;
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const minuteOfDay = hour * 60 + minute;

  return { date, minuteOfDay };
}

export function getLiveMaxSlot() {
  const { minuteOfDay } = getIstNow();
  if (minuteOfDay <= SESSION_START_MIN) return 0;
  if (minuteOfDay >= SESSION_END_MIN) return TOTAL_SLOTS - 1;
  return minuteOfDay - SESSION_START_MIN;
}

export function toIsoDate(dateObj) {
  if (!dateObj) return "";
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function fromIsoDate(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}