const crypto = require('node:crypto');

function uid(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function logGhlSync(db, { direction, eventType, propertyId = null, status, payload = {}, responseText = '' }) {
  db.prepare(`
    INSERT INTO ghl_sync_logs (id, direction, event_type, property_id, status, payload_json, response_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uid('ghl'),
    direction,
    eventType,
    propertyId,
    status,
    JSON.stringify(payload),
    String(responseText).slice(0, 2000),
    new Date().toISOString()
  );
}

async function syncPropertyStageToGhl(db, property, targetStage) {
  const cfg = db.prepare('SELECT * FROM ghl_config WHERE id = 1').get();
  if (!cfg || !cfg.enabled || !cfg.auto_sync_stages) {
    return { synced: false, reason: 'GHL sync disabled' };
  }
  if (!property.ghl_opportunity_id || !cfg.api_token || !targetStage.ghl_stage_id) {
    logGhlSync(db, {
      direction: 'outbound',
      eventType: 'opportunity.stage_update',
      propertyId: property.id,
      status: 'skipped',
      payload: { stageId: targetStage.id, stageName: targetStage.name },
      responseText: 'Missing GHL opportunityId, stage mapping, or API token.'
    });
    return { synced: false, reason: 'Missing GHL mapping or token' };
  }

  const endpoint = `${cfg.api_base_url.replace(/\/$/, '')}/opportunities/${encodeURIComponent(property.ghl_opportunity_id)}`;
  const body = {
    pipelineId: cfg.pipeline_id || undefined,
    pipelineStageId: targetStage.ghl_stage_id
  };

  try {
    const res = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfg.api_token}`,
        Version: '2021-07-28',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    logGhlSync(db, {
      direction: 'outbound',
      eventType: 'opportunity.stage_update',
      propertyId: property.id,
      status: res.ok ? 'success' : 'error',
      payload: body,
      responseText: `${res.status}: ${text}`
    });
    return { synced: res.ok, status: res.status, response: text };
  } catch (err) {
    logGhlSync(db, {
      direction: 'outbound',
      eventType: 'opportunity.stage_update',
      propertyId: property.id,
      status: 'error',
      payload: body,
      responseText: err.message
    });
    return { synced: false, error: err.message };
  }
}

async function syncNoteToGhl(db, property, noteTitle, noteBody) {
  const cfg = db.prepare('SELECT * FROM ghl_config WHERE id = 1').get();
  if (!cfg || !cfg.enabled || !cfg.auto_sync_notes) {
    return { synced: false, reason: 'GHL note sync disabled' };
  }
  if (!property.ghl_contact_id || !cfg.api_token) {
    return { synced: false, reason: 'Missing GHL contactId or token' };
  }

  const endpoint = `${cfg.api_base_url.replace(/\/$/, '')}/contacts/${encodeURIComponent(property.ghl_contact_id)}/notes`;
  const payload = { body: `[ProAction CRM] ${noteTitle}\n${noteBody}`.trim() };

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.api_token}`,
        Version: '2021-07-28',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    logGhlSync(db, {
      direction: 'outbound',
      eventType: 'contact.note_created',
      propertyId: property.id,
      status: res.ok ? 'success' : 'error',
      payload,
      responseText: `${res.status}: ${text}`
    });
    return { synced: res.ok, status: res.status };
  } catch (err) {
    logGhlSync(db, {
      direction: 'outbound',
      eventType: 'contact.note_created',
      propertyId: property.id,
      status: 'error',
      payload,
      responseText: err.message
    });
    return { synced: false, error: err.message };
  }
}

function normalizeGhlWebhookPayload(body) {
  const custom = body.customData || body.customFields || {};
  return {
    ghlOpportunityId: body.opportunityId || body.opportunity_id || body.id || null,
    ghlContactId: body.contactId || body.contact_id || body.contact?.id || null,
    ghlLocationId: body.locationId || body.location_id || body.location?.id || null,
    ghlStageId: body.pipelineStageId || body.stageId || body.pipeline_stage_id || null,
    stageName: body.stageName || body.pipeline_stage_name || null,
    address: custom.property_address || body.property_address || body.address1 || body.address || body.title || '',
    city: custom.property_city || body.city || '',
    state: custom.property_state || body.state || '',
    zip: custom.property_zip || body.postalCode || body.zip || '',
    sellerName: body.full_name || body.contactName || [body.first_name, body.last_name].filter(Boolean).join(' ') || custom.seller_name || '',
    sellerPhone: body.phone || custom.seller_phone || '',
    sellerEmail: body.email || custom.seller_email || '',
    referralSource: custom.referral_source || body.referral_source || body.source || 'GoHighLevel Intake',
    foreclosureDate: custom.foreclosure_date || body.foreclosure_date || null,
    lenderName: custom.lender_name || body.lender_name || '',
    estimatedValue: custom.estimated_value ? Number(custom.estimated_value) : null,
    mortgageBalance: custom.mortgage_balance ? Number(custom.mortgage_balance) : null
  };
}

module.exports = {
  logGhlSync,
  syncPropertyStageToGhl,
  syncNoteToGhl,
  normalizeGhlWebhookPayload
};
