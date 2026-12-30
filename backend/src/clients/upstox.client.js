const axios = require("axios");
const env = require("../config/env");
const httpError = require("../utils/httpError");

const API = "https://api.upstox.com";
const ASSETS = "https://assets.upstox.com";

// Upstox allows 50/sec, 500/min and 2000 per 30 min. These stay below that.
const WINDOWS = [
  { ms: 1000, max: 10 },
  { ms: 60 * 1000, max: 450 },
  { ms: 30 * 60 * 1000, max: 1900 },
];
const MAX_ATTEMPTS = 5;
const RATE_LIMIT_WAIT_MS = 60000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const api = axios.create({ baseURL: API, timeout: 30000 });

const sent = []; // timestamps of past requests
let queue = Promise.resolve();

async function waitForSlot() {
  for (;;) {
    const now = Date.now();
    while (sent.length && now - sent[0] >= 30 * 60 * 1000) sent.shift();

    let wait = 0;
    for (const { ms, max } of WINDOWS) {
      if (sent.length >= max) wait = Math.max(wait, sent[sent.length - max] + ms - now);
    }

    if (wait <= 0) {
      sent.push(now);
      return;
    }

    if (wait > 5000) console.log(`[upstox] limit reached, waiting ${Math.ceil(wait / 1000)}s`);
    await sleep(wait);
  }
}

// Callers running in parallel take slots one after another.
function waitTurn() {
  queue = queue.then(waitForSlot);
  return queue;
}

// Authenticated JSON GET. Retries on network errors, 429 and 5xx.
async function get(path, params) {
  if (!env.upstoxAccessToken) {
    throw httpError(500, "UPSTOX_ACCESS_TOKEN is not set in backend/.env");
  }

  let lastError;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await waitTurn();

    try {
      const res = await api.get(path, {
        params,
        headers: {
          Authorization: `Bearer ${env.upstoxAccessToken}`,
          Accept: "application/json",
        },
      });
      return res.data;
    } catch (error) {
      lastError = error;
      const status = error.response?.status;
      const retryable = !status || status === 429 || status >= 500;
      if (!retryable || attempt === MAX_ATTEMPTS) break;

      if (status === 429) console.warn(`[upstox] rate limited, waiting 60s: ${path}`);
      await sleep(status === 429 ? RATE_LIMIT_WAIT_MS : 1000 * attempt);
    }
  }

  const status = lastError.response?.status;
  const detail =
    lastError.response?.data?.errors?.[0]?.message || lastError.message;

  throw httpError(
    status === 429 ? 429 : 502,
    `Upstox ${path} failed (${status || "network"}): ${detail}`
  );
}

// Public file, no token required. Returns gzip bytes.
async function downloadNseInstrumentMaster() {
  const res = await axios.get(
    `${ASSETS}/market-quote/instruments/exchange/NSE.json.gz`,
    { responseType: "arraybuffer", timeout: 120000 }
  );
  return Buffer.from(res.data);
}

module.exports = { get, downloadNseInstrumentMaster };
