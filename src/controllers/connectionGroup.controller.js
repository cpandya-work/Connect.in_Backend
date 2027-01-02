const asyncHandler = require('../utils/asyncHandler');
const ConnectionGroup = require('../models/ConnectionGroup.model');
const UserConnections = require('../models/UserConnections.model');
const User = require('../models/User.model');
const Industry = require('../models/Industry.model');
const { success } = require('../utils/response');
const mongoose = require('mongoose');

const createGroupCtrl = asyncHandler(async (req, res) => {
  const { name, connections } = req.body;
  const userId = req.user._id;

  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Group name is required' });
  }

  const group = await ConnectionGroup.create({
    userId,
    name: name.trim(),
    connections: Array.isArray(connections) ? connections : [],
  });

  success(res, group, 'Group created successfully');
});

const getGroupsCtrl = asyncHandler(async (req, res) => {
  const userId = req.user._id;

  const groups = await ConnectionGroup.find({ userId })
    .populate({
      path: 'connections',
      populate: { path: 'userDetailId', select: 'fullName profileImage gender dateOfBirth isBusinessProfile businessName businessLogo' },
      select: 'userDetailId'
    })
    .sort({ createdAt: -1 })
    .lean();

  success(res, { groups }, 'Groups retrieved successfully');
});

const getGroupByIdCtrl = asyncHandler(async (req, res) => {
  const { groupId } = req.params;
  const userId = req.user._id;

  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    return res.status(400).json({ success: false, message: 'Invalid group ID' });
  }

  const group = await ConnectionGroup.findOne({ _id: groupId, userId })
    .populate({
      path: 'connections',
      populate: { path: 'userDetailId', select: 'fullName profileImage gender dateOfBirth isBusinessProfile businessName businessLogo' },
      select: 'userDetailId'
    })
    .lean();

  if (!group) {
    return res.status(404).json({ success: false, message: 'Group not found' });
  }

  success(res, { group }, 'Group retrieved successfully');
});

const updateGroupCtrl = asyncHandler(async (req, res) => {
  const { groupId } = req.params;
  const { name, connections } = req.body;
  const userId = req.user._id;

  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    return res.status(400).json({ success: false, message: 'Invalid group ID' });
  }

  const group = await ConnectionGroup.findOne({ _id: groupId, userId });
  if (!group) {
    return res.status(404).json({ success: false, message: 'Group not found' });
  }

  if (name !== undefined) {
    if (!name.trim()) {
      return res.status(400).json({ success: false, message: 'Group name cannot be empty' });
    }
    group.name = name.trim();
  }

  if (connections !== undefined) {
    group.connections = Array.isArray(connections) ? connections : [];
  }

  await group.save();

  const populatedGroup = await ConnectionGroup.findById(group._id)
    .populate({
      path: 'connections',
      populate: { path: 'userDetailId', select: 'fullName profileImage gender dateOfBirth isBusinessProfile businessName businessLogo' },
      select: 'userDetailId'
    })
    .lean();

  success(res, populatedGroup, 'Group updated successfully');
});

const deleteGroupCtrl = asyncHandler(async (req, res) => {
  const { groupId } = req.params;
  const userId = req.user._id;

  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    return res.status(400).json({ success: false, message: 'Invalid group ID' });
  }

  const result = await ConnectionGroup.deleteOne({ _id: groupId, userId });
  if (result.deletedCount === 0) {
    return res.status(404).json({ success: false, message: 'Group not found' });
  }

  success(res, null, 'Group deleted successfully');
});

/**
 * GET /api/connection/groups/smart-suggestions
 * Identify common parameters (interests, industry, hobbies, skills) shared by >= 3 connections.
 */
const getSmartGroupSuggestionsCtrl = asyncHandler(async (req, res) => {
  const userId = req.user._id;

  const connDocs = await UserConnections.find({
    $or: [{ connection1Id: userId }, { connection2Id: userId }],
  }).lean();

  const connectedUserIds = connDocs.map((c) =>
    String(c.connection1Id) === String(userId) ? c.connection2Id : c.connection1Id
  );

  if (connectedUserIds.length < 3) {
    return success(res, { suggestions: [] }, 'Smart group suggestions retrieved');
  }

  const [users, industries] = await Promise.all([
    User.find({ _id: { $in: connectedUserIds }, isDeleted: { $ne: true } })
      .populate(
        'userDetailId',
        'fullName profileImage gender dateOfBirth isBusinessProfile businessName businessLogo industry interests skills habits sports'
      )
      .select('_id userDetailId')
      .lean(),
    Industry.find({}).select('_id name').lean(),
  ]);

  const industryMap = new Map(industries.map((ind) => [String(ind._id), ind.name]));
  const buckets = new Map();

  const addToBucket = (type, category, rawLabel, memberObj) => {
    const label = String(rawLabel || '').trim();
    if (!label || /^[0-9a-fA-F]{24}$/.test(label)) return;
    const key = `${type}:${label.toLowerCase()}`;
    if (!buckets.has(key)) {
      buckets.set(key, {
        id: key,
        type,
        category,
        title: label,
        membersMap: new Map(),
      });
    }
    buckets.get(key).membersMap.set(String(memberObj._id), memberObj);
  };

  for (const u of users) {
    const d = u?.userDetailId;
    if (!d) continue;

    const memberObj = {
      _id: String(u._id),
      fullName: d.isBusinessProfile ? (d.businessName || d.fullName || 'Business') : (d.fullName || 'User'),
      profileImage: d.profileImage || '',
      gender: d.gender || '',
      dateOfBirth: d.dateOfBirth || null,
      isBusinessProfile: Boolean(d.isBusinessProfile),
      businessName: d.businessName || '',
      businessLogo: d.businessLogo || '',
    };

    if (d.industry) {
      const indName = industryMap.get(String(d.industry).trim()) || d.industry;
      addToBucket('industry', 'Industry', indName, memberObj);
    }

    (Array.isArray(d.interests) ? d.interests : []).forEach((item) => {
      addToBucket('interest', 'Common Interest', item, memberObj);
    });

    (Array.isArray(d.skills) ? d.skills : []).forEach((item) => {
      addToBucket('skill', 'Skill', item, memberObj);
    });

    (Array.isArray(d.habits) ? d.habits : []).forEach((item) => {
      addToBucket('hobby', 'Hobby / Habit', item, memberObj);
    });

    (Array.isArray(d.sports) ? d.sports : []).forEach((item) => {
      addToBucket('sport', 'Sport', item, memberObj);
    });
  }

  const suggestions = Array.from(buckets.values())
    .filter((b) => b.membersMap.size >= 3)
    .map((b) => {
      const members = Array.from(b.membersMap.values());
      return {
        id: b.id,
        type: b.type,
        category: b.category,
        title: b.title,
        count: members.length,
        memberIds: members.map((m) => m._id),
        members,
      };
    })
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));

  success(res, { suggestions }, 'Smart group suggestions retrieved');
});

module.exports = {
  createGroupCtrl,
  getGroupsCtrl,
  getGroupByIdCtrl,
  updateGroupCtrl,
  deleteGroupCtrl,
  getSmartGroupSuggestionsCtrl,
};
