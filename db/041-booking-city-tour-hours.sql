ALTER TABLE bookings
  DROP CONSTRAINT bookings_hours_check,
  ADD CONSTRAINT bookings_hours_check CHECK (
    CASE WHEN quote_snapshot ? 'city_tour'
      THEN hours IS NOT NULL AND hours BETWEEN 1 AND 720
      ELSE hours BETWEEN 1 AND 24
    END
  );
