# Booking checkout

`POST /api/bookings/checkout` recalculates the vehicle fare, driving-distance charge and selected add-ons, saves their price snapshots, and creates a Stripe-hosted Checkout session. `/api/v1/bookings/checkout` works identically. Checkout creates a booking in `PENDING_PAYMENT`; a verified Stripe payment event changes it to `PAID`.

## Setup

Run `npm run db:migrate` to apply migration 009 (`bookings`, `booking_add_ons`, `stripe_webhook_events`, and the booking-number sequence). Existing fleet and prices are preserved.

Configure these server environment variables, then restart the server:

```dotenv
GOOGLE_MAPS_API_KEY=your_google_distance_matrix_key
STRIPE_SECRET_KEY=your_stripe_test_secret_key
STRIPE_WEBHOOK_SECRET=your_stripe_webhook_signing_secret
STRIPE_SUCCESS_URL=https://singapore-maxicabs.vercel.app/payment-success
STRIPE_CANCEL_URL=https://singapore-maxicabs.vercel.app/payment-failed
```

Use Stripe test credentials during development. Redirect URLs are configured by the backend; requests cannot override them. HTTPS is required in production. HTTP localhost redirects are allowed outside production. Missing Stripe credentials, webhook secret or invalid redirects return 503 `PAYMENT_NOT_CONFIGURED` before saving a booking.

Register `POST /api/payments/stripe/webhook` (or `/api/v1/payments/stripe/webhook`) in Stripe for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`.

For local forwarding:

```sh
stripe listen --forward-to localhost:3000/api/payments/stripe/webhook
```

Use the listener's signing secret for local verification. Hosted endpoints use their own Dashboard signing secret. See [Stripe signature verification](https://docs.stripe.com/webhooks/signature). The code verifies the unmodified request body before applying an event. Browser redirects do not mark bookings paid.

## Payment methods

The Stripe SDK uses API version 2026-09-30.endive, which no longer accepts `payment_method_types` in create requests. Card-only sessions use `allowed_payment_method_types: ['card']` instead. See [Stripe migration guidance](https://support.stripe.com/questions/fix-the-payment-method-types-error).

New card checkouts add a 10% surcharge to the full booking subtotal (vehicle, distance and add-ons), rounded to the nearest cent. For example, SGD 100.00 becomes SGD 110.00. `amount` is the final amount charged; checkout responses also include `subtotal_amount`, `card_surcharge_amount` and `card_surcharge_percent`. Stripe shows the surcharge as a separate line item. The quote endpoint still returns the fare before the card surcharge; the app should disclose the fee before checkout and display the checkout response's final total. Manual bookings have no card surcharge. Existing saved bookings/retries retain their original totals and surcharge, including zero for legacy bookings. The final total must remain within existing checkout limits.

Apply migration 024 before deploying this change. It adds `bookings.card_surcharge_minor` (zero for existing bookings) and updates the total breakdown constraint. Payment verification continues to require Stripe's total to match the persisted final booking total.

New Checkout sessions explicitly allow only `card`; PayNow and other non-card payment methods are not offered. Apple Pay and Google Pay are card wallets and may still appear when enabled and eligible. To display only manual card entry, disable those wallets in Stripe Dashboard payment method settings. Existing saved sessions retain their original payment methods; create a new checkout attempt after deployment to verify the change.

## Invoice creation

New Stripe Checkout sessions explicitly disable post-payment invoice creation with `invoice_creation: { enabled: false }`. The booking customer email is still passed as `customer_email`.

Deploy/restart the backend and create a new checkout attempt to use this setting; existing sessions are reused on retries and are not updated. Payment receipt emails are controlled separately by Stripe Dashboard settings.

## Postman request

Set `Content-Type: application/json`. No admin token is needed. Set `Idempotency-Key` to a new UUID for each customer checkout attempt and reuse it for retries of that attempt.

```json
{
  "customer": {
    "name": "John Smith",
    "email": "john@example.com",
    "phone": "+6591234567"
  },
  "vehicle_id": 3,
  "service_id": 1,
  "booking_date": "2026-12-05",
  "pickup_time": "14:30",
  "passengers": 5,
  "luggage": 4,
  "pickup": { "address": "Changi Airport Terminal 1" },
  "drop": { "address": "Marina Bay Sands" },
  "add_ons": [
    { "add_on_id": 2, "quantity": 1 },
    { "add_on_id": 3, "quantity": 1 },
    { "add_on_id": 4, "quantity": 2 }
  ],
  "paymentType": "stripe"
}
```

Use actual catalog IDs. The optional `booking_date` is the requested pickup date in `YYYY-MM-DD` format. Checkout and admin booking reads return the date or `null` when it was omitted. Optional `passengers` and `luggage` are integers from 1 to 100 and 0 to 100 respectively. Admin booking list and detail responses return both counts, with `null` for omitted values. Phone must start with `+` followed by 7 to 15 digits. Email must be valid and the name must contain 1 to 150 characters. Unknown fields such as `amount` and `currency` return 400. Hourly services also require `hours`, meeting the configured minimum.

An $80 vehicle, 29.4 km route, $20 Meet & Greet, $20 Baby Seat and two $10 stops total **$145**, not $125. Actual Google distance and database rates determine the amount. Stripe checkout currently accepts SGD totals from $0.50 to $999,999.99 and offers card payments.

Example response:

```json
{
  "success": true,
  "booking_id": "BK20261003001",
  "payment_status": "PENDING",
  "amount": 145,
  "currency": "SGD",
  "stripe_checkout_url": "https://checkout.stripe.com/..."
}
```

Stripe receives the saved total in integer cents and `customer_email`. Session and PaymentIntent metadata include `booking_id` (the public booking number), `booking_uuid` (internal correlation ID), `customer_name`, `customer_phone`, and `customer_email`. Customer details are also stored in PostgreSQL. The API response remains free of customer information. Coupons, automatic tax and dynamic currency conversion are not enabled. Logs omit customer data and secrets. Redirect destinations come from `STRIPE_SUCCESS_URL` and `STRIPE_CANCEL_URL`.

The response now uses flat fields: `booking_id`, `payment_status`, `amount`, `currency` and `stripe_checkout_url`. The database still stores `PENDING_PAYMENT`; the API presents it as `PENDING`. Frontend clients using the previous nested `booking`/`payment` response must switch to these fields.

Contact-support routes return `CONTACT_SUPPORT` without saving a booking or creating a payment URL. Starting-price fares cannot create checkout sessions. No inventory reservation, pickup-time scheduling, dispatch, refunds or email notifications are implemented by this endpoint.

## Retries and payment updates

The optional `Idempotency-Key` header accepts 8 to 128 letters, digits, underscores or hyphens; UUIDs are recommended. If omitted, the backend generates a key and returns it in the response header, including payment failures. The frontend should retain its own key to handle network failure before a response arrives. Keep keys private.

Repeated requests with the same key and normalized details reuse the saved booking, price snapshot and Stripe session. Reordering add-ons does not create a new attempt. Changed details return 409 `IDEMPOTENCY_CONFLICT`. Stripe calls use a stable key derived from the booking UUID. If Stripe times out after saving a booking, retry with the same key; a new key creates another booking.

Attempts expire after one hour. If no session was saved and less than 30 minutes remain, start a new attempt with a new key. Paid, failed or expired bookings cannot be checked out again under the same key. Booking numbers use the Singapore date and a persistent sequence (which does not reset daily and may have gaps).

Webhook updates require a valid signature, matching booking UUID/client reference, session ID (once known), currency, live/test mode (once known), and total. Completed sessions with `payment_status: unpaid` stay pending. Paid sessions become `PAID`; expiration changes pending bookings to `PAYMENT_EXPIRED`; async failure changes them to `PAYMENT_FAILED`. Event IDs are processed once. Delayed events cannot downgrade paid bookings. Unknown unrelated events are acknowledged and ignored. Mismatched payments leave bookings unchanged and return an error. See [Stripe Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment).

Checkout responses use `Cache-Control: no-store`. There is no public customer/booking lookup endpoint. Status is stored in PostgreSQL; an authenticated status endpoint is a separate feature.

## Direct PayNow booking (no Stripe)

POST `/api/v1/bookings/checkout` with the normal checkout payload and `"paymentType":"paynow"` (uppercase PAYNOW is also accepted). The backend calculates the fare and saves a booking with payment_method PAYNOW and status PENDING_PAYMENT. It does not require Stripe credentials, create a Stripe session, generate a QR code, collect payment or apply the 10% card surcharge. The response uses the existing shape, with payment_status PENDING and stripe_checkout_url null. Contact-support rules still return CONTACT_SUPPORT without saving a booking.

Identical retries with the same Idempotency-Key return the existing booking; changed input returns 409. PayNow bookings are not subject to Stripe session expiry checks. Stripe events cannot mark these bookings paid. Payment reconciliation/marking paid remains a separate workflow; automatic paid-confirmation emails are not sent just by creating this pending booking. The admin manual-booking endpoint remains unchanged.

Apply migration 032 before using PAYNOW bookings. Example response for an SGD 80 fare:

```json
{"success":true,"booking_id":"SMC20261111001","payment_status":"PENDING","amount":80,"currency":"SGD","subtotal_amount":80,"card_surcharge_amount":0,"card_surcharge_percent":0,"stripe_checkout_url":null}
```
