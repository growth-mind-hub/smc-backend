ALTER TABLE vehicles ADD COLUMN fleet_number VARCHAR(40)
  CHECK (fleet_number ~ '^[A-Za-z0-9]+(-[A-Za-z0-9]+)*$'
    AND fleet_number ~ '[A-Za-z]' AND fleet_number ~ '[0-9]');
