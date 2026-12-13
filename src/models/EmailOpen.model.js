const mongoose = require('mongoose');

const emailOpenSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    required: true,
  },
  type: {
    type: String,
    enum: ['INCOMPLETE_PROFILE', 'CITY_INDUSTRY_SNAPSHOT', 'OFFER_OF_THE_DAY', 'ASK_SHARE'],
    required: true,
  },
  mailQueueId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'MailQueue',
    default: null,
  },
  openedAt: {
    type: Date,
    default: Date.now,
  },
  userAgent: {
    type: String,
    default: '',
  },
  ip: {
    type: String,
    default: '',
  },
}, { timestamps: true });

// Ensure each userId is counted at most once per scheduled mailer type
emailOpenSchema.index({ userId: 1, type: 1 }, { unique: true });
emailOpenSchema.index({ type: 1 });
emailOpenSchema.index({ openedAt: -1 });

module.exports = mongoose.model('EmailOpen', emailOpenSchema);
