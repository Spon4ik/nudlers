-- Remember which issuer voucher a row without one stands for, for example a
-- row imported from a statement file. The row itself stays as it was.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS issuer_voucher VARCHAR(50);
CREATE INDEX IF NOT EXISTS idx_transactions_issuer_voucher
  ON transactions (vendor, issuer_voucher) WHERE issuer_voucher IS NOT NULL;
