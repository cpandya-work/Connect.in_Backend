const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');
const { getFeed, getFeedWeb, getBusinessFeed } = require('../services/feed.service');
const { searchProfilesByAskAiQuery } = require('../services/ai.service');
const { autoConnectMatchesForUser } = require('../services/askAiAutoConnect.service');
const User = require('../models/User.model');
const UserDetail = require('../models/UserDetail.model');
const AskAiRequest = require('../models/AskAiRequest.model');

const getFeedCtrl = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('userDetailId');
  if (!user.userDetailId) {
    return res.status(400).json({ success: false, message: 'Complete your profile first' });
  }

  const { cursor, ageMin, ageMax, gender, habits, interests, sports, language, relationship, religion, company, industry, search, latitude, longitude } = req.query;
  const limit = 20;

  // Update user location if provided
  if (latitude && longitude) {
    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);
    
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      await User.findByIdAndUpdate(req.user._id, {
        currentLocation: {
          type: 'Point',
          coordinates: [lng, lat] // [longitude, latitude]
        },
        lastLocationUpdate: new Date()
      });
      user.currentLocation = { type: 'Point', coordinates: [lng, lat] };
    }
  }

  const filters = {
    ageMin: ageMin ? parseInt(ageMin) : null,
    ageMax: ageMax ? parseInt(ageMax) : null,
    gender: gender || null,
    habits: habits ? (Array.isArray(habits) ? habits : habits.split(',').map(h => h.trim())) : null,
    interests: interests ? (Array.isArray(interests) ? interests : interests.split(',').map(i => i.trim())) : null,
    sports: sports ? (Array.isArray(sports) ? sports : sports.split(',').map(s => s.trim())) : null,
    language: language ? (Array.isArray(language) ? language : language.split(',').map(l => l.trim())) : null,
    relationship: relationship ? (Array.isArray(relationship) ? relationship : relationship.split(',').map(r => r.trim())) : null,
    religion: religion ? (Array.isArray(religion) ? religion : religion.split(',').map(r => r.trim())) : null,
    company: company ? (Array.isArray(company) ? company : [company]) : null,
    industry: industry ? (Array.isArray(industry) ? industry : [industry]) : null,
  };

  // Extract city ID - handle both populated and non-populated cases
  let userCityId = user.userDetailId.city;
  if (userCityId && typeof userCityId === 'object' && userCityId._id) {
    // If city is populated, extract the _id
    userCityId = userCityId._id;
  }

  // Only pass userLocation if latitude and longitude are provided
  const userLocation = (latitude && longitude) ? user.currentLocation : null;

  const { profiles, nextCursor } = await getFeed(
    req.user._id,
    user.userDetailId.gender,
    cursor,
    limit,
    filters,
    search,
    userLocation,
    userCityId
  );

  if (profiles.length === 0) {
    return res.status(200).json({
      success:true,
      data:{
        profiles: [],
        nextCursor: null,
      },
      message: 'No profiles found'
    }); // No content
  }

  success(res, { profiles, nextCursor }, 'Feed loaded');
});

const getFeedWebCtrl = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('userDetailId');
  if (!user.userDetailId) {
    return res.status(400).json({ success: false, message: 'Complete your profile first' });
  }

  const { page = 1, limit = 20, seed, ageMin, ageMax, gender, habits, interests, sports, language, relationship, religion, company, industry, search, latitude, longitude, aiMatches } = req.query;
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 20;
  

  // Update user location if provided
  if (latitude && longitude) {
    
    const lat = parseFloat(latitude);
    const lng = parseFloat(longitude);
    
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      await User.findByIdAndUpdate(req.user._id, {
        currentLocation: {
          type: 'Point',
          coordinates: [lng, lat] // [longitude, latitude]
        },
        lastLocationUpdate: new Date()
      });
      user.currentLocation = { type: 'Point', coordinates: [lng, lat] };
    }
  }

  const filters = {
    aiMatches: aiMatches === 'true' || aiMatches === true,
    ageMin: ageMin ? parseInt(ageMin) : null,
    ageMax: ageMax ? parseInt(ageMax) : null,
    gender: gender || null,
    habits: habits ? (Array.isArray(habits) ? habits : habits.split(',').map(h => h.trim())) : null,
    interests: interests ? (Array.isArray(interests) ? interests : interests.split(',').map(i => i.trim())) : null,
    sports: sports ? (Array.isArray(sports) ? sports : sports.split(',').map(s => s.trim())) : null,
    language: language ? (Array.isArray(language) ? language : language.split(',').map(l => l.trim())) : null,
    relationship: relationship ? (Array.isArray(relationship) ? relationship : relationship.split(',').map(r => r.trim())) : null,
    religion: religion ? (Array.isArray(religion) ? religion : religion.split(',').map(r => r.trim())) : null,
    company: company ? (Array.isArray(company) ? company : [company]) : null,
    industry: industry ? (Array.isArray(industry) ? industry : [industry]) : null,
  };

  // Extract city ID - handle both populated and non-populated cases
  let userCityId = user.userDetailId.city;
  if (userCityId && typeof userCityId === 'object' && userCityId._id) {
    // If city is populated, extract the _id
    userCityId = userCityId._id;
  }

  // Only pass userLocation if latitude and longitude are provided
  const userLocation = (latitude && longitude) ? user.currentLocation : null;

  console.log(user.currentLocation,'user.currentLocation');
  
  const { profiles, pagination } = await getFeedWeb(
    req.user._id,
    user.userDetailId.gender,
    pageNum,
    limitNum,
    filters,
    search,
    userLocation,
    userCityId,
    seed
  );

  if (profiles.length === 0) {
    return res.status(200).json({
      success: true,
      data: {
        profiles: [],
        pagination: {
          currentPage: pageNum,
          limit: limitNum,
          totalCount: 0,
          totalPages: 0,
          hasNextPage: false,
          hasPrevPage: false
        }
      },
      message: 'No profiles found'
    });
  }

  success(res, { profiles, pagination }, 'Feed loaded');
});

const getBusinessFeedCtrl = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('userDetailId');
  if (!user.userDetailId) {
    return res.status(400).json({ success: false, message: 'Complete your profile first' });
  }

  const { page = 1, limit = 20, seed, category, search, verifiedOnly, aiMatches } = req.query;
  const pageNum = parseInt(page) || 1;
  const limitNum = parseInt(limit) || 20;

  const filters = {
    aiMatches: aiMatches === 'true' || aiMatches === true,
    category: category || null,
    verifiedOnly: verifiedOnly === 'true' || verifiedOnly === true,
  };

  // Extract city ID
  let userCityId = user.userDetailId.city;
  if (userCityId && typeof userCityId === 'object' && userCityId._id) {
    userCityId = userCityId._id;
  }

  const { profiles, hasMore, nextPage } = await getBusinessFeed(
    req.user._id,
    pageNum,
    limitNum,
    filters,
    search,
    userCityId,
    seed
  );

  success(res, { profiles, hasMore, nextPage }, 'Business feed loaded');
});

/**
 * POST /api/feed/ask-ai
 * Search people & businesses using natural-language Ask AI query (capped to Top 10 each)
 */
const askAiSearchCtrl = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('userDetailId');
  if (!user || !user.userDetailId) {
    return res.status(400).json({ success: false, message: 'Complete your profile first' });
  }

  const trimmedQuery = String(req.body?.query || '').trim();
  const saveHistory = req.body?.saveHistory !== false;

  let userCityId = user.userDetailId.city;
  if (userCityId && typeof userCityId === 'object' && userCityId._id) {
    userCityId = userCityId._id;
  }

  if (!trimmedQuery) {
    const [peopleRes, bizRes] = await Promise.all([
      getFeedWeb(req.user._id, user.userDetailId.gender, 1, 12, { aiMatches: true }, '', null, userCityId),
      getBusinessFeed(req.user._id, 1, 12, { aiMatches: true }, '', userCityId),
    ]);

    return success(res, {
      query: '',
      people: peopleRes.profiles || [],
      businesses: bizRes.profiles || [],
    }, 'Ask AI default matches loaded');
  }

  const loggedInUserDetail = await UserDetail.findById(user.userDetailId._id)
    .populate('city')
    .lean();

  const [peoplePoolRes, bizPoolRes] = await Promise.all([
    getFeedWeb(req.user._id, user.userDetailId.gender, 1, 500, {}, '', null, null),
    getBusinessFeed(req.user._id, 1, 500, {}, '', null),
  ]);

  const [people, businesses] = await Promise.all([
    searchProfilesByAskAiQuery(trimmedQuery, loggedInUserDetail, peoplePoolRes.profiles || [], 12),
    searchProfilesByAskAiQuery(trimmedQuery, loggedInUserDetail, bizPoolRes.profiles || [], 12),
  ]);

  if (saveHistory) {
    const updatePayload = {
      query: trimmedQuery,
      peopleCount: people.length,
      businessesCount: businesses.length,
      updatedAt: new Date(),
    };
    if (req.body?.autoConnect !== undefined) {
      updatePayload.autoConnect = Boolean(req.body.autoConnect);
    }
    await AskAiRequest.findOneAndUpdate(
      { userId: req.user._id, query: trimmedQuery },
      { $set: updatePayload },
      { upsert: true, new: true }
    );
  }

  const savedRule = await AskAiRequest.findOne({ userId: req.user._id, query: trimmedQuery }).lean();
  const isAutoConnectEnabled = req.body?.autoConnect !== undefined
    ? Boolean(req.body.autoConnect)
    : Boolean(savedRule?.autoConnect);

  let autoConnectResult = { connectedIds: [], pendingIds: [], newlyConnectedCount: 0 };
  if (isAutoConnectEnabled && (people.length > 0 || businesses.length > 0)) {
    autoConnectResult = await autoConnectMatchesForUser(req.user._id, [...people, ...businesses]);
    if (autoConnectResult.newlyConnectedCount > 0 && savedRule?._id) {
      await AskAiRequest.updateOne(
        { _id: savedRule._id },
        { $inc: { autoConnectedCount: autoConnectResult.newlyConnectedCount } }
      );
    }
  }

  success(res, {
    query: trimmedQuery,
    people,
    businesses,
    autoConnect: isAutoConnectEnabled,
    ...autoConnectResult,
  }, 'Ask AI matches loaded');
});

/**
 * POST /api/feed/ask-ai/auto-connect
 * Enable or disable Auto Connect for an Ask AI search query and connect current matches if enabled
 */
const toggleAskAiAutoConnectCtrl = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id).populate('userDetailId');
  if (!user || !user.userDetailId) {
    return res.status(400).json({ success: false, message: 'Complete your profile first' });
  }

  const trimmedQuery = String(req.body?.query || '').trim();
  const autoConnect = Boolean(req.body?.autoConnect);

  if (!trimmedQuery) {
    return res.status(400).json({
      success: false,
      message: 'Please enter or select a search query first to enable Auto Connect',
    });
  }

  const updatedRule = await AskAiRequest.findOneAndUpdate(
    { userId: req.user._id, query: trimmedQuery },
    {
      $set: {
        query: trimmedQuery,
        autoConnect,
        updatedAt: new Date(),
      },
    },
    { upsert: true, new: true }
  );

  let autoConnectResult = { connectedIds: [], pendingIds: [], newlyConnectedCount: 0 };

  if (autoConnect) {
    const loggedInUserDetail = await UserDetail.findById(user.userDetailId._id)
      .populate('city')
      .lean();

    const [peoplePoolRes, bizPoolRes] = await Promise.all([
      getFeedWeb(req.user._id, user.userDetailId.gender, 1, 500, {}, '', null, null),
      getBusinessFeed(req.user._id, 1, 500, {}, '', null),
    ]);

    const [people, businesses] = await Promise.all([
      searchProfilesByAskAiQuery(trimmedQuery, loggedInUserDetail, peoplePoolRes.profiles || [], 10),
      searchProfilesByAskAiQuery(trimmedQuery, loggedInUserDetail, bizPoolRes.profiles || [], 10),
    ]);

    autoConnectResult = await autoConnectMatchesForUser(req.user._id, [...people, ...businesses]);

    await AskAiRequest.updateOne(
      { _id: updatedRule._id },
      {
        $set: {
          peopleCount: people.length,
          businessesCount: businesses.length,
        },
        ...(autoConnectResult.newlyConnectedCount > 0
          ? { $inc: { autoConnectedCount: autoConnectResult.newlyConnectedCount } }
          : {}),
      }
    );
  }

  success(res, {
    query: trimmedQuery,
    autoConnect,
    ...autoConnectResult,
  }, autoConnect
    ? `Auto Connect enabled${autoConnectResult.newlyConnectedCount > 0 ? ` — sent ${autoConnectResult.newlyConnectedCount} connection request(s)` : ''}`
    : 'Auto Connect disabled');
});

/**
 * GET /api/feed/ask-ai/recent
 * Get user's recent Ask AI search requests
 */
const getAskAiRecentRequestsCtrl = asyncHandler(async (req, res) => {
  const limitNum = Math.min(parseInt(req.query.limit, 10) || 20, 50);
  const requests = await AskAiRequest.find({ userId: req.user._id })
    .sort({ updatedAt: -1 })
    .limit(limitNum)
    .lean();

  success(res, { requests }, 'Recent Ask AI requests loaded');
});

module.exports = {
  getFeedCtrl,
  getFeedWebCtrl,
  getBusinessFeedCtrl,
  askAiSearchCtrl,
  getAskAiRecentRequestsCtrl,
  toggleAskAiAutoConnectCtrl,
};