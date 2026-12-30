const express = require("express");
const controller = require("../controllers/momentum.controller");

const router = express.Router();

router.get("/:date", controller.getMomentum);

module.exports = router;