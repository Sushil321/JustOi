const path = require("node:path");
const env = require("../../config/env");

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SESSION_START_MIN = 9 * 60 + 15; // 09:15
const SESSION_END_MIN = 15 * 60 + 30;  // 15:30
const SESSION_SLOTS = SESSION_END_MIN - SESSION_START_MIN + 1;
const RVOL_LOOKBACK = 20;

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function round(value, digits = 2) {
  if (value == null || !Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function assertIsoDate(value) {
  if (!isIsoDate(value)) throw httpError(400, "date must be YYYY-MM-DD");
  return value;
}

// Minute of day in IST for any ISO timestamp (e.g. 2026-11-02T09:15:00+05:30 -> 555)
function istMinuteOfDay(value) {
  const ms = new Date(value).getTime();
  if (Number.isNaN(ms)) return null;
  const ist = new Date(ms + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function toHHmm(minuteOfDay) {
  const hh = String(Math.floor(minuteOfDay / 60)).padStart(2, "0");
  const mm = String(minuteOfDay % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function parseHHmm(text) {
  const match = /^(\d{2}):(\d{2})(:\d{2})?$/.exec(String(text ?? ""));
  if (!match) throw httpError(400, "time must be HH:mm");
  return Number(match[1]) * 60 + Number(match[2]);
}

function framePaths(date) {
  assertIsoDate(date);
  const root = path.resolve(env.dataDir);
  const framesDir = path.join(root, "derived", "frames");
  return {
    historicalDir: path.join(root, "historical", date.slice(0, 7), date),
    framesDir,
    ndjson: path.join(framesDir, `${date}.ndjson`),
    meta: path.join(framesDir, `${date}.meta.json`),
  };
}

module.exports = {
  SESSION_START_MIN,
  SESSION_END_MIN,
  SESSION_SLOTS,
  RVOL_LOOKBACK,
  httpError,
  round,
  isIsoDate,
  assertIsoDate,
  istMinuteOfDay,
  toHHmm,
  parseHHmm,
  framePaths,
};