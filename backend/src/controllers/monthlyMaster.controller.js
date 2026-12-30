const { parseIsoDate, parseMonth, assertTradingDay } = require("../utils/dateUtils");
const { startJob } = require("../utils/jobRunner");
const { readStatus, dataPath } = require("../utils/fileUtils");
const {
  generateMonthlyMaster,
  loadMonthlyMaster,
} = require("../services/monthlyMaster/monthlyMaster.service");
const { getCycle } = require("../services/monthlyMaster/cycle.service");

// POST /api/monthly-master/generate  { "referenceDate": "2026-11-02" }
exports.generate = async (req, res) => {
  const referenceDate = assertTradingDay(parseIsoDate(req.body?.referenceDate));
  const { month, expiry } = await getCycle(referenceDate);

  startJob(`monthly:${month}`, () => generateMonthlyMaster(referenceDate, month));

  res.status(202).json({
    month,
    expiry,
    referenceDate,
    status: "running",
    statusUrl: `/api/monthly-master/${month}/status`,
  });
};

// GET /api/monthly-master/:month
exports.getMaster = async (req, res) => {
  const month = parseMonth(req.params.month);
  res.json(await loadMonthlyMaster(month));
};

// GET /api/monthly-master/:month/status
exports.getStatus = async (req, res) => {
  const month = parseMonth(req.params.month);
  res.json(await readStatus(dataPath("monthly_master", month)));
};