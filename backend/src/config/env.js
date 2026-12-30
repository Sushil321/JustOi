const path = require("node:path");
const dotenv = require("dotenv");

const backendRoot = path.resolve(__dirname, "../..");

dotenv.config({
  path: path.join(backendRoot, ".env"),
});

const port = Number(process.env.PORT || 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid port number");
}

if (!process.env.MONGO_URI) {
  throw new Error("MONGO_URI is required in backend/.env");
}

module.exports = {
  port,
  mongoUri: process.env.MONGO_URI,
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",

  // DATA_DIR is relative to the backend folder, not src/.
  dataDir: path.resolve(backendRoot, process.env.DATA_DIR || "../data"),

  upstoxAccessToken: (process.env.UPSTOX_ACCESS_TOKEN || "").trim(),
  nseCookie: (process.env.NSE_COOKIE || "").trim(),
};