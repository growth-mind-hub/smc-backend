ALTER TABLE vehicles ADD COLUMN image_urls TEXT[] NOT NULL DEFAULT '{}';
UPDATE vehicles SET image_urls = ARRAY[image_url] WHERE image_url IS NOT NULL;
