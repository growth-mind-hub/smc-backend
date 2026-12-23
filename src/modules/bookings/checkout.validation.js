import { validateQuote } from '../add-ons/add-on.validation.js';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validBookingDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) { return false; }
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const checkoutPaymentMethod = ({ paymentType, payment_method: legacyMethod }) => {
  const value = paymentType === undefined ? legacyMethod : paymentType;
  return typeof value === 'string' ? value.toUpperCase() : undefined;
};

export function validateCheckout(body, idempotencyKey) {
  if (!object(body)) { return ['A JSON object is required.']; }
  const { customer, booking_date: bookingDate, pickup_time: pickupTime, paymentType, payment_method: legacyMethod,
    whatsapp_opt_in: whatsappOptIn, passengers, luggage, ...quoteInput } = body;
  const errors = validateQuote(quoteInput);
  for (const [field, value, min] of [['passengers', passengers, 1], ['luggage', luggage, 0]]) {
    if (value !== undefined && (!Number.isInteger(value) || value < min || value > 100)) {
      errors.push(`${field} must be an integer between ${min} and 100.`);
    }
  }
  if (bookingDate !== undefined && !validBookingDate(bookingDate)) { errors.push('booking_date must be a valid date in YYYY-MM-DD format.'); }
  if (pickupTime !== undefined && (typeof pickupTime !== 'string' || pickupTime.length !== 5 ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pickupTime))) {
    errors.push('pickup_time must be a valid 24-hour time in HH:mm format.');
  }
  if (whatsappOptIn !== undefined && typeof whatsappOptIn !== 'boolean') { errors.push('whatsapp_opt_in must be a boolean.'); }
  if (!['STRIPE', 'PAYNOW'].includes(checkoutPaymentMethod({ paymentType, payment_method: legacyMethod }))) {
    errors.push('paymentType must be stripe or paynow.');
  }
  if (!object(customer)) { errors.push('customer must contain name, email and phone.'); }
  else {
    for (const key of Object.keys(customer)) { if (!['name', 'email', 'phone'].includes(key)) { errors.push(`customer.${key} is not supported.`); } }
    if (typeof customer.name !== 'string' || !customer.name.trim() || customer.name.trim().length > 150) { errors.push('customer.name must contain 1 to 150 characters.'); }
    if (typeof customer.email !== 'string' || customer.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) { errors.push('customer.email must be a valid email address of at most 254 characters.'); }
    if (typeof customer.phone !== 'string' || !/^\+[1-9]\d{6,14}$/.test(customer.phone)) { errors.push('customer.phone must use international format, for example +6591234567.'); }
  }
  if (idempotencyKey !== undefined && !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) { errors.push('Idempotency-Key must contain 8 to 128 letters, digits, underscores or hyphens.'); }
  return errors;
}

export function normalizeCheckout(body) {
  return { customer: { name: body.customer.name.trim(), email: body.customer.email.toLowerCase(), phone: body.customer.phone },
    vehicle_id: body.vehicle_id, service_id: body.service_id,
    pickup: { address: body.pickup.address.trim() }, drop: { address: body.drop.address.trim() },
    add_ons: body.add_ons.map(item => ({ add_on_id: item.add_on_id, quantity: item.quantity })).sort((a, b) => a.add_on_id - b.add_on_id),
    ...(body.hours !== undefined ? { hours: body.hours } : {}),
    ...(body.city_tour ? { city_tour: { days: body.city_tour.days, hours_per_day: body.city_tour.hours_per_day } } : {}),
    ...(body.booking_date !== undefined ? { booking_date: body.booking_date } : {}),
    ...(body.pickup_time !== undefined ? { pickup_time: body.pickup_time } : {}),
    ...(body.passengers !== undefined ? { passengers: body.passengers } : {}),
    ...(body.luggage !== undefined ? { luggage: body.luggage } : {}),
    ...(body.whatsapp_opt_in !== undefined ? { whatsapp_opt_in: body.whatsapp_opt_in } : {}),
    payment_method: checkoutPaymentMethod(body) };
}
