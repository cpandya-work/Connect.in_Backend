const UserLikes = require('../models/UserLikes.model');
const UserRequests = require('../models/UserRequests.model');
const UserConnections = require('../models/UserConnections.model');
const UserSkips = require('../models/UserSkips.model');
const User = require('../models/User.model');
const UserDetail = require('../models/UserDetail.model');
const City = require('../models/City.model');
const Industry = require('../models/Industry.model');
const Company = require('../models/Company.model');
const { sendLikeNotification, sendConnectionRequestNotification, sendConnectionAcceptedNotification } = require('./notification.service');
const { sendConnectionRequestEmail, sendConnectionAcceptedEmail, sendFastConnectConnectedEmail, sendIncomingLikeEmail } = require('./email.service');
const { sendConnectionRequestSms, sendConnectionAcceptedSms, sendProfileLikedSms } = require('./sms.service');

/**
 * Compute common features (aiMatchReasons) between the logged-in user and a list of candidate profile objects.
 * Returns a Map<string, string[]> keyed by candidate _id string.
 */
const computeAiMatchReasonsMap = async (userId, candidates = []) => {
  const reasonsMap = new Map();
  if (!userId || !Array.isArray(candidates) || candidates.length === 0) return reasonsMap;

  const [loggedInUserDoc, industriesList, companiesList] = await Promise.all([
    User.findById(userId)
      .populate({
        path: 'userDetailId',
        populate: [
          { path: 'city', model: 'City', select: 'name' },
          { path: 'businessCategory', model: 'BusinessCategory', select: 'name' },
        ],
      })
      .select('userDetailId')
      .lean(),
    Industry.find().select('_id name').lean(),
    Company.find().select('_id name').lean(),
  ]);

  const myDetailRaw = loggedInUserDoc?.userDetailId;
  if (!myDetailRaw) return reasonsMap;

  const industryMap = new Map(industriesList.map(i => [String(i._id), i.name]));
  const companyMap = new Map(companiesList.map(c => [String(c._id), c.name]));
  const resolveMaster = (val, map) => {
    const s = String(val || '').trim();
    if (!s) return '';
    if (/^[0-9a-fA-F]{24}$/.test(s)) return map.get(s) || '';
    return s;
  };

  const myDetail = {
    ...myDetailRaw,
    industry: resolveMaster(myDetailRaw.industry, industryMap),
    company: resolveMaster(myDetailRaw.company, companyMap),
  };
  const myCityName = myDetailRaw?.city?.name ? String(myDetailRaw.city.name).trim().toLowerCase() : '';

  const resolvedCandidates = candidates.map((c) => ({
    ...c,
    industry: resolveMaster(c.industry, industryMap) || c.industry,
    company: resolveMaster(c.company, companyMap) || c.company,
  }));

  const { rankProfilesByAiProfileMatch } = require('./ai.service');
  const ranked = rankProfilesByAiProfileMatch(myDetail, resolvedCandidates);
  const rawReasonsMap = new Map(ranked.map(r => [String(r._id), r.aiMatchReasons || []]));

  for (const c of resolvedCandidates) {
    const idStr = String(c._id);
    const reasons = [...(rawReasonsMap.get(idStr) || [])];
    const theirCity = c.city ? String(c.city).trim() : '';
    if (myCityName && theirCity && myCityName === theirCity.toLowerCase() && reasons.length < 4) {
      reasons.push(`Same city: ${theirCity}`);
    }
    reasonsMap.set(idStr, reasons.slice(0, 4));
  }

  return reasonsMap;
};

const likeUser = async (userId, likedUserId) => {
  const like = await UserLikes.create({ userId, likedUserId });

  // Send push notification + email (non-blocking)
  const [liker, likedUser] = await Promise.all([
    User.findById(userId).populate('userDetailId'),
    User.findById(likedUserId).populate('userDetailId'),
  ]);

  const likerName = liker?.userDetailId?.isBusinessProfile ? liker.userDetailId.businessName : liker?.userDetailId?.fullName;
  const likerImage = liker?.userDetailId?.isBusinessProfile ? liker.userDetailId.businessLogo : liker?.userDetailId?.profileImage;
  const likedName = likedUser?.userDetailId?.isBusinessProfile ? likedUser.userDetailId.businessName : likedUser?.userDetailId?.fullName;

  if (likerName) {
    sendLikeNotification(likedUserId, likerName, userId, likerImage)
      .catch(console.error);
  }

  if (likedUser?.userDetailId?.email && likedName && likerName) {
    sendIncomingLikeEmail(
      likedUser.userDetailId.email,
      likedName,
      likerName
    ).catch(console.error);
  }
  console.log("LikedUser",likedUser)
  console.log("Liker user",liker)
  if (likedUser?.phoneNumber && likedName && likerName) {
   console.log("Sms send")
    sendProfileLikedSms(
      likedUser.phoneNumber,
      likedName,
      likerName
    ).catch(console.error);
  }

  return like;
};

const dislikeUser = async (userId, likedUserId) => {
  const result = await UserLikes.deleteOne({ userId, likedUserId });

  if (result.deletedCount === 0) {
    throw new Error('Like not found');
  }

  return { success: true };
};

const getLikedUsers = async (userId, search = '', filter = '') => {
  const likes = await UserLikes.find({ userId })
    .populate({
      path: 'likedUserId',
      populate: { 
        path: 'userDetailId', 
        select: 'fullName city profileImage gender dateOfBirth isBusinessProfile businessName businessLogo businessCoverImage businessTagline businessCategory industry company position skills interests habits sports pincode',
        populate: [
          { path: 'city', model: 'City', select: 'name' },
          { path: 'businessCategory', model: 'BusinessCategory', select: 'name' }
        ]
      },
      select: 'userDetailId',
    })
    .lean();

  // Extract city IDs that need to be fetched (if not populated)
  const cityIds = [];
  likes.forEach((l) => {
    const city = l.likedUserId?.userDetailId?.city;
    if (city && typeof city !== 'object') {
      cityIds.push(city);
    }
  });

  // Fetch city names for unpopulated cities
  let cityMap = new Map();
  if (cityIds.length > 0) {
    const uniqueCityIds = [...new Set(cityIds)];
    const cities = await City.find({ _id: { $in: uniqueCityIds } }).select('name _id').lean();
    cityMap = new Map(cities.map(c => [c._id.toString(), c.name]));
  }

  let result = likes
    .filter(l => l.likedUserId && l.likedUserId.userDetailId)
    .map((l) => {
      let cityName = null;
      const city = l.likedUserId?.userDetailId?.city;
      
      if (city) {
        if (typeof city === 'object' && city.name) {
          // City is populated
          cityName = city.name;
        } else {
          // City is an ObjectId, get from map
          cityName = cityMap.get(city.toString()) || null;
        }
      }

      const ud = l.likedUserId.userDetailId;
      const isBiz = ud?.isBusinessProfile === true;
      const catName = isBiz ? (ud?.businessCategory?.name || ud?.businessCategory || null) : null;
      return {
        _id: l.likedUserId._id,
        fullName: isBiz ? ud?.businessName : ud?.fullName,
        city: cityName,
        profileImage: isBiz ? ud?.businessLogo : ud?.profileImage,
        gender: isBiz ? null : (ud?.gender || null),
        dateOfBirth: isBiz ? null : (ud?.dateOfBirth || null),
        isBusinessProfile: isBiz,
        businessTagline: ud?.businessTagline || null,
        businessName: isBiz ? ud?.businessName : null,
        businessLogo: isBiz ? ud?.businessLogo : null,
        businessCategory: catName,
        businessCategoryName: catName,
        _matchDetail: {
          _id: l.likedUserId._id,
          city: cityName,
          industry: ud?.industry,
          company: ud?.company,
          position: ud?.position,
          skills: ud?.skills,
          interests: ud?.interests,
          habits: ud?.habits,
          sports: ud?.sports,
          dateOfBirth: isBiz ? null : (ud?.dateOfBirth || null),
          pincode: ud?.pincode,
          businessCategory: ud?.businessCategory,
          businessCategoryName: catName,
          isBusinessProfile: isBiz,
        },
      };
    });

  if (filter === 'business') {
    result = result.filter(user => user.isBusinessProfile === true);
  } else if (filter === 'personal' || filter === 'people') {
    result = result.filter(user => user.isBusinessProfile !== true);
  }

  if (search && search.trim()) {
    result = result.filter(user => 
      user.fullName?.toLowerCase().includes(search.trim().toLowerCase())
    );
  }

  if (result.length > 0) {
    const reasonsMap = await computeAiMatchReasonsMap(userId, result.map(u => u._matchDetail));
    result = result.map(({ _matchDetail, ...u }) => ({
      ...u,
      aiMatchReasons: reasonsMap.get(String(u._id)) || [],
    }));
  }

  return result;
};

const clearPendingRequestsBetweenUsers = (userAId, userBId) =>
  UserRequests.deleteMany({
    $or: [
      { senderId: userAId, receiverId: userBId },
      { senderId: userBId, receiverId: userAId },
    ],
  });

const getUserDisplayName = (userDoc) =>
  (userDoc?.userDetailId?.isBusinessProfile
    ? userDoc.userDetailId.businessName
    : userDoc?.userDetailId?.fullName) || 'Member';

const getUserDisplayImage = (userDoc) =>
  userDoc?.userDetailId?.isBusinessProfile
    ? userDoc.userDetailId.businessLogo
    : userDoc?.userDetailId?.profileImage;

const notifyConnectionAccepted = ({ accepter, accepterId, originalSender, senderId }) => {
  const accepterName = getUserDisplayName(accepter);
  const accepterImage = getUserDisplayImage(accepter);
  const senderName = getUserDisplayName(originalSender);

  sendConnectionAcceptedNotification(senderId, accepterName, accepterId, accepterImage)
    .catch(console.error);

  if (originalSender?.userDetailId?.email) {
    sendConnectionAcceptedEmail(
      originalSender.userDetailId.email,
      senderName,
      accepterName
    ).catch(console.error);
  }

  if (originalSender?.phoneNumber) {
    sendConnectionAcceptedSms(
      originalSender.phoneNumber,
      senderName,
      accepterName
    ).catch(console.error);
  }
};

const sendConnectionRequest = async (senderId, receiverId) => {
  if (String(senderId) === String(receiverId)) {
    throw new Error('Cannot connect with yourself');
  }

  const [sender, receiver, existingConnection] = await Promise.all([
    User.findById(senderId).populate('userDetailId'),
    User.findById(receiverId).populate('userDetailId'),
    UserConnections.findOne({
      $or: [
        { connection1Id: senderId, connection2Id: receiverId },
        { connection1Id: receiverId, connection2Id: senderId },
      ],
    }),
  ]);

  if (!receiver) {
    throw new Error('Receiver not found');
  }

  if (existingConnection) {
    await clearPendingRequestsBetweenUsers(senderId, receiverId);
    return { isConnected: true, connection: existingConnection };
  }

  if (receiver.userDetailId?.fastConnect || receiver.userDetailId?.isBusinessProfile === true) {
    // Clean up any leftover pending requests in either direction before creating the instant connection
    await clearPendingRequestsBetweenUsers(senderId, receiverId);

    // Create the connection instantly
    const connection = await UserConnections.create({
      connection1Id: senderId,
      connection2Id: receiverId,
    });

    const senderName = getUserDisplayName(sender);
    const receiverName = getUserDisplayName(receiver);
    const receiverImage = getUserDisplayImage(receiver);

    // Send push notification + email that connection is accepted (non-blocking) to both A (sender) and B (receiver)
    sendConnectionAcceptedNotification(senderId, receiverName, receiverId, receiverImage)
      .catch(console.error);

    if (sender?.userDetailId?.email) {
      sendConnectionAcceptedEmail(
        sender.userDetailId.email,
        senderName,
        receiverName
      ).catch(console.error);
    }

    if (receiver?.userDetailId?.email) {
      sendFastConnectConnectedEmail(
        receiver.userDetailId.email,
        receiverName,
        senderName
      ).catch(console.error);
    }

    if (sender?.phoneNumber) {
      sendConnectionAcceptedSms(
        sender.phoneNumber,
        senderName,
        receiverName
      ).catch(console.error);
    }

    return { isConnected: true, connection };
  }

  const existingPending = await UserRequests.findOne({ senderId, receiverId, status: 'pending' });
  if (existingPending) {
    return existingPending;
  }

  const request = await UserRequests.create({ senderId, receiverId });

  const senderName = getUserDisplayName(sender);
  const senderImage = getUserDisplayImage(sender);
  const receiverName = getUserDisplayName(receiver);

  sendConnectionRequestNotification(receiverId, senderName, senderId, senderImage)
    .catch(console.error);

  if (receiver?.userDetailId?.email) {
    sendConnectionRequestEmail(
      receiver.userDetailId.email,
      receiverName,
      senderName
    ).catch(console.error);
  }

  if (receiver?.phoneNumber) {
    sendConnectionRequestSms(
      receiver.phoneNumber,
      receiverName,
      senderName
    ).catch(console.error);
  }

  return request;
};

const getSentRequests = async (userId, search = '', filter = '') => {
  const requests = await UserRequests.find({ senderId: userId, status: 'pending' })
    .populate({
      path: 'receiverId',
      populate: { 
        path: 'userDetailId', 
        select: 'fullName profileImage gender dateOfBirth isBusinessProfile businessName businessLogo businessCategory',
        populate: { path: 'businessCategory', model: 'BusinessCategory', select: 'name' }
      },
    })
    .select('receiverId')
    .lean();

  let result = requests.filter(r => r.receiverId && r.receiverId.userDetailId);

  if (filter === 'business') {
    result = result.filter(r => r.receiverId.userDetailId?.isBusinessProfile === true);
  } else if (filter === 'personal' || filter === 'people') {
    result = result.filter(r => r.receiverId.userDetailId?.isBusinessProfile !== true);
  }

  if (search && search.trim()) {
    result = result.filter(r => {
      const isBiz = r.receiverId.userDetailId?.isBusinessProfile === true;
      const name = isBiz ? r.receiverId.userDetailId?.businessName : r.receiverId.userDetailId?.fullName;
      return name?.toLowerCase().includes(search.trim().toLowerCase());
    });
  }

  return result;
};

const getReceivedRequests = async (userId, search = '', filter = '') => {
  const requests = await UserRequests.find({ receiverId: userId, status: 'pending' })
    .populate({
      path: 'senderId',
      populate: { 
        path: 'userDetailId', 
        select: 'fullName profileImage gender dateOfBirth isBusinessProfile businessName businessLogo businessCategory',
        populate: { path: 'businessCategory', model: 'BusinessCategory', select: 'name' }
      },
    })
    .select('senderId _id')
    .lean();

  let result = requests.filter(r => r.senderId && r.senderId.userDetailId);

  if (filter === 'business') {
    result = result.filter(r => r.senderId.userDetailId?.isBusinessProfile === true);
  } else if (filter === 'personal' || filter === 'people') {
    result = result.filter(r => r.senderId.userDetailId?.isBusinessProfile !== true);
  }

  if (search && search.trim()) {
    result = result.filter(r => {
      const isBiz = r.senderId.userDetailId?.isBusinessProfile === true;
      const name = isBiz ? r.senderId.userDetailId?.businessName : r.senderId.userDetailId?.fullName;
      return name?.toLowerCase().includes(search.trim().toLowerCase());
    });
  }

  return result;
};

const getActiveConnections = async (userId, search = '', filter = '') => {
  const [connections, loggedInUserDoc] = await Promise.all([
    UserConnections.find({
      $or: [
        { connection1Id: userId },
        { connection2Id: userId },
      ],
    }).lean(),
    User.findById(userId)
      .populate({
        path: 'userDetailId',
        populate: [
          { path: 'city', model: 'City', select: 'name' },
          { path: 'businessCategory', model: 'BusinessCategory', select: 'name' },
        ],
      })
      .select('userDetailId')
      .lean(),
  ]);

  const connectedUserIds = connections.map(c =>
    c.connection1Id.toString() === userId.toString() ? c.connection2Id : c.connection1Id
  );

  let result = await User.find({ _id: { $in: connectedUserIds } })
    .populate({
      path: 'userDetailId',
      select: 'fullName city profileImage gender dateOfBirth isBusinessProfile businessName businessLogo businessCoverImage businessTagline businessCategory industry company position skills interests habits sports pincode',
      populate: [
        { path: 'city', model: 'City', select: 'name' },
        { path: 'businessCategory', model: 'BusinessCategory', select: 'name' }
      ]
    })
    .select('userDetailId')
    .lean();

  // Extract city IDs that need to be fetched (if not populated)
  const cityIds = [];
  result.forEach((user) => {
    const city = user.userDetailId?.city;
    if (city && typeof city !== 'object') {
      cityIds.push(city);
    }
  });

  // Fetch city names for unpopulated cities + industry/company master maps for common-feature matching
  const Industry = require('../models/Industry.model');
  const Company = require('../models/Company.model');
  let cityMap = new Map();
  const [citiesList, industriesList, companiesList] = await Promise.all([
    cityIds.length > 0 ? City.find({ _id: { $in: [...new Set(cityIds)] } }).select('name _id').lean() : Promise.resolve([]),
    Industry.find().select('_id name').lean(),
    Company.find().select('_id name').lean(),
  ]);
  if (citiesList.length > 0) {
    cityMap = new Map(citiesList.map(c => [c._id.toString(), c.name]));
  }
  const industryMap = new Map(industriesList.map(i => [String(i._id), i.name]));
  const companyMap = new Map(companiesList.map(c => [String(c._id), c.name]));
  const resolveMaster = (val, map) => {
    const s = String(val || '').trim();
    if (!s) return '';
    if (/^[0-9a-fA-F]{24}$/.test(s)) return map.get(s) || '';
    return s;
  };

  const myDetailRaw = loggedInUserDoc?.userDetailId;
  const myDetail = myDetailRaw
    ? {
        ...myDetailRaw,
        industry: resolveMaster(myDetailRaw.industry, industryMap),
        company: resolveMaster(myDetailRaw.company, companyMap),
      }
    : null;
  const myCityName = myDetailRaw?.city?.name ? String(myDetailRaw.city.name).trim().toLowerCase() : '';

  const { rankProfilesByAiProfileMatch } = require('./ai.service');

  // Map results to include city names and resolved industry/company for matching
  let formattedResult = result
    .filter(user => user.userDetailId)
    .map((user) => {
      let cityName = null;
      const city = user.userDetailId?.city;
      
      if (city) {
        if (typeof city === 'object' && city.name) {
          cityName = city.name;
        } else {
          cityName = cityMap.get(city.toString()) || null;
        }
      }

      const isBiz = user.userDetailId.isBusinessProfile === true;
      const resolvedIndustry = resolveMaster(user.userDetailId.industry, industryMap);
      const resolvedCompany = resolveMaster(user.userDetailId.company, companyMap);

      return {
        _id: user._id,
        userDetailId: {
          ...user.userDetailId,
          fullName: isBiz ? user.userDetailId.businessName : user.userDetailId.fullName,
          profileImage: isBiz ? user.userDetailId.businessLogo : user.userDetailId.profileImage,
          gender: isBiz ? null : (user.userDetailId.gender || null),
          dateOfBirth: isBiz ? null : (user.userDetailId.dateOfBirth || null),
          city: cityName,
          industry: resolvedIndustry || user.userDetailId.industry,
          company: resolvedCompany || user.userDetailId.company,
          businessCategoryName: user.userDetailId.businessCategory?.name || '',
          isBusinessProfile: isBiz,
          businessTagline: user.userDetailId.businessTagline || null,
        }
      };
    });

  // Compute common features (aiMatchReasons) between logged-in user and each connection
  if (myDetail && formattedResult.length > 0) {
    const candidateInputs = formattedResult.map(u => ({
      _id: u._id,
      ...u.userDetailId,
    }));
    const ranked = rankProfilesByAiProfileMatch(myDetail, candidateInputs);
    const reasonsMap = new Map(ranked.map(r => [String(r._id), r.aiMatchReasons || []]));

    formattedResult = formattedResult.map(u => {
      const reasons = [...(reasonsMap.get(String(u._id)) || [])];
      const theirCity = u.userDetailId?.city ? String(u.userDetailId.city).trim() : '';
      if (myCityName && theirCity && myCityName === theirCity.toLowerCase() && reasons.length < 4) {
        reasons.push(`Same city: ${theirCity}`);
      }
      return {
        ...u,
        aiMatchReasons: reasons.slice(0, 4),
        userDetailId: {
          ...u.userDetailId,
          aiMatchReasons: reasons.slice(0, 4),
        },
      };
    });
  }

  if (filter === 'business') {
    formattedResult = formattedResult.filter(user => user.userDetailId?.isBusinessProfile === true);
  } else if (filter === 'personal' || filter === 'people') {
    formattedResult = formattedResult.filter(user => user.userDetailId?.isBusinessProfile !== true);
  }

  if (search && search.trim()) {
    formattedResult = formattedResult.filter(user => 
      user.userDetailId?.fullName?.toLowerCase().includes(search.trim().toLowerCase())
    );
  }

  return formattedResult;
};

const acceptRequest = async (requestId, receiverId) => {
  const request = await UserRequests.findOne({
    _id: requestId,
    receiverId,
    status: 'pending',
  });

  if (!request) throw new Error('Request not found');

  await UserConnections.create({
    connection1Id: request.senderId,
    connection2Id: request.receiverId,
  });

  // Send push notification + email (non-blocking)
  const [accepter, originalSender] = await Promise.all([
    User.findById(receiverId).populate('userDetailId'),
    User.findById(request.senderId).populate('userDetailId'),
  ]);

  notifyConnectionAccepted({
    accepter,
    accepterId: receiverId,
    originalSender,
    senderId: request.senderId,
  });

  await UserRequests.deleteOne({ _id: requestId });

  return { success: true };
};

const acceptAllPendingIncomingRequests = async (receiverId) => {
  const pendingRequests = await UserRequests.find({
    receiverId,
    status: 'pending',
  }).lean();

  if (pendingRequests.length === 0) {
    return { acceptedCount: 0 };
  }

  const senderIds = Array.from(new Set(pendingRequests.map((r) => String(r.senderId))));
  const [accepter, senders] = await Promise.all([
    User.findById(receiverId).populate('userDetailId'),
    User.find({ _id: { $in: senderIds } }).populate('userDetailId'),
  ]);
  const senderMap = new Map(senders.map((s) => [String(s._id), s]));

  let acceptedCount = 0;
  for (const senderIdStr of senderIds) {
    const existingConnection = await UserConnections.findOne({
      $or: [
        { connection1Id: senderIdStr, connection2Id: receiverId },
        { connection1Id: receiverId, connection2Id: senderIdStr },
      ],
    });

    await clearPendingRequestsBetweenUsers(senderIdStr, receiverId);

    if (!existingConnection) {
      await UserConnections.create({
        connection1Id: senderIdStr,
        connection2Id: receiverId,
      });
      acceptedCount++;

      const originalSender = senderMap.get(senderIdStr);
      if (originalSender) {
        notifyConnectionAccepted({
          accepter,
          accepterId: receiverId,
          originalSender,
          senderId: originalSender._id,
        });
      }
    }
  }

  return { acceptedCount };
};

const rejectRequest = async (requestId, receiverId) => {
  const result = await UserRequests.deleteOne({
    _id: requestId,
    receiverId,
    status: 'pending',
  });

  if (result.deletedCount === 0) {
    throw new Error('Request not found');
  }

  return { success: true };
};

const getUsersWhoLikedMe = async (userId, search = '', filter = '') => {
  const likes = await UserLikes.find({ likedUserId: userId })
    .populate({
      path: 'userId',
      populate: { 
        path: 'userDetailId', 
        select: 'fullName city profileImage gender dateOfBirth isBusinessProfile businessName businessLogo businessCoverImage businessTagline businessCategory industry company position skills interests habits sports pincode',
        populate: [
          { path: 'city', model: 'City', select: 'name' },
          { path: 'businessCategory', model: 'BusinessCategory', select: 'name' }
        ]
      },
      select: 'userDetailId',
    })
    .lean();

  // Extract city IDs that need to be fetched (if not populated)
  const cityIds = [];
  likes.forEach((l) => {
    const city = l.userId?.userDetailId?.city;
    if (city && typeof city !== 'object') {
      cityIds.push(city);
    }
  });

  // Fetch city names for unpopulated cities
  let cityMap = new Map();
  if (cityIds.length > 0) {
    const uniqueCityIds = [...new Set(cityIds)];
    const cities = await City.find({ _id: { $in: uniqueCityIds } }).select('name _id').lean();
    cityMap = new Map(cities.map(c => [c._id.toString(), c.name]));
  }

  let result = likes
    .filter(l => l.userId && l.userId.userDetailId)
    .map(l => {
      let cityName = null;
      const city = l.userId?.userDetailId?.city;
      
      if (city) {
        if (typeof city === 'object' && city.name) {
          // City is populated
          cityName = city.name;
        } else {
          // City is an ObjectId, get from map
          cityName = cityMap.get(city.toString()) || null;
        }
      }

      const ud = l.userId.userDetailId;
      const isBiz = ud?.isBusinessProfile === true;
      const catName = isBiz ? (ud?.businessCategory?.name || ud?.businessCategory || null) : null;
      return {
        _id: l.userId._id,
        fullName: isBiz ? ud?.businessName : ud?.fullName,
        city: cityName,
        profileImage: isBiz ? ud?.businessLogo : ud?.profileImage,
        gender: isBiz ? null : (ud?.gender || null),
        dateOfBirth: isBiz ? null : (ud?.dateOfBirth || null),
        isBusinessProfile: isBiz,
        businessTagline: ud?.businessTagline || null,
        businessName: isBiz ? ud?.businessName : null,
        businessLogo: isBiz ? ud?.businessLogo : null,
        businessCategory: catName,
        businessCategoryName: catName,
        _matchDetail: {
          _id: l.userId._id,
          city: cityName,
          industry: ud?.industry,
          company: ud?.company,
          position: ud?.position,
          skills: ud?.skills,
          interests: ud?.interests,
          habits: ud?.habits,
          sports: ud?.sports,
          dateOfBirth: isBiz ? null : (ud?.dateOfBirth || null),
          pincode: ud?.pincode,
          businessCategory: ud?.businessCategory,
          businessCategoryName: catName,
          isBusinessProfile: isBiz,
        },
      };
    });

  if (filter === 'business') {
    result = result.filter(user => user.isBusinessProfile === true);
  } else if (filter === 'personal' || filter === 'people') {
    result = result.filter(user => user.isBusinessProfile !== true);
  }

  if (search && search.trim()) {
    result = result.filter(user => 
      user.fullName?.toLowerCase().includes(search.trim().toLowerCase())
    );
  }

  if (result.length > 0) {
    const reasonsMap = await computeAiMatchReasonsMap(userId, result.map(u => u._matchDetail));
    result = result.map(({ _matchDetail, ...u }) => ({
      ...u,
      aiMatchReasons: reasonsMap.get(String(u._id)) || [],
    }));
  }

  return result;
};

const removeConnection = async (userId, connectionUserId) => {
  // Delete the active connection from UserConnections (bidirectional check)
  await UserConnections.deleteOne({
    $or: [
      { connection1Id: userId, connection2Id: connectionUserId },
      { connection1Id: connectionUserId, connection2Id: userId }
    ]
  });

  // Delete ALL requests between these two users (both sent and received, any status)
  await UserRequests.deleteMany({
    $or: [
      // User sent request to connectionUserId
      { senderId: userId, receiverId: connectionUserId },
      // User received request from connectionUserId
      { senderId: connectionUserId, receiverId: userId },
    ],
  });

  return { success: true };
};

const skipUser = async (userId, skippedUserId) => {
  // Create bidirectional skip records so both users don't see each other
  // If A skips B, then:
  // - A should not see B (userId skips skippedUserId)
  // - B should not see A (skippedUserId skips userId)
  
  // Use upsert to avoid duplicates
  await Promise.all([
    UserSkips.findOneAndUpdate(
      { userId, skippedUserId },
      { userId, skippedUserId },
      { upsert: true, new: true }
    ),
    UserSkips.findOneAndUpdate(
      { userId: skippedUserId, skippedUserId: userId },
      { userId: skippedUserId, skippedUserId: userId },
      { upsert: true, new: true }
    ),
  ]);

  return { success: true };
};

const getSkippedUsers = async (userId) => {
  const skips = await UserSkips.find({ userId })
    .populate({
      path: 'skippedUserId',
      populate: { 
        path: 'userDetailId', 
        select: 'fullName city profileImage gender dateOfBirth isBusinessProfile businessName businessLogo businessCoverImage businessTagline businessCategory industry company position skills interests habits sports pincode',
        populate: [
          { path: 'city', model: 'City', select: 'name' },
          { path: 'businessCategory', model: 'BusinessCategory', select: 'name' }
        ]
      },
      select: 'userDetailId',
    })
    .lean();

  const cityIds = [];
  skips.forEach((s) => {
    const city = s.skippedUserId?.userDetailId?.city;
    if (city && typeof city !== 'object') {
      cityIds.push(city);
    }
  });

  let cityMap = new Map();
  if (cityIds.length > 0) {
    const uniqueCityIds = [...new Set(cityIds)];
    const cities = await City.find({ _id: { $in: uniqueCityIds } }).select('name _id').lean();
    cityMap = new Map(cities.map(c => [c._id.toString(), c.name]));
  }

  return skips
    .filter(s => s.skippedUserId && s.skippedUserId.userDetailId)
    .map((s) => {
      let cityName = null;
      const city = s.skippedUserId?.userDetailId?.city;
      
      if (city) {
        if (typeof city === 'object' && city.name) {
          cityName = city.name;
        } else {
          cityName = cityMap.get(city.toString()) || null;
        }
      }

      const isBiz = s.skippedUserId.userDetailId?.isBusinessProfile === true;
      const catName = isBiz ? (s.skippedUserId.userDetailId?.businessCategory?.name || s.skippedUserId.userDetailId?.businessCategory || null) : null;
      return {
        _id: s.skippedUserId._id,
        fullName: isBiz ? s.skippedUserId.userDetailId?.businessName : s.skippedUserId.userDetailId?.fullName,
        city: cityName,
        profileImage: isBiz ? s.skippedUserId.userDetailId?.businessLogo : s.skippedUserId.userDetailId?.profileImage,
        gender: isBiz ? null : (s.skippedUserId.userDetailId?.gender || null),
        dateOfBirth: isBiz ? null : (s.skippedUserId.userDetailId?.dateOfBirth || null),
        isBusinessProfile: isBiz,
        businessTagline: s.skippedUserId.userDetailId?.businessTagline || null,
        businessName: isBiz ? s.skippedUserId.userDetailId?.businessName : null,
        businessLogo: isBiz ? s.skippedUserId.userDetailId?.businessLogo : null,
        businessCategory: catName,
        businessCategoryName: catName,
      };
    });
};

const unskipUser = async (userId, skippedUserId) => {
  await UserSkips.deleteMany({
    $or: [
      { userId, skippedUserId },
      { userId: skippedUserId, skippedUserId: userId }
    ]
  });
  return { success: true };
};

module.exports = {
  likeUser,
  dislikeUser,
  getLikedUsers,
  getUsersWhoLikedMe,
  sendConnectionRequest,
  getSentRequests,
  getReceivedRequests,
  getActiveConnections,
  acceptRequest,
  acceptAllPendingIncomingRequests,
  rejectRequest,
  removeConnection,
  skipUser,
  getSkippedUsers,
  unskipUser,
};