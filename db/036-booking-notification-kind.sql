ALTER TABLE booking_email_confirmations
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'booking' CHECK (kind IN ('booking', 'payment')),
  DROP CONSTRAINT booking_email_confirmations_pkey,
  ADD PRIMARY KEY (booking_id, kind);

ALTER TABLE booking_whatsapp_confirmations
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'booking' CHECK (kind IN ('booking', 'payment')),
  DROP CONSTRAINT booking_whatsapp_confirmations_pkey,
  ADD PRIMARY KEY (booking_id, kind);

UPDATE booking_email_confirmations AS confirmation
SET kind = 'payment'
FROM bookings
WHERE confirmation.booking_id = bookings.id AND confirmation.created_at >= bookings.paid_at;

UPDATE booking_whatsapp_confirmations AS confirmation
SET kind = 'payment'
FROM bookings
WHERE confirmation.booking_id = bookings.id AND confirmation.created_at >= bookings.paid_at;
