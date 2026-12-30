const httpError = require("./httpError");

const running = new Set();

function startJob(key, task) {
  if (running.has(key)) {
    throw httpError(409, `${key} is already running`);
  }

  running.add(key);

  setImmediate(async () => {
    try {
      await task();
    } catch (error) {
      console.error(`[job ${key}] failed: ${error.message}`);
    } finally {
      running.delete(key);
    }
  });

  return key;
}

module.exports = { startJob };