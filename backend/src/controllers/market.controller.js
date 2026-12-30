const marketFrames = require("../services/market/marketFrames.service");
const marketSnapshot = require("../services/market/marketSnapshot.service");

exports.buildFrames = async (req, res, next) => {
  try {
    res.json(await marketFrames.buildFrames(req.body?.date));
  } catch (error) {
    next(error);
  }
};

exports.getTimeline = async (req, res, next) => {
  try {
    res.json(await marketSnapshot.getTimeline(req.params.date));
  } catch (error) {
    next(error);
  }
};

exports.getSnapshot = async (req, res, next) => {
  try {
    res.json(await marketSnapshot.getSnapshot(req.params.date, req.query));
  } catch (error) {
    next(error);
  }
};