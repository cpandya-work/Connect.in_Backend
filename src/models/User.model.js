const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  phoneNumber: { type: String, required: true, unique: true },
  userDetailId: { type: mongoose.Schema.Types.ObjectId, ref: 'UserDetail', default: null },
  role: { 
    type: String, 
    enum: ['user', 'admin'], 
    default: 'user' 
  },
  trafficSource: { type: String, default: 'direct' },
  assignedTrafficSource: { type: String, default: null, trim: true },
  isActive: { type: Boolean, default: true },
  currentLocation: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point'
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      default: [0, 0]
    }
  },
  lastLocationUpdate: { type: Date, default: Date.now },
  lastActiveAt: { type: Date, default: Date.now },
  lastEmailOpenedAt: { type: Date, default: null },
}, { timestamps: true });

// Create geospatial index for location queries
userSchema.index({ currentLocation: '2dsphere' });
userSchema.index({ lastActiveAt: -1 });

module.exports = mongoose.model('User', userSchema);