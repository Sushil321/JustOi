// old NSE symbol -> new NSE symbol
const RENAMES = {
  ICICIPRULI: "ICICILIFE", // effective 2026-10-23
};

const currentSymbol = (symbol) => RENAMES[symbol] || symbol;

module.exports = { currentSymbol };