const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { PIPELINE_STAGES } = require('./seedData');

function addDaysIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(String(password), salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function createDatabase(dbPath, options = {}) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS team_members (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      avatar_color TEXT NOT NULL DEFAULT '#5b3df5',
      is_active INTEGER NOT NULL DEFAULT 1,
      ghl_user_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pipeline_stages (
      id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      ghl_stage_id TEXT
    );

    CREATE TABLE IF NOT EXISTS stage_template_items (
      id TEXT PRIMARY KEY,
      stage_id INTEGER NOT NULL REFERENCES pipeline_stages(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      default_assignee_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      default_due_offset_days INTEGER,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS properties (
      id TEXT PRIMARY KEY,
      address TEXT NOT NULL,
      city TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT '',
      zip TEXT NOT NULL DEFAULT '',
      parcel_id TEXT NOT NULL DEFAULT '',
      estimated_value REAL,
      estimated_repairs REAL,
      mortgage_balance REAL,
      lender_name TEXT NOT NULL DEFAULT '',
      lender_rep_name TEXT NOT NULL DEFAULT '',
      lender_rep_contact TEXT NOT NULL DEFAULT '',
      loan_number TEXT NOT NULL DEFAULT '',
      seller_name TEXT NOT NULL DEFAULT '',
      seller_phone TEXT NOT NULL DEFAULT '',
      seller_email TEXT NOT NULL DEFAULT '',
      referral_source TEXT NOT NULL DEFAULT 'Manual Entry',
      lead_origin TEXT NOT NULL DEFAULT 'manual',
      assigned_member_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      current_stage_id INTEGER NOT NULL REFERENCES pipeline_stages(id),
      foreclosure_date TEXT,
      foreclosure_notes TEXT NOT NULL DEFAULT '',
      approval_expiration_date TEXT,
      mls_number TEXT NOT NULL DEFAULT '',
      title_company TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      ghl_opportunity_id TEXT,
      ghl_contact_id TEXT,
      ghl_location_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS property_checklist_items (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      stage_id INTEGER NOT NULL REFERENCES pipeline_stages(id) ON DELETE CASCADE,
      template_item_id TEXT,
      title TEXT NOT NULL,
      is_custom INTEGER NOT NULL DEFAULT 0,
      is_completed INTEGER NOT NULL DEFAULT 0,
      completed_by_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      completed_by_name TEXT,
      completed_at TEXT,
      assigned_to_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      due_date TEXT,
      notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS property_documents (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      stage_id INTEGER REFERENCES pipeline_stages(id) ON DELETE SET NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      access_level TEXT NOT NULL DEFAULT 'all',
      uploaded_by_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      uploaded_by_name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS property_activities (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      activity_type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      stage_id INTEGER REFERENCES pipeline_stages(id) ON DELETE SET NULL,
      author_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS follow_up_reminders (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      stage_id INTEGER REFERENCES pipeline_stages(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      reminder_type TEXT NOT NULL DEFAULT 'Lender Follow-Up',
      due_at TEXT NOT NULL,
      remind_before_minutes INTEGER NOT NULL DEFAULT 60,
      assigned_to_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      completed_at TEXT,
      completed_by_name TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS foreclosure_postponements (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      previous_date TEXT,
      new_date TEXT NOT NULL,
      verified_by TEXT NOT NULL,
      verification_source TEXT NOT NULL,
      confirmation_number TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      recorded_by_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      recorded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ghl_config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      enabled INTEGER NOT NULL DEFAULT 0,
      location_id TEXT NOT NULL DEFAULT '',
      pipeline_id TEXT NOT NULL DEFAULT '',
      api_base_url TEXT NOT NULL DEFAULT 'https://services.leadconnectorhq.com',
      api_token TEXT NOT NULL DEFAULT '',
      webhook_secret TEXT NOT NULL DEFAULT '',
      auto_sync_stages INTEGER NOT NULL DEFAULT 1,
      auto_sync_notes INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ghl_sync_logs (
      id TEXT PRIMARY KEY,
      direction TEXT NOT NULL,
      event_type TEXT NOT NULL,
      property_id TEXT,
      status TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      response_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);

  seedSystemDefaults(db, options);
  return db;
}

function seedSystemDefaults(db, options = {}) {
  const now = new Date().toISOString();

  // Seed default Admin account when database has no users
  if (options.seedDefaultAdmin !== false) {
    const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM team_members').get().cnt;
    if (existingUsers === 0) {
      db.prepare(`
        INSERT INTO team_members (id, name, role, title, email, phone, password_hash, avatar_color, is_active, created_at)
        VALUES (?, ?, 'Admin', ?, ?, '', ?, '#5b3df5', 1, ?)
      `).run(
        'usr-admin',
        'A.M. Taylor',
        'Managing Partner',
        'amtaylor80@gmail.com',
        hashPassword('Amtaylor80@'),
        now
      );
    }
  }

  // Seed the 12 official pipeline stages & standard checklist templates (zero dummy properties)
  const existingStages = db.prepare('SELECT COUNT(*) AS cnt FROM pipeline_stages').get().cnt;
  if (existingStages === 0) {
    const insertStage = db.prepare(`
      INSERT INTO pipeline_stages (id, slug, name, description, sort_order)
      VALUES (?, ?, ?, ?, ?)
    `);
    const insertTemplate = db.prepare(`
      INSERT INTO stage_template_items (id, stage_id, title, sort_order, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `);
    for (const stage of PIPELINE_STAGES) {
      insertStage.run(stage.id, stage.slug, stage.name, stage.description, stage.id);
      stage.checklist.forEach((itemTitle, idx) => {
        const tplId = `tpl-s${stage.id}-${idx + 1}`;
        insertTemplate.run(tplId, stage.id, itemTitle, idx + 1, now, now);
      });
    }
  }

  const existingConfig = db.prepare('SELECT COUNT(*) AS cnt FROM ghl_config').get().cnt;
  if (existingConfig === 0) {
    db.prepare(`
      INSERT INTO ghl_config (id, enabled, location_id, pipeline_id, api_base_url, api_token, webhook_secret, auto_sync_stages, auto_sync_notes, updated_at)
      VALUES (1, 0, '', '', 'https://services.leadconnectorhq.com', '', 'proaction-ghl-secret', 1, 1, ?)
    `).run(now);
  }
}

function createChecklistFromTemplatesForProperty(db, propertyId) {
  const templates = db.prepare(`
    SELECT id, stage_id, title, sort_order, default_assignee_id, default_due_offset_days
    FROM stage_template_items
    WHERE is_active = 1
    ORDER BY stage_id ASC, sort_order ASC
  `).all();

  const insertItem = db.prepare(`
    INSERT INTO property_checklist_items (
      id, property_id, stage_id, template_item_id, title, is_custom,
      is_completed, assigned_to_id, due_date, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)
  `);

  const now = new Date().toISOString();
  for (const tpl of templates) {
    const dueDate = tpl.default_due_offset_days != null ? addDaysIso(tpl.default_due_offset_days) : null;
    insertItem.run(
      `chk-${propertyId}-s${tpl.stage_id}-${tpl.id}`,
      propertyId,
      tpl.stage_id,
      tpl.id,
      tpl.title,
      tpl.default_assignee_id || null,
      dueDate,
      tpl.sort_order,
      now,
      now
    );
  }
}

module.exports = {
  createDatabase,
  createChecklistFromTemplatesForProperty,
  hashPassword,
  verifyPassword
};
