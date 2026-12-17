const bcrypt = require('bcrypt');
const express = require('express');
const db = require('./db');
const { removeImage, saveImages, upload } = require('./uploads');

const router = express.Router();
const bookingStatuses = new Set(['pending', 'confirmed', 'paid', 'cancelled']);
const settingFields = {
  company_name: 160,
  tagline: 300,
  whatsapp_number: 40,
  contact_email: 160,
  contact_phone: 40,
  instagram_url: 500,
  facebook_url: 500,
  linkedin_url: 500,
  about_text: 10000
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function cleanText(value, label, maxLength, required) {
  if (typeof value !== 'string') {
    if (required) throw new HttpError(400, `${label} is required.`);
    return '';
  }
  const result = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (required && !result) throw new HttpError(400, `${label} is required.`);
  if (result.length > maxLength) throw new HttpError(400, `${label} is too long.`);
  return result;
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 160;
}

function recordId(value, label) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, `${label} is invalid.`);
  return id;
}

function settingValues() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(rows.map(row => [row.key, row.value]));
}

function validDate(value, label) {
  if (!value) return '';
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00.000Z`)
    : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `${label} must be a valid YYYY-MM-DD date.`);
  }
  return value;
}

function csvCell(value) {
  let text = String(value == null ? '' : value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function bookingQuery(where, values) {
  return db.prepare(`
    SELECT b.*, p.title AS package_title
    FROM bookings b LEFT JOIN packages p ON p.id = b.package_id
    ${where}
    ORDER BY b.created_at DESC, b.id DESC
  `).all(...values);
}

router.get('/overview', (req, res) => {
  const newBookings = db.prepare("SELECT COUNT(*) AS count FROM bookings WHERE status = 'pending'").get().count;
  const activePackages = db.prepare("SELECT COUNT(*) AS count FROM packages WHERE status = 'active'").get().count;
  const revenue = db.prepare("SELECT COALESCE(SUM(total), 0) AS total FROM bookings WHERE status IN ('confirmed', 'paid')").get().total;
  const latest = bookingQuery('', []).slice(0, 10);
  res.json({ newBookings, activePackages, revenueEstimate: revenue, latestBookings: latest });
});

router.get('/bookings/export.csv', (req, res, next) => {
  try {
    const status = cleanText(String(req.query.status || ''), 'Status', 20, false);
    if (status && !bookingStatuses.has(status)) throw new HttpError(400, 'Choose a valid booking status.');
    const from = validDate(String(req.query.from || ''), 'Start date');
    const to = validDate(String(req.query.to || ''), 'End date');
    const packageId = req.query.package_id
      ? recordId(req.query.package_id, 'Package')
      : null;
    const conditions = [];
    const values = [];
    if (status) { conditions.push('b.status = ?'); values.push(status); }
    if (from) { conditions.push('b.travel_date >= ?'); values.push(from); }
    if (to) { conditions.push('b.travel_date <= ?'); values.push(to); }
    if (packageId) { conditions.push('b.package_id = ?'); values.push(packageId); }
    const rows = bookingQuery(conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values);
    const headings = ['Reference', 'Traveller', 'Email', 'Phone', 'Package', 'Travel date', 'People', 'Travel type', 'Total KES', 'Status', 'Created at'];
    const lines = [headings, ...rows.map(row => [
      row.reference, row.name, row.email, row.phone, row.package_title,
      row.travel_date, row.people, row.tour_type, row.total, row.status, row.created_at
    ])].map(row => row.map(csvCell).join(','));
    res.type('text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="maverick-bookings.csv"');
    res.send(`\uFEFF${lines.join('\r\n')}`);
  } catch (error) {
    next(error);
  }
});

router.get('/bookings', (req, res, next) => {
  try {
    const status = cleanText(String(req.query.status || ''), 'Status', 20, false);
    if (status && !bookingStatuses.has(status)) throw new HttpError(400, 'Choose a valid booking status.');
    const from = validDate(String(req.query.from || ''), 'Start date');
    const to = validDate(String(req.query.to || ''), 'End date');
    const packageId = req.query.package_id
      ? recordId(req.query.package_id, 'Package')
      : null;
    const conditions = [];
    const values = [];
    if (status) { conditions.push('b.status = ?'); values.push(status); }
    if (from) { conditions.push('b.travel_date >= ?'); values.push(from); }
    if (to) { conditions.push('b.travel_date <= ?'); values.push(to); }
    if (packageId) { conditions.push('b.package_id = ?'); values.push(packageId); }
    res.json(bookingQuery(conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', values));
  } catch (error) {
    next(error);
  }
});

router.get('/bookings/:id', (req, res, next) => {
  try {
    const id = recordId(req.params.id, 'Booking ID');
    const booking = bookingQuery('WHERE b.id = ?', [id])[0];
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    res.json(booking);
  } catch (error) {
    next(error);
  }
});


router.patch('/bookings/:id', (req, res, next) => {
  try {
    const id = recordId(req.params.id, 'Booking ID');
    const current = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!current) return res.status(404).json({ error: 'Booking not found.' });

    const status = req.body.status === undefined
      ? current.status
      : cleanText(req.body.status, 'Status', 20, true).toLowerCase();

    if (!bookingStatuses.has(status)) {
      throw new HttpError(400, 'Choose a valid booking status.');
    }

    const adminNotes = req.body.admin_notes === undefined
      ? current.admin_notes
      : cleanText(req.body.admin_notes, 'Private notes', 5000, false);

    db.transaction(() => {
      db.prepare(`
        UPDATE bookings
        SET status = ?,
            admin_notes = ?,
            payment_review_required = CASE
              WHEN ? = 'cancelled'
                AND EXISTS (
                  SELECT 1
                  FROM mpesa_transactions
                  WHERE booking_id = bookings.id
                    AND status = 'paid'
                )
              THEN 1
              ELSE payment_review_required
            END
        WHERE id = ?
      `).run(status, adminNotes, status, id);
    }).immediate();

    res.json(bookingQuery('WHERE b.id = ?', [id])[0]);
  } catch (error) {
    next(error);
  }
});


router.get('/messages', (req, res, next) => {
  try {
    const filter = cleanText(String(req.query.read || ''), 'Read filter', 10, false);
    if (filter && !['read', 'unread'].includes(filter)) throw new HttpError(400, 'Choose a valid read filter.');
    const search = cleanText(String(req.query.q || ''), 'Search', 120, false);
    const values = [];
    const conditions = [];
    if (filter) conditions.push(`is_read = ${filter === 'read' ? 1 : 0}`);
    if (search) {
      conditions.push('(name LIKE ? OR email LIKE ? OR subject LIKE ? OR message LIKE ?)');
      const term = `%${search}%`;
      values.push(term, term, term, term);
    }
    const rows = db.prepare(`
      SELECT id, reference, name, email, phone, subject, message, is_read, created_at
      FROM messages
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY is_read ASC, created_at DESC, id DESC
    `).all(...values);
    res.json(rows.map(row => ({ ...row, is_read: Boolean(row.is_read) })));
  } catch (error) {
    next(error);
  }
});

router.get('/messages/:id', (req, res, next) => {
  try {
    const id = recordId(req.params.id, 'Message ID');
    const item = db.prepare(`
      SELECT id, reference, name, email, phone, subject, message, is_read, created_at
      FROM messages WHERE id = ?
    `).get(id);
    if (!item) return res.status(404).json({ error: 'Message not found.' });
    res.json({ ...item, is_read: Boolean(item.is_read) });
  } catch (error) {
    next(error);
  }
});

router.patch('/messages/:id/read', (req, res, next) => {
  try {
    const id = recordId(req.params.id, 'Message ID');
    const result = db.prepare('UPDATE messages SET is_read = 1 WHERE id = ?').run(id);
    if (!result.changes) return res.status(404).json({ error: 'Message not found.' });
    res.json({ id, is_read: true });
  } catch (error) {
    next(error);
  }
});

router.get('/settings', (req, res) => {
  res.json(settingValues());
});

router.put('/settings', upload.single('hero_image'), asyncRoute(async (req, res) => {
  const current = settingValues();
  const values = {};
  Object.entries(settingFields).forEach(([key, maxLength]) => {
    values[key] = cleanText(req.body[key] === undefined ? current[key] || '' : req.body[key], key, maxLength, key === 'company_name');
  });
  if (!validEmail(values.contact_email)) throw new HttpError(400, 'Enter a valid contact email address.');
  values.whatsapp_number = values.whatsapp_number.replace(/[^\d+]/g, '');
  if (values.whatsapp_number.length < 7 || values.whatsapp_number.length > 16) {
    throw new HttpError(400, 'Enter a valid WhatsApp number.');
  }

  const socialFields = ['instagram_url', 'facebook_url', 'linkedin_url'];
  socialFields.forEach(key => {
    if (!values[key]) return;
    let url;
    try { url = new URL(values[key]); } catch (error) { throw new HttpError(400, `${key} must be a valid HTTPS URL.`); }
    if (url.protocol !== 'https:') throw new HttpError(400, `${key} must be a valid HTTPS URL.`);
    values[key] = url.toString();
  });

  const discount = Number(req.body.group_discount_percent === undefined
    ? current.group_discount_percent || 10
    : req.body.group_discount_percent);
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) {
    throw new HttpError(400, 'Group discount must be between 0 and 100 percent.');
  }
  values.group_discount_percent = String(Math.round(discount * 100) / 100);
  const oldHero = current.hero_image || '';
  const newHero = req.file ? (await saveImages([req.file]))[0] : oldHero;
  const now = new Date().toISOString();
  const updateSetting = db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `);
  try {
    db.transaction(() => {
      Object.entries(values).forEach(([key, value]) => updateSetting.run(key, value, now));
      updateSetting.run('hero_image', newHero, now);
    })();
  } catch (error) {
    if (newHero !== oldHero) removeImage(newHero);
    throw error;
  }
  if (newHero !== oldHero) removeImage(oldHero);
  res.json(settingValues());
}));

router.get('/admins', (req, res) => {
  res.json(db.prepare('SELECT id, email, created_at FROM admins ORDER BY email').all());
});

router.post('/admins', asyncRoute(async (req, res) => {
  const email = cleanText(req.body.email, 'Email', 160, true).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!validEmail(email)) throw new HttpError(400, 'Enter a valid email address.');
  if (password.length < 12 || password.length > 200) {
    throw new HttpError(400, 'Password must be between 12 and 200 characters.');
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const result = db.prepare('INSERT INTO admins (email, password_hash, created_at) VALUES (?, ?, ?)')
    .run(email, passwordHash, new Date().toISOString());
  res.status(201).json(db.prepare('SELECT id, email, created_at FROM admins WHERE id = ?').get(result.lastInsertRowid));
}));

router.delete('/admins/:id', (req, res, next) => {
  try {
    const id = recordId(req.params.id, 'Admin ID');
    if (id === req.admin.id) throw new HttpError(400, 'You cannot remove your own admin account.');
    const count = db.prepare('SELECT COUNT(*) AS count FROM admins').get().count;
    if (count <= 1) throw new HttpError(400, 'The last admin account cannot be removed.');
    const result = db.prepare('DELETE FROM admins WHERE id = ?').run(id);
    if (!result.changes) return res.status(404).json({ error: 'Admin not found.' });
    res.json({ message: 'Admin removed.' });
  } catch (error) {
    next(error);
  }
});

router.post('/admins/password', asyncRoute(async (req, res) => {
  const currentPassword = typeof req.body.current_password === 'string' ? req.body.current_password : '';
  const newPassword = typeof req.body.new_password === 'string' ? req.body.new_password : '';
  if (newPassword.length < 12 || newPassword.length > 200) {
    throw new HttpError(400, 'New password must be between 12 and 200 characters.');
  }
  const admin = db.prepare('SELECT password_hash FROM admins WHERE id = ?').get(req.admin.id);
  if (!admin || !(await bcrypt.compare(currentPassword, admin.password_hash))) {
    throw new HttpError(400, 'Current password is incorrect.');
  }
  const hash = await bcrypt.hash(newPassword, 12);
  db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, req.admin.id);
  res.json({ message: 'Password updated.' });
}));

module.exports = router;
