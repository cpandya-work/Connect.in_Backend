const mongoose = require("mongoose");
const CityModel = require("../models/City.model");
const CompanyModel = require("../models/Company.model");
const HabitModel = require("../models/Habit.model");
const IndustryModel = require("../models/Industry.model");
const InterestModel = require("../models/Interest.model");
const SkillModel = require("../models/Skill.model");
const CardModel = require("../models/Card.model");
const AuthBannerModel = require("../models/AuthBanner.model");
const SportModel = require("../models/Sport.model");
const PositionModel = require("../models/Position.model");
const SettingModel = require("../models/Setting.model");
const CardClickModel = require("../models/CardClick.model");
const BusinessCategoryModel = require("../models/BusinessCategory.model");
const OfferCategoryModel = require("../models/OfferCategory.model");
const MailQueue = require("../models/MailQueue.model");
const EmailOpen = require("../models/EmailOpen.model");
const EmailClick = require("../models/EmailClick.model");
const { verifyEmailTrackSignature, verifyEmailClickSignature } = require("../services/email.service");
const asyncHandler = require("../utils/asyncHandler");
const { success } = require("../utils/response");

const resolvePositionName = async (position) => {
  if (!position) return "";
  if (/^[0-9a-fA-F]{24}$/.test(position)) {
    const posDoc = await PositionModel.findById(position);
    if (posDoc) {
      return posDoc.name.toLowerCase().trim();
    }
  }
  return position.toLowerCase().trim();
};

const filterEligibleCardsForUser = async (cards, userDetail) => {
  if (!userDetail) return [];

  let userAge = null;
  if (userDetail.dateOfBirth) {
    const birthDate = new Date(userDetail.dateOfBirth);
    const today = new Date();
    userAge = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      userAge--;
    }
  }

  const userCity = userDetail.city?.name?.toLowerCase().trim() || "";
  const userPosition = await resolvePositionName(userDetail.position);

  return cards.filter((card) => {
    if (card.targetAgeMin !== null && card.targetAgeMin !== undefined && card.targetAgeMin > 0) {
      if (userAge === null || userAge < card.targetAgeMin) return false;
    }
    if (card.targetAgeMax !== null && card.targetAgeMax !== undefined && card.targetAgeMax > 0) {
      if (userAge === null || userAge > card.targetAgeMax) return false;
    }

    if (card.targetCities && card.targetCities.length > 0) {
      if (!userCity) return false;
      const normalizedCities = card.targetCities.map(c => c.toLowerCase().trim());
      if (!normalizedCities.includes(userCity)) return false;
    }

    if (card.targetPositions && card.targetPositions.length > 0) {
      if (!userPosition) return false;
      const normalizedPositions = card.targetPositions.map(p => p.toLowerCase().trim());
      if (!normalizedPositions.includes(userPosition)) return false;
    }

    return true;
  });
};


const listCityCtrl = asyncHandler(async (req, res) => {
  const city = await CityModel.find().sort({ isMetro: -1, name: 1 });
  success(res, { city }, 'City list fetched');
});

const listSkillCtrl = asyncHandler(async (req, res) => {
  const skills = await SkillModel.find()
  success(res, { skills }, 'skills list fetched');
});

const listSportCtrl = asyncHandler(async (req, res) => {
  const sports = await SportModel.find({ isActive: true }).sort({ name: 1 });
  success(res, { sports }, 'sports list fetched');
});

const listInterestCtrl = asyncHandler(async (req, res) => {
  const interests = await InterestModel.find()
  success(res, { interests }, 'interests list fetched');
});

const listHabitsCtrl = asyncHandler(async (req, res) => {
  const habits = await HabitModel.find()
  success(res, { habits }, 'habits list fetched');
})

  const listCompaniesCtrl = asyncHandler(async (req, res) => {
    const { industryId } = req.query;
    
    // Build query - filter by industryId if provided
    let query = {};
    if (industryId && industryId.trim()) {
      query.industry = industryId.trim();
    }
    
    const companies = await CompanyModel.find(query)
      .populate({
        path: 'industry',
        select: '_id name description isActive createdAt updatedAt'
      })
      .sort({ name: 1 }); // Sort alphabetically
    
    success(res, { companies }, 'companies list fetched');
  })
  const listIndustriesCtrl = asyncHandler(async (req, res) => {
    const industries = await IndustryModel.find()
    success(res, { industries }, 'industries list fetched');
  })

  const listCardsCtrl = asyncHandler(async (req, res) => {
    const { search, category } = req.query;
    
    // Build query - always filter by isActive: true
    let query = { isActive: true };
    
    // Add search by card name if provided
    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      query.name = searchRegex;
    }

    // Add category filter if provided
    if (category && category.trim() && category !== 'all') {
      query.category = category.trim();
    }
    
    const cards = await CardModel.find(query)
      .sort({ createdAt: -1 }); // Sort by newest first

    // Filter by user eligibility
    const user = await req.user.populate({
      path: 'userDetailId',
      populate: { path: 'city', select: 'name' }
    });
    
    const userDetail = user.userDetailId;
    if (!userDetail) {
      return success(res, { cards: [] }, 'cards list fetched');
    }

    const eligibleCards = await filterEligibleCardsForUser(cards, userDetail);

    // Shuffle the eligible cards randomly using Fisher-Yates algorithm
    for (let i = eligibleCards.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [eligibleCards[i], eligibleCards[j]] = [eligibleCards[j], eligibleCards[i]];
    }

    success(res, { cards: eligibleCards }, 'cards list fetched');
  })

const getPopupOfferCtrl = asyncHandler(async (req, res) => {
  // 1. Check if popup is enabled globally
  const setting = await SettingModel.findOne({ key: 'isPopupEnabled' });
  const isPopupEnabled = setting ? setting.value : true; // default to true
  
  if (!isPopupEnabled) {
    return success(res, { showPopup: false, offer: null }, 'Popup is disabled globally');
  }

  // 2. Fetch user detail
  const user = await req.user.populate({
    path: 'userDetailId',
    populate: { path: 'city', select: 'name' }
  });
  
  const userDetail = user.userDetailId;
  if (!userDetail) {
    return success(res, { showPopup: false, offer: null }, 'User detail not found');
  }

  // 3. Check if user already saw an offer in the last 24 hours for this page via cookies
  const page = req.query.page || 'people'; // default to people
  const cookieName = `lastOfferShownAt_${page}`;
  
  if (req.cookies && req.cookies[cookieName]) {
    const lastShownDate = new Date(req.cookies[cookieName]);
    const diffMs = Date.now() - lastShownDate.getTime();
    const diffHours = diffMs / (1000 * 60 * 60);
    if (diffHours < 24) {
      return success(res, { showPopup: false, offer: null }, `Already shown an offer in the last 24 hours on ${page}`);
    }
  }

  // 4. Find all active offers (cards) with showInPopup enabled
  const cards = await CardModel.find({ isActive: true, showInPopup: { $ne: false } });
  if (cards.length === 0) {
    return success(res, { showPopup: false, offer: null }, 'No active offers available');
  }

  // 5. Filter eligible offers
  const eligibleOffers = await filterEligibleCardsForUser(cards, userDetail);

  if (eligibleOffers.length === 0) {
    return success(res, { showPopup: false, offer: null }, 'No eligible offers found for this user');
  }

  // 6. Filter unseen eligible offers
  const shownIds = userDetail.shownOfferIds || [];
  const shownIdStrings = shownIds.map(id => id.toString());
  
  let unseenOffers = eligibleOffers.filter(offer => !shownIdStrings.includes(offer._id.toString()));
  
  let selectedOffer = null;
  
  if (unseenOffers.length > 0) {
    // Pick a random unseen offer
    const randomIndex = Math.floor(Math.random() * unseenOffers.length);
    selectedOffer = unseenOffers[randomIndex];
    userDetail.shownOfferIds.push(selectedOffer._id);
  } else {
    // All eligible offers have been shown. Reset the cycle.
    userDetail.shownOfferIds = [];
    const randomIndex = Math.floor(Math.random() * eligibleOffers.length);
    selectedOffer = eligibleOffers[randomIndex];
    userDetail.shownOfferIds.push(selectedOffer._id);
  }

  // Update last shown timestamp
  userDetail.lastOfferShownAt = new Date();
  await userDetail.save();

  // Increment view count on the card/offer
  selectedOffer.views = (selectedOffer.views || 0) + 1;
  await selectedOffer.save();

  // Set page-specific cookie for 24 hours
  res.cookie(cookieName, new Date().toISOString(), {
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    httpOnly: false,
    path: '/',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production'
  });

  // Return the selected offer
  return success(res, { showPopup: true, offer: selectedOffer }, 'Eligible offer fetched successfully');
});

/**
 * Get an eligible popup-enabled offer for inline Ask-Share and Profile placements.
 * Supports both authenticated users (targeted by age/city/position) and guests.
 */
const getFeaturedOfferCtrl = asyncHandler(async (req, res) => {
  const cards = await CardModel.find({ isActive: true, showInPopup: { $ne: false } }).lean();
  if (cards.length === 0) {
    return success(res, { offer: null }, 'No active offers available');
  }

  let eligibleOffers = [];
  if (req.user) {
    const user = await req.user.populate({
      path: 'userDetailId',
      populate: { path: 'city', select: 'name' }
    });
    const userDetail = user?.userDetailId;
    if (userDetail) {
      eligibleOffers = await filterEligibleCardsForUser(cards, userDetail);
    }
  } else {
    eligibleOffers = cards.filter((card) => {
      const hasAgeTarget = (card.targetAgeMin !== null && card.targetAgeMin !== undefined && card.targetAgeMin > 0)
        || (card.targetAgeMax !== null && card.targetAgeMax !== undefined && card.targetAgeMax > 0);
      const hasCityTarget = Array.isArray(card.targetCities) && card.targetCities.length > 0;
      const hasPositionTarget = Array.isArray(card.targetPositions) && card.targetPositions.length > 0;
      return !hasAgeTarget && !hasCityTarget && !hasPositionTarget;
    });
    if (eligibleOffers.length === 0) {
      eligibleOffers = cards;
    }
  }

  if (eligibleOffers.length === 0) {
    return success(res, { offer: null }, 'No eligible offers found');
  }

  // Prefer offers that have an ad_image configured; fall back to all eligible popup offers
  const offersWithAdImage = eligibleOffers.filter((offer) => Boolean(offer.ad_image));
  const pool = offersWithAdImage.length > 0 ? offersWithAdImage : eligibleOffers;

  const selectedOffer = pool[Math.floor(Math.random() * pool.length)];

  CardModel.updateOne({ _id: selectedOffer._id }, { $inc: { views: 1 } }).exec().catch(() => {});

  return success(res, { offer: selectedOffer }, 'Featured offer fetched successfully');
});

const clickCardCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const source = req.body?.source === 'ad' ? 'ad' : 'offer';
  const incUpdate = source === 'ad' ? { $inc: { adClicks: 1 } } : { $inc: { clicks: 1 } };

  const card = await CardModel.findByIdAndUpdate(
    id,
    incUpdate,
    { new: true }
  );
  if (!card) {
    return res.status(404).json({ success: false, message: 'Card not found' });
  }

  // Log user click
  if (req.user) {
    await CardClickModel.create({
      cardId: card._id,
      userId: req.user._id,
      source
    });
  }

  return success(res, { clicks: card.clicks, adClicks: card.adClicks || 0 }, 'Card click counted successfully');
});


const listAuthBannersCtrl = asyncHandler(async (req, res) => {
  const { type } = req.query;
  const query = { isActive: true };
  if (type && ['desktop', 'mobile'].includes(type)) {
    query.type = type;
  }
  const banners = await AuthBannerModel.find(query).lean();
  success(res, { banners }, 'auth banners fetched');
});

const listPositionsCtrl = asyncHandler(async (req, res) => {
  const positions = await PositionModel.find({ isActive: true }).sort({ name: 1 });
  success(res, { positions }, 'positions list fetched');
});

const listBusinessCategoriesCtrl = asyncHandler(async (req, res) => {
  const categories = await BusinessCategoryModel.find({ isActive: true }).sort({ name: 1 });
  success(res, { categories }, 'business categories list fetched');
});

const listOfferCategoriesCtrl = asyncHandler(async (req, res) => {
  const categories = await OfferCategoryModel.find({ isActive: true }).sort({ name: 1 });
  success(res, { categories }, 'offer categories list fetched');
});

const TRACKING_PIXEL_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  'base64'
);

const ALLOWED_EMAIL_TRACK_TYPES = new Set([
  'INCOMPLETE_PROFILE',
  'CITY_INDUSTRY_SNAPSHOT',
  'OFFER_OF_THE_DAY',
  'ASK_SHARE',
]);

// Known crawlers, security scanners, CLI clients, and link-preview bots.
// Note: Intentionally excludes "GoogleImageProxy" so Gmail image proxy opens count as real user opens.
const BOT_USER_AGENT_REGEX = /bot|crawler|spider|slurp|headless|phantom|puppeteer|playwright|selenium|curl|wget|python|java\/|okhttp|go-http-client|axios|node-fetch|undici|proofpoint|mimecast|barracuda|symantec|ironport|safelinks|defender|urlscan|virustotal|facebookexternalhit|facebot|twitterbot|linkedinbot|slackbot|whatsapp|telegrambot|discordbot|skypeuripreview|preview/i;

const MIN_OPEN_DELAY_MS = 2000;

/**
 * Determine whether an email tracking pixel request likely came from an automated bot or scanner.
 */
function getBotOpenReason(req, mailRecord, ts) {
  const userAgent = String(req.get('user-agent') || '').trim();
  if (!userAgent) return 'missing-ua';
  if (BOT_USER_AGENT_REGEX.test(userAgent)) return 'bot-ua';

  const purposeHeaders = [
    req.get('purpose'),
    req.get('sec-purpose'),
    req.get('x-purpose'),
    req.get('x-moz'),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (purposeHeaders.includes('prefetch') || purposeHeaders.includes('preview')) {
    return 'prefetch-header';
  }

  // Gmail proxies images via GoogleImageProxy only when rendered in the client,
  // and test emails (no mailRecord) may be opened immediately after sending.
  const isGmailProxy = /googleimageproxy/i.test(userAgent);
  const sentTimestamp = mailRecord?.sentAt
    ? new Date(mailRecord.sentAt).getTime()
    : 0;
  if (!isGmailProxy && sentTimestamp > 0) {
    if (Date.now() - sentTimestamp < MIN_OPEN_DELAY_MS) {
      return 'rapid-scan';
    }
  } else if (!isGmailProxy && !mailRecord && Number.isFinite(Number(ts)) && Number(ts) > 0) {
    // Allow immediate human/test opens except ultra-fast <500ms automated hits
    if (Date.now() - Number(ts) < 500) {
      return 'rapid-scan';
    }
  }

  return null;
}

/**
 * Serve 1x1 transparent GIF pixel and record unique human email opens per user and mailer type.
 */
const trackEmailOpenCtrl = (req, res) => {
  res.set({
    'Content-Type': 'image/gif',
    'Content-Length': TRACKING_PIXEL_GIF.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
    Pragma: 'no-cache',
    Expires: '0',
  });
  res.status(200).end(req.method === 'HEAD' ? undefined : TRACKING_PIXEL_GIF);

  if (req.method !== 'GET') return;

  const query = req.query || {};
  const userId = query.userId || query.uid || '';
  const type = query.type || '';
  const mailId = query.mailId || query.mid || '';
  const ts = query.ts || '';
  const sig = query.sig || '';

  if (
    !userId ||
    !ALLOWED_EMAIL_TRACK_TYPES.has(type) ||
    !mongoose.Types.ObjectId.isValid(userId) ||
    !verifyEmailTrackSignature({ userId, type, mailId, ts, sig })
  ) {
    return;
  }

  setImmediate(async () => {
    try {
      let mailRecord = null;
      if (mailId && mongoose.Types.ObjectId.isValid(mailId)) {
        mailRecord = await MailQueue.findById(mailId).select('sentAt').lean();
      }

      const botReason = getBotOpenReason(req, mailRecord, ts);
      if (botReason) {
        console.log(`[EmailOpen] Ignored (${botReason}) type=${type} userId=${userId} ua=${String(req.get('user-agent') || '').slice(0, 80)}`);
        return;
      }

      const clientIp = (req.headers['x-forwarded-for'] || req.ip || '')
        .toString()
        .split(',')[0]
        .trim();

      const now = new Date();
      const validMailId = mailId && mongoose.Types.ObjectId.isValid(mailId) ? mailId : null;
      await Promise.all([
        EmailOpen.updateOne(
          { userId, type },
          {
            $setOnInsert: {
              userId,
              type,
              mailQueueId: validMailId,
              openedAt: now,
              userAgent: String(req.get('user-agent') || '').slice(0, 500),
              ip: clientIp.slice(0, 100),
            },
          },
          { upsert: true }
        ),
        validMailId
          ? MailQueue.updateOne(
              { _id: validMailId, openedAt: null },
              { $set: { openedAt: now } }
            )
          : Promise.resolve(),
      ]);
      console.log(`[EmailOpen] Tracked type=${type} userId=${userId}`);
    } catch (err) {
      if (err?.code !== 11000) {
        console.error('Error recording email open:', err.message);
      }
    }
  });
};

/**
 * Signed redirect endpoint for email links that records genuine user clicks on MailQueue & EmailClick.
 */
const trackEmailClickCtrl = (req, res) => {
  const query = req.query || {};
  const userId = query.userId || query.uid || '';
  const type = query.type || '';
  const mailId = query.mailId || query.mid || '';
  const ts = query.ts || '';
  const rawUrl = query.url || '';
  const sig = query.sig || '';

  if (
    !ALLOWED_EMAIL_TRACK_TYPES.has(type) ||
    !/^https?:\/\//i.test(rawUrl) ||
    !verifyEmailClickSignature({ userId, type, mailId, ts, url: rawUrl, sig })
  ) {
    return res.status(400).send('Invalid or expired tracking link');
  }

  res.redirect(302, rawUrl);

  setImmediate(async () => {
    try {
      const userAgent = String(req.get('user-agent') || '').trim();
      const purposeHeaders = [req.get('purpose'), req.get('sec-purpose'), req.get('x-purpose'), req.get('x-moz')]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!userAgent || BOT_USER_AGENT_REGEX.test(userAgent) || purposeHeaders.includes('prefetch') || purposeHeaders.includes('preview')) {
        return;
      }

      const clientIp = (req.headers['x-forwarded-for'] || req.ip || '')
        .toString()
        .split(',')[0]
        .trim();
      const validMailId = mailId && mongoose.Types.ObjectId.isValid(mailId) ? mailId : null;
      const validUserId = userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null;
      const now = new Date();

      await Promise.all([
        EmailClick.create({
          userId: validUserId,
          type,
          mailQueueId: validMailId,
          targetUrl: rawUrl.slice(0, 1000),
          clickedAt: now,
          userAgent: userAgent.slice(0, 500),
          ip: clientIp.slice(0, 100),
        }),
        validMailId
          ? MailQueue.updateOne(
              { _id: validMailId },
              { $inc: { clickCount: 1 }, $set: { lastClickedAt: now } }
            )
          : Promise.resolve(),
      ]);
      console.log(`[EmailClick] Tracked type=${type} mailId=${validMailId || '-'} url=${rawUrl.slice(0, 80)}`);
    } catch (err) {
      console.error('Error recording email click:', err.message);
    }
  });
};

module.exports = {
  listCityCtrl,
  listSkillCtrl,
  listInterestCtrl,
  listHabitsCtrl,
  listCompaniesCtrl,
  listIndustriesCtrl,
  listCardsCtrl,
  listAuthBannersCtrl,
  listSportCtrl,
  listPositionsCtrl,
  getPopupOfferCtrl,
  getFeaturedOfferCtrl,
  clickCardCtrl,
  listBusinessCategoriesCtrl,
  listOfferCategoriesCtrl,
  trackEmailOpenCtrl,
  trackEmailClickCtrl,
};
