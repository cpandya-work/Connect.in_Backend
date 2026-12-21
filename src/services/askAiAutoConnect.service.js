const mongoose = require('mongoose');
const AskAiRequest = require('../models/AskAiRequest.model');
const User = require('../models/User.model');
const City = require('../models/City.model');
const BusinessCategory = require('../models/BusinessCategory.model');
const UserSkips = require('../models/UserSkips.model');
const { sendConnectionRequest } = require('./connection.service');
const { searchProfilesByAskAiQuery } = require('./ai.service');

/**
 * Send connection requests automatically for matched profiles that aren't already connected or pending.
 */
async function autoConnectMatchesForUser(senderUserId, matchedProfiles = []) {
  const connectedIds = [];
  const pendingIds = [];

  for (const profile of matchedProfiles) {
    const receiverId = profile?._id || profile?.id;
    if (!receiverId || String(receiverId) === String(senderUserId)) continue;
    if (profile.alreadyConnect || profile.sendRequest || profile.isConnected) continue;

    try {
      const res = await sendConnectionRequest(senderUserId, receiverId);
      if (res?.isConnected) {
        connectedIds.push(String(receiverId));
      } else {
        pendingIds.push(String(receiverId));
      }
    } catch (err) {
      // Ignore already-sent / blocked / validation errors for individual matches
      if (err?.message && !/already/i.test(err.message)) {
        console.error(`[AskAI AutoConnect] Failed connecting ${senderUserId} -> ${receiverId}:`, err.message);
      }
    }
  }

  return {
    connectedIds,
    pendingIds,
    newlyConnectedCount: connectedIds.length + pendingIds.length,
  };
}

/**
 * Resolve cityName / businessCategoryName on a candidate UserDetail for AI matching.
 */
async function buildCandidateForAskAi(userDoc) {
  const d = userDoc?.userDetailId;
  if (!d) return null;

  let cityName = '';
  if (d.city && typeof d.city === 'object' && d.city.name) {
    cityName = d.city.name;
  } else if (d.city && mongoose.Types.ObjectId.isValid(d.city)) {
    const cityDoc = await City.findById(d.city).select('name').lean();
    cityName = cityDoc?.name || '';
  } else if (typeof d.city === 'string') {
    cityName = d.city;
  }

  let businessCategoryName = '';
  if (d.businessCategory && typeof d.businessCategory === 'object' && d.businessCategory.name) {
    businessCategoryName = d.businessCategory.name;
  } else if (d.businessCategory && mongoose.Types.ObjectId.isValid(d.businessCategory)) {
    const catDoc = await BusinessCategory.findById(d.businessCategory).select('name').lean();
    businessCategoryName = catDoc?.name || '';
  } else if (typeof d.businessCategory === 'string') {
    businessCategoryName = d.businessCategory;
  }

  return {
    ...d,
    _id: userDoc._id,
    cityName,
    businessCategoryName,
  };
}

/**
 * Whenever a user registers or updates their profile, check all active Auto-Connect Ask AI queries
 * and automatically send connection requests from matching searchers.
 */
async function processAutoConnectForCandidate(candidateUserId) {
  try {
    if (!candidateUserId) return { matchedRules: 0, sent: 0 };

    const activeRules = await AskAiRequest.find({
      autoConnect: true,
      userId: { $ne: candidateUserId },
    }).lean();

    if (!activeRules || activeRules.length === 0) {
      return { matchedRules: 0, sent: 0 };
    }

    const candidateUser = await User.findById(candidateUserId)
      .populate('userDetailId')
      .lean();
    if (!candidateUser || candidateUser.isDeleted || candidateUser.isActive === false || !candidateUser.userDetailId) {
      return { matchedRules: 0, sent: 0 };
    }

    const candidateProfile = await buildCandidateForAskAi(candidateUser);
    if (!candidateProfile) return { matchedRules: 0, sent: 0 };

    let sent = 0;
    let matchedRules = 0;

    for (const rule of activeRules) {
      try {
        const skipped = await UserSkips.findOne({
          $or: [
            { userId: rule.userId, skippedUserId: candidateUserId },
            { userId: candidateUserId, skippedUserId: rule.userId },
          ],
        }).lean();
        if (skipped) continue;

        const requesterUser = await User.findById(rule.userId)
          .populate('userDetailId')
          .lean();
        if (!requesterUser || requesterUser.isDeleted || requesterUser.isActive === false) continue;

        const requesterDetail = requesterUser.userDetailId || {};
        const matches = await searchProfilesByAskAiQuery(
          rule.query,
          requesterDetail,
          [candidateProfile],
          1
        );

        if (matches.length > 0) {
          matchedRules += 1;
          await sendConnectionRequest(rule.userId, candidateUserId);
          sent += 1;
          await AskAiRequest.updateOne(
            { _id: rule._id },
            { $inc: { autoConnectedCount: 1 } }
          );
        }
      } catch (innerErr) {
        if (innerErr?.message && !/already/i.test(innerErr.message)) {
          console.error(`[AskAI AutoConnect] Rule ${rule._id} error:`, innerErr.message);
        }
      }
    }

    return { matchedRules, sent };
  } catch (err) {
    console.error('[AskAI AutoConnect] processAutoConnectForCandidate error:', err.message);
    return { matchedRules: 0, sent: 0 };
  }
}

module.exports = {
  autoConnectMatchesForUser,
  processAutoConnectForCandidate,
};
