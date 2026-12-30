const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const run = promisify(execFile);
const CURL = process.platform === "win32" ? "curl.exe" : "curl";
const NSE_WEB = "https://www.nseindia.com";
const NSE_ARCHIVES = "https://nsearchives.nseindia.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(url, { retries = 3 } = {}) {
  let status;
  let detail = "";

  for (let attempt = 1; attempt <= retries; attempt++) {
    const tmp = path.join(os.tmpdir(), `nse-${randomUUID()}`);
    try {
      const { stdout } = await run(CURL, [
        "--silent", "--show-error", "--location",
        "--max-time", "30",
        "--user-agent", "Mozilla/5.0",
        "--referer", `${NSE_WEB}/`,
        "--output", tmp,
        "--write-out", "%{http_code}",
        url,
      ]);
      status = Number(stdout);
      if (status === 200) return await fs.readFile(tmp);
      detail = `HTTP ${status}`;
      if (status === 404) break;
    } catch (error) {
      status = undefined;
      detail = error.stderr || error.message;
    } finally {
      await fs.rm(tmp, { force: true });
    }
    if (attempt < retries) await sleep(1000 * attempt);
  }

  const error = new Error(`NSE request failed (${detail}): ${url}`);
  error.status = status === 404 ? 404 : 502;
  throw error;
}

const getBuffer = (url, opts) => request(url, opts);
const getText = async (url, opts) => (await request(url, opts)).toString("utf8");

module.exports = { getText, getBuffer, NSE_WEB, NSE_ARCHIVES };