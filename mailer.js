require('dotenv').config();

const nodemailer = require('nodemailer');

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
}

function createTransport() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  if (process.env.SMTP_PASS === 'replace-with-a-gmail-app-password') return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

async function sendBookingEmails(booking, packageTitle, configuredAdminEmail) {
  const transport = createTransport();
  const sender = process.env.SMTP_FROM ||
    `"Maverick Link Tours and Travel" <${process.env.SMTP_USER}>`;
  const adminEmail = process.env.ADMIN_EMAIL ||
    'mavericklinktoursandtravel@gmail.com';
  if (!transport || !sender || !adminEmail) {
    return { sent: false, error: 'SMTP settings are incomplete.' };
  }

  const safeName = escapeHtml(booking.name);
  const safeReference = escapeHtml(booking.reference);
  const safePackage = escapeHtml(packageTitle);
  const safeDate = escapeHtml(booking.travel_date);
  const customerText = [
    `Hello ${booking.name},`,
    `We received your booking request ${booking.reference} for ${packageTitle}.`,
    `Travel date: ${booking.travel_date}`,
    `Travellers: ${booking.people}`,
    `Estimated total: KES ${Number(booking.total).toLocaleString('en-KE')}`,
    'Our team will contact you to confirm availability.'
  ].join('\n');
  const adminText = [
    `New booking request ${booking.reference}`,
    `Traveller: ${booking.name} (${booking.email}, ${booking.phone})`,
    `Package: ${packageTitle}`,
    `Travel date: ${booking.travel_date}`,
    `Travellers: ${booking.people}`,
    `Total: KES ${Number(booking.total).toLocaleString('en-KE')}`,
    `Notes: ${booking.notes || 'None'}`
  ].join('\n');

  try {
    await Promise.all([
      transport.sendMail({
        from: sender,
        to: booking.email,
        replyTo: process.env.ADMIN_EMAIL || 'mavericklinktoursandtravel@gmail.com',
        subject: `Booking request received: ${booking.reference}`,
        text: customerText,
        html: `<p>Hello ${safeName},</p><p>We received your booking request <strong>${safeReference}</strong> for ${safePackage}.</p><p>Travel date: ${safeDate}<br>Travellers: ${booking.people}<br>Estimated total: KES ${Number(booking.total).toLocaleString('en-KE')}</p><p>Our team will contact you to confirm availability.</p>`
      }),
      transport.sendMail({
        from: sender,
        to: adminEmail,
        replyTo: booking.email,
        subject: `New booking request: ${booking.reference}`,
        text: adminText,
        html: `<h2>New booking request ${safeReference}</h2><p>Traveller: ${safeName} (${escapeHtml(booking.email)}, ${escapeHtml(booking.phone)})</p><p>Package: ${safePackage}<br>Travel date: ${safeDate}<br>Travellers: ${booking.people}<br>Total: KES ${Number(booking.total).toLocaleString('en-KE')}</p><p>Notes: ${escapeHtml(booking.notes || 'None')}</p>`
      })
    ]);
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error.message };
  }
}

module.exports = { sendBookingEmails };
