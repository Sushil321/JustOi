const { loadContractMasterCsv, extractFrontExpiries } = require("./nseContractMaster.service");
const {
  generateMonthlyMaster,
  loadMonthlyMaster,
  assertMonthlyMasterExists,
} = require("./monthlyMaster.service");
const { monthKey } = require("../../utils/dateUtils");
const httpError = require("../../utils/httpError");

const pending = new Map();

// The expiry cycle a date belongs to, read from that date's NSE contract file.
// Up to and including expiry day: this month. After it: next month.
async function getCycle(date) {
  let csv;
  try {
    csv = await loadContractMasterCsv(date);
  } catch (error) {
    if (error.status === 404) throw httpError(409, `No NSE contract file for ${date}`);
    throw error;
  }

  const counts = new Map();
  for (const expiry of extractFrontExpiries(csv, date).values()) {
    counts.set(expiry, (counts.get(expiry) || 0) + 1);
  }
  const [expiry] = [...counts].sort((a, b) => b[1] - a[1])[0];

  return { month: monthKey(expiry), expiry };
}

async function readMaster(month) {
  try {
    await assertMonthlyMasterExists(month);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
  return loadMonthlyMaster(month);
}

// Loads the cycle's master. Generates it if missing, or if the stored one
// was built from a date that belongs to a different cycle.
async function ensureMonthlyMaster(date) {
  const cycle = await getCycle(date);
  let monthly = await readMaster(cycle.month);

  const stale =
    monthly && (await getCycle(monthly.reference_date)).month !== cycle.month;

  if (!monthly || stale) {
    if (!pending.has(cycle.month)) {
      pending.set(
        cycle.month,
        generateMonthlyMaster(date, cycle.month).finally(() => pending.delete(cycle.month))
      );
    }
    monthly = await pending.get(cycle.month);
  }

  return { cycle, monthly };
}

module.exports = { getCycle, ensureMonthlyMaster };