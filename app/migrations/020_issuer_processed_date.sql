-- Keep issuer processing evidence separate from legacy processing dates.
-- Existing rows remain unknown until a voucher is replayed.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS issuer_processed_date DATE;
COMMENT ON COLUMN transactions.issuer_processed_date IS 'Explicit issuer processing date in Israeli local time; not a bank settlement date';
