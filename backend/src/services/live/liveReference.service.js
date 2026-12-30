// Today's stocks (ban list, NSE contract file, Upstox keys) and yesterday's values.
const upstox = require("../../clients/upstox.client");
const { ensureMonthlyMaster } = require("../monthlyMaster/cycle.service");
const {
  loadContractMasterCsv,
  extractFrontExpiries,
} = require("../monthlyMaster/nseContractMaster.service");
const { getBanList } = require("../daily/dailyBanList.service");
const {
  resolveFutureKeys,
  todayIst,
} = require("../historical/contractSelector.service");
const {
  computeRvolBaseline,
  listSessionDates,
} = require("../market/marketFrames.service");
const { framePaths, RVOL_LOOKBACK } = require("../market/marketUtils");
const { toCandleObjects } = require("../common/candle.schema");
const { currentSymbol } = require("../../utils/symbolAliases");
const { mapWithConcurrency } = require("../../utils/concurrencyUtils");

async function loadUniverse(date) {
  const { monthly } = await ensureMonthlyMaster(date);
  const ban = await getBanList(date);
  if (!ban.available)
    throw new Error(`No ban list for ${date} (holiday or not published yet)`);

  const banned = new Set(ban.symbols);
  const expiries = extractFrontExpiries(
    await loadContractMasterCsv(date),
    date,
  );
  const candidates = [];
  const excluded = [];

  for (const stock of monthly.stocks) {
    const newSymbol = currentSymbol(stock.symbol);
    const symbol = expiries.has(stock.symbol) ? stock.symbol : newSymbol;
    let reason = null;
    if (banned.has(stock.symbol) || banned.has(newSymbol))
      reason = "banned_on_date";
    else if (!stock.equity_key) reason = "missing_equity_instrument_key";
    else if (!expiries.has(symbol))
      reason = "no_FUTSTK_contract_on_selected_date";

    if (reason) excluded.push({ symbol: stock.symbol, reason });
    else
      candidates.push({
        symbol,
        equity_key: stock.equity_key,
        expiry_date: expiries.get(symbol),
      });
  }

  const keys = await resolveFutureKeys(candidates, todayIst());
  const stocks = [];
  for (const c of candidates) {
    const found = keys.get(`${c.symbol}|${c.expiry_date}`);
    if (found?.futures_key)
      stocks.push({ ...c, futures_key: found.futures_key });
    else
      excluded.push({
        symbol: c.symbol,
        reason: found?.error || "futures_key_unresolved",
      });
  }
  return { stocks, excluded };
}

// Candles of the last session before `date`, for the same contract.
async function previousSession(key, date, withOi) {
  const day = (back) =>
    new Date(Date.parse(date) - back * 86400000).toISOString().slice(0, 10);
  const body = await upstox.get(
    `/v3/historical-candle/${encodeURIComponent(key)}/minutes/1/${day(1)}/${day(10)}`,
  );
  const candles = toCandleObjects(body.data?.candles || [], { withOi });
  const last = candles[candles.length - 1]?.time.slice(0, 10);
  return candles.filter((c) => c.time.slice(0, 10) === last);
}

// Official end-of-day OI. The last 1-minute OI can be very different.
async function dailyOi(key, date, sessionDate) {
  const day = (back) =>
    new Date(Date.parse(date) - back * 86400000).toISOString().slice(0, 10);
  const body = await upstox.get(
    `/v3/historical-candle/${encodeURIComponent(key)}/days/1/${day(1)}/${day(10)}`,
  );
  const row = (body.data?.candles || []).find((c) =>
    c[0].startsWith(sessionDate),
  );
  return Number(row?.[6]) || null;
}

async function loadReference(date, stocks) {
  const ref = {};
  await mapWithConcurrency(stocks, 8, async (s) => {
    try {
      const equity = await previousSession(s.equity_key, date, false);
      const futures = await previousSession(s.futures_key, date, true);
      if (!equity.length) return;
      const sessionDate = equity[equity.length - 1].time.slice(0, 10);
      ref[s.symbol] = {
        date: sessionDate,
        p: equity[equity.length - 1].close,
        v: equity.reduce((sum, c) => sum + c.volume, 0),
        oi: await dailyOi(s.futures_key, date, sessionDate),
      };
      
    } catch (error) {
      console.warn(`[live] no previous data for ${s.symbol}: ${error.message}`);
    }
  });
  return ref;
}

async function loadRvol(date, stocks) {
  const dates = (
    await listSessionDates(framePaths(date).framesDir, date)
  ).slice(0, RVOL_LOOKBACK);
  const baseline = await computeRvolBaseline(
    dates,
    new Set(stocks.map((s) => s.symbol)),
  );
  return { dates, baseline };
}

module.exports = { loadUniverse, loadReference, loadRvol };
