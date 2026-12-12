INSERT INTO add_ons (code, name, description, pricing_type, price, currency, status)
VALUES ('WHEELCHAIR', 'Wheelchair', 'One manual wheelchair provided on request.', 'FIXED', 0, 'SGD', 'ACTIVE')
ON CONFLICT (code) DO UPDATE SET price = EXCLUDED.price;
