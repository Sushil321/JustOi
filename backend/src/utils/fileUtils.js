const fs = require("node:fs/promises");
const path = require("node:path");
const env = require("../config/env");

const dataPath = (...parts) => path.join(env.dataDir, ...parts);

async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function writeText(file, text) {
  await ensureDir(path.dirname(file));
  await fs.writeFile(file, text, "utf8");
}

async function writeJson(file, data) {
  await writeText(file, JSON.stringify(data, null, 2));
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

async function writeStatus(dir, status, message = "") {
  await writeJson(path.join(dir, "status.json"), {
    status,
    message,
    updatedAt: new Date().toISOString(),
  });
}

async function readStatus(dir) {
  const file = path.join(dir, "status.json");
  return (await exists(file)) ? readJson(file) : { status: "not_started", message: "" };
}

module.exports = {
  dataPath,
  ensureDir,
  exists,
  writeText,
  writeJson,
  readJson,
  writeStatus,
  readStatus,
};