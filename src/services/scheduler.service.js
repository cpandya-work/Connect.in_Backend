const mongoose = require('mongoose');
const User = require('../models/User.model');
const UserDetail = require('../models/UserDetail.model');
const Card = require('../models/Card.model');
const Post = require('../models/Post.model');
const MailQueue = require('../models/MailQueue.model');
const EmailOpen = require('../models/EmailOpen.model');
const Setting = require('../models/Setting.model');
const Industry = require('../models/Industry.model');
const Company = require('../models/Company.model');
const Position = require('../models/Position.model');
const City = require('../models/City.model');
const {
  sendEmail,
  isScheduledMailerType,
  buildEmailOpenPixelUrl,
  wrapEmailLinksWithClickTracking,
  appendTrackingPixelToHtml,
  renderIncompleteProfileEmailHtml,
  renderCityIndustrySnapshotEmailHtml,
  renderOfferOfTheDayEmailHtml,
  renderAskShareEmailHtml,
} = require('./email.service');

const ALL_MAILER_TYPES = ['INCOMPLETE_PROFILE', 'CITY_INDUSTRY_SNAPSHOT', 'OFFER_OF_THE_DAY', 'ASK_SHARE'];
const DEFAULT_EMAILS_PER_MINUTE = 200;
const DAYTIME_SEND_START_HOUR_IST = 8; // 8:00 AM IST inclusive
const DAYTIME_SEND_END_HOUR_IST = 23;  // 11:00 PM IST exclusive (08:00 - 22:59 IST)

function getIstClockParts(date = new Date()) {
  const istParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const istMap = {};
  for (const p of istParts) {
    if (p.type !== 'literal') istMap[p.type] = p.value;
  }
  const weekdayLookup = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hourStr = istMap.hour === '24' ? '00' : istMap.hour;
  const minuteStr = istMap.minute;
  return {
    dateStr: `${istMap.year}-${istMap.month}-${istMap.day}`,
    currentDay: weekdayLookup[istMap.weekday] ?? date.getDay(),
    hourStr,
    minuteStr,
    hourNum: parseInt(hourStr, 10),
    timeStr: `${hourStr}:${minuteStr}`,
  };
}

/**
 * Scheduled mailers and broadcast notifications are permitted only during
 * daytime hours in IST: 8:00 AM (08:00) through 10:59 PM (22:59).
 * Nothing sends from 11:00 PM (23:00) until 8:00 AM (08:00).
 */
function isWithinDaytimeSendWindow(date = new Date()) {
  const { hourNum } = getIstClockParts(date);
  return hourNum >= DAYTIME_SEND_START_HOUR_IST && hourNum < DAYTIME_SEND_END_HOUR_IST;
}

function normalizeEmailsPerMinute(val) {
  const num = parseInt(val, 10);
  if (!Number.isFinite(num) || num < 1) return DEFAULT_EMAILS_PER_MINUTE;
  return Math.min(5000, num);
}

let isQueueProcessing = false;

/**
 * Build a MongoDB time-window filter for User activity matching the Broadcast page options
 * ('7', '15', '30', '45' days, or 'all').
 */
function buildActiveUserWindowFilter(activeDays) {
  if (activeDays === 'all' || !activeDays) return null;
  const daysNum = parseInt(activeDays, 10);
  if (isNaN(daysNum) || daysNum <= 0) return null;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysNum);
  return {
    $or: [
      { lastActiveAt: { $gte: cutoff } },
      { updatedAt: { $gte: cutoff } }
    ]
  };
}

function resolveEffectiveActiveDays(onlyActiveUsers, activeDays) {
  if (!onlyActiveUsers) return 'all';
  if (!activeDays || activeDays === 'all') return '30';
  return String(activeDays);
}

/**
 * Fetch the Set of active UserDetail IDs matching the selected active-user window.
 */
async function getActiveUserDetailIds(activeDays) {
  const query = {
    isActive: { $ne: false },
    userDetailId: { $ne: null }
  };
  const timeFilter = buildActiveUserWindowFilter(activeDays);
  if (timeFilter) {
    Object.assign(query, timeFilter);
  }
  const activeUsers = await User.find(query).select('userDetailId').lean();
  return new Set(activeUsers.map((u) => String(u.userDetailId)));
}

/**
 * Count eligible target users for a given scheduled mailer type and audience filter.
 */
async function getScheduledMailerTargetCount({ type, onlyActiveUsers = false, activeDays = 'all' }) {
  const effectiveDays = resolveEffectiveActiveDays(onlyActiveUsers, activeDays);

  if (type === 'CITY_INDUSTRY_SNAPSHOT') {
    const query = {
      email: { $exists: true, $ne: null, $ne: '' },
      isEmailVerified: true,
      city: { $exists: true, $ne: null },
      industry: { $exists: true, $ne: null, $ne: '' },
      'emailPreferences.peopleNearYou': { $ne: false },
    };
    if (!onlyActiveUsers) {
      return UserDetail.countDocuments(query);
    }
    const activeDetailIds = await getActiveUserDetailIds(effectiveDays);
    if (activeDetailIds.size === 0) return 0;
    return UserDetail.countDocuments({
      ...query,
      _id: { $in: Array.from(activeDetailIds) },
    });
  }

  if (type === 'OFFER_OF_THE_DAY') {
    const userQuery = { isActive: true };
    if (onlyActiveUsers) {
      const timeFilter = buildActiveUserWindowFilter(effectiveDays);
      if (timeFilter) {
        Object.assign(userQuery, timeFilter);
      }
    }
    const users = await User.find(userQuery)
      .sort({ createdAt: -1 })
      .limit(5000)
      .populate('userDetailId', 'email isEmailVerified emailPreferences')
      .lean();

    return users
      .map((u) => u.userDetailId)
      .filter((ud) => ud && ud.email && ud.isEmailVerified === true && ud.emailPreferences?.recommendedOffers !== false)
      .length;
  }

  if (type === 'ASK_SHARE') {
    const query = {
      email: { $exists: true, $ne: null, $ne: '' },
      isEmailVerified: true,
      city: { $exists: true, $ne: null },
      'emailPreferences.askShareNotifications': { $ne: false },
    };
    if (!onlyActiveUsers) {
      return UserDetail.countDocuments(query);
    }
    const activeDetailIds = await getActiveUserDetailIds(effectiveDays);
    if (activeDetailIds.size === 0) return 0;
    return UserDetail.countDocuments({
      ...query,
      _id: { $in: Array.from(activeDetailIds) },
    });
  }

  return 0;
}

/**
 * Determine active (non-paused & enabled) mailer types from scheduled_mailers_settings.
 */
async function getActiveUnpausedMailerTypes() {
  const settingDoc = await Setting.findOne({ key: 'scheduled_mailers_settings' }).lean();
  const val = settingDoc?.value || {};
  if (val.globalPaused === true) return [];
  return ALL_MAILER_TYPES.filter((type) => {
    const cfg = val[type];
    if (!cfg) return true; // default enabled when not yet configured
    return cfg.isEnabled !== false && cfg.isPaused !== true;
  });
}

/**
 * Build a queued mail payload with a pre-generated ObjectId, click-tracked links,
 * and footer open-tracking pixel URL.
 */
function buildQueuedMailItem({ userId, recipient, recipientName, subject, type, scheduledFor, renderHtml }) {
  const _id = new mongoose.Types.ObjectId();
  const trackingPixelUrl = userId ? buildEmailOpenPixelUrl({ userId, type, mailId: _id }) : '';
  const rawHtml = renderHtml(trackingPixelUrl);
  const trackedHtml = wrapEmailLinksWithClickTracking(rawHtml, { userId, type, mailId: _id });
  return {
    _id,
    userId: userId || null,
    recipient,
    recipientName,
    subject,
    html: trackedHtml,
    type,
    scheduledFor,
    status: 'pending'
  };
}


const getFutureDate = (daysToAdd, hour = 9) => {
  const d = new Date();
  d.setDate(d.getDate() + daysToAdd);
  d.setHours(hour, 0, 0, 0);
  return d;
};

const getMailerSetting = async (type) => {
  try {
    const setting = await Setting.findOne({ key: 'scheduled_mailers_settings' });
    const defaultSettings = {
      INCOMPLETE_PROFILE: {
        isEnabled: true,
        daysOfWeek: [0], // 0 = Sunday
        sendTime: '09:00',
        specificDate: null,
        subject: 'Action Required: Complete your Connect India profile! 🚀',
        body: `<h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Complete your profile, {name}! 🚀</h2>
<p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
  We noticed that your profile is incomplete. Completing your profile helps you gain 3x more professional visibility, connect with people in your industry, and get discovered by top companies.
</p>
<table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;">
  <tr>
    <td style="padding:20px 24px;">
      <p style="margin:0 0 12px;color:#081332;font-weight:600;font-size:14px;">Here is what's missing on your profile:</p>
      <ul style="margin:0;padding-left:18px;color:#6b7280;font-size:14px;line-height:2;">
        <li>Add a professional Profile Image</li>
        <li>Select your City & Industry</li>
        <li>Add your current Position & Company</li>
        <li>Specify your Hobbies, Interests, & Skills</li>
      </ul>
    </td>
  </tr>
</table>`
      },
      CITY_INDUSTRY_SNAPSHOT: {
        isEnabled: true,
        onlyActiveUsers: false,
        activeDays: 'all',
        daysOfWeek: [0], // 0 = Sunday
        sendTime: '10:00',
        specificDate: null,
        subject: 'Weekly Network Snapshot: New Matches in your City & Industry 🌐',
        body: `<h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Weekly Network Snapshot 🌐</h2>
<p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
  Hi <strong>{name}</strong>,<br/>
  Here is a snapshot of recently registered users in your city and industry. Connect with them to expand your local professional network!
</p>
{matches}`
      },
      OFFER_OF_THE_DAY: {
        isEnabled: true,
        onlyActiveUsers: false,
        activeDays: 'all',
        daysOfWeek: [0, 1, 2, 3, 4, 5, 6], // Every day
        sendTime: '12:00',
        specificDate: null,
        subject: 'Offer of the Day! 🎁',
        body: `<h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Offer of the Day! 🎁</h2>
<p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
  Hi <strong>{name}</strong>,<br/>
  Here is today's exclusive offer handpicked for you on Connect India. Check it out and unlock great benefits today!
</p>

<table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;overflow:hidden;">
  {offerLogo}
  {offerImage}
  <tr>
    <td style="padding:20px 24px;">
      <h3 style="margin:0 0 8px;color:#081332;font-size:18px;font-weight:700;">{offerName}</h3>
      <p style="margin:0 0 16px;color:#495057;font-size:14px;line-height:1.6;">{offerDescription}</p>
      {offerFeatures}
    </td>
  </tr>
</table>`
      },
      ASK_SHARE: {
        isEnabled: true,
        onlyActiveUsers: false,
        activeDays: 'all',
        daysOfWeek: [3], // 3 = Wednesday
        sendTime: '10:00',
        specificDate: null,
        subject: 'Weekly Ask & Share Updates: Trending in your Network 💬',
        body: `<h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Trending on Ask & Share 💬</h2>
<p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
  Hi <strong>{name}</strong>,<br/>
  Check out what people in your community and industry are asking and sharing right now. Join the conversation and share your expertise!
</p>

<table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:24px;">
  <tr>
    <td style="padding:20px 24px;">
      <h3 style="margin:0 0 8px;color:#081332;font-size:16px;font-weight:700;">Community Highlights</h3>
      <p style="margin:0 0 12px;color:#495057;font-size:14px;line-height:1.6;">
        Discover recent recommendations, industry insights, and questions from professionals in your network.
      </p>
    </td>
  </tr>
</table>`
      }
    };
    if (!setting || !setting.value || !setting.value[type]) {
      const globalPaused = Boolean(setting?.value?.globalPaused);
      return {
        ...defaultSettings[type],
        isEnabled: globalPaused ? false : defaultSettings[type].isEnabled,
        isPaused: globalPaused,
      };
    }
    const globalPaused = Boolean(setting.value.globalPaused);
    const cfg = setting.value[type];
    const isPaused = globalPaused || cfg.isPaused === true || cfg.isEnabled === false;
    return {
      ...defaultSettings[type],
      ...cfg,
      isPaused,
      isEnabled: !isPaused && cfg.isEnabled !== false,
    };
  } catch (err) {
    console.error(`Error fetching setting for ${type}:`, err);
    return { isEnabled: true }; // default fallback
  }
};

/**
 * Scheduler Service
 */

/**
 * 1. Incomplete Profiles Mailer Generator
 * Runs weekly. Finds users with incomplete profiles, divides them by 7,
 * and schedules them to send throughout the coming week.
 */
const scheduleIncompleteProfiles = async () => {
  try {
    console.log('[Scheduler] Generating Incomplete Profile mailers...');

    const setting = await getMailerSetting('INCOMPLETE_PROFILE');
    if (!setting.isEnabled) {
      console.log('[Scheduler] Incomplete Profile mailers are disabled in settings. Skipping.');
      return { scheduled: 0 };
    }
    const customSubject = setting.subject || 'Action Required: Complete your Connect India profile! 🚀';
    const customBody = setting.body;

    // Find all incomplete user details with valid & verified emails
    const incompleteDetails = await UserDetail.find({
      $or: [
        { profileImage: { $exists: false } },
        { profileImage: '' },
        { profileImage: null },
        { isProfileComplete: false }
      ],
      email: { $exists: true, $ne: null, $ne: '' },
      isEmailVerified: true
    }).select('_id email fullName').lean();

    const total = incompleteDetails.length;
    console.log(`[Scheduler] Found ${total} users with incomplete profiles & emails.`);
    if (total === 0) return { scheduled: 0 };

    const chunkSize = Math.ceil(total / 7);
    let queuedCount = 0;

    for (let day = 0; day < 7; day++) {
      const startIdx = day * chunkSize;
      const endIdx = Math.min(startIdx + chunkSize, total);
      const chunk = incompleteDetails.slice(startIdx, endIdx);
      const scheduledFor = getFutureDate(day, 9); // Schedule for 09:00 AM on subsequent days

      const bulkOps = chunk.map(user => buildQueuedMailItem({
        userId: user._id,
        recipient: user.email,
        recipientName: user.fullName || 'User',
        subject: customSubject,
        type: 'INCOMPLETE_PROFILE',
        scheduledFor,
        renderHtml: (trackingUrl) => renderIncompleteProfileEmailHtml(user.fullName || 'User', customBody, trackingUrl)
      }));

      if (bulkOps.length > 0) {
        await MailQueue.insertMany(bulkOps);
        queuedCount += bulkOps.length;
      }
    }

    console.log(`[Scheduler] Scheduled ${queuedCount} Incomplete Profile emails.`);
    return { scheduled: queuedCount };
  } catch (err) {
    console.error('[Scheduler] Error scheduling incomplete profiles:', err);
    throw err;
  }
};

const isHexObjectId = (val) => typeof val === 'string' && /^[0-9a-fA-F]{24}$/.test(val.trim());

const resolveMasterFieldName = (rawVal, lookupMap) => {
  if (!rawVal) return '';
  if (typeof rawVal === 'object' && rawVal.name) return String(rawVal.name).trim();
  const str = String(rawVal).trim();
  if (!str) return '';
  if (lookupMap && lookupMap.has(str)) return lookupMap.get(str);
  return isHexObjectId(str) ? '' : str;
};

async function loadSnapshotReferenceMaps(rawMatches = null) {
  let industries, companies, positions, cities;
  if (Array.isArray(rawMatches)) {
    const indIds = new Set();
    const compIds = new Set();
    const posIds = new Set();
    const cityIds = new Set();
    for (const m of rawMatches) {
      if (m?.industry && isHexObjectId(String(m.industry))) indIds.add(String(m.industry));
      if (m?.company && isHexObjectId(String(m.company))) compIds.add(String(m.company));
      if (m?.position && isHexObjectId(String(m.position))) posIds.add(String(m.position));
      if (m?.city && typeof m.city !== 'object' && isHexObjectId(String(m.city))) cityIds.add(String(m.city));
    }
    [industries, companies, positions, cities] = await Promise.all([
      indIds.size > 0 ? Industry.find({ _id: { $in: Array.from(indIds) } }).select('_id name').lean() : [],
      compIds.size > 0 ? Company.find({ _id: { $in: Array.from(compIds) } }).select('_id name').lean() : [],
      posIds.size > 0 ? Position.find({ _id: { $in: Array.from(posIds) } }).select('_id name').lean() : [],
      cityIds.size > 0 ? City.find({ _id: { $in: Array.from(cityIds) } }).select('_id name').lean() : [],
    ]);
  } else {
    [industries, companies, positions, cities] = await Promise.all([
      Industry.find({}).select('_id name').lean(),
      Company.find({}).select('_id name').lean(),
      Position.find({}).select('_id name').lean(),
      City.find({}).select('_id name').lean(),
    ]);
  }

  return {
    industryMap: new Map(industries.map(i => [String(i._id), i.name])),
    companyMap: new Map(companies.map(c => [String(c._id), c.name])),
    positionMap: new Map(positions.map(p => [String(p._id), p.name])),
    cityMap: new Map(cities.map(c => [String(c._id), c.name])),
  };
}

/**
 * Resolve raw UserDetail match documents so position, company, industry, and city
 * render as human-readable names rather than MongoDB ObjectIds.
 */
async function resolveSnapshotMatchDetails(rawMatches = [], lookupMaps = null) {
  if (!Array.isArray(rawMatches) || rawMatches.length === 0) return [];
  const maps = lookupMaps || await loadSnapshotReferenceMaps(rawMatches);

  return rawMatches.map((m) => ({
    ...m,
    fullName: (m.isBusinessProfile ? (m.businessName || m.fullName) : (m.fullName || m.businessName)) || 'Member',
    position: resolveMasterFieldName(m.position, maps.positionMap),
    company: resolveMasterFieldName(m.company, maps.companyMap),
    industry: resolveMasterFieldName(m.industry, maps.industryMap),
    cityName: resolveMasterFieldName(m.city, maps.cityMap),
  }));
}

async function getAskAiNetworkMatchesForUser(userDetail, resolvedCityCandidates = [], lookupMaps = null, limit = 12) {
  if (!userDetail || !Array.isArray(resolvedCityCandidates) || resolvedCityCandidates.length === 0) {
    return [];
  }
  const { rankProfilesByAiProfileMatch } = require('./ai.service');
  const maps = lookupMaps || await loadSnapshotReferenceMaps([userDetail]);
  const enrichedUser = {
    ...userDetail,
    industry: resolveMasterFieldName(userDetail.industry, maps.industryMap),
    company: resolveMasterFieldName(userDetail.company, maps.companyMap),
    position: resolveMasterFieldName(userDetail.position, maps.positionMap),
  };
  const userIdStr = String(userDetail._id || '');
  const candidates = userIdStr
    ? resolvedCityCandidates.filter((c) => String(c._id) !== userIdStr)
    : resolvedCityCandidates;

  return rankProfilesByAiProfileMatch(enrichedUser, candidates).slice(0, limit);
}

/**
 * 2. Network Snapshot Mailer Generator
 * Uses the same Ask AI matching engine (top 12 matches in user's city) so Ask AI and Network Mailer stay aligned.
 */
const scheduleCityIndustrySnapshots = async () => {
  try {
    console.log('[Scheduler] Generating Network Snapshot mailers (Ask AI Top 12)...');

    const setting = await getMailerSetting('CITY_INDUSTRY_SNAPSHOT');
    if (!setting.isEnabled) {
      console.log('[Scheduler] City & Industry Snapshot mailers are disabled in settings. Skipping.');
      return { scheduled: 0 };
    }
    const customSubjectTemplate = setting.subject || 'Weekly Network Snapshot: New Matches in your City & Industry 🌐';
    const customBody = setting.body;

    // Fetch active users with completed city/industry fields & valid verified email
    // Exclude users who turned off 'peopleNearYou' email preference
    let targetUsers = await UserDetail.find({
      email: { $exists: true, $ne: null, $ne: '' },
      isEmailVerified: true,
      city: { $exists: true, $ne: null },
      industry: { $exists: true, $ne: null, $ne: '' },
      'emailPreferences.peopleNearYou': { $ne: false }
    }).select('_id email fullName city industry company position skills interests habits sports dateOfBirth pincode').lean();

    if (setting.onlyActiveUsers) {
      const effectiveDays = resolveEffectiveActiveDays(true, setting.activeDays);
      const activeDetailIds = await getActiveUserDetailIds(effectiveDays);
      targetUsers = targetUsers.filter((u) => activeDetailIds.has(String(u._id)));
    }

    const total = targetUsers.length;
    console.log(`[Scheduler] Found ${total} target users for Snapshot mailer.`);
    if (total === 0) return { scheduled: 0 };

    const lookupMaps = await loadSnapshotReferenceMaps();
    const cityCandidatesCache = new Map();
    const scheduledFor = new Date();
    let queuedCount = 0;
    const bulkOps = [];

    for (const user of targetUsers) {
      const cityKey = String(user.city);
      let resolvedCandidates = cityCandidatesCache.get(cityKey);
      if (!resolvedCandidates) {
        const rawCandidates = await UserDetail.find({
          city: user.city,
          isBusinessProfile: { $ne: true },
          fullName: { $exists: true, $nin: [null, ''] }
        })
          .select('_id fullName businessName isBusinessProfile position company industry city skills interests habits sports dateOfBirth pincode')
          .lean();
        resolvedCandidates = await resolveSnapshotMatchDetails(rawCandidates, lookupMaps);
        cityCandidatesCache.set(cityKey, resolvedCandidates);
      }

      const matches = await getAskAiNetworkMatchesForUser(user, resolvedCandidates, lookupMaps, 12);
      const userIndustryName = resolveMasterFieldName(user.industry, lookupMaps.industryMap);
      const userCityName = resolveMasterFieldName(user.city, lookupMaps.cityMap);
      const resolvedSubject = customSubjectTemplate
        .replace(/{name}/g, user.fullName || 'Member')
        .replace(/{industry}/g, userIndustryName)
        .replace(/{city}/g, userCityName);

      // Only generate email queue if matches exist to provide a meaningful network value
      if (matches && matches.length > 0) {
        bulkOps.push(buildQueuedMailItem({
          userId: user._id,
          recipient: user.email,
          recipientName: user.fullName || 'User',
          subject: resolvedSubject,
          type: 'CITY_INDUSTRY_SNAPSHOT',
          scheduledFor,
          renderHtml: (trackingUrl) => renderCityIndustrySnapshotEmailHtml(
            user.fullName || 'User',
            matches,
            customBody,
            trackingUrl,
            { industryName: userIndustryName, cityName: userCityName }
          )
        }));
      }
    }

    if (bulkOps.length > 0) {
      const CHUNK_SIZE = 500;
      for (let i = 0; i < bulkOps.length; i += CHUNK_SIZE) {
        const chunk = bulkOps.slice(i, i + CHUNK_SIZE);
        await MailQueue.insertMany(chunk);
        queuedCount += chunk.length;
      }
    }

    console.log(`[Scheduler] Scheduled ${queuedCount} Network Snapshot emails.`);
    return { scheduled: queuedCount };
  } catch (err) {
    console.error('[Scheduler] Error scheduling network snapshots:', err);
    throw err;
  }
};

/**
 * Resolve Offer of the Day email subject placeholders safely.
 * Keeps user name placeholders ({name}, {fullName}) distinct from {offerName}
 * so offer.name is never injected into {name}.
 */
const resolveScheduledOfferSubject = (template, { recipientName = 'Member', offerName = '' } = {}) => {
  const base = (template && String(template).trim()) ? String(template).trim() : 'Offer of the Day! 🎁';
  return base
    .replace(/{offerName}/g, offerName || '')
    .replace(/{fullName}/g, recipientName || 'Member')
    .replace(/{name}/g, recipientName || 'Member');
};

/**
 * 3. Offer of the Day Mailer Generator
 * Runs daily. Selects the last 5,000 active users and queues the designated
 * offer of the day, distributing them evenly across 12 hours (from 10:00 AM to 10:00 PM).
 */
const scheduleOfferOfTheDay = async () => {
  try {
    console.log('[Scheduler] Generating Offer of the Day mailers...');

    const setting = await getMailerSetting('OFFER_OF_THE_DAY');
    if (!setting.isEnabled) {
      console.log('[Scheduler] Offer of the Day mailers are disabled in settings. Skipping.');
      return { scheduled: 0 };
    }

    // Filter active cards enabled for mailers that are scheduled for today's day of week
    const currentDayOfWeek = new Date().getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const activeCards = await Card.find({
      isActive: true,
      showInMailer: true,
      $or: [
        { mailerDaysOfWeek: { $exists: false } },
        { mailerDaysOfWeek: { $size: 0 } },
        { mailerDaysOfWeek: currentDayOfWeek }
      ]
    }).lean();

    if (activeCards.length === 0) {
      console.log(`[Scheduler] No active cards/offers enabled for mailers on day ${currentDayOfWeek}. Skipping Offer of the Day.`);
      return { scheduled: 0 };
    }
    // Select one active card randomly among the offers scheduled for today
    const offer = activeCards[Math.floor(Math.random() * activeCards.length)];

    // Fetch the last 5000 registered users who are active (and within activeDays if onlyActiveUsers is enabled)
    const userQuery = { isActive: true };
    if (setting.onlyActiveUsers) {
      const effectiveDays = resolveEffectiveActiveDays(true, setting.activeDays);
      const timeFilter = buildActiveUserWindowFilter(effectiveDays);
      if (timeFilter) {
        Object.assign(userQuery, timeFilter);
      }
    }
    const users = await User.find(userQuery)
      .sort({ createdAt: -1 })
      .limit(5000)
      .populate('userDetailId', 'email fullName isEmailVerified emailPreferences')
      .lean();

    const targetUsers = users
      .map(u => u.userDetailId)
      .filter(ud => ud && ud.email && ud.isEmailVerified === true && ud.emailPreferences?.recommendedOffers !== false);

    const total = targetUsers.length;
    console.log(`[Scheduler] Found ${total} active users with emails out of last 5000.`);
    if (total === 0) return { scheduled: 0 };

    const chunkSize = Math.ceil(total / 12); // 12 hourly chunks
    let queuedCount = 0;

    for (let hour = 0; hour < 12; hour++) {
      const startIdx = hour * chunkSize;
      const endIdx = Math.min(startIdx + chunkSize, total);
      const chunk = targetUsers.slice(startIdx, endIdx);

      const scheduledFor = new Date();
      scheduledFor.setHours(10 + hour, 0, 0, 0);

      const customSubjectTemplate = setting.subject || offer.customSubject || 'Offer of the Day! 🎁';
      const customBody = setting.body;

      const bulkOps = chunk.map(user => buildQueuedMailItem({
        userId: user._id,
        recipient: user.email,
        recipientName: user.fullName || 'User',
        subject: resolveScheduledOfferSubject(customSubjectTemplate, {
          recipientName: user.fullName || 'Member',
          offerName: offer.name
        }),
        type: 'OFFER_OF_THE_DAY',
        scheduledFor,
        renderHtml: (trackingUrl) => renderOfferOfTheDayEmailHtml(user.fullName || 'User', offer, customBody, trackingUrl)
      }));

      if (bulkOps.length > 0) {
        await MailQueue.insertMany(bulkOps);
        queuedCount += bulkOps.length;
      }
    }

    console.log(`[Scheduler] Scheduled ${queuedCount} Offer of the Day emails across 12 hours.`);
    return { scheduled: queuedCount };
  } catch (err) {
    console.error('[Scheduler] Error scheduling offer of the day:', err);
    throw err;
  }
};

/**
 * 4. Ask & Share Scheduled Mailer Generator
 * Finds active users who have not opted out of askShareNotifications.
 * Fetches up to 10 ask/share posts across all cities:
 *   - Priority 1: Posts created today
 *   - Priority 2: If fewer than 10 today, backfill from previous dates (max 10 total)
 */
const scheduleAskShareMailers = async () => {
  try {
    console.log('[Scheduler] Generating Ask & Share mailers...');

    const setting = await getMailerSetting('ASK_SHARE');
    if (!setting.isEnabled) {
      console.log('[Scheduler] Ask & Share mailers are disabled in settings. Skipping.');
      return { scheduled: 0 };
    }

    const customSubject = setting.subject || 'Weekly Ask & Share Updates: Trending in your Network 💬';
    const customBody = setting.body;

    // Fetch verified users who have not disabled Ask-Share notifications
    let targetUsers = await UserDetail.find({
      email: { $exists: true, $ne: null, $ne: '' },
      isEmailVerified: true,
      'emailPreferences.askShareNotifications': { $ne: false }
    }).select('_id email fullName').lean();

    if (setting.onlyActiveUsers) {
      const effectiveDays = resolveEffectiveActiveDays(true, setting.activeDays);
      const activeDetailIds = await getActiveUserDetailIds(effectiveDays);
      targetUsers = targetUsers.filter((u) => activeDetailIds.has(String(u._id)));
    }

    const total = targetUsers.length;
    console.log(`[Scheduler] Found ${total} target users for Ask & Share mailer.`);
    if (total === 0) return { scheduled: 0 };

    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);

    // Fetch up to 10 public approved posts across all cities (today first, then previous dates)
    const todayPosts = await Post.find({
      isApproved: true,
      connectionGroupId: null,
      createdAt: { $gte: startOfToday }
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate({
        path: 'userId',
        populate: { path: 'userDetailId', select: 'fullName businessName' }
      })
      .lean();

    let posts = [...todayPosts];
    if (posts.length < 10) {
      const remainingLimit = 10 - posts.length;
      const previousPosts = await Post.find({
        isApproved: true,
        connectionGroupId: null,
        createdAt: { $lt: startOfToday }
      })
        .sort({ createdAt: -1 })
        .limit(remainingLimit)
        .populate({
          path: 'userId',
          populate: { path: 'userDetailId', select: 'fullName businessName' }
        })
        .lean();

      posts = posts.concat(previousPosts);
    }

    if (posts.length === 0) {
      console.log('[Scheduler] No approved Ask & Share posts found. Skipping.');
      return { scheduled: 0 };
    }

    let queuedCount = 0;
    const bulkOps = [];

    for (const user of targetUsers) {
      bulkOps.push(buildQueuedMailItem({
        userId: user._id,
        recipient: user.email,
        recipientName: user.fullName || 'User',
        subject: customSubject,
        type: 'ASK_SHARE',
        scheduledFor: now,
        renderHtml: (trackingUrl) => renderAskShareEmailHtml(user.fullName || 'User', posts, customBody, trackingUrl)
      }));
    }

    if (bulkOps.length > 0) {
      // Insert in chunks of 500 to avoid payload limits
      const CHUNK_SIZE = 500;
      for (let i = 0; i < bulkOps.length; i += CHUNK_SIZE) {
        const chunk = bulkOps.slice(i, i + CHUNK_SIZE);
        await MailQueue.insertMany(chunk);
        queuedCount += chunk.length;
      }
    }

    console.log(`[Scheduler] Scheduled ${queuedCount} Ask & Share emails.`);
    return { scheduled: queuedCount };
  } catch (err) {
    console.error('[Scheduler] Error scheduling Ask & Share mailers:', err);
    throw err;
  }
};

/**
 * 4. Mail Queue Processor
 * Runs every minute. Fetches up to `emailsPerMinute` pending emails whose scheduled
 * time has passed and sends them out in small concurrent batches.
 */
const processMailQueue = async ({ now = new Date() } = {}) => {
  if (!isWithinDaytimeSendWindow(now)) {
    return {
      sent: 0,
      skipped: 0,
      failed: 0,
      outsideWindow: true,
      message: 'Scheduled mailers only send between 8:00 AM and 11:00 PM IST',
    };
  }

  if (isQueueProcessing) {
    console.log('[Scheduler] Previous mail queue batch is still running. Skipping overlapping tick.');
    return { sent: 0, skipped: 0, failed: 0, busy: true };
  }
  isQueueProcessing = true;

  try {
    const [activeTypes, settingDoc] = await Promise.all([
      getActiveUnpausedMailerTypes(),
      Setting.findOne({ key: 'scheduled_mailers_settings' }).lean(),
    ]);
    if (activeTypes.length === 0) {
      console.log('[Scheduler] All mailers are paused. Skipping queue processing.');
      return { sent: 0, skipped: 0, failed: 0, paused: true };
    }

    const emailsPerMinute = normalizeEmailsPerMinute(settingDoc?.value?.emailsPerMinute);
    // Fetch pending mails that are due for active/unpaused types capped by configured emailsPerMinute
    const pendingMails = await MailQueue.find({
      status: 'pending',
      type: { $in: activeTypes },
      scheduledFor: { $lte: now }
    }).limit(emailsPerMinute);

    const total = pendingMails.length;
    if (total === 0) {
      return { sent: 0, skipped: 0, failed: 0, batchLimit: emailsPerMinute };
    }

    console.log(`[Scheduler] Processing ${total} pending emails in queue (speed limit: ${emailsPerMinute}/min)...`);

    let sent = 0;
    let skipped = 0;
    let failed = 0;

    const BATCH_SIZE = 50;
    for (let i = 0; i < total; i += BATCH_SIZE) {
      if (!isWithinDaytimeSendWindow()) {
        console.log('[Scheduler] Entered quiet hours (11:00 PM - 8:00 AM IST). Halting remaining batches.');
        break;
      }

      // Re-check pause state between batches so clicking Pause mid-send stops remaining batches immediately
      const currentActiveSet = new Set(await getActiveUnpausedMailerTypes());
      if (currentActiveSet.size === 0) {
        console.log('[Scheduler] Mailers paused mid-run. Halting remaining batches.');
        break;
      }

      const batch = pendingMails.slice(i, i + BATCH_SIZE).filter(m => currentActiveSet.has(m.type));
      if (batch.length === 0) continue;

      await Promise.all(batch.map(async (mail) => {
        // Dynamic skip check for incomplete profiles:
        // If they completed their profile since it was queued, we don't send the email
        if (mail.type === 'INCOMPLETE_PROFILE') {
          const userDetail = await UserDetail.findOne({ email: mail.recipient }).select('isProfileComplete profileImage');
          if (userDetail && userDetail.isProfileComplete && userDetail.profileImage) {
            mail.status = 'sent';
            mail.sentAt = new Date();
            mail.errorMessage = 'Skipped: Profile completed in the meantime';
            await mail.save();
            skipped++;
            return;
          }
        }

        try {
          mail.attempts += 1;
          let htmlToSend = mail.html;
          if (mail.userId && htmlToSend && !htmlToSend.includes('/api/list/email-open')) {
            const trackingPixelUrl = buildEmailOpenPixelUrl({
              userId: mail.userId,
              type: mail.type,
              mailId: mail._id
            });
            htmlToSend = appendTrackingPixelToHtml(htmlToSend, trackingPixelUrl);
          }
          if (htmlToSend && !htmlToSend.includes('/api/list/email-click')) {
            htmlToSend = wrapEmailLinksWithClickTracking(htmlToSend, {
              userId: mail.userId,
              type: mail.type,
              mailId: mail._id
            });
          }
          await sendEmail(mail.recipient, mail.subject, htmlToSend, {
            useScheduledSmtp: isScheduledMailerType(mail.type),
            throwOnError: true,
          });

          mail.status = 'sent';
          mail.sentAt = new Date();
          mail.errorMessage = null;
          sent++;
        } catch (err) {
          console.error(`[Scheduler] Failed to send to ${mail.recipient}:`, err.message);
          mail.status = mail.attempts >= 3 ? 'failed' : 'pending';
          mail.errorMessage = err.message || 'SMTP Error';
          failed++;
        }

        await mail.save();
      }));
    }

    console.log(`[Scheduler] Queue processing completed: Sent ${sent}, Skipped ${skipped}, Failed ${failed}`);
    return { sent, skipped, failed, batchLimit: emailsPerMinute };
  } catch (err) {
    console.error('[Scheduler] Error processing mail queue:', err);
    throw err;
  } finally {
    isQueueProcessing = false;
  }
};

/**
 * 5. Dynamic Scheduled Mailer Runner
 * Called periodically (e.g. every minute or every 5 minutes).
 * Evaluates each mailer's configured daysOfWeek, sendTime, and specificDate.
 * If the current moment matches, it generates the appropriate mailers.
 */
const runDynamicScheduledMailers = async (now = new Date()) => {
  try {
    if (!isWithinDaytimeSendWindow(now)) {
      return { skipped: true, outsideWindow: true };
    }

    const settingDoc = await Setting.findOne({ key: 'scheduled_mailers_settings' });
    const settings = settingDoc?.value || {};
    if (settings.globalPaused === true) {
      return { skipped: true, paused: true };
    }

    const { dateStr: todayDateStr, currentDay, timeStr: currentTimeStr } = getIstClockParts(now);

    const mailerTypes = ['CITY_INDUSTRY_SNAPSHOT', 'OFFER_OF_THE_DAY', 'ASK_SHARE'];

    for (const type of mailerTypes) {
      const config = settings[type];
      if (!config || config.isEnabled === false || config.isPaused === true) continue;

      const sendTime = config.sendTime || '09:00';
      const daysOfWeek = Array.isArray(config.daysOfWeek) ? config.daysOfWeek : [0];
      const specificDate = config.specificDate;

      // Check time match (within the minute)
      if (currentTimeStr !== sendTime) continue;

      let shouldRun = false;

      if (specificDate) {
        // One-time run on a specific date
        if (specificDate === todayDateStr) {
          shouldRun = true;
        }
      } else {
        // Recurring run on matching days of week
        if (daysOfWeek.includes(currentDay)) {
          shouldRun = true;
        }
      }

      if (!shouldRun) continue;

      // Guard against running multiple times in the same minute
      const lastRunKey = `last_run_${type}`;
      const lastRunDoc = await Setting.findOne({ key: lastRunKey });
      const lastRunDate = lastRunDoc?.value;
      const currentRunStamp = `${todayDateStr}_${currentTimeStr}`;

      if (lastRunDate === currentRunStamp) {
        continue;
      }

      await Setting.findOneAndUpdate(
        { key: lastRunKey },
        { value: currentRunStamp },
        { upsert: true }
      );

      console.log(`[Scheduler] Triggering dynamic scheduled mailer: ${type} at ${currentTimeStr}`);

      if (type === 'INCOMPLETE_PROFILE') {
        await scheduleIncompleteProfiles();
      } else if (type === 'CITY_INDUSTRY_SNAPSHOT') {
        await scheduleCityIndustrySnapshots();
      } else if (type === 'OFFER_OF_THE_DAY') {
        await scheduleOfferOfTheDay();
      } else if (type === 'ASK_SHARE') {
        await scheduleAskShareMailers();
      }
    }

    await runScheduledBroadcastIncompleteMailers(now);
    await runScheduledBroadcastCompletedMailer(now);
    await runScheduledBroadcastAskSharePromptMailer(now);
    await runScheduledBroadcastIncompleteSms(now);
  } catch (err) {
    console.error('[Scheduler] Error in runDynamicScheduledMailers:', err);
  }
};

function isScheduleDueNow(sched, currentTimeStr, currentDay, minuteKey) {
  if (!sched || sched.isEnabled !== true) return false;
  const sendTime = sched.sendTime || '10:00';
  const daysOfWeek = Array.isArray(sched.daysOfWeek) ? sched.daysOfWeek : [];
  if (currentTimeStr !== sendTime) return false;
  if (!daysOfWeek.includes(currentDay)) return false;
  if (sched.lastRunMinuteKey === minuteKey) return false;
  return true;
}

async function runScheduledBroadcastCompletedMailer(now = new Date()) {
  try {
    if (!process.env.SMTP_HOST) return;
    const settingDoc = await Setting.findOne({ key: 'broadcast_mailer_settings' });
    const completedCfg = settingDoc?.value?.completedProfile;
    const sched = completedCfg?.schedule;

    const { dateStr: todayDateStr, currentDay, timeStr: currentTimeStr } = getIstClockParts(now);
    const minuteKey = `${todayDateStr} ${currentTimeStr}`;
    if (!isScheduleDueNow(sched, currentTimeStr, currentDay, minuteKey)) return;

    await Setting.updateOne(
      { key: 'broadcast_mailer_settings' },
      { $set: { 'value.completedProfile.schedule.lastRunMinuteKey': minuteKey } }
    );

    const { getCompletedProfileEmailUsers } = require('./admin.service');
    const { sendCompletedProfileEmails } = require('./email.service');
    const recipients = await getCompletedProfileEmailUsers(completedCfg.days || 'all');
    if (recipients.length > 0) {
      const res = await sendCompletedProfileEmails(
        recipients,
        completedCfg.subject || '',
        completedCfg.htmlContent || ''
      );
      console.log(`[BroadcastScheduler] Completed profile mailer sent to ${res.sent} user(s) at ${minuteKey}.`);
    }
  } catch (err) {
    console.error('[BroadcastScheduler] Error running scheduled completed profile mailer:', err);
  }
}

async function runScheduledBroadcastAskSharePromptMailer(now = new Date()) {
  try {
    if (!process.env.SMTP_HOST) return;
    const settingDoc = await Setting.findOne({ key: 'broadcast_mailer_settings' });
    const askShareCfg = settingDoc?.value?.completedProfileAskShare;
    const sched = askShareCfg?.schedule;

    const { dateStr: todayDateStr, currentDay, timeStr: currentTimeStr } = getIstClockParts(now);
    const minuteKey = `${todayDateStr} ${currentTimeStr}`;
    if (!isScheduleDueNow(sched, currentTimeStr, currentDay, minuteKey)) return;

    await Setting.updateOne(
      { key: 'broadcast_mailer_settings' },
      { $set: { 'value.completedProfileAskShare.schedule.lastRunMinuteKey': minuteKey } }
    );

    const { getCompletedProfileEmailUsers } = require('./admin.service');
    const { sendAskSharePromptEmails } = require('./email.service');
    const recipients = await getCompletedProfileEmailUsers(askShareCfg.days || 'all');
    if (recipients.length > 0) {
      const res = await sendAskSharePromptEmails(
        recipients,
        askShareCfg.subject || '',
        askShareCfg.htmlContent || ''
      );
      console.log(`[BroadcastScheduler] Ask & Share prompt mailer sent to ${res.sent} user(s) at ${minuteKey}.`);
    }
  } catch (err) {
    console.error('[BroadcastScheduler] Error running scheduled Ask & Share prompt mailer:', err);
  }
}

async function runScheduledBroadcastIncompleteSms(now = new Date()) {
  try {
    const settingDoc = await Setting.findOne({ key: 'broadcast_mailer_settings' });
    const smsCfg = settingDoc?.value?.incompleteProfileSms;
    if (!smsCfg || typeof smsCfg !== 'object') return;

    const { dateStr: todayDateStr, currentDay, timeStr: currentTimeStr } = getIstClockParts(now);
    const minuteKey = `${todayDateStr} ${currentTimeStr}`;
    const stages = ['otp_verified', 'email_verified', 'basic_profile', 'incomplete_profile'];

    for (const stage of stages) {
      const stageCfg = smsCfg[stage];
      if (!isScheduleDueNow(stageCfg?.schedule, currentTimeStr, currentDay, minuteKey)) continue;

      await Setting.updateOne(
        { key: 'broadcast_mailer_settings' },
        { $set: { [`value.incompleteProfileSms.${stage}.schedule.lastRunMinuteKey`]: minuteKey } }
      );

      const { getIncompleteProfileUsers } = require('./admin.service');
      const { sendIncompleteProfileBulkSms } = require('./sms.service');
      const users = await getIncompleteProfileUsers(stageCfg.days || 'all', stage);
      if (users.length > 0) {
        await sendIncompleteProfileBulkSms(users);
        console.log(`[BroadcastScheduler] Incomplete SMS stage "${stage}" initiated for ${users.length} user(s) at ${minuteKey}.`);
      }
    }
  } catch (err) {
    console.error('[BroadcastScheduler] Error running scheduled incomplete profile SMS:', err);
  }
}

async function runScheduledBroadcastIncompleteMailers(now = new Date()) {
  try {
    if (!process.env.SMTP_HOST) return;
    const settingDoc = await Setting.findOne({ key: 'broadcast_mailer_settings' });
    const incompleteCfg = settingDoc?.value?.incompleteProfile;
    if (!incompleteCfg || typeof incompleteCfg !== 'object') return;

    const { dateStr: todayDateStr, currentDay, timeStr: currentTimeStr } = getIstClockParts(now);
    const minuteKey = `${todayDateStr} ${currentTimeStr}`;
    const stages = ['otp_verified', 'email_verified', 'basic_profile', 'incomplete_profile'];

    for (const stage of stages) {
      const stageCfg = incompleteCfg[stage];
      const sched = stageCfg?.schedule;
      if (!sched || sched.isEnabled !== true) continue;

      const sendTime = sched.sendTime || '10:00';
      const daysOfWeek = Array.isArray(sched.daysOfWeek) ? sched.daysOfWeek : [];
      if (currentTimeStr !== sendTime) continue;
      if (!daysOfWeek.includes(currentDay)) continue;
      if (sched.lastRunMinuteKey === minuteKey) continue;

      // Mark run before sending to avoid duplicate sends within the same minute
      await Setting.updateOne(
        { key: 'broadcast_mailer_settings' },
        { $set: { [`value.incompleteProfile.${stage}.schedule.lastRunMinuteKey`]: minuteKey } }
      );

      const { getIncompleteProfileEmailUsers } = require('./admin.service');
      const { sendIncompleteProfileStageEmails } = require('./email.service');
      const recipients = await getIncompleteProfileEmailUsers(stage, stageCfg.days || 'all');
      if (recipients.length > 0) {
        const res = await sendIncompleteProfileStageEmails(
          recipients,
          stage,
          stageCfg.subject || '',
          stageCfg.htmlContent || ''
        );
        console.log(`[BroadcastScheduler] Stage "${stage}" sent to ${res.sent} user(s) at ${minuteKey}.`);
      }
    }
  } catch (err) {
    console.error('[BroadcastScheduler] Error running scheduled incomplete profile mailers:', err);
  }
}

let isOpenSyncRunning = false;
const OPEN_SYNC_SETTING_KEY = 'last_email_open_active_sync_at';

/**
 * 6. Hourly batch process: sync email opens (from MailQueue & EmailOpen)
 * to `users.lastActiveAt` and `users.lastEmailOpenedAt` using `$max` so newer app activity
 * is preserved while every opener is treated as active in Broadcast Notification windows.
 */
const syncOpenedEmailActiveUsers = async ({ since = null } = {}) => {
  if (isOpenSyncRunning) {
    return { skipped: true, updatedUsers: 0 };
  }

  isOpenSyncRunning = true;
  const runStartedAt = new Date();

  try {
    let windowStart = since ? new Date(since) : null;
    if (!windowStart) {
      const checkpointDoc = await Setting.findOne({ key: OPEN_SYNC_SETTING_KEY }).lean();
      if (checkpointDoc?.value) {
        const parsed = new Date(checkpointDoc.value);
        if (!Number.isNaN(parsed.getTime())) {
          // 5-minute overlap buffer ensures opens near the boundary are never skipped
          windowStart = new Date(parsed.getTime() - 5 * 60 * 1000);
        }
      }
    }

    const openMatch = windowStart
      ? { userId: { $ne: null }, openedAt: { $ne: null, $gte: windowStart } }
      : { userId: { $ne: null }, openedAt: { $ne: null } };

    const [queueOpens, uniqueOpens] = await Promise.all([
      MailQueue.aggregate([
        { $match: openMatch },
        { $group: { _id: '$userId', latestOpenedAt: { $max: '$openedAt' } } },
      ]),
      EmailOpen.aggregate([
        { $match: openMatch },
        { $group: { _id: '$userId', latestOpenedAt: { $max: '$openedAt' } } },
      ]),
    ]);

    const latestOpenById = new Map();
    const recordOpen = (rawId, rawDate) => {
      if (!rawId || !rawDate) return;
      const idStr = String(rawId);
      if (!mongoose.Types.ObjectId.isValid(idStr)) return;
      const dt = new Date(rawDate);
      if (Number.isNaN(dt.getTime())) return;
      const prev = latestOpenById.get(idStr);
      if (!prev || dt > prev) {
        latestOpenById.set(idStr, dt);
      }
    };

    for (const row of queueOpens) recordOpen(row._id, row.latestOpenedAt);
    for (const row of uniqueOpens) recordOpen(row._id, row.latestOpenedAt);

    let updatedUsers = 0;
    const entries = Array.from(latestOpenById.entries());
    const BATCH_SIZE = 500;

    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const slice = entries.slice(i, i + BATCH_SIZE);
      const ops = slice.map(([idStr, latestOpenedAt]) => {
        const objectId = new mongoose.Types.ObjectId(idStr);
        return {
          updateMany: {
            filter: {
              isActive: { $ne: false },
              $or: [{ userDetailId: objectId }, { _id: objectId }],
            },
            update: {
              $max: {
                lastActiveAt: latestOpenedAt,
                lastEmailOpenedAt: latestOpenedAt,
              },
            },
          },
        };
      });

      if (ops.length > 0) {
        const bulkRes = await User.bulkWrite(ops, { ordered: false });
        updatedUsers += bulkRes?.modifiedCount || 0;
      }
    }

    await Setting.findOneAndUpdate(
      { key: OPEN_SYNC_SETTING_KEY },
      { value: runStartedAt.toISOString() },
      { upsert: true }
    );

    if (entries.length > 0) {
      console.log(`[Scheduler] Email open active sync: ${entries.length} opener(s), ${updatedUsers} user(s) updated.`);
    }

    return {
      processedOpeners: entries.length,
      updatedUsers,
      checkpoint: runStartedAt.toISOString(),
    };
  } catch (err) {
    console.error('[Scheduler] Error syncing opened email active users:', err);
    throw err;
  } finally {
    isOpenSyncRunning = false;
  }
};

module.exports = {
  ALL_MAILER_TYPES,
  DEFAULT_EMAILS_PER_MINUTE,
  DAYTIME_SEND_START_HOUR_IST,
  DAYTIME_SEND_END_HOUR_IST,
  isWithinDaytimeSendWindow,
  normalizeEmailsPerMinute,
  buildActiveUserWindowFilter,
  resolveEffectiveActiveDays,
  getActiveUserDetailIds,
  getScheduledMailerTargetCount,
  resolveScheduledOfferSubject,
  resolveSnapshotMatchDetails,
  getAskAiNetworkMatchesForUser,
  getMailerSetting,
  scheduleIncompleteProfiles,
  scheduleCityIndustrySnapshots,
  scheduleOfferOfTheDay,
  scheduleAskShareMailers,
  processMailQueue,
  runDynamicScheduledMailers,
  syncOpenedEmailActiveUsers,
};
