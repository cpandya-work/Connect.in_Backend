const mongoose = require('mongoose');

const mailQueueSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'UserDetail',
    default: null,
  },
  recipient: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
  },
  recipientName: {
    type: String,
    trim: true,
  },
  subject: {
    type: String,
    required: true,
  },
  html: {
    type: String,
    required: true,
  },
  type: {
    type: String,
    enum: ['INCOMPLETE_PROFILE', 'CITY_INDUSTRY_SNAPSHOT', 'OFFER_OF_THE_DAY', 'ASK_SHARE'],
    required: true,
  },
  scheduledFor: {
    type: Date,
    required: true,
  },
  status: {
    type: String,
    enum: ['pending', 'sent', 'failed'],
    default: 'pending',
  },
  attempts: {
    type: Number,
    default: 0,
  },
  errorMessage: {
    type: String,
    default: null,
  },
  sentAt: {
    type: Date,
    default: null,
  },
  openedAt: {
    type: Date,
    default: null,
  },
  clickCount: {
    type: Number,
    default: 0,
  },
  lastClickedAt: {
    type: Date,
    default: null,
  },
}, { timestamps: true });

// Create indexes for fast querying of scheduled sends and analytics
mailQueueSchema.index({ status: 1, scheduledFor: 1 });
mailQueueSchema.index({ type: 1, status: 1, sentAt: -1 });
mailQueueSchema.index({ openedAt: -1 });

module.exports = mongoose.model('MailQueue', mailQueueSchema);
