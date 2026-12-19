-- Observation time cannot establish which postings a captured balance includes.
ALTER TABLE card_ownership ADD COLUMN IF NOT EXISTS balance_posted_through DATE;
