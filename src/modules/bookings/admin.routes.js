import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { validateCheckout, normalizeCheckout } from './checkout.validation.js';
import { calculateQuote, applyDistancePricing } from '../add-ons/quote.js';
import { requireAdmin } from '../../middleware/admin.js';
import { sendError } from '../../middleware/errors.js';
import { notifyBooking } from './booking-confirmations.js';

const statuses = ['NEW', 'CONFIRMED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const bookingStatusFilters = new Map([
  ['pending', ['NEW']],
  ['confirmed', ['CONFIRMED']],
  ['in_progress', ['ASSIGNED', 'IN_PROGRESS']],
  ['completed', ['COMPLETED']],
  ['cancelled', ['CANCELLED']],
]);
const bulkStatuses = statuses.filter(status => status !== 'ASSIGNED');
const validUuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const validId = value => validUuid(value)
  || /^(?:SMC|BK)\d{11,}$/.test(value);
const invalid = (req, res, message) => sendError(req, res, 400, 'INVALID_INPUT', message);

export function bookingAdminRoutes({ vehicleStore: store, adminApiKey, adminAuth, distanceProvider, mailer, whatsapp, logger }) {
  const router = Router();
  const authorize = requireAdmin(adminApiKey, adminAuth);
  router.use('/bookings', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  router.post('/bookings', authorize, async (req, res, next) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) { return invalid(req, res, 'A JSON object is required.'); }
    const { driver_name = '', driver_phone = '', ...details } = body;
    if (Object.hasOwn(details, 'payment_method')) { return invalid(req, res, 'Manual bookings do not accept payment_method.'); }
    if (Object.hasOwn(details, 'paymentType')) { return invalid(req, res, 'Manual bookings do not accept paymentType.'); }
    const errors = validateCheckout({ ...details, payment_method: 'STRIPE' }, req.get('Idempotency-Key'));
    if (typeof driver_name !== 'string' || typeof driver_phone !== 'string') { errors.push('Driver name and phone must be plain text.'); }
    if (errors.length) { return sendError(req, res, 400, 'INVALID_INPUT', 'Check the manual booking details.', errors); }
    const input = { ...normalizeCheckout(details), payment_method: 'MANUAL', driver_name, driver_phone };
    const key = req.get('Idempotency-Key') ?? randomUUID();
    res.setHeader('Idempotency-Key', key);
    const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    try {
      let booking = await store.getCheckoutByKey(key);
      if (booking) {
        if (booking.request_hash !== hash || booking.payment_method !== 'MANUAL') {
          return sendError(req, res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency-Key was already used for different booking details.');
        }
        return res.json({ booking });
      }
      const catalog = await store.getQuoteCatalog(input);
      const base = calculateQuote(input, catalog);
      const distance = await distanceProvider(input.pickup, input.drop);
      const result = applyDistancePricing(input, base, catalog.distance_rules, distance);
      if (result.quote_status === 'CONTACT_SUPPORT') { return res.json(result); }
      const total = Math.round(result.quote.total_amount * 100);
      if (result.quote.currency !== 'SGD' || !Number.isSafeInteger(total) || total < 50 || total > 99999999) {
        return invalid(req, res, 'Booking total must be between SGD 0.50 and 999999.99.');
      }
      booking = await store.createCheckoutBooking(input, result.quote, key, hash, { manual: true });
      return res.status(201).json({ booking });
    } catch (err) {
      const status = { INVALID_INPUT: 400, NOT_FOUND: 404, IDEMPOTENCY_CONFLICT: 409,
        QUOTE_UNAVAILABLE: 409, ROUTE_NOT_FOUND: 422, DISTANCE_UNAVAILABLE: 503, DISTANCE_PRICING_UNAVAILABLE: 503 }[err.code];
      if (status) { return sendError(req, res, status, err.code, err.message, err.details); }
      return next(err);
    }
  });
  router.get('/bookings', authorize, async (req, res) => {
    const { limit = '50', offset = '0', status } = req.query;
    if (Object.keys(req.query).some(key => !['limit', 'offset', 'status'].includes(key))
      || typeof limit !== 'string' || !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100
      || typeof offset !== 'string' || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset))) {
      return invalid(req, res, 'Use limit from 1 to 100 and a nonnegative integer offset.');
    }
    const matchingStatuses = bookingStatusFilters.get(status);
    if (status !== undefined && !matchingStatuses) {
      return invalid(req, res, 'Use status pending, confirmed, in_progress, completed or cancelled.');
    }
    const [bookings, summary] = await Promise.all([
      store.listBookings(Number(limit), Number(offset), matchingStatuses),
      store.countBookingsByStatus(),
    ]);
    return res.json({ bookings, summary, total: summary[status ?? 'totalbooking'],
      limit: Number(limit), offset: Number(offset) });
  });
  router.post('/bookings/bulk', authorize, async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return invalid(req, res, 'A JSON object is required.');
    }
    const { bookingIds, type, booking_status: status } = body;
    if (!Array.isArray(bookingIds) || bookingIds.length < 1 || bookingIds.length > 100 ||
      !bookingIds.every(validUuid)) {
      return invalid(req, res, 'bookingIds must contain 1 to 100 booking UUIDs.');
    }
    const ids = bookingIds.map(id => id.toLowerCase());
    if (new Set(ids).size !== ids.length) {
      return invalid(req, res, 'bookingIds must be unique.');
    }
    if (!['status_change', 'delete'].includes(type) ||
      Object.keys(body).some(key => !['bookingIds', 'type', 'booking_status'].includes(key))) {
      return invalid(req, res, 'Use type status_change or delete with the supported fields.');
    }
    if (type === 'status_change' && !bulkStatuses.includes(status)) {
      return invalid(req, res, `booking_status must be one of ${bulkStatuses.join(', ')}.`);
    }
    if (type === 'delete' && Object.hasOwn(body, 'booking_status')) {
      return invalid(req, res, 'Delete requests accept bookingIds and type only.');
    }
    const { missing } = await store.bulkBookingAction(ids, type, status);
    if (missing.length) {
      return sendError(req, res, 404, 'NOT_FOUND', 'One or more bookings were not found.', missing);
    }
    return res.json({ success: true, type, bookingIds: ids, affected: ids.length,
      ...(type === 'status_change' ? { booking_status: status } : {}) });
  });
  router.get('/bookings/:id', authorize, async (req, res) => {
    if (!validId(req.params.id)) { return invalid(req, res, 'Use a booking UUID or booking number.'); }
    const booking = await store.getBooking(req.params.id);
    return booking ? res.json({ booking }) : sendError(req, res, 404, 'NOT_FOUND', 'Booking not found.');
  });
  router.delete('/bookings/:id', requireAdmin(adminApiKey, adminAuth, { requireJson: false }), async (req, res) => {
    if (!validId(req.params.id)) { return invalid(req, res, 'Use a booking UUID or booking number.'); }
    const deleted = await store.deleteBooking(req.params.id);
    return deleted ? res.status(204).end() : sendError(req, res, 404, 'NOT_FOUND', 'Booking not found.');
  });
  router.post('/bookings/:id/paynow-paid', authorize, async (req, res) => {
    if (!validId(req.params.id)) { return invalid(req, res, 'Use a booking UUID or booking number.'); }
    const booking = await store.markPaynowPaid(req.params.id);
    if (!booking) {
      if (!await store.getBooking(req.params.id)) { return sendError(req, res, 404, 'NOT_FOUND', 'Booking not found.'); }
      return sendError(req, res, 409, 'BOOKING_NOT_PAYABLE', 'An active PayNow booking is required.');
    }
    await notifyBooking({ store, mailer, whatsapp, logger, requestId: req.requestId }, booking, 'payment');
    return res.json({ booking });
  });
  router.patch('/bookings/:id', authorize, async (req, res) => {
    if (!validId(req.params.id)) { return invalid(req, res, 'Use a booking UUID or booking number.'); }
    const body = req.body;
    if (!body || Array.isArray(body) || !Object.keys(body).length
      || Object.keys(body).some(key => !['booking_status', 'driver_name', 'driver_phone'].includes(key))
      || (Object.hasOwn(body, 'booking_status') && !statuses.includes(body.booking_status))) {
      return invalid(req, res, `Send booking_status (${statuses.join(', ')}), driver_name and/or driver_phone.`);
    }
    for (const field of ['driver_name', 'driver_phone']) {
      if (Object.hasOwn(body, field) && typeof body[field] !== 'string') {
        return invalid(req, res, `${field} must be plain text. Send an empty string to clear it.`);
      }
    }
    const update = { ...body };
    const booking = await store.updateBooking(req.params.id, update);
    if (update.booking_status === 'CONFIRMED' && (booking?.payment_method === 'PAYNOW' ||
      (booking?.payment_method === 'STRIPE' && booking.status === 'PAID'))) {
      await notifyBooking({ store, mailer, whatsapp, logger, requestId: req.requestId }, booking,
        booking.status === 'PAID' ? 'payment' : 'booking');
    }
    return booking ? res.json({ booking }) : sendError(req, res, 404, 'NOT_FOUND', 'Booking not found.');
  });
  return router;
}
