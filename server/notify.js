const crypto = require('node:crypto');
const nodemailer = require('nodemailer');

function uid(prefix) {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function createNotification(db, { recipientUserId = null, eventType, title, message, entityType = null, entityId = null }) {
  const id = uid('ntf');
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO notifications (id, recipient_user_id, event_type, title, message, entity_type, entity_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(id, recipientUserId, eventType, title, message, entityType, entityId, now);
  return id;
}

async function sendEmail(db, { to, subject, text }) {
  const id = uid('eml');
  const now = new Date().toISOString();
  if (!to || !String(to).includes('@')) {
    return { id, status: 'skipped' };
  }

  const host = process.env.SMTP_HOST;
  if (!host) {
    db.prepare(`
      INSERT INTO email_outbox (id, recipient_email, subject, body_text, status, error_text, created_at)
      VALUES (?, ?, ?, ?, 'logged_local', 'SMTP_HOST not configured; recorded in local email outbox.', ?)
    `).run(id, String(to).trim(), subject, text, now);
    return { id, status: 'logged_local' };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
        : undefined
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || 'noreply@proactionproperties.com',
      to: String(to).trim(),
      subject,
      text
    });
    db.prepare(`
      INSERT INTO email_outbox (id, recipient_email, subject, body_text, status, error_text, created_at)
      VALUES (?, ?, ?, ?, 'sent', '', ?)
    `).run(id, String(to).trim(), subject, text, now);
    return { id, status: 'sent' };
  } catch (err) {
    db.prepare(`
      INSERT INTO email_outbox (id, recipient_email, subject, body_text, status, error_text, created_at)
      VALUES (?, ?, ?, ?, 'error', ?, ?)
    `).run(id, String(to).trim(), subject, text, err.message, now);
    return { id, status: 'error', error: err.message };
  }
}

function checkDeadlinesAndGenerateNotifications(db) {
  const todayStr = new Date().toISOString().slice(0, 10);
  const soonDate = new Date();
  soonDate.setDate(soonDate.getDate() + 2);
  const soonStr = soonDate.toISOString().slice(0, 10);

  let generated = 0;

  // 1. Overdue checklist tasks
  const overdueTasks = db.prepare(`
    SELECT c.id, c.property_id, c.title, c.due_date, c.assigned_to_id, p.address
    FROM property_checklist_items c
    JOIN properties p ON p.id = c.property_id
    WHERE p.status = 'active' AND c.is_completed = 0 AND c.due_date IS NOT NULL AND c.due_date < ?
  `).all(todayStr);

  for (const t of overdueTasks) {
    const exists = db.prepare(`
      SELECT id FROM notifications
      WHERE event_type = 'task_overdue' AND entity_id = ? AND created_at >= ?
      LIMIT 1
    `).get(t.id, todayStr);
    if (!exists) {
      createNotification(db, {
        recipientUserId: t.assigned_to_id || null,
        eventType: 'task_overdue',
        title: `Overdue Task: ${t.title}`,
        message: `${t.address} — task was due on ${t.due_date}.`,
        entityType: 'property',
        entityId: t.property_id
      });
      generated += 1;
    }
  }

  // 2. Upcoming checklist deadlines (due within 48 hours)
  const upcomingTasks = db.prepare(`
    SELECT c.id, c.property_id, c.title, c.due_date, c.assigned_to_id, p.address
    FROM property_checklist_items c
    JOIN properties p ON p.id = c.property_id
    WHERE p.status = 'active' AND c.is_completed = 0 AND c.due_date IS NOT NULL AND c.due_date >= ? AND c.due_date <= ?
  `).all(todayStr, soonStr);

  for (const t of upcomingTasks) {
    const exists = db.prepare(`
      SELECT id FROM notifications
      WHERE event_type = 'task_due_soon' AND entity_id = ? AND created_at >= ?
      LIMIT 1
    `).get(t.id, todayStr);
    if (!exists) {
      createNotification(db, {
        recipientUserId: t.assigned_to_id || null,
        eventType: 'task_due_soon',
        title: `Upcoming Task Deadline: ${t.title}`,
        message: `${t.address} — due on ${t.due_date}.`,
        entityType: 'property',
        entityId: t.property_id
      });
      generated += 1;
    }
  }

  // 3. Approaching foreclosure dates (<= 14 days)
  const in14 = new Date();
  in14.setDate(in14.getDate() + 14);
  const in14Str = in14.toISOString().slice(0, 10);
  const fcProps = db.prepare(`
    SELECT id, address, foreclosure_date, assigned_member_id
    FROM properties
    WHERE status = 'active' AND foreclosure_date IS NOT NULL AND foreclosure_date <= ?
  `).all(in14Str);

  for (const p of fcProps) {
    const exists = db.prepare(`
      SELECT id FROM notifications
      WHERE event_type = 'foreclosure_deadline' AND entity_id = ? AND created_at >= ?
      LIMIT 1
    `).get(p.id, todayStr);
    if (!exists) {
      createNotification(db, {
        recipientUserId: p.assigned_member_id || null,
        eventType: 'foreclosure_deadline',
        title: `Foreclosure Deadline Alert: ${p.address}`,
        message: `Foreclosure auction date is ${p.foreclosure_date}. Verify postponement or lender status.`,
        entityType: 'property',
        entityId: p.id
      });
      generated += 1;
    }
  }

  return generated;
}

module.exports = {
  createNotification,
  sendEmail,
  checkDeadlinesAndGenerateNotifications
};
