const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const User = require('../models/User.model');
const UserDetail = require('../models/UserDetail.model');
const DeletedUser = require('../models/DeletedUser.model');
const UserLikes = require('../models/UserLikes.model');
const UserConnections = require('../models/UserConnections.model');
const UserRequests = require('../models/UserRequests.model');
const Industry = require('../models/Industry.model');
const Company = require('../models/Company.model');
const Position = require('../models/Position.model');
const { deleteFromCloudinary } = require('../utils/cloudinary');
const { acceptAllPendingIncomingRequests } = require('./connection.service');

const getPublicProfile = async (userId, loggedInUserId) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
    throw new Error('Invalid user ID');
  }

  let user = await User.findById(userId).populate({
    path: 'userDetailId',
    populate: [
      { path: 'city', model: 'City' },
      { path: 'businessCategory', model: 'BusinessCategory' }
    ]
  });

  if (!user) {
    user = await User.findOne({ userDetailId: userId }).populate({
      path: 'userDetailId',
      populate: [
        { path: 'city', model: 'City' },
        { path: 'businessCategory', model: 'BusinessCategory' }
      ]
    });
  }

  if (!user) throw new Error('User not found');
  if (!user.userDetailId) throw new Error('Profile not completed');

  const targetUserId = user._id;

  let isLiked = false;
  let isConnected = false;
  let hasSentRequest = false;
  let hasReceivedRequest = false;
  let likesMe = false;

  if (loggedInUserId) {
    const [iLikedThem, theyLikedMe, connection, sentRequest, receivedRequest] = await Promise.all([
      UserLikes.findOne({ userId: loggedInUserId, likedUserId: targetUserId }),
      UserLikes.findOne({ userId: targetUserId, likedUserId: loggedInUserId }),
      UserConnections.findOne({
        $or: [
          { connection1Id: loggedInUserId, connection2Id: targetUserId },
          { connection1Id: targetUserId, connection2Id: loggedInUserId }
        ]
      }),
      UserRequests.findOne({ senderId: loggedInUserId, receiverId: targetUserId, status: 'pending' }),
      UserRequests.findOne({ senderId: targetUserId, receiverId: loggedInUserId, status: 'pending' })
    ]);
    
    isLiked = !!iLikedThem;
    likesMe = !!theyLikedMe;
    isConnected = !!connection;
    hasSentRequest = !!sentRequest;
    hasReceivedRequest = !!receivedRequest;
  }

  // Get user detail as object, ensuring all fields are included (including undefined ones)
  const userDetailObj = user.userDetailId.toObject({ 
    virtuals: false,
    transform: (doc, ret) => {
      // Ensure all fields are included, even if undefined
      // If city is populated, extract the name, otherwise keep the ID
      if (ret.city && typeof ret.city === 'object' && ret.city.name) {
        ret.cityName = ret.city.name;
        ret.city = ret.city._id; // Keep the ID as well
      }
      if (ret.businessCategory && typeof ret.businessCategory === 'object' && ret.businessCategory.name) {
        ret.businessCategoryName = ret.businessCategory.name;
        ret.businessCategory = ret.businessCategory._id;
      }
      return ret;
    }
  });
  
  // The verification document and rejection reason are private to the business
  // owner and admin — never expose them on the public profile-by-id view.
  delete userDetailObj.businessDocument;
  delete userDetailObj.businessRejectionReason;

  // If the profile is marked private and the requester is not logged in, restrict all details
  if (userDetailObj.isPrivateProfile && !loggedInUserId) {
    return {
      _id: targetUserId,
      userId: targetUserId,
      fullName: userDetailObj.isBusinessProfile ? userDetailObj.businessName : userDetailObj.fullName,
      businessName: userDetailObj.businessName,
      profileImage: userDetailObj.profileImage,
      businessLogo: userDetailObj.businessLogo,
      gender: userDetailObj.gender,
      isBusinessProfile: userDetailObj.isBusinessProfile,
      isPrivate: true,
      isPrivateProfile: true,
    };
  }

  const isHexId = (val) => typeof val === 'string' && /^[0-9a-fA-F]{24}$/.test(val.trim());

  let industryName = userDetailObj.industry || '';
  if (userDetailObj.industry && mongoose.Types.ObjectId.isValid(userDetailObj.industry)) {
    const indDoc = await Industry.findById(userDetailObj.industry).select('name').lean();
    industryName = indDoc ? indDoc.name : '';
  } else if (isHexId(industryName)) {
    industryName = '';
  }

  let companyName = userDetailObj.company || '';
  if (userDetailObj.company && mongoose.Types.ObjectId.isValid(userDetailObj.company)) {
    const compDoc = await Company.findById(userDetailObj.company).select('name').lean();
    companyName = compDoc ? compDoc.name : '';
  } else if (isHexId(companyName)) {
    companyName = '';
  }

  let positionName = userDetailObj.position || '';
  if (userDetailObj.position && mongoose.Types.ObjectId.isValid(userDetailObj.position)) {
    const posDoc = await Position.findById(userDetailObj.position).select('name').lean();
    positionName = posDoc ? posDoc.name : '';
  } else if (isHexId(positionName)) {
    positionName = '';
  }

  return {
    phoneNumber: user.phoneNumber,
    email: user.userDetailId.email,
    ...userDetailObj,
    isPrivateProfile: !!userDetailObj.isPrivateProfile,
    isPrivate: false,
    // Explicitly ensure company and industry are resolved names
    company: companyName,
    industry: industryName,
    position: positionName,
    // City name for display (if populated)
    city: userDetailObj.cityName || (userDetailObj.city && typeof userDetailObj.city === 'object' ? userDetailObj.city.name : null),
    verified: userDetailObj.isBusinessProfile === true && userDetailObj.businessApprovalStatus === 'approved',
    isLiked,
    isConnected,
    hasSentRequest,
    hasReceivedRequest,
    likesMe,
    // Keep backward compatibility
    likedByMe: isLiked,
    alreadyConnect: isConnected,
    sendRequest: hasSentRequest,
  };
};

const updateProfile = async (userId, updates, files) => {
  const user = await User.findById(userId).populate('userDetailId');
  if (!user || !user.userDetailId) throw new Error('Profile not found');

  const detail = user.userDetailId;
  const wasFastConnectEnabled = Boolean(detail.fastConnect);
  const payload = { ...updates };
  const unsetFields = {};

  // Approval status/reason are admin-controlled only — never trust these from the client
  delete payload.businessApprovalStatus;
  delete payload.businessRejectionReason;

  const isBusiness = detail.isBusinessProfile === true || payload.isBusinessProfile === 'true' || payload.isBusinessProfile === true;

  if (files) {
    if (files.businessDocument && files.businessDocument[0]) {
      payload.businessDocument = files.businessDocument[0].path;
      // Re-submitting a document after a rejection puts it back up for review
      if (detail.businessApprovalStatus === 'rejected') {
        payload.businessApprovalStatus = 'pending';
        unsetFields.businessRejectionReason = 1;
      }
    }
    if (files.profileImage && files.profileImage[0]) {
      if (detail.profileImage) {
        await deleteFromCloudinary(detail.profileImage);
      }
      payload.profileImage = files.profileImage[0].path;
      if (isBusiness) {
        if (detail.businessLogo && detail.businessLogo !== detail.profileImage) {
          await deleteFromCloudinary(detail.businessLogo);
        }
        payload.businessLogo = files.profileImage[0].path;
      }
    }
    if (files.coverImage && files.coverImage[0]) {
      if (detail.coverImage) {
        await deleteFromCloudinary(detail.coverImage);
      }
      payload.coverImage = files.coverImage[0].path;
      if (isBusiness) {
        if (detail.businessCoverImage && detail.businessCoverImage !== detail.coverImage) {
          await deleteFromCloudinary(detail.businessCoverImage);
        }
        payload.businessCoverImage = files.coverImage[0].path;
      }
    }
  }

  if (payload.habits && typeof payload.habits === 'string') payload.habits = payload.habits.split(',').map(h => h.trim()).filter(Boolean);
  if (payload.interests && typeof payload.interests === 'string') payload.interests = payload.interests.split(',').map(i => i.trim()).filter(Boolean);
  if (payload.skills && typeof payload.skills === 'string') payload.skills = payload.skills.split(',').map(s => s.trim()).filter(Boolean);
  if (payload.sports && typeof payload.sports === 'string') payload.sports = payload.sports.split(',').map(s => s.trim()).filter(Boolean);
  if (payload.fastConnect !== undefined) {
    payload.fastConnect = payload.fastConnect === 'true' || payload.fastConnect === true;
  }
  if (payload.isPrivateProfile !== undefined) {
    payload.isPrivateProfile = payload.isPrivateProfile === 'true' || payload.isPrivateProfile === true;
  }
  if (payload.password !== undefined) {
    if (typeof payload.password === 'string' && payload.password.trim()) {
      payload.originalPassword = payload.password;
      payload.password = await bcrypt.hash(payload.password, 12);
    } else {
      delete payload.password;
    }
  }
  if (payload.emailPreferences) {
    if (typeof payload.emailPreferences === 'string') {
      try {
        payload.emailPreferences = JSON.parse(payload.emailPreferences);
      } catch (e) {
        // ignore error if not JSON
      }
    }
    if (typeof payload.emailPreferences === 'object') {
      payload.emailPreferences = {
        ...(detail.emailPreferences?.toObject ? detail.emailPreferences.toObject() : detail.emailPreferences || {}),
        ...payload.emailPreferences
      };
    }
  }

  // Use targeted $set update so unmodified legacy fields (e.g., string city or legacy status)
  // do not fail Mongoose full-document validation on partial updates like toggling fastConnect.
  const updateQuery = { $set: payload };
  if (Object.keys(unsetFields).length > 0) {
    updateQuery.$unset = unsetFields;
  }

  const updatedDetail = await UserDetail.findByIdAndUpdate(detail._id, updateQuery, {
    new: true,
    runValidators: false,
  });

  // When a user enables Fast Connect, automatically connect all pending incoming requests
  if (payload.fastConnect === true && !wasFastConnectEnabled) {
    await acceptAllPendingIncomingRequests(userId);
  }

  // Trigger Ask AI Auto-Connect rules asynchronously for this updated/completed profile
  setImmediate(() => {
    const { processAutoConnectForCandidate } = require('./askAiAutoConnect.service');
    processAutoConnectForCandidate(userId).catch((err) => {
      console.error('[AskAI AutoConnect] Background trigger error:', err.message);
    });
  });

  return {
    phoneNumber: user.phoneNumber,
    email: updatedDetail.email,
    password: updatedDetail.password, // Show encoded/hashed password
    ...updatedDetail.toObject(),
  };
};

const deleteAccount = async (userId) => {
  const user = await User.findById(userId).populate('userDetailId');
  if (!user) throw new Error('User not found');

  const deletedUserData = {
    originalUserId: user._id,
    phoneNumber: user.phoneNumber,
  };

  if (user.userDetailId) {
    const userDetail = user.userDetailId;
    Object.assign(deletedUserData, {
      fullName: userDetail.fullName,
      city: userDetail.city,
      religion: userDetail.religion,
      status: userDetail.status,
      email: userDetail.email,
      gender: userDetail.gender,
      dateOfBirth: userDetail.dateOfBirth,
      preferredLanguage: userDetail.preferredLanguage,
      habits: userDetail.habits,
      interests: userDetail.interests,
      skills: userDetail.skills,
      sports: userDetail.sports,
      profileImage: userDetail.profileImage,
      coverImage: userDetail.coverImage,
      company: userDetail.company,
      industry: userDetail.industry,
      position: userDetail.position,
    });

    await UserDetail.findByIdAndDelete(userDetail._id);
  }

  await DeletedUser.create(deletedUserData);
  await User.findByIdAndDelete(userId);

  return true;
};

module.exports = { getPublicProfile, updateProfile, deleteAccount };