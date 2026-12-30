const reference = require("./liveReference.service");
const feed = require("./liveFeed.service");
const { createStore, writeFrames } = require("./liveStore.service");
const { catchUp } = require("./liveCatchup.service");
const { todayIst } = require("../historical/contractSelector.service");
const { SESSION_START_MIN, SESSION_END_MIN } = require("../market/marketUtils");

const PREPARE_FROM = 8 * 60 + 30;
const STOP_CATCHUP = 8 * 60 + 55;
const AFTER_CLOSE = SESSION_END_MIN + 15;

let session = null;
let catching = false;
let caughtUpOn = null;
let lastTry = 0;

const isWeekend = () => [0, 6].includes(new Date(Date.now() + 19800000).getUTCDay());
const report = (error) => console.error(`[live] ${error.message}`);

async function runCatchUp(shouldStop = () => false) {
  if (catching) return;
  catching = true;
  try {
    await catchUp(todayIst(), shouldStop);
  } finally {
    catching = false;
  }
}

function stop() {
  clearInterval(session?.timer);
  session?.streamer?.disconnect();
}

function start() {
  const date = todayIst();
  if (session?.date === date && session.status !== "failed") return;
  if (isWeekend() || feed.istNow() < PREPARE_FROM) return;

  stop();
  const s = (session = {
    date, status: "preparing", error: null, stocks: [], excluded: [], progress: {},
    data: new Map(), ref: {}, rvol: { dates: [], baseline: {} },
    lastMessage: 0, lastConnect: 0, lastMinute: feed.istNow(),
    gap: false, busy: false, filled: false,
  });
  run(s).catch((error) => {
    report(error);
    s.status = "failed";
    s.error = error.message;
    clearInterval(s.timer);
    s.streamer?.disconnect();
  });
}

function openSocket(s) {
  s.streamer?.disconnect();
  s.lastConnect = Date.now();
  s.streamer = feed.connect(s.stocks, s.data, () => (s.lastMessage = Date.now()));
}

async function run(s) {
  if (feed.istNow() < STOP_CATCHUP) {
    s.status = "catching up past days";
    await runCatchUp(() => feed.istNow() >= STOP_CATCHUP);
  }
  s.status = "preparing";
  Object.assign(s, await reference.loadUniverse(s.date));
  s.data = createStore(s.stocks);

  // Connect first so nothing is missed while the rest loads.
  if (feed.istNow() <= SESSION_END_MIN) openSocket(s);

  s.ref = await reference.loadReference(s.date, s.stocks);
  s.rvol = await reference.loadRvol(s.date, s.stocks);
  await fill(s);
  s.lastMinute = feed.istNow();
  s.timer = setInterval(() => tick(s).catch(report), 1000);
}

async function fill(s) {
  if (s.busy) return;
  s.busy = true;
  s.status = "filling from 09:15";
  try {
    await feed.backfill(s.stocks, s.data, s.progress);
    s.filled = true;
    await writeFrames(s);
    s.status = feed.istNow() > SESSION_END_MIN ? "closed" : "live";
  } finally {
    s.busy = false;
  }
}

async function tick(s) {
  const now = feed.istNow();
  const inSession = now >= SESSION_START_MIN && now < SESSION_END_MIN;
  const connected = Date.now() - s.lastMessage < 30000;

  if (inSession && !connected) {
    if (now > SESSION_START_MIN) s.gap = true;
    if (Date.now() - s.lastConnect > 60000) openSocket(s);
  }
  // Fill missing minutes once data is flowing again.
  if (s.gap && connected && !s.busy) {
    s.gap = false;
    fill(s).catch(report);
  }

  if (now === s.lastMinute) return;
  const minute = s.lastMinute;
  s.lastMinute = now;

  if (connected && minute >= SESSION_START_MIN && minute < SESSION_END_MIN) {
    for (const d of s.data.values()) {
      const { p, v, f, oi } = d.quote;
      if (p != null && v != null) d.eq.set(minute, { p, v });
      if (f != null) d.fut.set(minute, oi != null ? { f, oi } : { f });
    }
    if (s.filled && !s.busy) await writeFrames(s);
  }

  // Replace live values with final candles after the close.
  if (now >= SESSION_END_MIN + 2 && s.status === "live" && !s.busy) {
    s.streamer?.disconnect();
    await fill(s);
    clearInterval(s.timer);
  }
}

function getStatus() {
  if (!session) return { status: catching ? "catching up past days" : "idle" };
  return {
    date: session.date,
    status: session.status,
    error: session.error,
    stocks: session.stocks.length,
    progress: session.progress,
    rvolSessions: session.rvol.dates.length,
    excluded: session.excluded,
    lastMessageAt: session.lastMessage ? new Date(session.lastMessage).toISOString() : null,
  };
}

function check() {
  const now = feed.istNow();
  if (now >= PREPARE_FROM && now <= SESSION_END_MIN) {
    if (session?.status === "failed" && Date.now() - lastTry < 5 * 60000) return;
    lastTry = Date.now();
    start();
  } else if (now >= AFTER_CLOSE && caughtUpOn !== todayIst()) {
    caughtUpOn = todayIst();
    runCatchUp().catch(report);
  }
}

function startScheduler() {
  // Started early in the morning: fetch missing days right away.
  if (feed.istNow() < PREPARE_FROM) runCatchUp(() => feed.istNow() >= PREPARE_FROM).catch(report);
  check();
  setInterval(check, 30000);
}

module.exports = { start, getStatus, startScheduler };
