const mongoose = require("mongoose");

const monthlyMasterSchema = new mongoose.Schema(
  {
    month: { type: String, required: true, unique: true }, // "2026-11"
    referenceDate: { type: String, required: true },       // "2026-11-30"
    status: {
      type: String,
      enum: ["running", "completed", "failed"],
      default: "running",
    },
    stockCount: Number,
    bannedCount: Number,
    unmatchedSymbols: [String],
    filePath: String,
    generatedAt: Date,
    error: String,
  },
  { timestamps: true }
);

module.exports = mongoose.model("MonthlyMaster", monthlyMasterSchema);