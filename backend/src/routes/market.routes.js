const express = require("express");
const controller = require("../controllers/market.controller");
const { listFrameDates } = require("../services/market/marketDates.service");

const router = express.Router();

router.post("/build-frames", controller.buildFrames);
router.get("/timeline/:date", controller.getTimeline);
router.get("/snapshot/:date", controller.getSnapshot);

router.get("/dates", async (req, res, next) => {
  try {
    res.json({ dates: await listFrameDates() });
  } catch (err) {
    next(err);
  }
});

module.exports = router;