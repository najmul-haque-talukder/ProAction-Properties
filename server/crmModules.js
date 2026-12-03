const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { generateSignedPdf } = require('./pdf');
const { createNotification, sendEmail, checkDeadlinesAndGenerateNotifications } = require('./notify');
const { CONTACT_CATEGORIES, DOCUMENT_STATUSES, AGREEMENT_TYPES } = require('./seedData');

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function resolveDocDiskPath(uploadDir, doc) {
  if (doc.property_id) {
    return path.join(uploadDir, doc.property_id, doc.stored_filename);
  }
  if (doc.contact_id) {
    return path.join(uploadDir, `contact-${doc.contact_id}`, doc.stored_filename);
  }
  const sigPath = path.join(uploadDir, 'signatures', doc.stored_filename);
  if (fs.existsSync(sigPath)) return sigPath;
  return path.join(uploadDir, 'general', doc.stored_filename);
}

function registerCrmModules({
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
}) {
  function recordAuditLog({
    entityType,
    entityId,
    action,
    fieldName = null,
    oldValue = null,
    newValue = null,
    summary,
    actor = null,
    metadata = {}
  }) {
    db.prepare(`
      INSERT INTO entity_audit_logs (
        id, entity_type, entity_id, action, field_name, old_value, new_value,
        summary, actor_id, actor_name, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      uid('aud'),
      entityType,
      String(entityId),
      action,
      fieldName,
      oldValue === null || oldValue === undefined ? null : String(oldValue),
      newValue === null || newValue === undefined ? null : String(newValue),
      summary,
      actor?.id || null,
      actor?.name || 'System',
      JSON.stringify(metadata),
      new Date().toISOString()
    );
  }

  function recordEntityDiffs({ entityType, entityId, oldObj, newObj, fieldMap, actor }) {
    const changes = [];
    for (const [key, label] of Object.entries(fieldMap)) {
      const prev = oldObj[key] ?? '';
      const next = newObj[key] ?? '';
      if (String(prev) !== String(next)) {
        recordAuditLog({
          entityType,
          entityId,
          action: 'field_updated',
          fieldName: key,
          oldValue: prev,
          newValue: next,
          summary: `${label} changed from "${prev || 'empty'}" to "${next || 'empty'}"`,
          actor
        });
        changes.push({ field: key, label, from: prev, to: next });
      }
    }
    return changes;
  }

  function findDuplicateContacts({ email = '', phone = '' }) {
    const cleanEmail = normalizeEmail(email);
    const digits = normalizePhone(phone);
    const all = db.prepare('SELECT * FROM contacts ORDER BY created_at DESC').all();
    return all.filter((c) => {
      if (cleanEmail && normalizeEmail(c.email) === cleanEmail) return true;
      if (digits.length >= 7 && normalizePhone(c.phone) === digits) return true;
      return false;
    });
  }

  function linkContactToProperty(propertyId, contactId, relationshipRole = 'Seller', isPrimary = false) {
    const existing = db.prepare(`
      SELECT id FROM opportunity_contacts
      WHERE property_id = ? AND contact_id = ? AND relationship_role = ?
    `).get(propertyId, contactId, relationshipRole);
    if (existing) return existing.id;

    const linkId = uid('oc');
    db.prepare(`
      INSERT INTO opportunity_contacts (id, property_id, contact_id, relationship_role, is_primary, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(linkId, propertyId, contactId, relationshipRole, isPrimary ? 1 : 0, new Date().toISOString());

    if (isPrimary) {
      db.prepare('UPDATE properties SET primary_contact_id = ? WHERE id = ? AND primary_contact_id IS NULL').run(contactId, propertyId);
    }
    return linkId;
  }

  function upsertContactFromSubmission({
    category = 'General Lead',
    fullName,
    email = '',
    phone = '',
    companyEntity = '',
    mailingAddress = '',
    leadSource = 'Website Form',
    customFields = {},
    notes = '',
    actor = null
  }) {
    const matches = findDuplicateContacts({ email, phone });
    const now = new Date().toISOString();

    if (matches.length > 0) {
      const existing = matches[0];
      let prevCustom = {};
      try {
        prevCustom = JSON.parse(existing.custom_fields_json || '{}');
      } catch {
        prevCustom = {};
      }
      // Preserve previous submission snapshots & merge non-empty new custom attributes
      const mergedCustom = { ...prevCustom };
      for (const [k, v] of Object.entries(customFields || {})) {
        if (v !== undefined && v !== null && v !== '') {
          mergedCustom[k] = v;
        }
      }

      const nextPhone = existing.phone || String(phone || '').trim();
      const nextEmail = existing.email || String(email || '').trim();
      const nextCompany = existing.company_entity || String(companyEntity || '').trim();
      const nextMailing = existing.mailing_address || String(mailingAddress || '').trim();

      db.prepare(`
        UPDATE contacts
        SET phone = ?, email = ?, company_entity = ?, mailing_address = ?,
            custom_fields_json = ?, updated_at = ?
        WHERE id = ?
      `).run(nextPhone, nextEmail, nextCompany, nextMailing, JSON.stringify(mergedCustom), now, existing.id);

      recordAuditLog({
        entityType: 'contact',
        entityId: existing.id,
        action: 'submission_merged',
        summary: `New ${category} form submission matched & linked to existing contact "${existing.full_name}" (previous data preserved).`,
        actor: actor || { id: null, name: 'Public Form' },
        metadata: { formCategory: category, leadSource }
      });

      return { contact: db.prepare('SELECT * FROM contacts WHERE id = ?').get(existing.id), created: false };
    }

    const contactId = uid('cnt');
    const cleanCategory = CONTACT_CATEGORIES.includes(category) ? category : 'General Lead';
    db.prepare(`
      INSERT INTO contacts (
        id, category, full_name, email, phone, company_entity, mailing_address,
        lead_source, assigned_to_id, status, custom_fields_json, notes, created_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'active', ?, ?, ?, ?, ?)
    `).run(
      contactId,
      cleanCategory,
      String(fullName || 'Unnamed Contact').trim(),
      String(email || '').trim(),
      String(phone || '').trim(),
      String(companyEntity || '').trim(),
      String(mailingAddress || '').trim(),
      String(leadSource || 'Website Form').trim(),
      JSON.stringify(customFields || {}),
      String(notes || '').trim(),
      actor?.id || null,
      now,
      now
    );

    const created = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    recordAuditLog({
      entityType: 'contact',
      entityId: contactId,
      action: 'created',
      summary: `Created ${cleanCategory} contact: ${created.full_name}`,
      actor: actor || { id: null, name: 'Public Form' }
    });

    createNotification(db, {
      eventType: 'contact_created',
      title: `New ${cleanCategory} Contact: ${created.full_name}`,
      message: `Source: ${created.lead_source}${created.email ? ` · ${created.email}` : ''}`,
      entityType: 'contact',
      entityId: contactId
    });

    return { contact: created, created: true };
  }

  /* ---------------- CONTACTS & LEAD MANAGEMENT ---------------- */
  app.get('/api/contacts', requireAuth, (req, res) => {
    const { category, search, assignedToId, sort = 'newest' } = req.query;
    let sql = `
      SELECT c.*, tm.name AS assigned_to_name
      FROM contacts c
      LEFT JOIN team_members tm ON tm.id = c.assigned_to_id
      WHERE 1=1
    `;
    const params = [];
    if (category) {
      sql += ' AND c.category = ?';
      params.push(category);
    }
    if (assignedToId) {
      sql += ' AND c.assigned_to_id = ?';
      params.push(assignedToId);
    }
    if (search) {
      sql += ' AND (c.full_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.company_entity LIKE ? OR c.lead_source LIKE ?)';
      const q = `%${search}%`;
      params.push(q, q, q, q, q);
    }
    if (sort === 'name') sql += ' ORDER BY lower(c.full_name) ASC';
    else if (sort === 'updated') sql += ' ORDER BY c.updated_at DESC';
    else sql += ' ORDER BY c.created_at DESC';

    const rows = db.prepare(sql).all(...params);
    const links = db.prepare('SELECT property_id, contact_id FROM opportunity_contacts').all();
    const docs = db.prepare('SELECT contact_id FROM property_documents WHERE contact_id IS NOT NULL AND is_latest = 1').all();
    const subs = db.prepare('SELECT contact_id FROM form_submissions WHERE contact_id IS NOT NULL').all();

    const contacts = rows.map((c) => {
      const oppIds = new Set(links.filter((l) => l.contact_id === c.id).map((l) => l.property_id));
      let customFields = {};
      try { customFields = JSON.parse(c.custom_fields_json || '{}'); } catch { customFields = {}; }
      return {
        ...c,
        customFields,
        opportunityCount: oppIds.size,
        documentCount: docs.filter((d) => d.contact_id === c.id).length,
        submissionCount: subs.filter((s) => s.contact_id === c.id).length
      };
    });

    res.json({ contacts });
  });

  app.get('/api/contacts/duplicates', requireAuth, (req, res) => {
    const { email = '', phone = '' } = req.query;
    if (email || phone) {
      return res.json({ matches: findDuplicateContacts({ email, phone }) });
    }

    const all = db.prepare('SELECT * FROM contacts ORDER BY created_at ASC').all();
    const byKey = new Map();
    for (const c of all) {
      const em = normalizeEmail(c.email);
      const ph = normalizePhone(c.phone);
      if (em) {
        const k = `email:${em}`;
        byKey.set(k, [...(byKey.get(k) || []), c]);
      }
      if (ph.length >= 7) {
        const k = `phone:${ph}`;
        byKey.set(k, [...(byKey.get(k) || []), c]);
      }
    }
    const groups = [];
    for (const [key, items] of byKey.entries()) {
      if (items.length > 1) groups.push({ key, contacts: items });
    }
    res.json({ duplicateGroups: groups });
  });

  app.post('/api/contacts', requireAuth, (req, res) => {
    const {
      category = 'General Lead',
      fullName,
      email = '',
      phone = '',
      companyEntity = '',
      mailingAddress = '',
      leadSource = 'Manual Entry',
      assignedToId = null,
      customFields = {},
      notes = '',
      allowDuplicate = false
    } = req.body || {};

    if (!fullName || !String(fullName).trim()) {
      return res.status(400).json({ error: 'Contact full name is required.' });
    }
    if (!CONTACT_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: `Invalid category. Must be one of: ${CONTACT_CATEGORIES.join(', ')}` });
    }

    const duplicates = findDuplicateContacts({ email, phone });
    if (duplicates.length > 0 && !allowDuplicate) {
      return res.status(409).json({
        error: 'Potential duplicate contact detected matching this email or phone.',
        duplicates
      });
    }

    const now = new Date().toISOString();
    const contactId = uid('cnt');
    db.prepare(`
      INSERT INTO contacts (
        id, category, full_name, email, phone, company_entity, mailing_address,
        lead_source, assigned_to_id, status, custom_fields_json, notes, created_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
    `).run(
      contactId,
      category,
      String(fullName).trim(),
      String(email).trim(),
      String(phone).trim(),
      String(companyEntity).trim(),
      String(mailingAddress).trim(),
      String(leadSource).trim(),
      assignedToId || null,
      JSON.stringify(customFields || {}),
      String(notes).trim(),
      req.currentUser.id,
      now,
      now
    );

    recordAuditLog({
      entityType: 'contact',
      entityId: contactId,
      action: 'created',
      summary: `Created ${category} contact "${String(fullName).trim()}"`,
      actor: req.currentUser
    });

    createNotification(db, {
      recipientUserId: assignedToId || null,
      eventType: 'contact_created',
      title: `New Contact: ${String(fullName).trim()}`,
      message: `${category} added by ${req.currentUser.name} (${leadSource}).`,
      entityType: 'contact',
      entityId: contactId
    });

    const created = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    res.status(201).json({ contact: created });
  });

  app.get('/api/contacts/:id', requireAuth, (req, res) => {
    const contact = db.prepare(`
      SELECT c.*, tm.name AS assigned_to_name
      FROM contacts c
      LEFT JOIN team_members tm ON tm.id = c.assigned_to_id
      WHERE c.id = ?
    `).get(req.params.id);
    if (!contact) return res.status(404).json({ error: 'Contact not found' });

    const opportunities = db.prepare(`
      SELECT p.*, ps.name AS stage_name, pip.name AS pipeline_name,
             oc.relationship_role, oc.is_primary, oc.id AS link_id
      FROM opportunity_contacts oc
      JOIN properties p ON p.id = oc.property_id
      JOIN pipeline_stages ps ON ps.id = p.current_stage_id
      LEFT JOIN pipelines pip ON pip.id = p.pipeline_id
      WHERE oc.contact_id = ?
      ORDER BY p.updated_at DESC
    `).all(contact.id);

    const formSubmissions = db.prepare(`
      SELECT * FROM form_submissions WHERE contact_id = ? ORDER BY created_at DESC
    `).all(contact.id).map((s) => ({
      ...s,
      payload: JSON.parse(s.payload_json || '{}'),
      attachments: JSON.parse(s.attachments_json || '[]')
    }));

    const documents = db.prepare(`
      SELECT * FROM property_documents
      WHERE contact_id = ?
      ORDER BY created_at DESC
    `).all(contact.id).map((doc) => ({
      ...doc,
      canAccess: canAccessDocument(req.currentUser.role, doc.access_level),
      downloadUrl: canAccessDocument(req.currentUser.role, doc.access_level) ? `/api/documents/${doc.id}/download` : null
    }));

    const signatureRequests = db.prepare(`
      SELECT * FROM signature_requests WHERE contact_id = ? ORDER BY created_at DESC
    `).all(contact.id);

    const auditLogs = db.prepare(`
      SELECT * FROM entity_audit_logs
      WHERE entity_type = 'contact' AND entity_id = ?
      ORDER BY created_at DESC
    `).all(contact.id);

    let customFields = {};
    try { customFields = JSON.parse(contact.custom_fields_json || '{}'); } catch { customFields = {}; }

    res.json({
      contact: { ...contact, customFields },
      opportunities,
      formSubmissions,
      submissions: formSubmissions,
      documents,
      signatureRequests,
      auditLogs
    });
  });

  app.patch('/api/contacts/:id', requireAuth, (req, res) => {
    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Contact not found' });

    const nextCategory = req.body.category && CONTACT_CATEGORIES.includes(req.body.category)
      ? req.body.category
      : existing.category;

    const nextCustom = req.body.customFields !== undefined
      ? JSON.stringify(req.body.customFields || {})
      : existing.custom_fields_json;

    const nextObj = {
      category: nextCategory,
      full_name: req.body.fullName !== undefined ? String(req.body.fullName).trim() : existing.full_name,
      email: req.body.email !== undefined ? String(req.body.email).trim() : existing.email,
      phone: req.body.phone !== undefined ? String(req.body.phone).trim() : existing.phone,
      company_entity: req.body.companyEntity !== undefined ? String(req.body.companyEntity).trim() : existing.company_entity,
      mailing_address: req.body.mailingAddress !== undefined ? String(req.body.mailingAddress).trim() : existing.mailing_address,
      lead_source: req.body.leadSource !== undefined ? String(req.body.leadSource).trim() : existing.lead_source,
      assigned_to_id: req.body.assignedToId !== undefined ? (req.body.assignedToId || null) : existing.assigned_to_id,
      status: req.body.status ?? existing.status,
      custom_fields_json: nextCustom,
      notes: req.body.notes !== undefined ? String(req.body.notes) : existing.notes
    };

    if (!nextObj.full_name) {
      return res.status(400).json({ error: 'Contact full name cannot be empty.' });
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE contacts SET
        category = ?, full_name = ?, email = ?, phone = ?, company_entity = ?,
        mailing_address = ?, lead_source = ?, assigned_to_id = ?, status = ?,
        custom_fields_json = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      nextObj.category, nextObj.full_name, nextObj.email, nextObj.phone, nextObj.company_entity,
      nextObj.mailing_address, nextObj.lead_source, nextObj.assigned_to_id, nextObj.status,
      nextObj.custom_fields_json, nextObj.notes, now, existing.id
    );

    recordEntityDiffs({
      entityType: 'contact',
      entityId: existing.id,
      oldObj: existing,
      newObj: nextObj,
      fieldMap: {
        category: 'Category',
        full_name: 'Full Name',
        email: 'Email',
        phone: 'Phone',
        company_entity: 'Company / Entity',
        mailing_address: 'Mailing Address',
        lead_source: 'Lead Source',
        assigned_to_id: 'Assigned To',
        status: 'Status',
        notes: 'Notes',
        custom_fields_json: 'Custom Information'
      },
      actor: req.currentUser
    });

    if (nextObj.assigned_to_id && nextObj.assigned_to_id !== existing.assigned_to_id) {
      createNotification(db, {
        recipientUserId: nextObj.assigned_to_id,
        eventType: 'lead_assigned',
        title: `Contact Assigned: ${nextObj.full_name}`,
        message: `${req.currentUser.name} assigned ${nextObj.category} contact to you.`,
        entityType: 'contact',
        entityId: existing.id
      });
    }

    const updated = db.prepare('SELECT * FROM contacts WHERE id = ?').get(existing.id);
    res.json({ contact: updated });
  });

  app.delete('/api/contacts/:id', requireAuth, requireAdmin, (req, res) => {
    const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    if (!existing) return res.status(404).json({ error: 'Contact not found' });
    db.prepare('DELETE FROM contacts WHERE id = ?').run(existing.id);
    recordAuditLog({
      entityType: 'contact',
      entityId: existing.id,
      action: 'deleted',
      summary: `Deleted contact "${existing.full_name}"`,
      actor: req.currentUser
    });
    res.json({ deleted: true });
  });

  app.post('/api/properties/:id/contacts', requireAuth, (req, res) => {
    const prop = db.prepare('SELECT * FROM properties WHERE id = ?').get(req.params.id);
    if (!prop) return res.status(404).json({ error: 'Property / Opportunity not found' });

    const { contactId, relationshipRole = 'Seller', isPrimary = false } = req.body || {};
    if (!contactId) return res.status(400).json({ error: 'contactId is required' });
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(contactId);
    if (!contact) return res.status(404).json({ error: 'Contact not found' });

    const linkId = linkContactToProperty(prop.id, contact.id, relationshipRole, Boolean(isPrimary));
    logActivity(prop.id, {
      activityType: 'contact_linked',
      title: `Linked ${relationshipRole} contact: ${contact.full_name}`,
      body: `Contact ID: ${contact.id} (${contact.email || contact.phone || 'no email/phone'})`,
      stageId: prop.current_stage_id,
      author: req.currentUser
    });

    res.status(201).json({ linkId, contactId: contact.id, propertyId: prop.id });
  });

  app.delete('/api/properties/:id/contacts/:linkId', requireAuth, (req, res) => {
    db.prepare('DELETE FROM opportunity_contacts WHERE id = ? AND property_id = ?').run(req.params.linkId, req.params.id);
    res.json({ deleted: true });
  });

  /* ---------------- 4 PUBLIC DATA COLLECTION FORMS ---------------- */
  const formUpload = upload.array('files', 6);

  app.post('/api/forms/:formType', (req, res) => {
    formUpload(req, res, async (uploadErr) => {
      if (uploadErr) {
        return res.status(400).json({ error: uploadErr.message });
      }

      const formType = String(req.params.formType || '').toLowerCase();
      if (!['new-lead', 'buyer', 'seller', 'investor'].includes(formType)) {
        return res.status(404).json({ error: 'Unknown form type' });
      }

      const body = req.body || {};
      const fullName = String(body.fullName || body.sellerName || body.name || '').trim();
      const email = String(body.email || body.sellerEmail || '').trim();
      const phone = String(body.phone || body.sellerPhone || '').trim();

      if (!fullName) {
        return res.status(400).json({ error: 'Full name is required.' });
      }
      if (!email && !phone) {
        return res.status(400).json({ error: 'Please provide at least an email address or phone number.' });
      }
      if ((formType === 'seller' || formType === 'new-lead') && !String(body.address || body.propertyAddress || '').trim()) {
        return res.status(400).json({ error: 'Property street address is required for this form.' });
      }

      const categoryMap = {
        'new-lead': body.contactCategory || 'General Lead',
        buyer: 'Buyer',
        seller: 'Seller',
        investor: 'Investor'
      };
      const contactCategory = categoryMap[formType];
      const leadSource = body.leadSource || body.referralSource || `Public ${formType} Form`;

      // Parse structured/conditional fields safely
      const customFields = { ...body };
      delete customFields.files;

      const { contact, created: contactCreated } = upsertContactFromSubmission({
        category: contactCategory,
        fullName,
        email,
        phone,
        companyEntity: body.companyName || body.entityName || '',
        mailingAddress: body.mailingAddress || '',
        leadSource,
        customFields,
        notes: body.notes || ''
      });

      let propertyId = body.propertyId || null;
      let propertyCreated = false;
      const propAddress = String(body.address || body.propertyAddress || '').trim();

      if (propertyId) {
        const existingProp = db.prepare('SELECT id FROM properties WHERE id = ?').get(propertyId);
        if (!existingProp) propertyId = null;
      }

      if (!propertyId && (formType === 'new-lead' || formType === 'seller' || propAddress || body.createOpportunity === 'true' || body.createOpportunity === true)) {
        const defaultTitle = propAddress || `${contactCategory} Opportunity — ${fullName}`;
        propertyId = createPropertyRecord(
          {
            address: defaultTitle,
            city: body.city || '',
            state: body.state || '',
            zip: body.zip || '',
            estimatedValue: body.estimatedValue || body.maxBudget || null,
            estimatedRepairs: body.estimatedRepairs || null,
            mortgageBalance: body.mortgageBalance || null,
            lenderName: body.lenderName || '',
            loanNumber: body.loanNumber || '',
            sellerName: formType === 'seller' || formType === 'new-lead' ? fullName : '',
            sellerPhone: formType === 'seller' || formType === 'new-lead' ? phone : '',
            sellerEmail: formType === 'seller' || formType === 'new-lead' ? email : '',
            referralSource: leadSource,
            foreclosureDate: body.foreclosureDate || null,
            foreclosureNotes: body.foreclosureNotes || body.hardshipReason || '',
            expectedClosingDate: body.expectedClosingDate || null
          },
          `form_${formType}`,
          { id: null, name: `${contactCategory} Public Form` }
        );
        propertyCreated = true;
      }

      if (propertyId) {
        const roleLabel = formType === 'buyer' ? 'Buyer' : formType === 'investor' ? 'Investor' : formType === 'seller' ? 'Seller' : 'Lead Contact';
        linkContactToProperty(propertyId, contact.id, roleLabel, formType === 'seller' || formType === 'new-lead');
        db.prepare('UPDATE properties SET primary_contact_id = COALESCE(primary_contact_id, ?) WHERE id = ?').run(contact.id, propertyId);
      }

      // Persist uploaded files into property_documents linked to contact & property
      const uploadedFiles = Array.isArray(req.files) ? req.files : [];
      const attachmentRecords = [];
      const now = new Date().toISOString();

      for (const file of uploadedFiles) {
        const destFolder = propertyId ? propertyId : `contact-${contact.id}`;
        const targetDir = path.join(uploadDir, destFolder);
        fs.mkdirSync(targetDir, { recursive: true });
        const targetPath = path.join(targetDir, file.filename);
        if (file.path !== targetPath && fs.existsSync(file.path)) {
          fs.renameSync(file.path, targetPath);
        }

        const docId = uid('doc');
        const category = formType === 'buyer' || formType === 'investor'
          ? 'Other'
          : (file.originalname.toLowerCase().includes('photo') ? 'Photos' : 'Authorization & Hardship');

        db.prepare(`
          INSERT INTO property_documents (
            id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
            category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
            uploaded_by_id, uploaded_by_name, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, 1, 1, 'Pending Review', ?, ?, ?, ?, ?, ?, 'all', NULL, ?, ?, ?)
        `).run(
          docId,
          propertyId,
          contact.id,
          propertyId ? 1 : null,
          docId,
          category,
          `${formType.toUpperCase()} Upload: ${file.originalname}`,
          file.originalname,
          file.filename,
          file.mimetype || 'application/octet-stream',
          file.size,
          fullName,
          `Uploaded via public ${formType} form`,
          now
        );
        attachmentRecords.push({ documentId: docId, filename: file.originalname, sizeBytes: file.size });
      }

      // Immutable historical submission record (NEVER overwritten!)
      const submissionId = uid('sub');
      db.prepare(`
        INSERT INTO form_submissions (
          id, form_type, contact_id, property_id, submitter_name, submitter_email, submitter_phone,
          payload_json, attachments_json, ip_address, user_agent, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        submissionId,
        formType,
        contact.id,
        propertyId,
        fullName,
        email,
        phone,
        JSON.stringify(customFields),
        JSON.stringify(attachmentRecords),
        req.ip || '',
        req.headers['user-agent'] || '',
        now
      );

      recordAuditLog({
        entityType: 'form_submission',
        entityId: submissionId,
        action: 'submitted',
        summary: `${formType} form submitted by ${fullName} (${contactCreated ? 'new contact' : 'existing contact'})`,
        actor: { id: null, name: fullName },
        metadata: { contactId: contact.id, propertyId, attachmentsCount: attachmentRecords.length }
      });

      createNotification(db, {
        eventType: 'form_submitted',
        title: `New ${formType.replace('-', ' ')} form submission`,
        message: `${fullName} submitted the ${formType} form.${propAddress ? ` Property: ${propAddress}` : ''}`,
        entityType: propertyId ? 'property' : 'contact',
        entityId: propertyId || contact.id
      });

      let emailConfirmation = null;
      if (email) {
        emailConfirmation = await sendEmail(db, {
          to: email,
          subject: `ProAction Properties — ${formType.replace('-', ' ').toUpperCase()} Submission Received`,
          text: `Hello ${fullName},\n\nThank you for submitting your ${formType.replace('-', ' ')} information to ProAction Properties.\nReference ID: ${submissionId}\n\nOur team will review your submission and follow up shortly.\n\nBest regards,\nProAction Properties`
        });
      }

      res.status(201).json({
        ok: true,
        submissionId,
        contactId: contact.id,
        contact: {
          id: contact.id,
          full_name: contact.full_name,
          category: contact.category,
          email: contact.email,
          phone: contact.phone
        },
        contactCreated,
        propertyId,
        propertyCreated,
        attachments: attachmentRecords,
        emailConfirmation
      });
    });
  });

  app.get('/api/form-submissions', requireAuth, (req, res) => {
    const { formType, contactId, propertyId } = req.query;
    let sql = `
      SELECT fs.*, c.full_name AS contact_name, c.category AS contact_category, p.address AS property_address
      FROM form_submissions fs
      LEFT JOIN contacts c ON c.id = fs.contact_id
      LEFT JOIN properties p ON p.id = fs.property_id
      WHERE 1=1
    `;
    const params = [];
    if (formType) { sql += ' AND fs.form_type = ?'; params.push(formType); }
    if (contactId) { sql += ' AND fs.contact_id = ?'; params.push(contactId); }
    if (propertyId) { sql += ' AND fs.property_id = ?'; params.push(propertyId); }
    sql += ' ORDER BY fs.created_at DESC';

    const submissions = db.prepare(sql).all(...params).map((s) => ({
      ...s,
      payload: JSON.parse(s.payload_json || '{}'),
      attachments: JSON.parse(s.attachments_json || '[]')
    }));
    res.json({ submissions });
  });

  /* ---------------- DOCUMENT VERSIONING, STATUS & CONTACT DOCS ---------------- */
  app.post('/api/contacts/:id/documents', requireAuth, upload.single('file'), (req, res) => {
    const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(req.params.id);
    if (!contact) return res.status(404).json({ error: 'Contact not found' });
    if (!req.file) return res.status(400).json({ error: 'File upload is required' });

    const propertyId = req.body.propertyId || null;
    const destFolder = propertyId ? propertyId : `contact-${contact.id}`;
    const targetDir = path.join(uploadDir, destFolder);
    fs.mkdirSync(targetDir, { recursive: true });
    const targetPath = path.join(targetDir, req.file.filename);
    if (req.file.path !== targetPath && fs.existsSync(req.file.path)) {
      fs.renameSync(req.file.path, targetPath);
    }

    const docId = uid('doc');
    const now = new Date().toISOString();
    const title = String(req.body.title || req.file.originalname).trim();
    const category = req.body.category || 'Other';
    const status = DOCUMENT_STATUSES.includes(req.body.status) ? req.body.status : 'Approved';
    const accessLevel = req.body.accessLevel || 'all';

    db.prepare(`
      INSERT INTO property_documents (
        id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
        category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
        uploaded_by_id, uploaded_by_name, notes, created_at
      ) VALUES (?, ?, ?, NULL, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      docId, propertyId, contact.id, docId, status, category, title,
      req.file.originalname, req.file.filename, req.file.mimetype || 'application/octet-stream',
      req.file.size, accessLevel, req.currentUser.id, req.currentUser.name, req.body.notes || '', now
    );

    recordAuditLog({
      entityType: 'document',
      entityId: docId,
      action: 'uploaded',
      summary: `Uploaded document "${title}" (v1) to contact ${contact.full_name}`,
      actor: req.currentUser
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

  app.post('/api/documents/:docId/versions', requireAuth, upload.single('file'), (req, res) => {
    const prev = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(req.params.docId);
    if (!prev) return res.status(404).json({ error: 'Original document not found' });
    if (!req.file) return res.status(400).json({ error: 'File upload is required' });

    const groupId = prev.document_group_id || prev.id;
    const maxVer = db.prepare('SELECT COALESCE(MAX(version_number), 1) AS v FROM property_documents WHERE document_group_id = ?').get(groupId).v;
    const nextVersion = maxVer + 1;

    const destFolder = prev.property_id ? prev.property_id : (prev.contact_id ? `contact-${prev.contact_id}` : 'general');
    const targetDir = path.join(uploadDir, destFolder);
    fs.mkdirSync(targetDir, { recursive: true });
    const targetPath = path.join(targetDir, req.file.filename);
    if (req.file.path !== targetPath && fs.existsSync(req.file.path)) {
      fs.renameSync(req.file.path, targetPath);
    }

    const newId = uid('doc');
    const now = new Date().toISOString();
    const nextStatus = req.body.status && DOCUMENT_STATUSES.includes(req.body.status) ? req.body.status : prev.status;

    db.prepare('UPDATE property_documents SET is_latest = 0 WHERE document_group_id = ? OR id = ?').run(groupId, prev.id);

    db.prepare(`
      INSERT INTO property_documents (
        id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
        category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
        uploaded_by_id, uploaded_by_name, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newId, prev.property_id, prev.contact_id, prev.stage_id, groupId, nextVersion, nextStatus,
      req.body.category || prev.category,
      req.body.title || prev.title,
      req.file.originalname,
      req.file.filename,
      req.file.mimetype || 'application/octet-stream',
      req.file.size,
      req.body.accessLevel || prev.access_level,
      req.currentUser.id,
      req.currentUser.name,
      req.body.notes || `Version ${nextVersion}`,
      now
    );

    if (prev.property_id) {
      logActivity(prev.property_id, {
        activityType: 'document_version_uploaded',
        title: `Uploaded v${nextVersion} of "${prev.title}"`,
        body: `Previous version preserved (${prev.original_filename}).`,
        stageId: prev.stage_id,
        author: req.currentUser
      });
    }

    recordAuditLog({
      entityType: 'document',
      entityId: newId,
      action: 'version_uploaded',
      summary: `Uploaded version v${nextVersion} of "${prev.title}"`,
      actor: req.currentUser,
      metadata: { documentGroupId: groupId, previousDocId: prev.id }
    });

    const created = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(newId);
    res.status(201).json({
      document: {
        ...created,
        canAccess: canAccessDocument(req.currentUser.role, created.access_level),
        downloadUrl: `/api/documents/${created.id}/download`
      }
    });
  });

  app.get('/api/documents/:docId/versions', requireAuth, (req, res) => {
    const doc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(req.params.docId);
    if (!doc) return res.status(404).json({ error: 'Document not found' });
    const groupId = doc.document_group_id || doc.id;
    const versions = db.prepare(`
      SELECT * FROM property_documents
      WHERE document_group_id = ? OR id = ?
      ORDER BY version_number DESC, created_at DESC
    `).all(groupId, doc.id).map((v) => ({
      ...v,
      canAccess: canAccessDocument(req.currentUser.role, v.access_level),
      downloadUrl: canAccessDocument(req.currentUser.role, v.access_level) ? `/api/documents/${v.id}/download` : null
    }));
    res.json({ versions });
  });

  /* ---------------- E-SIGNATURE SYSTEM ---------------- */
  app.get('/api/signatures', requireAuth, (req, res) => {
    const { status, propertyId, contactId } = req.query;
    let sql = `
      SELECT sr.*, c.full_name AS contact_name, p.address AS property_address
      FROM signature_requests sr
      LEFT JOIN contacts c ON c.id = sr.contact_id
      LEFT JOIN properties p ON p.id = sr.property_id
      WHERE 1=1
    `;
    const params = [];
    if (status) { sql += ' AND sr.status = ?'; params.push(status); }
    if (propertyId) { sql += ' AND sr.property_id = ?'; params.push(propertyId); }
    if (contactId) { sql += ' AND sr.contact_id = ?'; params.push(contactId); }
    sql += ' ORDER BY sr.created_at DESC';

    const requests = db.prepare(sql).all(...params);
    res.json({ signatureRequests: requests });
  });

  app.post('/api/signatures', requireAuth, upload.single('file'), async (req, res) => {
    if (!['Admin', 'Transaction Coordinator', 'Acquisitions'].includes(req.currentUser.role)) {
      return res.status(403).json({ error: 'Insufficient role permissions to send signature requests.' });
    }

    const {
      agreementType = AGREEMENT_TYPES[0],
      title,
      contactId = null,
      propertyId = null,
      signerName,
      signerEmail,
      agreementBody = '',
      expiresInDays = 14
    } = req.body || {};

    if (!title || !signerName || !signerEmail) {
      return res.status(400).json({ error: 'Agreement title, signer name, and signer email are required.' });
    }

    const reqId = uid('sig');
    const token = crypto.randomBytes(24).toString('hex');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + Number(expiresInDays || 14) * 86400000).toISOString();

    let sourceDocId = null;
    let docSha256 = crypto.createHash('sha256').update(String(agreementBody || title)).digest('hex');

    if (req.file) {
      const destFolder = propertyId ? propertyId : (contactId ? `contact-${contactId}` : 'signatures');
      const targetDir = path.join(uploadDir, destFolder);
      fs.mkdirSync(targetDir, { recursive: true });
      const targetPath = path.join(targetDir, req.file.filename);
      if (req.file.path !== targetPath && fs.existsSync(req.file.path)) {
        fs.renameSync(req.file.path, targetPath);
      }
      const fileBuf = fs.readFileSync(targetPath);
      docSha256 = crypto.createHash('sha256').update(fileBuf).digest('hex');

      sourceDocId = uid('doc');
      db.prepare(`
        INSERT INTO property_documents (
          id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
          category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
          uploaded_by_id, uploaded_by_name, notes, created_at
        ) VALUES (?, ?, ?, NULL, ?, 1, 1, 'Pending Review', 'Contracts & Agreements', ?, ?, ?, ?, ?, 'all', ?, ?, ?, ?)
      `).run(
        sourceDocId, propertyId || null, contactId || null, sourceDocId,
        `${title} (Unsigned Draft)`, req.file.originalname, req.file.filename,
        req.file.mimetype || 'application/pdf', req.file.size,
        req.currentUser.id, req.currentUser.name, `Prepared for signature (${reqId})`, now.toISOString()
      );
    }

    db.prepare(`
      INSERT INTO signature_requests (
        id, signing_token, agreement_type, title, contact_id, property_id, source_document_id,
        signer_name, signer_email, agreement_body, status, document_sha256,
        expires_at, created_by_id, created_by_name, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)
    `).run(
      reqId, token, agreementType, String(title).trim(),
      contactId || null, propertyId || null, sourceDocId,
      String(signerName).trim(), String(signerEmail).trim(),
      String(agreementBody || ''), docSha256, expiresAt,
      req.currentUser.id, req.currentUser.name, now.toISOString()
    );

    db.prepare(`
      INSERT INTO signature_audit_logs (id, signature_request_id, event_type, actor_name, actor_email, ip_address, user_agent, details, created_at)
      VALUES (?, ?, 'created', ?, ?, ?, ?, ?, ?)
    `).run(
      uid('sal'), reqId, req.currentUser.name, req.currentUser.email,
      req.ip || '', req.headers['user-agent'] || '',
      `Prepared ${agreementType} for ${signerName} (${signerEmail})`, now.toISOString()
    );

    const signingUrl = `${req.protocol}://${req.get('host')}/sign.html?token=${token}`;
    await sendEmail(db, {
      to: signerEmail,
      subject: `Signature Requested: ${title} — ProAction Properties`,
      text: `Hello ${signerName},\n\nProAction Properties has sent you "${title}" (${agreementType}) for electronic signature.\n\nPlease review and sign securely here:\n${signingUrl}\n\nThis link expires on ${expiresAt.slice(0, 10)}.\n\nThank you,\nProAction Properties`
    });

    if (propertyId) {
      logActivity(propertyId, {
        activityType: 'signature_requested',
        title: `Signature requested: ${title}`,
        body: `Sent ${agreementType} to ${signerName} (${signerEmail}).`,
        author: req.currentUser
      });
    }

    recordAuditLog({
      entityType: 'signature',
      entityId: reqId,
      action: 'sent',
      summary: `Sent signature request "${title}" to ${signerName} (${signerEmail})`,
      actor: req.currentUser
    });

    const created = db.prepare('SELECT * FROM signature_requests WHERE id = ?').get(reqId);
    res.status(201).json({ signatureRequest: created, signingPath: `/sign.html?token=${token}`, signingUrl });
  });

  app.get('/api/signatures/:id', requireAuth, (req, res) => {
    const sr = db.prepare(`
      SELECT sr.*, c.full_name AS contact_name, p.address AS property_address
      FROM signature_requests sr
      LEFT JOIN contacts c ON c.id = sr.contact_id
      LEFT JOIN properties p ON p.id = sr.property_id
      WHERE sr.id = ?
    `).get(req.params.id);
    if (!sr) return res.status(404).json({ error: 'Signature request not found' });
    const auditLogs = db.prepare('SELECT * FROM signature_audit_logs WHERE signature_request_id = ? ORDER BY created_at ASC').all(sr.id);
    res.json({ signatureRequest: sr, auditLogs });
  });

  app.post('/api/signatures/:id/void', requireAuth, (req, res) => {
    const sr = db.prepare('SELECT * FROM signature_requests WHERE id = ?').get(req.params.id);
    if (!sr) return res.status(404).json({ error: 'Signature request not found' });
    if (sr.status === 'signed') {
      return res.status(400).json({ error: 'Cannot void an already-signed document.' });
    }
    const now = new Date().toISOString();
    db.prepare("UPDATE signature_requests SET status = 'voided' WHERE id = ?").run(sr.id);
    db.prepare(`
      INSERT INTO signature_audit_logs (id, signature_request_id, event_type, actor_name, actor_email, details, created_at)
      VALUES (?, ?, 'voided', ?, ?, ?, ?)
    `).run(uid('sal'), sr.id, req.currentUser.name, req.currentUser.email, req.body?.reason || 'Voided by team', now);
    res.json({ ok: true });
  });

  // Public Client Signing Endpoints (Token-Gated)
  app.get('/api/sign/:token', (req, res) => {
    const sr = db.prepare('SELECT * FROM signature_requests WHERE signing_token = ?').get(req.params.token);
    if (!sr) return res.status(404).json({ error: 'Invalid or unknown signing link.' });
    if (sr.status === 'voided') return res.status(410).json({ error: 'This signature request has been voided.' });
    if (sr.expires_at && new Date(sr.expires_at).getTime() <= Date.now() && sr.status !== 'signed') {
      return res.status(410).json({ error: 'This signing link has expired.' });
    }

    const now = new Date().toISOString();
    if (sr.status === 'pending') {
      db.prepare("UPDATE signature_requests SET status = 'viewed', viewed_at = ? WHERE id = ?").run(now, sr.id);
      db.prepare(`
        INSERT INTO signature_audit_logs (id, signature_request_id, event_type, actor_name, actor_email, ip_address, user_agent, details, created_at)
        VALUES (?, ?, 'viewed', ?, ?, ?, ?, 'Signer opened signing link', ?)
      `).run(uid('sal'), sr.id, sr.signer_name, sr.signer_email, req.ip || '', req.headers['user-agent'] || '', now);
    }

    const refreshed = db.prepare('SELECT * FROM signature_requests WHERE id = ?').get(sr.id);
    res.json({
      id: refreshed.id,
      title: refreshed.title,
      agreementType: refreshed.agreement_type,
      signerName: refreshed.signer_name,
      signerEmail: refreshed.signer_email,
      agreementBody: refreshed.agreement_body,
      status: refreshed.status,
      hasSourceDocument: Boolean(refreshed.source_document_id),
      sourceDocumentUrl: refreshed.source_document_id ? `/api/sign/${req.params.token}/document` : null,
      signedPdfUrl: refreshed.signed_document_id ? `/api/sign/${req.params.token}/signed-pdf` : null,
      signedAt: refreshed.signed_at,
      documentSha256: refreshed.document_sha256,
      signedSha256: refreshed.signed_sha256
    });
  });

  app.get('/api/sign/:token/document', (req, res) => {
    const sr = db.prepare('SELECT * FROM signature_requests WHERE signing_token = ?').get(req.params.token);
    if (!sr || !sr.source_document_id) return res.status(404).json({ error: 'Source document not found' });
    const doc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(sr.source_document_id);
    if (!doc) return res.status(404).json({ error: 'Source document missing' });
    const filePath = resolveDocDiskPath(uploadDir, doc);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Stored file missing' });
    res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.original_filename.replace(/"/g, '')}"`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.get('/api/sign/:token/signed-pdf', (req, res) => {
    const sr = db.prepare('SELECT * FROM signature_requests WHERE signing_token = ?').get(req.params.token);
    if (!sr || !sr.signed_document_id) return res.status(404).json({ error: 'Signed PDF not available' });
    const doc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(sr.signed_document_id);
    if (!doc) return res.status(404).json({ error: 'Document record missing' });
    const filePath = resolveDocDiskPath(uploadDir, doc);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Signed PDF missing on disk' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.original_filename.replace(/"/g, '')}"`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.post('/api/sign/:token', async (req, res) => {
    const sr = db.prepare('SELECT * FROM signature_requests WHERE signing_token = ?').get(req.params.token);
    if (!sr) return res.status(404).json({ error: 'Invalid signing link.' });
    if (sr.status === 'voided') return res.status(410).json({ error: 'This signature request has been voided.' });
    if (sr.status === 'signed') return res.status(409).json({ error: 'This document has already been signed.' });
    if (sr.expires_at && new Date(sr.expires_at).getTime() <= Date.now()) {
      return res.status(410).json({ error: 'This signing link has expired.' });
    }

    const { signerName, signerEmail, consentAccepted, signatureDataUrl } = req.body || {};
    if (!consentAccepted) {
      return res.status(400).json({ error: 'Electronic signature consent must be accepted.' });
    }
    if (!signerName || !signerEmail || normalizeEmail(signerEmail) !== normalizeEmail(sr.signer_email)) {
      return res.status(400).json({ error: 'Signer name and matching email verification are required.' });
    }
    if (!signatureDataUrl || !String(signatureDataUrl).startsWith('data:image/png;base64,')) {
      return res.status(400).json({ error: 'A valid drawn signature PNG is required.' });
    }

    const sigPngBuffer = Buffer.from(String(signatureDataUrl).replace(/^data:image\/png;base64,/, ''), 'base64');
    if (sigPngBuffer.length < 100) {
      return res.status(400).json({ error: 'Signature capture appears empty. Please sign before submitting.' });
    }

    const sigDir = path.join(uploadDir, 'signatures');
    fs.mkdirSync(sigDir, { recursive: true });
    const sigPngName = `${sr.id}-sig.png`;
    fs.writeFileSync(path.join(sigDir, sigPngName), sigPngBuffer);

    let sourcePdfBuffer = null;
    if (sr.source_document_id) {
      const srcDoc = db.prepare('SELECT * FROM property_documents WHERE id = ?').get(sr.source_document_id);
      if (srcDoc && srcDoc.mime_type === 'application/pdf') {
        const srcPath = resolveDocDiskPath(uploadDir, srcDoc);
        if (fs.existsSync(srcPath)) sourcePdfBuffer = fs.readFileSync(srcPath);
      }
    }

    const now = new Date().toISOString();
    const consentText = 'I agree to conduct this transaction electronically under ESIGN/UETA and confirm that my electronic signature is legally binding.';
    const signerIp = req.ip || '';
    const signerUa = req.headers['user-agent'] || '';

    const signedPdfBuffer = await generateSignedPdf({
      sourcePdfBuffer,
      title: sr.title,
      agreementType: sr.agreement_type,
      agreementBody: sr.agreement_body,
      signerName: String(signerName).trim(),
      signerEmail: String(signerEmail).trim(),
      signedAt: now,
      signerIp,
      signerUserAgent: signerUa,
      documentSha256: sr.document_sha256,
      consentText,
      signaturePngBuffer: sigPngBuffer,
      requestId: sr.id
    });

    const signedSha256 = crypto.createHash('sha256').update(signedPdfBuffer).digest('hex');
    const destFolder = sr.property_id ? sr.property_id : (sr.contact_id ? `contact-${sr.contact_id}` : 'signatures');
    const targetDir = path.join(uploadDir, destFolder);
    fs.mkdirSync(targetDir, { recursive: true });
    const safeSlug = sr.title.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storedPdfName = `${Date.now()}-signed-${safeSlug}.pdf`;
    fs.writeFileSync(path.join(targetDir, storedPdfName), signedPdfBuffer);

    const signedDocId = uid('doc');
    db.prepare(`
      INSERT INTO property_documents (
        id, property_id, contact_id, stage_id, document_group_id, version_number, is_latest, status,
        category, title, original_filename, stored_filename, mime_type, size_bytes, access_level,
        uploaded_by_id, uploaded_by_name, notes, created_at
      ) VALUES (?, ?, ?, NULL, ?, 1, 1, 'Signed', 'Contracts & Agreements', ?, ?, ?, 'application/pdf', ?, 'all', NULL, ?, ?, ?)
    `).run(
      signedDocId,
      sr.property_id || null,
      sr.contact_id || null,
      sr.source_document_id || signedDocId,
      `${sr.title} (Signed)`,
      `${safeSlug}-signed.pdf`,
      storedPdfName,
      signedPdfBuffer.length,
      String(signerName).trim(),
      `Electronically signed by ${signerName} (${signerEmail}) on ${now}`,
      now
    );

    db.prepare(`
      UPDATE signature_requests
      SET status = 'signed', signer_name = ?, signed_document_id = ?, signed_sha256 = ?,
          signature_image_path = ?, consent_accepted = 1, consent_text = ?,
          signer_ip = ?, signer_user_agent = ?, signed_at = ?
      WHERE id = ?
    `).run(
      String(signerName).trim(), signedDocId, signedSha256, sigPngName,
      consentText, signerIp, signerUa, now, sr.id
    );

    db.prepare(`
      INSERT INTO signature_audit_logs (id, signature_request_id, event_type, actor_name, actor_email, ip_address, user_agent, details, created_at)
      VALUES (?, ?, 'signed', ?, ?, ?, ?, ?, ?)
    `).run(
      uid('sal'), sr.id, String(signerName).trim(), String(signerEmail).trim(),
      signerIp, signerUa, `Signed PDF generated (${signedDocId}, SHA-256: ${signedSha256})`, now
    );

    if (sr.property_id) {
      logActivity(sr.property_id, {
        activityType: 'document_signed',
        title: `Signed agreement received: ${sr.title}`,
        body: `Signed by ${signerName} (${signerEmail}). Signed PDF auto-attached (${signedDocId}).`,
        author: { id: null, name: String(signerName).trim() }
      });
    }

    recordAuditLog({
      entityType: 'signature',
      entityId: sr.id,
      action: 'signed',
      summary: `"${sr.title}" signed by ${signerName} (${signerEmail})`,
      actor: { id: null, name: String(signerName).trim() },
      metadata: { signedDocId, signedSha256 }
    });

    createNotification(db, {
      recipientUserId: sr.created_by_id || null,
      eventType: 'document_signed',
      title: `Signed Agreement: ${sr.title}`,
      message: `${signerName} (${signerEmail}) completed signing. Signed PDF attached.`,
      entityType: sr.property_id ? 'property' : 'contact',
      entityId: sr.property_id || sr.contact_id || sr.id
    });

    await sendEmail(db, {
      to: signerEmail,
      subject: `Completed: ${sr.title} — Signed Copy Confirmation`,
      text: `Hello ${signerName},\n\nYour electronic signature on "${sr.title}" (${sr.agreement_type}) has been recorded on ${now}.\nDocument SHA-256: ${signedSha256}\n\nThank you,\nProAction Properties`
    });

    res.json({
      ok: true,
      status: 'signed',
      signedAt: now,
      signedDocumentId: signedDocId,
      signedSha256,
      signedPdfUrl: `/api/sign/${req.params.token}/signed-pdf`
    });
  });

  /* ---------------- AUDIT LOGS, NOTIFICATIONS & DB BACKUP ---------------- */
  app.get('/api/audit-logs', requireAuth, (req, res) => {
    const { entityType, entityId, limit = 100 } = req.query;
    let sql = 'SELECT * FROM entity_audit_logs WHERE 1=1';
    const params = [];
    if (entityType) { sql += ' AND entity_type = ?'; params.push(entityType); }
    if (entityId) { sql += ' AND entity_id = ?'; params.push(entityId); }
    sql += ' ORDER BY created_at DESC LIMIT ?';
    params.push(Math.min(500, Number(limit) || 100));
    const logs = db.prepare(sql).all(...params);
    res.json({ logs });
  });

  app.get('/api/notifications', requireAuth, (req, res) => {
    checkDeadlinesAndGenerateNotifications(db);
    const rows = db.prepare(`
      SELECT * FROM notifications
      WHERE recipient_user_id IS NULL OR recipient_user_id = ?
      ORDER BY created_at DESC
      LIMIT 60
    `).all(req.currentUser.id);

    const outbox = req.currentUser.role === 'Admin'
      ? db.prepare('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 25').all()
      : [];

    res.json({
      notifications: rows,
      unreadCount: rows.filter((r) => !r.is_read).length,
      emailOutbox: outbox
    });
  });

  app.get('/api/emails/outbox', requireAuth, (req, res) => {
    const emails = db.prepare('SELECT * FROM email_outbox ORDER BY created_at DESC LIMIT 100').all();
    res.json({ emails });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req, res) => {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE recipient_user_id IS NULL OR recipient_user_id = ?').run(req.currentUser.id);
    res.json({ ok: true });
  });

  app.post('/api/notifications/check-deadlines', requireAuth, (req, res) => {
    const generated = checkDeadlinesAndGenerateNotifications(db);
    res.json({ ok: true, generated });
  });

  app.get('/api/admin/backup', requireAuth, requireAdmin, (req, res) => {
    const tmpBackup = path.join(uploadDir, `backup-${Date.now()}-${crypto.randomUUID().slice(0, 6)}.db`);
    try {
      const escaped = tmpBackup.replace(/'/g, "''");
      db.exec(`VACUUM INTO '${escaped}';`);
      const buf = fs.readFileSync(tmpBackup);
      fs.unlinkSync(tmpBackup);
      const stamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="proaction-crm-backup-${stamp}.db"`);
      res.send(buf);
    } catch (err) {
      if (fs.existsSync(tmpBackup)) fs.unlinkSync(tmpBackup);
      res.status(500).json({ error: `Backup failed: ${err.message}` });
    }
  });

  return {
    recordAuditLog,
    recordEntityDiffs,
    upsertContactFromSubmission,
    linkContactToProperty
  };
}

module.exports = { registerCrmModules, resolveDocDiskPath };
