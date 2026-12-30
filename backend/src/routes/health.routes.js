const express = require("express");
const mongoose = require("mongoose");

const router = express.Router();

router.get("/", (req, res) => {
  const mongoConnected = mongoose.connection.readyState === 1;

  res.status(mongoConnected ? 200 : 503).json({
    status: mongoConnected ? "ok" : "unavailable",
    services: {
      mongodb: mongoConnected ? "connected" : "disconnected",
    },
  });
});

module.exports = router;