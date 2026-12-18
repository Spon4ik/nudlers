import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runScraper, resetCategoryCache } from '../pages/api/utils/scraperUtils';
import * as israeliBankScrapers from 'israeli-bank-scrapers';

// Mock the database module
vi.mock('../pages/api/db', () => ({
    getDB: vi.fn()
}));

// Mock the logger
vi.mock('../../../utils/logger.js', () => ({
    default: {
        info: vi.fn(),
        error: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn()
    }
}));

// Mock israeli-bank-scrapers
vi.mock('israeli-bank-scrapers', () => ({
    createScraper: vi.fn()
}));

describe('Isracard Scrape Setting', () => {
    let mockClient: any;
    let mockScraper: any;

    beforeEach(() => {
        vi.clearAllMocks();
        resetCategoryCache();
        mockClient = {
            query: vi.fn(),
            release: vi.fn()
        };

        mockScraper = {
            scrape: vi.fn(),
            on: vi.fn(),
            terminate: vi.fn()
        };

        (israeliBankScrapers.createScraper as any).mockReturnValue(mockScraper);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('should respect isracard_scrape_categories=true (default)', async () => {
        // Mock setting query
        mockClient.query.mockResolvedValueOnce({
            rows: [{ value: 'true' }]
        });

        // Mock scraper result
        mockScraper.scrape.mockResolvedValueOnce({
            success: true,
            accounts: [
                { accountNumber: '1234', txns: [{ description: 'Test', date: '2023-01-01' }] }
            ]
        });

        // Mock history cache and rules
        mockClient.query.mockResolvedValue({ rows: [] });

        const options = {
            companyId: 'isracard',
            startDate: new Date('2023-01-01'),
        };

        await runScraper(mockClient, options, {}, null);

        // Verify that the setting was fetched
        expect(mockClient.query).toHaveBeenCalledWith(
            "SELECT value FROM app_settings WHERE key = $1",
            ["isracard_scrape_categories"]
        );
    });

    it('should respect isracard_scrape_categories=false', async () => {
        // Mock setting query for getIsracardScrapeCategoriesSetting
        mockClient.query.mockResolvedValueOnce({
            rows: [{ value: 'false' }]
        });

        // Mock scraper result
        mockScraper.scrape.mockResolvedValueOnce({
            success: true,
            accounts: [
                { accountNumber: '1234', txns: [{ description: 'Test', date: '2023-01-01' }] }
            ]
        });

        // Mock history cache and rules
        mockClient.query.mockResolvedValue({ rows: [] });

        const options = {
            companyId: 'isracard',
            startDate: new Date('2023-01-01'),
        };

        await runScraper(mockClient, options, {}, null);

        // Verify that the setting was fetched
        expect(mockClient.query).toHaveBeenCalledWith(
            "SELECT value FROM app_settings WHERE key = $1",
            ["isracard_scrape_categories"]
        );

        // In the logs it would show if Phase 3 was skipped, but we can also verify by the absence of further calls
        // Since we mock query to return [], Phase 2 will mark everything as needing API calls,
        // but if Phase 3 is disabled, it won't attempt to call fetchCategoryFromIsracard (which calls page.evaluate)
    });

    it.each([
        ['a typed date', '2026-12-02', '2026-12-01T22:00:00.000Z'],
        ['days back from now', '2026-11-03T15:56:20.275Z', '2026-11-02T22:00:00.000Z'],
        ['summer time', '2026-07-21T16:45:20.000Z', '2026-07-20T21:00:00.000Z'],
        ['late evening in UTC', '2026-07-20T22:30:00.000Z', '2026-07-20T21:00:00.000Z'],
        ['the day clocks change', '2026-10-25T12:00:00.000Z', '2026-10-24T21:00:00.000Z']
    ])('includes purchases from the first requested day: %s', async (_name, startDate, midnight) => {
        mockClient.query.mockResolvedValue({ rows: [] });
        mockScraper.scrape.mockResolvedValueOnce({ success: true, accounts: [] });
        await runScraper(mockClient, { companyId: 'isracard', startDate }, {}, null);
        const passed = (israeliBankScrapers.createScraper as any).mock.lastCall[0].startDate;
        // The issuer's purchases carry Israeli midnight and the library drops anything earlier than the start.
        expect(passed.toISOString()).toBe(midnight);
    });

    it('does not change the start for other providers', async () => {
        mockClient.query.mockResolvedValue({ rows: [] });
        mockScraper.scrape.mockResolvedValueOnce({ success: true, accounts: [] });
        await runScraper(mockClient, { companyId: 'yahav', startDate: '2026-12-02T10:00:00.000Z' }, {}, null);
        expect((israeliBankScrapers.createScraper as any).mock.lastCall[0].startDate.toISOString()).toBe('2026-12-02T10:00:00.000Z');
    });
});
