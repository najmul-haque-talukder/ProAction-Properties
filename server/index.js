const express = require('express');
const multer = require('multer');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  createDatabase,
  createChecklistFromTemplatesForProperty,
  hashPassword,
  verifyPassword
} = require('./db');
const { DOCUMENT_CATEGORIES, ACCESS_LEVELS, TEAM_ROLES, CONTACT_CATEGORIES, DOCUMENT_STATUSES, AGREEMENT_TYPES } = require('./seedData');
const { createNotification, checkDeadlinesAndGenerateNotifications } = require('./notify');
const { registerCrmModules, resolveDocDiskPath } = require('./crmModules');
const {
  logGhlSync,
  syncPropertyStageToGhl,
  syncNoteToGhl,
  normalizeGhlWebhookPayload
} = require('./ghl');

function uid(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function slugify(text) {
  const base = String(text || 'stage')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'stage';
}

function sanitizeUser(user) {
  if (!user) return null;
  const { password_hash, ...safe } = user;
  return safe;
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function canAccessDocument(userRole, accessLevel) {
  if (!accessLevel || accessLevel === 'all') return true;
  if (userRole === 'Admin') return true;
  if (accessLevel === 'acquisitions_tc_admin') {
    return userRole === 'Acquisitions' || userRole === 'Transaction Coordinator';
  }
  if (accessLevel === 'tc_admin') {
    return userRole === 'Transaction Coordinator';
  }
  if (accessLevel === 'admin_only') {
    return false;
  }
  return false;
}

function computeForeclosureStatus(foreclosureDate) {
  if (!foreclosureDate) return { daysRemaining: null, alertLevel: 'none', label: 'Not Set' };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(`${foreclosureDate}T00:00:00`);
  if (Number.isNaN(target.getTime())) return { daysRemaining: null, alertLevel: 'none', label: 'Invalid Date' };
  const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return { daysRemaining: diffDays, alertLevel: 'overdue', label: `Overdue by ${Math.abs(diffDays)}d` };
  }
  if (diffDays === 0) {
    return { daysRemaining: 0, alertLevel: 'critical', label: 'Auction Today' };
  }
  if (diffDays <= 7) {
    return { daysRemaining: diffDays, alertLevel: 'critical', label: `${diffDays}d left (Critical)` };
  }
  if (diffDays <= 14) {
    return { daysRemaining: diffDays, alertLevel: 'warning', label: `${diffDays}d left (Alert)` };
  }
  if (diffDays <= 30) {
    return { daysRemaining: diffDays, alertLevel: 'upcoming', label: `${diffDays}d left` };
  }
  return { daysRemaining: diffDays, alertLevel: 'normal', label: `${diffDays}d left` };
}

function isDateOverdue(dateStr) {
  if (!dateStr) return false;
  const todayStr = new Date().toISOString().slice(0, 10);
  return dateStr.slice(0, 10) < todayStr;
}

function isTimestampOverdue(tsStr) {
  if (!tsStr) return false;
  return new Date(tsStr).getTime() < Date.now();
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function createApp(options = {}) {
  const rootDir = path.resolve(__dirname, '..');
  const dbPath = options.dbPath || path.join(rootDir, 'data', 'proaction.db');
  const uploadDir = options.uploadDir || path.join(rootDir, 'uploads');

  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  const db = createDatabase(dbPath, { seedDefaultAdmin: options.seedDefaultAdmin });
  const app = express();

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Allow embedding inside GoHighLevel Custom Menu Link iframes
  app.use((req, res, next) => {
    res.removeHeader('X-Frame-Options');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self' https://*.gohighlevel.com https://*.leadconnectorhq.com https://app.gohighlevel.com *");
    next();
  });

  function extractSessionToken(req) {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.proaction_session) {
      return cookies.proaction_session;
    }
    if (req.query && req.query.token) {
      return String(req.query.token);
    }
    return null;
  }

  function resolveSessionUser(req) {
    const token = extractSessionToken(req);
    if (!token) return null;
    const row = db.prepare(`
      SELECT s.token, s.expires_at, tm.*
      FROM sessions s
      JOIN team_members tm ON tm.id = s.user_id
      WHERE s.token = ? AND tm.is_active = 1
    `).get(token);
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    const { token: sessionToken, expires_at, ...userFields } = row;
    req.sessionToken = sessionToken;
    return sanitizeUser(userFields);
  }

  function createSession(res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    db.prepare(`
      INSERT INTO sessions (token, user_id, expires_at, created_at)
      VALUES (?, ?, ?, ?)
    `).run(token, userId, expires.toISOString(), now.toISOString());

    res.setHeader('Set-Cookie', `proaction_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}`);
    return token;
  }

  function requireAuth(req, res, next) {
    const user = resolveSessionUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Authentication required. Please log in.' });
    }
    req.currentUser = user;
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.currentUser || req.currentUser.role !== 'Admin') {
      return res.status(403).json({ error: 'Admin privileges required for this action.' });
    }
    next();
  }

  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      const propDir = path.join(uploadDir, req.params.id || 'general');
      fs.mkdirSync(propDir, { recursive: true });
      cb(null, propDir);
    },
    filename: (req, file, cb) => {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 6)}-${safeName}`);
    }
  });
  const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });

  let crmHelpers = null;

  function logActivity(propertyId, { activityType, title, body = '', stageId = null, metadata = {}, author = null }) {
    const actor = author || { id: null, name: 'System' };
    db.prepare(`
      INSERT INTO property_activities (
        id, property_id, activity_type, title, body, stage_id, author_id, author_name, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uid('act'),
      propertyId,
      activityType,
      title,
      body,
      stageId,
      actor.id || null,
      actor.name || 'System',
      JSON.stringify(metadata),
      new Date().toISOString()
    );
  }

  function createPropertyRecord(payload, origin = 'manual', actor = null) {
    const now = new Date().toISOString();
    const propId = uid('prop');
    const requestedPipelineId = payload.pipelineId || 'pip-short-sale';
    const pipeline = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(requestedPipelineId)
      || db.prepare('SELECT * FROM pipelines ORDER BY is_default DESC, sort_order ASC LIMIT 1').get();
    const pipelineId = pipeline ? pipeline.id : 'pip-short-sale';

    let stageId = payload.currentStageId ? Number(payload.currentStageId) : null;
    if (stageId) {
      const stageCheck = db.prepare('SELECT id, pipeline_id FROM pipeline_stages WHERE id = ?').get(stageId);
      if (!stageCheck) stageId = null;
    }
    if (!stageId) {
      const firstStage = db.prepare('SELECT id FROM pipeline_stages WHERE pipeline_id = ? ORDER BY sort_order ASC, id ASC LIMIT 1').get(pipelineId);
      stageId = firstStage ? firstStage.id : 1;
    }

    db.prepare(`
      INSERT INTO properties (
        id, address, city, state, zip, parcel_id,
        estimated_value, estimated_repairs, mortgage_balance,
        lender_name, lender_rep_name, lender_rep_contact, loan_number,
        seller_name, seller_phone, seller_email, referral_source, lead_origin,
        assigned_member_id, pipeline_id, current_stage_id, foreclosure_date, foreclosure_notes,
        expected_closing_date, primary_contact_id,
        mls_number, title_company, status, ghl_opportunity_id, ghl_contact_id, ghl_location_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
    `).run(
      propId,
      String(payload.address || 'Untitled Property').trim(),
      payload.city || '',
      payload.state || '',
      payload.zip || '',
      payload.parcelId || '',
      payload.estimatedValue ? Number(payload.estimatedValue) : null,
      payload.estimatedRepairs ? Number(payload.estimatedRepairs) : null,
      payload.mortgageBalance ? Number(payload.mortgageBalance) : null,
      payload.lenderName || '',
      payload.lenderRepName || '',
      payload.lenderRepContact || '',
      payload.loanNumber || '',
      payload.sellerName || '',
      payload.sellerPhone || '',
      payload.sellerEmail || '',
      payload.referralSource || (origin === 'website' ? 'Website Submission' : 'Manual Entry'),
      origin,
      payload.assignedMemberId || null,
      pipelineId,
      stageId,
      payload.foreclosureDate || null,
      payload.foreclosureNotes || '',
      payload.expectedClosingDate || null,
      payload.primaryContactId || null,
      payload.mlsNumber || '',
      payload.titleCompany || '',
      payload.ghlOpportunityId || null,
      payload.ghlContactId || null,
      payload.ghlLocationId || null,
      now,
      now
    );

    createChecklistFromTemplatesForProperty(db, propId, pipelineId);

    // Auto-associate or upsert primary contact when creating a property record
    let resolvedContactId = payload.primaryContactId || null;
    if (!resolvedContactId && crmHelpers && (payload.sellerName || payload.sellerEmail || payload.sellerPhone)) {
      const { contact } = crmHelpers.upsertContactFromSubmission({
        fullName: payload.sellerName || payload.address || 'Property Owner',
        email: payload.sellerEmail || '',
        phone: payload.sellerPhone || '',
        category: payload.contactCategory || 'Seller',
        leadSource: payload.referralSource || (origin === 'website' ? 'Website Submission' : 'Manual Entry')
      });
      resolvedContactId = contact.id;
      db.prepare('UPDATE properties SET primary_contact_id = ? WHERE id = ?').run(resolvedContactId, propId);
    }
    if (resolvedContactId && crmHelpers) {
      crmHelpers.linkContactToProperty(propId, resolvedContactId, payload.contactRole || 'Seller', true);
    }

    logActivity(propId, {
      activityType: origin === 'website' ? 'lead_intake' : 'property_created',
      title: origin === 'website' ? 'New lead submitted from website' : 'Property lead created manually',
      body: `Referral source: ${payload.referralSource || origin}. Pipeline: ${pipeline?.name || pipelineId}.`,
      stageId,
      author: actor
    });

    const isWebLead = origin === 'website' || String(origin).startsWith('form_');
    createNotification(db, {
      recipientUserId: payload.assignedMemberId || null,
      eventType: isWebLead ? 'new_lead' : 'opportunity_created',
      title: isWebLead ? `New Website Lead: ${payload.address || 'New Property'}` : `New Opportunity: ${payload.address || 'New Property'}`,
      message: `${payload.sellerName || 'Lead'} • Stage ${stageId} (${pipeline?.name || pipelineId})`,
      entityType: 'property',
      entityId: propId
    });

    return propId;
  }

  /* ---------------- PUBLIC ROUTES (NO AUTH REQUIRED) ---------------- */
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'ProAction Properties Short-Sale CRM', timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', (req, res) => {
    const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM team_members').get().cnt;
    const user = resolveSessionUser(req);
    res.json({
      needsBootstrap: userCount === 0,
      authenticated: Boolean(user),
      user
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const { name, email, password, title = '', phone = '', role = 'Transaction Coordinator' } = req.body || {};
    if (!name || !String(name).trim() || !email || !String(email).trim() || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'Name, valid email, and password (min 6 characters) are required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM team_members WHERE lower(email) = ?').get(cleanEmail);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const userCount = db.prepare('SELECT COUNT(*) AS cnt FROM team_members').get().cnt;
    // First account in an empty system is always Admin; subsequent self-registrations cannot elevate to Admin
    const assignedRole = userCount === 0
      ? 'Admin'
      : (TEAM_ROLES.includes(role) && role !== 'Admin' ? role : 'Transaction Coordinator');

    const userId = uid('usr');
    const now = new Date().toISOString();
    const colors = ['#5b3df5', '#168449', '#2d7cf6', '#c56a12', '#7c3aed'];
    const avatarColor = colors[userCount % colors.length];

    db.prepare(`
      INSERT INTO team_members (id, name, role, title, email, phone, password_hash, avatar_color, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      userId,
      String(name).trim(),
      assignedRole,
      String(title || (userCount === 0 ? 'Managing Partner' : assignedRole)).trim(),
      cleanEmail,
      String(phone).trim(),
      hashPassword(password),
      avatarColor,
      now
    );

    const created = sanitizeUser(db.prepare('SELECT * FROM team_members WHERE id = ?').get(userId));
    const token = createSession(res, userId);
    res.status(201).json({ user: created, token, isInitialAdmin: userCount === 0 });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const user = db.prepare('SELECT * FROM team_members WHERE lower(email) = ?').get(cleanEmail);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'Your account has been deactivated. Contact an Admin.' });
    }

    const token = createSession(res, user.id);
    res.json({ user: sanitizeUser(user), token });
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractSessionToken(req);
    if (token) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    res.setHeader('Set-Cookie', 'proaction_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    res.json({ ok: true });
  });

  app.post('/api/auth/forgot-password', (req, res) => {
    const { email } = req.body || {};
    if (!email || !String(email).trim()) {
      return res.status(400).json({ error: 'Please enter your account email address.' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const user = db.prepare('SELECT * FROM team_members WHERE lower(email) = ?').get(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'No account found with that email address.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ error: 'This account is deactivated. Please contact an Admin.' });
    }

    const code = String(crypto.randomInt(100000, 999999));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000).toISOString();

    db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0').run(user.id);
    db.prepare(`
      INSERT INTO password_resets (id, user_id, code_hash, expires_at, used, created_at)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(uid('rst'), user.id, hashPassword(code), expiresAt, now.toISOString());

    const response = {
      ok: true,
      expiresInMinutes: 15,
      message: 'A 6-digit password reset code has been generated (valid for 15 minutes).'
    };
    if (process.env.HIDE_RESET_CODE !== '1') {
      response.resetCode = code;
    }
    res.json(response);
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { email, code, newPassword } = req.body || {};
    if (!email || !code || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Email, 6-digit reset code, and new password (min 6 characters) are required.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const user = db.prepare('SELECT * FROM team_members WHERE lower(email) = ? AND is_active = 1').get(cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'Active account not found.' });
    }

    const resetRow = db.prepare(`
      SELECT * FROM password_resets
      WHERE user_id = ? AND used = 0
      ORDER BY created_at DESC
      LIMIT 1
    `).get(user.id);

    if (!resetRow || new Date(resetRow.expires_at).getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Reset code expired or invalid. Please request a new code.' });
    }
    if (!verifyPassword(String(code).trim(), resetRow.code_hash)) {
      return res.status(400).json({ error: 'Invalid reset code. Please check the 6-digit code and try again.' });
    }

    db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(resetRow.id);
    db.prepare('UPDATE team_members SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);

    res.json({ ok: true, message: 'Password reset successfully. Please sign in with your new password.' });
  });

  // Public Website Lead Intake Endpoint
  app.post('/api/leads/intake', (req, res) => {
    if (!req.body.address || !String(req.body.address).trim()) {
      return res.status(400).json({ error: 'Property address is required' });
    }
    const propId = createPropertyRecord(
      { ...req.body, currentStageId: 1, referralSource: req.body.referralSource || 'Website Intake Form' },
      'website',
      { id: null, name: 'Website Intake Form' }
    );
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(propId);
    res.status(201).json({ ok: true, propertyId: propId, property });
  });

  // Public Inbound GoHighLevel Webhook (protected by configured webhook secret)
  app.post('/api/ghl/webhook', (req, res) => {
    const cfg = db.prepare('SELECT * FROM ghl_config WHERE id = 1').get();
    if (cfg && cfg.webhook_secret) {
      const provided = req.headers['x-ghl-secret'] || req.query.secret || req.body?.secret;
      if (provided !== cfg.webhook_secret) {
        logGhlSync(db, {
          direction: 'inbound',
          eventType: 'webhook.rejected',
          status: 'error',
          payload: req.body,
          responseText: 'Invalid or missing webhook secret'
        });
        return res.status(401).json({ error: 'Invalid GHL webhook secret' });
      }
    }

    const normalized = normalizeGhlWebhookPayload(req.body || {});
    let targetStageId = 1;
    if (normalized.ghlStageId) {
      const byGhlId = db.prepare('SELECT id FROM pipeline_stages WHERE ghl_stage_id = ?').get(normalized.ghlStageId);
      if (byGhlId) targetStageId = byGhlId.id;
    } else if (normalized.stageName) {
      const byName = db.prepare('SELECT id FROM pipeline_stages WHERE lower(name) = lower(?)').get(normalized.stageName);
      if (byName) targetStageId = byName.id;
    }

    let existing = null;
    if (normalized.ghlOpportunityId) {
      existing = db.prepare('SELECT * FROM properties WHERE ghl_opportunity_id = ?').get(normalized.ghlOpportunityId);
    }

    if (existing) {
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE properties
        SET current_stage_id = ?, seller_name = COALESCE(NULLIF(?, ''), seller_name),
            seller_phone = COALESCE(NULLIF(?, ''), seller_phone),
            seller_email = COALESCE(NULLIF(?, ''), seller_email),
            foreclosure_date = COALESCE(?, foreclosure_date),
            updated_at = ?
        WHERE id = ?
      `).run(
        targetStageId,
        normalized.sellerName,
        normalized.sellerPhone,
        normalized.sellerEmail,
        normalized.foreclosureDate,
        now,
        existing.id
      );

      if (existing.current_stage_id !== targetStageId) {
        logActivity(existing.id, {
          activityType: 'ghl_sync',
          title: `GoHighLevel webhook moved deal to Stage ${targetStageId}`,
          body: 'Synchronized stage update from GHL.',
          stageId: targetStageId,
          author: { id: null, name: 'GoHighLevel Sync' }
        });
      }

      logGhlSync(db, {
        direction: 'inbound',
        eventType: 'opportunity.updated',
        propertyId: existing.id,
        status: 'success',
        payload: req.body,
        responseText: `Updated property ${existing.id}`
      });

      return res.json({ ok: true, action: 'updated', propertyId: existing.id });
    }

    const propId = createPropertyRecord(
      {
        ...normalized,
        address: normalized.address || `GHL Lead (${normalized.sellerName || normalized.ghlOpportunityId || 'New'})`,
        currentStageId: targetStageId
      },
      'ghl_webhook',
      { id: null, name: 'GoHighLevel Webhook' }
    );

    logGhlSync(db, {
      direction: 'inbound',
      eventType: 'opportunity.created',
      propertyId: propId,
      status: 'success',
      payload: req.body,
      responseText: `Created property ${propId}`
    });

    res.status(201).json({ ok: true, action: 'created', propertyId: propId });
  });

  /* ---------------- PROTECTED AUTHENTICATED ROUTES ---------------- */
  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.currentUser });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'Current password and new password (min 6 chars) are required.' });
    }
    const user = db.prepare('SELECT * FROM team_members WHERE id = ?').get(req.currentUser.id);
    if (!verifyPassword(currentPassword, user.password_hash)) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }
    db.prepare('UPDATE team_members SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), user.id);
    res.json({ ok: true });
  });

  // Team Member Management
  app.get('/api/users', requireAuth, (req, res) => {
    const users = db.prepare(`
      SELECT id, name, role, title, email, phone, avatar_color, is_active, ghl_user_id, created_at
      FROM team_members
      ORDER BY name ASC
    `).all();
    res.json({ users });
  });

  app.post('/api/users', requireAuth, requireAdmin, (req, res) => {
    const { name, email, password, role = 'Transaction Coordinator', title = '', phone = '' } = req.body || {};
    if (!name || !email || !password || String(password).length < 6) {
      return res.status(400).json({ error: 'Name, email, and password (min 6 chars) are required.' });
    }
    if (!TEAM_ROLES.includes(role)) {
      return res.status(400).json({ error: 'Invalid role selected.' });
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const exists = db.prepare('SELECT id FROM team_members WHERE lower(email) = ?').get(cleanEmail);
    if (exists) {
      return res.status(409).json({ error: 'A team member with this email already exists.' });
    }

    const userId = uid('usr');
    const now = new Date().toISOString();
    const colors = ['#5b3df5', '#168449', '#2d7cf6', '#c56a12', '#7c3aed'];
    const count = db.prepare('SELECT COUNT(*) AS cnt FROM team_members').get().cnt;

    db.prepare(`
      INSERT INTO team_members (id, name, role, title, email, phone, password_hash, avatar_color, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(userId, String(name).trim(), role, String(title || role).trim(), cleanEmail, String(phone).trim(), hashPassword(password), colors[count % colors.length], now);

    const created = sanitizeUser(db.prepare('SELECT * FROM team_members WHERE id = ?').get(userId));
    res.status(201).json({ user: created });
  });

  app.patch('/api/users/:id', requireAuth, (req, res) => {
    const target = db.prepare('SELECT * FROM team_members WHERE id = ?').get(req.params.id);
    if (!target) return res.status(404).json({ error: 'Team member not found' });

    const isSelf = req.currentUser.id === target.id;
    const isAdmin = req.currentUser.role === 'Admin';
    if (!isAdmin && !isSelf) {
      return res.status(403).json({ error: 'Only an Admin can modify other team members.' });
    }

    const nextRole = isAdmin && req.body.role && TEAM_ROLES.includes(req.body.role) ? req.body.role : target.role;
    const nextActive = isAdmin && typeof req.body.isActive === 'boolean'
      ? (isSelf && !req.body.isActive ? 1 : (req.body.isActive ? 1 : 0))
      : target.is_active;

    let nextPasswordHash = target.password_hash;
    if (isAdmin && req.body.newPassword && String(req.body.newPassword).length >= 6) {
      nextPasswordHash = hashPassword(req.body.newPassword);
    }

    db.prepare(`
      UPDATE team_members
      SET name = ?, role = ?, title = ?, phone = ?, is_active = ?, password_hash = ?
      WHERE id = ?
    `).run(
      req.body.name !== undefined ? String(req.body.name).trim() : target.name,
      nextRole,
      req.body.title !== undefined ? String(req.body.title).trim() : target.title,
      req.body.phone !== undefined ? String(req.body.phone).trim() : target.phone,
      nextActive,
      nextPasswordHash,
      target.id
    );

    if (!nextActive) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    }

    const updated = sanitizeUser(db.prepare('SELECT * FROM team_members WHERE id = ?').get(target.id));
    res.json({ user: updated });
  });

  app.get('/api/meta', requireAuth, (req, res) => {
    const teamMembers = db.prepare(`
      SELECT id, name, role, title, email, phone, avatar_color, is_active, ghl_user_id
      FROM team_members
      WHERE is_active = 1
      ORDER BY name ASC
    `).all();
    const pipelines = db.prepare('SELECT * FROM pipelines ORDER BY sort_order ASC, created_at ASC').all();
    const stages = db.prepare('SELECT * FROM pipeline_stages ORDER BY pipeline_id ASC, sort_order ASC, id ASC').all();
    const pipelinesWithStages = pipelines.map((pip) => ({
      ...pip,
      stages: stages.filter((s) => s.pipeline_id === pip.id)
    }));
    const ghlCfg = db.prepare('SELECT id, enabled, location_id, pipeline_id, api_base_url, webhook_secret, auto_sync_stages, auto_sync_notes, updated_at, CASE WHEN length(api_token) > 0 THEN 1 ELSE 0 END AS has_api_token FROM ghl_config WHERE id = 1').get();
    res.json({
      currentUser: req.currentUser,
      teamMembers,
      teamRoles: TEAM_ROLES,
      pipelines: pipelinesWithStages,
      stages,
      documentCategories: DOCUMENT_CATEGORIES,
      documentStatuses: DOCUMENT_STATUSES,
      accessLevels: ACCESS_LEVELS,
      contactCategories: CONTACT_CATEGORIES,
      agreementTypes: AGREEMENT_TYPES,
      ghlConfig: ghlCfg
    });
  });

  // Pipelines & Custom Stages CRUD
  app.get('/api/pipelines', requireAuth, (req, res) => {
    const pipelines = db.prepare('SELECT * FROM pipelines ORDER BY sort_order ASC, created_at ASC').all();
    const stages = db.prepare('SELECT * FROM pipeline_stages ORDER BY sort_order ASC, id ASC').all();
    const props = db.prepare('SELECT id, pipeline_id, current_stage_id, status FROM properties').all();

    const enriched = pipelines.map((pip) => {
      const pipStages = stages.filter((s) => s.pipeline_id === pip.id);
      const pipProps = props.filter((p) => p.pipeline_id === pip.id);
      return {
        ...pip,
        propertyCount: pipProps.length,
        activePropertyCount: pipProps.filter((p) => p.status === 'active').length,
        stages: pipStages
      };
    });
    res.json({ pipelines: enriched });
  });

  app.post('/api/pipelines', requireAuth, (req, res) => {
    const { name, description = '', ghlPipelineId = null, stages = [] } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Pipeline name is required.' });
    }

    const now = new Date().toISOString();
    const pipId = uid('pip');
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM pipelines').get().m;

    const initialStages = Array.isArray(stages) && stages.length > 0
      ? stages.filter((s) => s && String(s.name || '').trim())
      : [{ name: 'New Lead', description: 'Initial incoming lead stage.', checklist: ['Enter property information', 'Assign to team member'] }];

    const insertStage = db.prepare(`
      INSERT INTO pipeline_stages (pipeline_id, slug, name, description, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `);
    const insertTpl = db.prepare(`
      INSERT INTO stage_template_items (id, stage_id, title, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `);

    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO pipelines (id, name, description, is_default, sort_order, ghl_pipeline_id, created_at)
        VALUES (?, ?, ?, 0, ?, ?, ?)
      `).run(pipId, String(name).trim(), String(description).trim(), maxSort + 1, ghlPipelineId || null, now);

      initialStages.forEach((st, idx) => {
        const cleanStageName = String(st.name).trim();
        const stageSlug = `${pipId}-${slugify(cleanStageName)}-${idx + 1}-${crypto.randomUUID().slice(0, 4)}`;
        const info = insertStage.run(pipId, stageSlug, cleanStageName, String(st.description || '').trim(), idx + 1);
        const newStageId = Number(info.lastInsertRowid);
        const items = Array.isArray(st.checklist) ? st.checklist : [];
        items.forEach((itemTitle, itemIdx) => {
          if (String(itemTitle || '').trim()) {
            insertTpl.run(uid(`tpl-s${newStageId}`), newStageId, String(itemTitle).trim(), itemIdx + 1, now, now);
          }
        });
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: `Failed to create pipeline: ${err.message}` });
    }

    const created = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(pipId);
    const createdStages = db.prepare('SELECT * FROM pipeline_stages WHERE pipeline_id = ? ORDER BY sort_order ASC').all(pipId);
    res.status(201).json({ pipeline: { ...created, stages: createdStages } });
  });

  app.patch('/api/pipelines/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Pipeline not found' });

    const nextName = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (!nextName) return res.status(400).json({ error: 'Pipeline name cannot be empty' });

    db.prepare(`
      UPDATE pipelines SET name = ?, description = ?, ghl_pipeline_id = ? WHERE id = ?
    `).run(
      nextName,
      req.body.description !== undefined ? String(req.body.description).trim() : existing.description,
      req.body.ghlPipelineId !== undefined ? (req.body.ghlPipelineId || null) : existing.ghl_pipeline_id,
      existing.id
    );

    const updated = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(existing.id);
    res.json({ pipeline: updated });
  });

  app.delete('/api/pipelines/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Pipeline not found' });
    if (existing.is_default) {
      return res.status(400).json({ error: 'Cannot delete the default Short-Sale Pipeline.' });
    }
    const propCount = db.prepare('SELECT COUNT(*) AS cnt FROM properties WHERE pipeline_id = ?').get(existing.id).cnt;
    if (propCount > 0) {
      return res.status(400).json({ error: `Cannot delete pipeline with ${propCount} existing property deal(s). Move or remove those properties first.` });
    }
    db.prepare('DELETE FROM pipelines WHERE id = ?').run(existing.id);
    res.json({ deleted: true });
  });

  app.post('/api/pipelines/:id/stages', requireAuth, (req, res) => {
    const pipeline = db.prepare('SELECT * FROM pipelines WHERE id = ?').get(req.params.id);
    if (!pipeline) return res.status(404).json({ error: 'Pipeline not found' });

    const { name, description = '', checklistItems = [], applyToExistingDeals = false } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Stage name is required.' });
    }

    const cleanName = String(name).trim();
    const maxSort = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM pipeline_stages WHERE pipeline_id = ?').get(pipeline.id).m;
    const nextSort = maxSort + 1;
    const stageSlug = `${pipeline.id}-${slugify(cleanName)}-${crypto.randomUUID().slice(0, 4)}`;

    const info = db.prepare(`
      INSERT INTO pipeline_stages (pipeline_id, slug, name, description, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `).run(pipeline.id, stageSlug, cleanName, String(description).trim(), nextSort);

    const stageId = Number(info.lastInsertRowid);
    const now = new Date().toISOString();
    const createdItems = [];

    if (Array.isArray(checklistItems)) {
      const insertTpl = db.prepare(`
        INSERT INTO stage_template_items (id, stage_id, title, sort_order, is_active, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?)
      `);
      checklistItems.forEach((itemTitle, idx) => {
        const cleanTitle = String(itemTitle || '').trim();
        if (cleanTitle) {
          const tplId = uid(`tpl-s${stageId}`);
          insertTpl.run(tplId, stageId, cleanTitle, idx + 1, now, now);
          createdItems.push({ id: tplId, title: cleanTitle, sort_order: idx + 1 });
        }
      });
    }

    if (applyToExistingDeals && createdItems.length > 0) {
      const existingDeals = db.prepare('SELECT id FROM properties WHERE pipeline_id = ?').all(pipeline.id);
      const insertChk = db.prepare(`
        INSERT INTO property_checklist_items (
          id, property_id, stage_id, template_item_id, title, is_custom,
          is_completed, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
      `);
      for (const deal of existingDeals) {
        for (const item of createdItems) {
          insertChk.run(uid(`chk-${deal.id}`), deal.id, stageId, item.id, item.title, item.sort_order, now, now);
        }
      }
    }

    const stage = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(stageId);
    res.status(201).json({ stage, templateItems: createdItems });
  });

  app.patch('/api/stages/:stageId', requireAuth, (req, res) => {
    const stageId = Number(req.params.stageId);
    const existing = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(stageId);
    if (!existing) return res.status(404).json({ error: 'Stage not found' });

    const nextName = req.body.name !== undefined ? String(req.body.name).trim() : existing.name;
    if (!nextName) return res.status(400).json({ error: 'Stage name cannot be empty' });

    db.prepare(`
      UPDATE pipeline_stages SET name = ?, description = ?, sort_order = ?, ghl_stage_id = ? WHERE id = ?
    `).run(
      nextName,
      req.body.description !== undefined ? String(req.body.description).trim() : existing.description,
      req.body.sortOrder !== undefined ? Number(req.body.sortOrder) : existing.sort_order,
      req.body.ghlStageId !== undefined ? (req.body.ghlStageId || null) : existing.ghl_stage_id,
      stageId
    );

    const updated = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(stageId);
    res.json({ stage: updated });
  });

  app.delete('/api/stages/:stageId', requireAuth, (req, res) => {
    const stageId = Number(req.params.stageId);
    const existing = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(stageId);
    if (!existing) return res.status(404).json({ error: 'Stage not found' });

    const stageCountInPipeline = db.prepare('SELECT COUNT(*) AS cnt FROM pipeline_stages WHERE pipeline_id = ?').get(existing.pipeline_id).cnt;
    if (stageCountInPipeline <= 1) {
      return res.status(400).json({ error: 'A pipeline must have at least one stage.' });
    }

    const propsInStage = db.prepare('SELECT COUNT(*) AS cnt FROM properties WHERE current_stage_id = ?').get(stageId).cnt;
    if (propsInStage > 0) {
      return res.status(400).json({ error: `Cannot delete stage while ${propsInStage} property deal(s) are currently in this stage.` });
    }

    db.prepare('DELETE FROM pipeline_stages WHERE id = ?').run(stageId);
    res.json({ deleted: true });
  });

  // Dashboard Summary
  app.get('/api/dashboard', requireAuth, (req, res) => {
    const pipelineId = req.query.pipelineId || 'pip-short-sale';
    const stages = db.prepare('SELECT * FROM pipeline_stages WHERE pipeline_id = ? ORDER BY sort_order ASC, id ASC').all(pipelineId);
    const properties = db.prepare(`
      SELECT p.*, tm.name AS assigned_member_name, tm.avatar_color AS assigned_member_color
      FROM properties p
      LEFT JOIN team_members tm ON tm.id = p.assigned_member_id
      ORDER BY p.updated_at DESC
    `).all();

    const checklistItems = db.prepare(`
      SELECT c.*, p.address AS property_address, p.status AS property_status,
             ps.name AS stage_name, tm.name AS assigned_to_name, tm.role AS assigned_to_role
      FROM property_checklist_items c
      JOIN properties p ON p.id = c.property_id
      JOIN pipeline_stages ps ON ps.id = c.stage_id
      LEFT JOIN team_members tm ON tm.id = c.assigned_to_id
      WHERE p.status = 'active'
    `).all();

    const reminders = db.prepare(`
      SELECT r.*, p.address AS property_address, p.current_stage_id,
             ps.name AS stage_name, tm.name AS assigned_to_name
      FROM follow_up_reminders r
      JOIN properties p ON p.id = r.property_id
      LEFT JOIN pipeline_stages ps ON ps.id = r.stage_id
      LEFT JOIN team_members tm ON tm.id = r.assigned_to_id
      WHERE r.status = 'pending'
      ORDER BY r.due_at ASC
    `).all();

    const stageCounts = stages.map((st) => ({
      id: st.id,
      name: st.name,
      count: properties.filter((p) => p.current_stage_id === st.id && p.status === 'active').length,
      closedCount: properties.filter((p) => p.current_stage_id === st.id && p.status !== 'active').length
    }));

    const overdueTasks = checklistItems
      .filter((item) => !item.is_completed && isDateOverdue(item.due_date))
      .map((item) => ({
        ...item,
        daysOverdue: Math.max(1, Math.floor((Date.now() - new Date(`${item.due_date}T00:00:00`).getTime()) / 86400000))
      }))
      .sort((a, b) => b.daysOverdue - a.daysOverdue);

    const teamMembers = db.prepare(`
      SELECT id, name, role, title, email, phone, avatar_color, is_active
      FROM team_members
      ORDER BY name ASC
    `).all();

    const teamAccountability = teamMembers.map((tm) => {
      const assigned = checklistItems.filter((i) => i.assigned_to_id === tm.id);
      const completed = assigned.filter((i) => i.is_completed).length;
      const overdue = assigned.filter((i) => !i.is_completed && isDateOverdue(i.due_date)).length;
      const pending = assigned.length - completed;
      const openReminders = reminders.filter((r) => r.assigned_to_id === tm.id).length;
      return {
        ...tm,
        totalAssigned: assigned.length,
        completed,
        pending,
        overdue,
        openReminders,
        completionRate: assigned.length > 0 ? Math.round((completed / assigned.length) * 100) : 100
      };
    });

    const upcomingForeclosures = properties
      .filter((p) => p.status === 'active' && p.foreclosure_date)
      .map((p) => ({
        id: p.id,
        address: p.address,
        city: p.city,
        state: p.state,
        current_stage_id: p.current_stage_id,
        foreclosure_date: p.foreclosure_date,
        assigned_member_name: p.assigned_member_name,
        ...computeForeclosureStatus(p.foreclosure_date)
      }))
      .sort((a, b) => (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999));

    const enrichedReminders = reminders.map((r) => {
      const dueMs = new Date(r.due_at).getTime();
      const leadMs = (r.remind_before_minutes || 60) * 60 * 1000;
      const isOverdue = isTimestampOverdue(r.due_at);
      const isDueSoon = !isOverdue && (dueMs - Date.now() <= leadMs);
      return {
        ...r,
        isOverdue,
        isDueSoon
      };
    });

    const dealsNeedingAttention = properties
      .filter((p) => p.status === 'active')
      .map((p) => {
        const fc = computeForeclosureStatus(p.foreclosure_date);
        const propOverdueTasks = overdueTasks.filter((t) => t.property_id === p.id).length;
        const propOverdueReminders = enrichedReminders.filter((r) => r.property_id === p.id && r.isOverdue).length;
        const reasons = [];
        if (fc.alertLevel === 'overdue' || fc.alertLevel === 'critical' || fc.alertLevel === 'warning') {
          reasons.push(`Foreclosure: ${fc.label}`);
        }
        if (propOverdueTasks > 0) reasons.push(`${propOverdueTasks} overdue checklist task(s)`);
        if (propOverdueReminders > 0) reasons.push(`${propOverdueReminders} overdue follow-up(s)`);
        return {
          id: p.id,
          address: p.address,
          city: p.city,
          state: p.state,
          current_stage_id: p.current_stage_id,
          stage_name: stages.find((s) => s.id === p.current_stage_id)?.name || '',
          assigned_member_name: p.assigned_member_name,
          foreclosure: fc,
          overdueTasksCount: propOverdueTasks,
          overdueRemindersCount: propOverdueReminders,
          reasons
        };
      })
      .filter((d) => d.reasons.length > 0);

    const contactsCount = db.prepare('SELECT COUNT(*) AS cnt FROM contacts').get().cnt;
    const formSubmissionsCount = db.prepare('SELECT COUNT(*) AS cnt FROM form_submissions').get().cnt;
    const pendingSignaturesCount = db.prepare("SELECT COUNT(*) AS cnt FROM signature_requests WHERE status IN ('pending', 'sent', 'viewed')").get().cnt;
    const unreadNotificationsCount = db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE is_read = 0').get().cnt;

    res.json({
      summary: {
        activeProperties: properties.filter((p) => p.status === 'active' && p.current_stage_id < 12).length,
        closedProperties: properties.filter((p) => p.current_stage_id === 12 || p.status === 'closed').length,
        totalOverdueTasks: overdueTasks.length,
        dealsNeedingAttentionCount: dealsNeedingAttention.length,
        pendingRemindersCount: enrichedReminders.length,
        overdueRemindersCount: enrichedReminders.filter((r) => r.isOverdue).length,
        dueSoonRemindersCount: enrichedReminders.filter((r) => r.isDueSoon).length,
        criticalForeclosuresCount: upcomingForeclosures.filter((f) => f.alertLevel === 'critical' || f.alertLevel === 'overdue').length,
        contactsCount,
        formSubmissionsCount,
        pendingSignaturesCount,
        unreadNotificationsCount
      },
      stageCounts,
      dealsNeedingAttention,
      overdueTasks,
      teamAccountability,
      upcomingForeclosures,
      pendingReminders: enrichedReminders
    });
  });

  // Pipeline CSV Export
  app.get('/api/export/pipeline.csv', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT p.*, tm.name AS assigned_member_name, ps.name AS stage_name
      FROM properties p
      LEFT JOIN team_members tm ON tm.id = p.assigned_member_id
      JOIN pipeline_stages ps ON ps.id = p.current_stage_id
      ORDER BY p.current_stage_id ASC, p.updated_at DESC
    `).all();
    const allChecklist = db.prepare('SELECT property_id, stage_id, is_completed FROM property_checklist_items').all();

    const headers = [
      'Property ID', 'Address', 'City', 'State', 'ZIP', 'Stage #', 'Stage Name',
      'Status', 'Seller Name', 'Seller Phone', 'Referral Source', 'Lender',
      'Lender Rep', 'Foreclosure Date', 'Assigned Owner', 'Stage Checklist Progress', 'Updated At'
    ];
    const lines = [headers.map(csvEscape).join(',')];

    for (const p of rows) {
      const stageItems = allChecklist.filter((c) => c.property_id === p.id && c.stage_id === p.current_stage_id);
      const completed = stageItems.filter((c) => c.is_completed).length;
      lines.push([
        p.id, p.address, p.city, p.state, p.zip, p.current_stage_id, p.stage_name,
        p.status, p.seller_name, p.seller_phone, p.referral_source, p.lender_name,
        p.lender_rep_name, p.foreclosure_date || '', p.assigned_member_name || 'Unassigned',
        `${completed} of ${stageItems.length}`, p.updated_at
      ].map(csvEscape).join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="proaction-short-sale-pipeline.csv"');
    res.send(lines.join('\r\n'));
  });

  // Standard Stage Checklist Templates
  app.get('/api/templates', requireAuth, (req, res) => {
    const { pipelineId } = req.query;
    const stages = pipelineId
      ? db.prepare('SELECT * FROM pipeline_stages WHERE pipeline_id = ? ORDER BY sort_order ASC, id ASC').all(pipelineId)
      : db.prepare('SELECT * FROM pipeline_stages ORDER BY pipeline_id ASC, sort_order ASC, id ASC').all();
    const items = db.prepare(`
      SELECT t.*, tm.name AS default_assignee_name
      FROM stage_template_items t
      LEFT JOIN team_members tm ON tm.id = t.default_assignee_id
      WHERE t.is_active = 1
      ORDER BY t.stage_id ASC, t.sort_order ASC
    `).all();

    const result = stages.map((st) => ({
      ...st,
      items: items.filter((i) => i.stage_id === st.id)
    }));
    res.json({ stages: result });
  });

  app.post('/api/templates/:stageId/items', requireAuth, (req, res) => {
    const stageId = Number(req.params.stageId);
    const stage = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(stageId);
    if (!stage) return res.status(404).json({ error: 'Stage not found' });

    const { title, defaultAssigneeId = null, defaultDueOffsetDays = null, applyToExistingDeals = false, propertyIds = null } = req.body;
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Checklist item title is required' });
    }

    const now = new Date().toISOString();
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM stage_template_items WHERE stage_id = ? AND is_active = 1').get(stageId).m;
    const newTplId = uid(`tpl-s${stageId}`);
    const cleanTitle = String(title).trim();

    db.prepare(`
      INSERT INTO stage_template_items (id, stage_id, title, sort_order, default_assignee_id, default_due_offset_days, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(newTplId, stageId, cleanTitle, maxOrder + 1, defaultAssigneeId || null, defaultDueOffsetDays ?? null, now, now);

    let updatedDealsCount = 0;
    if (applyToExistingDeals) {
      const targetDeals = Array.isArray(propertyIds) && propertyIds.length > 0
        ? db.prepare(`SELECT id FROM properties WHERE id IN (${propertyIds.map(() => '?').join(',')})`).all(...propertyIds)
        : db.prepare("SELECT id FROM properties WHERE status = 'active' AND pipeline_id = ?").all(stage.pipeline_id);

      const insertPropItem = db.prepare(`
        INSERT INTO property_checklist_items (
          id, property_id, stage_id, template_item_id, title, is_custom,
          is_completed, assigned_to_id, due_date, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)
      `);

      for (const deal of targetDeals) {
        const propMax = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM property_checklist_items WHERE property_id = ? AND stage_id = ?').get(deal.id, stageId).m;
        let dueDate = null;
        if (defaultDueOffsetDays !== null && defaultDueOffsetDays !== undefined && defaultDueOffsetDays !== '') {
          const d = new Date();
          d.setDate(d.getDate() + Number(defaultDueOffsetDays));
          dueDate = d.toISOString().slice(0, 10);
        }
        insertPropItem.run(
          uid(`chk-${deal.id}`),
          deal.id,
          stageId,
          newTplId,
          cleanTitle,
          defaultAssigneeId || null,
          dueDate,
          propMax + 1,
          now,
          now
        );
        updatedDealsCount += 1;
      }
    }

    const created = db.prepare('SELECT * FROM stage_template_items WHERE id = ?').get(newTplId);
    res.status(201).json({ item: created, updatedDealsCount });
  });

  app.put('/api/templates/items/:itemId', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM stage_template_items WHERE id = ? AND is_active = 1').get(req.params.itemId);
    if (!existing) return res.status(404).json({ error: 'Template item not found' });

    const {
      title = existing.title,
      defaultAssigneeId = existing.default_assignee_id,
      defaultDueOffsetDays = existing.default_due_offset_days,
      sortOrder = existing.sort_order,
      applyToExistingDeals = false
    } = req.body;

    const cleanTitle = String(title).trim();
    if (!cleanTitle) return res.status(400).json({ error: 'Title cannot be empty' });

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE stage_template_items
      SET title = ?, default_assignee_id = ?, default_due_offset_days = ?, sort_order = ?, updated_at = ?
      WHERE id = ?
    `).run(cleanTitle, defaultAssigneeId || null, defaultDueOffsetDays ?? null, Number(sortOrder), now, existing.id);

    let updatedDealsCount = 0;
    if (applyToExistingDeals) {
      const info = db.prepare(`
        UPDATE property_checklist_items
        SET title = ?, updated_at = ?
        WHERE template_item_id = ? AND is_completed = 0
      `).run(cleanTitle, now, existing.id);
      updatedDealsCount = info.changes;
    }

    const updated = db.prepare('SELECT * FROM stage_template_items WHERE id = ?').get(existing.id);
    res.json({ item: updated, updatedDealsCount });
  });

  app.delete('/api/templates/items/:itemId', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM stage_template_items WHERE id = ? AND is_active = 1').get(req.params.itemId);
    if (!existing) return res.status(404).json({ error: 'Template item not found' });

    const applyToExistingDeals = req.query.applyToExistingDeals === 'true' || req.body?.applyToExistingDeals === true;
    const now = new Date().toISOString();

    db.prepare('UPDATE stage_template_items SET is_active = 0, updated_at = ? WHERE id = ?').run(now, existing.id);

    let removedFromDealsCount = 0;
    if (applyToExistingDeals) {
      const info = db.prepare(`
        DELETE FROM property_checklist_items
        WHERE template_item_id = ? AND is_completed = 0
      `).run(existing.id);
      removedFromDealsCount = info.changes;
    }

    res.json({ deleted: true, removedFromDealsCount });
  });

  app.post('/api/templates/:stageId/sync-existing', requireAuth, (req, res) => {
    const stageId = Number(req.params.stageId);
    const stage = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(stageId);
    if (!stage) return res.status(404).json({ error: 'Stage not found' });

    const { propertyIds = null } = req.body || {};
    const templateItems = db.prepare(`
      SELECT * FROM stage_template_items WHERE stage_id = ? AND is_active = 1 ORDER BY sort_order ASC
    `).all(stageId);

    const targetDeals = Array.isArray(propertyIds) && propertyIds.length > 0
      ? db.prepare(`SELECT id FROM properties WHERE id IN (${propertyIds.map(() => '?').join(',')})`).all(...propertyIds)
      : db.prepare("SELECT id FROM properties WHERE status = 'active' AND pipeline_id = ?").all(stage.pipeline_id);

    const now = new Date().toISOString();
    let addedItems = 0;

    for (const deal of targetDeals) {
      const existingTplIds = new Set(
        db.prepare('SELECT template_item_id FROM property_checklist_items WHERE property_id = ? AND stage_id = ? AND template_item_id IS NOT NULL')
          .all(deal.id, stageId)
          .map((r) => r.template_item_id)
      );

      for (const tpl of templateItems) {
        if (!existingTplIds.has(tpl.id)) {
          const propMax = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM property_checklist_items WHERE property_id = ? AND stage_id = ?').get(deal.id, stageId).m;
          db.prepare(`
            INSERT INTO property_checklist_items (
              id, property_id, stage_id, template_item_id, title, is_custom,
              is_completed, assigned_to_id, due_date, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, ?, ?)
          `).run(uid(`chk-${deal.id}`), deal.id, stageId, tpl.id, tpl.title, tpl.default_assignee_id || null, propMax + 1, now, now);
          addedItems += 1;
        }
      }
    }

    res.json({ syncedDeals: targetDeals.length, addedItems });
  });

  // Properties List & Manual Intake
  app.get('/api/properties', requireAuth, (req, res) => {
    const { pipelineId, stageId, assignedMemberId, search, status } = req.query;
    let sql = `
      SELECT p.*, tm.name AS assigned_member_name, tm.avatar_color AS assigned_member_color,
             ps.name AS stage_name, pip.name AS pipeline_name
      FROM properties p
      LEFT JOIN team_members tm ON tm.id = p.assigned_member_id
      JOIN pipeline_stages ps ON ps.id = p.current_stage_id
      LEFT JOIN pipelines pip ON pip.id = p.pipeline_id
      WHERE 1=1
    `;
    const params = [];
    if (pipelineId) {
      sql += ' AND p.pipeline_id = ?';
      params.push(pipelineId);
    }
    if (stageId) {
      sql += ' AND p.current_stage_id = ?';
      params.push(Number(stageId));
    }
    if (assignedMemberId) {
      sql += ' AND p.assigned_member_id = ?';
      params.push(assignedMemberId);
    }
    if (status) {
      sql += ' AND p.status = ?';
      params.push(status);
    }
    if (search) {
      sql += ' AND (p.address LIKE ? OR p.city LIKE ? OR p.seller_name LIKE ? OR p.lender_name LIKE ? OR p.referral_source LIKE ?)';
      const q = `%${search}%`;
      params.push(q, q, q, q, q);
    }
    sql += ' ORDER BY p.updated_at DESC';

    const rows = db.prepare(sql).all(...params);
    const allChecklist = db.prepare('SELECT property_id, stage_id, is_completed, due_date FROM property_checklist_items').all();
    const allReminders = db.prepare("SELECT property_id, due_at FROM follow_up_reminders WHERE status = 'pending'").all();

    const enriched = rows.map((p) => {
      const items = allChecklist.filter((c) => c.property_id === p.id);
      const stageItems = items.filter((c) => c.stage_id === p.current_stage_id);
      const stageCompleted = stageItems.filter((c) => c.is_completed).length;
      const totalCompleted = items.filter((c) => c.is_completed).length;
      const overdueTasks = items.filter((c) => !c.is_completed && isDateOverdue(c.due_date)).length;
      const propReminders = allReminders.filter((r) => r.property_id === p.id);
      const overdueReminders = propReminders.filter((r) => isTimestampOverdue(r.due_at)).length;
      const foreclosure = computeForeclosureStatus(p.foreclosure_date);

      return {
        ...p,
        foreclosure,
        currentStageProgress: {
          completed: stageCompleted,
          total: stageItems.length,
          percent: stageItems.length > 0 ? Math.round((stageCompleted / stageItems.length) * 100) : 0,
          label: `${stageCompleted} of ${stageItems.length} items completed`
        },
        overallProgress: {
          completed: totalCompleted,
          total: items.length,
          percent: items.length > 0 ? Math.round((totalCompleted / items.length) * 100) : 0
        },
        overdueTasksCount: overdueTasks,
        pendingRemindersCount: propReminders.length,
        overdueRemindersCount: overdueReminders
      };
    });

    res.json({ properties: enriched });
  });

  app.post('/api/properties', requireAuth, (req, res) => {
    if (!req.body.address || !String(req.body.address).trim()) {
      return res.status(400).json({ error: 'Property address is required' });
    }
    const propId = createPropertyRecord(req.body, req.body.leadOrigin || 'manual', req.currentUser);
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(propId);
    res.status(201).json({ property });
  });

  app.get('/api/properties/:id', requireAuth, (req, res) => {
    const property = db.prepare(`
      SELECT p.*, tm.name AS assigned_member_name, ps.name AS stage_name, pip.name AS pipeline_name
      FROM properties p
      LEFT JOIN team_members tm ON tm.id = p.assigned_member_id
      JOIN pipeline_stages ps ON ps.id = p.current_stage_id
      LEFT JOIN pipelines pip ON pip.id = p.pipeline_id
      WHERE p.id = ?
    `).get(req.params.id);

    if (!property) return res.status(404).json({ error: 'Property not found' });

    const stages = db.prepare('SELECT * FROM pipeline_stages WHERE pipeline_id = ? ORDER BY sort_order ASC, id ASC').all(property.pipeline_id);
    const checklistRows = db.prepare(`
      SELECT c.*, tm.name AS assigned_to_name, tm.avatar_color AS assigned_to_color
      FROM property_checklist_items c
      LEFT JOIN team_members tm ON tm.id = c.assigned_to_id
      WHERE c.property_id = ?
      ORDER BY c.stage_id ASC, c.sort_order ASC, c.created_at ASC
    `).all(property.id);

    const stagesWithChecklists = stages.map((st) => {
      const items = checklistRows
        .filter((i) => i.stage_id === st.id)
        .map((i) => ({
          ...i,
          isOverdue: !i.is_completed && isDateOverdue(i.due_date)
        }));
      const completed = items.filter((i) => i.is_completed).length;
      const overdue = items.filter((i) => i.isOverdue).length;
      return {
        ...st,
        progress: {
          completed,
          total: items.length,
          overdue,
          percent: items.length > 0 ? Math.round((completed / items.length) * 100) : 0,
          label: `${completed} of ${items.length} items completed`
        },
        items
      };
    });

    const rawDocs = db.prepare(`
      SELECT d.*, ps.name AS stage_name
      FROM property_documents d
      LEFT JOIN pipeline_stages ps ON ps.id = d.stage_id
      WHERE d.property_id = ?
      ORDER BY d.created_at DESC
    `).all(property.id);

    const documents = rawDocs.map((doc) => {
      const permitted = canAccessDocument(req.currentUser.role, doc.access_level);
      return {
        ...doc,
        canAccess: permitted,
        downloadUrl: permitted ? `/api/documents/${doc.id}/download` : null
      };
    });

    const activities = db.prepare(`
      SELECT a.*, ps.name AS stage_name
      FROM property_activities a
      LEFT JOIN pipeline_stages ps ON ps.id = a.stage_id
      WHERE a.property_id = ?
      ORDER BY a.created_at DESC
    `).all(property.id);

    const reminders = db.prepare(`
      SELECT r.*, tm.name AS assigned_to_name, ps.name AS stage_name
      FROM follow_up_reminders r
      LEFT JOIN team_members tm ON tm.id = r.assigned_to_id
      LEFT JOIN pipeline_stages ps ON ps.id = r.stage_id
      WHERE r.property_id = ?
      ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.due_at ASC
    `).all(property.id).map((r) => ({
      ...r,
      isOverdue: r.status === 'pending' && isTimestampOverdue(r.due_at)
    }));

    const postponements = db.prepare(`
      SELECT * FROM foreclosure_postponements
      WHERE property_id = ?
      ORDER BY created_at DESC
    `).all(property.id);

    const contacts = db.prepare(`
      SELECT c.*, oc.relationship_role, oc.relationship_role AS role_in_deal, oc.is_primary
      FROM opportunity_contacts oc
      JOIN contacts c ON c.id = oc.contact_id
      WHERE oc.property_id = ?
      ORDER BY oc.is_primary DESC, c.full_name ASC
    `).all(property.id);

    const formSubmissions = db.prepare(`
      SELECT fs.*, c.full_name AS contact_name
      FROM form_submissions fs
      LEFT JOIN contacts c ON c.id = fs.contact_id
      WHERE fs.property_id = ?
      ORDER BY fs.created_at DESC
    `).all(property.id).map((s) => {
      const payload = JSON.parse(s.payload_json || '{}');
      const attachments = JSON.parse(s.attachments_json || '[]');
      return {
        ...s,
        payload,
        attachments,
        data: payload,
        files: attachments
      };
    });

    const signatureRequests = db.prepare(`
      SELECT sr.*, c.full_name AS contact_name
      FROM signature_requests sr
      LEFT JOIN contacts c ON c.id = sr.contact_id
      WHERE sr.property_id = ?
      ORDER BY sr.created_at DESC
    `).all(property.id);

    const auditLogs = db.prepare(`
      SELECT * FROM entity_audit_logs
      WHERE entity_type = 'property' AND entity_id = ?
      ORDER BY created_at DESC
      LIMIT 100
    `).all(property.id);

    res.json({
      property: {
        ...property,
        foreclosure: computeForeclosureStatus(property.foreclosure_date)
      },
      stages: stagesWithChecklists,
      documents,
      activities,
      reminders,
      postponements,
      contacts,
      formSubmissions,
      signatureRequests,
      auditLogs
    });
  });

  app.patch('/api/properties/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Property not found' });

    const fields = {
      address: req.body.address ?? existing.address,
      city: req.body.city ?? existing.city,
      state: req.body.state ?? existing.state,
      zip: req.body.zip ?? existing.zip,
      parcel_id: req.body.parcelId ?? existing.parcel_id,
      estimated_value: req.body.estimatedValue !== undefined ? (req.body.estimatedValue === '' || req.body.estimatedValue === null ? null : Number(req.body.estimatedValue)) : existing.estimated_value,
      estimated_repairs: req.body.estimatedRepairs !== undefined ? (req.body.estimatedRepairs === '' || req.body.estimatedRepairs === null ? null : Number(req.body.estimatedRepairs)) : existing.estimated_repairs,
      mortgage_balance: req.body.mortgageBalance !== undefined ? (req.body.mortgageBalance === '' || req.body.mortgageBalance === null ? null : Number(req.body.mortgageBalance)) : existing.mortgage_balance,
      lender_name: req.body.lenderName ?? existing.lender_name,
      lender_rep_name: req.body.lenderRepName ?? existing.lender_rep_name,
      lender_rep_contact: req.body.lenderRepContact ?? existing.lender_rep_contact,
      loan_number: req.body.loanNumber ?? existing.loan_number,
      seller_name: req.body.sellerName ?? existing.seller_name,
      seller_phone: req.body.sellerPhone ?? existing.seller_phone,
      seller_email: req.body.sellerEmail ?? existing.seller_email,
      referral_source: req.body.referralSource ?? existing.referral_source,
      assigned_member_id: req.body.assignedMemberId !== undefined ? (req.body.assignedMemberId || null) : existing.assigned_member_id,
      foreclosure_date: req.body.foreclosureDate !== undefined ? (req.body.foreclosureDate || null) : existing.foreclosure_date,
      foreclosure_notes: req.body.foreclosureNotes ?? existing.foreclosure_notes,
      expected_closing_date: req.body.expectedClosingDate !== undefined ? (req.body.expectedClosingDate || null) : existing.expected_closing_date,
      primary_contact_id: req.body.primaryContactId !== undefined ? (req.body.primaryContactId || null) : existing.primary_contact_id,
      approval_expiration_date: req.body.approvalExpirationDate !== undefined ? (req.body.approvalExpirationDate || null) : existing.approval_expiration_date,
      mls_number: req.body.mlsNumber ?? existing.mls_number,
      title_company: req.body.titleCompany ?? existing.title_company,
      status: req.body.status ?? existing.status,
      ghl_opportunity_id: req.body.ghlOpportunityId !== undefined ? (req.body.ghlOpportunityId || null) : existing.ghl_opportunity_id,
      ghl_contact_id: req.body.ghlContactId !== undefined ? (req.body.ghlContactId || null) : existing.ghl_contact_id
    };

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE properties SET
        address = ?, city = ?, state = ?, zip = ?, parcel_id = ?,
        estimated_value = ?, estimated_repairs = ?, mortgage_balance = ?,
        lender_name = ?, lender_rep_name = ?, lender_rep_contact = ?, loan_number = ?,
        seller_name = ?, seller_phone = ?, seller_email = ?, referral_source = ?,
        assigned_member_id = ?, foreclosure_date = ?, foreclosure_notes = ?,
        expected_closing_date = ?, primary_contact_id = ?,
        approval_expiration_date = ?, mls_number = ?, title_company = ?, status = ?,
        ghl_opportunity_id = ?, ghl_contact_id = ?, updated_at = ?
      WHERE id = ?
    `).run(
      fields.address, fields.city, fields.state, fields.zip, fields.parcel_id,
      fields.estimated_value, fields.estimated_repairs, fields.mortgage_balance,
      fields.lender_name, fields.lender_rep_name, fields.lender_rep_contact, fields.loan_number,
      fields.seller_name, fields.seller_phone, fields.seller_email, fields.referral_source,
      fields.assigned_member_id, fields.foreclosure_date, fields.foreclosure_notes,
      fields.expected_closing_date, fields.primary_contact_id,
      fields.approval_expiration_date, fields.mls_number, fields.title_company, fields.status,
      fields.ghl_opportunity_id, fields.ghl_contact_id, now, existing.id
    );

    if (fields.primary_contact_id && crmHelpers) {
      crmHelpers.linkContactToProperty(existing.id, fields.primary_contact_id, 'Primary Contact', true);
    }

    if (crmHelpers) {
      crmHelpers.recordEntityDiffs({
        entityType: 'property',
        entityId: existing.id,
        oldObj: existing,
        newObj: fields,
        fieldMap: {
          address: 'Street Address',
          city: 'City',
          state: 'State',
          zip: 'ZIP Code',
          parcel_id: 'Parcel ID',
          estimated_value: 'Estimated Value',
          estimated_repairs: 'Estimated Repairs',
          mortgage_balance: 'Mortgage Balance',
          lender_name: 'Lender Name',
          lender_rep_name: 'Lender Rep',
          loan_number: 'Loan Number',
          seller_name: 'Seller Name',
          seller_phone: 'Seller Phone',
          seller_email: 'Seller Email',
          assigned_member_id: 'Assigned Owner',
          foreclosure_date: 'Foreclosure Date',
          expected_closing_date: 'Expected Closing Date',
          primary_contact_id: 'Primary Contact',
          approval_expiration_date: 'Approval Expiration',
          mls_number: 'MLS Number',
          title_company: 'Title Company',
          status: 'Status'
        },
        actor: req.currentUser
      });
    }

    if (fields.foreclosure_date !== existing.foreclosure_date) {
      logActivity(existing.id, {
        activityType: 'foreclosure_updated',
        title: 'Foreclosure date updated',
        body: `Changed from ${existing.foreclosure_date || 'Unset'} to ${fields.foreclosure_date || 'Unset'}.`,
        stageId: existing.current_stage_id,
        author: req.currentUser
      });
    } else {
      logActivity(existing.id, {
        activityType: 'property_updated',
        title: 'Property file details updated',
        body: 'Updated property, seller, closing, or lender metadata.',
        stageId: existing.current_stage_id,
        author: req.currentUser
      });
    }

    const updated = db.prepare('SELECT * FROM properties WHERE id = ?').get(existing.id);
    res.json({ property: updated });
  });

  app.delete('/api/properties/:id', requireAuth, requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Property not found' });

    const propUploadDir = path.join(uploadDir, existing.id);
    if (fs.existsSync(propUploadDir)) {
      fs.rmSync(propUploadDir, { recursive: true, force: true });
    }
    db.prepare('DELETE FROM properties WHERE id = ?').run(existing.id);
    res.json({ deleted: true });
  });

  app.post('/api/properties/:id/move-stage', requireAuth, async (req, res) => {
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    const targetStageId = Number(req.body.targetStageId);
    const targetStage = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(targetStageId);
    if (!targetStage) return res.status(400).json({ error: 'Invalid target stage' });

    const previousStage = db.prepare('SELECT * FROM pipeline_stages WHERE id = ?').get(property.current_stage_id);
    const now = new Date().toISOString();

    db.prepare('UPDATE properties SET pipeline_id = ?, current_stage_id = ?, updated_at = ? WHERE id = ?')
      .run(targetStage.pipeline_id, targetStageId, now, property.id);

    logActivity(property.id, {
      activityType: 'stage_moved',
      title: `Moved from Stage ${previousStage?.id}: ${previousStage?.name} → Stage ${targetStage.id}: ${targetStage.name}`,
      body: req.body.reason ? `Note: ${req.body.reason}` : 'Manual stage movement (all checklist items preserved).',
      stageId: targetStageId,
      metadata: { fromStageId: previousStage?.id, toStageId: targetStage.id },
      author: req.currentUser
    });

    const ghlSync = await syncPropertyStageToGhl(db, property, targetStage);
    const updated = db.prepare('SELECT * FROM properties WHERE id = ?').get(property.id);
    res.json({ property: updated, ghlSync });
  });

  // Property Checklist CRUD & Reorder
  app.post('/api/properties/:id/checklists', requireAuth, (req, res) => {
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    const stageId = Number(req.body.stageId || property.current_stage_id);
    const title = String(req.body.title || '').trim();
    if (!title) return res.status(400).json({ error: 'Checklist item title is required' });

    const now = new Date().toISOString();
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM property_checklist_items WHERE property_id = ? AND stage_id = ?').get(property.id, stageId).m;
    const itemId = uid(`chk-${property.id}`);

    db.prepare(`
      INSERT INTO property_checklist_items (
        id, property_id, stage_id, template_item_id, title, is_custom,
        is_completed, assigned_to_id, due_date, notes, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, ?, 1, 0, ?, ?, ?, ?, ?, ?)
    `).run(
      itemId,
      property.id,
      stageId,
      title,
      req.body.assignedToId || null,
      req.body.dueDate || null,
      req.body.notes || '',
      maxOrder + 1,
      now,
      now
    );

    db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, property.id);
    logActivity(property.id, {
      activityType: 'checklist_added',
      title: `Added custom checklist item (Stage ${stageId})`,
      body: title,
      stageId,
      author: req.currentUser
    });

    const created = db.prepare(`
      SELECT c.*, tm.name AS assigned_to_name
      FROM property_checklist_items c
      LEFT JOIN team_members tm ON tm.id = c.assigned_to_id
      WHERE c.id = ?
    `).get(itemId);
    res.status(201).json({ item: created });
  });

  app.post('/api/properties/:id/checklists/reorder', requireAuth, (req, res) => {
    const { orderedIds } = req.body || {};
    if (!Array.isArray(orderedIds)) return res.status(400).json({ error: 'orderedIds array required' });
    const stmt = db.prepare('UPDATE property_checklist_items SET sort_order = ? WHERE id = ? AND property_id = ?');
    orderedIds.forEach((id, idx) => stmt.run(idx + 1, id, req.params.id));
    res.json({ ok: true });
  });

  app.patch('/api/properties/:id/checklists/:itemId', requireAuth, (req, res) => {
    const item = db.prepare('SELECT * FROM property_checklist_items WHERE id = ? AND property_id = ?').get(req.params.itemId, req.params.id);
    if (!item) return res.status(404).json({ error: 'Checklist item not found' });

    const now = new Date().toISOString();
    let isCompleted = item.is_completed;
    let completedById = item.completed_by_id;
    let completedByName = item.completed_by_name;
    let completedAt = item.completed_at;

    if (typeof req.body.isCompleted === 'boolean') {
      isCompleted = req.body.isCompleted ? 1 : 0;
      if (isCompleted && !item.is_completed) {
        completedById = req.currentUser.id;
        completedByName = req.currentUser.name;
        completedAt = now;
        logActivity(req.params.id, {
          activityType: 'checklist_completed',
          title: `Completed: ${req.body.title ?? item.title}`,
          body: `Stage ${item.stage_id} task checked off by ${req.currentUser.name}.`,
          stageId: item.stage_id,
          author: req.currentUser
        });
      } else if (!isCompleted && item.is_completed) {
        completedById = null;
        completedByName = null;
        completedAt = null;
        logActivity(req.params.id, {
          activityType: 'checklist_reopened',
          title: `Reopened: ${req.body.title ?? item.title}`,
          body: `Stage ${item.stage_id} task unchecked by ${req.currentUser.name}.`,
          stageId: item.stage_id,
          author: req.currentUser
        });
      }
    }

    const nextTitle = req.body.title !== undefined ? String(req.body.title).trim() : item.title;
    if (!nextTitle) return res.status(400).json({ error: 'Checklist item title cannot be empty' });

    const nextAssignee = req.body.assignedToId !== undefined ? (req.body.assignedToId || null) : item.assigned_to_id;
    const nextDueDate = req.body.dueDate !== undefined ? (req.body.dueDate || null) : item.due_date;
    const nextNotes = req.body.notes !== undefined ? req.body.notes : item.notes;

    db.prepare(`
      UPDATE property_checklist_items
      SET title = ?, is_completed = ?, completed_by_id = ?, completed_by_name = ?, completed_at = ?,
          assigned_to_id = ?, due_date = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(nextTitle, isCompleted, completedById, completedByName, completedAt, nextAssignee, nextDueDate, nextNotes, now, item.id);

    db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, req.params.id);

    if (nextAssignee && nextAssignee !== item.assigned_to_id) {
      const propRow = db.prepare('SELECT address FROM properties WHERE id = ?').get(req.params.id);
      createNotification(db, {
        recipientUserId: nextAssignee,
        eventType: 'task_assigned',
        title: `Task Assigned: ${nextTitle}`,
        message: `${propRow ? propRow.address : 'Property'} — assigned by ${req.currentUser.name}${nextDueDate ? ` (Due ${nextDueDate})` : ''}`,
        entityType: 'property',
        entityId: req.params.id
      });
    }

    const updated = db.prepare(`
      SELECT c.*, tm.name AS assigned_to_name
      FROM property_checklist_items c
      LEFT JOIN team_members tm ON tm.id = c.assigned_to_id
      WHERE c.id = ?
    `).get(item.id);
    res.json({ item: { ...updated, isOverdue: !updated.is_completed && isDateOverdue(updated.due_date) } });
  });

  app.delete('/api/properties/:id/checklists/:itemId', requireAuth, (req, res) => {
    const item = db.prepare('SELECT * FROM property_checklist_items WHERE id = ? AND property_id = ?').get(req.params.itemId, req.params.id);
    if (!item) return res.status(404).json({ error: 'Checklist item not found' });

    db.prepare('DELETE FROM property_checklist_items WHERE id = ?').run(item.id);
    db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), req.params.id);

    logActivity(req.params.id, {
      activityType: 'checklist_removed',
      title: `Removed checklist item (Stage ${item.stage_id})`,
      body: item.title,
      stageId: item.stage_id,
      author: req.currentUser
    });

    res.json({ deleted: true });
  });

  // Documents & Photos with Role-Based Access Restrictions
  app.post('/api/properties/:id/documents', requireAuth, upload.single('file'), (req, res) => {
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });
    if (!req.file) return res.status(400).json({ error: 'File upload is required' });

    const docId = uid('doc');
    const now = new Date().toISOString();
    const category = req.body.category || 'Other';
    const title = String(req.body.title || req.file.originalname).trim();
    const stageId = req.body.stageId ? Number(req.body.stageId) : property.current_stage_id;
    const accessLevel = req.body.accessLevel || 'all';
    const docStatus = DOCUMENT_STATUSES.includes(req.body.status) ? req.body.status : 'Approved';
    const contactId = req.body.contactId || property.primary_contact_id || null;
    const notes = req.body.notes || '';

    db.prepare(`
      INSERT INTO property_documents (
        id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
        category, title, original_filename, stored_filename,
        mime_type, size_bytes, access_level, uploaded_by_id, uploaded_by_name, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId,
      property.id,
      contactId,
      stageId,
      docId,
      docStatus,
      category,
      title,
      req.file.originalname,
      req.file.filename,
      req.file.mimetype || 'application/octet-stream',
      req.file.size,
      accessLevel,
      req.currentUser.id,
      req.currentUser.name,
      notes,
      now
    );

    db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(now, property.id);

    logActivity(property.id, {
      activityType: 'document_uploaded',
      title: `Uploaded document: ${title}`,
      body: `Category: ${category} | Status: ${docStatus} | Access: ${accessLevel} | File: ${req.file.originalname}`,
      stageId,
      author: req.currentUser
    });

    const created = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(docId);
    res.status(201).json({
      document: {
        ...created,
        canAccess: canAccessDocument(req.currentUser.role, created.access_level),
        downloadUrl: `/api/documents/${created.id}/download`
      }
    });
  });

  app.get('/api/documents/:docId/download', requireAuth, (req, res) => {
    const doc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (!canAccessDocument(req.currentUser.role, doc.access_level)) {
      return res.status(403).json({
        error: `Access restricted: requires ${doc.access_level} permissions (your role: ${req.currentUser.role})`
      });
    }

    const filePath = resolveDocDiskPath(uploadDir, doc);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Stored file missing on disk' });
    }

    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${doc.original_filename.replace(/"/g, '')}"`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.patch('/api/documents/:docId', requireAuth, (req, res) => {
    const doc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (!canAccessDocument(req.currentUser.role, doc.access_level) && req.currentUser.role !== 'Admin') {
      return res.status(403).json({ error: 'Insufficient permission to modify this document' });
    }

    const nextStatus = req.body.status && DOCUMENT_STATUSES.includes(req.body.status) ? req.body.status : doc.status;
    db.prepare(`
      UPDATE property_documents SET title = ?, category = ?, access_level = ?, status = ?, notes = ? WHERE id = ?
    `).run(
      req.body.title ?? doc.title,
      req.body.category ?? doc.category,
      req.body.accessLevel ?? doc.access_level,
      nextStatus,
      req.body.notes ?? doc.notes,
      doc.id
    );

    const updated = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(doc.id);
    res.json({ document: updated });
  });

  app.delete('/api/documents/:docId', requireAuth, (req, res) => {
    const doc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });

    if (!canAccessDocument(req.currentUser.role, doc.access_level) && req.currentUser.role !== 'Admin') {
      return res.status(403).json({ error: 'Insufficient permission to delete this document' });
    }

    const filePath = resolveDocDiskPath(uploadDir, doc);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    db.prepare('DELETE FROM property_documents WHERE id = ?').run(doc.id);

    if (doc.property_id) {
      logActivity(doc.property_id, {
        activityType: 'document_deleted',
        title: `Removed document: ${doc.title}`,
        body: `Original filename: ${doc.original_filename}`,
        stageId: doc.stage_id,
        author: req.currentUser
      });
    }

    res.json({ deleted: true });
  });

  // Notes, Communications & Lender Updates
  app.post('/api/properties/:id/activities', requireAuth, async (req, res) => {
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    const { activityType = 'note', title, body = '', stageId = property.current_stage_id } = req.body;
    if (!title && !body) return res.status(400).json({ error: 'Note title or content is required' });

    const cleanTitle = String(title || (activityType === 'lender_update' ? 'Lender Update' : 'Property Note')).trim();
    logActivity(property.id, {
      activityType,
      title: cleanTitle,
      body: String(body || ''),
      stageId: stageId ? Number(stageId) : property.current_stage_id,
      author: req.currentUser
    });

    db.prepare('UPDATE properties SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), property.id);
    const ghlSync = await syncNoteToGhl(db, property, cleanTitle, String(body || ''));

    const latest = db.prepare('SELECT * FROM property_activities WHERE property_id = ? ORDER BY created_at DESC LIMIT 1').get(property.id);
    res.status(201).json({ activity: latest, ghlSync });
  });

  // Follow-Up Reminders
  app.post('/api/properties/:id/reminders', requireAuth, (req, res) => {
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    const { title, reminderType = 'Lender Follow-Up', dueAt, remindBeforeMinutes = 60, assignedToId = null, stageId = property.current_stage_id, notes = '' } = req.body;
    if (!title || !dueAt) return res.status(400).json({ error: 'Reminder title and due date/time are required' });

    const remId = uid('rem');
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO follow_up_reminders (
        id, property_id, stage_id, title, reminder_type, due_at,
        remind_before_minutes, assigned_to_id, status, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(remId, property.id, stageId ? Number(stageId) : null, String(title).trim(), reminderType, dueAt, Number(remindBeforeMinutes), assignedToId || null, notes, now);

    logActivity(property.id, {
      activityType: 'reminder_scheduled',
      title: `Scheduled reminder: ${title}`,
      body: `Type: ${reminderType} | Due: ${dueAt}`,
      stageId: stageId ? Number(stageId) : property.current_stage_id,
      author: req.currentUser
    });

    const created = db.prepare(`
      SELECT r.*, tm.name AS assigned_to_name
      FROM follow_up_reminders r
      LEFT JOIN team_members tm ON tm.id = r.assigned_to_id
      WHERE r.id = ?
    `).get(remId);
    res.status(201).json({ reminder: created });
  });

  app.patch('/api/reminders/:reminderId', requireAuth, (req, res) => {
    const rem = db.prepare('SELECT * FROM follow_up_reminders WHERE id = ?').get(req.params.reminderId);
    if (!rem) return res.status(404).json({ error: 'Reminder not found' });

    const now = new Date().toISOString();
    const status = req.body.status ?? rem.status;
    const dueAt = req.body.dueAt ?? rem.due_at;
    const completedAt = status === 'completed' ? (rem.completed_at || now) : null;
    const completedByName = status === 'completed' ? (rem.completed_by_name || req.currentUser.name) : null;

    db.prepare(`
      UPDATE follow_up_reminders
      SET status = ?, due_at = ?, title = ?, notes = ?, assigned_to_id = ?, completed_at = ?, completed_by_name = ?
      WHERE id = ?
    `).run(
      status,
      dueAt,
      req.body.title ?? rem.title,
      req.body.notes ?? rem.notes,
      req.body.assignedToId !== undefined ? (req.body.assignedToId || null) : rem.assigned_to_id,
      completedAt,
      completedByName,
      rem.id
    );

    if (status === 'completed' && rem.status !== 'completed') {
      logActivity(rem.property_id, {
        activityType: 'reminder_completed',
        title: `Completed follow-up: ${rem.title}`,
        body: `Marked complete by ${req.currentUser.name}.`,
        stageId: rem.stage_id,
        author: req.currentUser
      });
    }

    const updated = db.prepare('SELECT * FROM follow_up_reminders WHERE id = ?').get(rem.id);
    res.json({ reminder: updated });
  });

  app.delete('/api/reminders/:reminderId', requireAuth, (req, res) => {
    const rem = db.prepare('SELECT * FROM follow_up_reminders WHERE id = ?').get(req.params.reminderId);
    if (!rem) return res.status(404).json({ error: 'Reminder not found' });
    db.prepare('DELETE FROM follow_up_reminders WHERE id = ?').run(rem.id);
    res.json({ deleted: true });
  });

  // Verified Foreclosure Postponement Tracking
  app.post('/api/properties/:id/foreclosure/postponement', requireAuth, (req, res) => {
    const property = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!property) return res.status(404).json({ error: 'Property not found' });

    const { newDate, verifiedBy, verificationSource, confirmationNumber = '', notes = '' } = req.body;
    if (!newDate || !verifiedBy || !verificationSource) {
      return res.status(400).json({ error: 'New foreclosure date, verifiedBy, and verificationSource are required' });
    }

    const now = new Date().toISOString();
    const ppId = uid('pp');
    db.prepare(`
      INSERT INTO foreclosure_postponements (
        id, property_id, previous_date, new_date, verified_by, verification_source,
        confirmation_number, notes, recorded_by_id, recorded_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ppId,
      property.id,
      property.foreclosure_date || null,
      newDate,
      String(verifiedBy).trim(),
      String(verificationSource).trim(),
      String(confirmationNumber).trim(),
      String(notes).trim(),
      req.currentUser.id,
      req.currentUser.name,
      now
    );

    db.prepare('UPDATE properties SET foreclosure_date = ?, updated_at = ? WHERE id = ?').run(newDate, now, property.id);

    logActivity(property.id, {
      activityType: 'foreclosure_postponement',
      title: 'Verified Foreclosure Postponement Recorded',
      body: `Postponed from ${property.foreclosure_date || 'Unset'} to ${newDate}. Verified by: ${verifiedBy} (${verificationSource})${confirmationNumber ? ` | Ref #${confirmationNumber}` : ''}.`,
      stageId: property.current_stage_id,
      author: req.currentUser
    });

    const postponement = db.prepare('SELECT * FROM foreclosure_postponements WHERE id = ?').get(ppId);
    res.status(201).json({
      postponement,
      foreclosure: computeForeclosureStatus(newDate)
    });
  });

  // GoHighLevel Integration Configuration, Stage Mapping & Embed Lookup
  app.get('/api/ghl/config', requireAuth, (req, res) => {
    const config = db.prepare('SELECT id, enabled, location_id, pipeline_id, api_base_url, webhook_secret, auto_sync_stages, auto_sync_notes, updated_at, CASE WHEN length(api_token) > 0 THEN 1 ELSE 0 END AS has_api_token FROM ghl_config WHERE id = 1').get();
    const stages = db.prepare('SELECT id, name, slug, ghl_stage_id FROM pipeline_stages ORDER BY sort_order ASC').all();
    const logs = db.prepare('SELECT * FROM ghl_sync_logs ORDER BY created_at DESC LIMIT 30').all();
    res.json({ config, stages, logs });
  });

  app.put('/api/ghl/config', requireAuth, requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT * FROM ghl_config WHERE id = 1').get();
    const now = new Date().toISOString();
    const apiToken = req.body.apiToken !== undefined && req.body.apiToken !== '' ? req.body.apiToken : existing.api_token;

    db.prepare(`
      UPDATE ghl_config
      SET enabled = ?, location_id = ?, pipeline_id = ?, api_base_url = ?, api_token = ?,
          webhook_secret = ?, auto_sync_stages = ?, auto_sync_notes = ?, updated_at = ?
      WHERE id = 1
    `).run(
      req.body.enabled ? 1 : 0,
      req.body.locationId ?? existing.location_id,
      req.body.pipelineId ?? existing.pipeline_id,
      req.body.apiBaseUrl ?? existing.api_base_url,
      apiToken,
      req.body.webhookSecret ?? existing.webhook_secret,
      req.body.autoSyncStages !== undefined ? (req.body.autoSyncStages ? 1 : 0) : existing.auto_sync_stages,
      req.body.autoSyncNotes !== undefined ? (req.body.autoSyncNotes ? 1 : 0) : existing.auto_sync_notes,
      now
    );

    if (Array.isArray(req.body.stageMappings)) {
      const updateStage = db.prepare('UPDATE pipeline_stages SET ghl_stage_id = ? WHERE id = ?');
      for (const mapping of req.body.stageMappings) {
        updateStage.run(mapping.ghlStageId || null, Number(mapping.stageId));
      }
    }

    const updated = db.prepare('SELECT id, enabled, location_id, pipeline_id, api_base_url, webhook_secret, auto_sync_stages, auto_sync_notes, updated_at, CASE WHEN length(api_token) > 0 THEN 1 ELSE 0 END AS has_api_token FROM ghl_config WHERE id = 1').get();
    const stages = db.prepare('SELECT id, name, slug, ghl_stage_id FROM pipeline_stages ORDER BY sort_order ASC').all();
    res.json({ config: updated, stages });
  });

  app.get('/api/ghl/embed-lookup', requireAuth, (req, res) => {
    const { opportunityId, contactId } = req.query;
    let property = null;
    if (opportunityId) {
      property = db.prepare('SELECT id, address, current_stage_id FROM properties WHERE ghl_opportunity_id = ?').get(opportunityId);
    }
    if (!property && contactId) {
      property = db.prepare('SELECT id, address, current_stage_id FROM properties WHERE ghl_contact_id = ?').get(contactId);
    }
    res.json({ found: Boolean(property), property });
  });

  crmHelpers = registerCrmModules({
    app,
    db,
    uploadDir,
    upload,
    uid,
    requireAuth,
    requireAdmin,
    logActivity,
    createPropertyRecord,
    canAccessDocument
  });

  // Serve Flaticon UIcons locally + Frontend Static Assets
  const flaticonDir = path.join(rootDir, 'node_modules', '@flaticon', 'flaticon-uicons');
  if (fs.existsSync(flaticonDir)) {
    app.use('/vendor/flaticon', express.static(flaticonDir));
  }
  const publicDir = path.join(rootDir, 'public');
  app.use(express.static(publicDir));
  app.use('/api', (req, res) => {
    res.status(404).json({ error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.closeDb = () => db.close();
  return app;
}

if (require.main === module) {
  const PORT = process.env.PORT || 4000;
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`ProAction Properties Short-Sale CRM running on http://localhost:${PORT}`);
  });
}

module.exports = { createApp, canAccessDocument, computeForeclosureStatus };
