const mongoose = require('mongoose');

const sharePromptSchema = new mongoose.Schema({
  promptCode: {
    type: String,
    trim: true,
    unique: true,
    sparse: true,
  },
  question: {
    type: String,
    trim: true,
    default: '',
  },
  content: {
    type: String,
    trim: true,
    default: '',
  },
  targetType: {
    type: String,
    enum: ['interest', 'industry'],
    required: true,
  },
  targetValue: {
    type: String,
    required: true,
    trim: true,
  },
  // Empty array or ['All'] means all age groups selected (default)
  ageGroups: [{
    type: String,
    trim: true,
  }],
  contentMode: {
    type: String,
    enum: ['Latest Updates', 'Mixed', 'Evergreen'],
    default: 'Latest Updates',
  },
  scheduleType: {
    type: String,
    enum: ['daily', 'weekly', 'custom_days', 'monthly'],
    default: 'daily',
  },
  // 0 = Sunday ... 6 = Saturday
  scheduleDays: [{
    type: Number,
    min: 0,
    max: 6,
  }],
  // 1 - 31 for monthly schedule
  scheduleDayOfMonth: {
    type: Number,
    min: 1,
    max: 31,
    default: 1,
  },
  // 24h format HH:mm
  scheduleTime: {
    type: String,
    default: '09:00',
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  lastSharedAt: {
    type: Date,
    default: null,
  },
  lastSharedDateStr: {
    type: String,
    default: '',
  },
  // Per-city date tracking so each eligible (Category x City) gets 1 post/day
  citySharedDates: {
    type: Map,
    of: String,
    default: {},
  },
  shareCount: {
    type: Number,
    default: 0,
  },
  lastRunSummary: {
    type: String,
    default: '',
  },
  lastPostId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Post',
    default: null,
  },
}, { timestamps: true });

sharePromptSchema.index({ targetType: 1, targetValue: 1, isActive: 1 });
sharePromptSchema.index({ isActive: 1, scheduleTime: 1 });

module.exports = mongoose.model('SharePrompt', sharePromptSchema);
