const router = require("express").Router();
router.get("/:symbol", require("../controllers/peerStrength.controller").getPeers);
module.exports = router;
