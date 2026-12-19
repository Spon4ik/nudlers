/** Return the start month of a billing cycle. A distinct payment on the cutoff closes the prior cycle. */
export function getBillingCycleSql(startDay = 10, dateCol = 'date', processedDateCol = 'processed_date') {
    // Keep bank cash flow and legacy rows on their original processing dates.
    const prefix = processedDateCol === 't.processed_date' ? 't.' : '';
    if (processedDateCol === prefix + 'processed_date') {
        processedDateCol = `(CASE WHEN ${prefix}vendor = 'isracard' AND ${prefix}transaction_type = 'credit_card'
            THEN COALESCE(${prefix}issuer_processed_date, ${processedDateCol}) ELSE ${processedDateCol} END)`;
    }
    return `
        TO_CHAR(
            CASE 
                /* 1. If we have a specific billing date (processed_date) that differs from the transaction date,
                   it already represents a determined billing moment.
                   If it's on or after the startDay, it belongs to this month's cycle.
                   If it's before the startDay, it belongs to the previous month's cycle. */
                WHEN ${processedDateCol} IS NOT NULL AND ${processedDateCol} != ${dateCol}
                THEN (
                    CASE 
                        WHEN EXTRACT(DAY FROM ${processedDateCol}) > ${startDay} 
                        THEN ${processedDateCol}
                        ELSE (${processedDateCol} - INTERVAL '1 month')
                    END
                )
                /* 2. Standard logic for new transactions or bank transactions (where date == processed_date):
                   Anything on or after the startDay belongs to the current month's cycle.
                   Anything before the startDay belongs to the previous month's cycle. */
                WHEN EXTRACT(DAY FROM COALESCE(${processedDateCol}, ${dateCol})) >= ${startDay} 
                THEN COALESCE(${processedDateCol}, ${dateCol})
                ELSE (COALESCE(${processedDateCol}, ${dateCol}) - INTERVAL '1 month')
            END, 
            'YYYY-MM'
        )
    `;
}
