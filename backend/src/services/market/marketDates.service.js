const fs = require("fs/promises");
const path = require("path");
const env = require("../../config/env");

const FRAMES_DIR = path.resolve(env.dataDir, "derived", "frames");

async function listFrameDates() {
  let files;
  try {
    files = await fs.readdir(FRAMES_DIR);
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }

  return files
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.meta\.json$/.test(f))
    .map((f) => f.slice(0, 10))
    .sort();
}

module.exports = { listFrameDates };