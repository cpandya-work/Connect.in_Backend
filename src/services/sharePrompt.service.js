const axios = require('axios');
const mongoose = require('mongoose');
const SharePrompt = require('../models/SharePrompt.model');
const SharePromptRun = require('../models/SharePromptRun.model');
const Post = require('../models/Post.model');
const User = require('../models/User.model');
const UserDetail = require('../models/UserDetail.model');
const City = require('../models/City.model');
const Industry = require('../models/Industry.model');
const Setting = require('../models/Setting.model');
const { generateShareSubjectFromMessage, recommendPeopleAndBusinesses } = require('./ai.service');
const {
  CONNECT_INTEREST_INSTRUCTIONS,
  isMetroCityName,
  buildConnectMasterPrompt,
} = require('./masterPrompt.service');

const SHARE_PROMPTS_SETTINGS_KEY = 'share_prompts_settings';
const SHARE_PROMPTS_LAST_RUN_KEY = 'last_run_share_prompts';
const DEFAULT_SHARE_PROMPT_MOBILE = '9840396886';
const MIN_CITY_CATEGORY_USERS = parseInt(process.env.SHARE_PROMPTS_MIN_CITY_USERS || '500', 10) || 500; // Must be strictly > 500 ("beyond 500 in that city")

const ALL_AGE_BRACKETS = ['20-25', '26-35', '36-50', '51-65', '65+'];
const VALID_CONTENT_MODES = ['Latest Updates', 'Mixed', 'Evergreen'];

const DEFAULT_SHARE_PROMPT_SETTINGS = {
  isEnabled: true,
  senderMobile: DEFAULT_SHARE_PROMPT_MOBILE,
  minCityUsers: MIN_CITY_CATEGORY_USERS,
  metroOnly: false,
};

const IST_WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/**
 * Extract date/time components explicitly in IST (Asia/Kolkata) so Execution Time (IST)
 * behaves consistently regardless of host OS timezone (e.g., UTC on EC2).
 */
function getIstDateTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${hour}:${map.minute}`,
    dayOfWeek: IST_WEEKDAYS[map.weekday] ?? date.getDay(),
    dayOfMonth: parseInt(map.day, 10) || date.getDate(),
  };
}

function formatLocalDateStr(date = new Date()) {
  return getIstDateTimeParts(date).dateStr;
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeAgeGroups(ageGroups) {
  if (!Array.isArray(ageGroups) || ageGroups.length === 0) return ['All'];
  const cleaned = Array.from(new Set(ageGroups.map(a => String(a || '').trim()).filter(Boolean)));
  if (cleaned.length === 0 || cleaned.includes('All') || ALL_AGE_BRACKETS.every(b => cleaned.includes(b))) {
    return ['All'];
  }
  return cleaned;
}

/**
 * Generate the next sequential P1001+ code for new prompts.
 */
async function generateNextPromptCode() {
  const existing = await SharePrompt.find({ promptCode: /^P\d+$/ })
    .select('promptCode -_id')
    .lean();
  let maxNum = 1047;
  for (const item of existing) {
    const num = parseInt(String(item.promptCode).slice(1), 10);
    if (Number.isFinite(num) && num > maxNum) maxNum = num;
  }
  return `P${maxNum + 1}`;
}

async function getSharePromptSettings() {
  const doc = await Setting.findOne({ key: SHARE_PROMPTS_SETTINGS_KEY }).lean();
  const saved = doc?.value && typeof doc.value === 'object' ? doc.value : {};
  return {
    isEnabled: typeof saved.isEnabled === 'boolean' ? saved.isEnabled : DEFAULT_SHARE_PROMPT_SETTINGS.isEnabled,
    senderMobile: (saved.senderMobile && String(saved.senderMobile).trim()) || DEFAULT_SHARE_PROMPT_MOBILE,
    minCityUsers: MIN_CITY_CATEGORY_USERS,
    metroOnly: typeof saved.metroOnly === 'boolean' ? saved.metroOnly : DEFAULT_SHARE_PROMPT_SETTINGS.metroOnly,
  };
}

async function updateSharePromptSettings(updates = {}) {
  const current = await getSharePromptSettings();
  const next = {
    isEnabled: typeof updates.isEnabled === 'boolean' ? updates.isEnabled : current.isEnabled,
    senderMobile: (updates.senderMobile !== undefined && String(updates.senderMobile).trim())
      ? String(updates.senderMobile).trim()
      : current.senderMobile,
    minCityUsers: MIN_CITY_CATEGORY_USERS,
    metroOnly: typeof updates.metroOnly === 'boolean' ? updates.metroOnly : current.metroOnly,
  };

  await Setting.findOneAndUpdate(
    { key: SHARE_PROMPTS_SETTINGS_KEY },
    { value: next },
    { upsert: true, new: true }
  );

  return next;
}

/**
 * Locate the Connect user account matching the configured sender mobile number (default 9840396886).
 */
async function findPromptSenderUser(senderMobile = DEFAULT_SHARE_PROMPT_MOBILE) {
  const raw = String(senderMobile || DEFAULT_SHARE_PROMPT_MOBILE).trim();
  const digits = raw.replace(/\D/g, '');
  const tailDigits = digits.length >= 10 ? digits.slice(-10) : digits;

  const queries = [];
  if (raw) queries.push({ phoneNumber: raw });
  if (tailDigits) queries.push({ phoneNumber: { $regex: new RegExp(`${escapeRegex(tailDigits)}$`) } });

  for (const query of queries) {
    const user = await User.findOne({ ...query, isActive: { $ne: false } })
      .populate('userDetailId', 'fullName profileImage city isBusinessProfile businessName businessLogo')
      .lean();
    if (user) return user;
  }

  return null;
}

/**
 * Aggregate UserDetail rows by normalized City (merging duplicate-case City docs).
 */
async function aggregateUsersByCity(userDocs, minUsers = MIN_CITY_CATEGORY_USERS) {
  if (!Array.isArray(userDocs) || userDocs.length === 0) return [];

  const allCities = await City.find({}).select('name isActive').lean();
  const cityById = new Map(allCities.map(c => [String(c._id), c]));
  const canonicalByLowerName = new Map();

  for (const c of allCities) {
    const lower = String(c.name || '').trim().toLowerCase();
    if (!lower) continue;
    const prev = canonicalByLowerName.get(lower);
    const currStartsUpper = c.name && c.name[0] === c.name[0].toUpperCase();
    const prevStartsUpper = prev?.name && prev.name[0] === prev.name[0].toUpperCase();
    if (!prev || (!prevStartsUpper && currStartsUpper) || (c.isActive && !prev.isActive)) {
      canonicalByLowerName.set(lower, c);
    }
  }

  const countsMap = new Map();
  for (const u of userDocs) {
    const rawCity = u.city;
    if (!rawCity) continue;

    const rawStr = typeof rawCity === 'object' && rawCity._id ? String(rawCity._id) : String(rawCity).trim();
    if (!rawStr) continue;

    const directCity = cityById.get(rawStr) || null;
    const lowerName = directCity
      ? String(directCity.name || '').trim().toLowerCase()
      : rawStr.toLowerCase();
    const resolvedCity = canonicalByLowerName.get(lowerName) || directCity || null;

    const cityKey = resolvedCity ? `city:${lowerName}` : `name:${lowerName}`;
    const cityName = resolvedCity ? resolvedCity.name : rawStr;
    const cityId = resolvedCity ? resolvedCity._id : rawStr;

    const existing = countsMap.get(cityKey);
    if (existing) {
      existing.userCount += 1;
    } else {
      countsMap.set(cityKey, { cityId, cityName, userCount: 1 });
    }
  }

  return Array.from(countsMap.values())
    .map(entry => ({
      ...entry,
      isMetroCity: isMetroCityName(entry.cityName),
      isEligible: entry.userCount > minUsers,
    }))
    .sort((a, b) => (b.userCount - a.userCount) || a.cityName.localeCompare(b.cityName));
}

/**
 * Count users in each City for a prompt:
 * - Interest prompts: counts ALL users in each City (> 500 users in that city, across all Interest categories).
 * - Industry prompts: counts users in each City matching that Industry (> 500 users).
 */
async function getCityCountsForCategory(targetType, targetValue, minUsers = MIN_CITY_CATEGORY_USERS) {
  if (targetType !== 'industry') {
    const allCityUsers = await UserDetail.find({
      city: { $exists: true, $ne: null },
    })
      .select('city')
      .lean();
    return aggregateUsersByCity(allCityUsers, minUsers);
  }

  const cleanVal = String(targetValue || '').trim();
  if (!cleanVal) return [];

  const valueRegex = new RegExp(`^${escapeRegex(cleanVal)}$`, 'i');
  const masterDocs = await Industry.find({ name: valueRegex }).select('_id name').lean();

  const matchCandidates = [valueRegex];
  for (const doc of masterDocs) {
    matchCandidates.push(String(doc._id));
    if (doc.name) matchCandidates.push(new RegExp(`^${escapeRegex(doc.name.trim())}$`, 'i'));
  }

  const matchedUsers = await UserDetail.find({
    city: { $exists: true, $ne: null },
    industry: { $in: matchCandidates },
  })
    .select('city')
    .lean();

  return aggregateUsersByCity(matchedUsers, minUsers);
}

function shiftDateStr(baseDateStr, deltaDays) {
  const [y, m, d] = String(baseDateStr).split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return utc.toISOString().slice(0, 10);
}

function formatReadableDateLabel(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function resolveAnalyticsRange({ range = 'month', from = '', to = '' } = {}) {
  const ist = getIstDateTimeParts(new Date());
  const todayStr = ist.dateStr;
  const daysSinceMonday = ist.dayOfWeek === 0 ? 6 : ist.dayOfWeek - 1;
  const weekStartStr = shiftDateStr(todayStr, -daysSinceMonday);
  const monthStartStr = `${todayStr.slice(0, 7)}-01`;

  const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').trim());
  let resolvedFrom = monthStartStr;
  let resolvedTo = todayStr;
  let resolvedRange = range;

  if (range === 'today') {
    resolvedFrom = todayStr;
    resolvedTo = todayStr;
  } else if (range === 'week') {
    resolvedFrom = weekStartStr;
    resolvedTo = todayStr;
  } else if (range === 'custom' || (isDate(from) && isDate(to))) {
    resolvedRange = 'custom';
    resolvedFrom = isDate(from) ? from.trim() : monthStartStr;
    resolvedTo = isDate(to) ? to.trim() : todayStr;
    if (resolvedFrom > resolvedTo) {
      const tmp = resolvedFrom;
      resolvedFrom = resolvedTo;
      resolvedTo = tmp;
    }
  } else {
    resolvedRange = 'month';
    resolvedFrom = monthStartStr;
    resolvedTo = todayStr;
  }

  return {
    range: resolvedRange,
    from: resolvedFrom,
    to: resolvedTo,
    todayStr,
    weekStartStr,
    monthStartStr,
  };
}

/**
 * Backfill SharePromptRun records from legacy prompt-authored share posts if the
 * SharePromptRun collection is currently empty (e.g., posts shared before run logging existed).
 */
async function syncLegacyPromptRunsIfEmpty(senderUser) {
  if (!senderUser?._id) return;
  const existingRunCount = await SharePromptRun.countDocuments({});
  if (existingRunCount > 0) return;

  const legacyPosts = await Post.find({
    userId: senderUser._id,
    postType: 'share',
  })
    .select('targetSegments authorCity createdAt')
    .sort({ createdAt: 1 })
    .lean();

  if (legacyPosts.length === 0) return;

  const [prompts, cities] = await Promise.all([
    SharePrompt.find({})
      .select('_id promptCode targetType targetValue ageGroups contentMode lastPostId')
      .sort({ createdAt: 1 })
      .lean(),
    City.find({}).select('name').lean(),
  ]);

  const cityNameById = new Map(cities.map(c => [String(c._id), c.name]));
  const promptByLastPostId = new Map();
  const promptByCategoryKey = new Map();

  for (const p of prompts) {
    if (p.lastPostId) {
      promptByLastPostId.set(String(p.lastPostId), p);
    }
    const catKey = `${p.targetType}:${String(p.targetValue || '').trim().toLowerCase()}`;
    if (!promptByCategoryKey.has(catKey)) {
      promptByCategoryKey.set(catKey, p);
    }
  }

  const bulkOps = [];
  for (const post of legacyPosts) {
    const industries = Array.isArray(post.targetSegments?.industries) ? post.targetSegments.industries : [];
    const interests = Array.isArray(post.targetSegments?.interests) ? post.targetSegments.interests : [];

    let targetType = null;
    let targetValue = '';
    if (industries.length > 0) {
      targetType = 'industry';
      targetValue = String(industries[0] || '').trim();
    } else if (interests.length > 0) {
      targetType = 'interest';
      targetValue = String(interests[0] || '').trim();
    }

    const catKey = targetType && targetValue ? `${targetType}:${targetValue.toLowerCase()}` : '';
    const matchedPrompt = promptByLastPostId.get(String(post._id))
      || (catKey ? promptByCategoryKey.get(catKey) : null);

    if (!targetType && matchedPrompt) {
      targetType = matchedPrompt.targetType;
      targetValue = matchedPrompt.targetValue;
    }
    if (!targetType || !targetValue) continue;

    const segAges = Array.isArray(post.targetSegments?.ageGroups) && post.targetSegments.ageGroups.length > 0
      ? post.targetSegments.ageGroups
      : null;
    const ageGroups = normalizeAgeGroups(segAges || matchedPrompt?.ageGroups || ['All']);
    const cityId = post.authorCity ? String(post.authorCity) : '';
    const cityName = cityId ? (cityNameById.get(cityId) || '') : '';
    const { dateStr } = getIstDateTimeParts(post.createdAt || new Date());

    bulkOps.push({
      updateOne: {
        filter: { postId: post._id },
        update: {
          $setOnInsert: {
            promptId: matchedPrompt?._id || null,
            promptCode: matchedPrompt?.promptCode || '',
            targetType,
            targetValue,
            ageGroups,
            contentMode: matchedPrompt?.contentMode || 'Latest Updates',
            cityId,
            cityName,
            postId: post._id,
            status: 'success',
            dateStr,
          },
        },
        upsert: true,
      },
    });
  }

  if (bulkOps.length > 0) {
    await SharePromptRun.bulkWrite(bulkOps, { ordered: false });
  }
}

/**
 * Compute Query Analytics (weekly/monthly successful queries, chart series, detailed run table)
 * plus Category x City (> 100 users) eligibility overview.
 */
async function getSharePromptsAnalytics(filters = {}) {
  const settings = await getSharePromptSettings();
  const senderUser = await findPromptSenderUser(settings.senderMobile);
  await syncLegacyPromptRunsIfEmpty(senderUser);
  const minUsers = settings.minCityUsers || MIN_CITY_CATEGORY_USERS;
  const dateInfo = resolveAnalyticsRange(filters);

  const promptMatch = {};
  const runBaseMatch = {};

  if (filters.targetType === 'interest' || filters.targetType === 'industry') {
    promptMatch.targetType = filters.targetType;
    runBaseMatch.targetType = filters.targetType;
  }
  if (filters.category && String(filters.category).trim()) {
    const catRegex = new RegExp(`^${escapeRegex(String(filters.category).trim())}$`, 'i');
    promptMatch.targetValue = catRegex;
    runBaseMatch.targetValue = catRegex;
  }
  if (filters.ageGroup && String(filters.ageGroup).trim() && filters.ageGroup !== 'All') {
    promptMatch.ageGroups = String(filters.ageGroup).trim();
    runBaseMatch.ageGroups = String(filters.ageGroup).trim();
  }
  if (filters.contentMode && VALID_CONTENT_MODES.includes(filters.contentMode)) {
    promptMatch.contentMode = filters.contentMode;
    runBaseMatch.contentMode = filters.contentMode;
  }

  const runRangeMatch = {
    ...runBaseMatch,
    dateStr: { $gte: dateInfo.from, $lte: dateInfo.to },
  };

  const [
    allPrompts,
    totalPrompts,
    activePrompts,
    filteredRuns,
    weeklySuccessfulQueries,
    monthlySuccessfulQueries,
  ] = await Promise.all([
    SharePrompt.find({})
      .select('promptCode targetType targetValue ageGroups contentMode isActive shareCount lastSharedAt lastRunSummary')
      .sort({ createdAt: -1 })
      .lean(),
    SharePrompt.countDocuments(promptMatch),
    SharePrompt.countDocuments({ ...promptMatch, isActive: true }),
    SharePromptRun.find(runRangeMatch).sort({ dateStr: -1, createdAt: -1 }).lean(),
    SharePromptRun.countDocuments({
      ...runBaseMatch,
      status: 'success',
      dateStr: { $gte: dateInfo.weekStartStr, $lte: dateInfo.todayStr },
    }),
    SharePromptRun.countDocuments({
      ...runBaseMatch,
      status: 'success',
      dateStr: { $gte: dateInfo.monthStartStr, $lte: dateInfo.todayStr },
    }),
  ]);

  const queriesRun = filteredRuns.length;
  const successfulQueries = filteredRuns.filter(r => r.status === 'success').length;
  const successRate = queriesRun > 0
    ? Number(((successfulQueries / queriesRun) * 100).toFixed(1))
    : 0;

  // Group runs by date ascending for bar chart
  const chartMap = new Map();
  const rowMap = new Map();

  for (const run of filteredRuns) {
    const existingChart = chartMap.get(run.dateStr) || {
      dateStr: run.dateStr,
      label: formatReadableDateLabel(run.dateStr),
      queriesRun: 0,
      successfulQueries: 0,
    };
    existingChart.queriesRun += 1;
    if (run.status === 'success') existingChart.successfulQueries += 1;
    chartMap.set(run.dateStr, existingChart);

    const agesArr = Array.isArray(run.ageGroups) && run.ageGroups.length > 0 ? run.ageGroups : ['All'];
    const agesKey = agesArr.join(', ');
    const rowKey = `${run.dateStr}|${run.targetType}|${run.targetValue}|${agesKey}|${run.contentMode || 'Latest Updates'}`;
    const existingRow = rowMap.get(rowKey) || {
      dateStr: run.dateStr,
      dateLabel: formatReadableDateLabel(run.dateStr),
      targetType: run.targetType,
      category: run.targetValue,
      ageGroups: agesArr,
      contentMode: run.contentMode || 'Latest Updates',
      queriesRun: 0,
      successfulQueries: 0,
    };
    existingRow.queriesRun += 1;
    if (run.status === 'success') existingRow.successfulQueries += 1;
    rowMap.set(rowKey, existingRow);
  }

  const chartSeries = Array.from(chartMap.values()).sort((a, b) => a.dateStr.localeCompare(b.dateStr));
  const rows = Array.from(rowMap.values())
    .map(r => ({
      ...r,
      successRate: r.queriesRun > 0 ? Number(((r.successfulQueries / r.queriesRun) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.dateStr.localeCompare(a.dateStr) || b.queriesRun - a.queriesRun);

  // City eligibility breakdown (cached once for all Interest prompts since they share total City user counts)
  const seenCombos = new Set();
  const comboResults = [];
  let cachedInterestCityCounts = null;
  for (const prompt of allPrompts) {
    const key = `${prompt.targetType}:${prompt.targetValue.toLowerCase()}`;
    if (seenCombos.has(key)) continue;
    seenCombos.add(key);

    let cityCounts;
    if (prompt.targetType !== 'industry') {
      if (!cachedInterestCityCounts) {
        cachedInterestCityCounts = await getCityCountsForCategory(prompt.targetType, prompt.targetValue, minUsers);
      }
      cityCounts = cachedInterestCityCounts;
    } else {
      cityCounts = await getCityCountsForCategory(prompt.targetType, prompt.targetValue, minUsers);
    }

    comboResults.push({
      promptCode: prompt.promptCode || '',
      targetType: prompt.targetType,
      postOutputType: prompt.targetType === 'industry' ? 'Jobs' : 'Articles',
      targetValue: prompt.targetValue,
      totalMatchedUsers: cityCounts.reduce((sum, c) => sum + c.userCount, 0),
      eligibleCitiesCount: cityCounts.filter(c => c.isEligible).length,
      cities: cityCounts,
    });
  }

  const categories = Array.from(new Set(allPrompts.map(p => p.targetValue).filter(Boolean))).sort();
  const senderInfo = senderUser
    ? {
        found: true,
        userId: senderUser._id,
        phoneNumber: senderUser.phoneNumber,
        fullName: senderUser.userDetailId?.isBusinessProfile
          ? senderUser.userDetailId?.businessName
          : (senderUser.userDetailId?.fullName || 'Connect User'),
      }
    : {
        found: false,
        userId: null,
        phoneNumber: settings.senderMobile,
        fullName: null,
      };

  return {
    threshold: minUsers,
    appliedRange: {
      range: dateInfo.range,
      from: dateInfo.from,
      to: dateInfo.to,
      weekStart: dateInfo.weekStartStr,
      monthStart: dateInfo.monthStartStr,
      today: dateInfo.todayStr,
    },
    summary: {
      totalPrompts,
      activePrompts,
      queriesRun,
      successfulQueries,
      successRate,
      weeklySuccessfulQueries,
      monthlySuccessfulQueries,
    },
    chartSeries,
    rows,
    combos: comboResults,
    categories,
    settings,
    senderInfo,
  };
}

/**
 * Load previously generated post titles/questions for this (Category x City) combo
 * so the Master Prompt avoids repeating central topics or headlines.
 */
async function getPreviousTopicsForCombo(targetType, targetValue, cityId) {
  const valueRegex = new RegExp(`^${escapeRegex(String(targetValue || '').trim())}$`, 'i');
  const query = {
    postType: 'share',
    ...(targetType === 'industry'
      ? { 'targetSegments.industries': valueRegex }
      : { 'targetSegments.interests': valueRegex }),
  };
  if (cityId && mongoose.Types.ObjectId.isValid(cityId)) {
    query.authorCity = cityId;
  }

  const recentPosts = await Post.find(query)
    .sort({ createdAt: -1 })
    .limit(15)
    .select('question title -_id')
    .lean();

  return Array.from(
    new Set(recentPosts.map(p => (p.question || p.title || '').trim()).filter(Boolean))
  );
}

/**
 * Extract plain message text from OpenAI Responses API output array.
 */
function extractResponsesOutputText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }
  const output = Array.isArray(data?.output) ? data.output : [];
  const chunks = [];
  for (const item of output) {
    if (item?.type === 'message' && Array.isArray(item.content)) {
      for (const block of item.content) {
        if (typeof block?.text === 'string' && block.text.trim()) {
          chunks.push(block.text.trim());
        }
      }
    }
  }
  return chunks.join('\n\n').trim();
}

/**
 * Remove leading/wrapping markdown formatting (*, **, #) and Headline/Title labels
 * so stored post titles remain clean bold headings without literal asterisks.
 */
function stripMarkdownTitleMarkers(text) {
  let cleaned = String(text || '').trim();
  if (!cleaned) return '';
  cleaned = cleaned
    .replace(/^#+\s*/, '')
    .replace(/^(?:\*{1,2})?\s*(?:headline|title)\s*:\s*(?:\*{1,2})?\s*/i, '')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/(^|\s)\*([^*\n]+?)\*(?=\s|$|[.,:;!?])/g, '$1$2')
    .replace(/^\*+|\*+$/g, '')
    .trim();
  return cleaned;
}

/**
 * Split generated Master Prompt article/job roundup into headline (first line) and body.
 */
function splitHeadlineAndBody(rawText, fallbackHeadline) {
  const lines = String(rawText || '').trim().split('\n');
  let headline = '';
  let bodyStartIdx = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    // Skip standalone "Title:" / "Headline:" label lines if the model outputs them on their own line
    if (/^(?:#+\s*)?(?:\*{1,2})?(?:headline|title)\s*:?(?:\*{1,2})?$/i.test(trimmed)) {
      continue;
    }
    headline = stripMarkdownTitleMarkers(trimmed);
    bodyStartIdx = i + 1;
    break;
  }

  const remainingBody = lines.slice(bodyStartIdx).join('\n').trim();
  const cleanFallback = stripMarkdownTitleMarkers(fallbackHeadline);
  if (!remainingBody) {
    return {
      question: cleanFallback,
      content: String(rawText || '').trim(),
    };
  }
  return {
    question: headline || cleanFallback,
    content: remainingBody,
  };
}

function escapeRegexChars(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Detect boilerplate/generic subjects (e.g. "IT Job Opportunities in Chennai",
 * "Job posts in Chennai") or subjects already used for this (Category x City) combo.
 */
function isGenericOrDuplicateSubject(subject, { category = '', city = '', previousTopics = [] } = {}) {
  const clean = stripMarkdownTitleMarkers(subject).toLowerCase().trim();
  if (!clean || clean.length < 10) return true;

  if (Array.isArray(previousTopics)) {
    const isDuplicate = previousTopics.some(
      (prev) => stripMarkdownTitleMarkers(prev).toLowerCase().trim() === clean
    );
    if (isDuplicate) return true;
  }

  const cat = escapeRegexChars(String(category || '').toLowerCase().trim());
  const cty = escapeRegexChars(String(city || '').toLowerCase().trim());
  const genericPatterns = [
    /^(?:verified\s+)?(?:latest\s+)?job\s+(?:posts?|openings?|opportunities?|vacancies)(?:\s+(?:in|for)\s+.+)?$/i,
    /^(?:current\s+updates?|essential\s+guide|recent\s+highlights?)\b/i,
  ];
  if (cat && cty) {
    genericPatterns.push(
      new RegExp(`^(?:verified\\s+)?${cat}\\s+(?:job\\s+)?(?:posts?|jobs?|openings?|opportunities?|vacancies|insights?|updates?|highlights?|guide)(?:\\s+(?:in|for|around)\\s+${cty})?(?:\\s*[:\\-—].*)?$`, 'i'),
      new RegExp(`^${cat}\\s*(?:[:\\-—]|in|for)\\s*${cty}$`, 'i')
    );
  }
  return genericPatterns.some((rx) => rx.test(clean));
}

/**
 * Generate Article (for Interest) or Verified Job Opportunities (for Industry)
 * for a single City using the Connect Master Prompt and OpenAI web search when needed.
 */
async function generatePromptPostContent(prompt, cityInfo) {
  const cityName = typeof cityInfo === 'string' ? cityInfo : (cityInfo?.cityName || '');
  const cityId = typeof cityInfo === 'object' ? cityInfo?.cityId : null;
  const isIndustry = prompt.targetType === 'industry';
  const mode = VALID_CONTENT_MODES.includes(prompt.contentMode) ? prompt.contentMode : 'Latest Updates';
  const normalizedAges = normalizeAgeGroups(prompt.ageGroups);
  const ageLabel = normalizedAges.includes('All') ? 'all age groups' : `ages ${normalizedAges.join(', ')}`;
  const customGuidance = (prompt.content || '').trim();
  const customQuestion = stripMarkdownTitleMarkers(prompt.question || '');

  const apiKey = process.env.OPENAI_API_KEY;
  const enableWebSearch = isIndustry || mode === 'Latest Updates' || mode === 'Mixed';
  const previousTopics = await getPreviousTopicsForCombo(prompt.targetType, prompt.targetValue, cityId);

  const resolveMessageBasedSubject = async (candidate, bodyText) => {
    const cleanCandidate = stripMarkdownTitleMarkers(candidate);
    if (
      cleanCandidate &&
      !isGenericOrDuplicateSubject(cleanCandidate, {
        category: prompt.targetValue,
        city: cityName,
        previousTopics,
      })
    ) {
      return cleanCandidate;
    }
    return await generateShareSubjectFromMessage(bodyText, {
      category: prompt.targetValue,
      city: cityName,
      targetType: prompt.targetType,
      previousTopics,
    });
  };

  if (apiKey && apiKey.startsWith('sk-')) {
    try {
      const masterPromptText = buildConnectMasterPrompt({
        contentType: isIndustry ? 'Industry' : 'Interest',
        category: prompt.targetValue,
        city: cityName,
        ageGroups: normalizedAges,
        contentMode: mode,
        adminNotes: customGuidance,
        previousTopics,
        webSearchEnabled: enableWebSearch,
      });

      const payload = {
        model: process.env.OPENAI_PROMPT_MODEL || 'gpt-4o-mini',
        input: masterPromptText,
      };
      if (enableWebSearch) {
        payload.tools = [{ type: 'web_search' }];
      }

      const response = await axios.post(
        'https://api.openai.com/v1/responses',
        payload,
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 35000,
        }
      );

      const rawText = extractResponsesOutputText(response.data);
      if (rawText) {
        const split = splitHeadlineAndBody(rawText, '');
        const bodyContent = split.content || rawText.trim();
        const subject = await resolveMessageBasedSubject(customQuestion || split.question, bodyContent);
        return {
          question: subject,
          content: bodyContent,
        };
      }
    } catch (err) {
      console.error(`[SharePrompts] OpenAI Master Prompt error (${cityName}):`, err.response?.data?.error?.message || err.message);
    }
  }

  // Fallback template if OpenAI is unavailable or offline
  if (isIndustry) {
    const fallbackContent = customGuidance
      ? `Job opportunities update for ${prompt.targetValue} professionals in ${cityName} (${ageLabel}):\n\n${customGuidance}\n\nPlease verify openings on each employer's official careers page before applying.`
      : `Live web search is unavailable right now to verify current ${prompt.targetValue} vacancies in ${cityName}. Check official employer career portals or share verified openings you know in ${cityName} below.`;
    const fallbackQuestion = await resolveMessageBasedSubject(customQuestion, fallbackContent);
    return { question: fallbackQuestion, content: fallbackContent };
  }

  const articlePrefix = mode === 'Latest Updates'
    ? 'Current updates'
    : mode === 'Evergreen'
      ? 'Essential guide and perspectives'
      : 'Recent highlights and practical takeaways';
  const fallbackContent = customGuidance
    ? `${articlePrefix} on ${prompt.targetValue} for our ${cityName} community:\n\n${customGuidance}\n\nWhat has your experience with ${prompt.targetValue} in ${cityName} been recently?`
    : `${articlePrefix} in ${prompt.targetValue} tailored for members in ${cityName} (${ageLabel}).\n\nWhat trends, tips, or experiences around ${prompt.targetValue} would you recommend to fellow members in ${cityName}?`;
  const fallbackQuestion = await resolveMessageBasedSubject(customQuestion, fallbackContent);
  return { question: fallbackQuestion, content: fallbackContent };
}

/**
 * Publish one Share post for a specific eligible (Prompt x City) combo from the sender user.
 */
async function publishSharePromptForCity(prompt, senderUser, cityInfo, todayStr = formatLocalDateStr()) {
  const normalizedAges = normalizeAgeGroups(prompt.ageGroups);
  const runMeta = {
    promptId: prompt._id,
    promptCode: prompt.promptCode || '',
    targetType: prompt.targetType,
    targetValue: prompt.targetValue,
    ageGroups: normalizedAges,
    contentMode: prompt.contentMode || 'Latest Updates',
    cityId: String(cityInfo.cityId || ''),
    cityName: cityInfo.cityName || '',
    dateStr: todayStr,
  };

  try {
    const targetSegments = {
      postType: 'share',
      getAiResponses: false,
      audienceType: 'specific',
      connections: false,
      city: true,
      industries: prompt.targetType === 'industry' ? [prompt.targetValue] : [],
      interests: prompt.targetType === 'interest' ? [prompt.targetValue] : [],
      ageGroups: normalizedAges.includes('All') ? [] : normalizedAges,
    };

    const generated = await generatePromptPostContent(prompt, cityInfo);
    let resolvedQuestion = generated.question;
    if (!resolvedQuestion && generated.content) {
      try {
        resolvedQuestion = await generateShareSubjectFromMessage(generated.content, {
          category: prompt.targetValue,
          city: cityInfo.cityName,
          targetType: prompt.targetType,
        });
      } catch (err) {
        resolvedQuestion = `${prompt.targetValue} Highlights — ${cityInfo.cityName}`;
      }
    }

    let aiRecommendations = { people: [], businesses: [] };
    try {
      const combined = [resolvedQuestion, generated.content].filter(Boolean).join(' ');
      aiRecommendations = await recommendPeopleAndBusinesses(combined, targetSegments, senderUser._id);
    } catch (err) {
      console.error('[SharePrompts] Recommendation generation error:', err.message);
    }

    const post = await Post.create({
      userId: senderUser._id,
      postType: 'share',
      question: resolvedQuestion,
      title: resolvedQuestion,
      content: generated.content,
      targetSegments,
      authorCity: mongoose.Types.ObjectId.isValid(cityInfo.cityId) ? cityInfo.cityId : null,
      sharePromptId: prompt._id,
      connectionGroupId: null,
      isApproved: true,
      aiAnswer: null,
      aiRecommendations,
    });

    await Promise.all([
      SharePrompt.findByIdAndUpdate(prompt._id, {
        $set: {
          lastSharedAt: new Date(),
          lastSharedDateStr: todayStr,
          lastPostId: post._id,
          [`citySharedDates.${String(cityInfo.cityId)}`]: todayStr,
        },
        $inc: { shareCount: 1 },
      }),
      SharePromptRun.create({
        ...runMeta,
        postId: post._id,
        status: 'success',
      }),
    ]);

    return post;
  } catch (err) {
    await SharePromptRun.create({
      ...runMeta,
      status: 'failed',
      errorMessage: err.message || 'Execution error',
    }).catch(() => {});
    throw err;
  }
}

function partitionCitiesByEligibility(cityCounts, minUsers, metroOnly = false) {
  const eligibleCities = [];
  const skippedCities = [];
  for (const c of cityCounts) {
    const passesCount = c.userCount > minUsers;
    const passesMetro = !metroOnly || c.isMetroCity;
    if (passesCount && passesMetro) {
      eligibleCities.push(c);
    } else {
      skippedCities.push(c);
    }
  }
  return { eligibleCities, skippedCities };
}

function formatSkippedCitiesSummary(prompt, cityCounts, minUsers, metroOnly = false) {
  if (cityCounts.length === 0) {
    return prompt.targetType === 'industry'
      ? `Skipped: No cities with users found for industry "${prompt.targetValue}"`
      : 'Skipped: No cities with users found';
  }
  if (metroOnly && !cityCounts.some(c => c.isMetroCity && c.userCount > minUsers)) {
    return prompt.targetType === 'industry'
      ? `Skipped: No metro city with > ${minUsers} users for industry "${prompt.targetValue}"`
      : `Skipped: No metro city with > ${minUsers} total users`;
  }
  return `Skipped: Highest city (${cityCounts[0].cityName}: ${cityCounts[0].userCount} users) is not > ${minUsers}`;
}

/**
 * Execute a single prompt across all eligible Cities separately (> threshold).
 */
async function executePromptAcrossEligibleCities(prompt, senderUser, { todayStr = formatLocalDateStr(), minUsers = MIN_CITY_CATEGORY_USERS, metroOnly = false, skipAlreadySharedToday = false } = {}) {
  const cityCounts = await getCityCountsForCategory(prompt.targetType, prompt.targetValue, minUsers);
  const { eligibleCities, skippedCities } = partitionCitiesByEligibility(cityCounts, minUsers, metroOnly);

  if (eligibleCities.length === 0) {
    const summary = formatSkippedCitiesSummary(prompt, cityCounts, minUsers, metroOnly);
    await SharePrompt.findByIdAndUpdate(prompt._id, { $set: { lastRunSummary: summary } });
    return { shared: 0, createdPostIds: [], eligibleCities: [], skippedCities, summary };
  }

  const cityMap = prompt.citySharedDates instanceof Map
    ? Object.fromEntries(prompt.citySharedDates)
    : (prompt.citySharedDates || {});

  let shared = 0;
  const createdPostIds = [];
  const postedCityNames = [];

  for (const cityInfo of eligibleCities) {
    const cityKey = String(cityInfo.cityId);
    if (skipAlreadySharedToday && cityMap[cityKey] === todayStr) {
      continue;
    }
    const post = await publishSharePromptForCity(prompt, senderUser, cityInfo, todayStr);
    shared++;
    createdPostIds.push(post._id);
    postedCityNames.push(`${cityInfo.cityName} (${cityInfo.userCount} users)`);
  }

  const summary = shared > 0
    ? `Shared ${shared} post(s) in: ${postedCityNames.join(', ')}`
    : `Skipped: All eligible cities already shared today (${eligibleCities.map(c => c.cityName).join(', ')})`;

  await SharePrompt.findByIdAndUpdate(prompt._id, { $set: { lastRunSummary: summary } });
  return { shared, createdPostIds, eligibleCities, skippedCities, summary };
}

/**
 * Manually trigger one specific Share Prompt across all eligible Cities (> 500 users).
 */
async function shareSinglePromptById(promptId) {
  const prompt = await SharePrompt.findById(promptId);
  if (!prompt) {
    const err = new Error('Share prompt not found');
    err.statusCode = 404;
    throw err;
  }

  const settings = await getSharePromptSettings();
  const senderUser = await findPromptSenderUser(settings.senderMobile);
  if (!senderUser) {
    const err = new Error(`Sender user with mobile "${settings.senderMobile}" was not found`);
    err.statusCode = 404;
    throw err;
  }

  const result = await executePromptAcrossEligibleCities(prompt, senderUser, {
    minUsers: settings.minCityUsers,
    metroOnly: settings.metroOnly,
    skipAlreadySharedToday: false,
  });

  const updatedPrompt = await SharePrompt.findById(prompt._id).lean();
  return {
    ...result,
    prompt: updatedPrompt,
    senderMobile: senderUser.phoneNumber,
  };
}

function isPromptDueNow(prompt, now = new Date()) {
  const ist = getIstDateTimeParts(now);
  if ((prompt.scheduleTime || '09:00') !== ist.timeStr) return false;

  if (prompt.scheduleType === 'daily') return true;

  const days = Array.isArray(prompt.scheduleDays) ? prompt.scheduleDays : [];
  if (prompt.scheduleType === 'weekly') {
    const targetDay = days.length > 0 ? days[0] : 0;
    return ist.dayOfWeek === targetDay;
  }
  if (prompt.scheduleType === 'custom_days') {
    return days.includes(ist.dayOfWeek);
  }
  if (prompt.scheduleType === 'monthly') {
    return ist.dayOfMonth === (Number(prompt.scheduleDayOfMonth) || 1);
  }
  return true;
}

/**
 * Run scheduled daily Share Prompts.
 * Interest prompts publish articles to Cities with > 500 total users;
 * Industry prompts publish jobs to Industry x City combos with > 500 users.
 * Shares at most 1 post per (Category x City) combo per day.
 */
async function runDailySharePrompts({ force = false } = {}) {
  const settings = await getSharePromptSettings();
  if (!force && !settings.isEnabled) {
    return { shared: 0, skippedReason: 'disabled' };
  }

  const now = new Date();
  const ist = getIstDateTimeParts(now);
  const todayStr = ist.dateStr;
  const currentTimeStr = ist.timeStr;

  if (!force) {
    const currentStamp = `${todayStr}_${currentTimeStr}`;
    const lastRunDoc = await Setting.findOne({ key: SHARE_PROMPTS_LAST_RUN_KEY }).lean();
    if (lastRunDoc?.value === currentStamp) {
      return { shared: 0, skippedReason: 'already-ran-this-minute' };
    }
    await Setting.findOneAndUpdate(
      { key: SHARE_PROMPTS_LAST_RUN_KEY },
      { value: currentStamp },
      { upsert: true }
    );
  }

  const activePrompts = await SharePrompt.find({ isActive: true })
    .sort({ lastSharedAt: 1, createdAt: 1 })
    .lean();

  const duePrompts = force ? activePrompts : activePrompts.filter(p => isPromptDueNow(p, now));
  if (duePrompts.length === 0) {
    return { shared: 0, message: 'No active share prompts scheduled right now' };
  }

  const senderUser = await findPromptSenderUser(settings.senderMobile);
  if (!senderUser) {
    const msg = `Sender user with mobile "${settings.senderMobile}" not found`;
    console.warn(`[SharePrompts] ${msg}`);
    if (force) {
      const err = new Error(msg);
      err.statusCode = 404;
      throw err;
    }
    return { shared: 0, error: msg };
  }

  let shared = 0;
  const createdPostIds = [];
  const handledCombosToday = new Set();

  for (const prompt of duePrompts) {
    const cityCounts = await getCityCountsForCategory(prompt.targetType, prompt.targetValue, settings.minCityUsers);
    const { eligibleCities } = partitionCitiesByEligibility(cityCounts, settings.minCityUsers, settings.metroOnly);

    if (eligibleCities.length === 0) {
      const summary = formatSkippedCitiesSummary(prompt, cityCounts, settings.minCityUsers, settings.metroOnly);
      await SharePrompt.findByIdAndUpdate(prompt._id, { $set: { lastRunSummary: summary } });
      continue;
    }

    const cityMap = prompt.citySharedDates instanceof Map
      ? Object.fromEntries(prompt.citySharedDates)
      : (prompt.citySharedDates || {});

    const postedCities = [];
    for (const cityInfo of eligibleCities) {
      const comboKey = `${prompt.targetType}:${prompt.targetValue.toLowerCase()}:${String(cityInfo.cityId)}`;
      if (handledCombosToday.has(comboKey) || cityMap[String(cityInfo.cityId)] === todayStr) {
        continue;
      }

      try {
        const post = await publishSharePromptForCity(prompt, senderUser, cityInfo, todayStr);
        handledCombosToday.add(comboKey);
        shared++;
        createdPostIds.push(post._id);
        postedCities.push(`${cityInfo.cityName} (${cityInfo.userCount})`);
      } catch (err) {
        console.error(`[SharePrompts] Failed publishing prompt ${prompt._id} in ${cityInfo.cityName}:`, err.message);
      }
    }

    if (postedCities.length > 0) {
      await SharePrompt.findByIdAndUpdate(prompt._id, {
        $set: { lastRunSummary: `Shared ${postedCities.length} post(s): ${postedCities.join(', ')}` },
      });
    }
  }

  console.log(`[SharePrompts] Daily run finished: published ${shared} post(s) from ${senderUser.phoneNumber}`);
  return {
    shared,
    createdPostIds,
    message: shared > 0
      ? `Published ${shared} post(s) across eligible Category × City combos (> ${settings.minCityUsers} users)`
      : `0 posts published — no eligible Category × City combos with > ${settings.minCityUsers} users left today`,
  };
}

/**
 * Fetch prompts (with optional filters/pagination), settings, sender status, and summary counts.
 */
async function getSharePromptsOverview({
  targetType = '',
  category = '',
  ageGroup = '',
  contentMode = '',
  status = '',
  search = '',
  page = 1,
  limit = 10,
} = {}) {
  const settings = await getSharePromptSettings();
  const senderUser = await findPromptSenderUser(settings.senderMobile);
  const todayStr = formatLocalDateStr();

  const query = {};
  if (targetType === 'interest' || targetType === 'industry') {
    query.targetType = targetType;
  }
  if (category && category.trim()) {
    query.targetValue = new RegExp(`^${escapeRegex(category.trim())}$`, 'i');
  }
  if (ageGroup && ageGroup.trim()) {
    query.ageGroups = ageGroup.trim();
  }
  if (contentMode && VALID_CONTENT_MODES.includes(contentMode)) {
    query.contentMode = contentMode;
  }
  if (status === 'active') {
    query.isActive = true;
  } else if (status === 'inactive') {
    query.isActive = false;
  }
  if (search && search.trim()) {
    const regex = new RegExp(escapeRegex(search.trim()), 'i');
    query.$or = [
      { promptCode: regex },
      { targetValue: regex },
      { question: regex },
      { content: regex },
    ];
  }

  const parsedPage = Math.max(1, parseInt(page, 10) || 1);
  const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
  const skip = (parsedPage - 1) * parsedLimit;

  const [prompts, totalFiltered, allPromptsStats] = await Promise.all([
    SharePrompt.find(query).sort({ createdAt: -1 }).skip(skip).limit(parsedLimit).lean(),
    SharePrompt.countDocuments(query),
    SharePrompt.find({}).select('isActive lastSharedDateStr shareCount targetType targetValue').lean(),
  ]);

  const categories = Array.from(new Set(allPromptsStats.map(p => p.targetValue).filter(Boolean))).sort();
  const distinctGroups = new Set(
    allPromptsStats
      .filter(p => p.isActive)
      .map(p => `${p.targetType}:${String(p.targetValue || '').toLowerCase()}`)
  );

  const stats = {
    totalPrompts: allPromptsStats.length,
    activePrompts: allPromptsStats.filter(p => p.isActive).length,
    activeGroups: distinctGroups.size,
    sharedToday: allPromptsStats.filter(p => p.lastSharedDateStr === todayStr).length,
    totalShares: allPromptsStats.reduce((sum, p) => sum + (p.shareCount || 0), 0),
  };

  const senderInfo = senderUser
    ? {
        found: true,
        userId: senderUser._id,
        phoneNumber: senderUser.phoneNumber,
        fullName: senderUser.userDetailId?.isBusinessProfile
          ? senderUser.userDetailId?.businessName
          : (senderUser.userDetailId?.fullName || 'Connect User'),
      }
    : {
        found: false,
        userId: null,
        phoneNumber: settings.senderMobile,
        fullName: null,
      };

  return {
    prompts,
    categories,
    masterInterests: Object.keys(CONNECT_INTEREST_INSTRUCTIONS),
    pagination: {
      currentPage: parsedPage,
      totalPages: Math.max(1, Math.ceil(totalFiltered / parsedLimit)),
      totalItems: totalFiltered,
      itemsPerPage: parsedLimit,
    },
    settings,
    senderInfo,
    stats,
  };
}

module.exports = {
  DEFAULT_SHARE_PROMPT_MOBILE,
  MIN_CITY_CATEGORY_USERS,
  ALL_AGE_BRACKETS,
  VALID_CONTENT_MODES,
  normalizeAgeGroups,
  isGenericOrDuplicateSubject,
  generatePromptPostContent,
  generateNextPromptCode,
  getSharePromptSettings,
  updateSharePromptSettings,
  findPromptSenderUser,
  getCityCountsForCategory,
  getSharePromptsAnalytics,
  shareSinglePromptById,
  runDailySharePrompts,
  getSharePromptsOverview,
};
