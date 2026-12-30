const fs = require("node:fs/promises");
const path = require("node:path");

const { ensureMonthlyMaster } = require("../monthlyMaster/cycle.service");
const {
  loadContractMasterCsv,
  extractFrontExpiries,
} = require("../monthlyMaster/nseContractMaster.service");
const { getBanList } = require("../daily/dailyBanList.service");
const { resolveFutureKeys, todayIst } = require("./contractSelector.service");
const { getEquityCandles } = require("./historicalEquity.service");
const { getFuturesCandles } = require("./historicalFutures.service");
const { monthKey } = require("../../utils/dateUtils");
const {
  dataPath,
  ensureDir,
  readJson,
  writeStatus,
} = require("../../utils/fileUtils");
const { mapWithConcurrency } = require("../../utils/concurrencyUtils");
const { currentSymbol } = require("../../utils/symbolAliases");
const httpError = require("../../utils/httpError");

const CANDLE_CONCURRENCY = 4;
const SCHEMA_VERSION = 2;

const hasCandles = (candles) => Array.isArray(candles) && candles.length > 0;

const isOi = (c) => c.oi !== null && c.oi !== undefined && Number.isFinite(Number(c.oi));

const hasOi = (candles) => Array.isArray(candles) && candles.some(isOi);

const countBy = (items, keyFn) =>
  items.reduce((acc, item) => {
    const key = keyFn(item);
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});

async function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tmp, file);
}

async function isComplete(file, stock) {
  try {
    const old = await readJson(file);
    return (
      old.schema_version === SCHEMA_VERSION &&
      old.equity_key === stock.equity_key &&
      old.futures_key === stock.futures_key &&
      old.expiry_date === stock.expiry_date &&
      !old.errors?.length &&
      hasCandles(old.equity?.candles) &&
      hasCandles(old.futures?.candles) &&
      hasOi(old.futures.candles)
    );
  } catch {
    return false;
  }
}

async function settleCandles(stock, date) {
  const [equityResult, futuresResult] = await Promise.allSettled([
    getEquityCandles(stock.equity_key, date),
    getFuturesCandles(stock.futures_key, date, stock.expiry_source),
  ]);

  const equityCandles = equityResult.status === "fulfilled" ? equityResult.value : [];
  const futuresCandles = futuresResult.status === "fulfilled" ? futuresResult.value : [];
  const errors = [];

  if (equityResult.status === "rejected") {
    errors.push(`equity: ${equityResult.reason?.message || "request failed"}`);
  } else if (!hasCandles(equityCandles)) {
    errors.push("equity: no candles returned");
  }

  if (futuresResult.status === "rejected") {
    errors.push(`futures: ${futuresResult.reason?.message || "request failed"}`);
  } else if (!hasCandles(futuresCandles)) {
    errors.push("futures: no candles returned");
  } else if (!hasOi(futuresCandles)) {
    errors.push("futures: response contains no non-null OI values");
  }

  return { equityCandles, futuresCandles, errors };
}

async function downloadStock(dayDir, stock, date) {
  const file = path.join(dayDir, `${stock.symbol}.json`);

  if (await isComplete(file, stock)) return "skipped";

  const { equityCandles, futuresCandles, errors } = await settleCandles(stock, date);

  await writeJsonAtomic(file, {
    schema_version: SCHEMA_VERSION,
    symbol: stock.symbol,
    date,
    equity_key: stock.equity_key,
    futures_key: stock.futures_key,
    expiry_date: stock.expiry_date,
    expiry_source: stock.expiry_source,
    equity: { candles: equityCandles },
    futures: { candles: futuresCandles },
    validation: {
      equity_candle_count: equityCandles.length,
      futures_candle_count: futuresCandles.length,
      futures_oi_candle_count: futuresCandles.filter(isOi).length,
    },
    errors,
    downloaded_at: new Date().toISOString(),
  });

  return errors.length ? "partial" : "ok";
}

async function downloadHistoricalDay(date) {
  const month = monthKey(date);
  const dayDir = await ensureDir(dataPath("historical", month, date));

  try {
    await writeStatus(dayDir, "running", "Loading monthly master for this expiry cycle");
    const { monthly, cycle } = await ensureMonthlyMaster(date);

    await writeStatus(dayDir, "running", "Loading NSE ban list");
    const ban = await getBanList(date);

    if (!ban.available) {
      throw httpError(
        409,
        `No NSE ban-list data for ${date}. It may be a holiday or not yet published.`
      );
    }

    const banned = new Set(ban.symbols);

    await writeStatus(dayDir, "running", "Loading exact-date NSE futures contracts");
    const csv = await loadContractMasterCsv(date);

    // The selected date's contract file decides the front-month expiry.
    const frontExpiryBySymbol = extractFrontExpiries(csv, date);

    const excluded = [];
    const candidates = [];

    for (const stock of monthly.stocks) {
      let reason = null;
      // NSE files use the new symbol from the date of a rename.
      const newSymbol = currentSymbol(stock.symbol);
      const expiryDate =
        frontExpiryBySymbol.get(stock.symbol) || frontExpiryBySymbol.get(newSymbol);

      if (banned.has(stock.symbol) || banned.has(newSymbol)) reason = "banned_on_date";
      else if (!stock.equity_key) reason = "missing_equity_instrument_key";
      else if (!expiryDate) reason = "no_FUTSTK_contract_on_selected_date";

      if (reason) {
        excluded.push({ symbol: stock.symbol, reason });
        continue;
      }

      candidates.push({
        symbol: stock.symbol,
        equity_key: stock.equity_key,
        expiry_date: expiryDate,
      });
    }

    await writeStatus(
      dayDir,
      "running",
      `Resolving exact futures keys for ${candidates.length} symbols`
    );

    const keyMap = await resolveFutureKeys(candidates, todayIst());
    const stocks = [];

    for (const candidate of candidates) {
      const resolved = keyMap.get(`${candidate.symbol}|${candidate.expiry_date}`);

      if (!resolved || resolved.error || !resolved.futures_key) {
        excluded.push({
          symbol: candidate.symbol,
          reason: `futures_key_unresolved: ${resolved?.error || "no key returned"}`,
        });
        continue;
      }

      stocks.push({
        ...candidate,
        futures_key: resolved.futures_key,
        expiry_source: resolved.expiry_source,
      });
    }

    const expirySummary = countBy(stocks, (stock) => stock.expiry_date);

    await writeJsonAtomic(path.join(dayDir, "daily_stock_list.json"), {
      schema_version: SCHEMA_VERSION,
      date,
      month,
      cycle_month: cycle.month,
      cycle_expiry: cycle.expiry,
      monthly_total: monthly.stocks.length,
      eligible_count: stocks.length,
      expiry_summary: expirySummary,
      stocks,
    });

    await writeJsonAtomic(path.join(dayDir, "excluded_stocks.json"), {
      date,
      count: excluded.length,
      excluded,
    });

    if (!stocks.length) {
      throw httpError(422, `No eligible stocks for ${date}. Check excluded_stocks.json.`);
    }

    await writeStatus(
      dayDir,
      "running",
      `Downloading equity + futures candles for ${stocks.length} stocks`
    );

    const results = await mapWithConcurrency(stocks, CANDLE_CONCURRENCY, (stock) =>
      downloadStock(dayDir, stock, date)
    );

    const summary = {
      schema_version: SCHEMA_VERSION,
      date,
      cycle_month: cycle.month,
      monthly_total: monthly.stocks.length,
      eligible: stocks.length,
      excluded: excluded.length,
      expiry_summary: expirySummary,
      results: countBy(results, (result) => result),
    };

    await writeJsonAtomic(path.join(dayDir, "download_summary.json"), summary);

    await writeStatus(
      dayDir,
      "completed",
      `${stocks.length} symbols processed; ${
        results.filter((x) => x === "partial").length
      } partial`
    );

    return summary;
  } catch (error) {
    await writeStatus(dayDir, "failed", error.message);
    throw error;
  }
}

module.exports = { downloadHistoricalDay };