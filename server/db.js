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

    CREATE TABLE IF NOT EXISTS pipelines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 1,
      ghl_pipeline_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pipeline_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pipeline_id TEXT NOT NULL DEFAULT 'pip-short-sale' REFERENCES pipelines(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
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

    CREATE TABLE IF NOT EXISTS contacts (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL DEFAULT 'General Lead',
      full_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      company_entity TEXT NOT NULL DEFAULT '',
      mailing_address TEXT NOT NULL DEFAULT '',
      lead_source TEXT NOT NULL DEFAULT 'Manual Entry',
      assigned_to_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'active',
      custom_fields_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT NOT NULL DEFAULT '',
      created_by_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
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
      primary_contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
      pipeline_id TEXT NOT NULL DEFAULT 'pip-short-sale' REFERENCES pipelines(id),
      current_stage_id INTEGER NOT NULL REFERENCES pipeline_stages(id),
      foreclosure_date TEXT,
      foreclosure_notes TEXT NOT NULL DEFAULT '',
      approval_expiration_date TEXT,
      expected_closing_date TEXT,
      mls_number TEXT NOT NULL DEFAULT '',
      title_company TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      ghl_opportunity_id TEXT,
      ghl_contact_id TEXT,
      ghl_location_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS opportunity_contacts (
      id TEXT PRIMARY KEY,
      property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
      contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
      relationship_role TEXT NOT NULL DEFAULT 'Seller',
      is_primary INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(property_id, contact_id, relationship_role)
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
      property_id TEXT REFERENCES properties(id) ON DELETE CASCADE,
      contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
      stage_id INTEGER REFERENCES pipeline_stages(id) ON DELETE SET NULL,
      document_group_id TEXT,
      version_number INTEGER NOT NULL DEFAULT 1,
      is_latest INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Approved',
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

    CREATE TABLE IF NOT EXISTS form_submissions (
      id TEXT PRIMARY KEY,
      form_type TEXT NOT NULL,
      contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
      property_id TEXT REFERENCES properties(id) ON DELETE SET NULL,
      submitter_name TEXT NOT NULL DEFAULT '',
      submitter_email TEXT NOT NULL DEFAULT '',
      submitter_phone TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entity_audit_logs (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      action TEXT NOT NULL,
      field_name TEXT,
      old_value TEXT,
      new_value TEXT,
      summary TEXT NOT NULL,
      actor_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      actor_name TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS signature_requests (
      id TEXT PRIMARY KEY,
      signing_token TEXT NOT NULL UNIQUE,
      agreement_type TEXT NOT NULL,
      title TEXT NOT NULL,
      contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
      property_id TEXT REFERENCES properties(id) ON DELETE SET NULL,
      source_document_id TEXT REFERENCES property_documents(id) ON DELETE SET NULL,
      signed_document_id TEXT REFERENCES property_documents(id) ON DELETE SET NULL,
      signer_name TEXT NOT NULL,
      signer_email TEXT NOT NULL,
      agreement_body TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      document_sha256 TEXT NOT NULL DEFAULT '',
      signed_sha256 TEXT NOT NULL DEFAULT '',
      signature_image_path TEXT NOT NULL DEFAULT '',
      consent_accepted INTEGER NOT NULL DEFAULT 0,
      consent_text TEXT NOT NULL DEFAULT '',
      signer_ip TEXT NOT NULL DEFAULT '',
      signer_user_agent TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      viewed_at TEXT,
      signed_at TEXT,
      created_by_id TEXT REFERENCES team_members(id) ON DELETE SET NULL,
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS signature_audit_logs (
      id TEXT PRIMARY KEY,
      signature_request_id TEXT NOT NULL REFERENCES signature_requests(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_email TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      recipient_user_id TEXT REFERENCES team_members(id) ON DELETE CASCADE,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_outbox (
      id TEXT PRIMARY KEY,
      recipient_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_text TEXT NOT NULL,
      status TEXT NOT NULL,
      error_text TEXT NOT NULL DEFAULT '',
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

  migrateLegacyColumns(db);
  seedSystemDefaults(db, options);
  return db;
}

function migrateLegacyColumns(db) {
  const stageCols = db.prepare('PRAGMA table_info(pipeline_stages)').all().map((c) => c.name);
  if (!stageCols.includes('pipeline_id')) {
    db.exec("ALTER TABLE pipeline_stages ADD COLUMN pipeline_id TEXT NOT NULL DEFAULT 'pip-short-sale';");
  }

  const propCols = db.prepare('PRAGMA table_info(properties)').all().map((c) => c.name);
  if (!propCols.includes('pipeline_id')) {
    db.exec("ALTER TABLE properties ADD COLUMN pipeline_id TEXT NOT NULL DEFAULT 'pip-short-sale';");
  }
  if (!propCols.includes('primary_contact_id')) {
    db.exec('ALTER TABLE properties ADD COLUMN primary_contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL;');
  }
  if (!propCols.includes('expected_closing_date')) {
    db.exec('ALTER TABLE properties ADD COLUMN expected_closing_date TEXT;');
  }

  const docCols = db.prepare('PRAGMA table_info(property_documents)').all();
  const docColNames = docCols.map((c) => c.name);
  const propIdCol = docCols.find((c) => c.name === 'property_id');
  const needsDocRebuild = !docColNames.includes('document_group_id') || (propIdCol && propIdCol.notnull === 1);

  if (needsDocRebuild) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN;');
    try {
      db.exec(`
        CREATE TABLE property_documents_v2 (
          id TEXT PRIMARY KEY,
          property_id TEXT REFERENCES properties(id) ON DELETE CASCADE,
          contact_id TEXT REFERENCES contacts(id) ON DELETE SET NULL,
          stage_id INTEGER REFERENCES pipeline_stages(id) ON DELETE SET NULL,
          document_group_id TEXT,
          version_number INTEGER NOT NULL DEFAULT 1,
          is_latest INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'Approved',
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
      `);
      db.exec(`
        INSERT INTO property_documents_v2 (
          id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
          category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
          uploaded_by_id, uploaded_by_name, notes, created_at
        )
        SELECT
          id, property_id, NULL, stage_id, id, 1, 1, 'Approved',
          category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
          uploaded_by_id, uploaded_by_name, notes, created_at
        FROM property_documents;
      `);
      db.exec('DROP TABLE property_documents;');
      db.exec('ALTER TABLE property_documents_v2 RENAME TO property_documents;');
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  }
}

function seedSystemDefaults(db, options = {}) {
  const now = new Date().toISOString();

  // Seed default ProAction Properties pipeline if none exists
  const existingPipelines = db.prepare('SELECT COUNT(*) AS cnt FROM pipelines').get().cnt;
  if (existingPipelines === 0) {
    db.prepare(`
      INSERT INTO pipelines (id, name, description, is_default, sort_order, created_at)
      VALUES ('pip-short-sale', 'ProAction Properties', 'Standard 12-stage short-sale property tracking from New Lead through Closed / Funded.', 1, 1, ?)
    `).run(now);
  } else {
    db.prepare(`
      UPDATE pipelines SET name = 'ProAction Properties'
      WHERE id = 'pip-short-sale' AND name = 'Short-Sale Pipeline'
    `).run();
  }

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
      INSERT INTO pipeline_stages (id, pipeline_id, slug, name, description, sort_order)
      VALUES (?, 'pip-short-sale', ?, ?, ?, ?)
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

function createChecklistFromTemplatesForProperty(db, propertyId, pipelineId = 'pip-short-sale') {
  const templates = db.prepare(`
    SELECT t.id, t.stage_id, t.title, t.sort_order, t.default_assignee_id, t.default_due_offset_days
    FROM stage_template_items t
    JOIN pipeline_stages ps ON ps.id = t.stage_id
    WHERE t.is_active = 1 AND ps.pipeline_id = ?
    ORDER BY ps.sort_order ASC, t.sort_order ASC
  `).all(pipelineId);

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
