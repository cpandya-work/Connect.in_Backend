const User = require('../models/User.model');
const UserDetail = require('../models/UserDetail.model');
const Skill = require('../models/Skill.model');
const Sport = require('../models/Sport.model');
const Interest = require('../models/Interest.model');
const City = require('../models/City.model');
const Habit = require('../models/Habit.model');
const Company = require('../models/Company.model');
const Industry = require('../models/Industry.model');
const Card = require('../models/Card.model');
const AuthBanner = require('../models/AuthBanner.model');
const UserRequests = require('../models/UserRequests.model');
const UserConnections = require('../models/UserConnections.model');
const UserLikes = require('../models/UserLikes.model');
const Post = require('../models/Post.model');
const Position = require('../models/Position.model');
const UserChat = require('../models/UserChat.model');
const CardClick = require('../models/CardClick.model');
const MailQueue = require('../models/MailQueue.model');
const { deleteFromCloudinary } = require('../utils/cloudinary');
const { sendBroadcastOfferEmail } = require('./email.service');

/**
 * Get paginated list of users with search functionality
 * @param {Object} options - Query options
 * @param {number} options.page - Page number (default: 1)
 * @param {number} options.limit - Items per page (default: 10)
 * @param {string} options.search - Search query (searches in name, email, phone, city)
 * @returns {Promise<Object>} Paginated user list with metadata
 */
const getUsersList = async ({ page = 1, limit = 10, search = '', city = '', industry = '', interest = '', religion = '', isBusiness = null } = {}) => {
  // Convert page and limit to numbers
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  const mongoose = require('mongoose');
  let searchQuery = {};

  const isBusinessFlag = isBusiness !== null ? (isBusiness === 'true' || isBusiness === true) : null;
  const hasFilters = (city && city.trim()) || (industry && industry.trim()) || (interest && interest.trim()) || (religion && religion.trim()) || (isBusinessFlag !== null);

  if (hasFilters) {
    let detailQuery = {};

    if (isBusinessFlag !== null) {
      if (isBusinessFlag === true) {
        detailQuery.isBusinessProfile = true;
      } else {
        detailQuery.isBusinessProfile = { $ne: true };
      }
    }

    if (city && city.trim()) {
      if (mongoose.Types.ObjectId.isValid(city.trim())) {
        detailQuery.city = city.trim();
      } else {
        const matchingCities = await City.find({ name: new RegExp(city.trim(), 'i') }).select('_id').lean();
        detailQuery.city = { $in: matchingCities.map(c => c._id) };
      }
    }

    if (religion && religion.trim()) {
      detailQuery.religion = new RegExp(religion.trim(), 'i');
    }

    if (industry && industry.trim()) {
      const trimmedIndustry = industry.trim();
      if (mongoose.Types.ObjectId.isValid(trimmedIndustry)) {
        detailQuery.industry = { $in: [trimmedIndustry, new mongoose.Types.ObjectId(trimmedIndustry)] };
      } else {
        const matchingIndustries = await Industry.find({ name: new RegExp(trimmedIndustry, 'i') }).select('_id').lean();
        const matchingIds = matchingIndustries.map(ind => ind._id);
        const matchingIdStrings = matchingIds.map(id => id.toString());
        detailQuery.industry = { $in: [...matchingIds, ...matchingIdStrings] };
      }
    }

    if (interest && interest.trim()) {
      detailQuery.interests = new RegExp(interest.trim(), 'i');
    }

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      const matchingCitiesForSearch = await City.find({ name: searchRegex }).select('_id').lean();

      detailQuery.$and = detailQuery.$and || [];
      detailQuery.$and.push({
        $or: [
          { fullName: searchRegex },
          { businessName: searchRegex },
          { email: searchRegex },
          ...(matchingCitiesForSearch.length > 0 ? [{ city: { $in: matchingCitiesForSearch.map(c => c._id) } }] : []),
        ]
      });
    }

    const userDetailsWithSearch = await UserDetail.find(detailQuery).select('_id');
    const userDetailIds = userDetailsWithSearch.map((detail) => detail._id);

    if (search && search.trim()) {
      const searchRegex = new RegExp(search.trim(), 'i');
      searchQuery = {
        $or: [
          { phoneNumber: searchRegex },
          { userDetailId: { $in: userDetailIds } }
        ]
      };
    } else {
      searchQuery = {
        userDetailId: { $in: userDetailIds }
      };
    }
  } else if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');

    // Find cities matching the search term to support city-name search
    const matchingCities = await City.find({ name: searchRegex }).select('_id').lean();
    const matchingCityIds = matchingCities.map(c => c._id);

    // Search in UserDetail fields (city is an ObjectId ref, so use matched IDs)
    const userDetailsWithSearch = await UserDetail.find({
      $or: [
        { fullName: searchRegex },
        { businessName: searchRegex },
        { email: searchRegex },
        ...(matchingCityIds.length > 0 ? [{ city: { $in: matchingCityIds } }] : []),
      ],
    }).select('_id');

    const userDetailIds = userDetailsWithSearch.map((detail) => detail._id);

    // Search in User fields
    searchQuery = {
      $or: [
        { phoneNumber: searchRegex },
        { userDetailId: { $in: userDetailIds } },
      ],
    };
  }

  // Get total count for pagination
  const total = await User.countDocuments(searchQuery);

  // Get users with pagination
  const users = await User.find(searchQuery)
    .populate('userDetailId')
    .sort({ createdAt: -1 }) // Sort by newest first
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Fetch all cities for matching IDs to names in memory
  const allCities = await City.find({}).select('_id name').lean();
  const cityMap = {};
  allCities.forEach(c => {
    if (c && c._id) {
      cityMap[c._id.toString()] = c.name;
    }
  });

  // Fetch all industries for matching IDs to names in memory
  const allIndustries = await Industry.find({}).select('_id name').lean();
  const industryMap = {};
  allIndustries.forEach(ind => {
    if (ind && ind._id) {
      industryMap[ind._id.toString()] = ind.name;
    }
  });

  // Format user data
  const formattedUsers = users.map((user) => {
    const userObj = {
      _id: user._id,
      phoneNumber: user.phoneNumber,
      trafficSource: user.trafficSource || 'direct',
      assignedTrafficSource: user.assignedTrafficSource || null,
      isActive: user.isActive !== false,
      currentLocation: user.currentLocation,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      userDetails: null,
    };

    if (user.userDetailId) {
      let cityStr = null;
      const cityVal = user.userDetailId.city;
      if (cityVal) {
        cityStr = cityMap[cityVal.toString()] || cityVal.toString();
      }

      let industryStr = null;
      const industryVal = user.userDetailId.industry;
      if (industryVal) {
        industryStr = industryMap[industryVal.toString()] || industryVal.toString();
      }

      const isBiz = user.userDetailId.isBusinessProfile === true;
      userObj.userDetails = {
        _id: user.userDetailId._id,
        fullName: isBiz ? user.userDetailId.businessName : user.userDetailId.fullName,
        email: user.userDetailId.email,
        city: cityStr,
        religion: user.userDetailId.religion,
        status: user.userDetailId.status,
        gender: user.userDetailId.gender,
        dateOfBirth: user.userDetailId.dateOfBirth,
        preferredLanguage: user.userDetailId.preferredLanguage,
        habits: user.userDetailId.habits,
        interests: user.userDetailId.interests,
        skills: user.userDetailId.skills,
        industry: industryStr || 'N/A',
        company: user.userDetailId.company,
        profileImage: isBiz ? user.userDetailId.businessLogo : user.userDetailId.profileImage,
        originalPassword: user.userDetailId.originalPassword, // Include original password for admin
        isBusinessProfile: isBiz,
        businessName: user.userDetailId.businessName,
        businessLogo: user.userDetailId.businessLogo,
        businessCoverImage: user.userDetailId.businessCoverImage,
        businessTagline: user.userDetailId.businessTagline,
        businessCategory: user.userDetailId.businessCategory,
        businessDocument: user.userDetailId.businessDocument,
        businessApprovalStatus: isBiz ? (user.userDetailId.businessApprovalStatus || 'pending') : undefined,
        businessRejectionReason: user.userDetailId.businessRejectionReason,
        website: user.userDetailId.website,
        contactPerson: user.userDetailId.contactPerson,
        whatsappNumber: user.userDetailId.whatsappNumber,
        facebook: user.userDetailId.facebook,
        instagram: user.userDetailId.instagram,
        linkedIn: user.userDetailId.linkedIn,
        youtube: user.userDetailId.youtube,
        twitter: user.userDetailId.twitter,
      };
    }

    return userObj;
  });

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    users: formattedUsers,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Get all skills with pagination and search
 */
const getSkillsList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Get total count
  const total = await Skill.countDocuments(query);

  // Get skills with pagination
  const skills = await Skill.find(query)
    .sort({ name: 1 }) // Sort alphabetically
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    skills,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new skill
 */
const createSkill = async (skillData) => {
  // Normalize skill name to lowercase for uniqueness
  const normalizedName = skillData.name;

  // Check if skill already exists
  const existingSkill = await Skill.findOne({ name: normalizedName });
  if (existingSkill) {
    throw new Error('Skill with this name already exists');
  }

  const skill = await Skill.create({
    name: normalizedName,
    description: skillData.description || '',
    isActive: skillData.isActive !== undefined ? skillData.isActive : true,
  });

  return skill;
};

/**
 * Update a skill by ID
 */
const updateSkill = async (skillId, updateData) => {
  const skill = await Skill.findById(skillId);
  if (!skill) {
    throw new Error('Skill not found');
  }

  // If name is being updated, check for duplicates
  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingSkill = await Skill.findOne({
      name: normalizedName,
      _id: { $ne: skillId } // Exclude current skill
    });
    if (existingSkill) {
      throw new Error('Skill with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(skill, updateData);
  await skill.save();

  return skill;
};

/**
 * Delete a skill by ID
 */
const deleteSkill = async (skillId) => {
  const skill = await Skill.findById(skillId);
  if (!skill) {
    throw new Error('Skill not found');
  }

  await Skill.deleteOne({ _id: skillId });
  return { message: 'Skill deleted successfully' };
};

/**
 * Get a single skill by ID
 */
const getSkillById = async (skillId) => {
  const skill = await Skill.findById(skillId);
  if (!skill) {
    throw new Error('Skill not found');
  }
  return skill;
};

/**
 * Get all interests with pagination and search
 */
const getInterestsList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.name = searchRegex;
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Get total count
  const total = await Interest.countDocuments(query);

  // Get interests with pagination
  const interests = await Interest.find(query)
    .sort({ name: 1 }) // Sort alphabetically
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    interests,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new interest
 */
const createInterest = async (interestData) => {
  // Normalize interest name to lowercase for uniqueness
  const normalizedName = interestData.name;

  // Check if interest already exists
  const existingInterest = await Interest.findOne({ name: normalizedName });
  if (existingInterest) {
    throw new Error('Interest with this name already exists');
  }

  const interest = await Interest.create({
    name: normalizedName,
    isActive: interestData.isActive !== undefined ? interestData.isActive : true,
  });

  return interest;
};

/**
 * Update an interest by ID
 */
const updateInterest = async (interestId, updateData) => {
  const interest = await Interest.findById(interestId);
  if (!interest) {
    throw new Error('Interest not found');
  }

  // If name is being updated, check for duplicates
  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingInterest = await Interest.findOne({
      name: normalizedName,
      _id: { $ne: interestId } // Exclude current interest
    });
    if (existingInterest) {
      throw new Error('Interest with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(interest, updateData);
  await interest.save();

  return interest;
};

/**
 * Delete an interest by ID
 */
const deleteInterest = async (interestId) => {
  const interest = await Interest.findById(interestId);
  if (!interest) {
    throw new Error('Interest not found');
  }

  await Interest.deleteOne({ _id: interestId });
  return { message: 'Interest deleted successfully' };
};

/**
 * Get a single interest by ID
 */
const getInterestById = async (interestId) => {
  const interest = await Interest.findById(interestId);
  if (!interest) {
    throw new Error('Interest not found');
  }
  return interest;
};

/**
 * Get all cities with pagination and search
 */
const getCitiesList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.name = searchRegex;
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Get total count
  const total = await City.countDocuments(query);

  // Get cities with pagination — metro cities first, then alphabetical
  const cities = await City.find(query)
    .sort({ isMetro: -1, name: 1 })
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    cities,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new city
 */
const createCity = async (cityData) => {
  // Normalize city name to lowercase for uniqueness
  const normalizedName = cityData.name;

  // Check if city already exists
  const existingCity = await City.findOne({ name: normalizedName });
  if (existingCity) {
    throw new Error('City with this name already exists');
  }

  const city = await City.create({
    name: normalizedName,
    isMetro: cityData.isMetro !== undefined ? cityData.isMetro : false,
    isActive: cityData.isActive !== undefined ? cityData.isActive : true,
  });

  return city;
};

/**
 * Update a city by ID
 */
const updateCity = async (cityId, updateData) => {
  const city = await City.findById(cityId);
  if (!city) {
    throw new Error('City not found');
  }

  // If name is being updated, check for duplicates
  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingCity = await City.findOne({
      name: normalizedName,
      _id: { $ne: cityId } // Exclude current city
    });
    if (existingCity) {
      throw new Error('City with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(city, updateData);
  await city.save();

  return city;
};

/**
 * Delete a city by ID
 */
const deleteCity = async (cityId) => {
  const city = await City.findById(cityId);
  if (!city) {
    throw new Error('City not found');
  }

  await City.deleteOne({ _id: cityId });
  return { message: 'City deleted successfully' };
};

/**
 * Get a single city by ID
 */
const getCityById = async (cityId) => {
  const city = await City.findById(cityId);
  if (!city) {
    throw new Error('City not found');
  }
  return city;
};

/**
 * Get all habits with pagination and search
 */
const getHabitsList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Get total count
  const total = await Habit.countDocuments(query);

  // Get habits with pagination
  const habits = await Habit.find(query)
    .sort({ name: 1 }) // Sort alphabetically
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    habits,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new habit
 */
const createHabit = async (habitData) => {
  // Normalize habit name to lowercase for uniqueness
  const normalizedName = habitData.name;

  // Check if habit already exists
  const existingHabit = await Habit.findOne({ name: normalizedName });
  if (existingHabit) {
    throw new Error('Habit with this name already exists');
  }

  const habit = await Habit.create({
    name: normalizedName,
    description: habitData.description || '',
    isActive: habitData.isActive !== undefined ? habitData.isActive : true,
  });

  return habit;
};

/**
 * Update a habit by ID
 */
const updateHabit = async (habitId, updateData) => {
  const habit = await Habit.findById(habitId);
  if (!habit) {
    throw new Error('Habit not found');
  }

  // If name is being updated, check for duplicates
  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingHabit = await Habit.findOne({
      name: normalizedName,
      _id: { $ne: habitId } // Exclude current habit
    });
    if (existingHabit) {
      throw new Error('Habit with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(habit, updateData);
  await habit.save();

  return habit;
};

/**
 * Delete a habit by ID
 */
const deleteHabit = async (habitId) => {
  const habit = await Habit.findById(habitId);
  if (!habit) {
    throw new Error('Habit not found');
  }

  await Habit.deleteOne({ _id: habitId });
  return { message: 'Habit deleted successfully' };
};

/**
 * Get a single habit by ID
 */
const getHabitById = async (habitId) => {
  const habit = await Habit.findById(habitId);
  if (!habit) {
    throw new Error('Habit not found');
  }
  return habit;
};

/**
 * Get all companies with pagination and search
 */
const getCompaniesList = async ({ page = 1, limit = 10, search = '', isActive = null, industry = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Filter by industry if provided
  if (industry && industry.trim()) {
    query.industry = industry.trim();
  }

  // Get total count
  const total = await Company.countDocuments(query);

  // Get companies with pagination - industry is always populated in the response
  const companies = await Company.find(query)
    .populate({
      path: 'industry',
      select: '_id name description isActive createdAt updatedAt'
    })
    .sort({ name: 1 }) // Sort alphabetically
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    companies,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new company
 */
const createCompany = async (companyData) => {
  // Normalize company name to lowercase for uniqueness
  const normalizedName = companyData.name;

  // Check if company already exists
  const existingCompany = await Company.findOne({ name: normalizedName });
  if (existingCompany) {
    throw new Error('Company with this name already exists');
  }

  // Validate that industry exists
  if (companyData.industry) {
    const industry = await Industry.findById(companyData.industry);
    if (!industry) {
      throw new Error('Industry not found');
    }
  } else {
    throw new Error('Industry is required');
  }

  const company = await Company.create({
    name: normalizedName,
    description: companyData.description || '',
    industry: companyData.industry,
    isActive: companyData.isActive !== undefined ? companyData.isActive : true,
  });

  // Populate industry before returning
  await company.populate({
    path: 'industry',
    select: '_id name description isActive createdAt updatedAt'
  });

  return company;
};

/**
 * Update a company by ID
 */
const updateCompany = async (companyId, updateData) => {
  const company = await Company.findById(companyId);
  if (!company) {
    throw new Error('Company not found');
  }

  // If name is being updated, check for duplicates
  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingCompany = await Company.findOne({
      name: normalizedName,
      _id: { $ne: companyId } // Exclude current company
    });
    if (existingCompany) {
      throw new Error('Company with this name already exists');
    }
    updateData.name = normalizedName;
  }

  // If industry is being updated, validate that it exists
  if (updateData.industry) {
    const industry = await Industry.findById(updateData.industry);
    if (!industry) {
      throw new Error('Industry not found');
    }
  }

  Object.assign(company, updateData);
  await company.save();

  // Populate industry before returning
  await company.populate({
    path: 'industry',
    select: '_id name description isActive createdAt updatedAt'
  });

  return company;
};

/**
 * Delete a company by ID
 */
const deleteCompany = async (companyId) => {
  const company = await Company.findById(companyId);
  if (!company) {
    throw new Error('Company not found');
  }

  await Company.deleteOne({ _id: companyId });
  return { message: 'Company deleted successfully' };
};

/**
 * Get a single company by ID
 */
const getCompanyById = async (companyId) => {
  const company = await Company.findById(companyId)
    .populate({
      path: 'industry',
      select: '_id name description isActive createdAt updatedAt'
    });
  if (!company) {
    throw new Error('Company not found');
  }
  return company;
};

/**
 * Get all industries with pagination and search
 */
const getIndustriesList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Get total count
  const total = await Industry.countDocuments(query);

  // Get industries with pagination
  const industries = await Industry.find(query)
    .sort({ name: 1 }) // Sort alphabetically
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    industries,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new industry
 */
const createIndustry = async (industryData) => {
  // Normalize industry name to lowercase for uniqueness
  const normalizedName = industryData.name;

  // Check if industry already exists
  const existingIndustry = await Industry.findOne({ name: normalizedName });
  if (existingIndustry) {
    throw new Error('Industry with this name already exists');
  }

  const industry = await Industry.create({
    name: normalizedName,
    description: industryData.description || '',
    isActive: industryData.isActive !== undefined ? industryData.isActive : true,
  });

  return industry;
};

/**
 * Update an industry by ID
 */
const updateIndustry = async (industryId, updateData) => {
  const industry = await Industry.findById(industryId);
  if (!industry) {
    throw new Error('Industry not found');
  }

  // If name is being updated, check for duplicates
  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingIndustry = await Industry.findOne({
      name: normalizedName,
      _id: { $ne: industryId } // Exclude current industry
    });
    if (existingIndustry) {
      throw new Error('Industry with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(industry, updateData);
  await industry.save();

  return industry;
};

/**
 * Delete an industry by ID
 */
const deleteIndustry = async (industryId) => {
  const industry = await Industry.findById(industryId);
  if (!industry) {
    throw new Error('Industry not found');
  }

  await Industry.deleteOne({ _id: industryId });
  return { message: 'Industry deleted successfully' };
};

/**
 * Get a single industry by ID
 */
const getIndustryById = async (industryId) => {
  const industry = await Industry.findById(industryId);
  if (!industry) {
    throw new Error('Industry not found');
  }
  return industry;
};

/**
 * Get all cards with pagination and search
 */
const getCardsList = async ({ page = 1, limit = 10, search = '', isActive = null, category = '' } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  // Build search query
  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  // Filter by isActive if provided
  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  // Filter by category if provided
  if (category && category.trim()) {
    query.category = category.trim();
  }

  // Get total count
  const total = await Card.countDocuments(query);

  // Get cards with pagination
  const cards = await Card.find(query)
    .populate('category')
    .sort({ createdAt: -1 }) // Sort by newest first
    .skip(skip)
    .limit(limitNum)
    .lean();

  // Calculate pagination metadata
  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    cards,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new card
 * logo_image should already contain the Cloudinary URL from the uploaded file
 */
const createCard = async (cardData) => {
  const card = await Card.create({
    name: cardData.name,
    description: cardData.description || '',
    logo_image: cardData.logo_image, // Cloudinary URL from file upload
    offer_image: cardData.offer_image || null, // Cloudinary URL from file upload
    ad_image: cardData.ad_image || null, // Cloudinary URL from file upload
    url: cardData.url.trim(),
    features: cardData.features || [],
    eligibles: cardData.eligibles || [],
    targetAgeMin: cardData.targetAgeMin !== undefined && cardData.targetAgeMin !== null ? parseInt(cardData.targetAgeMin, 10) : null,
    targetAgeMax: cardData.targetAgeMax !== undefined && cardData.targetAgeMax !== null ? parseInt(cardData.targetAgeMax, 10) : null,
    targetCities: cardData.targetCities || [],
    targetPositions: cardData.targetPositions || [],
    isActive: cardData.isActive !== undefined ? (cardData.isActive === 'true' || cardData.isActive === true) : true,
    showInPopup: cardData.showInPopup !== undefined ? (cardData.showInPopup === 'true' || cardData.showInPopup === true) : true,
    showInMailer: cardData.showInMailer !== undefined ? (cardData.showInMailer === 'true' || cardData.showInMailer === true) : true,
    mailerDaysOfWeek: (() => {
      let days = cardData.mailerDaysOfWeek;
      if (typeof days === 'string') {
        try { days = JSON.parse(days); } catch (e) { days = days.split(',').map(Number); }
      }
      return Array.isArray(days) ? days.map(Number).filter(d => !isNaN(d) && d >= 0 && d <= 6) : [0, 1, 2, 3, 4, 5, 6];
    })(),
    category: cardData.category && cardData.category !== '' && cardData.category !== 'null' ? cardData.category : null,
    customHtml: cardData.customHtml || null,
    customSubject: cardData.customSubject || null,
  });

  return card;
};

/**
 * Update a card by ID
 */
const updateCard = async (cardId, updateData, files = null) => {
  const card = await Card.findById(cardId);
  if (!card) {
    throw new Error('Card not found');
  }

  // Handle logo_image file upload
  const logoFile = files && files['logo_image'] ? files['logo_image'][0] : null;
  if (logoFile && logoFile.path) {
    // Delete old image if it exists
    if (card.logo_image) {
      await deleteFromCloudinary(card.logo_image);
    }
    updateData.logo_image = logoFile.path;
  }

  // Handle offer_image file upload
  const offerFile = files && files['offer_image'] ? files['offer_image'][0] : null;
  if (offerFile && offerFile.path) {
    // Delete old image if it exists
    if (card.offer_image) {
      await deleteFromCloudinary(card.offer_image);
    }
    updateData.offer_image = offerFile.path;
  }

  // Handle ad_image file upload
  const adFile = files && files['ad_image'] ? files['ad_image'][0] : null;
  if (adFile && adFile.path) {
    if (card.ad_image) {
      await deleteFromCloudinary(card.ad_image);
    }
    updateData.ad_image = adFile.path;
  }

  // Trim string fields if provided
  if (updateData.name) {
    updateData.name = updateData.name.trim();
  }
  if (updateData.description !== undefined) {
    updateData.description = updateData.description.trim();
  }
  if (updateData.logo_image !== undefined && (!files || !files['logo_image'])) {
    // Only trim if it's a URL string, not a file upload
    updateData.logo_image = updateData.logo_image.trim();
  }
  if (updateData.offer_image !== undefined && (!files || !files['offer_image'])) {
    // Only trim if it's a URL string, not a file upload
    updateData.offer_image = updateData.offer_image ? updateData.offer_image.trim() : null;
  }
  if (updateData.ad_image !== undefined && (!files || !files['ad_image'])) {
    updateData.ad_image = updateData.ad_image ? updateData.ad_image.trim() : null;
  }
  if (updateData.url !== undefined) {
    updateData.url = updateData.url.trim();
  }
  if (updateData.features !== undefined && Array.isArray(updateData.features)) {
    updateData.features = updateData.features.map(f => f.trim()).filter(f => f.length > 0);
  }
  if (updateData.eligibles !== undefined && Array.isArray(updateData.eligibles)) {
    updateData.eligibles = updateData.eligibles.map(e => e.trim()).filter(e => e.length > 0);
  }
  if (updateData.targetCities !== undefined && Array.isArray(updateData.targetCities)) {
    updateData.targetCities = updateData.targetCities.map(c => c.trim()).filter(c => c.length > 0);
  }
  if (updateData.targetPositions !== undefined && Array.isArray(updateData.targetPositions)) {
    updateData.targetPositions = updateData.targetPositions.map(p => p.trim()).filter(p => p.length > 0);
  }
  if (updateData.targetAgeMin !== undefined) {
    updateData.targetAgeMin = updateData.targetAgeMin !== null && updateData.targetAgeMin !== '' ? parseInt(updateData.targetAgeMin, 10) : null;
  }
  if (updateData.targetAgeMax !== undefined) {
    updateData.targetAgeMax = updateData.targetAgeMax !== null && updateData.targetAgeMax !== '' ? parseInt(updateData.targetAgeMax, 10) : null;
  }

  // Parse booleans explicitly from form-data / JSON
  if (updateData.isActive !== undefined) {
    updateData.isActive = updateData.isActive === 'true' || updateData.isActive === true;
  }
  if (updateData.showInPopup !== undefined) {
    updateData.showInPopup = updateData.showInPopup === 'true' || updateData.showInPopup === true;
  }
  if (updateData.showInMailer !== undefined) {
    updateData.showInMailer = updateData.showInMailer === 'true' || updateData.showInMailer === true;
  }
  if (updateData.mailerDaysOfWeek !== undefined) {
    let days = updateData.mailerDaysOfWeek;
    if (typeof days === 'string') {
      try { days = JSON.parse(days); } catch (e) { days = days.split(',').map(Number); }
    }
    updateData.mailerDaysOfWeek = Array.isArray(days)
      ? days.map(Number).filter(d => !isNaN(d) && d >= 0 && d <= 6)
      : [0, 1, 2, 3, 4, 5, 6];
  }
  if (updateData.category !== undefined) {
    updateData.category = updateData.category && updateData.category !== '' && updateData.category !== 'null' ? updateData.category : null;
  }
  if (updateData.customHtml !== undefined) {
    updateData.customHtml = updateData.customHtml ? updateData.customHtml.trim() : null;
  }
  if (updateData.customSubject !== undefined) {
    updateData.customSubject = updateData.customSubject ? updateData.customSubject.trim() : null;
  }

  Object.assign(card, updateData);
  await card.save();

  return card;
};

/**
 * Delete a card by ID
 */
const deleteCard = async (cardId) => {
  const card = await Card.findById(cardId);
  if (!card) {
    throw new Error('Card not found');
  }

  await Card.deleteOne({ _id: cardId });
  return { message: 'Card deleted successfully' };
};

/**
 * Get a single card by ID
 */
const getCardById = async (cardId) => {
  const card = await Card.findById(cardId);
  if (!card) {
    throw new Error('Card not found');
  }
  return card;
};

/**
 * Canonical onboarding funnel filters on UserDetail shared across Dashboard & Broadcast.
 * Step 1: OTP Done (User doc exists)
 * Step 2: Email Verified (VERIFIED_EMAIL_DETAIL_FILTER)
 * Step 3: Basic Profile Done (BASIC_PROFILE_DONE_DETAIL_FILTER)
 * Step 4: Complete Profile Done (not matching FULL_PROFILE_INCOMPLETE_DETAIL_FILTER)
 */
const VERIFIED_EMAIL_DETAIL_FILTER = {
  email: { $exists: true, $nin: [null, ''] },
  isEmailVerified: true
};

// Matches user.controller.js (getProfileProgress) and auth.service.js so Google OAuth
// auto-populated fullName without gender/city/dateOfBirth is not misclassified as Basic Done.
const BASIC_PROFILE_DONE_DETAIL_FILTER = {
  $or: [
    { lastCompletedStep: { $gte: 1 } },
    { isProfileComplete: true },
    {
      fullName: { $exists: true, $nin: [null, ''] },
      $or: [
        { gender: { $exists: true, $nin: [null, ''] } },
        { city: { $exists: true, $ne: null } },
        { dateOfBirth: { $exists: true, $ne: null } }
      ]
    },
    { businessName: { $exists: true, $nin: [null, ''] } }
  ]
};

const FULL_PROFILE_INCOMPLETE_DETAIL_FILTER = {
  $or: [
    { profileImage: { $exists: false } },
    { profileImage: '' },
    { profileImage: null },
    { isProfileComplete: false }
  ]
};

/**
 * Helper to build an active user query filter based on recent login / app activity
 * If user registered 5 months ago but logged in recently, they are considered active.
 */
const buildActiveUserTimeFilter = (days) => {
  if (days === 'all' || !days) return null;
  const daysNum = parseInt(days, 10);
  if (isNaN(daysNum)) return null;
  const date = new Date();
  date.setDate(date.getDate() - daysNum);
  return {
    $or: [
      { lastActiveAt: { $gte: date } },
      { updatedAt: { $gte: date } }
    ]
  };
};

const buildAgeDobFilter = (minAge, maxAge) => {
  const min = parseInt(minAge, 10);
  const max = parseInt(maxAge, 10);
  const hasMin = !Number.isNaN(min) && min > 0;
  const hasMax = !Number.isNaN(max) && max > 0;
  if (!hasMin && !hasMax) return null;

  const now = new Date();
  const dobFilter = {};
  if (hasMin) {
    dobFilter.$lte = new Date(now.getFullYear() - min, now.getMonth(), now.getDate(), 23, 59, 59, 999);
  }
  if (hasMax) {
    dobFilter.$gte = new Date(now.getFullYear() - max - 1, now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
  }
  return dobFilter;
};

const broadcastOfferEmail = async (title, description, imageUrl = null, offerUrl = null, days = 'all', useTemplate = true, minAge = '', maxAge = '') => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  const detailFilter = { email: { $exists: true, $ne: null, $ne: '' }, isEmailVerified: true };
  const dobFilter = buildAgeDobFilter(minAge, maxAge);
  if (dobFilter) {
    detailFilter.dateOfBirth = dobFilter;
  }

  // Collect all user emails that are verified and not null/empty
  const userDetails = await UserDetail.find(detailFilter)
    .select('_id email')
    .lean();

  const detailIds = userDetails.map((u) => u._id);
  query.userDetailId = { $in: detailIds };

  const users = await User.find(query)
    .populate('userDetailId', 'email')
    .select('userDetailId')
    .lean();

  const emails = users.map((u) => u.userDetailId?.email).filter(Boolean);
  const result = await sendBroadcastOfferEmail(emails, title, description, imageUrl, offerUrl, useTemplate);
  return { totalEmails: emails.length, ...result };
};

const getAuthBanners = async () => {
  return await AuthBanner.find().sort({ createdAt: -1 }).lean();
};

const createAuthBanner = async ({ imageUrl, cloudinaryPublicId, type, width, height }) => {
  return await AuthBanner.create({ imageUrl, cloudinaryPublicId, type, width, height, isActive: true });
};

const deleteAuthBanner = async (id) => {
  const banner = await AuthBanner.findById(id);
  if (!banner) throw new Error('Banner not found');
  await deleteFromCloudinary(banner.cloudinaryPublicId);
  await AuthBanner.deleteOne({ _id: id });
  return { message: 'Banner deleted' };
};

const toggleAuthBanner = async (id) => {
  const banner = await AuthBanner.findById(id);
  if (!banner) throw new Error('Banner not found');
  banner.isActive = !banner.isActive;
  await banner.save();
  return banner;
};

const getActiveAuthBanners = async (type) => {
  const query = { isActive: true };
  if (type) query.type = type;
  return await AuthBanner.find(query).lean();
};

const buildIncompleteSmsStageDetailFilter = (stage = 'incomplete_profile') => {
  if (stage === 'email_verified') {
    return {
      ...VERIFIED_EMAIL_DETAIL_FILTER,
      $nor: BASIC_PROFILE_DONE_DETAIL_FILTER.$or
    };
  }

  if (stage === 'basic_profile') {
    return {
      $and: [
        BASIC_PROFILE_DONE_DETAIL_FILTER,
        FULL_PROFILE_INCOMPLETE_DETAIL_FILTER
      ]
    };
  }

  return FULL_PROFILE_INCOMPLETE_DETAIL_FILTER;
};

const buildIncompleteSmsUserQuery = async (days, stage = 'incomplete_profile') => {
  const query = {
    phoneNumber: { $exists: true, $nin: ['', null] }
  };

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  if (stage === 'otp_verified') {
    const progressedDetails = await UserDetail.find({
      $or: [VERIFIED_EMAIL_DETAIL_FILTER, BASIC_PROFILE_DONE_DETAIL_FILTER]
    })
      .select('_id')
      .lean();
    const progressedIds = progressedDetails.map(d => d._id);
    if (progressedIds.length > 0) {
      query.userDetailId = { $nin: progressedIds };
    }
    return query;
  }

  const matchingDetails = await UserDetail.find(buildIncompleteSmsStageDetailFilter(stage))
    .select('_id')
    .lean();

  const detailIds = matchingDetails.map(d => d._id);
  if (detailIds.length === 0) return null;

  query.userDetailId = { $in: detailIds };
  return query;
};

/**
 * Get count of users with incomplete profiles based on active duration & stage
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 * @param {string} stage - 'email_verified' | 'basic_profile' | 'incomplete_profile'
 */
const getIncompleteProfileUsersCount = async (days = 'all', stage = 'incomplete_profile') => {
  const query = await buildIncompleteSmsUserQuery(days, stage);
  if (!query) return 0;
  return await User.countDocuments(query);
};

/**
 * Get list of users with incomplete profiles for SMS broadcast
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 * @param {string} stage - 'email_verified' | 'basic_profile' | 'incomplete_profile'
 */
const getIncompleteProfileUsers = async (days = 'all', stage = 'incomplete_profile') => {
  const query = await buildIncompleteSmsUserQuery(days, stage);
  if (!query) return [];

  const users = await User.find(query)
    .populate('userDetailId', 'fullName businessName')
    .select('phoneNumber userDetailId')
    .lean();

  return users.map(user => ({
    phoneNumber: user.phoneNumber,
    fullName: user.userDetailId?.fullName || user.userDetailId?.businessName || 'User'
  }));
};

/**
 * Get count of all users based on active duration
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getUsersCountByRegistration = async (days, minAge = '', maxAge = '') => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  const dobFilter = buildAgeDobFilter(minAge, maxAge);
  if (dobFilter) {
    const matchingDetails = await UserDetail.find({ dateOfBirth: dobFilter }).select('_id').lean();
    query.userDetailId = { $in: matchingDetails.map(d => d._id) };
  }

  return await User.countDocuments(query);
};

/**
 * Get list of all users filtered by active duration & optional age range for SMS/WhatsApp broadcast
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getUsersByRegistration = async (days, minAge = '', maxAge = '') => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  const dobFilter = buildAgeDobFilter(minAge, maxAge);
  if (dobFilter) {
    const matchingDetails = await UserDetail.find({ dateOfBirth: dobFilter }).select('_id').lean();
    query.userDetailId = { $in: matchingDetails.map(d => d._id) };
  }

  // Get users with their phone numbers and populated details
  const users = await User.find(query)
    .populate('userDetailId', 'fullName email')
    .select('phoneNumber userDetailId')
    .lean();

  return users.map(user => ({
    phoneNumber: user.phoneNumber,
    email: user.userDetailId?.email,
    fullName: user.userDetailId?.fullName || 'User'
  }));
};


/**
 * Get count of users with email addresses based on active duration & optional age range
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getEmailUsersCountByRegistration = async (days, minAge = '', maxAge = '') => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  const detailFilter = {
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: true
  };
  const dobFilter = buildAgeDobFilter(minAge, maxAge);
  if (dobFilter) {
    detailFilter.dateOfBirth = dobFilter;
  }

  // Find user details that have a registered & verified email
  const emailDetails = await UserDetail.find(detailFilter).select('_id');

  const detailIds = emailDetails.map(d => d._id);
  query.userDetailId = { $in: detailIds };

  return await User.countDocuments(query);
};

/**
 * Get list of users with email addresses filtered by active duration for Email broadcast
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getEmailUsersByRegistration = async (days) => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  // Find user details that have a registered & verified email
  const emailDetails = await UserDetail.find({
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: true
  }).select('_id email fullName');

  const detailIds = emailDetails.map(d => d._id);
  query.userDetailId = { $in: detailIds };

  const users = await User.find(query)
    .populate('userDetailId', 'fullName email')
    .select('userDetailId')
    .lean();

  return users.map(user => ({
    email: user.userDetailId?.email,
    fullName: user.userDetailId?.fullName || 'User'
  })).filter(user => user.email);
};

/**
 * Get count of users with email addresses who are not yet verified filtered by active duration
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getUnverifiedEmailUsersCountByRegistration = async (days) => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  // Find user details that have a registered email but isEmailVerified is false or not true
  const emailDetails = await UserDetail.find({
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: { $ne: true }
  }).select('_id');

  const detailIds = emailDetails.map(d => d._id);
  query.userDetailId = { $in: detailIds };

  return await User.countDocuments(query);
};

/**
 * Get list of unverified email users for Verification Email broadcast
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getUnverifiedEmailUsersByRegistration = async (days) => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  // Find user details with unverified email addresses
  const emailDetails = await UserDetail.find({
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: { $ne: true }
  }).select('_id email fullName emailVerificationToken');

  const detailIds = emailDetails.map(d => d._id);
  query.userDetailId = { $in: detailIds };

  const users = await User.find(query)
    .populate('userDetailId', 'fullName email emailVerificationToken')
    .select('userDetailId')
    .lean();

  return users.map(user => ({
    userDetailId: user.userDetailId?._id,
    email: user.userDetailId?.email,
    fullName: user.userDetailId?.fullName || 'User',
    emailVerificationToken: user.userDetailId?.emailVerificationToken
  })).filter(user => user.email);
};

const ASK_POST_FILTER = {
  isApproved: true,
  postType: { $ne: 'share' },
  'targetSegments.postType': { $ne: 'share' }
};

const SHARE_POST_FILTER = {
  isApproved: true,
  $or: [
    { postType: 'share' },
    { 'targetSegments.postType': 'share' }
  ]
};

/**
 * Get core platform metrics snapshot for Admin Dashboard
 * @returns {Promise<Object>} Object containing stats counts
 */
const getDashboardStats = async () => {
  const [
    totalUsers,
    totalConnections,
    pendingConnectionRequestDocs,
    totalLikes,
    totalOffers,
    totalAskedItems,
    totalSharedItems,
    askShareEngagementAgg,
    totalChatMessages,
    chatConversationsAgg,
    incompleteDetails,
    totalBusinesses,
    verifiedBusinesses,
    pendingBusinesses,
    totalOfferClicks,
    adClicksAgg,
    totalReshares,
    notificationMailsAgg
  ] = await Promise.all([
    User.countDocuments({}),
    UserConnections.countDocuments({}),
    UserRequests.find({ status: 'pending' })
      .populate('senderId', 'userDetailId')
      .populate('receiverId', 'userDetailId')
      .select('senderId receiverId')
      .lean(),
    UserLikes.countDocuments({}),
    Card.countDocuments({}),
    Post.countDocuments(ASK_POST_FILTER),
    Post.countDocuments(SHARE_POST_FILTER),
    Post.aggregate([
      { $match: { isApproved: true } },
      {
        $project: {
          views: { $ifNull: ['$views', 0] },
          responses: {
            $max: [
              { $ifNull: ['$commentsCount', 0] },
              { $size: { $ifNull: ['$comments', []] } }
            ]
          },
          isShare: {
            $or: [
              { $eq: ['$postType', 'share'] },
              { $eq: ['$targetSegments.postType', 'share'] }
            ]
          }
        }
      },
      {
        $group: {
          _id: null,
          totalAskShareViews: { $sum: '$views' },
          totalAskShareResponses: { $sum: '$responses' },
          totalShareViews: { $sum: { $cond: ['$isShare', '$views', 0] } }
        }
      }
    ]),
    UserChat.countDocuments({}),
    UserChat.aggregate([
      {
        $match: {
          $expr: { $ne: ['$senderId', '$receiverId'] }
        }
      },
      {
        $project: {
          userA: { $cond: [{ $lt: ['$senderId', '$receiverId'] }, '$senderId', '$receiverId'] },
          userB: { $cond: [{ $lt: ['$senderId', '$receiverId'] }, '$receiverId', '$senderId'] },
          senderId: 1
        }
      },
      {
        $group: {
          _id: { userA: '$userA', userB: '$userB' },
          senders: { $addToSet: '$senderId' }
        }
      },
      {
        $match: {
          $expr: { $gte: [{ $size: '$senders' }, 2] }
        }
      },
      { $count: 'count' }
    ]),
    UserDetail.find({
      $or: [
        { profileImage: { $exists: false } },
        { profileImage: '' },
        { profileImage: null },
        { isProfileComplete: false }
      ]
    }).select('_id'),
    UserDetail.countDocuments({ isBusinessProfile: true }),
    UserDetail.countDocuments({ isBusinessProfile: true, businessApprovalStatus: 'approved' }),
    UserDetail.countDocuments({
      isBusinessProfile: true,
      $or: [
        { businessApprovalStatus: 'pending' },
        { businessApprovalStatus: { $exists: false } },
        { businessApprovalStatus: null }
      ]
    }),
    CardClick.countDocuments({ source: { $ne: 'ad' } }),
    Card.aggregate([
      { $group: { _id: null, totalAdClicks: { $sum: { $ifNull: ['$adClicks', 0] } } } }
    ]),
    Post.countDocuments({ sharedPostId: { $ne: null } }),
    MailQueue.aggregate([
      {
        $match: {
          status: 'sent',
          type: { $in: ['ASK_SHARE', 'OFFER_OF_THE_DAY', 'CITY_INDUSTRY_SNAPSHOT'] }
        }
      },
      { $group: { _id: '$type', count: { $sum: 1 } } }
    ])
  ]);

  const mailCountMap = {};
  notificationMailsAgg.forEach(item => {
    mailCountMap[item._id] = item.count;
  });
  const askShareMailsSent = mailCountMap.ASK_SHARE || 0;
  const offerMailsSent = mailCountMap.OFFER_OF_THE_DAY || 0;
  const peopleMailsSent = mailCountMap.CITY_INDUSTRY_SNAPSHOT || 0;
  const totalNotificationMails = askShareMailsSent + offerMailsSent + peopleMailsSent;

  const totalChatConversations = chatConversationsAgg[0]?.count || 0;
  const totalAdClicks = adClicksAgg[0]?.totalAdClicks || 0;
  const totalShareViews = askShareEngagementAgg[0]?.totalShareViews || 0;
  const totalAskShareViews = askShareEngagementAgg[0]?.totalAskShareViews || 0;
  const totalAskShareResponses = askShareEngagementAgg[0]?.totalAskShareResponses || 0;

  const incompleteIds = incompleteDetails.map(d => d._id);
  const [verifiedDetails, basicDetails, interestDetails, industryDetails] = await Promise.all([
    UserDetail.find(VERIFIED_EMAIL_DETAIL_FILTER).select('_id').lean(),
    UserDetail.find(BASIC_PROFILE_DONE_DETAIL_FILTER).select('_id').lean(),
    UserDetail.find({
      interests: { $elemMatch: { $type: 'string', $regex: /\S/ } }
    }).select('_id').lean(),
    UserDetail.find({
      $or: [
        { industry: { $type: 'objectId' } },
        { industry: { $type: 'string', $regex: /\S/ } }
      ]
    }).select('_id').lean()
  ]);
  const verifiedIds = verifiedDetails.map(d => d._id);
  const basicIds = basicDetails.map(d => d._id);
  const interestDetailIds = interestDetails.map(d => d._id);
  const industryDetailIds = industryDetails.map(d => d._id);

  const [
    totalCompleteProfiles,
    totalEmailVerifiedUsers,
    totalBasicProfileUsers,
    totalUsersWithInterests,
    totalUsersWithIndustry
  ] = await Promise.all([
    User.countDocuments({
      userDetailId: { $exists: true, $ne: null, $nin: incompleteIds }
    }),
    User.countDocuments({
      userDetailId: { $exists: true, $ne: null, $in: verifiedIds }
    }),
    User.countDocuments({
      userDetailId: { $exists: true, $ne: null, $in: basicIds }
    }),
    User.countDocuments({
      userDetailId: { $exists: true, $ne: null, $in: interestDetailIds }
    }),
    User.countDocuments({
      userDetailId: { $exists: true, $ne: null, $in: industryDetailIds }
    })
  ]);

  const emailVerifiedPercentage = totalUsers > 0
    ? parseFloat(((totalEmailVerifiedUsers / totalUsers) * 100).toFixed(1))
    : 0;
  const basicProfilePercentage = totalUsers > 0
    ? parseFloat(((totalBasicProfileUsers / totalUsers) * 100).toFixed(1))
    : 0;

  const completeProfilePercentage = totalUsers > 0
    ? parseFloat(((totalCompleteProfiles / totalUsers) * 100).toFixed(1))
    : 0;

  // Completion rate against NEW profiles (signups in the last 7 days), rather than
  // the all-time total — surfaced on the dashboard's "Completed Profiles" box.
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const [newProfilesLast7Days, newCompleteProfilesLast7Days] = await Promise.all([
    User.countDocuments({ createdAt: { $gte: sevenDaysAgo } }),
    User.countDocuments({
      createdAt: { $gte: sevenDaysAgo },
      userDetailId: { $exists: true, $ne: null, $nin: incompleteIds }
    })
  ]);

  const newProfilesCompletionPercentage = newProfilesLast7Days > 0
    ? parseFloat(((newCompleteProfilesLast7Days / newProfilesLast7Days) * 100).toFixed(1))
    : 0;

  const totalCompletedUserProfiles = await UserDetail.countDocuments({ isProfileComplete: true });
  const completedVerifiedProfiles = await UserDetail.countDocuments({
    isProfileComplete: true,
    isEmailVerified: true
  });

  const completedVerifiedEmailPercentage = totalCompletedUserProfiles > 0
    ? parseFloat(((completedVerifiedProfiles / totalCompletedUserProfiles) * 100).toFixed(1))
    : 0;

  const totalConnectionRequests = pendingConnectionRequestDocs.length;
  const totalIncomingConnectionRequests = pendingConnectionRequestDocs.filter(
    r => r.senderId && r.senderId.userDetailId
  ).length;
  const totalPendingConnectionRequests = pendingConnectionRequestDocs.filter(
    r => r.receiverId && r.receiverId.userDetailId
  ).length;

  return {
    totalUsers,
    totalConnections,
    totalConnectionRequests,
    totalIncomingConnectionRequests,
    totalPendingConnectionRequests,
    totalLikes,
    totalOffers,
    totalAskedItems,
    totalSharedItems,
    totalShareViews,
    totalAskShareViews,
    totalAskShareResponses,
    totalChatMessages,
    totalChatConversations,
    totalCompleteProfiles,
    totalEmailVerifiedUsers,
    emailVerifiedPercentage,
    totalBasicProfileUsers,
    basicProfilePercentage,
    totalUsersWithInterests,
    totalUsersWithIndustry,
    totalIncompleteProfiles: totalUsers - totalCompleteProfiles,
    completeProfilePercentage,
    completedVerifiedProfiles,
    completedVerifiedEmailPercentage,
    newProfilesLast7Days,
    newCompleteProfilesLast7Days,
    newProfilesCompletionPercentage,
    totalBusinesses,
    verifiedBusinesses,
    pendingBusinesses,
    totalOfferClicks,
    totalAdClicks,
    totalReshares,
    totalNotificationMails,
    askShareMailsSent,
    offerMailsSent,
    peopleMailsSent
  };
};

/**
 * Get daily stats counts for the last 7 days for a specific statistic
 * @param {string} statId - ID of the statistic to get trend for
 * @returns {Promise<Array>} Array of { date: string, count: number }
 */
const getStatsTrend = async (statId) => {
  const trends = [];

  // Generate date ranges for the last 7 days (including today)
  for (let i = 6; i >= 0; i--) {
    const start = new Date();
    start.setDate(start.getDate() - i);
    start.setHours(0, 0, 0, 0);

    const end = new Date();
    end.setDate(end.getDate() - i);
    end.setHours(23, 59, 59, 999);

    const label = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    trends.push({ start, end, label });
  }

  if (statId === 'asked-shared') {
    const results = await Promise.all(
      trends.map(async (t) => {
        const [askedCount, sharedCount] = await Promise.all([
          Post.countDocuments({ ...ASK_POST_FILTER, createdAt: { $gte: t.start, $lte: t.end } }),
          Post.countDocuments({ ...SHARE_POST_FILTER, createdAt: { $gte: t.start, $lte: t.end } })
        ]);
        return {
          date: t.label,
          askedCount,
          sharedCount,
          count: askedCount + sharedCount
        };
      })
    );
    return results;
  }

  if (statId === 'likes-shares') {
    const results = await Promise.all(
      trends.map(async (t) => {
        const [likesCount, sharesCount] = await Promise.all([
          UserLikes.countDocuments({ createdAt: { $gte: t.start, $lte: t.end } }),
          Post.countDocuments({ sharedPostId: { $ne: null }, createdAt: { $gte: t.start, $lte: t.end } })
        ]);
        return {
          date: t.label,
          likesCount,
          sharesCount,
          count: likesCount + sharesCount
        };
      })
    );
    return results;
  }

  if (statId === 'notification-mails') {
    const results = await Promise.all(
      trends.map(async (t) => {
        const agg = await MailQueue.aggregate([
          {
            $match: {
              status: 'sent',
              type: { $in: ['ASK_SHARE', 'OFFER_OF_THE_DAY', 'CITY_INDUSTRY_SNAPSHOT'] },
              $or: [
                { sentAt: { $gte: t.start, $lte: t.end } },
                { sentAt: null, createdAt: { $gte: t.start, $lte: t.end } }
              ]
            }
          },
          { $group: { _id: '$type', count: { $sum: 1 } } }
        ]);
        const counts = {};
        agg.forEach(item => { counts[item._id] = item.count; });
        const askShareCount = counts.ASK_SHARE || 0;
        const offersCount = counts.OFFER_OF_THE_DAY || 0;
        const peopleCount = counts.CITY_INDUSTRY_SNAPSHOT || 0;
        return {
          date: t.label,
          askShareCount,
          offersCount,
          peopleCount,
          count: askShareCount + offersCount + peopleCount
        };
      })
    );
    return results;
  }

  // Complete-profiles trend tracks the registration funnel:
  // A. OTP Done (new signups)
  // B. EMAIL Verified
  // C. BASIC PROFILE (Step 1+)
  // D. FULL PROFILE (all steps completed with image)
  if (statId === 'complete-profiles') {
    const [incompleteDetails, verifiedDetails, basicDetails] = await Promise.all([
      UserDetail.find(FULL_PROFILE_INCOMPLETE_DETAIL_FILTER).select('_id').lean(),
      UserDetail.find(VERIFIED_EMAIL_DETAIL_FILTER).select('_id').lean(),
      UserDetail.find(BASIC_PROFILE_DONE_DETAIL_FILTER).select('_id').lean()
    ]);
    const incompleteIds = incompleteDetails.map(d => d._id);
    const verifiedIds = verifiedDetails.map(d => d._id);
    const basicIds = basicDetails.map(d => d._id);

    const results = await Promise.all(
      trends.map(async (t) => {
        const [otpDone, emailVerified, basicProfile, fullProfile] = await Promise.all([
          User.countDocuments({ createdAt: { $gte: t.start, $lte: t.end } }),
          User.countDocuments({
            createdAt: { $gte: t.start, $lte: t.end },
            userDetailId: { $exists: true, $ne: null, $in: verifiedIds }
          }),
          User.countDocuments({
            createdAt: { $gte: t.start, $lte: t.end },
            userDetailId: { $exists: true, $ne: null, $in: basicIds }
          }),
          User.countDocuments({
            createdAt: { $gte: t.start, $lte: t.end },
            userDetailId: { $exists: true, $ne: null, $nin: incompleteIds }
          })
        ]);
        const emailVerifiedPercentage = otpDone > 0 ? parseFloat(((emailVerified / otpDone) * 100).toFixed(1)) : 0;
        const basicProfilePercentage = otpDone > 0 ? parseFloat(((basicProfile / otpDone) * 100).toFixed(1)) : 0;
        const fullProfilePercentage = otpDone > 0 ? parseFloat(((fullProfile / otpDone) * 100).toFixed(1)) : 0;

        return {
          date: t.label,
          rawDate: t.start.toISOString().split('T')[0],
          otpDone,
          emailVerified,
          basicProfile,
          fullProfile,
          emailVerifiedPercentage,
          basicProfilePercentage,
          fullProfilePercentage,
          // Retaining backwards compatible fields
          count: fullProfile,
          newSignups: otpDone,
          percentage: fullProfilePercentage,
          completedVerified: emailVerified,
          verifiedEmailPercentage: emailVerifiedPercentage
        };
      })
    );
    return results;
  }

  let businessDetailIds = [];
  if (statId === 'businesses') {
    const businessDetails = await UserDetail.find({ isBusinessProfile: true }).select('_id').lean();
    businessDetailIds = businessDetails.map(d => d._id);
  }

  // Helper to count documents in date range for specified statId
  const getCountForRange = async (start, end) => {
    switch (statId) {
      case 'users':
        return await User.countDocuments({ createdAt: { $gte: start, $lte: end } });
      case 'businesses':
        return await User.countDocuments({
          userDetailId: { $in: businessDetailIds },
          createdAt: { $gte: start, $lte: end }
        });
      case 'connections':
        return await UserConnections.countDocuments({ createdAt: { $gte: start, $lte: end } });
      case 'likes':
        return await UserLikes.countDocuments({ createdAt: { $gte: start, $lte: end } });
      case 'offers':
        return await Card.countDocuments({ createdAt: { $gte: start, $lte: end } });
      case 'asked':
        return await Post.countDocuments({ ...ASK_POST_FILTER, createdAt: { $gte: start, $lte: end } });
      case 'shared':
        return await Post.countDocuments({ ...SHARE_POST_FILTER, createdAt: { $gte: start, $lte: end } });
      case 'messages':
        return await UserChat.countDocuments({ createdAt: { $gte: start, $lte: end } });
      case 'offer-clicks':
        return await CardClick.countDocuments({ createdAt: { $gte: start, $lte: end } });
      default:
        throw new Error('Invalid statistic ID');
    }
  };

  // Run queries in parallel
  const results = await Promise.all(
    trends.map(async (t) => {
      const count = await getCountForRange(t.start, t.end);
      return {
        date: t.label,
        count
      };
    })
  );

  return results;
};

/**
 * Get daily registration and complete profile counts for the last 7 days for a specific traffic source
 * @param {string} source - Traffic source parameter
 * @returns {Promise<Array>} Array of trend points
 */
const getTrafficSourceTrend = async (source, days = 7) => {
  const numDays = [7, 30, 60, 90].includes(parseInt(days, 10)) ? parseInt(days, 10) : 7;
  const trends = [];

  // Generate date ranges for the last N days (including today)
  for (let i = numDays - 1; i >= 0; i--) {
    const start = new Date();
    start.setDate(start.getDate() - i);
    start.setHours(0, 0, 0, 0);

    const end = new Date();
    end.setDate(end.getDate() - i);
    end.setHours(23, 59, 59, 999);

    const label = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    trends.push({ start, end, label });
  }

  // Find incomplete user details
  const incompleteDetails = await UserDetail.find({
    $or: [
      { profileImage: { $exists: false } },
      { profileImage: '' },
      { profileImage: null },
      { isProfileComplete: false }
    ]
  }).select('_id').lean();
  const incompleteIds = incompleteDetails.map(d => d._id);

  const verifiedDetails = await UserDetail.find({
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: true
  }).select('_id').lean();
  const verifiedIds = verifiedDetails.map(d => d._id);

  const basicDetails = await UserDetail.find({
    $or: [
      { lastCompletedStep: { $gte: 1 } },
      { isProfileComplete: true },
      { fullName: { $exists: true, $nin: [null, ''] } },
      { businessName: { $exists: true, $nin: [null, ''] } }
    ]
  }).select('_id').lean();
  const basicIds = basicDetails.map(d => d._id);

  // Normalize source name to query correctly (handle default 'direct')
  const sourceQuery = (!source || source === 'direct')
    ? { $or: [{ trafficSource: 'direct' }, { trafficSource: { $exists: false } }, { trafficSource: null }, { trafficSource: '' }] }
    : { trafficSource: source };

  const results = await Promise.all(
    trends.map(async (t) => {
      const [otpDone, emailVerified, basicProfile, fullProfile] = await Promise.all([
        User.countDocuments({
          ...sourceQuery,
          createdAt: { $gte: t.start, $lte: t.end }
        }),
        User.countDocuments({
          ...sourceQuery,
          userDetailId: { $exists: true, $ne: null, $in: verifiedIds },
          createdAt: { $gte: t.start, $lte: t.end }
        }),
        User.countDocuments({
          ...sourceQuery,
          userDetailId: { $exists: true, $ne: null, $in: basicIds },
          createdAt: { $gte: t.start, $lte: t.end }
        }),
        User.countDocuments({
          ...sourceQuery,
          userDetailId: { $exists: true, $ne: null, $nin: incompleteIds },
          createdAt: { $gte: t.start, $lte: t.end }
        })
      ]);

      const emailVerifiedPercentage = otpDone > 0 ? parseFloat(((emailVerified / otpDone) * 100).toFixed(1)) : 0;
      const basicProfilePercentage = otpDone > 0 ? parseFloat(((basicProfile / otpDone) * 100).toFixed(1)) : 0;
      const fullProfilePercentage = otpDone > 0 ? parseFloat(((fullProfile / otpDone) * 100).toFixed(1)) : 0;

      return {
        date: t.label,
        otpDone,
        emailVerified,
        basicProfile,
        fullProfile,
        emailVerifiedPercentage,
        basicProfilePercentage,
        fullProfilePercentage,
        // Retain backwards-compatible fields
        totalCount: otpDone,
        completeCount: fullProfile,
        count: fullProfile
      };
    })
  );

  return results;
};

/**
 * Get stats of users count grouped by traffic source
 * @returns {Promise<Object>} Object containing stats array and totalCompleteProfiles
 */
const getTrafficSourcesStats = async ({ days = 'all', sourceFilter = null } = {}) => {
  const baseUserMatch = {};

  if (days && days !== 'all') {
    const numDays = parseInt(days, 10);
    if (!Number.isNaN(numDays) && numDays > 0) {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - (numDays - 1));
      cutoff.setHours(0, 0, 0, 0);
      baseUserMatch.createdAt = { $gte: cutoff };
    }
  }

  if (sourceFilter) {
    if (sourceFilter === 'direct') {
      baseUserMatch.$or = [
        { trafficSource: 'direct' },
        { trafficSource: { $exists: false } },
        { trafficSource: null },
        { trafficSource: '' },
      ];
    } else {
      baseUserMatch.trafficSource = sourceFilter;
    }
  }

  // Find incomplete user details
  const incompleteDetails = await UserDetail.find({
    $or: [
      { profileImage: { $exists: false } },
      { profileImage: '' },
      { profileImage: null },
      { isProfileComplete: false }
    ]
  }).select('_id');
  const incompleteIds = incompleteDetails.map(d => d._id);

  const verifiedDetails = await UserDetail.find({
    email: { $exists: true, $ne: null, $ne: '' },
    isEmailVerified: true
  }).select('_id').lean();
  const verifiedIds = verifiedDetails.map(d => d._id);

  const basicDetails = await UserDetail.find({
    $or: [
      { lastCompletedStep: { $gte: 1 } },
      { isProfileComplete: true },
      { fullName: { $exists: true, $nin: [null, ''] } },
      { businessName: { $exists: true, $nin: [null, ''] } }
    ]
  }).select('_id').lean();
  const basicIds = basicDetails.map(d => d._id);

  const [totalStats, completeStats, verifiedStats, basicStats, assignedUsers] = await Promise.all([
    // Aggregate total users by traffic source (OTP Done)
    User.aggregate([
      ...(Object.keys(baseUserMatch).length > 0 ? [{ $match: baseUserMatch }] : []),
      {
        $group: {
          _id: { $ifNull: ['$trafficSource', 'direct'] },
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          trafficSource: '$_id',
          count: 1,
          _id: 0
        }
      }
    ]),
    // Aggregate completed profiles by traffic source (Full Profile)
    User.aggregate([
      {
        $match: {
          ...baseUserMatch,
          userDetailId: { $exists: true, $ne: null, $nin: incompleteIds }
        }
      },
      {
        $group: {
          _id: { $ifNull: ['$trafficSource', 'direct'] },
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          trafficSource: '$_id',
          count: 1,
          _id: 0
        }
      }
    ]),
    // Aggregate completed verified email profiles by traffic source
    User.aggregate([
      {
        $match: {
          ...baseUserMatch,
          userDetailId: { $exists: true, $ne: null, $in: verifiedIds }
        }
      },
      {
        $group: {
          _id: { $ifNull: ['$trafficSource', 'direct'] },
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          trafficSource: '$_id',
          count: 1,
          _id: 0
        }
      }
    ]),
    // Aggregate basic profiles by traffic source
    User.aggregate([
      {
        $match: {
          ...baseUserMatch,
          userDetailId: { $exists: true, $ne: null, $in: basicIds }
        }
      },
      {
        $group: {
          _id: { $ifNull: ['$trafficSource', 'direct'] },
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          trafficSource: '$_id',
          count: 1,
          _id: 0
        }
      }
    ]),
    User.find({
      assignedTrafficSource: { $exists: true, $nin: [null, ''] }
    })
      .populate('userDetailId', 'businessName fullName')
      .select('phoneNumber assignedTrafficSource userDetailId')
      .lean()
  ]);

  const assignedMap = {};
  assignedUsers.forEach(u => {
    const key = String(u.assignedTrafficSource || '').trim().toLowerCase();
    if (!key) return;
    const digits = String(u.phoneNumber || '').replace(/\D/g, '');
    const shortPhone = digits.length >= 10 ? digits.slice(-10) : (u.phoneNumber || '');
    const companyName = u.userDetailId?.businessName || u.userDetailId?.fullName || '';
    if (!assignedMap[key]) {
      assignedMap[key] = [];
    }
    assignedMap[key].push({
      phoneNumber: shortPhone,
      companyName,
    });
  });

  // Create maps of source counts
  const completeMap = {};
  completeStats.forEach(item => {
    if (item.trafficSource) {
      completeMap[item.trafficSource] = item.count;
    }
  });

  const verifiedMap = {};
  verifiedStats.forEach(item => {
    if (item.trafficSource) {
      verifiedMap[item.trafficSource] = item.count;
    }
  });

  const basicMap = {};
  basicStats.forEach(item => {
    if (item.trafficSource) {
      basicMap[item.trafficSource] = item.count;
    }
  });

  // Combine results
  const combinedStats = totalStats.map(item => {
    const otpDone = item.count;
    const emailVerified = verifiedMap[item.trafficSource] || 0;
    const basicProfile = basicMap[item.trafficSource] || 0;
    const fullProfile = completeMap[item.trafficSource] || 0;

    const emailVerifiedRate = otpDone > 0 ? parseFloat(((emailVerified / otpDone) * 100).toFixed(1)) : 0;
    const basicProfileRate = otpDone > 0 ? parseFloat(((basicProfile / otpDone) * 100).toFixed(1)) : 0;
    const fullProfileRate = otpDone > 0 ? parseFloat(((fullProfile / otpDone) * 100).toFixed(1)) : 0;

    const assignedList = assignedMap[String(item.trafficSource || '').trim().toLowerCase()] || [];

    return {
      trafficSource: item.trafficSource,
      count: otpDone,
      otpDone,
      emailVerified,
      basicProfile,
      fullProfile,
      emailVerifiedRate,
      basicProfileRate,
      fullProfileRate,
      assignedTo: assignedList,
      // Retaining backwards compatible fields
      completeCount: fullProfile,
      verifiedCount: emailVerified,
      verifiedRate: emailVerifiedRate
    };
  });

  // Sort by total count descending
  combinedStats.sort((a, b) => b.count - a.count);

  const totalCompleteProfiles = completeStats.reduce((sum, item) => sum + item.count, 0);

  return {
    stats: combinedStats,
    totalCompleteProfiles
  };
};

/**
 * Get all sports with pagination and search
 */
const getSportsList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  const total = await Sport.countDocuments(query);
  const sports = await Sport.find(query)
    .sort({ name: 1 })
    .skip(skip)
    .limit(limitNum)
    .lean();

  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    sports,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new sport
 */
const createSport = async (sportData) => {
  const normalizedName = sportData.name;

  const existingSport = await Sport.findOne({ name: normalizedName });
  if (existingSport) {
    throw new Error('Sport with this name already exists');
  }

  const sport = await Sport.create({
    name: normalizedName,
    description: sportData.description || '',
    isActive: sportData.isActive !== undefined ? sportData.isActive : true,
  });

  return sport;
};

/**
 * Update a sport by ID
 */
const updateSport = async (sportId, updateData) => {
  const sport = await Sport.findById(sportId);
  if (!sport) {
    throw new Error('Sport not found');
  }

  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingSport = await Sport.findOne({
      name: normalizedName,
      _id: { $ne: sportId }
    });
    if (existingSport) {
      throw new Error('Sport with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(sport, updateData);
  await sport.save();

  return sport;
};

/**
 * Delete a sport by ID
 */
const deleteSport = async (sportId) => {
  const sport = await Sport.findById(sportId);
  if (!sport) {
    throw new Error('Sport not found');
  }

  await Sport.deleteOne({ _id: sportId });
  return { message: 'Sport deleted successfully' };
};

/**
 * Get a single sport by ID
 */
const getSportById = async (sportId) => {
  const sport = await Sport.findById(sportId);
  if (!sport) {
    throw new Error('Sport not found');
  }
  return sport;
};

/**
 * Get paginated list of positions with search functionality
 */
const getPositionsList = async ({ page = 1, limit = 10, search = '', isActive = null } = {}) => {
  const pageNum = parseInt(page, 10) || 1;
  const limitNum = parseInt(limit, 10) || 10;
  const skip = (pageNum - 1) * limitNum;

  let query = {};

  if (search && search.trim()) {
    const searchRegex = new RegExp(search.trim(), 'i');
    query.$or = [
      { name: searchRegex },
      { description: searchRegex },
    ];
  }

  if (isActive !== null && isActive !== undefined) {
    query.isActive = isActive === 'true' || isActive === true;
  }

  const total = await Position.countDocuments(query);
  const positions = await Position.find(query)
    .sort({ name: 1 })
    .skip(skip)
    .limit(limitNum)
    .lean();

  const totalPages = Math.ceil(total / limitNum);
  const hasNextPage = pageNum < totalPages;
  const hasPrevPage = pageNum > 1;

  return {
    positions,
    pagination: {
      currentPage: pageNum,
      totalPages,
      totalItems: total,
      itemsPerPage: limitNum,
      hasNextPage,
      hasPrevPage,
    },
  };
};

/**
 * Create a new position
 */
const createPosition = async (positionData) => {
  const normalizedName = positionData.name;

  const existingPosition = await Position.findOne({ name: normalizedName });
  if (existingPosition) {
    throw new Error('Position with this name already exists');
  }

  const position = await Position.create({
    name: normalizedName,
    description: positionData.description || '',
    isActive: positionData.isActive !== undefined ? positionData.isActive : true,
  });

  return position;
};

/**
 * Update a position by ID
 */
const updatePosition = async (positionId, updateData) => {
  const position = await Position.findById(positionId);
  if (!position) {
    throw new Error('Position not found');
  }

  if (updateData.name) {
    const normalizedName = updateData.name;
    const existingPosition = await Position.findOne({
      name: normalizedName,
      _id: { $ne: positionId }
    });
    if (existingPosition) {
      throw new Error('Position with this name already exists');
    }
    updateData.name = normalizedName;
  }

  Object.assign(position, updateData);
  await position.save();

  return position;
};

/**
 * Delete a position by ID
 */
const deletePosition = async (positionId) => {
  const position = await Position.findById(positionId);
  if (!position) {
    throw new Error('Position not found');
  }

  await Position.deleteOne({ _id: positionId });
  return { message: 'Position deleted successfully' };
};

/**
 * Get a single position by ID
 */
const getPositionById = async (positionId) => {
  const position = await Position.findById(positionId);
  if (!position) {
    throw new Error('Position not found');
  }
  return position;
};

/**
 * Get list of completed profile users based on active duration
 * @param {string|number} days - Duration in days ('all', 7, 15, 30, 45)
 */
const getCompletedProfileUsers = async (days) => {
  let query = {};

  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  // Find user details that have completed their profile
  const completedDetails = await UserDetail.find({
    isProfileComplete: true
  }).select('_id fullName email');

  const detailIds = completedDetails.map(d => d._id);
  query.userDetailId = { $in: detailIds };

  const users = await User.find(query)
    .populate('userDetailId', 'fullName email')
    .select('phoneNumber userDetailId')
    .lean();

  return users.map(user => ({
    phoneNumber: user.phoneNumber || '',
    fullName: user.userDetailId?.fullName || 'User',
    email: user.userDetailId?.email || ''
  }));
};

const buildIncompleteEmailStageDetailFilter = (stage = 'incomplete_profile') => {
  if (stage === 'email_verified') {
    // Step 2 Done / Just Done Email Verification — verified email, Basic Profile (Step 3) not yet completed
    return {
      ...VERIFIED_EMAIL_DETAIL_FILTER,
      $nor: BASIC_PROFILE_DONE_DETAIL_FILTER.$or
    };
  }

  if (stage === 'basic_profile') {
    // Step 3 Done / Just Done Basic Profile — verified email + Basic Profile done, Full Profile (Step 4) incomplete
    return {
      ...VERIFIED_EMAIL_DETAIL_FILTER,
      $and: [
        BASIC_PROFILE_DONE_DETAIL_FILTER,
        FULL_PROFILE_INCOMPLETE_DETAIL_FILTER
      ]
    };
  }

  // 'incomplete_profile' — all incomplete full profiles with verified email
  return {
    ...VERIFIED_EMAIL_DETAIL_FILTER,
    ...FULL_PROFILE_INCOMPLETE_DETAIL_FILTER
  };
};

const getIncompleteProfileEmailUsers = async (stage = 'incomplete_profile', days = 'all') => {
  const query = {};
  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  const matchingDetails = await UserDetail.find(buildIncompleteEmailStageDetailFilter(stage))
    .select('_id email fullName businessName')
    .lean();

  const detailIds = matchingDetails.map(d => d._id);
  if (detailIds.length === 0) return [];

  query.userDetailId = { $in: detailIds };

  const users = await User.find(query)
    .populate('userDetailId', 'fullName businessName email')
    .select('userDetailId')
    .lean();

  const seenEmails = new Set();
  const recipients = [];
  for (const user of users) {
    const email = String(user.userDetailId?.email || '').trim().toLowerCase();
    if (email && !seenEmails.has(email)) {
      seenEmails.add(email);
      recipients.push({
        email,
        fullName: user.userDetailId?.fullName || user.userDetailId?.businessName || 'User'
      });
    }
  }
  return recipients;
};

const getIncompleteProfileEmailCount = async (stage = 'incomplete_profile', days = 'all') => {
  const recipients = await getIncompleteProfileEmailUsers(stage, days);
  return recipients.length;
};

const getCompletedProfileEmailUsers = async (days = 'all') => {
  const query = {};
  const activeFilter = buildActiveUserTimeFilter(days);
  if (activeFilter) {
    Object.assign(query, activeFilter);
  }

  const matchingDetails = await UserDetail.find({
    ...VERIFIED_EMAIL_DETAIL_FILTER,
    isProfileComplete: true,
  })
    .select('_id email fullName businessName')
    .lean();

  const detailIds = matchingDetails.map(d => d._id);
  if (detailIds.length === 0) return [];

  query.userDetailId = { $in: detailIds };

  const users = await User.find(query)
    .populate('userDetailId', 'fullName businessName email')
    .select('userDetailId')
    .lean();

  const seenEmails = new Set();
  const recipients = [];
  for (const user of users) {
    const email = String(user.userDetailId?.email || '').trim().toLowerCase();
    if (email && !seenEmails.has(email)) {
      seenEmails.add(email);
      recipients.push({
        email,
        fullName: user.userDetailId?.fullName || user.userDetailId?.businessName || 'User'
      });
    }
  }
  return recipients;
};

const getCompletedProfileEmailCount = async (days = 'all') => {
  const recipients = await getCompletedProfileEmailUsers(days);
  return recipients.length;
};

const assignTrafficSourceToUser = async (userId, trafficSource) => {
  const normalized = trafficSource && String(trafficSource).trim() ? String(trafficSource).trim() : null;
  const updated = await User.findByIdAndUpdate(
    userId,
    { $set: { assignedTrafficSource: normalized } },
    { new: true }
  ).select('_id assignedTrafficSource');
  if (!updated) {
    throw new Error('User not found');
  }
  return updated;
};

const assignTrafficSourceByPhone = async (phoneNumber, trafficSource) => {
  const raw = String(phoneNumber || '').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) {
    throw new Error('Please enter a valid 10-digit mobile number');
  }
  const last10 = digits.slice(-10);
  const user = await User.findOne({
    phoneNumber: { $in: [`+91${last10}`, last10, raw] },
    isDeleted: { $ne: true },
  }).populate('userDetailId', 'fullName businessName isBusinessProfile');

  if (!user) {
    throw new Error('No registered user found with this mobile number');
  }

  const normalized = trafficSource && String(trafficSource).trim() ? String(trafficSource).trim() : null;
  user.assignedTrafficSource = normalized;
  await user.save();

  return {
    userId: user._id,
    phoneNumber: user.phoneNumber,
    name: user.userDetailId?.businessName || user.userDetailId?.fullName || user.phoneNumber,
    assignedTrafficSource: user.assignedTrafficSource,
  };
};

module.exports = {
  getPositionsList,
  createPosition,
  updatePosition,
  deletePosition,
  getPositionById,
  getSportsList,
  createSport,
  updateSport,
  deleteSport,
  getSportById,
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
  getActiveAuthBanners,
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
  parseOpensCsvDate,
  getStageIncompleteUserMobiles,
  getStageIncompleteCounts,
  getIncompleteProfileEmailCount,
  getIncompleteProfileEmailUsers,
  getCompletedProfileEmailCount,
  getCompletedProfileEmailUsers,
};

/**
 * Look up a business's uploaded verification document for admin download.
 * @param {string} userId - The User document's _id
 */
async function getBusinessDocumentInfo(userId) {
  const user = await User.findById(userId).populate('userDetailId');
  if (!user || !user.userDetailId) {
    throw new Error('Business not found');
  }
  if (!user.userDetailId.isBusinessProfile) {
    throw new Error('This user is not a business profile');
  }
  if (!user.userDetailId.businessDocument) {
    throw new Error('No document has been uploaded for this business');
  }

  return {
    filePath: user.userDetailId.businessDocument,
    businessName: user.userDetailId.businessName || 'business',
  };
}

/**
 * Approve a business's verification and mark it as Verified.
 * @param {string} userId - The User document's _id
 */
async function approveBusiness(userId) {
  const user = await User.findById(userId).populate('userDetailId');
  if (!user || !user.userDetailId) {
    throw new Error('Business not found');
  }
  if (!user.userDetailId.isBusinessProfile) {
    throw new Error('This user is not a business profile');
  }

  user.userDetailId.businessApprovalStatus = 'approved';
  user.userDetailId.businessRejectionReason = undefined;
  await user.userDetailId.save();

  return user.userDetailId;
}

/**
 * Reject a business's verification, optionally recording a reason.
 * @param {string} userId - The User document's _id
 * @param {string} [reason] - Optional reason shown to the business
 */
async function rejectBusiness(userId, reason) {
  const user = await User.findById(userId).populate('userDetailId');
  if (!user || !user.userDetailId) {
    throw new Error('Business not found');
  }
  if (!user.userDetailId.isBusinessProfile) {
    throw new Error('This user is not a business profile');
  }

  return user.userDetailId;
}

/**
 * Unverify email addresses for bounced or unsubscribed users
 * @param {Array<string>} emails - List of bounced/unsubscribed email addresses
 * @returns {Promise<Object>} Summary object with updated count and matched count
 */
async function unverifyBouncedEmails(emails = []) {
  if (!Array.isArray(emails) || emails.length === 0) {
    return { updatedCount: 0, totalProvided: 0, matchedEmailsCount: 0, matchedDbEmailsCount: 0, alreadyUnverifiedCount: 0, notFoundCount: 0 };
  }

  const cleanEmails = Array.from(new Set(
    emails
      .filter(e => typeof e === 'string')
      .map(e => e.replace(/\0/g, '').trim().toLowerCase())
      .filter(e => e && /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(e))
  ));

  if (cleanEmails.length === 0) {
    return { updatedCount: 0, totalProvided: emails.length, matchedEmailsCount: 0, matchedDbEmailsCount: 0, alreadyUnverifiedCount: 0, notFoundCount: emails.length };
  }

  // Create case-insensitive regex for each email to match any casing in MongoDB
  const emailRegexes = cleanEmails.map(e => new RegExp(`^${e.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i'));

  // Find matching UserDetails in DB
  const matchingDocs = await UserDetail.find({ email: { $in: emailRegexes } }).select('_id email isEmailVerified');
  const matchedDbEmailsCount = matchingDocs.length;

  const updateResult = await UserDetail.updateMany(
    {
      email: { $in: emailRegexes },
      isEmailVerified: { $ne: false }
    },
    {
      $set: { isEmailVerified: false }
    }
  );

  const updatedCount = updateResult.modifiedCount || updateResult.nModified || 0;
  const alreadyUnverifiedCount = Math.max(0, matchedDbEmailsCount - updatedCount);
  const notFoundCount = Math.max(0, cleanEmails.length - matchedDbEmailsCount);

  return {
    updatedCount,
    totalProvided: emails.length,
    matchedEmailsCount: cleanEmails.length,
    matchedDbEmailsCount,
    alreadyUnverifiedCount,
    notFoundCount
  };
}

/**
 * Parse a date string from Opens CSV column B (e.g. "15-12-2026 22:55" in IST, or ISO).
 * @param {string|Date} raw
 * @returns {Date|null}
 */
function parseOpensCsvDate(raw) {
  if (!raw) return null;
  if (raw instanceof Date) {
    return isNaN(raw.getTime()) ? null : raw;
  }
  const str = String(raw).replace(/\0/g, '').trim();
  if (!str) return null;

  // Match DD-MM-YYYY or DD/MM/YYYY with optional HH:mm(:ss)
  const dmyMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);
    const hour = dmyMatch[4] !== undefined ? parseInt(dmyMatch[4], 10) : 0;
    const minute = dmyMatch[5] !== undefined ? parseInt(dmyMatch[5], 10) : 0;
    const second = dmyMatch[6] !== undefined ? parseInt(dmyMatch[6], 10) : 0;
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
      return null;
    }
    // Interpret CSV timestamp as IST (+05:30)
    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - (330 * 60 * 1000);
    const parsed = new Date(utcMs);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  const fallback = new Date(str);
  return isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * Update User.lastActiveAt from Opens CSV entries ({ email, lastActiveAt }),
 * only when the user's current lastActiveAt is missing or older than the uploaded date.
 * @param {Array<{ email: string, lastActiveAt: string|Date }>} entries
 * @returns {Promise<Object>}
 */
async function updateLastActiveFromOpens(entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return {
      updatedCount: 0,
      totalProvided: 0,
      uniqueEmailsCount: 0,
      matchedDbEmailsCount: 0,
      alreadyNewerOrEqualCount: 0,
      notFoundCount: 0,
    };
  }

  const emailPattern = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
  const latestByEmail = new Map();

  for (const item of entries) {
    if (!item || typeof item.email !== 'string') continue;
    const email = item.email.replace(/\0/g, '').trim().toLowerCase();
    if (!emailPattern.test(email)) continue;

    const parsedDate = parseOpensCsvDate(item.lastActiveAt || item.date);
    if (!parsedDate) continue;

    const existing = latestByEmail.get(email);
    if (!existing || parsedDate.getTime() > existing.getTime()) {
      latestByEmail.set(email, parsedDate);
    }
  }

  if (latestByEmail.size === 0) {
    return {
      updatedCount: 0,
      totalProvided: entries.length,
      uniqueEmailsCount: 0,
      matchedDbEmailsCount: 0,
      alreadyNewerOrEqualCount: 0,
      notFoundCount: 0,
    };
  }

  const uniqueEmails = Array.from(latestByEmail.keys());
  const BATCH_SIZE = 500;
  const matchedDetails = [];

  for (let i = 0; i < uniqueEmails.length; i += BATCH_SIZE) {
    const slice = uniqueEmails.slice(i, i + BATCH_SIZE);
    const regexes = slice.map((e) => new RegExp(`^${e.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, 'i'));
    const docs = await UserDetail.find({ email: { $in: regexes } }).select('_id email').lean();
    matchedDetails.push(...docs);
  }

  const matchedEmailSet = new Set();
  const detailOps = [];

  for (const doc of matchedDetails) {
    const lowerEmail = String(doc.email || '').trim().toLowerCase();
    const uploadedDate = latestByEmail.get(lowerEmail);
    if (!uploadedDate) continue;
    matchedEmailSet.add(lowerEmail);
    detailOps.push({
      updateMany: {
        filter: {
          userDetailId: doc._id,
          $or: [
            { lastActiveAt: { $exists: false } },
            { lastActiveAt: null },
            { lastActiveAt: { $lt: uploadedDate } },
          ],
        },
        update: {
          $set: { lastActiveAt: uploadedDate },
        },
      },
    });
  }

  let updatedCount = 0;
  let matchedUsersCount = 0;
  for (let i = 0; i < detailOps.length; i += BATCH_SIZE) {
    const slice = detailOps.slice(i, i + BATCH_SIZE);
    const bulkRes = await User.bulkWrite(slice, { ordered: false });
    updatedCount += bulkRes?.modifiedCount || 0;
    matchedUsersCount += bulkRes?.matchedCount || 0;
  }

  const matchedDbEmailsCount = matchedEmailSet.size;
  const notFoundCount = Math.max(0, uniqueEmails.length - matchedDbEmailsCount);
  const alreadyNewerOrEqualCount = Math.max(0, matchedDbEmailsCount - updatedCount);

  return {
    updatedCount,
    totalProvided: entries.length,
    uniqueEmailsCount: uniqueEmails.length,
    matchedDbEmailsCount,
    matchedUsersCount,
    alreadyNewerOrEqualCount,
    notFoundCount,
  };
}

/**
 * Get mobile numbers of users who have not completed a specific registration stage.
 * Stages:
 *  - 'email': Users who have NOT completed email sign-in / verification
 *  - 'basic': Users who have NOT completed basic profile
 *  - 'full': Users who have NOT completed full profile
 *
 * @param {'email'|'basic'|'full'} stage
 * @param {Object} options { days, date }
 * @returns {Promise<Array<string>>} Array of unique mobile numbers
 */
const buildStageUserScopeQuery = (days = 'all', date = null) => {
  const query = {
    phoneNumber: { $exists: true, $nin: ['', null] }
  };

  if (date) {
    const startDate = new Date(date);
    startDate.setHours(0, 0, 0, 0);
    const endDate = new Date(date);
    endDate.setHours(23, 59, 59, 999);
    query.createdAt = { $gte: startDate, $lte: endDate };
  } else if (days && days !== 'all') {
    const daysNum = parseInt(days, 10);
    if (!isNaN(daysNum)) {
      const dateFilter = new Date();
      dateFilter.setDate(dateFilter.getDate() - daysNum);
      query.createdAt = { $gte: dateFilter };
    }
  }

  return query;
};

/**
 * Get mobile numbers and names for users at each registration funnel stage.
 * @param {string} stage - 'otp' | 'email' | 'email_verified' | 'basic' | 'full'
 * @param {object} options - { days: 'all' | '7' | ..., date: 'YYYY-MM-DD' }
 * @returns {Promise<Array<{mobile: string, name: string}>>} Array of unique mobile records
 */
async function getStageIncompleteUserMobiles(stage, { days = 'all', date = null } = {}) {
  const query = buildStageUserScopeQuery(days, date);

  if (stage === 'otp') {
    // Step 1: All users who completed OTP signup
  } else if (stage === 'email') {
    // Step 2 (Incomplete): Users who have NOT completed email verification
    const verifiedDetails = await UserDetail.find(VERIFIED_EMAIL_DETAIL_FILTER).select('_id').lean();
    const verifiedIds = verifiedDetails.map(d => d._id);

    query.$or = [
      { userDetailId: { $exists: false } },
      { userDetailId: null },
      { userDetailId: { $nin: verifiedIds } }
    ];
  } else if (stage === 'email_verified') {
    // Just Done Email Verification: Verified email users who have NOT completed Basic Profile (Step 3)
    const emailVerifiedDetails = await UserDetail.find(
      buildIncompleteEmailStageDetailFilter('email_verified')
    ).select('_id').lean();
    query.userDetailId = { $in: emailVerifiedDetails.map(d => d._id) };
  } else if (stage === 'basic') {
    // Step 3 (Incomplete): Users who have NOT completed Basic Profile
    const basicDetails = await UserDetail.find(BASIC_PROFILE_DONE_DETAIL_FILTER).select('_id').lean();
    const basicIds = basicDetails.map(d => d._id);

    query.$or = [
      { userDetailId: { $exists: false } },
      { userDetailId: null },
      { userDetailId: { $nin: basicIds } }
    ];
  } else if (stage === 'full') {
    // Step 4: Users who HAVE completed Full Profile
    const incompleteDetails = await UserDetail.find(FULL_PROFILE_INCOMPLETE_DETAIL_FILTER).select('_id').lean();
    const incompleteIds = incompleteDetails.map(d => d._id);

    query.userDetailId = { $exists: true, $ne: null, $nin: incompleteIds };
  }

  const users = await User.find(query)
    .select('phoneNumber userDetailId')
    .populate('userDetailId', 'fullName businessName')
    .lean();

  const seen = new Set();
  const records = [];
  for (const u of users) {
    const phone = String(u.phoneNumber || '').trim();
    if (phone && !seen.has(phone)) {
      seen.add(phone);
      const detail = u.userDetailId;
      const name = detail ? (detail.fullName || detail.businessName || '') : '';
      records.push({ mobile: phone, name });
    }
  }

  return records;
}

/**
 * Get count of unique mobile records for each funnel stage + exact Broadcast email_verified parity count.
 * @param {string|number} days - 'all' or number of days (e.g. 7)
 * @returns {Promise<Object>} { otp, email, emailVerified, basic, full }
 */
async function getStageIncompleteCounts(days = 'all') {
  const query = buildStageUserScopeQuery(days);

  const [verifiedDetails, emailVerifiedOnlyDetails, basicDetails, incompleteDetails] = await Promise.all([
    UserDetail.find(VERIFIED_EMAIL_DETAIL_FILTER).select('_id').lean(),
    UserDetail.find(buildIncompleteEmailStageDetailFilter('email_verified')).select('_id').lean(),
    UserDetail.find(BASIC_PROFILE_DONE_DETAIL_FILTER).select('_id').lean(),
    UserDetail.find(FULL_PROFILE_INCOMPLETE_DETAIL_FILTER).select('_id').lean()
  ]);

  const verifiedIds = verifiedDetails.map(d => d._id);
  const emailVerifiedOnlyIds = emailVerifiedOnlyDetails.map(d => d._id);
  const basicIds = basicDetails.map(d => d._id);
  const incompleteIds = incompleteDetails.map(d => d._id);

  const [otpUsers, emailUsers, emailVerifiedUsers, basicUsers, fullUsers] = await Promise.all([
    User.find(query).select('phoneNumber').lean(),
    User.find({
      ...query,
      $or: [
        { userDetailId: { $exists: false } },
        { userDetailId: null },
        { userDetailId: { $nin: verifiedIds } }
      ]
    }).select('phoneNumber').lean(),
    days === 'all'
      ? getIncompleteProfileEmailUsers('email_verified', 'all')
      : User.find({
          ...query,
          userDetailId: { $in: emailVerifiedOnlyIds }
        }).populate('userDetailId', 'email').select('userDetailId').lean(),
    User.find({
      ...query,
      $or: [
        { userDetailId: { $exists: false } },
        { userDetailId: null },
        { userDetailId: { $nin: basicIds } }
      ]
    }).select('phoneNumber').lean(),
    User.find({
      ...query,
      userDetailId: { $exists: true, $ne: null, $nin: incompleteIds }
    }).select('phoneNumber').lean()
  ]);

  const countUniquePhones = (users) => {
    const seen = new Set();
    for (const u of users) {
      const phone = String(u.phoneNumber || '').trim();
      if (phone) seen.add(phone);
    }
    return seen.size;
  };

  let emailVerifiedCount;
  if (days === 'all') {
    emailVerifiedCount = emailVerifiedUsers.length;
  } else {
    const seenEmails = new Set();
    for (const u of emailVerifiedUsers) {
      const em = String(u.userDetailId?.email || '').trim().toLowerCase();
      if (em) seenEmails.add(em);
    }
    emailVerifiedCount = seenEmails.size;
  }

  return {
    otp: countUniquePhones(otpUsers),
    email: countUniquePhones(emailUsers),
    emailVerified: emailVerifiedCount,
    basic: countUniquePhones(basicUsers),
    full: countUniquePhones(fullUsers)
  };
}



