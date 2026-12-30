const express = require("express");
const controller = require("../controllers/historical.controller");

const router = express.Router();

router.post("/download-day", controller.downloadDay);
router.get("/status/:date", controller.getStatus);
router.get("/data/:date/:symbol", controller.getStock);

module.exports = router;