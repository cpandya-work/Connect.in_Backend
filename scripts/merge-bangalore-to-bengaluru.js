require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const mongoose = require('mongoose');
const connectDB = require('../src/config/database');
const City = require('../src/models/City.model');
const UserDetail = require('../src/models/UserDetail.model');
const Post = require('../src/models/Post.model');
const Card = require('../src/models/Card.model');
const SharePrompt = require('../src/models/SharePrompt.model');
const SharePromptRun = require('../src/models/SharePromptRun.model');
const DeletedUser = require('../src/models/DeletedUser.model');

const BANGALORE_REGEX = /^bangalore$/i;
const BENGALURU_REGEX = /^bengaluru$/i;

const mergeBangaloreToBengaluru = async ({ dryRun = false } = {}) => {
  console.log(`[CityMerge] Starting Bangalore -> Bengaluru merge (${dryRun ? 'DRY RUN' : 'APPLY MODE'})...`);

  const [bangaloreDocs, bengaluruDocs] = await Promise.all([
    City.find({ name: BANGALORE_REGEX }).lean(),
    City.find({ name: BENGALURU_REGEX }).lean(),
  ]);

  if (bangaloreDocs.length === 0 && bengaluruDocs.length === 0) {
    console.log('[CityMerge] Neither Bangalore nor Bengaluru exists in cities collection. Nothing to do.');
    return { status: 'no-op' };
  }

  let targetCity = bengaluruDocs[0] || null;
  let sourceCities = [...bangaloreDocs, ...bengaluruDocs.slice(1)];

  // If only Bangalore exists (no Bengaluru doc yet), rename the primary Bangalore doc in place
  if (!targetCity && sourceCities.length > 0) {
    targetCity = sourceCities[0];
    sourceCities = sourceCities.slice(1);
    console.log(`[CityMerge] No Bengaluru doc found; will rename Bangalore (${targetCity._id}) -> Bengaluru.`);
    if (!dryRun) {
      await City.updateOne(
        { _id: targetCity._id },
        { $set: { name: 'Bengaluru', isActive: true } }
      );
    }
  } else if (targetCity) {
    const anySourceMetro = sourceCities.some((c) => c.isMetro === true);
    if (!dryRun) {
      await City.updateOne(
        { _id: targetCity._id },
        {
          $set: {
            name: 'Bengaluru',
            isActive: true,
            isMetro: Boolean(targetCity.isMetro || anySourceMetro),
          },
        }
      );
    }
  }

  const targetId = targetCity._id;
  const targetIdStr = String(targetId);
  const sourceIds = sourceCities.map((c) => c._id);
  const sourceIdStrSet = new Set(sourceIds.map((id) => String(id)));

  console.log(`[CityMerge] Target city: Bengaluru (${targetIdStr})`);
  console.log(`[CityMerge] Source duplicate city IDs: ${sourceIds.length > 0 ? sourceIds.map(String).join(', ') : 'none'}`);

  const summary = {
    targetCityId: targetIdStr,
    removedCityIds: sourceIds.map(String),
    userDetailsUpdated: 0,
    postsAuthorCityUpdated: 0,
    postsRecommendationsUpdated: 0,
    cardsUpdated: 0,
    sharePromptRunsUpdated: 0,
    sharePromptsUpdated: 0,
    deletedUsersUpdated: 0,
    citiesRemoved: 0,
  };

  if (sourceIds.length > 0) {
    if (dryRun) {
      summary.userDetailsUpdated = await UserDetail.countDocuments({ city: { $in: sourceIds } });
      summary.postsAuthorCityUpdated = await Post.countDocuments({ authorCity: { $in: sourceIds } });
    } else {
      const udRes = await UserDetail.updateMany(
        { city: { $in: sourceIds } },
        { $set: { city: targetId } }
      );
      summary.userDetailsUpdated = udRes.modifiedCount || 0;

      const postCityRes = await Post.updateMany(
        { authorCity: { $in: sourceIds } },
        { $set: { authorCity: targetId } }
      );
      summary.postsAuthorCityUpdated = postCityRes.modifiedCount || 0;
    }
  }

  // Normalize cached AI recommendation city strings on posts
  const postsWithRecCity = await Post.find({
    $or: [
      { 'aiRecommendations.people.city': BANGALORE_REGEX },
      { 'aiRecommendations.businesses.city': BANGALORE_REGEX },
    ],
  });
  for (const post of postsWithRecCity) {
    let changed = false;
    for (const p of post.aiRecommendations?.people || []) {
      if (p.city && BANGALORE_REGEX.test(p.city.trim())) {
        p.city = 'Bengaluru';
        changed = true;
      }
    }
    for (const b of post.aiRecommendations?.businesses || []) {
      if (b.city && BANGALORE_REGEX.test(b.city.trim())) {
        b.city = 'Bengaluru';
        changed = true;
      }
    }
    if (changed) {
      summary.postsRecommendationsUpdated += 1;
      if (!dryRun) await post.save();
    }
  }

  // Normalize Card.targetCities string arrays (avoid duplicates)
  const cardsWithBangalore = await Card.find({ targetCities: BANGALORE_REGEX });
  for (const card of cardsWithBangalore) {
    const deduped = [];
    const seen = new Set();
    for (const rawCity of card.targetCities || []) {
      const normalized = BANGALORE_REGEX.test(String(rawCity).trim()) ? 'Bengaluru' : String(rawCity).trim();
      const key = normalized.toLowerCase();
      if (normalized && !seen.has(key)) {
        seen.add(key);
        deduped.push(normalized);
      }
    }
    summary.cardsUpdated += 1;
    if (!dryRun) {
      card.targetCities = deduped;
      await card.save();
    }
  }

  // Update SharePromptRun references & names
  const runFilter = sourceIds.length > 0
    ? { $or: [{ cityId: { $in: sourceIds } }, { cityName: BANGALORE_REGEX }] }
    : { cityName: BANGALORE_REGEX };

  if (dryRun) {
    summary.sharePromptRunsUpdated = await SharePromptRun.countDocuments(runFilter);
  } else {
    const runRes = await SharePromptRun.updateMany(
      runFilter,
      { $set: { cityId: targetId, cityName: 'Bengaluru' } }
    );
    summary.sharePromptRunsUpdated = runRes.modifiedCount || 0;
  }

  // Merge SharePrompt.citySharedDates keys & lastRunSummary city names
  const sharePrompts = await SharePrompt.find({});
  for (const prompt of sharePrompts) {
    let changed = false;
    if (prompt.citySharedDates && sourceIdStrSet.size > 0) {
      let mergedDate = prompt.citySharedDates.get(targetIdStr) || '';
      for (const srcIdStr of sourceIdStrSet) {
        const srcDate = prompt.citySharedDates.get(srcIdStr);
        if (srcDate) {
          if (!mergedDate || srcDate > mergedDate) mergedDate = srcDate;
          prompt.citySharedDates.delete(srcIdStr);
          changed = true;
        }
      }
      if (mergedDate && prompt.citySharedDates.get(targetIdStr) !== mergedDate) {
        prompt.citySharedDates.set(targetIdStr, mergedDate);
        changed = true;
      }
    }
    if (Array.isArray(prompt.lastRunSummary?.cityResults)) {
      for (const r of prompt.lastRunSummary.cityResults) {
        if (r.cityName && BANGALORE_REGEX.test(r.cityName.trim())) {
          r.cityName = 'Bengaluru';
          changed = true;
        }
      }
    }
    if (changed) {
      summary.sharePromptsUpdated += 1;
      if (!dryRun) await prompt.save();
    }
  }

  // Normalize DeletedUser.city strings
  if (dryRun) {
    summary.deletedUsersUpdated = await DeletedUser.countDocuments({ city: BANGALORE_REGEX });
  } else {
    const delRes = await DeletedUser.updateMany(
      { city: BANGALORE_REGEX },
      { $set: { city: 'Bengaluru' } }
    );
    summary.deletedUsersUpdated = delRes.modifiedCount || 0;
  }

  // Remove old duplicate Bangalore / extra Bengaluru documents from cities
  if (sourceIds.length > 0) {
    if (dryRun) {
      summary.citiesRemoved = sourceIds.length;
    } else {
      const cityDelRes = await City.deleteMany({ _id: { $in: sourceIds } });
      summary.citiesRemoved = cityDelRes.deletedCount || 0;
    }
  }

  console.log('[CityMerge] Summary:', summary);
  return summary;
};

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  (async () => {
    try {
      await connectDB();
      await mergeBangaloreToBengaluru({ dryRun });
      await mongoose.disconnect();
      process.exit(0);
    } catch (err) {
      console.error('[CityMerge] Error:', err);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    }
  })();
}

module.exports = { mergeBangaloreToBengaluru };
