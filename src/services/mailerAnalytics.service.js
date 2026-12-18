const MailQueue = require('../models/MailQueue.model');
const EmailOpen = require('../models/EmailOpen.model');
const EmailClick = require('../models/EmailClick.model');
const Setting = require('../models/Setting.model');
const { getMailerSetting, ALL_MAILER_TYPES, normalizeEmailsPerMinute } = require('./scheduler.service');

const ACTIVE_SCHEDULED_TYPES = ['CITY_INDUSTRY_SNAPSHOT', 'OFFER_OF_THE_DAY', 'ASK_SHARE'];

const MAILER_TYPE_LABELS = {
  ALL: 'All Scheduled Mailers',
  CITY_INDUSTRY_SNAPSHOT: 'Network Snapshot Mailers',
  OFFER_OF_THE_DAY: 'Offer of the Day Mailers',
  ASK_SHARE: 'Ask & Share Mailers',
};

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const IST_WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function getIstParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(date));

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hourNum = parseInt(map.hour === '24' ? '00' : map.hour, 10) || 0;
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    dayOfWeek: IST_WEEKDAYS[map.weekday] ?? 0,
    hour24: hourNum,
    minute: map.minute || '00',
  };
}

function shiftDateStr(dateStr, deltaDays) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatShortMonthDay(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatDateTimeIst(date) {
  if (!date) return '-';
  return new Date(date).toLocaleString('en-US', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatTime12h(time24 = '09:00') {
  const [hStr, mStr] = String(time24 || '09:00').split(':');
  const h = parseInt(hStr, 10) || 0;
  const m = mStr || '00';
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m} ${suffix}`;
}

function resolveRangeDates(range = '7d') {
  const istToday = getIstParts(new Date()).dateStr;
  let daysCount = null;
  if (range === 'today') daysCount = 1;
  else if (range === '7d') daysCount = 7;
  else if (range === '14d') daysCount = 14;
  else if (range === '30d') daysCount = 30;

  if (!daysCount) {
    return { range: 'all', daysCount: null, fromDate: null, fromDateStr: null, toDateStr: istToday };
  }

  const fromDateStr = shiftDateStr(istToday, -(daysCount - 1));
  // Start of fromDateStr in IST (+05:30)
  const fromDate = new Date(`${fromDateStr}T00:00:00.000+05:30`);
  return { range, daysCount, fromDate, fromDateStr, toDateStr: istToday };
}

function buildScheduleAndNextRun(type, settingsMap) {
  const globalPaused = Boolean(settingsMap?.globalPaused);
  const emailsPerMinute = normalizeEmailsPerMinute(settingsMap?.emailsPerMinute);

  if (type === 'ALL') {
    const typeConfigs = ACTIVE_SCHEDULED_TYPES.map((t) => ({
      type: t,
      cfg: settingsMap?.[t] || {},
    }));
    const anyActive = !globalPaused && typeConfigs.some(({ cfg }) => cfg.isEnabled !== false && cfg.isPaused !== true);
    const activeCount = globalPaused
      ? 0
      : typeConfigs.filter(({ cfg }) => cfg.isEnabled !== false && cfg.isPaused !== true).length;
    return {
      mailerTypeLabel: MAILER_TYPE_LABELS.ALL,
      schedule: `${activeCount} of ${ACTIVE_SCHEDULED_TYPES.length} Mailers Configured`,
      nextRun: anyActive ? 'Scheduled per mailer' : 'Paused',
      service: `Queue: ${emailsPerMinute} emails/min`,
      emailsPerMinute,
      sendingSpeed: `${emailsPerMinute} emails/min`,
      status: anyActive ? 'Active' : 'Paused',
      isPaused: !anyActive,
    };
  }

  const cfg = settingsMap?.[type] || {};
  const isPaused = globalPaused || cfg.isPaused === true || cfg.isEnabled === false;
  const defaultTimes = {
    INCOMPLETE_PROFILE: '09:00',
    CITY_INDUSTRY_SNAPSHOT: '10:00',
    OFFER_OF_THE_DAY: '12:00',
    ASK_SHARE: '10:00',
  };
  const defaultDays = {
    INCOMPLETE_PROFILE: [0],
    CITY_INDUSTRY_SNAPSHOT: [0],
    OFFER_OF_THE_DAY: [0, 1, 2, 3, 4, 5, 6],
    ASK_SHARE: [3],
  };

  const sendTime = cfg.sendTime || defaultTimes[type] || '09:00';
  const days = Array.isArray(cfg.daysOfWeek) && cfg.daysOfWeek.length > 0
    ? cfg.daysOfWeek
    : (defaultDays[type] || [0]);
  const specificDate = cfg.specificDate || null;

  let scheduleLabel = '';
  if (specificDate) {
    scheduleLabel = `One-time (${formatShortMonthDay(specificDate)})`;
  } else if (days.length === 7) {
    scheduleLabel = 'Daily (7 days/week)';
  } else {
    const names = days.slice().sort((a, b) => a - b).map(d => WEEKDAY_SHORT[d] || '').filter(Boolean);
    scheduleLabel = `Weekly (${names.join(', ')})`;
  }

  let nextRunLabel = 'Paused';
  if (!isPaused) {
    if (specificDate) {
      nextRunLabel = `${formatShortMonthDay(specificDate)} at ${formatTime12h(sendTime)}`;
    } else {
      const nowIst = getIstParts(new Date());
      const [sh, sm] = sendTime.split(':').map(Number);
      const sendMinutes = (sh || 0) * 60 + (sm || 0);
      const nowMinutes = nowIst.hour24 * 60 + parseInt(nowIst.minute, 10);

      for (let offset = 0; offset <= 7; offset++) {
        const candidateDateStr = shiftDateStr(nowIst.dateStr, offset);
        const dow = (nowIst.dayOfWeek + offset) % 7;
        if (!days.includes(dow)) continue;
        if (offset === 0 && nowMinutes >= sendMinutes) continue;
        const [y, m, d] = candidateDateStr.split('-').map(Number);
        const utcDt = new Date(Date.UTC(y, m - 1, d));
        const dayStr = utcDt.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        });
        nextRunLabel = `${dayStr} at ${formatTime12h(sendTime)}`;
        break;
      }
    }
  }

  return {
    mailerTypeLabel: MAILER_TYPE_LABELS[type] || type,
    schedule: scheduleLabel,
    nextRun: nextRunLabel,
    service: `${days.length === 7 ? 'Daily' : 'Scheduled'} at ${formatTime12h(sendTime)}`,
    emailsPerMinute,
    sendingSpeed: `${emailsPerMinute} emails/min`,
    status: isPaused ? 'Paused' : 'Active',
    isPaused,
  };
}

function normalizeMailerType(type = 'CITY_INDUSTRY_SNAPSHOT') {
  const upper = String(type || 'CITY_INDUSTRY_SNAPSHOT').trim().toUpperCase();
  if (upper === 'ALL' || ACTIVE_SCHEDULED_TYPES.includes(upper)) return upper;
  return 'CITY_INDUSTRY_SNAPSHOT';
}

/**
 * Compute comprehensive Mailer Analytics for Admin Mailer Analytics dashboard.
 */
async function getMailerAnalytics({ type = 'CITY_INDUSTRY_SNAPSHOT', range = '7d' } = {}) {
  const resolvedType = normalizeMailerType(type);
  const dateInfo = resolveRangeDates(range);

  const typeMatch = resolvedType === 'ALL'
    ? { type: { $in: ACTIVE_SCHEDULED_TYPES } }
    : { type: resolvedType };

  const sentRangeMatch = {
    ...typeMatch,
    status: 'sent',
    ...(dateInfo.fromDate ? { sentAt: { $gte: dateInfo.fromDate } } : {}),
  };
  const pendingMatch = { ...typeMatch, status: 'pending' };
  const failedRangeMatch = {
    ...typeMatch,
    status: 'failed',
    ...(dateInfo.fromDate ? { updatedAt: { $gte: dateInfo.fromDate } } : {}),
  };
  const clickRangeMatch = {
    ...typeMatch,
    ...(dateInfo.fromDate ? { clickedAt: { $gte: dateInfo.fromDate } } : {}),
  };

  const [
    settingDoc,
    sentMails,
    pendingMails,
    failedCount,
    allTimeSentCount,
    allTimeEmailOpens,
    emailOpensInRange,
    emailClicksInRange,
  ] = await Promise.all([
    Setting.findOne({ key: 'scheduled_mailers_settings' }).lean(),
    MailQueue.find(sentRangeMatch)
      .select('type userId sentAt scheduledFor openedAt clickCount lastClickedAt')
      .lean(),
    MailQueue.find(pendingMatch)
      .select('type scheduledFor createdAt')
      .lean(),
    MailQueue.countDocuments(failedRangeMatch),
    MailQueue.countDocuments({ ...typeMatch, status: 'sent' }),
    EmailOpen.find(typeMatch).select('userId type mailQueueId openedAt').lean(),
    EmailOpen.find({
      ...typeMatch,
      ...(dateInfo.fromDate ? { openedAt: { $gte: dateInfo.fromDate } } : {}),
    })
      .select('userId type mailQueueId openedAt')
      .lean(),
    EmailClick.find(clickRangeMatch)
      .select('mailQueueId userId type clickedAt')
      .lean(),
  ]);

  // Index opens by mailQueueId and legacy (userId:type)
  const openByMailId = new Map();
  const legacyOpenByUserType = new Map();
  for (const op of allTimeEmailOpens) {
    if (op.mailQueueId) {
      openByMailId.set(String(op.mailQueueId), op);
    } else if (op.userId && op.type) {
      legacyOpenByUserType.set(`${String(op.userId)}:${op.type}`, op);
    }
  }

  // Index clicks by mailQueueId when present
  const clicksCountByMailId = new Map();
  let unlinkedClicksInRange = 0;
  for (const cl of emailClicksInRange) {
    if (cl.mailQueueId) {
      const k = String(cl.mailQueueId);
      clicksCountByMailId.set(k, (clicksCountByMailId.get(k) || 0) + 1);
    } else {
      unlinkedClicksInRange += 1;
    }
  }

  const dayMap = new Map();
  const ensureDay = (dateStr) => {
    if (!dayMap.has(dateStr)) {
      dayMap.set(dateStr, {
        dateStr,
        label: formatShortMonthDay(dateStr),
        sent: 0,
        opens: 0,
        clicks: 0,
        pending: 0,
        latestTimestamp: null,
      });
    }
    return dayMap.get(dateStr);
  };

  if (dateInfo.daysCount) {
    for (let i = 0; i < dateInfo.daysCount; i++) {
      const ds = shiftDateStr(dateInfo.fromDateStr, i);
      ensureDay(ds);
    }
  }

  let totalSent = 0;
  let totalOpenedFromQueue = 0;
  let totalClicksFromQueue = 0;

  for (const m of sentMails) {
    totalSent += 1;
    const refTs = m.sentAt || m.scheduledFor;
    const dateStr = getIstParts(refTs).dateStr;
    const bucket = ensureDay(dateStr);
    bucket.sent += 1;
    if (!bucket.latestTimestamp || new Date(refTs) > new Date(bucket.latestTimestamp)) {
      bucket.latestTimestamp = refTs;
    }

    const matchedOpen = m.openedAt
      || openByMailId.get(String(m._id))?.openedAt
      || (m.userId ? legacyOpenByUserType.get(`${String(m.userId)}:${m.type}`)?.openedAt : null);

    if (matchedOpen) {
      totalOpenedFromQueue += 1;
      bucket.opens += 1;
    }

    const clickForMail = Math.max(m.clickCount || 0, clicksCountByMailId.get(String(m._id)) || 0);
    if (clickForMail > 0) {
      totalClicksFromQueue += clickForMail;
      bucket.clicks += clickForMail;
    }
  }

  for (const p of pendingMails) {
    const refTs = p.scheduledFor || p.createdAt;
    const dateStr = getIstParts(refTs).dateStr;
    if (!dateInfo.fromDateStr || dateStr >= dateInfo.fromDateStr) {
      const bucket = ensureDay(dateStr);
      bucket.pending += 1;
      if (!bucket.latestTimestamp || new Date(refTs) > new Date(bucket.latestTimestamp)) {
        bucket.latestTimestamp = refTs;
      }
    }
  }

  // Fallback for opens/clicks recorded from test mails without MailQueue rows
  const uniqueOpens = totalOpenedFromQueue > 0 ? totalOpenedFromQueue : emailOpensInRange.length;
  const totalClicks = totalClicksFromQueue + unlinkedClicksInRange;

  if (totalOpenedFromQueue === 0 && emailOpensInRange.length > 0) {
    for (const op of emailOpensInRange) {
      const ds = getIstParts(op.openedAt).dateStr;
      if (dayMap.has(ds)) dayMap.get(ds).opens += 1;
    }
  }
  if (unlinkedClicksInRange > 0) {
    for (const cl of emailClicksInRange) {
      if (!cl.mailQueueId) {
        const ds = getIstParts(cl.clickedAt).dateStr;
        if (dayMap.has(ds)) dayMap.get(ds).clicks += 1;
      }
    }
  }

  const openRate = totalSent > 0 ? Number(((uniqueOpens / totalSent) * 100).toFixed(1)) : 0;
  const clickRate = totalSent > 0 ? Number(((totalClicks / totalSent) * 100).toFixed(1)) : 0;

  // All-time overall open rate for donut gauge
  const allTimeMailOpenedCount = await MailQueue.countDocuments({
    ...typeMatch,
    status: 'sent',
    openedAt: { $ne: null },
  });
  const allTimeUniqueOpens = Math.max(allTimeMailOpenedCount, allTimeEmailOpens.length);
  const overallOpenRate = allTimeSentCount > 0
    ? Number(Math.min(100, (allTimeUniqueOpens / allTimeSentCount) * 100).toFixed(2))
    : 0;

  const settingsMap = settingDoc?.value || {};
  const details = buildScheduleAndNextRun(resolvedType, settingsMap);

  const chartSeries = Array.from(dayMap.values())
    .sort((a, b) => a.dateStr.localeCompare(b.dateStr))
    .map((d) => ({
      ...d,
      openRate: d.sent > 0 ? Number(((d.opens / d.sent) * 100).toFixed(1)) : 0,
      clickRate: d.sent > 0 ? Number(((d.clicks / d.sent) * 100).toFixed(1)) : 0,
    }));

  const recentActivity = Array.from(dayMap.values())
    .filter((d) => d.sent > 0 || d.pending > 0 || d.opens > 0 || d.clicks > 0)
    .sort((a, b) => b.dateStr.localeCompare(a.dateStr))
    .slice(0, 15)
    .map((d) => {
      const rowStatus = d.pending > 0
        ? (details.isPaused ? 'Paused' : 'In Queue')
        : 'Completed';
      return {
        dateStr: d.dateStr,
        runDateTime: d.latestTimestamp
          ? formatDateTimeIst(d.latestTimestamp)
          : formatShortMonthDay(d.dateStr),
        sent: d.sent,
        opens: d.opens,
        openRate: d.sent > 0 ? Number(((d.opens / d.sent) * 100).toFixed(1)) : 0,
        clicks: d.clicks,
        clickRate: d.sent > 0 ? Number(((d.clicks / d.sent) * 100).toFixed(1)) : 0,
        pending: d.pending,
        status: rowStatus,
      };
    });

  // Also ensure full mailer setting object is read safely when single type
  if (resolvedType !== 'ALL') {
    await getMailerSetting(resolvedType);
  }

  return {
    filters: { type: resolvedType, range: dateInfo.range },
    summary: {
      totalSent,
      uniqueOpens,
      openRate,
      clicks: totalClicks,
      clickRate,
      overallOpenRate,
      pendingCount: pendingMails.length,
      failedCount,
    },
    chartSeries,
    recentActivity,
    details,
  };
}

/**
 * Pause or resume mailers (either a specific mailer type or ALL mailers).
 */
async function setMailersPauseState({ type = 'ALL', paused = true } = {}) {
  const resolvedType = normalizeMailerType(type);
  const settingDoc = await Setting.findOne({ key: 'scheduled_mailers_settings' }).lean();
  const current = settingDoc?.value && typeof settingDoc.value === 'object' ? { ...settingDoc.value } : {};

  if (resolvedType === 'ALL') {
    current.globalPaused = paused;
    for (const t of ALL_MAILER_TYPES) {
      current[t] = {
        ...(current[t] || {}),
        isPaused: paused,
        isEnabled: !paused,
      };
    }
  } else {
    if (!paused && current.globalPaused) {
      current.globalPaused = false;
    }
    current[resolvedType] = {
      ...(current[resolvedType] || {}),
      isPaused: paused,
      isEnabled: !paused,
    };
  }

  await Setting.findOneAndUpdate(
    { key: 'scheduled_mailers_settings' },
    { value: current },
    { upsert: true, new: true }
  );

  return {
    type: resolvedType,
    paused,
    message: `${MAILER_TYPE_LABELS[resolvedType] || resolvedType} ${paused ? 'paused' : 'resumed'} successfully.`,
  };
}

/**
 * Truncate all pending emails from MailQueue (optionally scoped to a specific mailer type).
 */
async function clearPendingMailQueue({ type = 'ALL' } = {}) {
  const resolvedType = normalizeMailerType(type);
  const query = { status: 'pending' };
  if (resolvedType !== 'ALL') {
    query.type = resolvedType;
  }

  const result = await MailQueue.deleteMany(query);
  return {
    type: resolvedType,
    deletedCount: result.deletedCount || 0,
    message: `Cleared ${result.deletedCount || 0} pending email(s) from ${MAILER_TYPE_LABELS[resolvedType] || resolvedType} queue.`,
  };
}

function escapeCsvCell(val) {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  if (str.includes('"') || str.includes(',') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generate CSV log of emails sent, explicitly reporting Email Opened and Click metrics.
 */
async function exportSentMailerLogsCsv({ type = 'ALL', range = '7d' } = {}) {
  const resolvedType = normalizeMailerType(type);
  const dateInfo = resolveRangeDates(range);

  const query = {
    status: 'sent',
    ...(resolvedType !== 'ALL' ? { type: resolvedType } : {}),
    ...(dateInfo.fromDate ? { sentAt: { $gte: dateInfo.fromDate } } : {}),
  };

  const sentMails = await MailQueue.find(query)
    .sort({ sentAt: -1, createdAt: -1 })
    .limit(50000)
    .lean();

  const mailIds = sentMails.map(m => m._id);
  const typeMatch = resolvedType === 'ALL' ? {} : { type: resolvedType };

  const [emailOpens, emailClicks] = await Promise.all([
    EmailOpen.find(typeMatch).select('userId type mailQueueId openedAt').lean(),
    mailIds.length > 0
      ? EmailClick.find({ mailQueueId: { $in: mailIds } }).select('mailQueueId clickedAt').lean()
      : Promise.resolve([]),
  ]);

  const openByMailId = new Map();
  const legacyOpenByUserType = new Map();
  for (const op of emailOpens) {
    if (op.mailQueueId) {
      openByMailId.set(String(op.mailQueueId), op.openedAt);
    } else if (op.userId && op.type) {
      legacyOpenByUserType.set(`${String(op.userId)}:${op.type}`, op.openedAt);
    }
  }

  const clicksByMailId = new Map();
  for (const cl of emailClicks) {
    const k = String(cl.mailQueueId);
    const entry = clicksByMailId.get(k) || { count: 0, lastAt: null };
    entry.count += 1;
    if (!entry.lastAt || new Date(cl.clickedAt) > new Date(entry.lastAt)) {
      entry.lastAt = cl.clickedAt;
    }
    clicksByMailId.set(k, entry);
  }

  const headers = [
    'Mailer Type',
    'Recipient Email',
    'Recipient Name',
    'Subject',
    'Status',
    'Scheduled For (IST)',
    'Sent At (IST)',
    'Email Opened',
    'Opened At (IST)',
    'Clicked',
    'Click Count',
    'Last Clicked At (IST)',
    'Notes',
  ];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const mail of sentMails) {
    const openedAt = mail.openedAt
      || openByMailId.get(String(mail._id))
      || (mail.userId ? legacyOpenByUserType.get(`${String(mail.userId)}:${mail.type}`) : null);

    const clickInfo = clicksByMailId.get(String(mail._id)) || { count: 0, lastAt: null };
    const clickCount = Math.max(mail.clickCount || 0, clickInfo.count);
    const lastClickedAt = mail.lastClickedAt || clickInfo.lastAt;

    const row = [
      MAILER_TYPE_LABELS[mail.type] || mail.type,
      mail.recipient || '',
      mail.recipientName || '',
      mail.subject || '',
      mail.status || 'sent',
      formatDateTimeIst(mail.scheduledFor),
      formatDateTimeIst(mail.sentAt),
      openedAt ? 'Opened' : 'Not Opened',
      openedAt ? formatDateTimeIst(openedAt) : '-',
      clickCount > 0 ? 'Yes' : 'No',
      clickCount,
      lastClickedAt ? formatDateTimeIst(lastClickedAt) : '-',
      mail.errorMessage || '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return {
    csv: lines.join('\n'),
    rowCount: sentMails.length,
    filename: `mailer-logs-${resolvedType.toLowerCase()}-${dateInfo.range}.csv`,
  };
}

module.exports = {
  MAILER_TYPE_LABELS,
  getMailerAnalytics,
  setMailersPauseState,
  clearPendingMailQueue,
  exportSentMailerLogsCsv,
};
