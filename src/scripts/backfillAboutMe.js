require('dotenv').config();
const mongoose = require('mongoose');
const { autoGenerateMissingAboutMe } = require('../services/ai.service');

async function run() {
  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('MONGODB_URI / MONGO_URI is not set in .env');
    process.exit(1);
  }

  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB. Starting About Me backfill for completed profiles...');

  const result = await autoGenerateMissingAboutMe({ batchSize: 50, onlyToday: false });
  console.log('Backfill complete:', result);

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
