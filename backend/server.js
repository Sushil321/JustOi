const app = require("./src/app");
const env = require("./src/config/env");
const { connectDb } = require("./src/config/db");
const { startScheduler } = require("./src/services/live/liveSession.service");

async function start() {
  await connectDb();
  app.listen(env.port, () => {
    console.log(`Backend running at http://localhost:${env.port}`);
    startScheduler();
  });
}

start().catch((error) => {
  console.error("Failed to start backend:", error);
  process.exit(1);
});
