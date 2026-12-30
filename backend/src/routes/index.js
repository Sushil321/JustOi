const express = require("express");
const healthRoutes = require("./health.routes");
const monthlyMasterRoutes = require("./monthlyMaster.routes");
const historicalRoutes = require("./historical.routes");

const router = express.Router();

router.use("/health", healthRoutes);
router.use("/monthly-master", monthlyMasterRoutes);
router.use("/historical", historicalRoutes);
router.use("/market", require("./market.routes"));
router.use("/momentum", require("./momentum.routes"));
router.use("/peer-strength", require("./peerStrength.routes"))
router.use("/live", require("./live.routes"));

module.exports = router;