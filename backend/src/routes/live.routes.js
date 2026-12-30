const express = require("express");
const controller = require("../controllers/live.controller");

const router = express.Router();

router.post("/start", controller.start);
router.get("/status", controller.status);

module.exports = router;
