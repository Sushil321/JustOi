const fs = require("node:fs");
const path = require("node:path");
const env = require("../src/config/env");
const { membersOn } = require("../src/services/universe/nifty50.service");

const root = path.join(env.dataDir, "historical");
const months = process.argv.slice(2);
if (!months.length) {
  console.error("Usage: node scripts/auditNifty50Equity.js 2026-11 2026-12");
  process.exit(1);
}

// Minutes the strategy needs: 09:15 to 15:10
const needed = [];
for (let m = 555; m <= 910; m++) {
  needed.push(
    `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`
  );
}

const validCandle = (c) =>
  [c.open, c.high, c.low, c.close].every((v) => Number.isFinite(v) && v > 0) &&
  c.high >= Math.max(c.open, c.close) &&
  c.low <= Math.min(c.open, c.close);

function check(dir, date, symbol) {
  const file = path.join(dir, `${symbol}.json`);
  if (!fs.existsSync(file)) return { problem: "file missing" };
  try {
    const candles = JSON.parse(fs.readFileSync(file, "utf8")).equity?.candles ?? [];
    if (!candles.length) return { problem: "no equity candles" };

    const byTime = new Map(
      candles
        .filter((c) => c.time.startsWith(date))
        .map((c) => [c.time.slice(11, 16), c])
    );
    const missing = needed.filter((t) => !byTime.has(t)).length;
    const bad = needed.filter((t) => byTime.has(t) && !validCandle(byTime.get(t))).length;
    const lastTraded = [...byTime].filter(([, c]) => c.volume > 0).map(([t]) => t).sort().pop();

    return {
      lastTraded,
      problem: missing || bad ? `${missing} missing, ${bad} invalid` : null,
    };
  } catch (error) {
    return { problem: `unreadable: ${error.message}` };
  }
}

const days = [];
const problems = [];
for (const month of months) {
  const monthDir = path.join(root, month);
  if (!fs.existsSync(monthDir)) {
    console.log(`No folder for ${month}`);
    continue;
  }
  const dates = fs.readdirSync(monthDir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const date of dates) {
    const members = [...membersOn(date)];
    const results = members.map((symbol) => ({
      date,
      symbol,
      ...check(path.join(monthDir, date), date, symbol),
    }));
    const failed = results.filter((r) => r.problem);
    problems.push(...failed);
    days.push({
      date,
      ok: members.length - failed.length,
      problems: failed.length,
      lastTraded: results.map((r) => r.lastTraded).filter(Boolean).sort().pop(),
    });
  }
}

console.table(days);
if (problems.length) {
  console.table(problems.map(({ date, symbol, problem }) => ({ date, symbol, problem })));
}