const { getPeerStrength } = require("../services/peerStrength/peerStrength.service");

exports.getPeers = async (req, res, next) => {
  try {
    res.json(await getPeerStrength(req.params.symbol.toUpperCase(), req.query.date, req.query.time));
  } catch (error) {
    next(error);
  }
};
