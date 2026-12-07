const mongoose = require('mongoose');

const sharePromptRunSchema = new mongoose.Schema({
  promptId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SharePrompt',
    required: true,
  },
  promptCode: {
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
  ageGroups: [{
    type: String,
    trim: true,
  }],
  contentMode: {
    type: String,
    default: 'Latest Updates',
  },
  cityId: {
    type: String,
    default: '',
  },
  cityName: {
    type: String,
    default: '',
  },
  postId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Post',
    default: null,
  },
  status: {
    type: String,
    enum: ['success', 'failed'],
    required: true,
  },
  errorMessage: {
    type: String,
    default: '',
  },
  dateStr: {
    type: String,
    required: true,
  },
}, { timestamps: true });

sharePromptRunSchema.index({ dateStr: 1, status: 1 });
sharePromptRunSchema.index({ targetType: 1, targetValue: 1, dateStr: 1 });

module.exports = mongoose.model('SharePromptRun', sharePromptRunSchema);
