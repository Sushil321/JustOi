const path = require("node:path");
const { getStockFnoSymbols } = require("./nseContractMaster.service");
const { loadNseInstruments, buildEquityKeyMap } = require("./upstoxInstrument.service");
const { getBanList } = require("../daily/dailyBanList.service");
const MonthlyMaster = require("../../models/MonthlyMaster.model");
const { parseIsoDate, monthKey } = require("../../utils/dateUtils");
const {
  dataPath,
  ensureDir,
  exists,
  readJson,
  writeJson,
  writeText,
  writeStatus,
} = require("../../utils/fileUtils");
const { toCsv } = require("../../utils/csvUtils");
const { currentSymbol } = require("../../utils/symbolAliases");
const httpError = require("../../utils/httpError");

const CSV_COLUMNS = ["symbol", "is_fno", "is_banned_on_reference_date", "equity_key"];

const masterFile = (month) => dataPath("monthly_master", month, "fno_master.json");

async function assertMonthlyMasterExists(month) {
  if (!(await exists(masterFile(month)))) {
    throw httpError(404, `Monthly data not there for ${month}. Generate the monthly master first.`);
  }
}

async function loadMonthlyMaster(month) {
  await assertMonthlyMasterExists(month);
  return readJson(masterFile(month));
}

// Prints how long a step took, even if the step fails.
async function timed(label, task) {
  const start = Date.now();
  try {
    return await task();
  } finally {
    console.log(`[timer] ${label}: ${((Date.now() - start) / 1000).toFixed(1)}s`);
  }
}

// month is the expiry cycle, which can be the month after referenceDate.
async function generateMonthlyMaster(referenceDate, month = monthKey(referenceDate)) {
  parseIsoDate(referenceDate);
  const dir = await ensureDir(dataPath("monthly_master", month));

  try {
    await writeStatus(dir, "running", "Downloading NSE contract master");
    const symbols = await timed("contract", () => getStockFnoSymbols(referenceDate));

    await writeStatus(dir, "running", "Downloading ban list");
    const ban = await timed("ban list", () => getBanList(referenceDate));
    if (!ban.available) {
      throw httpError(422, `NSE ban list not published for ${referenceDate}. Use a trading day.`);
    }
    const banned = new Set(ban.symbols);

    await writeStatus(dir, "running", "Matching Upstox equity keys");
    const equityKeys = buildEquityKeyMap(
      await timed("instruments", () => loadNseInstruments(month))
    );

    // Banned stocks stay in the master and are flagged, never removed.
    const stocks = symbols.map((symbol) => ({
      symbol,
      is_fno: true,
      is_banned_on_reference_date: banned.has(symbol),
      // Fall back to the new symbol if the stock has been renamed.
      equity_key: equityKeys.get(symbol) || equityKeys.get(currentSymbol(symbol)) || null,
    }));

    const unmatched = stocks.filter((s) => !s.equity_key).map((s) => s.symbol);

    const master = {
      month,
      reference_date: referenceDate,
      generated_at: new Date().toISOString(),
      stock_count: stocks.length,
      banned_count: stocks.filter((s) => s.is_banned_on_reference_date).length,
      unmatched_symbols: unmatched,
      stocks,
    };

    await writeJson(masterFile(month), master);
    await writeText(path.join(dir, "fno_master.csv"), toCsv(stocks, CSV_COLUMNS));
    await writeText(path.join(dir, "original_ban_list.csv"), ban.rawText);

    await timed("mongo", () => MonthlyMaster.findOneAndUpdate(
      { month },
      {
        month,
        referenceDate,
        status: "completed",
        stockCount: master.stock_count,
        bannedCount: master.banned_count,
        unmatchedSymbols: unmatched,
        filePath: masterFile(month),
        generatedAt: master.generated_at,
        error: null,
      },
      { upsert: true, returnDocument: "after" }
    ));

    await writeStatus(dir, "completed", `${stocks.length} stocks, ${unmatched.length} unmatched`);
    return master;
  } catch (error) {
    await writeStatus(dir, "failed", error.message);
    await MonthlyMaster.findOneAndUpdate(
      { month },
      { month, referenceDate, status: "failed", error: error.message },
      { upsert: true, returnDocument: "after" }
    );
    throw error;
  }
}

module.exports = {
  generateMonthlyMaster,
  loadMonthlyMaster,
  assertMonthlyMasterExists,
};