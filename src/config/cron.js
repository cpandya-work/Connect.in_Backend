const cron = require('node-cron');
const {
  processMailQueue,
  runDynamicScheduledMailers,
} = require('../services/scheduler.service');
const { runDailySharePrompts } = require('../services/sharePrompt.service');

// Initialize Cron Jobs
const initCronJobs = () => {
  console.log('[Cron] Initializing scheduled mailer cron jobs...');

  // 1. Dynamic Scheduler Checker & Per-Minute Queue Processor (runs every minute: * * * * *)
  // Checks configured mailer schedules, Share Prompts, and sends up to `emailsPerMinute` queued emails.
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
