import { describe, it, expect, vi, beforeEach } from 'vitest';
import { claimCardOwnership, processScrapedAccounts } from '../pages/api/utils/scraperUtils';
import { getDB } from '../pages/api/db';

// Mock the database module
vi.mock('../pages/api/db', () => ({
    getDB: vi.fn()
}));

// Mock the logger
vi.mock('../utils/logger.js', () => ({
    default: {
        info: vi.fn(),
        error: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn()
    }
}));

describe('Account Balance Storage', () => {
    let mockClient: any;

    beforeEach(() => {
        vi.clearAllMocks();
        mockClient = {
            query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
            release: vi.fn()
        };
        (getDB as any).mockResolvedValue(mockClient);
    });

    describe('claimCardOwnership', () => {
        it('stores the latest Israeli posting day regardless of row order', async () => {
            await claimCardOwnership(mockClient, '1234', 'yahav', 1, 0,
                [{ date: '2026-11-30T22:00:00Z' }, { date: '2026-11-29' }]);
            expect(mockClient.query).toHaveBeenCalledWith(expect.stringContaining('balance_posted_through'),
                ['yahav', '1234', 1, 0, '2026-12-01']);
        });

        it('withholds a Yahav balance with no dated rows', async () => {
            await claimCardOwnership(mockClient, '1234', 'yahav', 1, 110, []);
            expect(mockClient.query).toHaveBeenCalledWith(expect.stringContaining('THEN NULL'), ['yahav', '1234', 1]);
        });

        it('should store balance when provided', async () => {
            await claimCardOwnership(mockClient, '1234', 'hapoalim', 1, 5000.5);

            expect(mockClient.query).toHaveBeenCalledWith(
                expect.stringContaining('INSERT INTO card_ownership'),
                expect.arrayContaining(['hapoalim', '1234', 1, 5000.5])
            );
            expect(mockClient.query).toHaveBeenCalledWith(
                expect.stringContaining('balance, balance_updated_at'),
                expect.anything()
            );
        });

        it('should not store balance when null', async () => {
            await claimCardOwnership(mockClient, '1234', 'hapoalim', 1);

            expect(mockClient.query).toHaveBeenCalledWith(
                expect.stringContaining('INSERT INTO card_ownership'),
                expect.arrayContaining(['hapoalim', '1234', 1])
            );
            expect(mockClient.query).not.toHaveBeenCalledWith(
                expect.stringContaining('balance,'),
                expect.anything()
            );
        });
    });

    describe('processScrapedAccounts', () => {
        it('rolls back a cancelled Yahav import before a partial day can commit', async () => {
            mockClient.cancel = vi.fn(() => false);
            await expect(processScrapedAccounts({
                client: mockClient, companyId: 'yahav', credentialId: 1, isBank: true,
                categorizationRules: [], categoryMappings: {}, billingCycleStartDay: 1,
                updateCategoryOnRescrape: false, onTransactionProcessed: mockClient.cancel,
                accounts: [{ accountNumber: '1234', balance: 7, txns: [
                    { date: '2026-12-01', description: 'A', chargedAmount: 5 },
                    { date: '2026-12-01', description: 'B', chargedAmount: 2 }
                ] }]
            })).rejects.toThrow('Incomplete Yahav');
            expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
            expect(mockClient.query).not.toHaveBeenCalledWith('COMMIT');
        });

        it.each([true, false])('requires agreement including repeated postings (matches=%s)', async matches => {
            mockClient.query.mockImplementation(async (sql: string) =>
                sql.includes('WITH captured') ? { rows: [{ matches }] } : { rows: [], rowCount: 0 });
            const run = processScrapedAccounts({
                client: mockClient, companyId: 'yahav', credentialId: 1, isBank: true,
                categorizationRules: [], categoryMappings: {}, billingCycleStartDay: 1,
                updateCategoryOnRescrape: false,
                accounts: [{ accountNumber: '1234', balance: 7, txns: [
                    { date: '2026-12-01', description: 'A', chargedAmount: 5, originalCurrency: 'ILS' },
                    { date: '2026-12-01', description: 'B', chargedAmount: 2, originalCurrency: 'ILS' }
                ] }]
            });
            if (matches) await run;
            else await expect(run).rejects.toThrow('Incomplete Yahav ledger reconciliation');
            expect(mockClient.query).toHaveBeenCalledWith(expect.stringContaining('EXCEPT ALL'),
                ['1234', expect.stringContaining('2026-12-01')]);
            expect(mockClient.query).toHaveBeenLastCalledWith(matches ? 'COMMIT' : 'ROLLBACK');
        });

        it('should pass balance from account to claimCardOwnership', async () => {
            const mockAccounts = [
                {
                    accountNumber: '1234',
                    balance: 7500.25,
                    txns: []
                }
            ];

            // Mock checkCardOwnership returning null (not owned by others)
            mockClient.query.mockResolvedValueOnce({ rows: [] }); // checkCardOwnership
            mockClient.query.mockResolvedValueOnce({ rows: [] }); // claimCardOwnership
            mockClient.query.mockResolvedValueOnce({ rows: [] }); // BEGIN
            mockClient.query.mockResolvedValueOnce({ rows: [] }); // COMMIT

            await processScrapedAccounts({
                client: mockClient,
                accounts: mockAccounts,
                companyId: 'hapoalim',
                credentialId: 1,
                categorizationRules: [],
                categoryMappings: {},
                billingCycleStartDay: 1,
                updateCategoryOnRescrape: false,
                isBank: true
            });

            // claimCardOwnership is the second query in the main loop
            const claimCall = mockClient.query.mock.calls.find((call: any[]) =>
                call[0].includes('INSERT INTO card_ownership') && call[1].includes(7500.25)
            );

            expect(claimCall).toBeDefined();
        });
    });
});
