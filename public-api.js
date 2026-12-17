const crypto = require('crypto');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('./db');
const { sendBookingEmails } = require('./mailer');
const {
  callbackTokenMatches,
  normalizeMpesaPhone,
  readDarajaConfiguration,
  requestStkPush
} = require('./daraja');

const router = express.Router();
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const allowedTourTypes = new Set(['Individual', 'Couple', 'Group']);

function cleanText(value, maxLength) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, maxLength)
    : '';
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    value >= new Date().toISOString().slice(0, 10);
}

function jsonArray(value) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    throw new Error('Stored package data is invalid.');
  }
}

function publicPackage(row) {
  const gallery = db.prepare(`
    SELECT image FROM package_images WHERE package_id = ? ORDER BY sort_order, id
  `).all(row.id).map(item => item.image);
  const type = row.type === 'all'
    ? ['Individual', 'Couple', 'Group']
    : [row.type.charAt(0).toUpperCase() + row.type.slice(1)];
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    destinationId: row.destination_id,
    destination: row.destination_name,
    location: row.location || row.destination_location || row.destination_name || '',
    summary: row.summary,
    description: row.description,
    price: row.price,
    days: row.days,
    type,
    itinerary: jsonArray(row.itinerary),
    inclusions: jsonArray(row.inclusions),
    exclusions: jsonArray(row.exclusions),
    image: row.image,
    gallery: gallery.length ? gallery : [row.image].filter(Boolean),
    status: row.status,
    cancel_reason: row.cancel_reason,
    featured: Boolean(row.featured),
    rating: row.rating
  };
}

router.get('/packages', (req, res) => {
  const rows = db.prepare(`
    SELECT p.*, d.name AS destination_name, d.location AS destination_location
    FROM packages p LEFT JOIN destinations d ON d.id = p.destination_id
    WHERE p.status != 'draft'
    ORDER BY p.sort_order, p.id
  `).all();
  res.json(rows.map(publicPackage));
});

router.get('/destinations', (req, res) => {
  const rows = db.prepare(`
    SELECT id, name, slug, location, image, description, featured
    FROM destinations
    WHERE status = 'active'
    ORDER BY sort_order, id
  `).all();
  res.json(rows.map(item => ({ ...item, featured: Boolean(item.featured) })));
});

router.get('/config', (req, res) => {
  const values = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(row => [row.key, row.value]));
  res.json({
    companyName: values.company_name || 'Maverick Link Tours and Travel',
    tagline: values.tagline || 'Beyond Destinations, Into Experiences.',
    whatsappNumber: values.whatsapp_number || process.env.WHATSAPP_NUMBER || '254793830217',
    contactEmail: values.contact_email || process.env.CONTACT_EMAIL || 'mavericklinktoursandtravel@gmail.com',
    contactPhone: values.contact_phone || process.env.CONTACT_PHONE || '0793 830217',
    instagramUrl: values.instagram_url || '',
    facebookUrl: values.facebook_url || '',
    linkedinUrl: values.linkedin_url || '',
    heroImage: values.hero_image || '',
    groupDiscountPercent: Number(values.group_discount_percent || 10),
    aboutText: values.about_text || ''
  });
});

router.post('/bookings', async (req, res, next) => {
  const body = req.body || {};
  const name = cleanText(body.name, 120);
  const phone = cleanText(body.phone, 40);
  const email = cleanText(body.email, 160).toLowerCase();
  const packageSlug = cleanText(body.packageSlug, 120).toLowerCase();
  const travelDate = cleanText(body.travelDate, 10);
  const people = Number(body.people);
  const tourType = cleanText(body.tourType, 30);
  const notes = cleanText(body.notes, 1500);

  if (!name || !phone || !/^[+()\d\s-]{7,40}$/.test(phone) ||
      !emailPattern.test(email) || !packageSlug || !validDate(travelDate) ||
      !Number.isInteger(people) || people < 1 || people > 30 ||
      !allowedTourTypes.has(tourType)) {
    return res.status(400).json({ error: 'Please complete all required fields with valid details.' });
  }

  const selected = db.prepare(`
    SELECT id, title, price, type, status FROM packages WHERE slug = ?
  `).get(packageSlug);
  if (!selected) return res.status(400).json({ error: 'Please select a valid tour package.' });
  if (selected.status === 'cancelled') {
    return res.status(400).json({ error: 'This trip has been cancelled and cannot be booked.' });
  }
  if (selected.status === 'sold_out') {
    return res.status(400).json({ error: 'This trip is sold out and cannot be booked.' });
  }
  if (selected.status !== 'active') {
    return res.status(400).json({ error: 'This trip is not currently available for booking.' });
  }
  if (selected.type !== 'all' && selected.type !== tourType.toLowerCase()) {
    return res.status(400).json({ error: 'The selected travel style is not available for this package.' });
  }

  const settings = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map(row => [row.key, row.value]));
  const discountPercent = Number(settings.group_discount_percent || 10);
  const subtotal = selected.price * people;
  const discount = people >= 5 ? Math.round(subtotal * discountPercent / 100) : 0;
  const total = subtotal - discount;
  const createdAt = new Date().toISOString();
  let booking;
  try {
    booking = db.transaction(() => {
      const savedCounter = db.prepare("SELECT value FROM settings WHERE key = 'booking_reference_counter'").get();
      const sequence = savedCounter
        ? Number(savedCounter.value)
        : db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS next_id FROM bookings').get().next_id;
      if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error('Booking reference counter is invalid.');
      const reference = `MLT-${String(sequence).padStart(5, '0')}`;
      const result = db.prepare(`
        INSERT INTO bookings
          (reference, package_id, name, phone, email, travel_date, people, tour_type, notes, total, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(reference, selected.id, name, phone, email, travelDate, people, tourType, notes, total, createdAt);
      db.prepare(`
        INSERT INTO settings (key, value, updated_at) VALUES ('booking_reference_counter', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(String(sequence + 1), createdAt);
      return {
        id: Number(result.lastInsertRowid),
        reference,
        package_id: selected.id,
        name,
        phone,
        email,
        travel_date: travelDate,
        people,
        tour_type: tourType,
        notes,
        total,
        status: 'pending',
        created_at: createdAt
      };
    }).immediate();
  } catch (error) {
    return next(error);
  }

  const adminEmail = process.env.ADMIN_EMAIL ||
    'mavericklinktoursandtravel@gmail.com';
  let emailResult;
  try {
    emailResult = await sendBookingEmails(booking, selected.title, adminEmail);
  } catch (error) {
    emailResult = { sent: false, error: error.message };
  }
  if (!emailResult.sent) console.error(`Booking email delivery failed for ${booking.reference}: ${emailResult.error}`);
  res.status(201).json({
    message: 'Your trip request has been received.',
    reference: booking.reference,
    subtotal,
    discount,
    discountPercent: people >= 5 ? discountPercent : 0,
    total,
    emailSent: emailResult.sent,
    emailWarning: emailResult.sent ? '' : 'Your booking is saved, but we could not send the confirmation email. Our team will follow up.'
  });
});

router.post('/contact', (req, res) => {
  const body = req.body || {};
  const name = cleanText(body.name, 120);
  const email = cleanText(body.email, 160).toLowerCase();
  const phone = cleanText(body.phone, 40);
  const subject = cleanText(body.subject, 160);
  const message = cleanText(body.message, 3000);
  if (!name || !emailPattern.test(email) || (phone && !/^[+()\d\s-]{7,40}$/.test(phone)) || !message) {
    return res.status(400).json({ error: 'Please provide your name, a valid email, and a message.' });
  }

  const reference = `MSG-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  db.prepare(`
    INSERT INTO messages (reference, name, email, phone, subject, message, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(reference, name, email, phone, subject, message, new Date().toISOString());
  res.status(201).json({ message: 'Thanks for reaching out. Our team will be in touch soon.', reference });
});

const stkPushRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many M-Pesa payment attempts. Please try again later.' }
});

router.post('/mpesa/stkpush', stkPushRateLimit, async (req, res, next) => {
  const body = req.body || {};
  const reference = cleanText(body.reference, 30).toUpperCase();
  const phone = normalizeMpesaPhone(body.phone);
  if (!/^MLT-\d{5,}$/.test(reference) || !phone) {
    return res.status(400).json({ error: 'Enter a valid booking reference and Kenyan 07 phone number.' });
  }

  const booking = db.prepare(`
    SELECT id, reference, total, status FROM bookings WHERE reference = ?
  `).get(reference);
  if (!booking) return res.status(404).json({ error: 'Booking reference not found.' });
  if (booking.status === 'paid') return res.status(409).json({ error: 'This booking has already been paid.' });
  if (booking.status === 'cancelled') return res.status(409).json({ error: 'This booking has been cancelled.' });
  if (!Number.isSafeInteger(booking.total) || booking.total < 1) {
    return res.status(400).json({ error: 'This booking does not have a payable total.' });
  }

  let configuration;
  try {
    configuration = readDarajaConfiguration();
  } catch (error) {
    console.error('M-Pesa configuration is incomplete:', error.message);
    return res.status(503).json({ error: 'M-Pesa payments are not configured yet. Please contact our team.' });
  }

  const now = new Date();
  const expiredBefore = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  db.prepare(`
    UPDATE mpesa_transactions
    SET status = 'failed', result_desc = 'Payment request expired.', updated_at = ?
    WHERE booking_id = ? AND status IN ('initiating', 'pending') AND datetime(created_at) <= datetime(?)
  `).run(now.toISOString(), booking.id, expiredBefore);
  const outstanding = db.prepare(`
    SELECT id FROM mpesa_transactions
    WHERE booking_id = ? AND status IN ('initiating', 'pending')
  `).get(booking.id);
  if (outstanding) {
    return res.status(409).json({ error: 'A payment prompt is already in progress for this booking.' });
  }

  let transactionId;
  try {
    const result = db.prepare(`
      INSERT INTO mpesa_transactions (booking_id, phone, amount, status, created_at, updated_at)
      VALUES (?, ?, ?, 'initiating', ?, ?)
    `).run(booking.id, phone, booking.total, now.toISOString(), now.toISOString());
    transactionId = Number(result.lastInsertRowid);
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return res.status(409).json({ error: 'A payment prompt is already in progress for this booking.' });
    }
    return next(error);
  }

  let darajaResponse;
  try {
    darajaResponse = await requestStkPush(configuration, booking, phone);
  } catch (error) {
    db.prepare(`
      UPDATE mpesa_transactions SET status = 'failed', result_desc = ?, updated_at = ?
      WHERE id = ? AND status = 'initiating'
    `).run(cleanText(error.message, 500), new Date().toISOString(), transactionId);
    console.error(`M-Pesa STK push failed for ${reference}: ${error.message}`);
    return res.status(502).json({ error: 'Unable to start the M-Pesa prompt. Please try again later.' });
  }

  db.prepare(`
    UPDATE mpesa_transactions
    SET checkout_request_id = ?, merchant_request_id = ?, status = 'pending', updated_at = ?
    WHERE id = ? AND status = 'initiating'
  `).run(
    cleanText(darajaResponse.CheckoutRequestID, 160),
    cleanText(darajaResponse.MerchantRequestID, 160),
    new Date().toISOString(),
    transactionId
  );
  res.status(202).json({
    message: cleanText(darajaResponse.CustomerMessage, 180) ||
      'Check your phone and enter your M-Pesa PIN to approve the payment.',
    reference,
    status: 'pending'
  });
});


router.post('/mpesa/callback', (req, res, next) => {
  const expectedToken = process.env.MPESA_CALLBACK_TOKEN || '';
  if (!callbackTokenMatches(req.query.token, expectedToken) || expectedToken.length < 32) {
    return res.status(403).json({ error: 'Invalid callback token.' });
  }

  const callback = req.body && req.body.Body && req.body.Body.stkCallback;
  const checkoutRequestId = callback && cleanText(callback.CheckoutRequestID, 160);
  const resultCode = callback && Number(callback.ResultCode);
  if (!checkoutRequestId || !Number.isSafeInteger(resultCode) || resultCode < 0) {
    return res.status(400).json({ error: 'Invalid M-Pesa callback payload.' });
  }

  try {
    const payment = db.prepare(`
      SELECT id, booking_id, phone, amount, status
      FROM mpesa_transactions WHERE checkout_request_id = ?
    `).get(checkoutRequestId);

    if (!payment) {
      console.warn(`Ignored M-Pesa callback for unknown checkout request ${checkoutRequestId}.`);
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    if (payment.status === 'paid') {
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    const metadataItems = callback.CallbackMetadata && callback.CallbackMetadata.Item;
    const metadata = new Map((Array.isArray(metadataItems) ? metadataItems : [])
      .filter(item => item && typeof item.Name === 'string')
      .map(item => [item.Name, item.Value]));

    const receipt = cleanText(metadata.get('MpesaReceiptNumber'), 40);
    const callbackPhone = normalizeMpesaPhone(metadata.get('PhoneNumber'));
    const callbackAmount = Number(metadata.get('Amount'));

    const paymentSucceeded = resultCode === 0;
    const detailsMatch = paymentSucceeded &&
      Number.isSafeInteger(callbackAmount) && callbackAmount === payment.amount &&
      callbackPhone === payment.phone && Boolean(receipt);

    const paymentStatus = detailsMatch ? 'paid' : 'failed';
    const resultDescription = paymentSucceeded && !detailsMatch
      ? 'Payment confirmation did not match the requested amount or phone.'
      : cleanText(callback.ResultDesc, 500) ||
        (detailsMatch ? 'Payment completed.' : 'Payment failed.');

    const now = new Date().toISOString();

    db.transaction(() => {
      db.prepare(`
        UPDATE mpesa_transactions
        SET status = ?, result_code = ?, result_desc = ?, mpesa_receipt_number = ?,
            raw_callback = ?, updated_at = ?
        WHERE id = ?
      `).run(
        paymentStatus,
        resultCode,
        resultDescription,
        detailsMatch ? receipt : '',
        JSON.stringify(req.body),
        now,
        payment.id
      );

      if (detailsMatch) {
        const booking = db.prepare(`
          SELECT status FROM bookings WHERE id = ?
        `).get(payment.booking_id);

        if (booking && booking.status === 'cancelled') {
          db.prepare(`
            UPDATE bookings
            SET payment_review_required = 1
            WHERE id = ?
          `).run(payment.booking_id);
        } else if (booking) {
          db.prepare(`
            UPDATE bookings
            SET status = 'paid'
            WHERE id = ?
          `).run(payment.booking_id);
        }
      }
    }).immediate();

    res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
