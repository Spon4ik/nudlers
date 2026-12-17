-- Retain the original guard for manual exclusions, other providers, and
-- fallback identifiers. Isracard supplies a nine-digit voucher as an integer.
-- The primary key still prevents a second insert of the same provider ID.
DO $$
BEGIN
  IF to_regclass('idx_transactions_business_key_isracard') IS NULL THEN
    CREATE UNIQUE INDEX idx_transactions_business_key_isracard
      ON transactions (vendor, date, LOWER(TRIM(name)), ABS(price), COALESCE(account_number, ''),
        (CASE WHEN vendor = 'isracard' AND COALESCE(account_number, '') <> ''
                   AND identifier ~ '^[1-9][0-9]{0,8}$'
              THEN identifier ELSE '' END))
      WHERE vendor NOT LIKE 'manual_%';
  END IF;
  DROP INDEX IF EXISTS idx_transactions_business_key;
END $$;
