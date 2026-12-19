-- Run with psql -v ON_ERROR_STOP=1 on a disposable migrated database.
BEGIN;
TRUNCATE transactions;
DELETE FROM app_settings WHERE key = 'default_currency';
INSERT INTO transactions (identifier,vendor,account_number,date,processed_date,price,charged_currency,name,type,status,transaction_type)
SELECT id, 'isracard','1234',date '2025-01-03',day::date,price,'USD','Example','normal','completed','credit_card'
FROM (VALUES ('a','2025-01-05',-1), ('b','2025-01-06',-2), ('c','2025-01-08',-5)) x(id,day,price);
INSERT INTO transactions (identifier,vendor,account_number,date,price,charged_currency,name,type,status,transaction_type)
SELECT id, 'yahav','9876',day::date,price,'ILS',description,'normal','completed','bank'
FROM (VALUES
 ('one','2025-01-06',-10.01,'קיזוז מטח או שח/קרן/USD/3/ILS/10.01/3.3367'),
 ('fee','2025-01-06',-1,'קיזוז מטח או שח/עמלות/20250106'),
 ('two','2025-01-08',-17,'קיזוז מטח או שח/קרן/USD/5/ILS/17/3.4'),
 ('three','2025-01-09',-18,'קיזוז מטח או שח/קרן/USD/5/ILS/18/3.6')
) x(id,day,price,description);
DO $$
BEGIN
  IF (SELECT count(*) FROM yahav_fx_allocations) <> 2
    OR (SELECT price FROM spending_transactions WHERE identifier='a') IS DISTINCT FROM -3.34
    OR (SELECT price FROM spending_transactions WHERE identifier='b') IS DISTINCT FROM -6.67
    OR (SELECT price FROM spending_transactions WHERE identifier='c') IS NOT NULL
    OR (SELECT price FROM transactions WHERE identifier='a') <> -1
  THEN RAISE EXCEPTION 'Unexpected split, ambiguous match, or source mutation'; END IF;
END $$;
ROLLBACK;
