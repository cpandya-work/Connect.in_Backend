const mongoose = require('mongoose');
const axios = require('axios');
const UserDetail = require('../models/UserDetail.model');
const User = require('../models/User.model');
const City = require('../models/City.model');
const Interest = require('../models/Interest.model');

/**
 * Automatically formulate a concise, clear question using AI for every ask or share submission
 */
async function generateAiQuestion(content, postType = 'ask', targetSegments = {}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!content || !content.trim()) return '';

  if (apiKey && apiKey.startsWith('sk-')) {
    try {
      const isAsk = postType === 'ask';
      const systemInstruction = isAsk
        ? 'You are an AI assistant for Connect.in, a professional and community network in India. Given what the user wrote in their ask submission, formulate a single concise, clear, and natural question (10 to 18 words) that encapsulates what the user is asking. Always end with a question mark. Do not include quotes, prefixes like "Question:", or any markdown formatting. Return ONLY the question.'
        : 'You are an AI assistant for Connect.in, a professional and community network in India. The user shared an insight, experience, or update. Formulate a single compelling, natural question (10 to 18 words) that introduces what is being shared so other community members are eager to read it. Always end with a question mark. Do not include quotes, prefixes like "Question:", or any markdown formatting. Return ONLY the question.';

      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: content.trim() }
          ],
          max_tokens: 60,
          temperature: 0.5
        },
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 8000
        }
      );

      const q = response.data?.choices?.[0]?.message?.content?.trim();
      if (q) {
        let cleanQ = q.replace(/^["'\s]+|["'\s]+$/g, '').replace(/^Question:\s*/i, '');
        if (!cleanQ.endsWith('?')) cleanQ += '?';
        return cleanQ;
      }
    } catch (err) {
      console.error('OpenAI Question generation error:', err.message);
    }
  }

  // Fallback heuristic if API fails or offline
  const firstLine = content.trim().split('\n')[0].trim();
  if (firstLine.includes('?')) {
    const match = firstLine.match(/[^.!?]*\?/);
    if (match) return match[0].trim();
  }
  const cleanFirst = firstLine.replace(/[.!]+$/, '').slice(0, 100).trim();
  return cleanFirst.endsWith('?') ? cleanFirst : `${cleanFirst}?`;
}

/**
 * Generate AI Answer for a question using OpenAI API (with smart fallback)
 */
async function generateAiAnswer(questionContent, targetSegments = {}) {
  const apiKey = process.env.OPENAI_API_KEY;

  if (apiKey && apiKey.startsWith('sk-')) {
    try {
      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content: 'You are an expert AI assistant for Connect.in, a professional and community network in India. Provide concise, practical and accurate answers. Format answers with clear numbered key points. Answer the users question directly. Do not invent facts or requirements. When information depends on location, industry or circumstances, clearly mention that.'
            },
            {
              role: 'user',
              content: `Question: "${questionContent}"`
            }
          ],
          max_tokens: 800
        },
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 12000
        }
      );

      let text = '';
      if (response.data && response.data.choices && response.data.choices.length > 0) {
        const choice = response.data.choices[0];
        if (typeof choice?.message?.content === 'string') text = choice.message.content.trim();
        else if (typeof choice?.text === 'string') text = choice.text.trim();
      }

      // Ensure text is strictly a string (not an object or array)
      if (typeof text !== 'string') {
        text = String(text || '');
      }

      if (text && text.trim()) {
        return {
          content: text.trim(),
          sources: ['Community knowledge', 'Industry guidelines', 'Connect.in trusted sources'],
          createdAt: new Date()
        };
      }
    } catch (err) {
      console.error('OpenAI API call failed, using smart fallback:', err.message);
    }
  }

  // Fallback structured AI Answer when OPENAI_API_KEY is not configured or fails
  const qLower = (questionContent || '').toLowerCase();
  let fallbackPoints = [];

  if (qLower.includes('restaurant') || qLower.includes('food') || qLower.includes('cafe')) {
    fallbackPoints = [
      '1. Licenses & Approvals: FSSAI license, trade license from local Corporation, fire safety NOC, Shops & Establishments registration, GST registration.',
      '2. Location: Choose a high-footfall commercial area based on your target audience, visibility, and parking access.',
      '3. Investment & Budget: Estimate initial setup cost (kitchen equipment, interior, lease deposit, working capital for 6 months).',
      '4. Staffing & Operations: Hire experienced head chef and kitchen staff; set strict food safety standards.',
      '5. Local Preferences & Marketing: Focus on quality, local taste preferences, and leverage local social media & delivery platforms.'
    ];
  } else if (qLower.includes('business') || qLower.includes('start') || qLower.includes('company')) {
    fallbackPoints = [
      '1. Legal Entity & Registration: Choose Company (Pvt Ltd, LLP, OPC) or Partnership; register GST and MSME Udyam.',
      '2. Market Research: Validate problem-solution fit, competitor pricing, and target customer demographics.',
      '3. Financial Planning: Calculate initial capital, monthly burn rate, and projected break-even timeline.',
      '4. Team & Hiring: Focus on key technical and sales skills needed for early traction.',
      '5. Brand & Marketing: Build digital presence, network on Connect.in, and execute targeted outreach.'
    ];
  } else {
    fallbackPoints = [
      '1. Scope & Requirements: Clearly define your objectives, requirements, and key success metrics.',
      '2. Market Insights: Consult local experts and experienced members on Connect.in for insights.',
      '3. Resource Planning: Estimate budget, timeline, and essential tools or services required.',
      '4. Execution Strategy: Break down the task into actionable milestones and prioritize high-impact steps.'
    ];
  }

  const fallbackText = `Here are the key aspects to consider:\n\n${fallbackPoints.join('\n\n')}\n\nFor detailed guidance, feel free to connect with experienced members and verified businesses on Connect.in.`;

  return {
    content: fallbackText,
    sources: ['Community knowledge', 'Connect.in trusted sources'],
    createdAt: new Date()
  };
}

function getAgeGroup(dateOfBirth) {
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
}

const AGE_BRACKETS = ['20-25', '26-35', '36-50', '51-65', '65+'];

function getSimilarAgeGroups(ageGroup) {
  if (!ageGroup) return AGE_BRACKETS;
  const idx = AGE_BRACKETS.indexOf(ageGroup);
  if (idx === -1) return [ageGroup];
  const similar = [AGE_BRACKETS[idx]];
  if (idx > 0) similar.push(AGE_BRACKETS[idx - 1]);
  if (idx < AGE_BRACKETS.length - 1) similar.push(AGE_BRACKETS[idx + 1]);
  return similar;
}

/**
 * Recommend People and Businesses who can help answer/fulfill a question
 */
async function recommendPeopleAndBusinesses(questionContent, targetSegments = {}, currentUserId = null) {
  try {
    const isPeopleWhoCanHelp = targetSegments.audienceType === 'help';
    const maxLimit = isPeopleWhoCanHelp ? 500 : 3;

    // Fetch all cities for safe lookup (handles both ObjectId refs and plain string city names)
    const allCities = await City.find({}).lean();
    const cityMap = new Map(allCities.map(c => [String(c._id), c.name]));
    const resolveCityName = (cityField) => {
      if (!cityField) return '';
      if (typeof cityField === 'object' && cityField._id) {
        return (cityField.name || cityMap.get(String(cityField._id)) || '').trim();
      }
      const strVal = String(cityField).trim();
      return (cityMap.get(strVal) || strVal).trim();
    };

    // Get author details (city and age) for restricting when audience is 'help'
    let authorCityName = '';
    let authorCityIdStr = '';
    let authorAgeGroup = null;

    if (currentUserId) {
      const authorUser = await User.findById(currentUserId)
        .populate('userDetailId')
        .lean();
      const authorDetail = authorUser?.userDetailId;
      if (authorDetail) {
        if (authorDetail.city) {
          authorCityName = resolveCityName(authorDetail.city).toLowerCase();
          authorCityIdStr = String(authorDetail.city._id || authorDetail.city);
        }
        if (authorDetail.dateOfBirth) {
          authorAgeGroup = getAgeGroup(authorDetail.dateOfBirth);
        }
      }
    }

    const cityLoc = (targetSegments.cityLocation || authorCityName || '').toLowerCase();
    const similarAgeGroups = targetSegments.ageGroups && targetSegments.ageGroups.length > 0
      ? targetSegments.ageGroups
      : getSimilarAgeGroups(authorAgeGroup);

    const qLower = (questionContent || '').toLowerCase();
    const targetIndustries = (targetSegments.industries || []).map(i => i.toLowerCase());
    const targetInterests = (targetSegments.interests || []).map(i => i.toLowerCase());

    // Fetch users populated with user detail safely
    const allUsers = await User.find({ isDeleted: { $ne: true }, isActive: { $ne: false } })
      .populate('userDetailId')
      .lean();

    const peopleList = [];
    const businessList = [];

    for (const u of allUsers) {
      if (!u || !u.userDetailId) continue;
      const detail = u.userDetailId;
      // Skip asking user
      if (currentUserId && (String(u._id) === String(currentUserId) || String(detail._id) === String(currentUserId))) continue;

      const cityName = resolveCityName(detail.city).toLowerCase();
      const cityIdStr = String(detail.city?._id || detail.city || '');

      // When 'People who can help' is selected: Restrict prospects to same city and similar age groups
      if (isPeopleWhoCanHelp) {
        // 1. Same City restriction
        if (authorCityIdStr || authorCityName || cityLoc) {
          const isSameCity = Boolean(
            (authorCityIdStr && cityIdStr && authorCityIdStr === cityIdStr) ||
            (authorCityName && cityName && (authorCityName.includes(cityName) || cityName.includes(authorCityName))) ||
            (cityLoc && cityName && cityName.includes(cityLoc))
          );
          if (!isSameCity) continue;
        }

        // 2. Similar Age Group restriction (for people profiles)
        if (!detail.isBusinessProfile) {
          const candidateAgeGroup = detail.dateOfBirth ? getAgeGroup(detail.dateOfBirth) : null;
          if (candidateAgeGroup && similarAgeGroups && similarAgeGroups.length > 0) {
            if (!similarAgeGroups.includes(candidateAgeGroup)) continue;
          }
        }
      }

      const industryStr = (detail.industry || detail.businessCategory?.name || '').toLowerCase();
      const positionStr = (detail.position || '').toLowerCase();
      const skillsStr = (detail.skills || []).join(' ').toLowerCase();
      const interestsStr = (detail.interests || []).join(' ').toLowerCase();
      const descStr = (detail.businessDescription || detail.businessTagline || '').toLowerCase();
      const combinedText = `${detail.fullName || ''} ${detail.businessName || ''} ${cityName} ${industryStr} ${positionStr} ${skillsStr} ${interestsStr} ${descStr}`.toLowerCase();

      // Relevance Score calculation
      let score = 0;

      // Question content matching
      if (qLower.length > 0) {
        const words = qLower.split(/\s+/).filter(w => w.length > 3);
        words.forEach(word => {
          if (combinedText.includes(word)) score += 3;
        });
      }

      // City match bonus
      if (cityLoc && cityName.toLowerCase().includes(cityLoc)) {
        score += 10;
      }

      // Industry / Interest match bonus
      targetIndustries.forEach(ind => {
        if (combinedText.includes(ind)) score += 8;
      });
      targetInterests.forEach(interest => {
        if (combinedText.includes(interest)) score += 8;
      });

      // Business vs Person categorization
      if (detail.isBusinessProfile) {
        if (detail.businessApprovalStatus === 'rejected') continue;
        businessList.push({
          user: u,
          userDetail: detail,
          score: score + (detail.businessApprovalStatus === 'approved' ? 5 : 0)
        });
      } else {
        peopleList.push({
          user: u,
          userDetail: detail,
          score
        });
      }
    }

    // Sort by score descending
    peopleList.sort((a, b) => b.score - a.score);
    businessList.sort((a, b) => b.score - a.score);

    // Matching People (up to 500 when 'People who can help' is selected, else 3)
    const realPeople = peopleList.slice(0, maxLimit).map(item => {
      const u = item.user;
      const d = item.userDetail;
      const resolvedName = resolveCityName(d.city);
      const cityName = resolvedName ? (resolvedName.includes('India') ? resolvedName : `${resolvedName}, India`) : '';
      return {
        user: u._id,
        fullName: d.fullName || 'Connect Member',
        position: d.position || d.industry || 'Professional',
        city: cityName,
        profileImage: d.profileImage || '',
        gender: d.gender || 'Other',
        dateOfBirth: d.dateOfBirth || null
      };
    });

    // Matching Businesses (up to 500 when 'People who can help' is selected, else 3)
    const realBusinesses = businessList.slice(0, maxLimit).map(item => {
      const u = item.user;
      const d = item.userDetail;
      const resolvedName = resolveCityName(d.city);
      const cityName = resolvedName ? (resolvedName.includes('India') ? resolvedName : `${resolvedName}, India`) : '';
      return {
        user: u._id,
        businessName: d.businessName || 'Connect Business',
        businessCategory: d.businessTagline || d.industry || 'Verified Business Services',
        city: cityName,
        businessLogo: d.businessLogo || ''
      };
    });

    return {
      people: realPeople,
      businesses: realBusinesses
    };
  } catch (err) {
    console.error('Error generating profile recommendations:', err);
    return { people: [], businesses: [] };
  }
}

/**
 * Rank candidate profiles using AI Profile-to-Profile matching logic based on priority:
 * 1. Industry (most important)
 * 2. Interest
 * 3. Skills
 * 4. Company
 * 5. Hobbies (habits / sports)
 * 6. Age (+/- 2 yrs)
 * 7. Pincode
 * Location alone is never used as a match reason.
 */
function calcAgeFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  return Math.floor((Date.now() - d.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
}

function getAgeTierAndDiff(candidateAge, userAge) {
  if (userAge === null || userAge === undefined || candidateAge === null || candidateAge === undefined) {
    return { tier: 2, diff: Infinity };
  }
  const diff = Math.abs(userAge - candidateAge);
  return { tier: diff <= 2 ? 0 : 1, diff };
}

function rankProfilesByAiProfileMatch(loggedInUserDetail, candidateProfiles) {
  if (!loggedInUserDetail || !Array.isArray(candidateProfiles) || candidateProfiles.length === 0) {
    return candidateProfiles;
  }

  const calcAge = calcAgeFromDob;

  const userIndustry = (loggedInUserDetail.industry || loggedInUserDetail.businessCategory?.name || '').toString().trim().toLowerCase();
  const userCompany = (loggedInUserDetail.company || '').toString().trim().toLowerCase();
  const userSkills = (loggedInUserDetail.skills || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  const userInterests = (loggedInUserDetail.interests || []).map(i => String(i).trim().toLowerCase()).filter(Boolean);
  const userHobbies = [
    ...(loggedInUserDetail.habits || []),
    ...(loggedInUserDetail.sports || [])
  ].map(h => String(h).trim().toLowerCase()).filter(Boolean);
  const userAge = loggedInUserDetail.age || calcAge(loggedInUserDetail.dateOfBirth);
  const userPincode = (loggedInUserDetail.pincode || '').toString().trim();

  const scoredProfiles = candidateProfiles.map(profile => {
    let score = 0;
    const matchReasons = [];

    const rawIndustry = (profile.industry || profile.businessCategoryName || profile.businessCategory || '').toString().trim();
    const industry = /^[0-9a-fA-F]{24}$/.test(rawIndustry) ? '' : rawIndustry.toLowerCase();
    const rawCompany = (profile.company || '').toString().trim();
    const company = /^[0-9a-fA-F]{24}$/.test(rawCompany) ? '' : rawCompany.toLowerCase();

    const skillsRaw = Array.isArray(profile.skills) ? profile.skills.filter(Boolean) : [];
    const interestsRaw = Array.isArray(profile.interests) ? profile.interests.filter(Boolean) : [];
    const hobbiesRaw = [
      ...(Array.isArray(profile.habits) ? profile.habits : []),
      ...(Array.isArray(profile.sports) ? profile.sports : [])
    ].filter(Boolean);

    const skills = skillsRaw.map(s => String(s).trim().toLowerCase());
    const interests = interestsRaw.map(i => String(i).trim().toLowerCase());
    const hobbies = hobbiesRaw.map(h => String(h).trim().toLowerCase());

    const candidateAge = profile.age || calcAge(profile.dateOfBirth);
    const candidatePincode = (profile.pincode || '').toString().trim();

    // 1. Industry (most important)
    if (userIndustry && industry && (userIndustry.includes(industry) || industry.includes(userIndustry))) {
      score += 100;
      matchReasons.push(`Industry: ${rawIndustry}`);
    }

    // 2. Interest
    const matchingInterests = interestsRaw.filter(i => {
      const il = String(i).trim().toLowerCase();
      return userInterests.some(ui => ui === il || ui.includes(il) || il.includes(ui));
    });
    if (matchingInterests.length > 0) {
      score += 60 + Math.max(0, matchingInterests.length - 1) * 15;
      matchReasons.push(`Shared interests: ${matchingInterests.slice(0, 2).join(', ')}`);
    }

    // 3. Skills
    const matchingSkills = skillsRaw.filter(s => {
      const sl = String(s).trim().toLowerCase();
      return userSkills.some(us => us === sl || us.includes(sl) || sl.includes(us));
    });
    if (matchingSkills.length > 0) {
      score += 45 + Math.max(0, matchingSkills.length - 1) * 10;
      matchReasons.push(`Shared skills: ${matchingSkills.slice(0, 2).join(', ')}`);
    }

    // 4. Company
    if (userCompany && company && (userCompany.includes(company) || company.includes(userCompany))) {
      score += 30;
      matchReasons.push(`Company: ${rawCompany}`);
    }

    // 5. Hobbies (habits / sports)
    const matchingHobbies = hobbiesRaw.filter(h => {
      const hl = String(h).trim().toLowerCase();
      return userHobbies.some(uh => uh === hl || uh.includes(hl) || hl.includes(uh));
    });
    if (matchingHobbies.length > 0) {
      score += 20 + Math.max(0, matchingHobbies.length - 1) * 5;
      matchReasons.push(`Shared hobbies: ${matchingHobbies.slice(0, 2).join(', ')}`);
    }

    // 6. Age (+/- 2 yrs)
    if (userAge !== null && candidateAge !== null && Math.abs(userAge - candidateAge) <= 2) {
      score += 12;
      matchReasons.push('Similar age (±2 yrs)');
    }

    // 7. Pincode
    if (userPincode && candidatePincode && userPincode === candidatePincode) {
      score += 8;
      matchReasons.push(`Same pincode (${candidatePincode})`);
    }

    const { tier: ageTier, diff: ageDiff } = getAgeTierAndDiff(candidateAge, userAge);

    return {
      profile,
      score,
      ageTier,
      ageDiff,
      matchReasons
    };
  });

  // Filter out profiles with zero relevant matches; prioritize +/- 2 yrs first, then gradually younger/older
  const matchedOnly = scoredProfiles
    .filter(item => item.score > 0)
    .sort((a, b) => {
      if (userAge !== null) {
        if (a.ageTier !== b.ageTier) return a.ageTier - b.ageTier;
        if (a.ageTier === 1 && a.ageDiff !== b.ageDiff) return a.ageDiff - b.ageDiff;
      }
      return b.score - a.score;
    });

  return matchedOnly.map(item => ({
    ...item.profile,
    aiMatchScore: item.score,
    aiMatchReasons: item.matchReasons.slice(0, 4)
  }));
}

const FALLBACK_INTEREST_KEYWORDS = [
  { interest: 'Reading', keywords: ['book', 'books', 'reading', 'novel', 'author', 'literature'] },
  { interest: 'Startups', keywords: ['startup', 'startups', 'founder', 'pitch', 'funding', 'investor', 'saas', 'mvp', 'bootstrapped'] },
  { interest: 'Technology', keywords: ['software', 'app', 'website', 'coding', 'developer', 'tech', 'cloud', 'api', 'react', 'node', 'python', 'ai'] },
  { interest: 'Marketing', keywords: ['marketing', 'seo', 'branding', 'social media', 'ads', 'campaign', 'growth', 'd2c', 'digital marketing'] },
  { interest: 'Finance', keywords: ['finance', 'investment', 'investing', 'stock', 'mutual fund', 'tax', 'gst', 'loan', 'accounting', 'budget'] },
  { interest: 'Career', keywords: ['job', 'career', 'resume', 'interview', 'hiring', 'salary', 'promotion', 'freelance', 'internship'] },
  { interest: 'Business', keywords: ['business', 'vendor', 'b2b', 'client', 'sales', 'partnership', 'company', 'enterprise', 'retail'] },
  { interest: 'Health & Fitness', keywords: ['health', 'fitness', 'gym', 'diet', 'workout', 'yoga', 'mental health', 'doctor', 'nutrition'] },
  { interest: 'Travel', keywords: ['travel', 'trip', 'vacation', 'flight', 'hotel', 'tourism', 'itinerary', 'visa'] },
  { interest: 'Real Estate', keywords: ['real estate', 'property', 'flat', 'apartment', 'rent', 'broker', 'home loan'] },
  { interest: 'Education', keywords: ['course', 'college', 'university', 'exam', 'degree', 'learning', 'training', 'certification', 'study'] },
  { interest: 'Food', keywords: ['food', 'restaurant', 'cafe', 'recipe', 'catering', 'cooking', 'dining'] },
];

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTaggedInterests(rawTags, availableInterests = []) {
  const canonicalMap = new Map(
    availableInterests.map(name => [name.toLowerCase(), name])
  );
  const seen = new Set();
  const result = [];

  for (const tag of rawTags) {
    if (typeof tag !== 'string') continue;
    const trimmed = tag.trim().slice(0, 40);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const canonical = canonicalMap.get(key) || trimmed;
    const canonicalKey = canonical.toLowerCase();
    if (!seen.has(canonicalKey)) {
      seen.add(canonicalKey);
      result.push(canonical);
      if (result.length >= 2) break;
    }
  }

  return result;
}

/**
 * Automatically detect 1-2 interest tags for an Ask/Share post when none were chosen by the user.
 */
async function autoTagPostInterests(postText, postType = 'ask') {
  const text = (postText || '').trim();
  if (!text) return [];

  let availableInterests = [];
  try {
    const docs = await Interest.find({ isActive: true }).select('name -_id').lean();
    availableInterests = Array.from(
      new Set(docs.map(d => (d.name || '').trim()).filter(Boolean))
    );
  } catch (dbErr) {
    console.error('Error loading master interests for auto-tagging:', dbErr.message);
  }

  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey && apiKey.startsWith('sk-')) {
    try {
      const listInstruction = availableInterests.length > 0
        ? `Available platform interests: ${JSON.stringify(availableInterests)}. Prefer selecting 1 to 2 exact matches from this list whenever applicable. Only if none in the list fit the post topic, suggest 1 to 2 concise Title Case broad interest tags (e.g. "Startups", "Technology", "Marketing", "Finance", "Career", "Business", "Health & Fitness").`
        : 'Suggest 1 to 2 concise Title Case broad interest tags that best fit the post topic (e.g. "Startups", "Technology", "Marketing", "Finance", "Career", "Business").';

      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content: `You categorize community ${postType} posts for Connect.in by interest topics. ${listInstruction} Return ONLY a valid JSON array of 1 to 2 strings (e.g. ["Marketing", "Startups"]). No markdown or extra text.`
            },
            { role: 'user', content: text.slice(0, 1200) }
          ],
          max_tokens: 60,
          temperature: 0.2
        },
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 6000
        }
      );

      const rawContent = response.data?.choices?.[0]?.message?.content?.trim() || '';
      const jsonMatch = rawContent.match(/\[[\s\S]*\]/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (Array.isArray(parsed)) {
          const normalized = normalizeTaggedInterests(parsed, availableInterests);
          if (normalized.length > 0) return normalized;
        }
      }
    } catch (err) {
      console.error('OpenAI interest auto-tagging error:', err.message);
    }
  }

  // Offline / fallback keyword matching
  const matched = [];
  for (const name of availableInterests) {
    const pattern = new RegExp(`\\b${escapeRegex(name)}\\b`, 'i');
    if (pattern.test(text)) {
      matched.push(name);
    }
  }

  if (matched.length === 0) {
    for (const entry of FALLBACK_INTEREST_KEYWORDS) {
      const hasHit = entry.keywords.some(kw =>
        new RegExp(`\\b${escapeRegex(kw)}\\b`, 'i').test(text)
      );
      if (hasHit) {
        matched.push(entry.interest);
      }
    }
  }

  return normalizeTaggedInterests(matched, availableInterests);
}

/**
 * Derive a concise, content-specific Subject line directly from a Share Prompt post's message body.
 * Avoids generic boilerplate like "Job posts in Chennai" or "IT Job Opportunities in Chennai".
 */
async function generateShareSubjectFromMessage(content, { category = '', city = '', targetType = 'interest', previousTopics = [] } = {}) {
  const cleanBody = String(content || '').trim();
  const isIndustry = String(targetType || '').toLowerCase() === 'industry';
  const apiKey = process.env.OPENAI_API_KEY;

  const cleanSubject = (raw) => String(raw || '')
    .replace(/^#+\s*/, '')
    .replace(/^(?:\*{1,2})?\s*(?:subject|headline|title)\s*:\s*(?:\*{1,2})?\s*/i, '')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/\*([^*\n]+?)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanBody && apiKey && apiKey.startsWith('sk-')) {
    try {
      const prevText = Array.isArray(previousTopics) && previousTopics.length > 0
        ? `\nAvoid repeating or closely paraphrasing these prior subjects:\n${previousTopics.slice(0, 12).map((t) => `- ${t}`).join('\n')}`
        : '';

      const systemPrompt = isIndustry
        ? `You write crisp email/feed Subject lines for Connect.in based strictly on the job-post message provided. Summarize the specific companies, job roles, or hiring highlight mentioned inside the message in 6 to 13 words (max 95 characters). Example style: "Zoho & Freshworks Hiring Backend Engineers in Chennai" or "3 Verified Accounting & Audit Roles Open in Mumbai". NEVER output generic templates like "Job Posts in ${city || 'City'}", "Verified ${category} Job Opportunities in ${city}", or "${category} Jobs in ${city}". Return ONLY the plain Subject text with no quotes, no "Subject:" prefix, and no markdown.${prevText}`
        : `You write crisp email/feed Subject lines for Connect.in based strictly on the shared message provided. Summarize the specific insight, event, news, or key takeaway from the message in 6 to 13 words (max 95 characters). NEVER output generic templates like "${category} Insights for ${city}" or "${category} Updates in ${city}". Return ONLY the plain Subject text with no quotes, no "Subject:" prefix, and no markdown.${prevText}`;

      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: process.env.OPENAI_PROMPT_MODEL || 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: cleanBody.slice(0, 2500) }
          ],
          max_tokens: 50,
          temperature: 0.4,
        },
        {
          headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          timeout: 10000,
        }
      );

      const generated = cleanSubject(response.data?.choices?.[0]?.message?.content);
      if (generated && generated.length >= 10) {
        return generated;
      }
    } catch (err) {
      console.error('OpenAI Share Subject generation error:', err.message);
    }
  }

  // Heuristic fallback when OpenAI is offline/unavailable: extract concrete details from message lines
  const lines = cleanBody
    .split('\n')
    .map((l) => cleanSubject(l.replace(/^[-•*\d.)]+\s*/, '')))
    .filter((l) => l && !/^https?:\/\//i.test(l) && !/please verify openings|live web search is unavailable/i.test(l));

  if (isIndustry) {
    const companyLine = lines.find((l) => /^company\s*:/i.test(l));
    const roleLine = lines.find((l) => /^(?:job title|role|position)\s*:/i.test(l));
    const companyVal = companyLine ? companyLine.replace(/^company\s*:\s*/i, '').trim() : '';
    const roleVal = roleLine ? roleLine.replace(/^(?:job title|role|position)\s*:\s*/i, '').trim() : '';
    if (companyVal && roleVal) {
      return `${companyVal} Hiring ${roleVal}${city ? ` in ${city}` : ''}`.slice(0, 95);
    }
    if (roleVal) {
      return `${roleVal} Opening${city ? ` in ${city}` : ''}`.slice(0, 95);
    }
  }

  const informativeLine = lines.find((l) => l.length >= 18) || lines[0] || '';
  if (informativeLine) {
    const firstSentence = informativeLine.split(/(?<=[.!?])\s+/)[0].replace(/[.]+$/, '').trim();
    if (firstSentence.length <= 95) return firstSentence;
    return `${firstSentence.slice(0, 92).trim()}...`;
  }

  const parts = [category, city].filter(Boolean);
  return parts.length > 0 ? parts.join(' Highlights — ') : 'Community Update';
}

const STOP_WORDS = new Set([
  'find', 'looking', 'for', 'need', 'want', 'in', 'at', 'on', 'with', 'the', 'a', 'an',
  'and', 'or', 'to', 'of', 'my', 'me', 'near', 'who', 'can', 'help', 'best', 'top',
  'good', 'people', 'person', 'professionals', 'professional', 'experts', 'expert',
  'someone', 'anyone', 'partners', 'partner', 'business', 'businesses'
]);

const QUERY_SYNONYMS = {
  ca: ['chartered accountant', 'accountant', 'accounting', 'tax', 'taxation', 'audit', 'finance'],
  it: ['information technology', 'software', 'tech', 'developer', 'engineering'],
  seo: ['search engine optimization', 'digital marketing', 'marketing'],
  marketing: ['digital marketing', 'branding', 'growth', 'seo', 'social media'],
  web: ['web developer', 'web development', 'website', 'frontend', 'backend', 'full stack', 'javascript', 'react', 'react.js', 'node', 'node.js', 'html', 'css', 'software'],
  developer: ['developers', 'software', 'software developer', 'web', 'web developer', 'frontend', 'backend', 'full stack', 'engineer', 'react', 'react.js', 'node', 'javascript', 'coding'],
  developers: ['developer', 'software', 'software developer', 'web', 'web developer', 'frontend', 'backend', 'full stack', 'engineer', 'react', 'react.js', 'node', 'javascript', 'coding'],
  startup: ['startups', 'founder', 'entrepreneur', 'saas'],
  founders: ['founder', 'startup', 'ceo', 'entrepreneur'],
};

async function extractAskAiQueryIntent(queryText, userCityName = '') {
  const cleanQuery = (queryText || '').trim();
  const qLower = cleanQuery.toLowerCase();
  const wantsNearMe = /\bnear\s+me\b/i.test(cleanQuery);

  const rawTokens = qLower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  const expandedKeywords = new Set(rawTokens);
  rawTokens.forEach((tok) => {
    if (QUERY_SYNONYMS[tok]) {
      QUERY_SYNONYMS[tok].forEach((syn) => expandedKeywords.add(syn));
    }
  });

  let aiCity = wantsNearMe ? userCityName : '';
  let aiKeywords = [];

  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey && apiKey.startsWith('sk-') && cleanQuery.length > 0) {
    try {
      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content:
                'Extract search intent from a networking query on Connect.in. Return ONLY valid JSON with keys: "keywords" (array of 2-8 lowercase role/skill/industry terms and synonyms) and "city" (lowercase city name string or null). If query says "near me", set city to null.'
            },
            { role: 'user', content: cleanQuery }
          ],
          max_tokens: 150,
          temperature: 0.2
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 5000
        }
      );

      const content = response.data?.choices?.[0]?.message?.content?.trim();
      if (content) {
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]);
          if (Array.isArray(parsed.keywords)) {
            aiKeywords = parsed.keywords.map((k) => String(k).toLowerCase().trim()).filter(Boolean);
          }
          if (parsed.city && typeof parsed.city === 'string') {
            aiCity = parsed.city.toLowerCase().trim();
          }
        }
      }
    } catch (err) {
      console.error('Ask AI intent extraction fallback:', err.message);
    }
  }

  aiKeywords.forEach((k) => expandedKeywords.add(k));

  return {
    keywords: Array.from(expandedKeywords),
    rawTokens,
    targetCity: (aiCity || (wantsNearMe ? userCityName : '')).toLowerCase().trim(),
  };
}

/**
 * Filter and rank candidates using a natural-language Ask AI query (capped to Top 12).
 */
async function searchProfilesByAskAiQuery(queryText, loggedInUserDetail, candidates = [], limit = 12) {
  if (!candidates || candidates.length === 0) return [];
  const cleanQuery = (queryText || '').trim();
  if (!cleanQuery) {
    return rankProfilesByAiProfileMatch(loggedInUserDetail, candidates).slice(0, limit);
  }

  const userCityName = (
    loggedInUserDetail?.city?.name ||
    (typeof loggedInUserDetail?.city === 'string' ? loggedInUserDetail.city : '') ||
    ''
  ).toLowerCase().trim();

  const intent = await extractAskAiQueryIntent(cleanQuery, userCityName);
  const { keywords, rawTokens, targetCity } = intent;
  const nonCityKeywords = keywords.filter((kw) => kw && kw.length >= 2 && kw !== targetCity);

  const userInterests = Array.isArray(loggedInUserDetail?.interests)
    ? loggedInUserDetail.interests.map((i) => String(i).toLowerCase())
    : [];
  const userSkills = Array.isArray(loggedInUserDetail?.skills)
    ? loggedInUserDetail.skills.map((s) => String(s).toLowerCase())
    : [];
  const userIndustry = (loggedInUserDetail?.industry || '').toLowerCase().trim();
  const userAge = loggedInUserDetail?.age || calcAgeFromDob(loggedInUserDetail?.dateOfBirth);

  const scored = candidates.map((profile) => {
    const cityName = (profile.cityName || profile.city?.name || (typeof profile.city === 'string' ? profile.city : '') || '').toLowerCase();
    const rawIndustry = profile.industry || profile.businessCategoryName || profile.businessCategory || '';
    const industry = /^[0-9a-fA-F]{24}$/.test(String(rawIndustry).trim()) ? '' : String(rawIndustry).toLowerCase();
    const rawPosition = profile.position || '';
    const position = /^[0-9a-fA-F]{24}$/.test(String(rawPosition).trim()) ? '' : String(rawPosition).toLowerCase();
    const company = (profile.company || '').toLowerCase();
    const fullName = (profile.fullName || profile.businessName || profile.name || '').toLowerCase();
    const skillsRaw = Array.isArray(profile.skills) ? profile.skills.filter(Boolean) : [];
    const interestsRaw = Array.isArray(profile.interests) ? profile.interests.filter(Boolean) : [];
    const skills = skillsRaw.map((s) => String(s).toLowerCase());
    const interests = interestsRaw.map((i) => String(i).toLowerCase());
    const aboutMe = (profile.aboutMe || profile.businessDescription || profile.businessTagline || '').toLowerCase();

    const searchableText = [
      fullName,
      industry,
      position,
      company,
      skills.join(' '),
      interests.join(' '),
      aboutMe,
    ].join(' ');

    let score = 0;
    const matchReasons = [];

    const matchedPositionKws = nonCityKeywords.filter((kw) => position && position.includes(kw));
    const matchedIndustryKws = nonCityKeywords.filter((kw) => industry && industry.includes(kw));
    const matchedSkills = skillsRaw.filter((s) => nonCityKeywords.some((kw) => String(s).toLowerCase().includes(kw)));
    const matchedInterests = interestsRaw.filter((i) => nonCityKeywords.some((kw) => String(i).toLowerCase().includes(kw)));
    const matchedAboutMe = nonCityKeywords.some((kw) => aboutMe && aboutMe.includes(kw));
    const matchedOther = nonCityKeywords.some((kw) => fullName.includes(kw) || company.includes(kw));

    if (matchedPositionKws.length > 0) {
      score += 18;
      matchReasons.push(`Relevant role: ${rawPosition}`);
    }
    if (matchedIndustryKws.length > 0) {
      score += 16;
      matchReasons.push(`Relevant industry: ${rawIndustry}`);
    }
    if (matchedSkills.length > 0) {
      score += matchedSkills.length * 14;
      matchReasons.push(`Skills in ${matchedSkills.slice(0, 2).join(', ')}`);
    }
    if (matchedInterests.length > 0) {
      score += matchedInterests.length * 10;
      matchReasons.push(`Interests in ${matchedInterests.slice(0, 2).join(', ')}`);
    }
    if (matchedAboutMe) {
      score += 10;
      matchReasons.push('Profile bio matches your search');
    }
    if (matchedOther && matchReasons.length === 0) {
      score += 8;
      matchReasons.push('Name or company matches your search');
    }

    // Exact token bonus from raw user words (excluding city)
    rawTokens.forEach((tok) => {
      if (tok !== targetCity && searchableText.includes(tok)) {
        score += 5;
      }
    });

    // City match
    if (targetCity && cityName && (cityName.includes(targetCity) || targetCity.includes(cityName))) {
      score += 15;
      const displayCity = profile.cityName || profile.city?.name || targetCity;
      matchReasons.push(`Based in ${displayCity}`);
    } else if (!targetCity && userCityName && cityName && cityName.includes(userCityName)) {
      score += 4;
      const displayCity = profile.cityName || profile.city?.name || userCityName;
      matchReasons.push(`Based in ${displayCity}`);
    }

    // Add helpful profile context & mutual affinity reasons so cards show rich match details
    if (userIndustry && industry && (industry.includes(userIndustry) || userIndustry.includes(industry))) {
      score += 4;
      if (!matchReasons.some((r) => r.startsWith('Relevant industry:'))) {
        matchReasons.push(`Same industry: ${rawIndustry}`);
      }
    }
    const sharedSkills = skillsRaw.filter((s) => userSkills.includes(String(s).toLowerCase()));
    if (sharedSkills.length > 0 && !matchReasons.some((r) => r.startsWith('Skills in'))) {
      score += 3;
      matchReasons.push(`Shared skills: ${sharedSkills.slice(0, 2).join(', ')}`);
    }
    const sharedInterests = interestsRaw.filter((i) => userInterests.includes(String(i).toLowerCase()));
    if (sharedInterests.length > 0 && !matchReasons.some((r) => r.startsWith('Interests in'))) {
      score += 3;
      matchReasons.push(`Similar interests: ${sharedInterests.slice(0, 2).join(', ')}`);
    }

    // Fallback context from candidate's own profile if only city matched
    if (matchReasons.length < 2) {
      if (rawPosition && !matchReasons.some((r) => r.includes(rawPosition))) {
        matchReasons.push(`Role: ${rawPosition}`);
      }
      if (rawIndustry && !/^[0-9a-fA-F]{24}$/.test(String(rawIndustry).trim()) && !matchReasons.some((r) => r.includes(rawIndustry))) {
        matchReasons.push(`Industry: ${rawIndustry}`);
      }
      if (skillsRaw.length > 0 && !matchReasons.some((r) => r.startsWith('Skills'))) {
        matchReasons.push(`Skills: ${skillsRaw.slice(0, 2).join(', ')}`);
      }
    }

    const candidateAge = profile.age || calcAgeFromDob(profile.dateOfBirth);
    const { tier: ageTier, diff: ageDiff } = getAgeTierAndDiff(candidateAge, userAge);
    if (ageTier === 0) {
      score += 3;
      if (!matchReasons.some((r) => r.includes('age'))) {
        matchReasons.push('Similar age (±2 yrs)');
      }
    }

    return {
      profile,
      score,
      ageTier,
      ageDiff,
      matchReasons: matchReasons.length > 0 ? matchReasons.slice(0, 4) : ['Matches your Ask AI search'],
    };
  });

  const filtered = scored
    .filter((item) => item.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.ageTier !== b.ageTier) return a.ageTier - b.ageTier;
      if (a.ageDiff !== b.ageDiff) return a.ageDiff - b.ageDiff;
      return 0;
    })
    .slice(0, limit);

  return filtered.map((item) => ({
    ...item.profile,
    aiMatchScore: item.score,
    aiMatchReasons: item.matchReasons,
  }));
}

/**
 * Generate a concise, professional "About Me" bio using OpenAI (with smart fallback).
 */
async function generateAboutMeBio(profileInput = {}) {
  const fullName = (profileInput.fullName || '').trim();
  const position = (profileInput.position || '').trim();
  const company = (profileInput.company || '').trim();
  const industry = (profileInput.industry || '').trim();
  const city = (profileInput.city || '').trim();
  const skills = Array.isArray(profileInput.skills) ? profileInput.skills.filter(Boolean) : [];
  const interests = Array.isArray(profileInput.interests) ? profileInput.interests.filter(Boolean) : [];
  const habits = Array.isArray(profileInput.habits) ? profileInput.habits.filter(Boolean) : [];

  const profileFacts = [
    fullName ? `Name: ${fullName}` : null,
    position ? `Role/Position: ${position}` : null,
    company ? `Company: ${company}` : null,
    industry ? `Industry: ${industry}` : null,
    city ? `City: ${city}` : null,
    skills.length > 0 ? `Skills: ${skills.join(', ')}` : null,
    interests.length > 0 ? `Interests: ${interests.join(', ')}` : null,
    habits.length > 0 ? `Habits: ${habits.join(', ')}` : null,
  ].filter(Boolean);

  const apiKey = process.env.OPENAI_API_KEY;
  if (apiKey && apiKey.startsWith('sk-') && profileFacts.length > 0) {
    try {
      const response = await axios.post(
        'https://api.openai.com/v1/chat/completions',
        {
          model: 'gpt-4o-mini',
          messages: [
            {
              role: 'system',
              content:
                'You write concise, warm, professional "About Me" profile summaries for Connect.in (a professional & community network in India). Write 2 to 3 natural sentences (45-65 words max) in third-person or title-less bio style without starting with the person\'s name unless natural (e.g., "Digital marketing professional with experience in... Passionate about... Open to networking, collaborations and new opportunities."). Do not invent fake years of experience or companies not provided. Return ONLY the bio text with no quotes or markdown.'
            },
            {
              role: 'user',
              content: `Generate an About Me bio using these profile details:\n${profileFacts.join('\n')}`
            }
          ],
          max_tokens: 140,
          temperature: 0.7
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 8000
        }
      );

      const generated = response.data?.choices?.[0]?.message?.content?.trim();
      if (generated) {
        return generated.replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 600);
      }
    } catch (err) {
      console.error('OpenAI About Me generation error:', err.message);
    }
  }

  // Smart fallback heuristic if OpenAI key is missing or fails
  const rolePart = position && industry
    ? `${position} in ${industry}`
    : position || (industry ? `${industry} professional` : 'Professional');
  const companyPart = company ? ` at ${company}` : '';
  const cityPart = city ? ` based in ${city}` : '';
  const skillsPart = skills.length > 0 ? ` with skills in ${skills.slice(0, 3).join(', ')}` : '';
  const sentence1 = `${rolePart}${companyPart}${cityPart}${skillsPart}.`;

  const interestSource = interests.length > 0 ? interests : habits;
  const sentence2 = interestSource.length > 0
    ? `Passionate about ${interestSource.slice(0, 3).join(', ')} and meaningful connections.`
    : 'Always eager to learn, exchange ideas, and grow professionally.';

  const sentence3 = 'Open to networking, collaborations, and new opportunities.';
  return `${sentence1} ${sentence2} ${sentence3}`.slice(0, 600);
}

let isAboutMeBackfillRunning = false;

async function generateAndSaveAboutMeForDetail(detail, maps = null) {
  if (!detail || detail.isBusinessProfile === true) return null;
  if (detail.aboutMe && String(detail.aboutMe).trim()) return detail.aboutMe;

  const Industry = require('../models/Industry.model');
  const Company = require('../models/Company.model');
  const Position = require('../models/Position.model');

  let industryMap = maps?.industryMap;
  let companyMap = maps?.companyMap;
  let positionMap = maps?.positionMap;

  if (!industryMap || !companyMap || !positionMap) {
    const [industries, companies, positions] = await Promise.all([
      Industry.find().select('_id name').lean(),
      Company.find().select('_id name').lean(),
      Position.find().select('_id name').lean(),
    ]);
    industryMap = new Map(industries.map((d) => [String(d._id), d.name]));
    companyMap = new Map(companies.map((d) => [String(d._id), d.name]));
    positionMap = new Map(positions.map((d) => [String(d._id), d.name]));
  }

  const resolveName = (val, map) => {
    const s = String(val || '').trim();
    if (!s) return '';
    if (/^[0-9a-fA-F]{24}$/.test(s)) return map.get(s) || '';
    return s;
  };

  let cityName = detail.city?.name || '';
  if (!cityName && detail.city && mongoose.Types.ObjectId.isValid(String(detail.city))) {
    const cityDoc = await City.findById(detail.city).select('name').lean();
    cityName = cityDoc?.name || '';
  }

  const bio = await generateAboutMeBio({
    fullName: detail.fullName || '',
    position: resolveName(detail.position, positionMap),
    company: resolveName(detail.company, companyMap),
    industry: resolveName(detail.industry, industryMap),
    city: cityName,
    skills: Array.isArray(detail.skills) ? detail.skills : [],
    interests: Array.isArray(detail.interests) ? detail.interests : [],
    habits: Array.isArray(detail.habits) ? detail.habits : [],
  });

  if (bio && bio.trim()) {
    await UserDetail.updateOne(
      { _id: detail._id },
      { $set: { aboutMe: bio.trim() } }
    );
    return bio.trim();
  }
  return null;
}

/**
 * Auto-generate About Me bios for completed individual profiles that don't have one yet.
 * Used both for one-time backfill (batches of 50) and the daily cron job.
 */
async function autoGenerateMissingAboutMe({ batchSize = 50, concurrency = 5, onlyToday = false } = {}) {
  if (isAboutMeBackfillRunning) {
    return { skipped: true, processed: 0, updated: 0 };
  }
  isAboutMeBackfillRunning = true;

  try {
    const Industry = require('../models/Industry.model');
    const Company = require('../models/Company.model');
    const Position = require('../models/Position.model');

    const query = {
      isProfileComplete: true,
      isBusinessProfile: { $ne: true },
      $or: [
        { aboutMe: { $exists: false } },
        { aboutMe: null },
        { aboutMe: '' },
        { aboutMe: /^\s*$/ },
      ],
    };

    if (onlyToday) {
      // Cover the current day (26h window to safely handle timezone/cron drift)
      query.updatedAt = { $gte: new Date(Date.now() - 26 * 60 * 60 * 1000) };
    }

    const totalPending = await UserDetail.countDocuments(query);
    if (totalPending === 0) {
      return { totalPending: 0, processed: 0, updated: 0 };
    }

    const [industries, companies, positions] = await Promise.all([
      Industry.find().select('_id name').lean(),
      Company.find().select('_id name').lean(),
      Position.find().select('_id name').lean(),
    ]);
    const maps = {
      industryMap: new Map(industries.map((d) => [String(d._id), d.name])),
      companyMap: new Map(companies.map((d) => [String(d._id), d.name])),
      positionMap: new Map(positions.map((d) => [String(d._id), d.name])),
    };

    let processed = 0;
    let updated = 0;
    let batchNum = 0;

    while (true) {
      const batch = await UserDetail.find(query)
        .populate('city', 'name')
        .limit(batchSize)
        .lean();

      if (!batch || batch.length === 0) break;
      batchNum += 1;
      let batchUpdated = 0;

      for (let i = 0; i < batch.length; i += concurrency) {
        const chunk = batch.slice(i, i + concurrency);
        await Promise.all(
          chunk.map(async (detail) => {
            processed += 1;
            const saved = await generateAndSaveAboutMeForDetail(detail, maps);
            if (saved) {
              updated += 1;
              batchUpdated += 1;
            }
          })
        );
      }

      console.log(`[AboutMeAutoGen] Batch #${batchNum} (${batch.length} profiles): updated ${batchUpdated}. Total: ${updated}/${totalPending}`);

      // Safety break if any documents in this batch couldn't be updated to avoid infinite loop
      if (batchUpdated === 0 || batch.length < batchSize) break;
    }

    console.log(`[AboutMeAutoGen] Processed ${processed} completed profile(s), updated ${updated}.`);
    return { totalPending, processed, updated };
  } catch (err) {
    console.error('[AboutMeAutoGen] Error auto-generating About Me:', err);
    throw err;
  } finally {
    isAboutMeBackfillRunning = false;
  }
}

module.exports = {
  generateAiQuestion,
  generateAiAnswer,
  generateShareSubjectFromMessage,
  autoTagPostInterests,
  recommendPeopleAndBusinesses,
  rankProfilesByAiProfileMatch,
  searchProfilesByAskAiQuery,
  generateAboutMeBio,
  generateAndSaveAboutMeForDetail,
  autoGenerateMissingAboutMe
};
