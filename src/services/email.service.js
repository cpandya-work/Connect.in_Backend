const nodemailer = require('nodemailer');
const crypto = require('crypto');

// ─── Transporter ────────────────────────────────────────────────────────────

// Scheduled mailers that route through the dedicated secondary SMTP provider (MAILER_SMTP_*)
const SCHEDULED_MAILER_TYPES = ['CITY_INDUSTRY_SNAPSHOT', 'OFFER_OF_THE_DAY', 'ASK_SHARE'];

const isScheduledMailerType = (type) => SCHEDULED_MAILER_TYPES.includes(type);

const getSmtpConfig = (useScheduledSmtp = false) => {
  if (useScheduledSmtp && process.env.MAILER_SMTP_HOST) {
    return {
      host: process.env.MAILER_SMTP_HOST,
      port: parseInt(process.env.MAILER_SMTP_PORT || '587', 10),
      secure: process.env.MAILER_SMTP_SECURE === 'true',
      user: process.env.MAILER_SMTP_USER,
      pass: process.env.MAILER_SMTP_PASS,
      from: `"Connect" <${process.env.MAILER_SMTP_FROM || process.env.MAILER_SMTP_USER}>`,
      provider: 'scheduled-mailer',
    };
  }
  return {
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true', // true for 465, false for 587
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: `"Connect" <${process.env.SMTP_FROM || process.env.SMTP_USER}>`,
    provider: 'default',
  };
};

const createTransporter = (useScheduledSmtp = false) => {
  const cfg = getSmtpConfig(useScheduledSmtp);
  return nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
  });
};

const APP_URL = String(process.env.APP_URL || 'https://connect.in').replace(/\/+$/, '');
const IMAGE_BASE_URL = process.env.BACKEND_URL || 'https://api.connect.in';
const UNSUBSCRIBE_URL = process.env.UNSUBSCRIBE_URL || 'https://www.connect.in';
const EMAIL_TRACK_SECRET = process.env.JWT_SECRET || 'connect-email-tracking-secret';

const buildAskSharePostUrl = (postId = null) => (
  postId ? `${APP_URL}/ask-share/${String(postId)}` : `${APP_URL}/ask-share`
);

const stripEmailMarkdown = (text = '') => String(text || '')
  .replace(/^#{1,6}\s+/gm, '')
  .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
  .replace(/\*([^*\n]+?)\*/g, '$1')
  .trim();

const escapeEmailHtml = (text = '') => String(text || '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const signEmailTrackPayload = ({ userId, type, mailId = '', ts = '' }) => {
  const payload = `${String(userId || '')}:${String(type || '')}:${String(mailId || '')}:${String(ts || '')}`;
  return crypto.createHmac('sha256', EMAIL_TRACK_SECRET).update(payload).digest('hex').slice(0, 32);
};

const verifyEmailTrackSignature = ({ userId, type, mailId = '', ts = '', sig = '' }) => {
  if (!userId || !type || !sig) return false;
  const expected = signEmailTrackPayload({ userId, type, mailId, ts });
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const signEmailClickPayload = ({ userId = '', type, mailId = '', ts = '', url = '' }) => {
  const payload = `click:${String(userId || '')}:${String(type || '')}:${String(mailId || '')}:${String(ts || '')}:${String(url || '')}`;
  return crypto.createHmac('sha256', EMAIL_TRACK_SECRET).update(payload).digest('hex').slice(0, 32);
};

const verifyEmailClickSignature = ({ userId = '', type, mailId = '', ts = '', url = '', sig = '' }) => {
  if (!type || !url || !sig) return false;
  const expected = signEmailClickPayload({ userId, type, mailId, ts, url });
  const a = Buffer.from(String(sig), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
};

const buildEmailClickUrl = ({ userId = '', type, mailId = '', ts = Date.now(), url }) => {
  if (!type || !url) return url || '';
  const uid = userId ? String(userId) : '';
  const mid = mailId ? String(mailId) : '';
  const timestamp = String(ts);
  const sig = signEmailClickPayload({ userId: uid, type, mailId: mid, ts: timestamp, url });
  const params = new URLSearchParams({
    type,
    url,
    ts: timestamp,
    sig,
  });
  if (uid) params.set('userId', uid);
  if (mid) params.set('mailId', mid);
  return `${IMAGE_BASE_URL}/api/list/email-click?${params.toString()}`;
};

const wrapEmailLinksWithClickTracking = (html, { userId = '', type, mailId = '', ts = Date.now() } = {}) => {
  if (!html || !type) return html;
  return String(html).replace(/<a\b([^>]*?)\bhref=(["'])(https?:\/\/[^"']+)\2([^>]*)>/gi, (full, before, quote, rawHref, after) => {
    const cleanHref = rawHref.replace(/&amp;/g, '&').trim();
    if (
      !cleanHref ||
      cleanHref.includes('/api/list/email-click') ||
      cleanHref.includes('/api/list/email-open') ||
      /unsubscribe/i.test(cleanHref)
    ) {
      return full;
    }
    const trackedUrl = buildEmailClickUrl({ userId, type, mailId, ts, url: cleanHref });
    return `<a${before}href=${quote}${trackedUrl}${quote}${after}>`;
  });
};

const buildEmailOpenPixelUrl = ({ userId, type, mailId = '', ts = Date.now() }) => {
  if (!userId || !type) return '';
  const uid = String(userId);
  const mid = mailId ? String(mailId) : '';
  const timestamp = String(ts);
  const sig = signEmailTrackPayload({ userId: uid, type, mailId: mid, ts: timestamp });
  const params = new URLSearchParams({
    userId: uid,
    type,
    ts: timestamp,
    sig,
  });
  if (mid) {
    params.set('mailId', mid);
  }
  return `${IMAGE_BASE_URL}/api/list/email-open?${params.toString()}`;
};

const renderTrackingPixelHtml = (trackingPixelUrl) => {
  if (!trackingPixelUrl) return '';
  return `<img src="${trackingPixelUrl}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;margin:0;padding:0;" />`;
};

const appendTrackingPixelToHtml = (html, trackingPixelUrl) => {
  if (!html || !trackingPixelUrl) return html;
  if (html.includes('/api/list/email-open')) return html;
  const pixel = renderTrackingPixelHtml(trackingPixelUrl);
  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, `${pixel}</body>`);
  }
  if (/<\/html>/i.test(html)) {
    return html.replace(/<\/html>/i, `${pixel}</html>`);
  }
  return `${html}${pixel}`;
};

const makeAbsoluteUrl = (url) => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  const cleanUrl = url.startsWith('/') ? url : `/${url}`;
  console.log("Url", IMAGE_BASE_URL)
  console.log("BAse url", cleanUrl)
  console.log("Main url", `${IMAGE_BASE_URL}${cleanUrl}`)
  return `${IMAGE_BASE_URL}${cleanUrl}`;
};

// ─── Core sender ─────────────────────────────────────────────────────────────

const sendEmail = async (to, subject, html, options = {}) => {
  const { useScheduledSmtp = false, throwOnError = false } = options;
  if (!to) {
    console.log(`[Email] Skipped sending "${subject}" — Recipient email is missing.`);
    return;
  }
  const cfg = getSmtpConfig(useScheduledSmtp);
  if (!cfg.host) {
    const msg = `SMTP host is not configured in .env for ${cfg.provider} provider.`;
    console.log(`[Email] Skipped sending "${subject}" to ${to} — ${msg}`);
    if (throwOnError) {
      throw new Error(msg);
    }
    return;
  }
  try {
    const transporter = createTransporter(useScheduledSmtp);
    await transporter.sendMail({
      from: cfg.from,
      to,
      subject,
      html
    });
    console.log(`[Email SUCCESS][${cfg.provider}] Sent "${subject}" to ${to}`);
  } catch (err) {
    console.error(`[Email ERROR][${cfg.provider}] Failed to send "${subject}" to ${to}:`, err.message);
    if (throwOnError) {
      throw err;
    }
  }
};

// ─── Base template wrapper ───────────────────────────────────────────────────

const baseTemplate = (bodyContent, trackingPixelUrl = '') => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Connect India</title>
</head>
<body style="margin:0;padding:0;background-color:#f4f5f7;font-family:'Inter',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f4f5f7;padding:32px 0;">
    <tr>
      <td align="center">
        <table width="580" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08);">

          <!-- Header -->
          <tr>
            <td style="background:linear-gradient(135deg,#EC7523 0%,#d45a09 100%);padding:32px 40px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:28px;font-weight:700;letter-spacing:-0.5px;">Connect</h1>
              <p style="margin:4px 0 0;color:rgba(255,255,255,0.85);font-size:13px;">India's Network for Real Connections</p>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding:36px 40px 28px;">
              ${bodyContent}
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background:#f8f9fb;padding:20px 40px;border-top:1px solid #e9ecef;text-align:center;">
              <p style="margin:0 0 6px;color:#adb5bd;font-size:12px;">© ${new Date().getFullYear()} Connect India. All rights reserved.</p>
              <p style="margin:0;font-size:12px;color:#adb5bd;">
                To unsubscribe from promotional emails,
                <a href="${UNSUBSCRIBE_URL}" style="color:#EC7523;text-decoration:none;">click here</a>.
              </p>
              ${renderTrackingPixelHtml(trackingPixelUrl)}
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

// ─── Button helper ────────────────────────────────────────────────────────────

const ctaButton = (href, label) => `
<table cellpadding="0" cellspacing="0" border="0" style="margin:24px auto 0;">
  <tr>
    <td align="center" style="border-radius:10px;background:#EC7523;">
      <a href="${href}" target="_blank"
         style="display:inline-block;padding:14px 32px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:10px;">
        ${label}
      </a>
    </td>
  </tr>
</table>`;

// ─── 1. Registration / Welcome ───────────────────────────────────────────────

const sendRegistrationEmail = async (email, fullName) => {
  const subject = 'Welcome to Connect India! 🎉';

  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Welcome, ${fullName}! 👋</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Your profile is live on <strong>Connect India</strong> — India's network for real professional connections.
      Start exploring profiles, send connection requests, and grow your network today.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;">
      <tr>
        <td style="padding:20px 24px;">
          <p style="margin:0 0 12px;color:#081332;font-weight:600;font-size:14px;">Here's what you can do:</p>
          <ul style="margin:0;padding-left:18px;color:#6b7280;font-size:14px;line-height:2;">
            <li>Browse profiles near you</li>
            <li>Send and accept connection requests</li>
            <li>Like profiles you find interesting</li>
            <li>Chat with your connections</li>
            <li>Explore exclusive card offers</li>
          </ul>
        </td>
      </tr>
    </table>

    ${ctaButton(APP_URL, 'Explore Connect →')}
  `);
  await sendEmail(email, subject, html);
};


// ─── 1b. Verification Email Broadcast ────────────────────────────────────────

const sendVerificationEmail = async (email, fullName, verificationUrl) => {
  const subject = 'Verify Your Email Address - Connect India 📧';
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Hi ${fullName}! 👋</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Please verify your email address to complete your profile registration and receive updates on <strong>Connect India</strong>.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;margin-bottom:24px;text-align:center;">
      <tr>
        <td style="padding:24px;">
          <h3 style="margin:0 0 8px;color:#1e40af;font-size:18px;font-weight:700;">Verify Your Email 📧</h3>
          <p style="margin:0 0 16px;color:#3b82f6;font-size:14px;line-height:1.6;">
            Click the button below to verify your email address and activate your account.
          </p>
          <a href="${verificationUrl}" target="_blank" style="display:inline-block;padding:12px 28px;background:#ec7523;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;border-radius:8px;">
            Verify Email Address →
          </a>
        </td>
      </tr>
    </table>

    ${ctaButton(APP_URL, 'Explore Connect →')}
  `);
  await sendEmail(email, subject, html);
};

// ─── 2. Connection Request ───────────────────────────────────────────────────

const sendConnectionRequestEmail = async (receiverEmail, receiverName, senderName) => {
  const subject = `${senderName} sent you a connection request on Connect`;
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">New Connection Request 🤝</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${receiverName}</strong>,<br/>
      <strong>${senderName}</strong> has sent you a connection request on Connect India.
      Log in to review and respond to it.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:12px;margin-bottom:8px;">
      <tr>
        <td style="padding:18px 24px;">
          <p style="margin:0;color:#166534;font-size:14px;line-height:1.6;">
            💡 Connecting with people in your city helps you build a genuine local network.
          </p>
        </td>
      </tr>
    </table>

    ${ctaButton(`${APP_URL}/connections`, 'View Request →')}
  `);
  await sendEmail(receiverEmail, subject, html);
};

// ─── 3. Connection Accepted ──────────────────────────────────────────────────

const sendConnectionAcceptedEmail = async (senderEmail, senderName, accepterName) => {
  const subject = `${accepterName} accepted your connection request on Connect`;
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Connection Accepted! 🎉</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${senderName}</strong>,<br/>
      Great news! <strong>${accepterName}</strong> accepted your connection request.
      You can now chat with each other directly on Connect India.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;margin-bottom:8px;">
      <tr>
        <td style="padding:18px 24px;">
          <p style="margin:0;color:#1e40af;font-size:14px;line-height:1.6;">
            💬 Start a conversation — a simple "Hi" goes a long way!
          </p>
        </td>
      </tr>
    </table>

    ${ctaButton(`${APP_URL}/chat`, 'Start Chatting →')}
  `);
  await sendEmail(senderEmail, subject, html);
};

const sendFastConnectConnectedEmail = async (receiverEmail, receiverName, connectorName) => {
  const subject = `${connectorName} connected with you on Connect`;
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">New Connection! 🎉</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${receiverName}</strong>,<br/>
      <strong>${connectorName}</strong> connected with you on Connect India via Fast Connect.
      You can now chat with each other directly on Connect India.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:12px;margin-bottom:8px;">
      <tr>
        <td style="padding:18px 24px;">
          <p style="margin:0;color:#1e40af;font-size:14px;line-height:1.6;">
            💬 Start a conversation — a simple "Hi" goes a long way!
          </p>
        </td>
      </tr>
    </table>

    ${ctaButton(`${APP_URL}/chat`, 'Start Chatting →')}
  `);
  await sendEmail(receiverEmail, subject, html);
};

// ─── 4. Incoming Like ────────────────────────────────────────────────────────

const sendIncomingLikeEmail = async (likedUserEmail, likedUserName, likerName) => {
  const subject = `${likerName} liked your profile on Connect`;
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Someone Liked You! 💖</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${likedUserName}</strong>,<br/>
      <strong>${likerName}</strong> liked your profile on Connect India.
      Check out their profile and send a connection request if you're interested!
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fdf4ff;border:1px solid #e9d5ff;border-radius:12px;margin-bottom:8px;">
      <tr>
        <td style="padding:18px 24px;">
          <p style="margin:0;color:#6b21a8;font-size:14px;line-height:1.6;">
            ✨ Profiles with a complete photo get 3× more likes and connections.
          </p>
        </td>
      </tr>
    </table>

    ${ctaButton(`${APP_URL}/likes`, 'See Who Liked You →')}
  `);
  await sendEmail(likedUserEmail, subject, html);
};

// ─── 5. New Post Shared ──────────────────────────────────────────────────────

const sendNewPostEmail = async (receiverEmail, receiverName, posterName, postId = null) => {
  const subject = `${posterName} shared a new post on Connect`;
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">New Post Shared! 📮</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${receiverName}</strong>,<br/>
      <strong>${posterName}</strong> has shared a new post on Connect India.
      Check it out in the Shared section to see what's new in your network.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fefce8;border:1px solid #fef08a;border-radius:12px;margin-bottom:8px;">
      <tr>
        <td style="padding:18px 24px;">
          <p style="margin:0;color:#854d0e;font-size:14px;line-height:1.6;">
            📢 Engaging with posts helps you build stronger professional relationships.
          </p>
        </td>
      </tr>
    </table>

    ${ctaButton(buildAskSharePostUrl(postId), 'View Post →')}
  `);
  await sendEmail(receiverEmail, subject, html);
};

// ─── 5b. Ask / Share Post Response Email ─────────────────────────────────────

const sendQuestionAnsweredEmail = async (
  receiverEmail,
  receiverName,
  respondentName,
  postTitleOrContent,
  responseSnippet,
  postId = null,
  postType = 'ask'
) => {
  const isSharePost = String(postType || '').toLowerCase() === 'share';
  console.log(`[Email INIT] Preparing PostResponse email (${postType}) for ${receiverEmail} (Author: ${receiverName}, Respondent: ${respondentName})`);

  const safeReceiver = escapeEmailHtml(receiverName || 'User');
  const safeRespondent = escapeEmailHtml(respondentName || 'A member');
  const cleanTitle = escapeEmailHtml(stripEmailMarkdown(postTitleOrContent || (isSharePost ? 'Your Shared Post' : 'Your Question')));
  const safeSnippet = escapeEmailHtml(responseSnippet || '');

  const subject = isSharePost
    ? `💬 ${respondentName} responded to your shared post on Connect`
    : `💬 ${respondentName} responded to your post on Connect`;
  const heading = isSharePost ? 'New Response to Your Shared Post! 💬' : 'Your Ask Post Has a Response! 💡';
  const introAction = isSharePost ? 'just responded to your shared post:' : 'just responded to your post:';
  const postLabel = isSharePost ? 'Your Post:' : 'Your Ask:';
  const responseLabel = `Response from ${safeRespondent}:`;
  const ctaLabel = 'View Response →';

  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">${heading}</h2>
    <p style="margin:0 0 16px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${safeReceiver}</strong>,<br/>
      <strong>${safeRespondent}</strong> ${introAction}
    </p>

    <div style="background:#F8FAFC;border-left:4px solid #FF4D00;padding:16px 20px;border-radius:8px;margin-bottom:20px;">
      <p style="margin:0 0 8px;color:#777E90;font-size:12px;font-weight:700;text-transform:uppercase;">${postLabel}</p>
      <p style="margin:0 0 12px;color:#09122E;font-size:14px;font-weight:600;line-height:1.5;">"${cleanTitle}"</p>
      <p style="margin:0 0 4px;color:#777E90;font-size:12px;font-weight:700;text-transform:uppercase;">${responseLabel}</p>
      <p style="margin:0;color:#353945;font-size:14px;line-height:1.6;">"${safeSnippet}"</p>
    </div>

    ${ctaButton(buildAskSharePostUrl(postId), ctaLabel)}
  `);
  await sendEmail(receiverEmail, subject, html);
};

// ─── 5c. Comment / Response Replied Email ───────────────────────────────────

const sendAnswerRepliedEmail = async (receiverEmail, receiverName, replierName, replySnippet, postId = null) => {
  console.log(`[Email INIT] Preparing AnswerReplied email for ${receiverEmail} (Author: ${receiverName}, Replier: ${replierName})`);
  const safeReceiver = escapeEmailHtml(receiverName || 'User');
  const safeReplier = escapeEmailHtml(replierName || 'A member');
  const safeSnippet = escapeEmailHtml(replySnippet || '');
  const subject = `💬 ${replierName} replied to your response on Connect`;
  const html = baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">New Reply to Your Response! 💬</h2>
    <p style="margin:0 0 16px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${safeReceiver}</strong>,<br/>
      <strong>${safeReplier}</strong> replied to your response:
    </p>

    <div style="background:#F8FAFC;border-left:4px solid #0066FF;padding:16px 20px;border-radius:8px;margin-bottom:20px;">
      <p style="margin:0 0 4px;color:#777E90;font-size:12px;font-weight:700;text-transform:uppercase;">Reply from ${safeReplier}:</p>
      <p style="margin:0;color:#353945;font-size:14px;line-height:1.6;">"${safeSnippet}"</p>
    </div>

    ${ctaButton(buildAskSharePostUrl(postId), 'View Reply →')}
  `);
  await sendEmail(receiverEmail, subject, html);
};

// ─── 5. Broadcast Offer ──────────────────────────────────────────────────────

const sendBroadcastOfferEmail = async (recipientEmails, offerTitle, offerDescription, offerImageUrl = null, offerUrl = null, useTemplate = true) => {
  if (!recipientEmails || recipientEmails.length === 0) return { sent: 0, skipped: 0 };

  const subject = offerTitle || 'Exclusive Offer for Connect Members';

  const formattedBody = (offerDescription.includes('<p>') || offerDescription.includes('<div>') || offerDescription.includes('<br') || offerDescription.includes('<h') || offerDescription.includes('<table') || offerDescription.includes('<ul'))
    ? offerDescription
    : offerDescription
        .split('\n')
        .map(line => line.trim() ? `<p style="margin: 0 0 12px 0; font-size: 15px; color: #495057; line-height: 1.7;">${line}</p>` : '<br/>')
        .join('');

  const html = useTemplate
    ? (formattedBody.includes('<!DOCTYPE') || formattedBody.includes('<html')
        ? formattedBody
        : baseTemplate(formattedBody))
    : formattedBody;

  let sent = 0;
  let skipped = 0;

  // Send in batches of 50 to avoid overwhelming the SMTP server
  const BATCH_SIZE = 50;
  for (let i = 0; i < recipientEmails.length; i += BATCH_SIZE) {
    const batch = recipientEmails.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (email) => {
        if (!email) { skipped++; return; }
        try {
          await sendEmail(email, subject, html);
          sent++;
        } catch {
          skipped++;
        }
      })
    );
  }

  return { sent, skipped };
};

const sendBulkHtmlEmail = async (recipients, subject, htmlContent) => {
  if (!recipients || recipients.length === 0) return { sent: 0, skipped: 0 };

  let sent = 0;
  let skipped = 0;

  // Send in batches of 50 to avoid overwhelming the SMTP server
  const BATCH_SIZE = 50;
  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        if (!recipient.email) { skipped++; return; }
        try {
          const personalizedHtml = htmlContent.replace(/{{name}}/g, recipient.fullName || 'User');
          await sendEmail(recipient.email, subject, personalizedHtml);
          sent++;
        } catch (err) {
          console.error(`[Email] Custom send failed for ${recipient.email}:`, err.message);
          skipped++;
        }
      })
    );
  }

  return { sent, skipped };
};

// ─── 6. Scheduled & Incomplete Profile Stage Mailer Templates ───────────────────

const INCOMPLETE_PROFILE_STAGE_TEMPLATES = {
  email_verified: {
    subject: 'Welcome! Complete Your Basic Profile on Connect India 🚀',
    ctaLabel: 'Complete Basic Profile →',
    renderDefaultInner: (fullName) => `
      <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Your email is verified${fullName && fullName !== 'User' ? `, ${fullName}` : ''}! 🎉</h2>
      <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
        Thanks for verifying your email on Connect India. You're just one quick step away — add your basic profile details so professionals and businesses in your city can start discovering you.
      </p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;">
        <tr>
          <td style="padding:20px 24px;">
            <p style="margin:0 0 12px;color:#081332;font-weight:600;font-size:14px;">Quick steps to set up your basic profile:</p>
            <ul style="margin:0;padding-left:18px;color:#6b7280;font-size:14px;line-height:2;">
              <li>Add your Full Name or Business Name</li>
              <li>Choose your City & Pincode</li>
              <li>Select your Industry & Current Role</li>
            </ul>
          </td>
        </tr>
      </table>
    `
  },
  basic_profile: {
    subject: 'Great Start, {name}! Finish Your Connect India Profile ✨',
    ctaLabel: 'Finish My Profile →',
    renderDefaultInner: (fullName) => `
      <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">You're almost there, ${fullName}! ✨</h2>
      <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
        Great job completing your basic profile on Connect India! Take a moment to finish the remaining details and unlock 3x higher visibility, tailored network matches, and Ask & Share recommendations.
      </p>
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;">
        <tr>
          <td style="padding:20px 24px;">
            <p style="margin:0 0 12px;color:#081332;font-weight:600;font-size:14px;">Complete these final details:</p>
            <ul style="margin:0;padding-left:18px;color:#6b7280;font-size:14px;line-height:2;">
              <li>Upload a professional Profile Photo</li>
              <li>Add your Position & Company details</li>
              <li>Select your Hobbies, Interests & Skills</li>
            </ul>
          </td>
        </tr>
      </table>
    `
  },
  incomplete_profile: {
    subject: 'Action Required: Complete your Connect India profile! 🚀',
    ctaLabel: 'Complete Profile Now →',
    renderDefaultInner: (fullName) => `
      <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Complete your profile, ${fullName}! 🚀</h2>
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
      </table>
    `
  }
};

const replaceNamePlaceholders = (text, fullName) => {
  const safeName = fullName || 'User';
  return String(text || '')
    .replace(/\{\{\s*name\s*\}\}/gi, safeName)
    .replace(/\{name\}/gi, safeName)
    .replace(/\{fullName\}/gi, safeName);
};

const renderIncompleteProfileStageEmailHtml = (stage = 'incomplete_profile', fullName = 'User', customBodyTemplate = '', trackingPixelUrl = '') => {
  const cfg = INCOMPLETE_PROFILE_STAGE_TEMPLATES[stage] || INCOMPLETE_PROFILE_STAGE_TEMPLATES.incomplete_profile;
  if (customBodyTemplate && customBodyTemplate.trim()) {
    const resolvedBody = replaceNamePlaceholders(customBodyTemplate.trim(), fullName);
    if (resolvedBody.includes('<!DOCTYPE') || resolvedBody.includes('<html')) {
      return appendTrackingPixelToHtml(resolvedBody, trackingPixelUrl);
    }
    const formattedBody = (resolvedBody.includes('<p') || resolvedBody.includes('<div') || resolvedBody.includes('<h') || resolvedBody.includes('<ul') || resolvedBody.includes('<table') || resolvedBody.includes('<br'))
      ? resolvedBody
      : resolvedBody.split('\n').map(line => line.trim() ? `<p style="margin:0 0 12px 0;color:#495057;font-size:15px;line-height:1.7;">${line}</p>` : '<br/>').join('');
    return baseTemplate(`
      ${formattedBody}
      ${ctaButton(APP_URL, cfg.ctaLabel)}
    `, trackingPixelUrl);
  }

  return baseTemplate(`
    ${cfg.renderDefaultInner(fullName || 'User')}
    ${ctaButton(APP_URL, cfg.ctaLabel)}
  `, trackingPixelUrl);
};

const sendIncompleteProfileStageEmails = async (recipients, stage = 'incomplete_profile', customSubject = '', customBodyTemplate = '') => {
  if (!recipients || recipients.length === 0) return { sent: 0, skipped: 0 };

  const cfg = INCOMPLETE_PROFILE_STAGE_TEMPLATES[stage] || INCOMPLETE_PROFILE_STAGE_TEMPLATES.incomplete_profile;
  const rawSubject = (customSubject && customSubject.trim()) ? customSubject.trim() : cfg.subject;

  let sent = 0;
  let skipped = 0;
  const BATCH_SIZE = 50;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        if (!recipient.email) { skipped++; return; }
        try {
          const name = recipient.fullName || 'User';
          const resolvedSubject = replaceNamePlaceholders(rawSubject, name);
          const html = renderIncompleteProfileStageEmailHtml(stage, name, customBodyTemplate);
          await sendEmail(recipient.email, resolvedSubject, html);
          sent++;
        } catch (err) {
          console.error(`[Email] Stage (${stage}) send failed for ${recipient.email}:`, err.message);
          skipped++;
        }
      })
    );
  }

  return { sent, skipped };
};

const AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT = {
  subject: 'Hi {name}, turn on Auto Connect to grow your network effortlessly! 🤝',
  ctaLabel: 'Enable Auto Connect Now',
  renderDefaultInner: (name) => `
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Never miss a relevant connection, ${name}! ✨</h2>
    <p style="margin:0 0 18px;color:#495057;font-size:15px;line-height:1.7;">
      Your Connect India profile is complete — now let our <strong>Ask AI</strong> engine work for you automatically.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:22px;">
      <tr>
        <td style="padding:20px 24px;">
          <p style="margin:0 0 10px;color:#081332;font-weight:700;font-size:14px;">Why enable Auto Connect with Matches?</p>
          <ul style="margin:0;padding-left:18px;color:#4b5563;font-size:14px;line-height:1.9;">
            <li>Search once for the professionals or businesses you want to meet (e.g., <em>"Startup founders in Chennai"</em>).</li>
            <li>Toggle <strong>Auto Connect with Matches</strong> ON.</li>
            <li>We automatically send connection requests to current and future matching members for you!</li>
          </ul>
        </td>
      </tr>
    </table>
    <p style="margin:0;color:#495057;font-size:14px;line-height:1.6;">
      Head over to the <strong>Ask AI</strong> tab today and enable <strong>Auto Connect</strong> in one click.
    </p>
  `,
};

const ASK_SHARE_COMPLETED_PROFILE_DEFAULT = {
  subject: 'Hi {name}, have a question or insight? Post on Ask & Share today! 💬',
  ctaLabel: 'Post on Ask & Share →',
  renderDefaultInner: (name) => `
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Got a question, idea, or update to share, ${name}? 💬</h2>
    <p style="margin:0 0 18px;color:#495057;font-size:15px;line-height:1.7;">
      Your Connect India network is active — start a conversation in the <strong>Ask &amp; Share</strong> section and get real answers from professionals and businesses.
    </p>
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:22px;">
      <tr>
        <td style="padding:20px 24px;">
          <p style="margin:0 0 10px;color:#081332;font-weight:700;font-size:14px;">What can you post in Ask &amp; Share?</p>
          <ul style="margin:0;padding-left:18px;color:#4b5563;font-size:14px;line-height:1.9;">
            <li><strong>Ask for recommendations or advice</strong> from people in your industry, city, or connections.</li>
            <li><strong>Share insights, opportunities, or updates</strong> to showcase your expertise and spark discussions.</li>
            <li><strong>Target specific groups or interests</strong> so the right members see and respond to your post.</li>
          </ul>
        </td>
      </tr>
    </table>
    <p style="margin:0;color:#495057;font-size:14px;line-height:1.6;">
      Visit the <strong>Share</strong> section today and publish your first post in seconds.
    </p>
  `,
};

const renderCompletedProfileTemplateHtml = (
  templateConfig,
  ctaUrl,
  fullName = 'User',
  customBodyTemplate = '',
  trackingPixelUrl = ''
) => {
  if (customBodyTemplate && customBodyTemplate.trim()) {
    const resolvedBody = replaceNamePlaceholders(customBodyTemplate.trim(), fullName);
    if (resolvedBody.includes('<!DOCTYPE') || resolvedBody.includes('<html')) {
      return appendTrackingPixelToHtml(resolvedBody, trackingPixelUrl);
    }
    const formattedBody = (resolvedBody.includes('<p') || resolvedBody.includes('<div') || resolvedBody.includes('<h') || resolvedBody.includes('<ul') || resolvedBody.includes('<table') || resolvedBody.includes('<br'))
      ? resolvedBody
      : resolvedBody.split('\n').map(line => line.trim() ? `<p style="margin:0 0 12px 0;color:#495057;font-size:15px;line-height:1.7;">${line}</p>` : '<br/>').join('');
    return baseTemplate(`
      ${formattedBody}
      ${ctaButton(ctaUrl, templateConfig.ctaLabel)}
    `, trackingPixelUrl);
  }

  return baseTemplate(`
    ${templateConfig.renderDefaultInner(fullName || 'User')}
    ${ctaButton(ctaUrl, templateConfig.ctaLabel)}
  `, trackingPixelUrl);
};

const sendCompletedProfileTemplateEmails = async (
  recipients,
  customSubject = '',
  customBodyTemplate = '',
  templateConfig = AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT,
  renderFn = renderCompletedProfileEmailHtml
) => {
  if (!recipients || recipients.length === 0) return { sent: 0, skipped: 0 };

  const rawSubject = (customSubject && customSubject.trim()) ? customSubject.trim() : templateConfig.subject;
  let sent = 0;
  let skipped = 0;
  const BATCH_SIZE = 50;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const batch = recipients.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        if (!recipient.email) { skipped++; return; }
        try {
          const name = recipient.fullName || 'User';
          const resolvedSubject = replaceNamePlaceholders(rawSubject, name);
          const html = renderFn(name, customBodyTemplate);
          await sendEmail(recipient.email, resolvedSubject, html);
          sent++;
        } catch (err) {
          console.error(`[Email] Completed profile send failed for ${recipient.email}:`, err.message);
          skipped++;
        }
      })
    );
  }

  return { sent, skipped };
};

const renderCompletedProfileEmailHtml = (fullName = 'User', customBodyTemplate = '', trackingPixelUrl = '') =>
  renderCompletedProfileTemplateHtml(
    AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT,
    `${APP_URL}/?tab=ask-ai`,
    fullName,
    customBodyTemplate,
    trackingPixelUrl
  );

const sendCompletedProfileEmails = (recipients, customSubject = '', customBodyTemplate = '') =>
  sendCompletedProfileTemplateEmails(
    recipients,
    customSubject,
    customBodyTemplate,
    AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT,
    renderCompletedProfileEmailHtml
  );

const renderAskSharePromptEmailHtml = (fullName = 'User', customBodyTemplate = '', trackingPixelUrl = '') =>
  renderCompletedProfileTemplateHtml(
    ASK_SHARE_COMPLETED_PROFILE_DEFAULT,
    `${APP_URL}/share`,
    fullName,
    customBodyTemplate,
    trackingPixelUrl
  );

const sendAskSharePromptEmails = (recipients, customSubject = '', customBodyTemplate = '') =>
  sendCompletedProfileTemplateEmails(
    recipients,
    customSubject,
    customBodyTemplate,
    ASK_SHARE_COMPLETED_PROFILE_DEFAULT,
    renderAskSharePromptEmailHtml
  );

const renderIncompleteProfileEmailHtml = (fullName, customBodyTemplate, trackingPixelUrl = '') =>
  renderIncompleteProfileStageEmailHtml('incomplete_profile', fullName, customBodyTemplate, trackingPixelUrl);

const calcMatchAge = (match) => {
  if (Number.isFinite(Number(match?.age)) && Number(match.age) > 0) {
    return Math.floor(Number(match.age));
  }
  if (!match?.dateOfBirth) return null;
  const dob = new Date(match.dateOfBirth);
  if (Number.isNaN(dob.getTime())) return null;
  const age = Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000));
  return age > 0 ? age : null;
};

const renderCityIndustrySnapshotEmailHtml = (fullName, matches, customBodyTemplate, trackingPixelUrl = '', context = {}) => {
  const industryLabel = context?.industryName || matches?.[0]?.industry || '';
  const cityLabel = context?.cityName || matches?.[0]?.cityName || '';

  let matchesHtml = '';
  if (matches && matches.length > 0) {
    matchesHtml = `
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 20px; border-collapse: collapse;">
        ${matches.map(match => {
          const roleLine = [
            match.position || '',
            match.company ? `at ${match.company}` : ''
          ].filter(Boolean).join(' ');
          const age = calcMatchAge(match);
          const metaLine = [
            match.industry || '',
            match.cityName || '',
            age ? `Age: ${age}` : ''
          ].filter(Boolean).join(' • ');
          return `
          <tr style="border-bottom: 1px solid #e9ecef;">
            <td style="padding: 12px 0; vertical-align: middle;">
              <div style="font-weight: 600; color: #081332; font-size: 15px;">${match.fullName}</div>
              ${roleLine ? `<div style="color: #4b5563; font-size: 13px; margin-top: 2px;">${roleLine}</div>` : ''}
              ${metaLine ? `<div style="color: #6b7280; font-size: 12px; margin-top: 2px;">${metaLine}</div>` : ''}
            </td>
          </tr>
        `;
        }).join('')}
      </table>
    `;
  } else {
    matchesHtml = `
      <p style="color: #6b7280; font-style: italic; margin-bottom: 20px;">
        No new users joined in your city/industry this week. Invite colleagues to grow your local network!
      </p>
    `;
  }

  if (customBodyTemplate) {
    const resolvedBody = customBodyTemplate
      .replace(/{name}/g, fullName)
      .replace(/{fullName}/g, fullName)
      .replace(/{industry}/g, industryLabel)
      .replace(/{city}/g, cityLabel)
      .replace(/{matches}/g, matchesHtml);
    return baseTemplate(`
      ${resolvedBody}
      ${ctaButton(APP_URL, 'Explore Network →')}
    `, trackingPixelUrl);
  }

  return baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Weekly Network Snapshot 🌐</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${fullName}</strong>,<br/>
      Here is a snapshot of recently registered users in your city and industry. Connect with them to expand your local professional network!
    </p>
    ${matchesHtml}
    ${ctaButton(APP_URL, 'Explore Network →')}
  `, trackingPixelUrl);
};

const renderOfferOfTheDayEmailHtml = (fullName, offer, customBodyTemplate, trackingPixelUrl = '') => {
  const logoUrl = makeAbsoluteUrl(offer.logo_image);
  const imageUrl = makeAbsoluteUrl(offer.offer_image);

  const featuresList = offer.features && offer.features.length > 0
    ? offer.features.map(f => `<li>${f}</li>`).join('')
    : '';

  const offerFeatures = featuresList ? `
    <p style="margin:0 0 8px;color:#081332;font-weight:600;font-size:13px;text-transform:uppercase;letter-spacing:0.5px;">Key Benefits:</p>
    <ul style="margin:0 0 16px;padding-left:18px;color:#6b7280;font-size:13px;line-height:1.8;">
      ${featuresList}
    </ul>
  ` : '';

  const offerLogo = offer.logo_image ? `
    <tr>
      <td 
        align="center" 
        style="padding: 24px 24px 0;"
      >
        <img 
          src="${logoUrl}" 
          alt="${offer.name}" 
          style="max-height: 80px; width: auto; border-radius: 8px;" 
        />
      </td>
    </tr>
  ` : '';

  const offerImage = offer.offer_image ? `
    <tr>
      <td 
        align="center" 
        style="padding: 0 24px 20px;"
      >
        <img 
          src="${imageUrl}" 
          alt="${offer.name}" 
          style="max-width: 100%; height: auto; border-radius: 8px; max-height: 250px; object-fit: contain;" 
        />
      </td>
    </tr>
  ` : '';

  const offerImageHtml = offer.offer_image ? `
    <div 
      style="text-align:center; margin: 16px 0;"
    >
      <img 
        src="${imageUrl}" 
        alt="${offer.name}" 
        style="max-width: 100%; height: auto; border-radius: 8px; max-height: 300px; display: inline-block;" 
      />
    </div>
  ` : '';

  const offerImageUrl = imageUrl;

  const bodyToRender = offer.customHtml || customBodyTemplate;

  if (bodyToRender) {
    let resolvedBody = bodyToRender;

    // Gracefully handle instances where administrators put {offerImage} or {offerLogo} inside an img tag's src attribute
    resolvedBody = resolvedBody
      .replace(/src=["']?\{offerImage\}["']?/gi, `src="${imageUrl}"`)
      .replace(/src=["']?\{offerLogo\}["']?/gi, `src="${logoUrl}"`);

    // Gracefully handle instances where administrators put {offerImage} or {offerLogo} inside a td element (avoids nested tr/td blocks)
    resolvedBody = resolvedBody
      .replace(/<td[^>]*>\s*\{offerImage\}\s*<\/td>/gi, () => {
        return offer.offer_image ? `
          <td 
            align="center" 
            style="padding: 0 24px 20px;"
          >
            <img 
              src="${imageUrl}" 
              alt="${offer.name}" 
              style="max-width: 100%; height: auto; border-radius: 8px; max-height: 250px; object-fit: contain;" 
            />
          </td>
        ` : '';
      })
      .replace(/<td[^>]*>\s*\{offerLogo\}\s*<\/td>/gi, () => {
        return offer.logo_image ? `
          <td 
            align="center" 
            style="padding: 24px 24px 0;"
          >
            <img 
              src="${logoUrl}" 
              alt="${offer.name}" 
              style="max-height: 80px; width: auto; border-radius: 8px;" 
            />
          </td>
        ` : '';
      });

    resolvedBody = resolvedBody
      .replace(/{name}/g, fullName)
      .replace(/{fullName}/g, fullName)
      .replace(/{offerName}/g, offer.name)
      .replace(/{offerDescription}/g, offer.description || '')
      .replace(/{offerLogo}/g, offerLogo)
      .replace(/{offerFeatures}/g, offerFeatures)
      .replace(/{offerImage}/g, offerImage)
      .replace(/{offerImageHtml}/g, offerImageHtml)
      .replace(/{offerImageUrl}/g, offerImageUrl)
      .replace(/{offer_image_url}/g, offerImageUrl)
      .replace(/{offerLogoUrl}/g, logoUrl)
      .replace(/{offer_logo_url}/g, logoUrl)
      .replace(/{offerUrl}/g, offer.url || `${APP_URL}/offer`)
      .replace(/{offer_url}/g, offer.url || `${APP_URL}/offer`);

    if (resolvedBody.includes('<!DOCTYPE') || resolvedBody.includes('<html')) {
      return appendTrackingPixelToHtml(resolvedBody, trackingPixelUrl);
    }

    return baseTemplate(`
      ${resolvedBody}
      ${ctaButton(offer.url || `${APP_URL}/offer`, 'Get This Offer →')}
    `, trackingPixelUrl);
  }

  return baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Offer of the Day! 🎁</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${fullName}</strong>,<br/>
      Here is today's exclusive offer handpicked for you on Connect India. Check it out and unlock great benefits today!
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;margin-bottom:24px;overflow:hidden;">
      ${offerLogo}
      ${offerImage}
      <tr>
        <td style="padding:20px 24px;">
          <h3 style="margin:0 0 8px;color:#081332;font-size:18px;font-weight:700;">${offer.name}</h3>
          <p style="margin:0 0 16px;color:#495057;font-size:14px;line-height:1.6;">${offer.description || ''}</p>
          
          ${featuresList ? `
          <p style="margin:0 0 8px;color:#081332;font-weight:600;font-size:13px;text-transform:uppercase;letter-spacing:0.5px;">Key Benefits:</p>
          <ul style="margin:0 0 16px;padding-left:18px;color:#6b7280;font-size:13px;line-height:1.8;">
            ${featuresList}
          </ul>
          ` : ''}
        </td>
      </tr>
    </table>

    ${ctaButton(offer.url || `${APP_URL}/offer`, 'Get This Offer →')}
  `, trackingPixelUrl);
};

const formatEmailPostDate = (rawDate) => {
  if (!rawDate) return '';
  const dt = new Date(rawDate);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
};

const renderAskShareEmailHtml = (fullName, posts = [], customBodyTemplate, trackingPixelUrl = '') => {
  let postsHtml = '';
  if (posts && posts.length > 0) {
    postsHtml = `
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom: 24px; border-collapse: separate; border-spacing: 0 10px;">
        ${posts.map((post) => {
          const typeBadge = post.postType === 'share'
            ? `<span style="background:#ECFDF5;color:#047857;font-size:11px;font-weight:700;padding:2px 8px;border-radius:12px;text-transform:uppercase;letter-spacing:0.5px;">Share</span>`
            : `<span style="background:#EFF6FF;color:#1D4ED8;font-size:11px;font-weight:700;padding:2px 8px;border-radius:12px;text-transform:uppercase;letter-spacing:0.5px;">Ask</span>`;
          const rawTitle = post.question || post.title || post.content || 'Ask & Share post';
          const titleText = stripEmailMarkdown(rawTitle) || 'Ask & Share post';
          const truncatedTitle = titleText.length > 120 ? titleText.substring(0, 117) + '...' : titleText;
          const authorName = post.userId?.userDetailId?.fullName || post.userId?.userDetailId?.businessName || 'Community Member';
          const formattedDate = formatEmailPostDate(post.createdAt || post.updatedAt);
          const postUrl = buildAskSharePostUrl(post?._id || post?.id || null);

          return `
            <tr>
              <td style="background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:14px 16px;">
                <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:6px;">
                  <tr>
                    <td align="left" valign="middle">
                      ${typeBadge}
                      <span style="font-size:12px;color:#64748B;margin-left:6px;">by <strong>${authorName}</strong></span>
                    </td>
                    ${formattedDate ? `<td align="right" valign="middle" style="font-size:12px;color:#64748B;white-space:nowrap;">${formattedDate}</td>` : ''}
                  </tr>
                </table>
                <a href="${postUrl}" style="color:#0F172A;font-size:14px;font-weight:600;line-height:1.4;text-decoration:none;display:block;margin-bottom:6px;">
                  ${truncatedTitle}
                </a>
                <a href="${postUrl}" style="color:#EA650A;font-size:12px;font-weight:600;text-decoration:none;display:inline-block;">
                  View Discussion →
                </a>
              </td>
            </tr>
          `;
        }).join('')}
      </table>
    `;
  }

  if (customBodyTemplate) {
    let resolvedBody = customBodyTemplate
      .replace(/{name}/g, fullName)
      .replace(/{fullName}/g, fullName);

    if (resolvedBody.includes('{posts}')) {
      resolvedBody = resolvedBody.replace(/{posts}/g, postsHtml);
    } else {
      resolvedBody += postsHtml;
    }

    if (resolvedBody.includes('<!DOCTYPE') || resolvedBody.includes('<html')) {
      return appendTrackingPixelToHtml(resolvedBody, trackingPixelUrl);
    }

    return baseTemplate(`
      ${resolvedBody}
      ${ctaButton(`${APP_URL}/ask-share`, 'Explore Ask & Share →')}
    `, trackingPixelUrl);
  }

  return baseTemplate(`
    <h2 style="margin:0 0 8px;color:#081332;font-size:22px;font-weight:700;">Trending on Ask & Share 💬</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Hi <strong>${fullName}</strong>,<br/>
      Here is what people in your city are asking and sharing on Connect India. Join the conversation, share your thoughts, or get answers to your questions!
    </p>

    ${postsHtml}

    ${ctaButton(`${APP_URL}/ask-share`, 'Explore All Questions & Shares →')}
  `, trackingPixelUrl);
};

// ─── Email Verification OTP ─────────────────────────────────────────────────

const sendEmailOtpCode = async (email, otp) => {
  const subject = `${otp} is your verification code for Connect India`;
  console.log(`[Email OTP] Verification code for ${email}: ${otp}`);

  const html = baseTemplate(`
    <h2 style="margin:0 0 12px;color:#081332;font-size:22px;font-weight:700;">Verify Your Email Address 🔐</h2>
    <p style="margin:0 0 20px;color:#495057;font-size:15px;line-height:1.7;">
      Thank you for registering on <strong>Connect India</strong>. Use the 6-digit numeric verification code below to confirm your email and complete your registration:
    </p>

    <div style="text-align:center;margin:32px 0 28px;">
      <div style="display:inline-block;padding:16px 36px;font-size:34px;font-weight:700;letter-spacing:10px;color:#EC7523;background:#FFF4EC;border:2px dashed #EC7523;border-radius:12px;font-family:'Courier New',Courier,monospace;">
        ${otp}
      </div>
    </div>

    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8f9fb;border-radius:10px;margin-bottom:24px;">
      <tr>
        <td style="padding:14px 18px;text-align:center;">
          <p style="margin:0;color:#6b7280;font-size:13px;line-height:1.5;">
            ⏱️ This code is valid for <strong>10 minutes</strong>. Please do not share this code with anyone.
          </p>
        </td>
      </tr>
    </table>

    <p style="margin:0;color:#9ca3af;font-size:12px;line-height:1.5;">
      If you did not request this verification code, please ignore this email.
    </p>
  `);

  await sendEmail(email, subject, html);
};

module.exports = {
  sendEmail,
  SCHEDULED_MAILER_TYPES,
  isScheduledMailerType,
  getSmtpConfig,
  buildEmailOpenPixelUrl,
  verifyEmailTrackSignature,
  verifyEmailClickSignature,
  buildEmailClickUrl,
  wrapEmailLinksWithClickTracking,
  appendTrackingPixelToHtml,
  baseTemplate,
  sendRegistrationEmail,
  sendVerificationEmail,
  sendEmailOtpCode,
  sendConnectionRequestEmail,
  sendConnectionAcceptedEmail,
  sendFastConnectConnectedEmail,
  sendIncomingLikeEmail,
  sendBroadcastOfferEmail,
  sendNewPostEmail,
  sendQuestionAnsweredEmail,
  sendAnswerRepliedEmail,
  sendBulkHtmlEmail,
  renderIncompleteProfileEmailHtml,
  renderIncompleteProfileStageEmailHtml,
  sendIncompleteProfileStageEmails,
  AUTO_CONNECT_COMPLETED_PROFILE_DEFAULT,
  renderCompletedProfileEmailHtml,
  sendCompletedProfileEmails,
  ASK_SHARE_COMPLETED_PROFILE_DEFAULT,
  renderAskSharePromptEmailHtml,
  sendAskSharePromptEmails,
  INCOMPLETE_PROFILE_STAGE_TEMPLATES,
  replaceNamePlaceholders,
  renderCityIndustrySnapshotEmailHtml,
  renderOfferOfTheDayEmailHtml,
  renderAskShareEmailHtml,
};


