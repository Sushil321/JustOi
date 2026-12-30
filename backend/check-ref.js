const date = process.argv[2];
const meta = require(`../data/derived/frames/${date}.meta.json`);
const counts = {};
for (const s of Object.values(meta.symbols)) {
  counts[s.oi_reference_status] = (counts[s.oi_reference_status] || 0) + 1;
}
console.log(meta.previous_session, counts);