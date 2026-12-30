const fs = require("fs");
const date = process.argv[2];
const dir = `../data/historical/${date.slice(0, 7)}/${date}`;
const summary = {};

for (const name of fs.readdirSync(dir)) {
  if (!name.endsWith(".json")) continue;
  const doc = JSON.parse(fs.readFileSync(`${dir}/${name}`, "utf8"));
  if (!doc.futures) continue;
  const hasOi = doc.futures.candles.some((c) => c.oi > 0);
  const key = `expiry ${doc.expiry_date} | ${doc.expiry_source} | ${hasOi ? "has OI" : "NO OI"}`;
  summary[key] ??= { count: 0, example: doc.symbol, error: doc.errors?.[0] };
  summary[key].count++;
}
console.log(summary);