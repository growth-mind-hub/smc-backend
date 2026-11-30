# Singapore Maxicabs API reference

This reference describes the routes in the backend source. The production origin is `https://api.singaporemaxicabs.com.sg`. API paths below use `/api/v1` and also work with the `/api` prefix. Replace sample IDs with IDs returned by the catalog.

Use `Content-Type: application/json` for JSON requests and `Authorization: Bearer <token>` for admin requests. JSON errors return `{"error":{"code":"INVALID_INPUT","message":"Check the submitted details."},"requestId":"example"}` and may include `error.details`. GET and DELETE requests use no body.

## Authentication and operations

| Endpoint | Request | Success response |
| --- | --- | --- |
| `POST /api/v1/admin/login` | `{"username":"admin","password":"<password>"}` | 200, access and refresh tokens |
| `POST /api/v1/admin/refresh` | `{"refresh_token":"<refresh_token>"}` | 200, rotated access and refresh tokens |
| `GET /health` | None | 200, `{"status":"ok"}` |
| `GET /ready` | None | 200, `{"status":"ready"}`. Database failure returns 503. |
| `GET /uploads/vehicles/:filename` | Filename from the image URL | 200, image bytes |

See [admin authentication](admin-login.md) for token expiry and rotation.

## Fleet and catalog

| Endpoint | Access | Request | Success response |
| --- | --- | --- | --- |
| `GET /api/v1/vehicles` | Public | Optional `?persons=6&luggage=3&wheelchair=false` | 200, `{success, requirements, data}` |
| `GET /api/v1/vehicles/:id` | Public | Vehicle ID | 200, `{vehicle}` |
| `GET /api/v1/vehicles/recommend` | Public | Required `persons` and `luggage`, optional `wheelchair` | 200, `{success, requirements, data}` |
| `GET /api/v1/vehicles/minimum-prices` | Public | None | 200, `{success, data}`, with `minimumPrice` per vehicle |
| `GET /api/v1/vehicle-types` | Public | None | 200, `{vehicleTypes}` |
| `GET /api/v1/services` | Public | None | 200, `{services}` |
| `GET /api/v1/catalog/:id` | Public | Catalog price ID | 200, `{catalog}` |
| `POST /api/v1/vehicles` | Admin | Fleet creation JSON below | 201, `{vehicle}` and `Location` header |
| `PUT /api/v1/vehicles/:id` | Admin | Supplied fields only, for example `{"fleetNumber":"SMC-002"}` | 200, `{vehicle}` |
| `PATCH /api/v1/vehicles/:id` | Admin | Same payload as PUT | 200, `{vehicle}` |
| `DELETE /api/v1/vehicles/:id` | Admin | No body | 204, empty body |
| `POST /api/v1/vehicles/:id/image` | Admin | Multipart, repeat the `images` field | 200, `{vehicle}` |
| `DELETE /api/v1/vehicles/:id/image` | Admin | No body | 200, `{vehicle}` with an empty gallery |
| `PUT /api/v1/vehicles/:id/prices/:service` | Admin | Price JSON below, service code in the path | 200, `{vehicle}` |
| `POST /api/v1/vehicle-types` | Admin | `{"name":"Executive MPV","description":"Premium six-seater"}` | 201, `{vehicleType}` |
| `PATCH /api/v1/vehicle-types/:id` | Admin | `{"description":"Executive transfers"}` | 200, `{vehicleType}` |
| `POST /api/v1/services` | Admin | `{"code":"city_tour","name":"City Tour","unit":"hour","sortOrder":4,"status":"active"}` | 201, `{service}` |
| `PATCH /api/v1/services/:code` | Admin | `{"name":"Private City Tour","sortOrder":5,"status":"active"}` | 200, `{service}` |

For a capacity filter, send both counts. With `wheelchair=true`, `persons` counts accompanying passengers and may be zero. Fleet list includes active and inactive vehicles. Recommendations use active vehicles and annotate the selected vehicle with `recommendation: true`.

### Fleet creation payload

Send `name`, `currency`, and a price entry for every configured service. The remaining fields in this example are optional.

```json
{
  "name": "Executive MPV",
  "fleetNumber": "SMC-001",
  "slug": "executive-mpv",
  "description": "Executive transport for six passengers",
  "passengerCapacity": 6,
  "luggageCapacity": 3,
  "status": "active",
  "vehicleTypeId": 1,
  "imageUrls": ["https://example.com/front.jpg", "https://example.com/interior.jpg"],
  "currency": "SGD",
  "prices": {
    "arrival": {"amount": 90, "isFrom": false},
    "departure_transfer": {"amount": 80},
    "hourly": {"amount": 70, "minimumHours": 3, "threeHourAmount": 200, "eightHourAmount": 480}
  }
}
```

PUT and PATCH accept all vehicle fields above except `currency` and `prices`, which use the dedicated price endpoint. Send `status` or the boolean `isActive`, and `imageUrls` or the legacy `imageUrl`. The optional `fleetNumber` is up to 40 characters with letters and digits and optional hyphens. Send `null` to clear it. Fleet reads return the stored value or `null`. The first gallery item is also available as `imageUrl`.

Fleet detail response with selected fields:

```json
{"vehicle":{"id":5,"name":"Executive MPV","fleetNumber":"SMC-001","slug":"executive-mpv","status":"active","imageUrl":"https://example.com/front.jpg","imageUrls":["https://example.com/front.jpg","https://example.com/interior.jpg"]}}
```

Deleting a vehicle referenced by a booking returns `409 VEHICLE_IN_USE`. Set `status` to `inactive` to deactivate it. Vehicle type creation requires `name` and can include `description`. Service creation requires `code`, `name`, and `unit` (`trip` or `hour`).

### Upload and pricing payloads

The upload replaces the gallery. It accepts up to 10 JPEG, PNG, GIF, or WebP images, up to 5 MiB each. The legacy `image` field supports one file. For JSON requests, `imageUrls` accepts up to 10 HTTP(S) URLs, and an empty array clears the gallery.

```bash
curl -X POST "$BASE_URL/api/v1/vehicles/5/image" \
  -H "Authorization: Bearer $TOKEN" \
  -F 'images=@front.jpg' \
  -F 'images=@interior.jpg'
```

Example for `PUT /api/v1/vehicles/5/prices/hourly`. Only `amount` is required. Hourly packages and minimums apply to hourly services. Validity timestamps require a timezone.

```json
{"amount":70,"currency":"SGD","isFrom":false,"minimumHours":3,"threeHourAmount":200,"eightHourAmount":480,"status":"active","validFrom":"2026-12-01T00:00:00+08:00","validTo":null}
```

See [catalog management](catalog-api.md), [gallery uploads](vehicle-images.md), and [recommendations](homepage-api.md).

## Add-ons and distance pricing

| Endpoint | Access | Request | Success response |
| --- | --- | --- | --- |
| `GET /api/v1/add-ons` | Public | None | 200, `{success, data}` |
| `POST /api/v1/add-ons` | Admin | `{"code":"EXTRA_BAG","name":"Extra bag","description":"One additional bag","pricing_type":"FIXED","price":10,"currency":"SGD","status":"ACTIVE"}` | 201, `{success, add_on}` |
| `PATCH /api/v1/add-ons/:id` | Admin | A subset of the create fields except `code`, for example `{"price":12}` | 200, `{success, add_on}` |
| `DELETE /api/v1/add-ons/:id` | Admin | No body | 204, empty body |
| `GET /api/v1/distance-pricing-rules` | Admin | None | 200, `{success, data}` |
| `POST /api/v1/distance-pricing-rules` | Admin | Distance rule JSON below | 201, `{success, distance_rule}` |
| `PATCH /api/v1/distance-pricing-rules/:id` | Admin | A subset of the same fields, for example `{"surcharge":7}` | 200, `{success, distance_rule}` |

Add-on creation requires `code`, `name`, `pricing_type` (`FIXED` or `PER_STOP`), and `price`. An in-use add-on can return `409 ADD_ON_IN_USE` on DELETE. Distance rule creation requires `min_distance_km`. Use `null` for an open-ended maximum. Active brackets may not overlap. Contact-support brackets use a zero surcharge.

```json
{"min_distance_km":28,"max_distance_km":30,"min_inclusive":true,"max_inclusive":false,"surcharge":5,"currency":"SGD","is_contact_support":false,"status":"ACTIVE"}
```

See [add-ons and pricing rules](add-ons-api.md).

## Quotes and checkout

### POST /api/v1/booking/quote

Public. Send `hours` for an hourly service and `add_ons: []` when there are no selections.

```json
{
  "vehicle_id": 5,
  "service_id": 2,
  "pickup": {"address":"Changi Airport Terminal 1, Singapore"},
  "drop": {"address":"Marina Bay Sands, Singapore"},
  "add_ons": [{"add_on_id":2,"quantity":1}]
}
```

Returns 200 with `{success, quote_status: "AVAILABLE", quote}` or a `CONTACT_SUPPORT` result. The server calculates the fare.

### POST /api/v1/bookings/checkout

Public. Send `hours` for hourly bookings. Dates and times are optional and use `YYYY-MM-DD` and Singapore local `HH:mm`. Use a unique `Idempotency-Key` per booking attempt and reuse it only with the same payload.

```json
{
  "customer": {"name":"John Smith","email":"john@example.com","phone":"+6591234567"},
  "vehicle_id": 5,
  "service_id": 2,
  "booking_date": "2026-12-05",
  "pickup_time": "14:30",
  "pickup": {"address":"Changi Airport Terminal 1, Singapore"},
  "drop": {"address":"Marina Bay Sands, Singapore"},
  "add_ons": [],
  "paymentType": "stripe",
  "whatsapp_opt_in": true
}
```

`paymentType` accepts `stripe` or `paynow` and takes precedence over legacy `payment_method`. The optional `whatsapp_opt_in` records customer consent when supplied. Submit locations and IDs so the backend can calculate the amount.

Example 200 Stripe response:

```json
{"success":true,"booking_id":"SMC20261130001","booking_date":"2026-12-05","pickup_time":"14:30","payment_status":"PENDING","amount":88,"currency":"SGD","subtotal_amount":80,"card_surcharge_amount":8,"card_surcharge_percent":10,"stripe_checkout_url":"https://checkout.stripe.com/example"}
```

PayNow returns a null Stripe URL and zero card surcharge. Checkout sends the booking receipt. Verified Stripe payment or admin-recorded PayNow payment triggers a separate payment confirmation, deduplicated per booking and channel. See [checkout](checkout-api.md).

## Booking administration

Every route below requires admin authentication.

| Endpoint | Request | Success response |
| --- | --- | --- |
| `POST /api/v1/bookings` | Manual booking JSON below | 201, `{booking}`. An identical retry can return 200. |
| `GET /api/v1/bookings` | Optional `?status=confirmed&limit=50&offset=0` | 200, `{bookings, summary}` |
| `GET /api/v1/bookings/:id` | Booking UUID or booking number | 200, `{booking}` |
| `PATCH /api/v1/bookings/:id` | `{"booking_status":"ASSIGNED","driver_name":"Driver Name","driver_phone":"9123 4567"}` | 200, `{booking}` |
| `DELETE /api/v1/bookings/:id` | No body | 204, empty body |
| `POST /api/v1/bookings/:id/paynow-paid` | `{}` after verifying receipt | 200, `{booking}` with payment status `PAID` |
| `POST /api/v1/bookings/:id/email-confirmation` | `{}` | 202 for accepted send or 200 for duplicate |
| `POST /api/v1/bookings/:id/whatsapp-confirmation` | `{"whatsapp_opt_in":true}` | 202 for accepted send or 200 for duplicate |

Manual booking payload. Driver fields, date, and time are optional. Include `hours` for hourly bookings. Omit payment method fields and use a separate idempotency key from app checkout.

```json
{
  "customer": {"name":"John Smith","email":"john@example.com","phone":"+6591234567"},
  "vehicle_id": 5,
  "service_id": 2,
  "booking_date": "2026-12-05",
  "pickup_time": "14:30",
  "pickup": {"address":"Changi Airport Terminal 1, Singapore"},
  "drop": {"address":"Marina Bay Sands, Singapore"},
  "add_ons": [],
  "driver_name": "Driver Name",
  "driver_phone": "9123 4567"
}
```

Manual creation saves `payment_method: "MANUAL"`, `booking_status: "CONFIRMED"`, and payment `status: "PENDING_PAYMENT"`. PATCH accepts booking statuses `NEW`, `CONFIRMED`, `ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, and `CANCELLED`. Use an empty string to clear a driver field.

Booking lists are newest first, with a default limit of 50 and maximum of 100. Filters are `pending`, `confirmed`, `in_progress`, `completed`, and `cancelled`. Pending maps to `NEW`, and in progress includes both `ASSIGNED` and `IN_PROGRESS`. Summary counts cover all bookings. Example with selected booking fields:

```json
{"bookings":[{"booking_number":"SMC20261130001","booking_status":"CONFIRMED","status":"PAID"}],"summary":{"totalbooking":10,"pending":2,"confirmed":3,"in_progress":2,"completed":2,"cancelled":1}}
```

Manual notification endpoints apply to paid bookings and confirmed manual bookings, excluding cancelled bookings. An accepted send returns `{"success":true,"status":"ACCEPTED","message_id":"example-id"}`. A duplicate response adds `"duplicate":true`. Deleting a booking removes linked booking records. Stripe sessions and refunds are managed separately in Stripe.

See [booking administration](booking-admin.md), [email](booking-email-api.md), and [WhatsApp](whatsapp-api.md).

## Provider webhooks

| Endpoint | Request | Success response |
| --- | --- | --- |
| `POST /api/v1/payments/stripe/webhook` | Raw Stripe event JSON and `Stripe-Signature` header | 200, `{"received":true}` |
| `GET /api/v1/whatsapp/webhook` | `?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=<challenge>` | 200, plain-text challenge |
| `POST /api/v1/whatsapp/webhook` | Raw Meta event JSON and `X-Hub-Signature-256` header | 200, `{"received":true}` |

Stripe sends `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`. Use the original Stripe-signed body. Meta sends a WhatsApp Business Account event with `object: "whatsapp_business_account"` and an `entry` array. See the [Stripe setup and webhook fields](checkout-api.md) and [Meta setup](whatsapp-api.md).

Run `npm run db:migrate` before starting the matching API version. The current reference includes migration `040` for `fleetNumber`.
