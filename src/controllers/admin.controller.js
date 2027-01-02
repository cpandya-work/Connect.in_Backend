const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');
const { isWithinDaytimeSendWindow } = require('../services/scheduler.service');

const ensureBroadcastDaytimeWindow = (res) => {
  if (!isWithinDaytimeSendWindow()) {
    res.status(400).json({
      success: false,
      message: 'Scheduled mailers and broadcast notifications only send between 8:00 AM and 11:00 PM IST. Nothing sends between 11:00 PM and 8:00 AM IST.',
    });
    return false;
  }
  return true;
};
const {
  getPositionsList,
  getPositionById,
  createPosition,
  updatePosition,
  deletePosition,
  getTrafficSourcesStats,
  getTrafficSourceTrend,
  assignTrafficSourceToUser,
  assignTrafficSourceByPhone,
  getUsersList,
  getSkillsList,
  createSkill,
  updateSkill,
  deleteSkill,
  getSkillById,
  getSportsList,
  createSport,
  updateSport,
  deleteSport,
  getSportById,
  getInterestsList,
  createInterest,
  updateInterest,
  deleteInterest,
  getInterestById,
  getCitiesList,
  createCity,
  updateCity,
  deleteCity,
  getCityById,
  getHabitsList,
  createHabit,
  updateHabit,
  deleteHabit,
  getHabitById,
  getCompaniesList,
  createCompany,
  updateCompany,
  deleteCompany,
  getCompanyById,
  getIndustriesList,
  createIndustry,
  updateIndustry,
  deleteIndustry,
  getIndustryById,
  getCardsList,
  createCard,
  updateCard,
  deleteCard,
  getCardById,
  getAuthBanners,
  createAuthBanner,
  deleteAuthBanner,
  toggleAuthBanner,
  broadcastOfferEmail,
  getIncompleteProfileUsersCount,
  getIncompleteProfileUsers,
  getUsersCountByRegistration,
  getUsersByRegistration,
  getEmailUsersCountByRegistration,
  getEmailUsersByRegistration,
  getUnverifiedEmailUsersCountByRegistration,
  getUnverifiedEmailUsersByRegistration,
  getCompletedProfileUsers,
  getDashboardStats,
  getStatsTrend,
  getBusinessDocumentInfo,
  approveBusiness,
  rejectBusiness,
  unverifyBouncedEmails,
  updateLastActiveFromOpens,
  getStageIncompleteUserMobiles,
  getStageIncompleteCounts,
  getIncompleteProfileEmailCount,
  getIncompleteProfileEmailUsers,
  getCompletedProfileEmailCount,
  getCompletedProfileEmailUsers,
} = require('../services/admin.service');
const { createSkillSchema, updateSkillSchema } = require('../validators/skill.validator');
const { createPositionSchema, updatePositionSchema } = require('../validators/position.validator');
const { createSportSchema, updateSportSchema } = require('../validators/sport.validator');
const { createInterestSchema, updateInterestSchema } = require('../validators/interest.validator');
const { createCitySchema, updateCitySchema } = require('../validators/city.validator');
const { createHabitSchema, updateHabitSchema } = require('../validators/habit.validator');
const { createCompanySchema, updateCompanySchema } = require('../validators/company.validator');
const { createIndustrySchema, updateIndustrySchema } = require('../validators/industry.validator');
const { createCardSchema, updateCardSchema } = require('../validators/card.validator');
const {
  broadcastNotificationSchema,
  generalSmsBroadcastSchema,
  targetedEmailBroadcastSchema,
  testScheduledMailerSchema
} = require('../validators/broadcast.validator');
const { sendBroadcastNotification } = require('../services/notification.service');
// const { sendBulkSms } = require('../services/sms.service');
const { sendBulkHtmlEmail } = require('../services/email.service');
const Setting = require('../models/Setting.model');
const CardClick = require('../models/CardClick.model');
const Card = require('../models/Card.model');
const UserDetail = require('../models/UserDetail.model');
const Post = require('../models/Post.model');
const City = require('../models/City.model');
const mongoose = require('mongoose');
const { findPromptSenderUser } = require('../services/sharePrompt.service');

const TEST_MAILER_REFERENCE_MOBILE = process.env.TEST_MAILER_MOBILE || '9884196886';

/**
 * Resolve all matching City ObjectIds (case-insensitive) for the test mailer's reference user
 * (9884196886), falling back only to the recipient's own registered city if needed.
 */
async function resolveTestMailerCity(recipientUserDetail) {
  const refUser = await findPromptSenderUser(TEST_MAILER_REFERENCE_MOBILE);
  const rawCity = refUser?.userDetailId?.city || recipientUserDetail?.city || null;
  if (!rawCity) {
    return { cityIds: [], cityName: '', usedReferenceMobile: false };
  }

  const rawId = rawCity._id || rawCity;
  if (!mongoose.Types.ObjectId.isValid(rawId)) {
    return { cityIds: [], cityName: '', usedReferenceMobile: false };
  }

  const cityDoc = typeof rawCity === 'object' && rawCity.name
    ? rawCity
    : await City.findById(rawId).select('name').lean();

  const idMap = new Map([[String(rawId), new mongoose.Types.ObjectId(rawId)]]);
  const cityName = cityDoc?.name || '';
  if (cityName) {
    const escaped = String(cityName).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matchingCities = await City.find({ name: new RegExp(`^${escaped}$`, 'i') })
      .select('_id')
      .lean();
    for (const c of matchingCities) {
      if (c?._id) idMap.set(String(c._id), new mongoose.Types.ObjectId(c._id));
    }
  }

  return {
    cityIds: Array.from(idMap.values()),
    cityName: cityName || 'your registered city',
    usedReferenceMobile: Boolean(refUser?.userDetailId?.city),
  };
}

const getPopupSettingCtrl = asyncHandler(async (req, res) => {
  const setting = await Setting.findOne({ key: 'isPopupEnabled' });
  const isPopupEnabled = setting ? setting.value : true; // default to true
  success(res, { isPopupEnabled }, 'Popup setting retrieved successfully');
});

const updatePopupSettingCtrl = asyncHandler(async (req, res) => {
  const { isPopupEnabled } = req.body;
  if (isPopupEnabled === undefined) {
    return res.status(400).json({ success: false, message: 'isPopupEnabled is required' });
  }
  const setting = await Setting.findOneAndUpdate(
    { key: 'isPopupEnabled' },
    { value: !!isPopupEnabled },
    { new: true, upsert: true }
  );
  success(res, { isPopupEnabled: setting.value }, 'Popup setting updated successfully');
});

/**
 * Get paginated list of users with search
 * Query params: page, limit, search
 */
const getUsersListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, city, industry, interest, religion, isBusiness } = req.query;

  const result = await getUsersList({
    page,
    limit,
    search,
    city,
    industry,
    interest,
    religion,
    isBusiness,
  });

  success(res, result, 'Users retrieved successfully');
});

/**
 * Download a business's uploaded verification document
 */
const downloadBusinessDocumentCtrl = asyncHandler(async (req, res) => {
  const path = require('path');
  const fs = require('fs');
  const { id } = req.params;

  let documentInfo;
  try {
    documentInfo = await getBusinessDocumentInfo(id);
  } catch (err) {
    return res.status(404).json({ success: false, message: err.message });
  }

  const absolutePath = path.join(__dirname, '../..', documentInfo.filePath);
  if (!fs.existsSync(absolutePath)) {
    return res.status(404).json({ success: false, message: 'Document file not found on server' });
  }

  const ext = path.extname(absolutePath);
  const safeName = documentInfo.businessName.replace(/[^a-zA-Z0-9-_]/g, '_');
  res.download(absolutePath, `${safeName}-document${ext}`);
});

/**
 * Approve a pending business's verification document — marks it Verified
 */
const approveBusinessCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  try {
    const detail = await approveBusiness(id);
    success(res, { business: detail }, 'Business approved and verified successfully');
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * Reject a business's verification document
 */
const rejectBusinessCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { reason } = req.body;
  try {
    const detail = await rejectBusiness(id, reason);
    success(res, { business: detail }, 'Business rejected');
  } catch (err) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * Admin edits a business's name
 */
const updateBusinessNameCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { businessName } = req.body;

  if (!businessName || !businessName.trim()) {
    return res.status(400).json({ success: false, message: 'Business name is required' });
  }

  const User = require('../models/User.model');
  const user = await User.findById(id).populate('userDetailId');
  if (!user || !user.userDetailId) {
    return res.status(404).json({ success: false, message: 'Business not found' });
  }
  if (!user.userDetailId.isBusinessProfile) {
    return res.status(400).json({ success: false, message: 'This user is not a business profile' });
  }

  user.userDetailId.businessName = businessName.trim();
  await user.userDetailId.save();

  success(res, { businessName: user.userDetailId.businessName }, 'Business name updated successfully');
});

/**
 * Get paginated list of skills with search
 * Query params: page, limit, search, isActive
 */
const getSkillsListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getSkillsList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Skills retrieved successfully');
});

/**
 * Get a single skill by ID
 */
const getSkillByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const skill = await getSkillById(id);
  success(res, { skill }, 'Skill retrieved successfully');
});

/**
 * Create a new skill
 */
const createSkillCtrl = asyncHandler(async (req, res) => {
  const { error } = createSkillSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const skill = await createSkill(req.body);
  success(res, { skill }, 'Skill created successfully');
});

/**
 * Update a skill by ID
 */
const updateSkillCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateSkillSchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const skill = await updateSkill(id, req.body);
  success(res, { skill }, 'Skill updated successfully');
});

/**
 * Delete a skill by ID
 */
const deleteSkillCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteSkill(id);
  success(res, null, 'Skill deleted successfully');
});

/**
 * Get paginated list of interests with search
 * Query params: page, limit, search, isActive
 */
const getInterestsListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getInterestsList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Interests retrieved successfully');
});

/**
 * Get a single interest by ID
 */
const getInterestByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const interest = await getInterestById(id);
  success(res, { interest }, 'Interest retrieved successfully');
});

/**
 * Create a new interest
 */
const createInterestCtrl = asyncHandler(async (req, res) => {
  console.log(req.body, 'body');

  const { error } = createInterestSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const interest = await createInterest(req.body);
  success(res, { interest }, 'Interest created successfully');
});

/**
 * Update an interest by ID
 */
const updateInterestCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateInterestSchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const interest = await updateInterest(id, req.body);
  success(res, { interest }, 'Interest updated successfully');
});

/**
 * Delete an interest by ID
 */
const deleteInterestCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteInterest(id);
  success(res, null, 'Interest deleted successfully');
});

/**
 * Get paginated list of cities with search
 * Query params: page, limit, search, isActive
 */
const getCitiesListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getCitiesList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Cities retrieved successfully');
});

/**
 * Get a single city by ID
 */
const getCityByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const city = await getCityById(id);
  success(res, { city }, 'City retrieved successfully');
});

/**
 * Create a new city
 */
const createCityCtrl = asyncHandler(async (req, res) => {
  const { error } = createCitySchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const city = await createCity(req.body);
  success(res, { city }, 'City created successfully');
});

/**
 * Update a city by ID
 */
const updateCityCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateCitySchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const city = await updateCity(id, req.body);
  success(res, { city }, 'City updated successfully');
});

/**
 * Delete a city by ID
 */
const deleteCityCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteCity(id);
  success(res, null, 'City deleted successfully');
});

/**
 * Get paginated list of habits with search
 * Query params: page, limit, search, isActive
 */
const getHabitsListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getHabitsList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Habits retrieved successfully');
});

/**
 * Get a single habit by ID
 */
const getHabitByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const habit = await getHabitById(id);
  success(res, { habit }, 'Habit retrieved successfully');
});

/**
 * Create a new habit
 */
const createHabitCtrl = asyncHandler(async (req, res) => {
  const { error } = createHabitSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const habit = await createHabit(req.body);
  success(res, { habit }, 'Habit created successfully');
});

/**
 * Update a habit by ID
 */
const updateHabitCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateHabitSchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const habit = await updateHabit(id, req.body);
  success(res, { habit }, 'Habit updated successfully');
});

/**
 * Delete a habit by ID
 */
const deleteHabitCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteHabit(id);
  success(res, null, 'Habit deleted successfully');
});

/**
 * Get paginated list of companies with search
 * Query params: page, limit, search, isActive, industry (for filtering)
 * Note: Industry data is always populated and included in the response for each company
 */
const getCompaniesListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive, industry } = req.query;

  const result = await getCompaniesList({
    page,
    limit,
    search,
    isActive,
    industry,
  });

  // Industry is automatically populated in the service layer
  success(res, result, 'Companies retrieved successfully');
});

/**
 * Get a single company by ID
 */
const getCompanyByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const company = await getCompanyById(id);
  success(res, { company }, 'Company retrieved successfully');
});

/**
 * Create a new company
 */
const createCompanyCtrl = asyncHandler(async (req, res) => {
  const { error } = createCompanySchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const company = await createCompany(req.body);
  success(res, { company }, 'Company created successfully');
});

/**
 * Update a company by ID
 */
const updateCompanyCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateCompanySchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const company = await updateCompany(id, req.body);
  success(res, { company }, 'Company updated successfully');
});

/**
 * Delete a company by ID
 */
const deleteCompanyCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteCompany(id);
  success(res, null, 'Company deleted successfully');
});

/**
 * Get paginated list of industries with search
 * Query params: page, limit, search, isActive
 */
const getIndustriesListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getIndustriesList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Industries retrieved successfully');
});

/**
 * Get a single industry by ID
 */
const getIndustryByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const industry = await getIndustryById(id);
  success(res, { industry }, 'Industry retrieved successfully');
});

/**
 * Create a new industry
 */
const createIndustryCtrl = asyncHandler(async (req, res) => {
  const { error } = createIndustrySchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const industry = await createIndustry(req.body);
  success(res, { industry }, 'Industry created successfully');
});

/**
 * Update an industry by ID
 */
const updateIndustryCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateIndustrySchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const industry = await updateIndustry(id, req.body);
  success(res, { industry }, 'Industry updated successfully');
});

/**
 * Delete an industry by ID
 */
const deleteIndustryCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteIndustry(id);
  success(res, null, 'Industry deleted successfully');
});

/**
 * Get paginated list of cards with search
 * Query params: page, limit, search, isActive
 */
const getCardsListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive, category } = req.query;

  const result = await getCardsList({
    page,
    limit,
    search,
    isActive,
    category,
  });

  success(res, result, 'Cards retrieved successfully');
});

/**
 * Get a single card by ID
 */
const getCardByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const card = await getCardById(id);
  success(res, { card }, 'Card retrieved successfully');
});

/**
 * Parse array field from form-data (can be JSON string, comma-separated, or array)
 * Used for features, eligibles, etc.
 */
const parseArrayField = (field) => {
  if (!field) return [];
  if (Array.isArray(field)) return field;
  if (typeof field === 'string') {
    // Try to parse as JSON first
    try {
      const parsed = JSON.parse(field);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // If not JSON, try comma-separated values
      if (field.includes(',')) {
        return field.split(',').map(f => f.trim()).filter(f => f.length > 0);
      }
      // Single value
      return [field.trim()].filter(f => f.length > 0);
    }
  }
  return [];
};

/**
 * Create a new card
 * Requires image upload - image is uploaded to Cloudinary and URL is saved automatically
 */
const createCardCtrl = asyncHandler(async (req, res) => {
  const logoFile = req.files && req.files['logo_image'] ? req.files['logo_image'][0] : null;
  const offerFile = req.files && req.files['offer_image'] ? req.files['offer_image'][0] : null;
  const adFile = req.files && req.files['ad_image'] ? req.files['ad_image'][0] : null;

  // Image file is required for card creation
  if (!logoFile || !logoFile.path) {
    return res.status(400).json({
      success: false,
      message: 'Logo image is required. Please upload an image file.'
    });
  }

  // Parse features and eligibles from form-data (checking both array format and plain formats)
  const features = parseArrayField(req.body.features || req.body['features[]']);
  const eligibles = parseArrayField(req.body.eligibles || req.body['eligibles[]']);
  const targetCities = parseArrayField(req.body.targetCities || req.body['targetCities[]']);
  const targetPositions = parseArrayField(req.body.targetPositions || req.body['targetPositions[]']);

  // Use the Cloudinary URL from the uploaded file
  const cardData = {
    ...req.body,
    logo_image: logoFile.path, // Cloudinary URL
    offer_image: offerFile ? offerFile.path : null, // Cloudinary URL
    ad_image: adFile ? adFile.path : null, // Cloudinary URL
    features: features, // Parsed array
    eligibles: eligibles, // Parsed array
    targetCities: targetCities,
    targetPositions: targetPositions,
    targetAgeMin: req.body.targetAgeMin !== undefined && req.body.targetAgeMin !== '' && req.body.targetAgeMin !== 'null' ? parseInt(req.body.targetAgeMin, 10) : null,
    targetAgeMax: req.body.targetAgeMax !== undefined && req.body.targetAgeMax !== '' && req.body.targetAgeMax !== 'null' ? parseInt(req.body.targetAgeMax, 10) : null,
  };

  const { error } = createCardSchema.validate(cardData);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const card = await createCard(cardData);
  success(res, { card }, 'Card created successfully');
});

/**
 * Update a card by ID
 * Supports both direct image upload and URL update
 */
const updateCardCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;

  // If file is uploaded, use file path; otherwise use logo_image/offer_image from body
  const updateData = { ...req.body };
  const logoFile = req.files && req.files['logo_image'] ? req.files['logo_image'][0] : null;
  const offerFile = req.files && req.files['offer_image'] ? req.files['offer_image'][0] : null;
  const adFile = req.files && req.files['ad_image'] ? req.files['ad_image'][0] : null;

  if (logoFile && logoFile.path) {
    updateData.logo_image = logoFile.path;
  }
  if (offerFile && offerFile.path) {
    updateData.offer_image = offerFile.path;
  }
  if (adFile && adFile.path) {
    updateData.ad_image = adFile.path;
  }

  // Parse array fields if provided
  updateData.features = parseArrayField(updateData.features || updateData['features[]']);
  updateData.eligibles = parseArrayField(updateData.eligibles || updateData['eligibles[]']);
  updateData.targetCities = parseArrayField(updateData.targetCities || updateData['targetCities[]']);
  updateData.targetPositions = parseArrayField(updateData.targetPositions || updateData['targetPositions[]']);

  if (updateData.targetAgeMin !== undefined) {
    updateData.targetAgeMin = updateData.targetAgeMin !== '' && updateData.targetAgeMin !== 'null' && updateData.targetAgeMin !== null ? parseInt(updateData.targetAgeMin, 10) : null;
  }
  if (updateData.targetAgeMax !== undefined) {
    updateData.targetAgeMax = updateData.targetAgeMax !== '' && updateData.targetAgeMax !== 'null' && updateData.targetAgeMax !== null ? parseInt(updateData.targetAgeMax, 10) : null;
  }

  const { error } = updateCardSchema.validate(updateData);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const card = await updateCard(id, updateData, req.files);
  success(res, { card }, 'Card updated successfully');
});

/**
 * Delete a card by ID
 */
const deleteCardCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteCard(id);
  success(res, null, 'Card deleted successfully');
});

/**
 * Get all users who clicked on a specific card
 */
const getCardClicksCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { days, source } = req.query;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid Card ID' });
  }

  const card = await Card.findById(id);
  if (!card) {
    return res.status(404).json({ success: false, message: 'Card not found' });
  }

  const matchQuery = { cardId: new mongoose.Types.ObjectId(id) };
  if (source === 'ad') {
    matchQuery.source = 'ad';
  } else if (source === 'offer') {
    matchQuery.source = { $ne: 'ad' };
  }
  if (days && days !== 'all') {
    const numDays = parseInt(days, 10);
    if (!isNaN(numDays)) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - numDays);
      matchQuery.createdAt = { $gte: cutoffDate };
    }
  }

  const clicks = await CardClick.aggregate([
    { $match: matchQuery },
    {
      $group: {
        _id: "$userId",
        clickCount: { $sum: 1 },
        lastClickedAt: { $max: "$createdAt" }
      }
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user"
      }
    },
    { $unwind: "$user" },
    {
      $lookup: {
        from: "userdetails",
        localField: "user.userDetailId",
        foreignField: "_id",
        as: "userDetail"
      }
    },
    { $unwind: { path: "$userDetail", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 1,
        clickCount: 1,
        lastClickedAt: 1,
        mobile: "$user.phoneNumber",
        email: "$userDetail.email",
        fullName: "$userDetail.fullName"
      }
    },
    { $sort: { clickCount: -1 } }
  ]);

  success(res, { card, clicks }, 'Card clicks retrieved successfully');
});

/**
 * Send an email broadcast to all users who clicked on a card
 */
const broadcastCardMailerCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { id } = req.params;
  const { subject, htmlContent, days } = req.body;

  if (!subject || !htmlContent) {
    return res.status(400).json({ success: false, message: 'Subject and content are required' });
  }

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid Card ID' });
  }

  const card = await Card.findById(id);
  if (!card) {
    return res.status(404).json({ success: false, message: 'Card not found' });
  }

  const matchQuery = { cardId: new mongoose.Types.ObjectId(id) };
  if (days && days !== 'all') {
    const numDays = parseInt(days, 10);
    if (!isNaN(numDays)) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - numDays);
      matchQuery.createdAt = { $gte: cutoffDate };
    }
  }

  // Find all unique users who clicked this card
  const clicks = await CardClick.aggregate([
    { $match: matchQuery },
    {
      $group: {
        _id: "$userId"
      }
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user"
      }
    },
    { $unwind: "$user" },
    {
      $lookup: {
        from: "userdetails",
        localField: "user.userDetailId",
        foreignField: "_id",
        as: "userDetail"
      }
    },
    { $unwind: { path: "$userDetail", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        email: "$userDetail.email",
        fullName: "$userDetail.fullName",
        isEmailVerified: "$userDetail.isEmailVerified"
      }
    }
  ]);

  // Filter out any entries without verified emails
  const recipients = clicks
    .filter(c => !!c.email && c.isEmailVerified === true)
    .map(c => ({
      email: c.email,
      fullName: c.fullName
    }));

  if (recipients.length === 0) {
    return res.status(400).json({ success: false, message: 'No users with emails found who clicked this offer' });
  }

  // Send bulk emails using the helper function
  const result = await sendBulkHtmlEmail(recipients, subject, htmlContent);

  success(res, { sent: result.sent, skipped: result.skipped }, 'Broadcast mailer sent successfully');
});

/**
 * Get count of unique users who clicked on any card in the last N days
 */
const broadcastAllCardsMailerCountCtrl = asyncHandler(async (req, res) => {
  const { days = 15 } = req.query;
  const matchQuery = {};
  const numDays = parseInt(days, 10);
  if (!isNaN(numDays)) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - numDays);
    matchQuery.createdAt = { $gte: cutoffDate };
  }

  const clicks = await CardClick.aggregate([
    { $match: matchQuery },
    {
      $group: {
        _id: "$userId"
      }
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user"
      }
    },
    { $unwind: "$user" },
    {
      $lookup: {
        from: "userdetails",
        localField: "user.userDetailId",
        foreignField: "_id",
        as: "userDetail"
      }
    },
    { $unwind: { path: "$userDetail", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        email: "$userDetail.email",
        isEmailVerified: "$userDetail.isEmailVerified"
      }
    }
  ]);

  const count = clicks.filter(c => !!c.email && c.isEmailVerified === true).length;
  success(res, { count }, 'Targeted clickers count retrieved successfully');
});

/**
 * Send bulk email to all users who clicked on any card in the last N days
 */
const broadcastAllCardsMailerCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { subject, htmlContent, days = 15 } = req.body;

  if (!subject || !htmlContent) {
    return res.status(400).json({ success: false, message: 'Subject and content are required' });
  }

  const matchQuery = {};
  const numDays = parseInt(days, 10);
  if (!isNaN(numDays)) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - numDays);
    matchQuery.createdAt = { $gte: cutoffDate };
  }

  // Find all unique users who clicked any card
  const clicks = await CardClick.aggregate([
    { $match: matchQuery },
    {
      $group: {
        _id: "$userId"
      }
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user"
      }
    },
    { $unwind: "$user" },
    {
      $lookup: {
        from: "userdetails",
        localField: "user.userDetailId",
        foreignField: "_id",
        as: "userDetail"
      }
    },
    { $unwind: { path: "$userDetail", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        email: "$userDetail.email",
        fullName: "$userDetail.fullName",
        isEmailVerified: "$userDetail.isEmailVerified"
      }
    }
  ]);

  // Filter out any entries without verified emails
  const recipients = clicks
    .filter(c => !!c.email && c.isEmailVerified === true)
    .map(c => ({
      email: c.email,
      fullName: c.fullName
    }));

  if (recipients.length === 0) {
    return res.status(400).json({ success: false, message: 'No users with emails found who clicked any offer' });
  }

  // Send bulk emails using the helper function
  const result = await sendBulkHtmlEmail(recipients, subject, htmlContent);

  success(res, { sent: result.sent, skipped: result.skipped }, 'Broadcast mailer sent successfully');
});

/**
 * Send an SMS broadcast to all users who clicked on a card (DLT Template)
 */
const broadcastCardSmsCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { id } = req.params;
  const { days } = req.body;

  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ success: false, message: 'Invalid Card ID' });
  }

  const card = await Card.findById(id);
  if (!card) {
    return res.status(404).json({ success: false, message: 'Card not found' });
  }

  const matchQuery = { cardId: new mongoose.Types.ObjectId(id) };
  if (days && days !== 'all') {
    const numDays = parseInt(days, 10);
    if (!isNaN(numDays)) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - numDays);
      matchQuery.createdAt = { $gte: cutoffDate };
    }
  }

  // Find all unique users who clicked this card
  const clicks = await CardClick.aggregate([
    { $match: matchQuery },
    {
      $group: {
        _id: "$userId"
      }
    },
    {
      $lookup: {
        from: "users",
        localField: "_id",
        foreignField: "_id",
        as: "user"
      }
    },
    { $unwind: "$user" },
    {
      $lookup: {
        from: "userdetails",
        localField: "user.userDetailId",
        foreignField: "_id",
        as: "userDetail"
      }
    },
    { $unwind: { path: "$userDetail", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        phoneNumber: "$user.phoneNumber",
        fullName: "$userDetail.fullName"
      }
    }
  ]);

  // Filter out any entries without phone numbers
  const recipients = clicks
    .map(c => ({
      phoneNumber: c.phoneNumber,
      fullName: c.fullName || 'User'
    }))
    .filter(r => !!r.phoneNumber);

  if (recipients.length === 0) {
    return res.status(400).json({ success: false, message: 'No users with phone numbers found who clicked this offer' });
  }

  const { sendCardOfferBulkSms } = require('../services/sms.service');

  // Trigger broadcast in background
  setImmediate(() => {
    sendCardOfferBulkSms(recipients, card.name, card._id).catch(err => {
      console.error('Error in sendCardOfferBulkSms:', err);
    });
  });

  success(res, { sent: recipients.length }, `SMS broadcast initiated to ${recipients.length} users`);
});

/**
 * Get all auth banners (admin)
 */
const getAuthBannersCtrl = asyncHandler(async (req, res) => {
  const banners = await getAuthBanners();
  success(res, { banners }, 'Auth banners retrieved successfully');
});

/**
 * Upload a new auth banner
 * Expects multipart/form-data with fields: image (file), type (desktop|mobile)
 */
const createAuthBannerCtrl = asyncHandler(async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ success: false, message: 'Image file is required' });
  }
  const { type } = req.body;
  if (!type || !['desktop', 'mobile', 'business_desktop', 'business_mobile'].includes(type)) {
    return res.status(400).json({ success: false, message: 'type must be "desktop", "mobile", "business_desktop", or "business_mobile"' });
  }

  const imageUrl = req.file.path;
  const cloudinaryPublicId = req.file.filename;
  const width = req.file.width || null;
  const height = req.file.height || null;

  const banner = await createAuthBanner({ imageUrl, cloudinaryPublicId, type, width, height });
  success(res, { banner }, 'Auth banner uploaded successfully');
});

/**
 * Delete an auth banner by ID (also removes from Cloudinary)
 */
const deleteAuthBannerCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteAuthBanner(id);
  success(res, null, 'Auth banner deleted successfully');
});

/**
 * Toggle isActive status of an auth banner
 */
const toggleAuthBannerCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const banner = await toggleAuthBanner(id);
  success(res, { banner }, 'Auth banner status updated');
});

/**
 * Send broadcast offer email to all users who have an email address
 * Body: { title, description }
 */
const broadcastOfferEmailCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { title, description, imageUrl, offerUrl, days = 'all', useTemplate = true, minAge = '', maxAge = '' } = req.body;
  if (!title || !description) {
    return res.status(400).json({ success: false, message: 'title and description are required' });
  }
  const shouldUseTemplate = useTemplate !== false && useTemplate !== 'false';
  await saveBroadcastMailerSection('offerEmail', {
    title: String(title).trim(),
    description: String(description).trim(),
    days,
    minAge: minAge || '',
    maxAge: maxAge || '',
    useTemplate: shouldUseTemplate,
  });
  const result = await broadcastOfferEmail(title, description, imageUrl, offerUrl, days, shouldUseTemplate, minAge, maxAge);
  success(res, result, `Offer email sent to ${result.sent} users`);
});

/**
 * Send push notification to all users (broadcast)
 * Requires title and description
 */
const sendBroadcastNotificationCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { error } = broadcastNotificationSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const { title, description } = req.body;

  const result = await sendBroadcastNotification(title, description);

  success(res, result, 'Broadcast notification sent successfully');
});

const VALID_INCOMPLETE_SMS_STAGES = ['otp_verified', 'email_verified', 'basic_profile', 'incomplete_profile'];

/**
 * Get count of users with incomplete profiles
 * Query: days (7, 15, 30, 45, all), stage (email_verified, basic_profile, incomplete_profile)
 */
const getIncompleteProfileCountCtrl = asyncHandler(async (req, res) => {
  const { days = 'all', stage = 'incomplete_profile' } = req.query;
  const resolvedStage = VALID_INCOMPLETE_SMS_STAGES.includes(stage) ? stage : 'incomplete_profile';
  const count = await getIncompleteProfileUsersCount(days, resolvedStage);
  success(res, { count }, 'Incomplete profile count retrieved');
});

/**
 * Download CSV of users with incomplete profiles
 * Query: days (7, 15, 30, 45, all), stage (email_verified, basic_profile, incomplete_profile)
 */
const downloadIncompleteProfilesCSVCtrl = asyncHandler(async (req, res) => {
  const { days = 'all', stage = 'incomplete_profile' } = req.query;
  const resolvedStage = VALID_INCOMPLETE_SMS_STAGES.includes(stage) ? stage : 'incomplete_profile';
  const users = await getIncompleteProfileUsers(days, resolvedStage);

  const csvRows = ['mobile,name'];
  for (const user of users) {
    const mobile = String(user.phoneNumber || '').trim();
    const name = user.fullName || 'User';

    const escapedMobile = `"${mobile.replace(/"/g, '""')}"`;
    const escapedName = `"${name.replace(/"/g, '""')}"`;

    csvRows.push(`${escapedMobile},${escapedName}`);
  }
  const csvContent = csvRows.join('\n');

  const filename = `incomplete_profiles_${days}_${new Date().toISOString().split('T')[0]}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200).send('\uFEFF' + csvContent);
});

/**
 * Download CSV of users with completed profiles (mobile, name, email) based on registration duration
 * Query: days (7, 15, 30, 45, all)
 */
const downloadCompletedProfilesCSVCtrl = asyncHandler(async (req, res) => {
  const { days = 'all' } = req.query;
  const users = await getCompletedProfileUsers(days);

  const csvRows = ['mobile,name,email'];
  for (const user of users) {
    const mobile = String(user.phoneNumber || '').trim();
    const name = user.fullName || 'User';
    const email = user.email || '';

    const escapedMobile = `"${mobile.replace(/"/g, '""')}"`;
    const escapedName = `"${name.replace(/"/g, '""')}"`;
    const escapedEmail = `"${email.replace(/"/g, '""')}"`;

    csvRows.push(`${escapedMobile},${escapedName},${escapedEmail}`);
  }
  const csvContent = csvRows.join('\n');

  const filename = `completed_profiles_${days}_${new Date().toISOString().split('T')[0]}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200).send('\uFEFF' + csvContent);
});

/**
 * Download CSV containing mobile numbers and names for a registration funnel stage.
 * Stages:
 *  - 'otp': Step 1 - All users who completed OTP signup
 *  - 'email': Step 2 - Users who have NOT completed email verification
 *  - 'email_verified': Just Done Email Verification (verified email, pending Basic Profile)
 *  - 'basic': Step 3 - Users who have NOT completed basic profile
 *  - 'full': Step 4 - Users who have NOT completed full profile
 *
 * Query params:
 *  - stage: 'otp' | 'email' | 'email_verified' | 'basic' | 'full' (required)
 *  - days: 'all' | '7' | '15' | '30' | '45' (optional)
 *  - date: YYYY-MM-DD (optional)
 *  - passcode: Security passcode ('8282')
 */
const downloadStageIncompleteProfilesCSVCtrl = asyncHandler(async (req, res) => {
  const { stage, days = 'all', date, passcode } = req.query;

  // Verify security passcode (8282)
  const incomingPasscode = passcode || req.headers['x-passcode'];
  if (String(incomingPasscode || '').trim() !== '8282') {
    return res.status(403).json({ success: false, message: 'Invalid security passcode! Please enter the correct passcode.' });
  }

  if (!stage || !['otp', 'email', 'email_verified', 'basic', 'full'].includes(stage)) {
    return res.status(400).json({ success: false, message: "Valid stage is required ('otp', 'email', 'email_verified', 'basic', or 'full')" });
  }

  const records = await getStageIncompleteUserMobiles(stage, { days, date });

  const csvRows = ['mobile,name'];
  for (const item of records) {
    const mobile = typeof item === 'object' ? item.mobile : item;
    const name = (typeof item === 'object' ? item.name : '') || '';
    const escapedMobile = `"${String(mobile).replace(/"/g, '""')}"`;
    const escapedName = `"${String(name).replace(/"/g, '""')}"`;
    csvRows.push(`${escapedMobile},${escapedName}`);
  }
  const csvContent = csvRows.join('\n');

  const labelSuffix = date ? date : (days === 'all' ? 'all_time' : `${days}_days`);
  const filename =
    stage === 'otp'
      ? `otp_done_${labelSuffix}.csv`
      : stage === 'email_verified'
        ? `email_verified_pending_basic_${labelSuffix}.csv`
        : stage === 'full'
          ? `completed_profile_done_${labelSuffix}.csv`
          : `incomplete_${stage}_stage_${labelSuffix}.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.status(200).send('\uFEFF' + csvContent);
});

/**
 * Send SMS to users with incomplete profiles
 * Body: { days, stage }
 */
const sendIncompleteProfileSmsCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { days = 'all', stage = 'incomplete_profile' } = req.body;
  const resolvedStage = VALID_INCOMPLETE_SMS_STAGES.includes(stage) ? stage : 'incomplete_profile';

  const users = await getIncompleteProfileUsers(days, resolvedStage);

  if (users.length === 0) {
    return res.status(200).json({ success: true, message: 'No users found matching the criteria' });
  }

  const { sendIncompleteProfileBulkSms } = require('../services/sms.service');

  // Trigger broadcast in background
  setImmediate(() => {
    sendIncompleteProfileBulkSms(users).catch(err => {
      console.error('Error in sendIncompleteProfileBulkSms:', err);
    });
  });

  success(res, { sent: users.length }, `SMS broadcast initiated to ${users.length} users`);
});

/**
 * Get count of all users filtered by registration duration
 * Query: days (7, 15, 30, 45, all)
 */
const getGeneralUserCountCtrl = asyncHandler(async (req, res) => {
  const { days = 'all', minAge = '', maxAge = '' } = req.query;
  const count = await getUsersCountByRegistration(days, minAge, maxAge);
  success(res, { count }, 'User count retrieved');
});

/**
 * Send SMS to all users filtered by registration duration
 * Body: { days, message, templateId, minAge, maxAge }
 */
const sendGeneralSmsBroadcastCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { error } = generalSmsBroadcastSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const { days = 'all', message, templateId, minAge = '', maxAge = '' } = req.body;

  const users = await getUsersByRegistration(days, minAge, maxAge);

  if (users.length === 0) {
    return res.status(200).json({ success: true, message: 'No users found matching the criteria' });
  }

  const { sendBulkSms } = require('../services/sms.service');

  // Trigger broadcast in background
  setImmediate(() => {
    sendBulkSms(users, message, templateId).catch(err => {
      console.error('Error in sendBulkSms:', err);
    });
  });

  success(res, { sent: users.length }, `SMS broadcast initiated to ${users.length} users`);
});

/**
 * Get count of users with email address filtered by registration duration
 * Query: days (7, 15, 30, 45, all), minAge, maxAge
 */
const getTargetedEmailUserCountCtrl = asyncHandler(async (req, res) => {
  const { days = 'all', minAge = '', maxAge = '' } = req.query;
  const count = await getEmailUsersCountByRegistration(days, minAge, maxAge);
  success(res, { count }, 'Targeted email user count retrieved');
});

/**
 * Send targeted HTML email to users filtered by registration duration
 * Body: { days, subject, htmlContent }
 */
const sendTargetedEmailBroadcastCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { error } = targetedEmailBroadcastSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const { days = 'all', subject, htmlContent } = req.body;

  const recipients = await getEmailUsersByRegistration(days);

  if (recipients.length === 0) {
    return res.status(200).json({ success: true, message: 'No users found matching the criteria' });
  }

  // Trigger email broadcast
  const result = await sendBulkHtmlEmail(recipients, subject, htmlContent);

  success(res, result, `Email broadcast initiated to ${result.sent} users`);
});

/**
 * Send test targeted HTML email to a single test email
 * Body: { email, subject, htmlContent }
 */
const sendTestTargetedEmailCtrl = asyncHandler(async (req, res) => {
  const { email, subject, htmlContent } = req.body;
  if (!email || !email.trim()) return res.status(400).json({ success: false, message: 'Test email address is required' });
  if (!subject || !subject.trim()) return res.status(400).json({ success: false, message: 'Subject is required' });
  if (!htmlContent || !htmlContent.trim()) return res.status(400).json({ success: false, message: 'HTML content is required' });

  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  const { sendEmail, baseTemplate } = require('../services/email.service');
  const personalizedHtml = htmlContent.replace(/\{\{\s*name\s*\}\}/gi, 'Test User');
  const finalHtml = (personalizedHtml.includes('<!DOCTYPE') || personalizedHtml.includes('<html'))
    ? personalizedHtml
    : baseTemplate(personalizedHtml);
  await sendEmail(email.trim(), subject.trim(), finalHtml);
  success(res, {}, `Test email sent successfully to ${email}`);
});

/**
 * Get count of users with unverified email addresses filtered by registration duration
 * Query: days (7, 15, 30, 45, all)
 */
const getVerificationEmailUserCountCtrl = asyncHandler(async (req, res) => {
  const { days = 'all' } = req.query;
  const count = await getUnverifiedEmailUsersCountByRegistration(days);
  success(res, { count }, 'Verification email user count retrieved');
});

/**
 * Send verification emails to unverified users filtered by registration duration
 * Body: { days }
 */
const sendVerificationEmailBroadcastCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { days = 'all' } = req.body;
  const recipients = await getUnverifiedEmailUsersByRegistration(days);

  if (recipients.length === 0) {
    return res.status(200).json({ success: true, message: 'No unverified users found matching the criteria' });
  }

  const { sendVerificationEmail } = require('../services/email.service');
  const UserDetail = require('../models/UserDetail.model');
  const crypto = require('crypto');
  const backendUrl = process.env.BACKEND_URL || 'https://api.connect.in';

  // Trigger broadcast in background
  setImmediate(async () => {
    for (const recipient of recipients) {
      try {
        let token = recipient.emailVerificationToken;
        if (!token && recipient.userDetailId) {
          token = crypto.randomBytes(32).toString('hex');
          await UserDetail.findByIdAndUpdate(recipient.userDetailId, { emailVerificationToken: token });
        }
        if (token) {
          const verificationUrl = `${backendUrl}/api/auth/verify-email?token=${token}`;
          await sendVerificationEmail(recipient.email, recipient.fullName, verificationUrl);
        }
      } catch (err) {
        console.error(`[Verification Email Broadcast] Error sending to ${recipient.email}:`, err);
      }
    }
  });

  success(res, { sent: recipients.length }, `Verification email broadcast initiated to ${recipients.length} users`);
});

/**
 * Send test verification email to a single test email
 * Body: { email }
 */
const sendTestVerificationEmailCtrl = asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email || !email.trim()) return res.status(400).json({ success: false, message: 'Test email address is required' });

  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  const { sendVerificationEmail } = require('../services/email.service');
  const backendUrl = process.env.BACKEND_URL || 'https://api.connect.in';
  const testVerificationUrl = `${backendUrl}/api/auth/verify-email?token=test-verification-token`;

  await sendVerificationEmail(email.trim(), 'Test User', testVerificationUrl);
  success(res, {}, `Test verification email sent successfully to ${email}`);
});

/**
 * Send test broadcast offer email to a single test email
 * Body: { email, title, description }
 */
const sendTestOfferEmailCtrl = asyncHandler(async (req, res) => {
  const { email, title, description, useTemplate = true } = req.body;
  if (!email || !email.trim()) return res.status(400).json({ success: false, message: 'Test email address is required' });
  if (!title || !title.trim()) return res.status(400).json({ success: false, message: 'Title is required' });
  if (!description || !description.trim()) return res.status(400).json({ success: false, message: 'Description is required' });

  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  const shouldUseTemplate = useTemplate !== false && useTemplate !== 'false';
  await saveBroadcastMailerSection('offerEmail', {
    title: title.trim(),
    description: description.trim(),
    useTemplate: shouldUseTemplate,
  });
  const { sendBroadcastOfferEmail } = require('../services/email.service');
  const result = await sendBroadcastOfferEmail([email.trim()], title.trim(), description.trim(), null, null, shouldUseTemplate);
  success(res, result, `Test offer email sent successfully to ${email}`);
});

/**
 * Send test general SMS to a single test phone number
 * Body: { phoneNumber, message, templateId }
 */
const sendTestGeneralSmsCtrl = asyncHandler(async (req, res) => {
  const { phoneNumber, message, templateId } = req.body;
  if (!phoneNumber || !phoneNumber.trim()) return res.status(400).json({ success: false, message: 'Test phone number is required' });
  if (!message?.trim() && !templateId?.trim()) return res.status(400).json({ success: false, message: 'Message or Template ID is required' });

  const { sendBulkSms } = require('../services/sms.service');
  const result = await sendBulkSms([{ phoneNumber: phoneNumber.trim(), fullName: 'Test User' }], message ? message.trim() : '', templateId ? templateId.trim() : '');
  if (result.errors > 0 && result.sent === 0) {
    return res.status(400).json({ success: false, message: 'Failed to send test SMS. Check phone number and SMS configuration.' });
  }
  success(res, result, `Test SMS sent successfully to ${phoneNumber}`);
});

/**
 * Send test incomplete profile SMS to a single test phone number
 * Body: { phoneNumber }
 */
const sendTestIncompleteSmsCtrl = asyncHandler(async (req, res) => {
  const { phoneNumber } = req.body;
  if (!phoneNumber || !phoneNumber.trim()) return res.status(400).json({ success: false, message: 'Test phone number is required' });

  const { sendIncompleteProfileBulkSms } = require('../services/sms.service');
  const result = await sendIncompleteProfileBulkSms([{ phoneNumber: phoneNumber.trim() }]);
  if (result.errors > 0 && result.sent === 0) {
    return res.status(400).json({ success: false, message: 'Failed to send test SMS. Check phone number and SMS configuration.' });
  }
  success(res, result, `Test SMS sent successfully to ${phoneNumber}`);
});

const VALID_INCOMPLETE_EMAIL_STAGES = ['email_verified', 'basic_profile', 'incomplete_profile'];

/**
 * Get count of users matching an incomplete profile email stage & activity window
 * Query: stage ('email_verified' | 'basic_profile' | 'incomplete_profile'), days ('7' | '15' | '30' | '45' | 'all')
 */
const BROADCAST_MAILER_SETTINGS_KEY = 'broadcast_mailer_settings';

async function saveBroadcastMailerSection(sectionPath, data) {
  const existing = await Setting.findOne({ key: BROADCAST_MAILER_SETTINGS_KEY }).lean();
  const value = existing?.value && typeof existing.value === 'object' ? { ...existing.value } : {};
  const parts = sectionPath.split('.');
  let cursor = value;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    cursor[k] = cursor[k] && typeof cursor[k] === 'object' ? { ...cursor[k] } : {};
    cursor = cursor[k];
  }
  const lastKey = parts[parts.length - 1];
  cursor[lastKey] = {
    ...(cursor[lastKey] && typeof cursor[lastKey] === 'object' ? cursor[lastKey] : {}),
    ...data,
  };
  await Setting.findOneAndUpdate(
    { key: BROADCAST_MAILER_SETTINGS_KEY },
    { $set: { value } },
    { upsert: true, new: true }
  );
  return value;
}

const getBroadcastMailerSettingsCtrl = asyncHandler(async (req, res) => {
  const doc = await Setting.findOne({ key: BROADCAST_MAILER_SETTINGS_KEY }).lean();
  success(res, { settings: doc?.value || {} }, 'Broadcast mailer settings retrieved');
});

function normalizeSchedulePayload(schedule = {}) {
  const daysOfWeek = Array.isArray(schedule.daysOfWeek)
    ? schedule.daysOfWeek.map((d) => Number(d)).filter((d) => d >= 0 && d <= 6)
    : [];
  const sendTime = typeof schedule.sendTime === 'string' && /^\d{2}:\d{2}$/.test(schedule.sendTime)
    ? schedule.sendTime
    : '10:00';
  const isEnabled = schedule.isEnabled !== undefined ? Boolean(schedule.isEnabled) : true;
  return { isEnabled, daysOfWeek, sendTime };
}

const saveIncompleteProfileScheduleCtrl = asyncHandler(async (req, res) => {
  const { stage = 'incomplete_profile', days = 'all', subject = '', htmlContent = '', schedule = {} } = req.body || {};
  if (!VALID_INCOMPLETE_EMAIL_STAGES.includes(stage)) {
    return res.status(400).json({ success: false, message: 'Invalid stage parameter' });
  }

  const updated = await saveBroadcastMailerSection(`incompleteProfile.${stage}`, {
    days,
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
    schedule: normalizeSchedulePayload(schedule),
  });

  success(res, { settings: updated }, `Schedule saved for ${stage}`);
});

const saveCompletedProfileScheduleCtrl = asyncHandler(async (req, res) => {
  const { days = 'all', subject = '', htmlContent = '', schedule = {} } = req.body || {};

  const updated = await saveBroadcastMailerSection('completedProfile', {
    days,
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
    schedule: normalizeSchedulePayload(schedule),
  });

  success(res, { settings: updated }, 'Schedule saved for completed profile mailer');
});

const saveAskSharePromptScheduleCtrl = asyncHandler(async (req, res) => {
  const { days = 'all', subject = '', htmlContent = '', schedule = {} } = req.body || {};

  const updated = await saveBroadcastMailerSection('completedProfileAskShare', {
    days,
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
    schedule: normalizeSchedulePayload(schedule),
  });

  success(res, { settings: updated }, 'Schedule saved for Ask & Share prompt mailer');
});

const saveIncompleteProfileSmsScheduleCtrl = asyncHandler(async (req, res) => {
  const { stage = 'incomplete_profile', days = 'all', schedule = {} } = req.body || {};
  if (!VALID_INCOMPLETE_SMS_STAGES.includes(stage)) {
    return res.status(400).json({ success: false, message: 'Invalid stage parameter' });
  }

  const updated = await saveBroadcastMailerSection(`incompleteProfileSms.${stage}`, {
    days,
    schedule: normalizeSchedulePayload(schedule),
  });

  success(res, { settings: updated }, `Notification schedule saved for ${stage}`);
});

const getIncompleteProfileEmailCountCtrl = asyncHandler(async (req, res) => {
  const { stage = 'incomplete_profile', days = 'all' } = req.query;
  if (!VALID_INCOMPLETE_EMAIL_STAGES.includes(stage)) {
    return res.status(400).json({ success: false, message: 'Invalid stage parameter' });
  }
  const count = await getIncompleteProfileEmailCount(stage, days);
  success(res, { count }, 'Incomplete profile email user count retrieved');
});

/**
 * Broadcast stage-specific incomplete profile email
 * Body: { stage, days, subject, htmlContent }
 */
const sendIncompleteProfileEmailBroadcastCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { stage = 'incomplete_profile', days = 'all', subject = '', htmlContent = '' } = req.body;
  if (!VALID_INCOMPLETE_EMAIL_STAGES.includes(stage)) {
    return res.status(400).json({ success: false, message: 'Invalid stage parameter' });
  }
  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  await saveBroadcastMailerSection(`incompleteProfile.${stage}`, {
    days,
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
  });

  const recipients = await getIncompleteProfileEmailUsers(stage, days);
  if (recipients.length === 0) {
    return res.status(200).json({ success: true, data: { sent: 0, skipped: 0 }, message: 'No users found matching the selected stage' });
  }

  const { sendIncompleteProfileStageEmails } = require('../services/email.service');
  const result = await sendIncompleteProfileStageEmails(recipients, stage, subject, htmlContent);
  success(res, result, `Email broadcast sent to ${result.sent} user${result.sent !== 1 ? 's' : ''}`);
});

/**
 * Send test stage-specific incomplete profile email
 * Body: { email, stage, subject, htmlContent }
 */
const sendTestIncompleteProfileEmailCtrl = asyncHandler(async (req, res) => {
  const { email, stage = 'incomplete_profile', subject = '', htmlContent = '' } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Test email address is required' });
  }
  if (!VALID_INCOMPLETE_EMAIL_STAGES.includes(stage)) {
    return res.status(400).json({ success: false, message: 'Invalid stage parameter' });
  }
  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  await saveBroadcastMailerSection(`incompleteProfile.${stage}`, {
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
  });

  const {
    sendEmail,
    renderIncompleteProfileStageEmailHtml,
    INCOMPLETE_PROFILE_STAGE_TEMPLATES,
    replaceNamePlaceholders
  } = require('../services/email.service');

  const cfg = INCOMPLETE_PROFILE_STAGE_TEMPLATES[stage] || INCOMPLETE_PROFILE_STAGE_TEMPLATES.incomplete_profile;
  const resolvedSubject = replaceNamePlaceholders((subject && subject.trim()) ? subject.trim() : cfg.subject, 'Test User');
  const html = renderIncompleteProfileStageEmailHtml(stage, 'Test User', htmlContent);

  await sendEmail(email.trim(), resolvedSubject, html);
  success(res, {}, `Test email sent successfully to ${email}`);
});

/**
 * Get count of users with completed profiles and verified email
 * Query: days (7, 15, 30, 45, all)
 */
const getCompletedProfileEmailCountCtrl = asyncHandler(async (req, res) => {
  const { days = 'all' } = req.query;
  const count = await getCompletedProfileEmailCount(days);
  success(res, { count }, 'Completed profile email user count retrieved');
});

/**
 * Broadcast email to users with completed profiles only
 * Body: { days, subject, htmlContent }
 */
const sendCompletedProfileEmailBroadcastCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { days = 'all', subject = '', htmlContent = '' } = req.body;
  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  await saveBroadcastMailerSection('completedProfile', {
    days,
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
  });

  const recipients = await getCompletedProfileEmailUsers(days);
  if (recipients.length === 0) {
    return res.status(200).json({ success: true, data: { sent: 0, skipped: 0 }, message: 'No completed profile users found matching the criteria' });
  }

  const { sendCompletedProfileEmails } = require('../services/email.service');
  const result = await sendCompletedProfileEmails(recipients, subject, htmlContent);
  success(res, result, `Email broadcast sent to ${result.sent} user${result.sent !== 1 ? 's' : ''}`);
});

/**
 * Send test email for Completed Profiles template
 * Body: { email, subject, htmlContent }
 */
const sendTestCompletedProfileEmailCtrl = asyncHandler(async (req, res) => {
  const { email, subject = '', htmlContent = '' } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Test email address is required' });
  }
  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  await saveBroadcastMailerSection('completedProfile', {
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
  });

  const {
    sendEmail,
    renderCompletedProfileEmailHtml,
    AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT,
    replaceNamePlaceholders,
  } = require('../services/email.service');

  const resolvedSubject = replaceNamePlaceholders(
    (subject && subject.trim()) ? subject.trim() : AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT.subject,
    'Test User'
  );
  const html = renderCompletedProfileEmailHtml('Test User', htmlContent);

  await sendEmail(email.trim(), resolvedSubject, html);
  success(res, {}, `Test email sent successfully to ${email}`);
});

/**
 * Broadcast email to Completed Profile users (Ask & Share Prompt template)
 * Body: { days, subject, htmlContent }
 */
const sendAskSharePromptEmailBroadcastCtrl = asyncHandler(async (req, res) => {
  if (!ensureBroadcastDaytimeWindow(res)) return;
  const { days = 'all', subject = '', htmlContent = '' } = req.body;
  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  await saveBroadcastMailerSection('completedProfileAskShare', {
    days,
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
  });

  const recipients = await getCompletedProfileEmailUsers(days);
  if (recipients.length === 0) {
    return res.status(200).json({ success: true, data: { sent: 0, skipped: 0 }, message: 'No completed profile users found matching the criteria' });
  }

  const { sendAskSharePromptEmails } = require('../services/email.service');
  const result = await sendAskSharePromptEmails(recipients, subject, htmlContent);
  success(res, result, `Ask & Share prompt broadcast sent to ${result.sent} user${result.sent !== 1 ? 's' : ''}`);
});

/**
 * Send test email for Ask & Share Prompt template
 * Body: { email, subject, htmlContent }
 */
const sendTestAskSharePromptEmailCtrl = asyncHandler(async (req, res) => {
  const { email, subject = '', htmlContent = '' } = req.body;
  if (!email || !email.trim()) {
    return res.status(400).json({ success: false, message: 'Test email address is required' });
  }
  if (!process.env.SMTP_HOST) {
    return res.status(400).json({ success: false, message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.' });
  }

  await saveBroadcastMailerSection('completedProfileAskShare', {
    ...(subject && subject.trim() ? { subject: subject.trim() } : {}),
    ...(htmlContent && htmlContent.trim() ? { htmlContent: htmlContent.trim() } : {}),
  });

  const {
    sendEmail,
    renderAskSharePromptEmailHtml,
    ASK_SHARE_COMPLETED_PROFILE_DEFAULT,
    replaceNamePlaceholders,
  } = require('../services/email.service');

  const resolvedSubject = replaceNamePlaceholders(
    (subject && subject.trim()) ? subject.trim() : ASK_SHARE_COMPLETED_PROFILE_DEFAULT.subject,
    'Test User'
  );
  const html = renderAskSharePromptEmailHtml('Test User', htmlContent);

  await sendEmail(email.trim(), resolvedSubject, html);
  success(res, {}, `Test email sent successfully to ${email}`);
});

/**
 * Get core platform metrics snapshot for Admin Dashboard
 */
const getDashboardStatsCtrl = asyncHandler(async (req, res) => {
  const stats = await getDashboardStats();
  success(res, stats, 'Dashboard stats retrieved successfully');
});

const getTrafficSourcesStatsCtrl = asyncHandler(async (req, res) => {
  const { days = '7' } = req.query;
  const stats = await getTrafficSourcesStats({ days });
  success(res, stats, 'Traffic source stats retrieved successfully');
});

const getTrafficSourceTrendCtrl = asyncHandler(async (req, res) => {
  const { source, days = 7 } = req.query;
  const trend = await getTrafficSourceTrend(source, days);
  success(res, { trend }, 'Traffic source trend retrieved successfully');
});

const assignTrafficSourceCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { trafficSource } = req.body || {};
  const updated = await assignTrafficSourceToUser(id, trafficSource);
  success(res, {
    userId: updated._id,
    assignedTrafficSource: updated.assignedTrafficSource,
  }, updated.assignedTrafficSource
    ? `Traffic source "${updated.assignedTrafficSource}" assigned successfully`
    : 'Assigned traffic source removed successfully');
});

const assignTrafficSourceByPhoneCtrl = asyncHandler(async (req, res) => {
  const { phoneNumber, trafficSource } = req.body || {};
  const result = await assignTrafficSourceByPhone(phoneNumber, trafficSource);
  success(res, result, result.assignedTrafficSource
    ? `Traffic source "${result.assignedTrafficSource}" assigned to ${result.name}`
    : 'Assigned traffic source removed');
});

const getStatsTrendCtrl = asyncHandler(async (req, res) => {
  const { statId } = req.query;
  if (!statId) {
    return res.status(400).json({ success: false, message: 'statId query parameter is required' });
  }
  const trend = await getStatsTrend(statId);
  let stageCounts = null;
  if (statId === 'complete-profiles') {
    const [countsAll, counts7] = await Promise.all([
      getStageIncompleteCounts('all'),
      getStageIncompleteCounts('7')
    ]);
    stageCounts = {
      all: countsAll,
      '7': counts7
    };
  }
  success(res, { trend, stageCounts }, 'Stats trend retrieved successfully');
});

const getStageIncompleteCountsCtrl = asyncHandler(async (req, res) => {
  const { days = 'all' } = req.query;
  const counts = await getStageIncompleteCounts(days);
  success(res, counts, 'Stage incomplete counts retrieved successfully');
});


const getPendingPostsCtrl = asyncHandler(async (req, res) => {
  const Post = require('../models/Post.model');
  const posts = await Post.find({ isApproved: false })
    .populate({
      path: 'userId',
      populate: {
        path: 'userDetailId',
        select: 'fullName profileImage isBusinessProfile businessName businessLogo city',
        populate: { path: 'city', select: 'name' }
      },
      select: 'userDetailId'
    })
    .populate('authorCity')
    .populate('connectionGroupId', 'name')
    .populate({
      path: 'sharedPostId',
      populate: {
        path: 'userId',
        populate: { path: 'userDetailId', select: 'fullName profileImage isBusinessProfile businessName businessLogo' },
        select: 'userDetailId'
      }
    })
    .sort({ createdAt: -1 })
    .lean();

  success(res, { posts }, 'Pending posts retrieved successfully');
});

const approvePostCtrl = asyncHandler(async (req, res) => {
  const { postId } = req.params;
  const Post = require('../models/Post.model');
  const User = require('../models/User.model');
  const UserConnections = require('../models/UserConnections.model');
  const { sendPostNotification } = require('../services/notification.service');

  const post = await Post.findById(postId);
  if (!post) {
    return res.status(404).json({ success: false, message: 'Post not found' });
  }

  if (req.body.targetSegments) {
    const { audienceType, getAiResponses, connections, city, industries, interests, ageGroups } = req.body.targetSegments;
    if (audienceType) post.targetSegments.audienceType = audienceType;
    if (typeof getAiResponses === 'boolean') post.targetSegments.getAiResponses = getAiResponses;
    if (typeof connections === 'boolean') post.targetSegments.connections = connections;
    if (typeof city === 'boolean') post.targetSegments.city = city;
    if (Array.isArray(industries)) post.targetSegments.industries = industries;
    if (Array.isArray(interests)) post.targetSegments.interests = interests;
    if (Array.isArray(ageGroups)) post.targetSegments.ageGroups = ageGroups;
  }

  post.isApproved = true;
  await post.save();

  // Find connections to notify
  const userId = post.userId;
  const poster = await User.findById(userId).populate('userDetailId');
  const posterName = poster?.userDetailId?.isBusinessProfile ? poster.userDetailId.businessName : (poster?.userDetailId?.fullName || 'A user');
  const posterImage = poster?.userDetailId?.isBusinessProfile ? poster.userDetailId.businessLogo : (poster?.userDetailId?.profileImage || '');

  const connections = await UserConnections.find({
    $or: [
      { connection1Id: userId },
      { connection2Id: userId },
    ],
  });

  const connectionIds = connections.map(c =>
    c.connection1Id.toString() === userId.toString() ? c.connection2Id : c.connection1Id
  );

  // Send notifications and emails (non-blocking)
  setImmediate(async () => {
    try {
      // Find all users except the poster
      const allUsers = await User.find({ _id: { $ne: userId } }).populate('userDetailId');

      // Helper to calculate age group (same as in post.controller.js)
      const getAgeGroup = (dateOfBirth) => {
        if (!dateOfBirth) return null;
        const birthDate = new Date(dateOfBirth);
        const today = new Date();
        let age = today.getFullYear() - birthDate.getFullYear();
        const m = today.getMonth() - birthDate.getMonth();
        if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
          age--;
        }
        if (age >= 20 && age <= 25) return '20-25';
        if (age >= 26 && age <= 35) return '26-35';
        if (age >= 36 && age <= 50) return '36-50';
        if (age >= 51 && age <= 65) return '51-65';
        if (age > 65) return '65+';
        return null;
      };

      const connections = await UserConnections.find({
        $or: [
          { connection1Id: userId },
          { connection2Id: userId },
        ],
      });

      const connectionIds = new Set(
        connections.map(c =>
          c.connection1Id.toString() === userId.toString() ? c.connection2Id.toString() : c.connection1Id.toString()
        )
      );

      // Fetch connection group members if it's a group post
      let groupMemberIds = new Set();
      if (post.connectionGroupId) {
        const ConnectionGroup = require('../models/ConnectionGroup.model');
        const group = await ConnectionGroup.findById(post.connectionGroupId);
        if (group) {
          groupMemberIds = new Set(group.connections.map(id => id.toString()));
        }
      }

      const notifyPromises = allUsers.map(async (user) => {
        const isConnection = connectionIds.has(user._id.toString());

        // Check if user matches post segments
        let shouldNotify = false;

        if (post.connectionGroupId) {
          shouldNotify = groupMemberIds.has(user._id.toString());
        } else {
          const segments = post.targetSegments;
          if (!segments) {
            shouldNotify = isConnection;
          } else {
            const { connections: targetConn, city: targetCity, industries: targetInd, interests: targetInt, ageGroups: targetAge } = segments;
            if (targetConn && isConnection) shouldNotify = true;
            else if (targetCity && post.authorCity && user.userDetailId?.city && user.userDetailId.city.toString() === post.authorCity.toString()) shouldNotify = true;
            else if (targetInd && targetInd.length > 0 && user.userDetailId?.industry && targetInd.includes(user.userDetailId.industry)) shouldNotify = true;
            else if (targetInt && targetInt.length > 0 && user.userDetailId?.interests && user.userDetailId.interests.some(i => targetInt.includes(i))) shouldNotify = true;
            else if (targetAge && targetAge.length > 0 && user.userDetailId?.dateOfBirth) {
              const ageGrp = getAgeGroup(user.userDetailId.dateOfBirth);
              if (ageGrp && targetAge.includes(ageGrp)) shouldNotify = true;
            } else if (!targetConn && !targetCity && (!targetInd || targetInd.length === 0) && (!targetInt || targetInt.length === 0) && (!targetAge || targetAge.length === 0)) {
              // Default to connections if no targets specified
              if (isConnection) shouldNotify = true;
            }
          }
        }

        if (shouldNotify) {
          // Send push notification
          sendPostNotification(user._id, posterName, userId, posterImage).catch(console.error);
        }
      });

      await Promise.all(notifyPromises);
    } catch (err) {
      console.error('Error sending post approval notifications:', err);
    }
  });

  success(res, { post }, 'Post approved successfully');
});

const rejectPostCtrl = asyncHandler(async (req, res) => {
  const { postId } = req.params;
  const Post = require('../models/Post.model');

  const post = await Post.findByIdAndDelete(postId);
  if (!post) {
    return res.status(404).json({ success: false, message: 'Post not found' });
  }

  success(res, null, 'Post rejected and deleted successfully');
});

/**
 * Get all approved (live) shared posts for admin management, paginated
 * Query params: page, limit, search
 */
const getAllPostsCtrl = asyncHandler(async (req, res) => {
  const Post = require('../models/Post.model');
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 15;
  const search = req.query.search || '';
  const skip = (page - 1) * limit;

  const query = { isApproved: true };
  if (search) {
    const searchRegex = { $regex: search, $options: 'i' };
    query.$or = [
      { content: searchRegex },
      { question: searchRegex },
      { title: searchRegex }
    ];
  }

  const [posts, total] = await Promise.all([
    Post.find(query)
      .populate({
        path: 'userId',
        populate: {
          path: 'userDetailId',
          select: 'fullName profileImage isBusinessProfile businessName businessLogo city',
          populate: { path: 'city', select: 'name' }
        },
        select: 'userDetailId',
      })
      .populate('authorCity')
      .populate('connectionGroupId', 'name')
      .populate({
        path: 'sharedPostId',
        populate: {
          path: 'userId',
          populate: { path: 'userDetailId', select: 'fullName profileImage isBusinessProfile businessName businessLogo' },
          select: 'userDetailId'
        }
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Post.countDocuments(query),
  ]);

  success(res, {
    posts,
    pagination: {
      currentPage: page,
      totalPages: Math.ceil(total / limit),
      totalItems: total,
      itemsPerPage: limit,
    },
  }, 'Posts retrieved successfully');
});

/**
 * Toggle a post's visibility (isApproved true <-> false).
 * Disabling hides it from all feeds; enabling restores it.
 */
const togglePostVisibilityCtrl = asyncHandler(async (req, res) => {
  const { postId } = req.params;
  const Post = require('../models/Post.model');

  const post = await Post.findById(postId);
  if (!post) {
    return res.status(404).json({ success: false, message: 'Post not found' });
  }

  post.isApproved = !post.isApproved;
  await post.save();

  success(res, { post }, `Post has been ${post.isApproved ? 'enabled' : 'disabled'} successfully`);
});

/**
 * Permanently delete a post by admin
 */
const adminDeletePostCtrl = asyncHandler(async (req, res) => {
  const { postId } = req.params;
  const Post = require('../models/Post.model');

  const post = await Post.findByIdAndDelete(postId);
  if (!post) {
    return res.status(404).json({ success: false, message: 'Post not found' });
  }

  success(res, null, 'Post deleted successfully');
});

/**
 * Get paginated list of sports with search
 * Query params: page, limit, search, isActive
 */
const getSportsListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getSportsList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Sports retrieved successfully');
});

/**
 * Get a single sport by ID
 */
const getSportByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const sport = await getSportById(id);
  success(res, { sport }, 'Sport retrieved successfully');
});

/**
 * Create a new sport
 */
const createSportCtrl = asyncHandler(async (req, res) => {
  const { error } = createSportSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const sport = await createSport(req.body);
  success(res, { sport }, 'Sport created successfully');
});

/**
 * Update a sport by ID
 */
const updateSportCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updateSportSchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const sport = await updateSport(id, req.body);
  success(res, { sport }, 'Sport updated successfully');
});

/**
 * Delete a sport by ID
 */
const deleteSportCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deleteSport(id);
  success(res, null, 'Sport deleted successfully');
});

/**
 * Get paginated list of positions
 */
const getPositionsListCtrl = asyncHandler(async (req, res) => {
  const { page, limit, search, isActive } = req.query;

  const result = await getPositionsList({
    page,
    limit,
    search,
    isActive,
  });

  success(res, result, 'Positions retrieved successfully');
});

/**
 * Get a single position by ID
 */
const getPositionByIdCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const position = await getPositionById(id);
  success(res, { position }, 'Position retrieved successfully');
});

/**
 * Create a new position
 */
const createPositionCtrl = asyncHandler(async (req, res) => {
  const { error } = createPositionSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const position = await createPosition(req.body);
  success(res, { position }, 'Position created successfully');
});

/**
 * Update a position by ID
 */
const updatePositionCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error } = updatePositionSchema.validate(req.body);

  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const position = await updatePosition(id, req.body);
  success(res, { position }, 'Position updated successfully');
});

/**
 * Delete a position by ID
 */
const deletePositionCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  await deletePosition(id);
  success(res, null, 'Position deleted successfully');
});

/**
 * Toggle user active/disabled status
 */
const toggleUserStatusCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const User = require('../models/User.model');
  const user = await User.findById(id);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  if (user.role === 'admin') {
    return res.status(400).json({ success: false, message: 'Cannot disable an admin user' });
  }

  user.isActive = user.isActive === false ? true : false;
  await user.save();

  success(res, { user }, `User has been ${user.isActive ? 'enabled' : 'disabled'} successfully`);
});

/**
 * Delete a user account by admin
 */
const deleteUserCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const User = require('../models/User.model');
  const user = await User.findById(id);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  if (user.role === 'admin') {
    return res.status(400).json({ success: false, message: 'Cannot delete an admin user' });
  }

  const { deleteAccount } = require('../services/user.service');
  await deleteAccount(id);

  success(res, null, 'User deleted successfully');
});

/**
 * Get scheduled mailers stats
 */
const getScheduledMailersStatsCtrl = asyncHandler(async (req, res) => {
  const MailQueue = require('../models/MailQueue.model');
  const EmailOpen = require('../models/EmailOpen.model');

  const [stats, openStats] = await Promise.all([
    MailQueue.aggregate([
      {
        $group: {
          _id: { type: '$type', status: '$status' },
          count: { $sum: 1 }
        }
      }
    ]),
    EmailOpen.aggregate([
      {
        $group: {
          _id: '$type',
          count: { $sum: 1 }
        }
      }
    ])
  ]);

  // Construct a cleaner stats object
  const formattedStats = {
    INCOMPLETE_PROFILE: { pending: 0, sent: 0, failed: 0, uniqueOpens: 0 },
    CITY_INDUSTRY_SNAPSHOT: { pending: 0, sent: 0, failed: 0, uniqueOpens: 0 },
    OFFER_OF_THE_DAY: { pending: 0, sent: 0, failed: 0, uniqueOpens: 0 },
    ASK_SHARE: { pending: 0, sent: 0, failed: 0, uniqueOpens: 0 }
  };

  stats.forEach(item => {
    const type = item._id.type;
    const status = item._id.status;
    if (formattedStats[type] && status) {
      formattedStats[type][status] = item.count;
    }
  });

  openStats.forEach(item => {
    if (formattedStats[item._id]) {
      formattedStats[item._id].uniqueOpens = item.count;
    }
  });

  // Calculate total verified emails
  const totalVerifiedEmails = await UserDetail.countDocuments({
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: true
  });

  success(res, { stats: formattedStats, totalVerifiedEmails }, 'Scheduled mailer stats retrieved successfully');
});

/**
 * Get scheduled mailers history/logs
 */
const getScheduledMailersLogsCtrl = asyncHandler(async (req, res) => {
  const MailQueue = require('../models/MailQueue.model');
  const page = parseInt(req.query.page, 10) || 1;
  const limit = parseInt(req.query.limit, 10) || 20;
  const search = req.query.search || '';
  const type = req.query.type || '';
  const skip = (page - 1) * limit;

  const query = {};
  if (type) {
    query.type = type;
  }
  if (search) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { recipient: searchRegex },
      { recipientName: searchRegex },
      { subject: searchRegex }
    ];
  }

  const total = await MailQueue.countDocuments(query);
  const logs = await MailQueue.find(query)
    .sort({ scheduledFor: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  const totalPages = Math.ceil(total / limit);

  success(res, {
    logs,
    pagination: {
      currentPage: page,
      totalPages,
      totalItems: total,
      itemsPerPage: limit,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1
    }
  }, 'Scheduled mailer logs retrieved successfully');
});

const BusinessCategory = require('../models/BusinessCategory.model');

// GET /api/admin/business-categories
const getBusinessCategoriesListCtrl = asyncHandler(async (req, res) => {
  const { search } = req.query;
  let query = {};
  if (search && search.trim()) {
    query.name = new RegExp(search.trim(), 'i');
  }
  const categories = await BusinessCategory.find(query).sort({ name: 1 });
  success(res, { categories }, 'Business categories retrieved successfully');
});

// POST /api/admin/business-categories
const createBusinessCategoryCtrl = asyncHandler(async (req, res) => {
  const { name, description } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Category name is required' });
  }

  const existing = await BusinessCategory.findOne({ name: name.trim() });
  if (existing) {
    return res.status(400).json({ success: false, message: 'Business category already exists' });
  }

  const category = await BusinessCategory.create({
    name: name.trim(),
    description: description ? description.trim() : '',
    isActive: true
  });

  success(res, { category }, 'Business category created successfully');
});

// PUT /api/admin/business-categories/:id/toggle-status
const toggleBusinessCategoryCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const category = await BusinessCategory.findById(id);
  if (!category) {
    return res.status(404).json({ success: false, message: 'Business category not found' });
  }

  category.isActive = !category.isActive;
  await category.save();

  success(res, { category }, 'Business category status toggled successfully');
});

// DELETE /api/admin/business-categories/:id
const deleteBusinessCategoryCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const category = await BusinessCategory.findByIdAndDelete(id);
  if (!category) {
    return res.status(404).json({ success: false, message: 'Business category not found' });
  }

  success(res, null, 'Business category deleted successfully');
});

// PUT /api/admin/business-categories/:id
const updateBusinessCategoryCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { name, description } = req.body;

  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Category name is required' });
  }

  const category = await BusinessCategory.findById(id);
  if (!category) {
    return res.status(404).json({ success: false, message: 'Business category not found' });
  }

  // Check if name is changed and already exists
  if (name.trim().toLowerCase() !== category.name.toLowerCase()) {
    const existing = await BusinessCategory.findOne({ name: name.trim() });
    if (existing) {
      return res.status(400).json({ success: false, message: 'Business category name already exists' });
    }
  }

  category.name = name.trim();
  category.description = description ? description.trim() : '';
  await category.save();

  success(res, { category }, 'Business category updated successfully');
});

// POST /api/admin/scheduled-mailers/test
const sendTestScheduledMailerCtrl = asyncHandler(async (req, res) => {
  const { error } = testScheduledMailerSchema.validate(req.body);
  if (error) {
    return res.status(400).json({
      success: false,
      message: error.details[0].message
    });
  }

  const { type, email, subject: reqSubject, body: reqBody } = req.body;

  // Check if this recipient email belongs to a registered user and verify their email preference
  const normalizedEmail = email.trim().toLowerCase();
  const recipientUserDetail = await UserDetail.findOne({
    email: { $regex: new RegExp(`^${normalizedEmail}$`, 'i') }
  }).lean();

  if (recipientUserDetail && recipientUserDetail.emailPreferences) {
    if (type === 'CITY_INDUSTRY_SNAPSHOT' && recipientUserDetail.emailPreferences.peopleNearYou === false) {
      return res.status(400).json({
        success: false,
        message: `Email blocked: User "${email}" has turned OFF "People Near You Notifications" in their Email Preferences.`
      });
    }
    if (type === 'OFFER_OF_THE_DAY' && recipientUserDetail.emailPreferences.recommendedOffers === false) {
      return res.status(400).json({
        success: false,
        message: `Email blocked: User "${email}" has turned OFF "Recommended Offers Notifications" in their Email Preferences.`
      });
    }
    if (type === 'ASK_SHARE' && recipientUserDetail.emailPreferences.askShareNotifications === false) {
      return res.status(400).json({
        success: false,
        message: `Email blocked: User "${email}" has turned OFF "Ask-Share Notifications" in their Email Preferences.`
      });
    }
  }

  const {
    sendEmail,
    isScheduledMailerType,
    getSmtpConfig,
    buildEmailOpenPixelUrl,
    wrapEmailLinksWithClickTracking,
    renderIncompleteProfileEmailHtml,
    renderCityIndustrySnapshotEmailHtml,
    renderOfferOfTheDayEmailHtml,
    renderAskShareEmailHtml,
  } = require('../services/email.service');

  const useScheduledSmtp = isScheduledMailerType(type);
  const smtpConfig = getSmtpConfig(useScheduledSmtp);
  if (!smtpConfig.host) {
    return res.status(400).json({
      success: false,
      message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.'
    });
  }

  let subject = '';
  let html = '';

  const mailerSetting = await Setting.findOne({ key: 'scheduled_mailers_settings' });
  const defaultSubjects = {
    INCOMPLETE_PROFILE: 'Action Required: Complete your Connect India profile! 🚀',
    CITY_INDUSTRY_SNAPSHOT: 'Weekly Network Snapshot: New Matches in your City & Industry 🌐',
    OFFER_OF_THE_DAY: 'Offer of the Day! 🎁',
    ASK_SHARE: 'Weekly Ask & Share Updates: Trending in your Network 💬'
  };
  const savedSubject = mailerSetting && mailerSetting.value && mailerSetting.value[type]?.subject;
  const savedBody = mailerSetting && mailerSetting.value && mailerSetting.value[type]?.body;
  const configuredSubject = (reqSubject !== undefined && reqSubject !== null && String(reqSubject).trim())
    ? String(reqSubject).trim()
    : (savedSubject || defaultSubjects[type]);
  const configuredBody = (reqBody !== undefined && reqBody !== null && String(reqBody).trim())
    ? String(reqBody)
    : savedBody;

  const recipientName = recipientUserDetail?.fullName || 'Member';
  const trackingPixelUrl = recipientUserDetail?._id
    ? buildEmailOpenPixelUrl({ userId: recipientUserDetail._id, type })
    : '';

  if (type === 'INCOMPLETE_PROFILE') {
    subject = configuredSubject;
    html = renderIncompleteProfileEmailHtml(recipientName, configuredBody, trackingPixelUrl);
  } else if (type === 'CITY_INDUSTRY_SNAPSHOT') {
    const { resolveSnapshotMatchDetails, getAskAiNetworkMatchesForUser } = require('../services/scheduler.service');
    const { cityIds, cityName } = await resolveTestMailerCity(recipientUserDetail);
    if (cityIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: `No registered city found for test user ${TEST_MAILER_REFERENCE_MOBILE} or recipient ${email}.`
      });
    }
    const rawMatches = await UserDetail.find({
      city: { $in: cityIds },
      isBusinessProfile: { $ne: true },
      fullName: { $exists: true, $nin: [null, ''] }
    })
      .select('_id fullName businessName isBusinessProfile position company industry city skills interests habits sports dateOfBirth pincode')
      .lean();

    if (rawMatches.length === 0) {
      return res.status(400).json({
        success: false,
        message: `No members found in ${cityName} (city of ${TEST_MAILER_REFERENCE_MOBILE}) to preview in test mail.`
      });
    }
    const resolvedCandidates = await resolveSnapshotMatchDetails(rawMatches);
    let matches = recipientUserDetail
      ? await getAskAiNetworkMatchesForUser(recipientUserDetail, resolvedCandidates, null, 12)
      : [];
    if (!matches || matches.length === 0) {
      matches = resolvedCandidates.slice(0, 12);
    }
    const resolvedIndustry = recipientUserDetail?.industry
      ? (await resolveSnapshotMatchDetails([{ industry: recipientUserDetail.industry }]))[0]?.industry
      : (matches[0]?.industry || '');
    subject = (configuredSubject || '')
      .replace(/{name}/g, recipientName)
      .replace(/{industry}/g, resolvedIndustry || '')
      .replace(/{city}/g, cityName || '');
    html = renderCityIndustrySnapshotEmailHtml(recipientName, matches, configuredBody, trackingPixelUrl, {
      industryName: resolvedIndustry,
      cityName
    });
  } else if (type === 'ASK_SHARE') {
    subject = configuredSubject;
    const testPosts = await Post.find({
      isApproved: true,
      connectionGroupId: null
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate({
        path: 'userId',
        populate: { path: 'userDetailId', select: 'fullName businessName' }
      })
      .lean();

    if (testPosts.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No approved Ask & Share posts found to preview in test mail.'
      });
    }
    html = renderAskShareEmailHtml(recipientName, testPosts, configuredBody, trackingPixelUrl);
  } else if (type === 'OFFER_OF_THE_DAY') {
    let offer = await Card.findOne({ isActive: true, showInMailer: true }).lean();
    if (!offer) {
      offer = await Card.findOne({ isActive: true }).lean();
    }
    if (!offer) {
      offer = {
        name: 'Premium Member Benefits (Sample Offer)',
        description: 'Enjoy exclusive discounts on coworking spaces, software tools, and professional courses tailored for you.',
        features: [
          'Up to 30% discount on partner coworking spaces',
          'Free premium features access for 3 months',
          'Priority access to networking events'
        ],
        url: 'https://connect.in/offers',
        logo_image: ''
      };
    }
    const { resolveScheduledOfferSubject } = require('../services/scheduler.service');
    const subjectTemplate = configuredSubject || offer.customSubject || 'Offer of the Day! 🎁';
    subject = resolveScheduledOfferSubject(subjectTemplate, {
      recipientName,
      offerName: offer.name
    });
    html = renderOfferOfTheDayEmailHtml(recipientName, offer, configuredBody, trackingPixelUrl);
  } else {
    return res.status(400).json({ success: false, message: 'Invalid mailer type' });
  }

  try {
    const trackedHtml = wrapEmailLinksWithClickTracking(html, {
      userId: recipientUserDetail?._id || '',
      type,
    });
    await sendEmail(email, subject, trackedHtml, {
      useScheduledSmtp,
      throwOnError: true,
    });

    success(res, null, 'Test email sent successfully to ' + email);
  } catch (err) {
    console.error(`[Email Test] Failed to send "${subject}" to ${email}:`, err);
    return res.status(500).json({
      success: false,
      message: `Failed to send email: ${err.message || 'SMTP Connection Error'}`
    });
  }
});

const testCardEmailCtrl = asyncHandler(async (req, res) => {
  const { email, subject: reqSubject, customSubject, customHtml, name, description, url, logo_image, offer_image, features } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, message: 'Recipient email is required' });
  }

  const { sendEmail, getSmtpConfig, renderOfferOfTheDayEmailHtml } = require('../services/email.service');
  const useScheduledSmtp = true;
  const smtpConfig = getSmtpConfig(useScheduledSmtp);
  if (!smtpConfig.host) {
    return res.status(400).json({
      success: false,
      message: 'SMTP is not configured on the server. Please set SMTP_HOST environment variable.'
    });
  }

  // Construct a preview offer object
  const offer = {
    name: name || 'Premium Member Benefits (Sample Offer)',
    description: description || 'Enjoy exclusive discounts on coworking spaces, software tools, and professional courses tailored for you.',
    url: url || 'https://connect.in/offers',
    logo_image: logo_image || '',
    offer_image: offer_image || '',
    features: Array.isArray(features) ? features : [],
    customHtml: customHtml || null
  };

  // Get default / configured body if customHtml is not provided
  let configuredBody = null;
  let subject = reqSubject ? reqSubject.trim() : (customSubject ? customSubject.trim() : (offer.name || 'Premium Member Benefits (Sample Offer)'));
  if (!customHtml) {
    const mailerSetting = await Setting.findOne({ key: 'scheduled_mailers_settings' });
    configuredBody = mailerSetting && mailerSetting.value && mailerSetting.value['OFFER_OF_THE_DAY']?.body;
  }

  const html = renderOfferOfTheDayEmailHtml('Test User', offer, configuredBody);

  try {
    const trackedHtml = wrapEmailLinksWithClickTracking(html, {
      userId: recipientUserDetail?._id || '',
      type,
    });
    await sendEmail(email, subject, trackedHtml, {
      useScheduledSmtp,
      throwOnError: true,
    });

    success(res, null, 'Test email sent successfully to ' + email);
  } catch (err) {
    console.error(`[Card Email Test] Failed to send to ${email}:`, err);
    return res.status(500).json({
      success: false,
      message: `Failed to send email: ${err.message || 'SMTP Connection Error'}`
    });
  }
});

const getScheduledMailersSettingsCtrl = asyncHandler(async (req, res) => {
  const { DEFAULT_EMAILS_PER_MINUTE, normalizeEmailsPerMinute } = require('../services/scheduler.service');
  let setting = await Setting.findOne({ key: 'scheduled_mailers_settings' });

  const defaultSettings = {
    emailsPerMinute: DEFAULT_EMAILS_PER_MINUTE,
    INCOMPLETE_PROFILE: {
      isEnabled: true,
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
      subject: 'Offer of the Day! 🎁',
      body: `<h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Offer of the Day! 🎁</h2>
<p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
  Hi <strong>{name}</strong>,<br/>
  Here is today's exclusive offer handpicked for you on Connect India. Check it out and unlock great benefits today!
</p>

<table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;overflow:hidden;">
  {offerLogo}
  <tr>
    <td style="padding:20px 24px;">
      <h3 style="margin:0 0 8px;color:#081332;font-size:18px;font-weight:700;">{offerName}</h3>
      <p style="margin:0 0 16px;color:#495057;font-size:14px;line-height:1.6;">{offerDescription}</p>
      {offerFeatures}
    </td>
  </tr>
</table>`
    }
  };

  const rawSettings = setting && setting.value ? {
    ...defaultSettings,
    ...setting.value
  } : defaultSettings;
  const settings = {
    ...rawSettings,
    emailsPerMinute: normalizeEmailsPerMinute(rawSettings.emailsPerMinute),
  };

  success(res, { settings }, 'Scheduled mailer settings retrieved successfully');
});

const updateScheduledMailersSettingsCtrl = asyncHandler(async (req, res) => {
  const { normalizeEmailsPerMinute } = require('../services/scheduler.service');
  const { settings } = req.body;
  if (!settings || typeof settings !== 'object') {
    return res.status(400).json({ success: false, message: 'Settings object is required' });
  }

  const existing = await Setting.findOne({ key: 'scheduled_mailers_settings' }).lean();
  const merged = {
    ...(existing?.value && typeof existing.value === 'object' ? existing.value : {}),
    ...settings,
  };
  merged.emailsPerMinute = normalizeEmailsPerMinute(
    settings.emailsPerMinute !== undefined ? settings.emailsPerMinute : existing?.value?.emailsPerMinute
  );

  const updatedSetting = await Setting.findOneAndUpdate(
    { key: 'scheduled_mailers_settings' },
    { value: merged },
    { upsert: true, new: true }
  );

  success(res, { settings: updatedSetting.value }, 'Scheduled mailer settings updated successfully');
});

const triggerSundayCronCtrl = asyncHandler(async (req, res) => {
  const { scheduleIncompleteProfiles, scheduleCityIndustrySnapshots } = require('../services/scheduler.service');

  console.log('[Admin] Manually triggering Sunday cron tasks (Incomplete Profiles & Snapshots)...');
  const incompleteResult = await scheduleIncompleteProfiles();
  const snapshotResult = await scheduleCityIndustrySnapshots();

  success(res, {
    incompleteProfilesScheduled: incompleteResult?.scheduled || 0,
    snapshotsScheduled: snapshotResult?.scheduled || 0
  }, 'Sunday scheduled mailers triggered and queued successfully');
});

const triggerProcessQueueCtrl = asyncHandler(async (req, res) => {
  const { processMailQueue } = require('../services/scheduler.service');

  console.log('[Admin] Manually triggering Mail Queue Processor...');
  const result = await processMailQueue();

  success(res, result, result?.outsideWindow ? result.message : 'Mail queue processed successfully');
});

const {
  getMailerAnalytics,
  setMailersPauseState,
  clearPendingMailQueue,
  exportSentMailerLogsCsv,
} = require('../services/mailerAnalytics.service');

// GET /api/admin/scheduled-mailers/target-count
const getScheduledMailerTargetCountCtrl = asyncHandler(async (req, res) => {
  const { getScheduledMailerTargetCount, resolveEffectiveActiveDays } = require('../services/scheduler.service');
  const { type } = req.query;
  if (!type) {
    return res.status(400).json({ success: false, message: 'Mailer type is required' });
  }

  let onlyActiveUsers;
  if (req.query.onlyActiveUsers !== undefined) {
    onlyActiveUsers = String(req.query.onlyActiveUsers) === 'true';
  }
  let activeDays = req.query.activeDays;

  if (onlyActiveUsers === undefined || activeDays === undefined) {
    const settingDoc = await Setting.findOne({ key: 'scheduled_mailers_settings' }).lean();
    const typeSetting = settingDoc?.value?.[type] || {};
    if (onlyActiveUsers === undefined) {
      onlyActiveUsers = Boolean(typeSetting.onlyActiveUsers);
    }
    if (activeDays === undefined) {
      activeDays = typeSetting.activeDays || 'all';
    }
  }

  const effectiveActiveDays = resolveEffectiveActiveDays(onlyActiveUsers, activeDays);
  const count = await getScheduledMailerTargetCount({
    type,
    onlyActiveUsers,
    activeDays: effectiveActiveDays,
  });

  success(res, {
    type,
    onlyActiveUsers,
    activeDays: effectiveActiveDays,
    count,
  }, 'Scheduled mailer target user count retrieved successfully');
});

// GET /api/admin/scheduled-mailers/analytics
const getMailerAnalyticsCtrl = asyncHandler(async (req, res) => {
  const { type = 'ALL', range = '7d' } = req.query;
  const data = await getMailerAnalytics({ type, range });
  success(res, data, 'Mailer analytics retrieved successfully');
});

// POST /api/admin/scheduled-mailers/pause
const pauseScheduledMailersCtrl = asyncHandler(async (req, res) => {
  const { type = 'ALL' } = req.body || {};
  const result = await setMailersPauseState({ type, paused: true });
  success(res, result, result.message);
});

// POST /api/admin/scheduled-mailers/resume
const resumeScheduledMailersCtrl = asyncHandler(async (req, res) => {
  const { type = 'ALL' } = req.body || {};
  const result = await setMailersPauseState({ type, paused: false });
  success(res, result, result.message);
});

// POST /api/admin/scheduled-mailers/clear-queue
const clearScheduledMailerQueueCtrl = asyncHandler(async (req, res) => {
  const { type = 'ALL' } = req.body || {};
  const result = await clearPendingMailQueue({ type });
  success(res, result, result.message);
});

// GET /api/admin/scheduled-mailers/export-logs
const exportScheduledMailerLogsCtrl = asyncHandler(async (req, res) => {
  const { type = 'ALL', range = '7d', passcode = '' } = req.query;
  if (String(passcode || '').trim() !== '5533') {
    return res.status(403).json({
      success: false,
      message: 'Invalid passcode for downloading mailer logs.',
    });
  }
  const { csv, filename } = await exportSentMailerLogsCsv({ type, range });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.status(200).send(`\uFEFF${csv}`);
});

const OfferCategory = require('../models/OfferCategory.model');

// GET /api/admin/offer-categories
const getOfferCategoriesListCtrl = asyncHandler(async (req, res) => {
  const { search } = req.query;
  let query = {};
  if (search && search.trim()) {
    query.name = new RegExp(search.trim(), 'i');
  }
  const categories = await OfferCategory.find(query).sort({ name: 1 });
  success(res, { categories }, 'Offer categories retrieved successfully');
});

// POST /api/admin/offer-categories
const createOfferCategoryCtrl = asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Category name is required' });
  }

  const existing = await OfferCategory.findOne({ name: name.trim() });
  if (existing) {
    return res.status(400).json({ success: false, message: 'Offer category already exists' });
  }

  const category = await OfferCategory.create({
    name: name.trim(),
    isActive: true
  });

  success(res, { category }, 'Offer category created successfully');
});

/**
 * Unverify bounced or unsubscribed email addresses from uploaded CSV/array
 * Body: { emails: [...] }
 */
const unverifyBouncedEmailsCtrl = asyncHandler(async (req, res) => {
  const { emails } = req.body;
  if (!emails || !Array.isArray(emails) || emails.length === 0) {
    return res.status(400).json({ success: false, message: 'Emails array is required' });
  }

  const result = await unverifyBouncedEmails(emails);

  let messageDetails = [];
  if (result.updatedCount > 0) {
    messageDetails.push(`Marked ${result.updatedCount} email(s) as unverified`);
  }
  if (result.alreadyUnverifiedCount > 0) {
    messageDetails.push(`${result.alreadyUnverifiedCount} were already unverified`);
  }
  if (result.notFoundCount > 0) {
    messageDetails.push(`${result.notFoundCount} not registered in database`);
  }

  const msg = messageDetails.length > 0 
    ? messageDetails.join(', ') + '.'
    : 'No changes performed.';

  success(res, result, msg);
});

/**
 * Update users' lastActiveAt from uploaded Opens CSV entries
 * Body: { entries: [{ email, lastActiveAt }] }
 */
const uploadOpensCsvCtrl = asyncHandler(async (req, res) => {
  const { entries } = req.body;
  if (!entries || !Array.isArray(entries) || entries.length === 0) {
    return res.status(400).json({ success: false, message: 'Entries array is required' });
  }

  const result = await updateLastActiveFromOpens(entries);

  const messageDetails = [];
  if (result.updatedCount > 0) {
    messageDetails.push(`Updated last active date for ${result.updatedCount} user(s)`);
  }
  if (result.alreadyNewerOrEqualCount > 0) {
    messageDetails.push(`${result.alreadyNewerOrEqualCount} already had a newer or equal active date`);
  }
  if (result.notFoundCount > 0) {
    messageDetails.push(`${result.notFoundCount} not registered in database`);
  }

  const msg = messageDetails.length > 0
    ? messageDetails.join(', ') + '.'
    : 'No valid entries processed.';

  success(res, result, msg);
});

const SharePrompt = require('../models/SharePrompt.model');
const {
  VALID_CONTENT_MODES,
  normalizeAgeGroups,
  generateNextPromptCode,
  getSharePromptsOverview,
  getSharePromptsAnalytics,
  updateSharePromptSettings,
  shareSinglePromptById,
  runDailySharePrompts,
} = require('../services/sharePrompt.service');

// GET /api/admin/share-prompts
const getSharePromptsCtrl = asyncHandler(async (req, res) => {
  const {
    targetType = '',
    category = '',
    ageGroup = '',
    contentMode = '',
    status = '',
    search = '',
    page = 1,
    limit = 10,
  } = req.query;
  const overview = await getSharePromptsOverview({
    targetType,
    category,
    ageGroup,
    contentMode,
    status,
    search,
    page,
    limit,
  });
  success(res, overview, 'Share prompts retrieved successfully');
});

// GET /api/admin/share-prompts/analytics
const getSharePromptsAnalyticsCtrl = asyncHandler(async (req, res) => {
  const analytics = await getSharePromptsAnalytics(req.query || {});
  success(res, analytics, 'Share prompt query analytics retrieved successfully');
});

// POST /api/admin/share-prompts
const createSharePromptCtrl = asyncHandler(async (req, res) => {
  const {
    question = '',
    content = '',
    targetType,
    targetValue = '',
    ageGroups = ['All'],
    contentMode = 'Latest Updates',
    scheduleType = 'daily',
    scheduleDays = [],
    scheduleDayOfMonth = 1,
    scheduleTime = '09:00',
    isActive = true,
  } = req.body;

  if (!['interest', 'industry'].includes(targetType)) {
    return res.status(400).json({ success: false, message: 'targetType must be either "interest" or "industry"' });
  }
  if (!targetValue || !String(targetValue).trim()) {
    return res.status(400).json({ success: false, message: 'Target interest or industry is required' });
  }

  const promptCode = await generateNextPromptCode();
  const resolvedMode = VALID_CONTENT_MODES.includes(contentMode) ? contentMode : 'Latest Updates';
  const resolvedScheduleType = ['daily', 'weekly', 'custom_days', 'monthly'].includes(scheduleType) ? scheduleType : 'daily';
  const resolvedTime = typeof scheduleTime === 'string' && /^\d{2}:\d{2}$/.test(scheduleTime.trim())
    ? scheduleTime.trim()
    : '09:00';
  const resolvedDays = Array.isArray(scheduleDays)
    ? scheduleDays.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
    : [];
  const parsedDom = parseInt(scheduleDayOfMonth, 10);
  const resolvedDom = Number.isInteger(parsedDom) && parsedDom >= 1 && parsedDom <= 31 ? parsedDom : 1;

  const prompt = await SharePrompt.create({
    promptCode,
    question: String(question || '').trim(),
    content: String(content || '').trim(),
    targetType,
    targetValue: String(targetValue).trim(),
    ageGroups: normalizeAgeGroups(ageGroups),
    contentMode: resolvedMode,
    scheduleType: resolvedScheduleType,
    scheduleDays: resolvedDays,
    scheduleDayOfMonth: resolvedDom,
    scheduleTime: resolvedTime,
    isActive: Boolean(isActive),
  });

  success(res, { prompt }, 'Share prompt created successfully', 201);
});

// PUT /api/admin/share-prompts/:id
const updateSharePromptCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const {
    question,
    content,
    targetType,
    targetValue,
    ageGroups,
    contentMode,
    scheduleType,
    scheduleDays,
    scheduleDayOfMonth,
    scheduleTime,
    isActive,
  } = req.body;

  const prompt = await SharePrompt.findById(id);
  if (!prompt) {
    return res.status(404).json({ success: false, message: 'Share prompt not found' });
  }

  if (targetType !== undefined) {
    if (!['interest', 'industry'].includes(targetType)) {
      return res.status(400).json({ success: false, message: 'targetType must be either "interest" or "industry"' });
    }
    prompt.targetType = targetType;
  }
  if (targetValue !== undefined) {
    if (!String(targetValue).trim()) {
      return res.status(400).json({ success: false, message: 'Target interest or industry cannot be empty' });
    }
    prompt.targetValue = String(targetValue).trim();
  }
  if (content !== undefined) {
    prompt.content = String(content || '').trim();
  }
  if (question !== undefined) {
    prompt.question = String(question || '').trim();
  }
  if (ageGroups !== undefined) {
    prompt.ageGroups = normalizeAgeGroups(ageGroups);
  }
  if (contentMode !== undefined && VALID_CONTENT_MODES.includes(contentMode)) {
    prompt.contentMode = contentMode;
  }
  if (scheduleType !== undefined && ['daily', 'weekly', 'custom_days', 'monthly'].includes(scheduleType)) {
    prompt.scheduleType = scheduleType;
  }
  if (Array.isArray(scheduleDays)) {
    prompt.scheduleDays = scheduleDays.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
  }
  if (scheduleDayOfMonth !== undefined) {
    const parsedDom = parseInt(scheduleDayOfMonth, 10);
    if (Number.isInteger(parsedDom) && parsedDom >= 1 && parsedDom <= 31) {
      prompt.scheduleDayOfMonth = parsedDom;
    }
  }
  if (typeof scheduleTime === 'string' && /^\d{2}:\d{2}$/.test(scheduleTime.trim())) {
    prompt.scheduleTime = scheduleTime.trim();
  }
  if (typeof isActive === 'boolean') {
    prompt.isActive = isActive;
  }

  await prompt.save();
  success(res, { prompt }, 'Share prompt updated successfully');
});

// PATCH /api/admin/share-prompts/:id/toggle
const toggleSharePromptCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const prompt = await SharePrompt.findById(id);
  if (!prompt) {
    return res.status(404).json({ success: false, message: 'Share prompt not found' });
  }
  prompt.isActive = !prompt.isActive;
  await prompt.save();
  success(res, { prompt }, `Share prompt ${prompt.isActive ? 'enabled' : 'disabled'} successfully`);
});

// DELETE /api/admin/share-prompts/:id
const deleteSharePromptCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const deleted = await SharePrompt.findByIdAndDelete(id);
  if (!deleted) {
    return res.status(404).json({ success: false, message: 'Share prompt not found' });
  }
  success(res, null, 'Share prompt deleted successfully');
});

// PUT /api/admin/share-prompts/settings
const updateSharePromptSettingsCtrl = asyncHandler(async (req, res) => {
  const settings = await updateSharePromptSettings(req.body?.settings || req.body || {});
  const overview = await getSharePromptsOverview();
  success(res, { settings, senderInfo: overview.senderInfo }, 'Share prompt settings updated successfully');
});

// POST /api/admin/share-prompts/:id/share-now
const triggerSingleSharePromptCtrl = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const result = await shareSinglePromptById(id);
  success(res, result, result.summary || `Processed prompt from ${result.senderMobile}`);
});

// POST /api/admin/share-prompts/run-daily
const triggerDailySharePromptsCtrl = asyncHandler(async (req, res) => {
  const result = await runDailySharePrompts({ force: true });
  const msg = result.shared > 0
    ? `Published ${result.shared} share prompt post(s) for today`
    : (result.message || 'No eligible cities (> 500 users) found');
  success(res, result, msg);
});

module.exports = {
  getBusinessCategoriesListCtrl,
  createBusinessCategoryCtrl,
  toggleBusinessCategoryCtrl,
  deleteBusinessCategoryCtrl,
  updateBusinessCategoryCtrl,
  getTrafficSourcesStatsCtrl,
  getTrafficSourceTrendCtrl,
  assignTrafficSourceCtrl,
  assignTrafficSourceByPhoneCtrl,
  getUsersListCtrl,
  getSkillsListCtrl,
  getSkillByIdCtrl,
  createSkillCtrl,
  updateSkillCtrl,
  deleteSkillCtrl,
  getPositionsListCtrl,
  getPositionByIdCtrl,
  createPositionCtrl,
  updatePositionCtrl,
  deletePositionCtrl,
  getInterestsListCtrl,
  getInterestByIdCtrl,
  createInterestCtrl,
  updateInterestCtrl,
  deleteInterestCtrl,
  getCitiesListCtrl,
  getCityByIdCtrl,
  createCityCtrl,
  updateCityCtrl,
  deleteCityCtrl,
  getHabitsListCtrl,
  getHabitByIdCtrl,
  createHabitCtrl,
  updateHabitCtrl,
  deleteHabitCtrl,
  getCompaniesListCtrl,
  getCompanyByIdCtrl,
  createCompanyCtrl,
  updateCompanyCtrl,
  deleteCompanyCtrl,
  getIndustriesListCtrl,
  getIndustryByIdCtrl,
  createIndustryCtrl,
  updateIndustryCtrl,
  deleteIndustryCtrl,
  getCardsListCtrl,
  getCardByIdCtrl,
  createCardCtrl,
  updateCardCtrl,
  deleteCardCtrl,
  getCardClicksCtrl,
  broadcastCardMailerCtrl,
  broadcastAllCardsMailerCtrl,
  broadcastAllCardsMailerCountCtrl,
  broadcastCardSmsCtrl,
  sendBroadcastNotificationCtrl,
  getAuthBannersCtrl,
  createAuthBannerCtrl,
  deleteAuthBannerCtrl,
  toggleAuthBannerCtrl,
  broadcastOfferEmailCtrl,
  getIncompleteProfileCountCtrl,
  downloadIncompleteProfilesCSVCtrl,
  downloadCompletedProfilesCSVCtrl,
  sendIncompleteProfileSmsCtrl,
  getGeneralUserCountCtrl,
  sendGeneralSmsBroadcastCtrl,
  getTargetedEmailUserCountCtrl,
  sendTargetedEmailBroadcastCtrl,
  sendTestTargetedEmailCtrl,
  getVerificationEmailUserCountCtrl,
  sendVerificationEmailBroadcastCtrl,
  sendTestVerificationEmailCtrl,
  sendTestOfferEmailCtrl,
  sendTestGeneralSmsCtrl,
  sendTestIncompleteSmsCtrl,
  getDashboardStatsCtrl,
  getStatsTrendCtrl,
  getPendingPostsCtrl,
  approvePostCtrl,
  rejectPostCtrl,
  getAllPostsCtrl,
  togglePostVisibilityCtrl,
  adminDeletePostCtrl,
  getSportsListCtrl,
  getSportByIdCtrl,
  createSportCtrl,
  updateSportCtrl,
  deleteSportCtrl,
  toggleUserStatusCtrl,
  deleteUserCtrl,
  getPopupSettingCtrl,
  updatePopupSettingCtrl,
  getScheduledMailersStatsCtrl,
  getScheduledMailersLogsCtrl,
  sendTestScheduledMailerCtrl,
  testCardEmailCtrl,
  getScheduledMailersSettingsCtrl,
  updateScheduledMailersSettingsCtrl,
  triggerSundayCronCtrl,
  triggerProcessQueueCtrl,
  getOfferCategoriesListCtrl,
  createOfferCategoryCtrl,
  downloadBusinessDocumentCtrl,
  approveBusinessCtrl,
  rejectBusinessCtrl,
  updateBusinessNameCtrl,
  unverifyBouncedEmailsCtrl,
  uploadOpensCsvCtrl,
  downloadStageIncompleteProfilesCSVCtrl,
  getStageIncompleteCountsCtrl,
  getIncompleteProfileEmailCountCtrl,
  sendIncompleteProfileEmailBroadcastCtrl,
  sendTestIncompleteProfileEmailCtrl,
  getCompletedProfileEmailCountCtrl,
  sendCompletedProfileEmailBroadcastCtrl,
  sendTestCompletedProfileEmailCtrl,
  sendAskSharePromptEmailBroadcastCtrl,
  sendTestAskSharePromptEmailCtrl,
  getBroadcastMailerSettingsCtrl,
  saveIncompleteProfileScheduleCtrl,
  saveCompletedProfileScheduleCtrl,
  saveAskSharePromptScheduleCtrl,
  saveIncompleteProfileSmsScheduleCtrl,
  getSharePromptsCtrl,
  getSharePromptsAnalyticsCtrl,
  createSharePromptCtrl,
  updateSharePromptCtrl,
  toggleSharePromptCtrl,
  deleteSharePromptCtrl,
  updateSharePromptSettingsCtrl,
  triggerSingleSharePromptCtrl,
  triggerDailySharePromptsCtrl,
  getMailerAnalyticsCtrl,
  getScheduledMailerTargetCountCtrl,
  pauseScheduledMailersCtrl,
  resumeScheduledMailersCtrl,
  clearScheduledMailerQueueCtrl,
  exportScheduledMailerLogsCtrl,
};
