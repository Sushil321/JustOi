const live = require("../services/live/liveSession.service");

exports.start = (req, res) => {
  live.start();
  res.status(202).json(live.getStatus());
};

exports.status = (req, res) => res.json(live.getStatus());
