const httpError = require("./httpError");

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH = /^\d{4}-\d{2}$/;

function parseIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) {
    throw httpError(400, "Date must be in YYYY-MM-DD format");
  }
  const [y, m, d] = value.split("-").map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    throw httpError(400, `Invalid calendar date: ${value}`);
  }
  return value;
}

function parseMonth(value) {
  if (typeof value !== "string" || !ISO_MONTH.test(value)) {
    throw httpError(400, "Month must be in YYYY-MM format");
  }
  return value;
}

// Weekends never have NSE data. Holidays are detected by NSE returning 404 for the ban list.
function assertTradingDay(isoDate) {
  const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay();
  if (day === 0 || day === 6) {
    throw httpError(422, `${isoDate} is a weekend. NSE has no F&O data.`);
  }
  return isoDate;
}

const monthKey = (isoDate) => isoDate.slice(0, 7);

// "2026-11-02" -> "02112026" (NSE archive file format)
function toNseDate(isoDate) {
  const [y, m, d] = isoDate.split("-");
  return `${d}${m}${y}`;
}

module.exports = { parseIsoDate, parseMonth, assertTradingDay, monthKey, toNseDate };