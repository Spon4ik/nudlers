-- Match complete daily batches before applying any report date filters.
-- Accept one Isracard account per batch and one Yahav account in the ledger.
-- Never use a market rate or include the separate commission rows.
CREATE OR REPLACE VIEW yahav_fx_allocations AS
WITH bank AS (
  SELECT identifier AS bank_id, date AS posted, -price::numeric * 100 AS agorot,
         string_to_array(translate(name, U&'\202A\202B\202C\200E\200F', ''), '/') AS parts
  FROM transactions
  WHERE vendor = 'yahav' AND transaction_type = 'bank' AND status = 'completed'
    AND price < 0 AND charged_currency = 'ILS'
    AND (SELECT count(DISTINCT account_number) FROM transactions
         WHERE vendor = 'yahav' AND transaction_type = 'bank') = 1
), principal AS (
  SELECT bank_id, posted, agorot, parts[3] AS currency,
         CASE WHEN parts[4] ~ '^[0-9]+([.][0-9]{1,2})?$' THEN parts[4]::numeric END AS amount
  FROM bank
  WHERE parts[1] = 'קיזוז מטח או שח' AND parts[2] = 'קרן' AND parts[5] = 'ILS'
    AND CASE WHEN parts[6] ~ '^[0-9]+([.][0-9]{1,2})?$' THEN parts[6]::numeric * 100 END = agorot
), charges AS (
  SELECT identifier, date AS purchase_day, processed_date AS day, charged_currency AS currency,
         account_number, -price::numeric AS amount
  FROM transactions
  WHERE vendor = 'isracard' AND transaction_type = 'credit_card' AND status = 'completed'
    AND charged_currency IN ('USD','EUR') AND processed_date IS NOT NULL
), batches AS (
  -- A Sunday charge can settle together with Monday's charges. Only
  -- combine a shared purchase day when no Sunday principal was posted.
  SELECT c.identifier, c.account_number, c.currency, c.amount,
         CASE WHEN extract(isodow FROM c.day) = 7
              AND NOT EXISTS (SELECT 1 FROM principal p WHERE p.posted = c.day AND p.currency = c.currency)
              AND EXISTS (SELECT 1 FROM charges m WHERE m.day = c.day + 1
                          AND m.purchase_day = c.purchase_day AND m.currency = c.currency
                          AND m.account_number = c.account_number)
              THEN c.day + 1 ELSE c.day END AS day
  FROM charges c
), daily AS (
  SELECT day, currency, sum(amount) AS amount
  FROM batches
  GROUP BY day, currency
  HAVING count(DISTINCT account_number) = 1 AND bool_and(coalesce(account_number,'') <> '' AND amount > 0)
), candidates AS (
  SELECT d.*, b.bank_id, b.agorot, b.posted,
         count(*) OVER (PARTITION BY b.bank_id) AS bank_matches,
         count(*) OVER (PARTITION BY d.day, d.currency) AS batch_matches
  FROM daily d JOIN principal b ON b.currency = d.currency AND b.amount = d.amount
    AND b.posted BETWEEN d.day AND d.day + 1
), shares AS (
  SELECT c.identifier, b.bank_id, b.posted, b.agorot,
         b.agorot * c.amount / b.amount AS share
  FROM batches c JOIN candidates b USING (day, currency)
  WHERE b.bank_matches = 1 AND b.batch_matches = 1
), ranked AS (
  SELECT *, agorot - sum(floor(share)) OVER (PARTITION BY bank_id) AS remainder,
         row_number() OVER (PARTITION BY bank_id ORDER BY share - floor(share) DESC, identifier) AS position
  FROM shares
)
SELECT identifier, bank_id, posted,
       -(floor(share) + CASE WHEN position <= remainder THEN 1 ELSE 0 END) / 100 AS ils_price
FROM ranked;

-- Project only the fields needed for spending reports. Unmatched currency
-- rows retain their currency for the exclusion count but have no local price.
CREATE OR REPLACE VIEW spending_transactions AS
SELECT t.identifier, t.vendor, t.account_number, t.date, t.processed_date,
       t.name, t.category, t.transaction_type,
       CASE WHEN fx.ils_price IS NOT NULL THEN 'ILS' ELSE t.charged_currency END AS charged_currency,
       CASE WHEN fx.ils_price IS NOT NULL THEN fx.ils_price
            WHEN nullif(t.charged_currency, '') IS NULL OR t.charged_currency = settings.currency
            THEN t.price::numeric END AS price
FROM transactions t
CROSS JOIN (SELECT coalesce((SELECT value #>> '{}' FROM app_settings WHERE key = 'default_currency'), 'ILS') AS currency) settings
LEFT JOIN yahav_fx_allocations fx ON t.vendor = 'isracard' AND fx.identifier = t.identifier
  AND settings.currency = 'ILS';
