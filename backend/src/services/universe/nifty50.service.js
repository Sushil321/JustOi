const data = require("../../config/nifty50.json");
const { parseIsoDate } = require("../../utils/dateUtils");
const httpError = require("../../utils/httpError");

// Convert membership changes and symbol renames
// into a single chronological event list.
const events = [
  ...data.changes,
  ...data.renames.map((r) => ({
    date: r.date,
    remove: [r.from],
    add: [r.to],
  })),
].sort((a, b) => a.date.localeCompare(b.date));

// Build a snapshot only when membership changes.
function buildSnapshots() {
  const stocks = new Set(data.baseline.symbols);
  const snapshots = [];

  function saveSnapshot(date) {
    parseIsoDate(date);

    if (stocks.size !== 50) {
      throw new Error(
        `Invalid Nifty 50 membership on ${date}: ` +
        `expected 50 stocks, found ${stocks.size}`
      );
    }

    snapshots.push({
      date,
      symbols: [...stocks].sort(),
    });
  }

  // Original January 2023 membership
  saveSnapshot(data.baseline.date);

  for (const event of events) {
    // Remove outgoing stocks
    for (const symbol of event.remove) {
      if (!stocks.has(symbol)) {
        throw new Error(
          `Cannot remove ${symbol} on ${event.date}: not a member`
        );
      }

      stocks.delete(symbol);
    }

    // Add incoming stocks
    for (const symbol of event.add) {
      if (stocks.has(symbol)) {
        throw new Error(
          `Cannot add ${symbol} on ${event.date}: already a member`
        );
      }

      stocks.add(symbol);
    }

    saveSnapshot(event.date);
  }

  // Latest membership first
  return snapshots.reverse();
}

// Build once and reuse for subsequent requests.
let snapshots;

// Regular 50-stock universe for Market Movers and AlgoTest.
function membersOn(date) {
  parseIsoDate(date);

  if (date < data.baseline.date) {
    throw httpError(
      422,
      `Nifty 50 membership is available from ${data.baseline.date}`
    );
  }

  snapshots ??= buildSnapshots();

  const snapshot = snapshots.find((s) => s.date <= date);

  return new Set(snapshot.symbols);
}

// Temporary corporate-action constituents.
// These are NOT automatically included in the regular 50.
function temporaryOn(date) {
  parseIsoDate(date);

  return data.temporary
    .filter(
      (item) =>
        item.includedOn <= date &&
        date < item.excludedOn
    )
    .map((item) => ({
      ...item,
      listed: date >= item.listedOn,
    }));
}

module.exports = {
  membersOn,
  temporaryOn,
};