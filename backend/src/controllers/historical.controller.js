const path = require("node:path");
const { parseIsoDate, assertTradingDay, monthKey } = require("../utils/dateUtils");
const { startJob } = require("../utils/jobRunner");
const { dataPath, exists, readJson, readStatus } = require("../utils/fileUtils");
const httpError = require("../utils/httpError");
const { downloadHistoricalDay } = require("../services/historical/historicalDownloader.service");

// POST /api/historical/download-day  { "date": "2026-11-02" }
exports.downloadDay = async (req, res) => {
  const date = assertTradingDay(parseIsoDate(req.body?.date));

  startJob(`historical:${date}`, () => downloadHistoricalDay(date));

  res.status(202).json({
    date,
    status: "running",
    statusUrl: `/api/historical/status/${date}`,
  });
};

// GET /api/historical/status/:date
exports.getStatus = async (req, res) => {
  const date = parseIsoDate(req.params.date);
  res.json(await readStatus(dataPath("historical", monthKey(date), date)));
};

// GET /api/historical/data/:date/:symbol
exports.getStock = async (req, res) => {
  const date = parseIsoDate(req.params.date);
  const symbol = String(req.params.symbol).toUpperCase();

  if (!/^[A-Z0-9][A-Z0-9&-]*$/.test(symbol)) {
    throw httpError(400, "Invalid symbol");
  }

  const file = path.join(dataPath("historical", monthKey(date), date), `${symbol}.json`);
  if (!(await exists(file))) {
    throw httpError(404, `No data for ${symbol} on ${date}`);
  }

  res.json(await readJson(file));
};