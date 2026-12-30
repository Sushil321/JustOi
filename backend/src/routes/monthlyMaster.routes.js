const express = require("express");
const controller = require("../controllers/monthlyMaster.controller");

const router = express.Router();

router.post("/generate", controller.generate);
router.get("/:month/status", controller.getStatus);
router.get("/:month", controller.getMaster);

module.exports = router;