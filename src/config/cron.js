const cron = require('node-cron');
const {
  processMailQueue,
  runDynamicScheduledMailers,
} = require('../services/scheduler.service');
const { runDailySharePrompts } = require('../services/sharePrompt.service');

// Initialize Cron Jobs
const initCronJobs = () => {
  console.log('[Cron] Initializing scheduled mailer cron jobs...');

  // 1. Dynamic Scheduler Checker (runs every minute: * * * * *)
  // Checks admin-configured daysOfWeek, sendTime, and specificDate for all mailers and daily share prompts.
  cron.schedule('* * * * *', async () => {
    try {
      await runDynamicScheduledMailers();
    } catch (err) {
      console.error('[Cron] Error running dynamic scheduled mailers:', err);
    }

    try {
      await runDailySharePrompts();
    } catch (err) {
      console.error('[Cron] Error running daily share prompts:', err);
    }
  });

  // 2. Queue Processor (runs every 15 minutes to promptly deliver due queued emails)
  cron.schedule('*/15 * * * *', async () => {
    try {
      await processMailQueue();
    } catch (err) {
      console.error('[Cron] Error running mail queue processor:', err);
    }
  });

  console.log('[Cron] Scheduled mailer cron jobs initialized successfully.');
};

module.exports = {
  initCronJobs,
};
