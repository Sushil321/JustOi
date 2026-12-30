// Downloads and builds recent past days that are missing (or were only recorded live).
const fs = require("node:fs/promises");
const { downloadHistoricalDay } = require("../historical/historicalDownloader.service");
const { buildFrames } = require("../market/marketFrames.service");
const { framePaths } = require("../market/marketUtils");

const DAYS_BACK = 5;

function weekdaysBefore(date, count) {
  const days = [];
  for (let t = Date.parse(date) - 86400000; days.length < count; t -= 86400000) {
    const d = new Date(t);
    if (![0, 6].includes(d.getUTCDay())) days.push(d.toISOString().slice(0, 10));
  }
  return days.reverse(); // oldest first
}

async function isBuilt(date) {
  try {
    return !JSON.parse(await fs.readFile(framePaths(date).meta, "utf8")).live;
  } catch {
    return false;
  }
}

async function catchUp(today, shouldStop) {
  for (const date of weekdaysBefore(today, DAYS_BACK)) {
    if (shouldStop()) return;
    if (await isBuilt(date)) continue;
    try {
      console.log(`[catchup] ${date}`);
      await downloadHistoricalDay(date);
      await buildFrames(date);
    } catch (error) {
      console.warn(`[catchup] ${date} skipped: ${error.message}`); // e.g. holiday
    }
  }
}

module.exports = { catchUp };
