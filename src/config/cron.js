const cron = require('node-cron');
const {
  isWithinDaytimeSendWindow,
  processMailQueue,
  runDynamicScheduledMailers,
  syncOpenedEmailActiveUsers,
} = require('../services/scheduler.service');
const { runDailySharePrompts } = require('../services/sharePrompt.service');
const { autoGenerateMissingAboutMe } = require('../services/ai.service');

// Initialize Cron Jobs
const initCronJobs = () => {
  console.log('[Cron] Initializing scheduled mailer & broadcast cron jobs (8:00 AM - 11:00 PM IST)...');

  // 1. Dynamic Scheduler Checker, Share Prompts & Per-Minute Queue Processor (runs every minute: * * * * *)
  // Share Prompts run at their configured schedule; scheduled mailers & mail queue only run between 8 AM and 11 PM IST.
  cron.schedule('* * * * *', async () => {
    const inDaytimeWindow = isWithinDaytimeSendWindow();

    if (inDaytimeWindow) {
      try {
        await runDynamicScheduledMailers();
      } catch (err) {
        console.error('[Cron] Error running dynamic scheduled mailers:', err);
      }
    }

    try {
      await runDailySharePrompts();
    } catch (err) {
      console.error('[Cron] Error running daily share prompts:', err);
    }

    if (inDaytimeWindow) {
      try {
        await processMailQueue();
      } catch (err) {
        console.error('[Cron] Error running mail queue processor:', err);
      }
    }
  }, { timezone: 'Asia/Kolkata' });

  // 2. Hourly Broadcast Notification active-user sync cron (8:00 AM - 10:00 PM IST only)
  // Updates User.lastActiveAt / User.lastEmailOpenedAt via $max so Broadcast active-user filters include them.
  cron.schedule('0 8-22 * * *', async () => {
    if (!isWithinDaytimeSendWindow()) return;
    try {
      await syncOpenedEmailActiveUsers();
    } catch (err) {
      console.error('[Cron] Error syncing opened email active users:', err);
    }
  }, { timezone: 'Asia/Kolkata' });

  // 3. Daily About Me auto-generation for newly completed profiles (runs daily at 11:00 PM IST)
  cron.schedule('0 23 * * *', async () => {
    try {
      await autoGenerateMissingAboutMe({ onlyToday: true });
    } catch (err) {
      console.error('[Cron] Error auto-generating About Me for newly completed profiles:', err);
    }
  }, { timezone: 'Asia/Kolkata' });

  console.log('[Cron] Scheduled mailer & broadcast cron jobs initialized successfully.');
};

module.exports = {
  initCronJobs,
};
