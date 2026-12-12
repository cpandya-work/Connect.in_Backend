const mongoose = require('mongoose');

const emailClickSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    default: null,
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
  targetUrl: {
    type: String,
    required: true,
    trim: true,
  },
  clickedAt: {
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

emailClickSchema.index({ type: 1, clickedAt: -1 });
emailClickSchema.index({ mailQueueId: 1 });
emailClickSchema.index({ userId: 1, type: 1 });

module.exports = mongoose.model('EmailClick', emailClickSchema);
