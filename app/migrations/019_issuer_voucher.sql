-- Remember which issuer voucher a row without one stands for, for example a
-- row imported from a statement file. The row itself stays as it was.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS issuer_voucher VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_transactions_issuer_voucher
  ON transactions (vendor, issuer_voucher) WHERE issuer_voucher IS NOT NULL;

-- A linked row is as distinct as a row stored under its own voucher. Without
-- this, two purchases that reach the same amount would abort the whole sync.
DO $$
BEGIN
  IF to_regclass('idx_transactions_business_key_voucher') IS NULL THEN
    CREATE UNIQUE INDEX idx_transactions_business_key_voucher
      ON transactions (vendor, date, LOWER(TRIM(name)), ABS(price), COALESCE(account_number, ''),
        (CASE WHEN vendor = 'isracard' AND COALESCE(account_number, '') <> '' THEN
           CASE WHEN identifier ~ '^[1-9][0-9]{0,8}$' THEN identifier ELSE COALESCE(issuer_voucher, '') END
         ELSE '' END))
      WHERE vendor NOT LIKE 'manual_%';
  END IF;
  DROP INDEX IF EXISTS idx_transactions_business_key_isracard;
END $$;
