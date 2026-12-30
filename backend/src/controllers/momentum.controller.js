const momentum = require("../services/momentum/momentum.service");

exports.getMomentum = async (req, res, next) => {
  try {
    res.json(await momentum.getMomentum(req.params.date, req.query));
  } catch (error) {
    next(error);
  }
};