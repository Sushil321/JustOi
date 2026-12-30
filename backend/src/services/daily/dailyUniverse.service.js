const { resolveFuturesForDate, loadLiveFuturesIndex } = require("./contractSelector.service");
const { mapWithConcurrency } = require("../../utils/concurrencyUtils");


const CONTRACT_CONCURRENCY = 5;


/**
 * Builds a temporary daily copy of the monthly universe.
 * Never modifies the monthly master; it only returns new arrays.
 */
function buildDailyUniverse(monthlyStocks, bannedSymbols) {
  const excluded = [];
  const candidates = [];


  for (const stock of monthlyStocks) {
    if (bannedSymbols.has(stock.symbol)) {
      excluded.push({ symbol: stock.symbol, reason: "banned_on_date" });
    } else if (!stock.equity_key) {
      excluded.push({ symbol: stock.symbol, reason: "no_equity_key" });
    } else {
      candidates.push(stock);
    }
  }


  return { candidates, excluded };
}


/**
 * Adds the futures contract active on tradeDate.
 * Stocks without one, or whose lookup fails, go to the excluded list with a reason.
 */
async function resolveDailyContracts(candidates, tradeDate) {
  const liveIndex = await loadLiveFuturesIndex();


  const results = await mapWithConcurrency(candidates, CONTRACT_CONCURRENCY, async (stock) => {
    try {
      const { futures, reason } = await resolveFuturesForDate(
        stock.symbol,
        stock.equity_key,
        tradeDate,
        liveIndex
      );


      if (!futures) {
        return {
          excluded: { symbol: stock.symbol, reason: `no_active_futures: ${reason}` },
        };
      }


      return {
        eligible: {
          symbol: stock.symbol,
          equity_key: stock.equity_key,
          expiry_date: futures.expiry_date,
          expiry_source: futures.expiry_source,
          futures_key: futures.futures_key,
        },
      };
    } catch (error) {
      return {
        excluded: {
          symbol: stock.symbol,
          reason: `futures_lookup_failed: ${error.message}`,
        },
      };
    }
  });


  return {
    eligible: results.filter((r) => r.eligible).map((r) => r.eligible),
    excluded: results.filter((r) => r.excluded).map((r) => r.excluded),
  };
}


module.exports = { buildDailyUniverse, resolveDailyContracts };