CREATE OR REPLACE VIEW spending_transactions AS
SELECT t.identifier, t.vendor, t.account_number, t.date, t.processed_date,
       t.name, t.category, t.transaction_type,
       CASE WHEN fx.ils_price IS NOT NULL THEN 'ILS' ELSE t.charged_currency END AS charged_currency,
       CASE WHEN fx.ils_price IS NOT NULL THEN fx.ils_price
            WHEN nullif(t.charged_currency, '') IS NULL OR t.charged_currency = settings.currency
            THEN t.price::numeric END AS price,
       t.issuer_processed_date
FROM transactions t
CROSS JOIN (SELECT coalesce((SELECT value #>> '{}' FROM app_settings WHERE key = 'default_currency'), 'ILS') AS currency) settings
LEFT JOIN yahav_fx_allocations fx ON t.vendor = 'isracard' AND fx.identifier = t.identifier
  AND settings.currency = 'ILS';
