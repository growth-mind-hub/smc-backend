import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { bookingMailer, bookingEmailContent } from '../src/modules/bookings/booking-email.js';
import { bookingCalendar } from '../src/modules/bookings/booking-calendar.js';

const booking = { id: 'a181390c-b26b-4718-a634-3edfdd3d3cbe', booking_number: 'BK20261021001',
  customer_name: '<script>Customer</script>', customer_email: 'customer@example.com', customer_phone: '+6591234567',
  currency: 'SGD', total_amount_minor: '11000', card_surcharge_minor: '1000', vehicle_amount_minor: '10000',
  distance_amount_minor: '0', add_on_amount_minor: '0', pickup_address: 'Airport', drop_address: 'Hotel',
  status: 'PAID', booking_status: 'NEW', payment_method: 'STRIPE', quote_snapshot: { vehicle: { name: 'Car' }, service: { name: 'Arrival' } } };

function fixture({ record = booking, fail = false } = {}) {
  let notification, sends = 0;
  const app = createApp({ adminApiKey: 'secret', logger: { info() {}, error() {} },
    mailer: { assertReady() {}, async sendConfirmation() { sends++; if (fail) { throw new Error('timeout'); } return 'email-test'; } },
    vehicleStore: {
      async getBooking() { return record; },
      async claimEmailConfirmation() { if (notification) { return false; } notification = { status: 'PENDING' }; return true; },
      async getEmailConfirmation() { return notification; },
      async finishEmailConfirmation(_id, status, messageId) { notification = { status, message_id: messageId }; },
    } });
  const send = (prefix = '/api/v1') => request(app).post(`${prefix}/bookings/${booking.booking_number}/email-confirmation`)
    .set('Authorization', 'Bearer secret').send({});
  return { app, send, sends: () => sends };
}

test('email API requires authentication and rejects arbitrary recipients and ineligible bookings', async () => {
  const f = fixture();
  const path = `/api/v1/bookings/${booking.booking_number}/email-confirmation`;
  await request(f.app).post(path).send({}).expect(401);
  await request(f.app).post(path).set('Authorization', 'Bearer secret').send({ to: 'other@example.com' }).expect(400);
  await fixture({ record: null }).send().expect(404);
  await fixture({ record: { ...booking, status: 'PENDING_PAYMENT' } }).send().expect(409);
  await fixture({ record: { ...booking, booking_status: 'CANCELLED' } }).send().expect(409);
  await fixture({ record: { ...booking, customer_email: 'invalid' } }).send().expect(400);
  assert.equal(f.sends(), 0);
});

test('repeat and concurrent email triggers are deduplicated', async () => {
  const f = fixture();
  const results = await Promise.all([f.send('/api'), f.send()]);
  assert.ok(results.some(r => r.status === 202));
  assert.ok(results.every(r => [200, 202, 409].includes(r.status)));
  assert.equal((await f.send().expect(200)).body.duplicate, true);
  assert.equal(f.sends(), 1);
});

test('uncertain SMTP outcomes are not automatically retried', async () => {
  const f = fixture({ fail: true });
  await f.send().expect(502);
  await f.send().expect(409);
  assert.equal(f.sends(), 1);
});

test('email body escapes stored HTML and shows the final total without a surcharge line', () => {
  const content = bookingEmailContent(booking);
  assert.ok(!content.html.includes('<script>'));
  assert.ok(content.html.includes('&lt;script&gt;'));
  assert.doesNotMatch(content.text, /card surcharge/i);
  assert.doesNotMatch(content.html, /card surcharge/i);
  assert.ok(content.text.includes('Total booking amount: SGD 110.00'));
  assert.ok(content.text.includes('Payment status: PAID'));
  assert.match(content.html, /href="https:\/\/wa\.me\/6588006006"[^>]*>Contact support<\/a>/);
  assert.ok(content.text.includes('https://wa.me/6588006006'));
  assert.equal(content.attachments, undefined);
  assert.doesNotMatch(content.html, /Add to calendar/);
});

test('dated bookings include calendar buttons and an iCalendar attachment in the correct time zone', () => {
  const scheduled = { ...booking, booking_date: '2026-12-05', pickup_time: '00:30', hours: 3,
    pickup_address: 'Terminal 1, Changi; Pickup\nDoor 2' };
  const calendar = bookingCalendar(scheduled);
  const content = bookingEmailContent(scheduled, calendar);
  const [attachment] = content.attachments;
  assert.equal(attachment.filename, 'pickup-calendar.ics');
  assert.match(attachment.content, /DTSTART:20261204T163000Z\r\nDTEND:20261204T173000Z/);
  assert.ok(attachment.content.includes('LOCATION:Terminal 1\\, Changi\\; Pickup\\nDoor 2'));
  const description = [
    'Booking number: BK20261021001', 'Customer: <script>Customer</script>',
    'Pickup from: Terminal 1, Changi; Pickup\nDoor 2', 'Drop-off: Hotel',
    'Pickup date: 2026-12-05', 'Pickup time (Singapore): 00:30',
    'Vehicle: Car', 'Service: Arrival', 'Booked hours: 3',
  ].join('\n');
  assert.equal(calendar.google.searchParams.get('details'), description);
  assert.equal(calendar.outlook.searchParams.get('body'), description);
  const title = 'Singapore Maxicabs pickup | BK20261021001 | <script>Customer</script> | +6591234567 | Terminal 1, Changi; Pickup Door 2 → Hotel';
  assert.equal(calendar.google.searchParams.get('text'), title);
  assert.equal(calendar.outlook.searchParams.get('subject'), title);
  const unfolded = attachment.content.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:' + title.replace(/[,;]/g, '\\$&') + '\r\n'));
  assert.ok(unfolded.includes('DESCRIPTION:' + description.replace(/[,;]/g, '\\$&').replace(/\n/g, '\\n') + '\r\n'));
  assert.match(content.html, /calendar\.google\.com\/calendar\/render/);
  assert.match(content.html, /outlook\.live\.com\/calendar\/0\/deeplink\/compose/);
  assert.match(content.text, /Pickup time \(Singapore\): 00:30/);
  assert.equal(bookingCalendar({ ...scheduled, pickup_time: null }), null);
});

test('only the booking inbox receives the calendar for Stripe and PayNow booking receipts', async () => {
  const messages = [];
  const mailer = bookingMailer({ password: 'test-only', createTransport: () => ({
    async sendMail(message) {
      messages.push(message);
      return { messageId: 'email-test', accepted: [message.to.address, message.bcc].filter(Boolean) };
    },
  }) });
  for (const payment_method of ['STRIPE', 'PAYNOW']) {
    const scheduled = { ...booking, payment_method, booking_date: '2026-12-05', pickup_time: '14:30' };
    messages.length = 0;
    await mailer.sendConfirmation(scheduled, 'booking');
    assert.equal(messages.length, 2);
    const [customer, internal] = messages;
    assert.equal(customer.to.address, booking.customer_email);
    assert.equal(customer.attachments, undefined);
    assert.doesNotMatch(customer.html, /Add to calendar/);
    assert.equal(internal.to.address, 'booking@singaporemaxicabs.com.sg');
    assert.equal(internal.attachments[0].filename, 'pickup-calendar.ics');
    messages.length = 0;
    await mailer.sendConfirmation(scheduled, 'payment');
    assert.equal(messages.length, 1);
    assert.equal(messages[0].attachments, undefined);
  }
});

test('Hostinger transport uses TLS settings and stored recipient', async () => {
  for (const port of [465, 587]) {
    const mailer = bookingMailer({ port, password: 'test-only', createTransport(options) {
      assert.equal(options.host, 'smtp.hostinger.com');
      assert.equal(options.secure, port === 465);
      assert.equal(options.requireTLS, port === 587);
      return { async sendMail(message) {
        assert.equal(message.from.address, 'booking@singaporemaxicabs.com.sg');
        assert.equal(message.to.address, booking.customer_email);
        assert.equal(message.bcc, 'booking@singaporemaxicabs.com.sg');
        return { messageId: 'email-test', accepted: [booking.customer_email, message.bcc] };
      } };
    } });
    assert.equal(await mailer.sendConfirmation(booking), 'email-test');
  }
  assert.throws(() => bookingMailer({ password: '' }).assertReady(), { code: 'EMAIL_NOT_CONFIGURED' });
});
