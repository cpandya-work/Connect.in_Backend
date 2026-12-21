const mongoose = require('mongoose');

const askAiRequestSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    query: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
    },
    peopleCount: {
      type: Number,
      default: 0,
    },
    businessesCount: {
      type: Number,
      default: 0,
    },
    autoConnect: {
      type: Boolean,
      default: false,
    },
    autoConnectedCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

askAiRequestSchema.index({ userId: 1, updatedAt: -1 });
askAiRequestSchema.index({ autoConnect: 1, updatedAt: -1 });

module.exports = mongoose.model('AskAiRequest', askAiRequestSchema);
