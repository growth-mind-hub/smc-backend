import nodemailer from 'nodemailer';
import { Router } from 'express';
import { requireAdmin } from '../../middleware/admin.js';
import { sendError } from '../../middleware/errors.js';
import { bookingCalendar } from './booking-calendar.js';

const emailAddress = value => typeof value === 'string' && value.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
const bookingInbox = 'booking@singaporemaxicabs.com.sg';
const supportWhatsappUrl = 'https://wa.me/6588006006';
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

export function bookingEmailContent(booking, calendar = null) {
  const calendarLinks = calendar ? [['Google Calendar', calendar.google], ['Outlook Calendar', calendar.outlook]] : [];
  const calendarText = calendar ? `\n\nAdd to calendar\n${calendarLinks.map(([label, url]) => `${label}: ${url}`).join('\n')}\nFor Apple Calendar or another calendar app, open the attached pickup-calendar.ics file.` : '';
  const calendarHtml = calendar ? `<h3>Add to calendar</h3><p>${calendarLinks.map(([label, url]) =>
    `<a href="${escapeHtml(url)}" style="display:inline-block;background:#174a73;color:#fff;padding:10px 14px;margin:0 8px 8px 0;text-decoration:none;border-radius:4px">${escapeHtml(label)}</a>`).join('')}</p><p>For Apple Calendar or another calendar app, open the attached pickup-calendar.ics file.</p>` : '';
  const money = minor => `${booking.currency} ${(Number(minor ?? 0) / 100).toFixed(2)}`;
  const tour = booking.quote_snapshot?.city_tour;
  const details = [
    ['Booking number', booking.booking_number], ['Customer', booking.customer_name],
    ['Phone', booking.customer_phone], ['Booking status', booking.booking_status], ['Payment status', booking.status],
    ['Vehicle', booking.quote_snapshot?.vehicle?.name], ['Service', booking.quote_snapshot?.service?.name],
    ['Pickup date', booking.booking_date], ['Pickup time (Singapore)', booking.pickup_time],
    ['Pickup', booking.pickup_address], ['Drop-off', booking.drop_address],
    ['Passengers', booking.passengers], ['Luggage', booking.luggage],
    ...(tour ? [['Tour days', tour.days], ['Hours per day', tour.hours_per_day], ['Total tour hours', tour.total_hours]]
      : [['Hours', booking.hours]]),
    ['Distance', booking.distance_meters == null ? null : `${booking.distance_meters / 1000} km`],
    ['Vehicle fare', money(booking.vehicle_amount_minor)], ['Distance charge', money(booking.distance_amount_minor)],
    ['Add-ons', money(booking.add_on_amount_minor)],
    ['Total booking amount', money(booking.total_amount_minor)],
    ['Driver', booking.driver_name], ['Driver phone', booking.driver_phone],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '');
  for (const addOn of booking.quote_snapshot?.add_ons ?? []) {
    details.push(['Selected add-on', `${addOn.name} × ${addOn.quantity}`]);
  }
  return {
    ...(calendar ? { attachments: [calendar.attachment] } : {}),
    subject: `${booking.status === 'PAID' ? 'Payment received' : 'Booking confirmation'} - ${String(booking.booking_number).replace(/[\r\n]/g, '')}`,
    text: `Thank you for booking with Singapore Maxicabs.\n\n${details.map(([label, value]) => `${label}: ${value}`).join('\n')}${calendarText}\n\nNeed help? Contact support on WhatsApp: ${supportWhatsappUrl}\nEmail booking@singaporemaxicabs.com.sg or call +65 8800 6006. You can also reply to this email.`,
    html: `<h2>Singapore Maxicabs — Booking confirmation</h2><p>Thank you for your booking.</p><table>${details.map(([label, value]) =>
      `<tr><th scope="row" style="text-align:left;padding:6px">${escapeHtml(label)}</th><td style="padding:6px">${escapeHtml(value)}</td></tr>`).join('')}</table>${calendarHtml}<hr style="border:0;border-top:1px solid #ddd;margin:24px 0"><p>Need help with your booking?</p><p><a href="${supportWhatsappUrl}" style="display:inline-block;background:#174a73;color:#fff;padding:12px 20px;text-decoration:none;border-radius:4px">Contact support</a></p><p><a href="mailto:booking@singaporemaxicabs.com.sg">booking@singaporemaxicabs.com.sg</a><br>Call: <a href="tel:+6588006006">+65 8800 6006</a><br>You can also reply to this email.</p>`,
  };
}

export async function sendBookingEmail(store, mailer, booking, kind) {
  mailer.assertReady();
  if (!await store.claimEmailConfirmation(booking.id, kind)) {
    const existing = await store.getEmailConfirmation(booking.id, kind);
    return { status: existing?.status ?? 'UNKNOWN', duplicate: true };
  }
  try {
    const messageId = await mailer.sendConfirmation(booking, kind);
    await store.finishEmailConfirmation(booking.id, 'ACCEPTED', messageId, kind);
    return { status: 'ACCEPTED' };
  } catch {
    await store.finishEmailConfirmation(booking.id, 'UNKNOWN', null, kind);
    return { status: 'UNKNOWN' };
  }
}

export function bookingMailer({ host = process.env.SMTP_HOST ?? 'smtp.hostinger.com',
  port = Number(process.env.SMTP_PORT ?? 465), user = process.env.SMTP_USER ?? bookingInbox,
  password = process.env.SMTP_PASSWORD, createTransport = nodemailer.createTransport } = {}) {
  let transport;
  return {
    assertReady() {
      if (!host || ![465, 587].includes(port) || !emailAddress(user) || !password) {
        throw Object.assign(new Error('Configure SMTP_HOST, SMTP_PORT (465 or 587), SMTP_USER and SMTP_PASSWORD.'), { code: 'EMAIL_NOT_CONFIGURED' });
      }
    },
    async sendConfirmation(booking, kind = booking.status === 'PAID' ? 'payment' : 'booking') {
      this.assertReady();
      if (!emailAddress(booking.customer_email)) { throw new Error('Invalid stored customer email.'); }
      transport ??= createTransport({ host, port, secure: port === 465, requireTLS: port === 587,
        auth: { user, pass: password }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
        disableFileAccess: true, disableUrlAccess: true });
      const customerAddress = booking.customer_email.toLowerCase();
      const calendar = kind === 'booking' ? bookingCalendar(booking) : null;
      const customerIsBookingInbox = customerAddress === bookingInbox;
      const copyBookingInbox = booking.payment_method === 'STRIPE' && !customerIsBookingInbox && !calendar;
      const from = { name: 'Singapore Maxicabs', address: user };
      const send = async (to, content, bcc) => {
        const info = await transport.sendMail({ from, to, ...content, ...(bcc ? { bcc } : {}) });
        const accepted = info.accepted?.map(address => address.toLowerCase()) ?? [];
        if (!info.messageId || !accepted.includes(to.address.toLowerCase()) || (bcc && !accepted.includes(bcc))) {
          throw new Error('SMTP acceptance could not be confirmed.');
        }
        return info.messageId;
      };
      const customerEmail = send({ name: booking.customer_name, address: booking.customer_email },
        bookingEmailContent(booking, customerIsBookingInbox ? calendar : null),
        copyBookingInbox ? bookingInbox : undefined);
      if (calendar && !customerIsBookingInbox) {
        const [customerMessageId] = await Promise.all([
          customerEmail,
          send({ address: bookingInbox }, bookingEmailContent(booking, calendar)),
        ]);
        return customerMessageId;
      }
      return customerEmail;
    },
  };
}

export function bookingEmailRoutes({ vehicleStore: store, adminApiKey, adminAuth, mailer }) {
  const router = Router();
  router.post('/bookings/:id/email-confirmation', requireAdmin(adminApiKey, adminAuth), async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!/^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:SMC|BK)\d{11,})$/i.test(req.params.id) ||
      !req.body || Array.isArray(req.body) || Object.keys(req.body).length) {
      return sendError(req, res, 400, 'INVALID_INPUT', 'Use a booking UUID or booking number and an empty JSON object.');
    }
    try {
      const booking = await store.getBooking(req.params.id);
      if (!booking) { return sendError(req, res, 404, 'NOT_FOUND', 'Booking not found.'); }
      if (booking.booking_status === 'CANCELLED' || !(booking.status === 'PAID' ||
        (booking.payment_method === 'MANUAL' && booking.booking_status === 'CONFIRMED'))) {
        return sendError(req, res, 409, 'BOOKING_NOT_CONFIRMED', 'A paid booking or confirmed manual booking is required.');
      }
      if (!emailAddress(booking.customer_email)) { return sendError(req, res, 400, 'INVALID_INPUT', 'The stored customer email is invalid.'); }
      mailer.assertReady();
      const kind = booking.status === 'PAID' ? 'payment' : 'booking';
      if (!await store.claimEmailConfirmation(booking.id, kind)) {
        const existing = await store.getEmailConfirmation(booking.id, kind);
        if (existing?.status === 'ACCEPTED') {
          return res.json({ success: true, status: 'ACCEPTED', message_id: existing.message_id, duplicate: true });
        }
        return sendError(req, res, 409, 'EMAIL_SEND_UNCERTAIN', 'An email attempt already exists. Check SMTP delivery logs before any resend.');
      }
      try {
        const messageId = await mailer.sendConfirmation(booking, kind);
        await store.finishEmailConfirmation(booking.id, 'ACCEPTED', messageId, kind);
        return res.status(202).json({ success: true, status: 'ACCEPTED', message_id: messageId });
      } catch {
        await store.finishEmailConfirmation(booking.id, 'UNKNOWN', null, kind);
        return sendError(req, res, 502, 'EMAIL_SEND_UNCERTAIN', 'Email acceptance could not be confirmed. Check SMTP delivery logs before any resend.');
      }
    } catch (err) {
      if (err.code === 'EMAIL_NOT_CONFIGURED') { return sendError(req, res, 503, err.code, err.message); }
      return next(err);
    }
  });
  return router;
}
