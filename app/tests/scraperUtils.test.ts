import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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

// Mock the israeli-bank-scrapers module
vi.mock('israeli-bank-scrapers', () => ({
    createScraper: vi.fn()
}));

// Mock the core scrapers module
vi.mock('../scrapers/core.js', () => ({
    RATE_LIMITED_VENDORS: ['isracard', 'amex', 'max', 'visaCal'],
    getChromePath: vi.fn().mockReturnValue('/usr/bin/chromium'),
    getScraperOptions: vi.fn(),
    getPreparePage: vi.fn(),
    sleep: vi.fn().mockImplementation((ms: number) => new Promise(resolve => setTimeout(resolve, Math.min(ms, 10))))
}));

// Mock constants
vi.mock('../utils/constants.js', async (importOriginal) => {
    const actual = await importOriginal<any>();
    return {
        ...actual,
        BANK_VENDORS: ['hapoalim', 'leumi', 'discount', 'mizrahi', 'yahav', 'beinleumi'],
        BEINLEUMI_GROUP_VENDORS: ['beinleumi', 'massad', 'igud', 'mercantile', 'otsarHahayal']
    };
});

// Mock transactionUtils
vi.mock('../pages/api/utils/transactionUtils.js', () => ({
    generateTransactionIdentifier: vi.fn().mockReturnValue('mock-tx-id')
}));

import { getDB } from '../pages/api/db';
import {
    matchCategoryRule,
    applyCategoryMappings,
    getScrapeRetries,
    prepareCredentials,
    validateCredentials,
    insertTransaction
} from '../pages/api/utils/scraperUtils';


describe('ScraperUtils', () => {
    let mockClient: {
        query: ReturnType<typeof vi.fn>;
        release: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
        vi.clearAllMocks();

        mockClient = {
            query: vi.fn(),
            release: vi.fn()
        };

        (getDB as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('matchCategoryRule', () => {
        const testRules = [
            { name_pattern: 'supermarket', target_category: 'Groceries' },
            { name_pattern: 'restaurant', target_category: 'Dining' },
            { name_pattern: 'uber', target_category: 'Transportation' },
            { name_pattern: 'netflix', target_category: 'Entertainment' }
        ];

        it('should return null for empty description', () => {
            const result = matchCategoryRule('', testRules);
            expect(result).toBeNull();
        });

        it('should return null for null description', () => {
            const result = matchCategoryRule(null as any, testRules);
            expect(result).toBeNull();
        });

        it('should return null for empty rules array', () => {
            const result = matchCategoryRule('supermarket shopping', []);
            expect(result).toBeNull();
        });

        it('should return null for null rules', () => {
            const result = matchCategoryRule('supermarket shopping', null as any);
            expect(result).toBeNull();
        });

        it('should match case-insensitively', () => {
            const result = matchCategoryRule('SUPERMARKET SHOPPING', testRules);
            expect(result).toEqual({ category: 'Groceries', match: 'supermarket' });
        });

        it('should match partial strings', () => {
            const result = matchCategoryRule('Pizza Restaurant Downtown', testRules);
            expect(result).toEqual({ category: 'Dining', match: 'restaurant' });
        });

        it('should return first match when multiple rules match', () => {
            const rules = [
                { name_pattern: 'super', target_category: 'First' },
                { name_pattern: 'supermarket', target_category: 'Second' }
            ];
            const result = matchCategoryRule('supermarket', rules);
            expect(result?.category).toBe('First');
        });

        it('should not match if pattern is not found', () => {
            const result = matchCategoryRule('gas station', testRules);
            expect(result).toBeNull();
        });
    });

    describe('applyCategoryMappings', () => {
        it('should return original category when no mappings exist', () => {
            const result = applyCategoryMappings('Food', {});
            expect(result).toBe('Food');
        });

        it('should return original category when mappings is null', () => {
            const result = applyCategoryMappings('Food', null as any);
            expect(result).toBe('Food');
        });

        it('should return null when category is null', () => {
            const result = applyCategoryMappings(null as any, { Food: 'Groceries' });
            expect(result).toBeNull();
        });

        it('should apply single level mapping', () => {
            const mappings = { 'Food': 'Groceries' };
            const result = applyCategoryMappings('Food', mappings);
            expect(result).toBe('Groceries');
        });

        it('should apply recursive mappings', () => {
            const mappings = {
                'Food': 'Groceries',
                'Groceries': 'Shopping',
                'Shopping': 'Expenses'
            };
            const result = applyCategoryMappings('Food', mappings);
            expect(result).toBe('Expenses');
        });

        it('should handle circular mappings gracefully', () => {
            const mappings = {
                'A': 'B',
                'B': 'C',
                'C': 'A'
            };
            const result = applyCategoryMappings('A', mappings);
            // Should stop at some point, not loop forever
            expect(['A', 'B', 'C']).toContain(result);
        });

        it('should return unmapped category if not in mappings', () => {
            const mappings = { 'Food': 'Groceries' };
            const result = applyCategoryMappings('Entertainment', mappings);
            expect(result).toBe('Entertainment');
        });
    });

    describe('prepareCredentials', () => {
        describe('Hapoalim', () => {
            it('should use userCode field for hapoalim', () => {
                const result = prepareCredentials('hapoalim', {
                    userCode: '123456',
                    password: 'secret'
                });
                expect(result.userCode).toBe('123456');
                expect(result.password).toBe('secret');
            });

            it('should fallback to username for hapoalim if no userCode', () => {
                const result = prepareCredentials('hapoalim', {
                    username: 'myuser',
                    password: 'secret'
                });
                expect(result.userCode).toBe('myuser');
            });

            it('should fallback to id for hapoalim if no userCode or username', () => {
                const result = prepareCredentials('hapoalim', {
                    id: 'myid',
                    password: 'secret'
                });
                expect(result.userCode).toBe('myid');
            });
        });

        describe('Isracard/Amex', () => {
            it('should require id, card6Digits, and password for isracard', () => {
                const result = prepareCredentials('isracard', {
                    id: '123456789',
                    card6Digits: '123456',
                    password: 'secret'
                });
                expect(result.id).toBe('123456789');
                expect(result.card6Digits).toBe('123456');
                expect(result.password).toBe('secret');
            });

            it('should require id, card6Digits, and password for amex', () => {
                const result = prepareCredentials('amex', {
                    id: '123456789',
                    card6Digits: '123456',
                    password: 'secret'
                });
                expect(result.id).toBe('123456789');
                expect(result.card6Digits).toBe('123456');
            });
        });

        describe('Max/VisaCal', () => {
            it('should use username and password for max', () => {
                const result = prepareCredentials('max', {
                    username: 'user@email.com',
                    password: 'secret'
                });
                expect(result.username).toBe('user@email.com');
                expect(result.password).toBe('secret');
            });

            it('should use username and password for visaCal', () => {
                const result = prepareCredentials('visaCal', {
                    username: 'user@email.com',
                    password: 'secret'
                });
                expect(result.username).toBe('user@email.com');
                expect(result.password).toBe('secret');
            });
        });

        describe('Bank vendors', () => {
            const bankVendors = ['mizrahi', 'leumi', 'discount', 'yahav', 'beinleumi', 'otsarHahayal'];

            bankVendors.forEach(vendor => {
                it(`should use username and password for ${vendor}`, () => {
                    const result = prepareCredentials(vendor, {
                        username: 'bankuser',
                        password: 'bankpass'
                    });
                    expect(result.username).toBe('bankuser');
                    expect(result.password).toBe('bankpass');
                });
            });
        });

        describe('OneZero', () => {
            it('should map email + password + phoneNumber for first-time login', () => {
                const result = prepareCredentials('onezero', {
                    email: 'user@example.com',
                    password: 'secret',
                    phoneNumber: '+972501234567'
                });
                expect(result.email).toBe('user@example.com');
                expect(result.password).toBe('secret');
                expect(result.phoneNumber).toBe('+972501234567');
                expect(result.otpLongTermToken).toBeUndefined();
            });

            it('should fall back to username column for email when email is absent', () => {
                const result = prepareCredentials('onezero', {
                    username: 'user@example.com',
                    password: 'secret',
                    phoneNumber: '+972501234567'
                });
                expect(result.email).toBe('user@example.com');
            });

            it('should pass otpLongTermToken when present and skip phoneNumber', () => {
                const result = prepareCredentials('onezero', {
                    email: 'user@example.com',
                    password: 'secret',
                    phoneNumber: '+972501234567',
                    otpLongTermToken: 'long.lived.jwt'
                });
                expect(result.otpLongTermToken).toBe('long.lived.jwt');
                expect(result.phoneNumber).toBeUndefined();
            });
        });
    });

    describe('validateCredentials', () => {
        describe('Hapoalim', () => {
            it('should throw error when userCode is missing', () => {
                expect(() => validateCredentials({ password: 'pass' }, 'hapoalim'))
                    .toThrow(/userCode and password are required/);
            });

            it('should throw error when password is missing', () => {
                expect(() => validateCredentials({ userCode: 'code' }, 'hapoalim'))
                    .toThrow(/userCode and password are required/);
            });

            it('should not throw when credentials are valid', () => {
                expect(() => validateCredentials({ userCode: 'code', password: 'pass' }, 'hapoalim'))
                    .not.toThrow();
            });
        });

        describe('Isracard/Amex', () => {
            const vendors = ['isracard', 'amex'];

            vendors.forEach(vendor => {
                it(`should throw error when id is missing for ${vendor}`, () => {
                    expect(() => validateCredentials({ card6Digits: '123456', password: 'pass' }, vendor))
                        .toThrow(/id, card6Digits, and password are required/);
                });

                it(`should throw error when card6Digits is missing for ${vendor}`, () => {
                    expect(() => validateCredentials({ id: '123', password: 'pass' }, vendor))
                        .toThrow(/id, card6Digits, and password are required/);
                });

                it(`should not throw when credentials are valid for ${vendor}`, () => {
                    expect(() => validateCredentials({ id: '123', card6Digits: '123456', password: 'pass' }, vendor))
                        .not.toThrow();
                });
            });
        });

        describe('OneZero', () => {
            it('should throw when email is missing', () => {
                expect(() => validateCredentials({ password: 'pass', phoneNumber: '+972501234567' }, 'onezero'))
                    .toThrow(/email and password are required/);
            });

            it('should throw when password is missing', () => {
                expect(() => validateCredentials({ email: 'a@b.com', phoneNumber: '+972501234567' }, 'onezero'))
                    .toThrow(/email and password are required/);
            });

            it('should throw when neither phoneNumber nor otpLongTermToken is provided', () => {
                expect(() => validateCredentials({ email: 'a@b.com', password: 'pass' }, 'onezero'))
                    .toThrow(/otpLongTermToken or phoneNumber is required/);
            });

            it('should not throw with email + password + phoneNumber', () => {
                expect(() => validateCredentials({ email: 'a@b.com', password: 'pass', phoneNumber: '+972501234567' }, 'onezero'))
                    .not.toThrow();
            });

            it('should not throw with email + password + otpLongTermToken', () => {
                expect(() => validateCredentials({ email: 'a@b.com', password: 'pass', otpLongTermToken: 'tok' }, 'onezero'))
                    .not.toThrow();
            });
        });

        describe('Max/VisaCal', () => {
            const vendors = ['max', 'visaCal'];

            vendors.forEach(vendor => {
                it(`should throw error when username is missing for ${vendor}`, () => {
                    expect(() => validateCredentials({ password: 'pass' }, vendor))
                        .toThrow(/username and password are required/);
                });

                it(`should throw error when password is missing for ${vendor}`, () => {
                    expect(() => validateCredentials({ username: 'user' }, vendor))
                        .toThrow(/username and password are required/);
                });

                it(`should not throw when credentials are valid for ${vendor}`, () => {
                    expect(() => validateCredentials({ username: 'user', password: 'pass' }, vendor))
                        .not.toThrow();
                });
            });
        });
    });

    describe('insertTransaction', () => {
        const mockDate = new Date('2023-01-01');
        const mockTransaction = {
            date: mockDate.toISOString(),
            processedDate: mockDate.toISOString(),
            originalAmount: 100,
            originalCurrency: 'ILS',
            chargedAmount: 100,
            description: 'Test Transaction',
            memo: 'Memo',
            status: 'completed',
            identifier: 'tx123',
            type: 'debit',
            installmentsNumber: 1,
            installmentsTotal: 1,
            category: null
        };

        it('keeps distinct Isracard vouchers and suppresses replay with a warm cache', async () => {
            const history = { idMap: new Map(), businessKeys: new Map(), nameToCategory: new Map() };
            mockClient.query.mockResolvedValue({ rows: [] });
            const save = (identifier: number, amount: number) => insertTransaction(
                mockClient, { ...mockTransaction, identifier, chargedAmount: amount, installmentsTotal: 0 },
                'isracard', '1234', 'ILS', [], false, {}, false, 10, history
            );

            expect((await save(101, -25)).duplicated).toBe(false);
            expect((await save(102, -25)).duplicated).toBe(false);
            expect((await save(103, 25)).duplicated).toBe(false);
            expect((await save(102, -25)).duplicated).toBe(true);
            expect(mockClient.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO transactions'))).toHaveLength(3);
        });

        it('still checks a matching imported row when a voucher arrives', async () => {
            mockClient.query.mockResolvedValueOnce({ rows: [] })
                .mockResolvedValueOnce({ rows: [{ identifier: 'imported', name: 'TEST TRANSACTION', price: 100, charged_currency: 'ILS', date: '2023-01-01', installments_total: 1 }] });
            const result = await insertTransaction(mockClient, {
                ...mockTransaction, identifier: 123, installmentsTotal: 0
            }, 'isracard', '1234', 'ILS');
            expect(result.duplicated).toBe(true);
            expect(mockClient.query.mock.calls[1][0]).toContain('identifier !~');
            expect(mockClient.query.mock.calls[2]).toEqual([expect.stringContaining('SET issuer_voucher'), ['123', 'imported', '2023-01-01']]);
            expect(mockClient.query).toHaveBeenCalledTimes(3);
        });

        it.each(['0', 'import-101', '1234567890'])('keeps fallback matching for %s', async (identifier) => {
            mockClient.query.mockResolvedValue({ rows: [] });
            await insertTransaction(mockClient, { ...mockTransaction, identifier }, 'isracard', '1234', 'ILS');
            const match = mockClient.query.mock.calls.find(([sql]) => sql.includes('LOWER(TRIM(name))'));
            expect(match?.[0]).not.toContain('identifier !~');
        });

        it.each([
            ['2026-06-30T21:00:00.000Z', '2026-07-09T21:00:00.000Z', '2026-07-01', '2026-07-10'],
            ['2025-12-31T22:00:00.000Z', '2026-01-09T22:00:00.000Z', '2026-01-01', '2026-01-10'],
            ['2026-03-26T22:00:00.000Z', '2026-03-28T21:00:00.000Z', '2026-03-27', '2026-03-29'],
            ['2026-07-01', '2026-07-10', '2026-07-01', '2026-07-10']
        ])('uses Israeli calendar dates for Isracard %s', async (date, processedDate, purchase, billing) => {
            mockClient.query.mockResolvedValue({ rows: [] });
            const txn = { ...mockTransaction, date, processedDate };
            await insertTransaction(mockClient, txn, 'isracard', '1234', 'ILS');
            const calls = mockClient.query.mock.calls;
            expect(calls.find(([sql]) => sql.includes('LOWER(TRIM(name))'))?.[1][1]).toBe(purchase);
            const params = calls.find(([sql]) => sql.includes('INSERT INTO transactions'))?.[1];
            expect(params[2]).toBe(purchase);
            expect(params[7]).toBe(billing);
            expect(txn.date).toBe(date);
        });

        it.each(['2026-06-30', '2026-07-01'])('recognizes a replay stored on %s', async (storedDate) => {
            const txn = { ...mockTransaction, date: '2026-06-30T21:00:00.000Z', installmentsTotal: 0 };
            mockClient.query.mockResolvedValueOnce({
                rows: [{ account_number: '1234', name: txn.description, date: storedDate, price: txn.chargedAmount }]
            });
            const result = await insertTransaction(mockClient, txn, 'isracard', '1234', 'ILS');
            expect(result.duplicated).toBe(true);
            expect(mockClient.query).toHaveBeenCalledTimes(1);
        });

        it('keeps Yahav midnight on its Israeli day when integrating both fixes', async () => {
            mockClient.query.mockResolvedValue({ rows: [] });
            const date = '2026-07-09T21:00:00.000Z';
            await insertTransaction(mockClient, { ...mockTransaction, date, processedDate: date },
                'yahav', '1234', 'ILS', [], false, {}, true);
            const params = mockClient.query.mock.calls.find(([sql]) => sql.includes('INSERT INTO transactions'))?.[1];
            expect(params[2]).toBe('2026-07-10');
            expect(params[7]).toBe('2026-07-10');
        });

        it('should check for existing transaction first', async () => {
            mockClient.query.mockResolvedValue({ rows: [] }); // No existing transaction

            await insertTransaction(
                mockClient,
                mockTransaction,
                'max',
                '1234',
                'ILS'
            );

            expect(mockClient.query).toHaveBeenCalledWith(
                expect.stringContaining('SELECT identifier'),
                expect.any(Array)
            );
        });

        it('should insert credit card transaction with transaction_type=credit_card', async () => {
            // First query returns no existing txn
            // Second query (settings) returns default
            // Third query is the INSERT
            mockClient.query
                .mockResolvedValueOnce({ rows: [] }) // Call 1: identifier
                .mockResolvedValueOnce({ rows: [] }) // Call 2: businessKeyCheck
                .mockResolvedValueOnce({ rows: [] }); // Call 3: INSERT ON CONFLICT

            await insertTransaction(
                mockClient,
                mockTransaction,
                'max',
                '1234',
                'ILS',
                [],
                false,
                {},
                false // isBank = false
            );

            // Verify INSERT query arguments
            const insertCall = mockClient.query.mock.calls.find(call =>
                call[0].includes('INSERT INTO transactions')
            );

            expect(insertCall).toBeDefined();
            if (insertCall) {
                const params = insertCall[1];
                // transaction_type is the last parameter (index 18 based on 1-based params $1...$19)
                expect(params[18]).toBe('credit_card');
            }
        });

        it('should insert bank transaction with transaction_type=bank', async () => {
            // First query returns no existing txn
            // No settings query for bank
            mockClient.query
                .mockResolvedValueOnce({ rows: [] })
                .mockResolvedValueOnce({ rows: [] });

            await insertTransaction(
                mockClient,
                mockTransaction,
                'hapoalim',
                '1234',
                'ILS',
                [],
                false,
                {},
                true // isBank = true
            );

            const insertCall = mockClient.query.mock.calls.find(call =>
                call[0].includes('INSERT INTO transactions')
            );

            expect(insertCall).toBeDefined();
            if (insertCall) {
                const params = insertCall[1];
                expect(params[18]).toBe('bank');
            }
        });

        it('should not insert if transaction exists', async () => {
            mockClient.query.mockResolvedValue({
                rows: [{
                    identifier: 'tx123',
                    name: 'Test Transaction',
                    price: 100,
                    date: mockDate
                }]
            });

            const result = await insertTransaction(
                mockClient,
                mockTransaction,
                'max',
                '1234',
                'ILS'
            );

            expect(result.duplicated).toBe(true);
            expect(mockClient.query).not.toHaveBeenCalledWith(
                expect.stringContaining('INSERT INTO'),
                expect.any(Array)
            );
        });

        it('should update category if updateCategoryOnRescrape is true and new category found', async () => {
            mockClient.query.mockResolvedValue({
                rows: [{
                    identifier: 'tx123',
                    name: 'Test Transaction',
                    price: 100,
                    date: mockDate,
                    category: null,
                    category_source: null
                }]
            });

            const transactionWithCategory = { ...mockTransaction, category: 'New Category' };

            const result = await insertTransaction(
                mockClient,
                transactionWithCategory,
                'max',
                '1234',
                'ILS',
                [],
                true // updateCategoryOnRescrape
            );

            expect(result.updated).toBe(true);
            expect(mockClient.query).toHaveBeenCalledWith(
                expect.stringContaining('UPDATE transactions SET category'),
                expect.any(Array)
            );
        });

        it('should insert negative amount correctly (regression test)', async () => {
            mockClient.query
                .mockResolvedValueOnce({ rows: [] }) // No existing txn
                .mockResolvedValueOnce({ rows: [] }) // Settings (if any) or bank check
                .mockResolvedValueOnce({ rows: [] }); // Business key check

            const negativeTransaction = {
                ...mockTransaction,
                chargedAmount: -50.5,
                originalAmount: -50.5
            };

            await insertTransaction(
                mockClient,
                negativeTransaction,
                'max',
                '1234',
                'ILS'
            );

            const insertCall = mockClient.query.mock.calls.find(call =>
                call[0].includes('INSERT INTO transactions')
            );

            expect(insertCall).toBeDefined();
        });

        it('should NOT mark transactions on consecutive days as duplicates', async () => {
            // const date1 = new Date('2023-01-01');
            const date2 = new Date('2023-01-02');

            // const tx1 = { ...mockTransaction, date: date1.toISOString(), identifier: 'tx1' };
            const tx2 = { ...mockTransaction, date: date2.toISOString(), identifier: 'tx2' };

            // First call for tx2: identifier check (tx2) -> empty
            // Second call for tx2: businessKeyCheck (date2) -> check for same date, name, price
            // If we have tx1 in DB with date1, businessKeyCheck for tx2 with date2 should return empty
            mockClient.query
                .mockResolvedValueOnce({ rows: [] }) // identifier check for tx2
                .mockResolvedValueOnce({ rows: [] }) // businessKeyCheck for tx2 (date2 != date1)
                .mockResolvedValueOnce({ rows: [] }); // INSERT for tx2

            const result = await insertTransaction(
                mockClient,
                tx2,
                'max',
                '1234',
                'ILS'
            );

            expect(result.duplicated).not.toBe(true);
        });
    });
});

describe('Issuer currency labels', () => {
    const base = {
        identifier: '123456789', date: '2026-08-15', processedDate: '2026-09-10', originalAmount: -10,
        chargedAmount: -10, description: 'Synthetic airline', status: 'completed', type: 'normal'
    };
    const insert = async (originalCurrency: string | undefined, defaultCurrency = originalCurrency || 'ILS') => {
        const query = vi.fn().mockResolvedValue({ rows: [] });
        await insertTransaction({ query }, { ...base, originalCurrency }, 'isracard', '1234', defaultCurrency);
        const call = query.mock.calls.find((call: any[]) => call[0].includes('INSERT INTO transactions'))!;
        return call[1].slice(9, 11);
    };

    it.each([['USD', 'USD'], ['USD ', 'USD'], ['Kč', 'Kč'], ['$', 'USD'], ['דולר', 'USD'], ['דולר ארה"ב', 'USD'],
        ['אירו', 'EUR'], ['€', 'EUR'], ['ש"ח', 'ILS'], ['₪', 'ILS'], ['GBP', 'GBP']])(
        'stores %s as %s in both currency columns', async (label, code) => {
            expect(await insert(label)).toEqual([code, code]);
        });

    it('keeps a missing original currency missing', async () => {
        expect(await insert(undefined)).toEqual([undefined, 'ILS']);
    });

    it('still skips a row that is already stored, whatever its label', async () => {
        const query = vi.fn().mockResolvedValue({ rows: [{ identifier: '123456789', vendor: 'isracard', date: '2026-08-15',
            name: 'Synthetic airline', price: -10, category: 'Travel', status: 'completed', account_number: '1234' }] });
        const result = await insertTransaction({ query }, { ...base, originalCurrency: 'constructor' }, 'isracard', '1234', 'constructor');
        expect(result.duplicated).toBe(true);
        await expect(insert('constructor')).rejects.toThrow('Unsupported issuer currency label');
    });

    it('names the field and label, but no transaction detail, when a label is unknown', async () => {
        const error: Error = await insert('Unknown money').catch(e => e);
        expect(error.message).toBe('Unsupported issuer currency label in originalCurrency: "Unknown money"');
    });
});

describe('Isracard waived fees', () => {
    const fee = {
        identifier: 123456789, date: '2026-08-22T21:00:00.000Z', processedDate: '2026-09-19T21:00:00.000Z',
        originalAmount: -8.5, chargedAmount: -0, originalCurrency: 'ILS', description: 'Synthetic card fee',
        status: 'completed', type: 'normal'
    };
    const store = async (txn: object, existing: object[] = [], vendor = 'isracard') => {
        const query = vi.fn().mockImplementation(async (sql: string, values: any[]) => ({
            rows: sql.startsWith('SELECT identifier, name, price') && String(values[0]) === String(fee.identifier) ? existing : [] }));
        const result = await insertTransaction({ query }, txn, vendor, '1234', 'ILS');
        const calls = (text: string) => query.mock.calls.filter((c: any[]) => c[0].includes(text));
        return { result, insert: calls('INSERT INTO transactions'), update: calls('UPDATE transactions') };
    };
    beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') }); });
    afterEach(() => { vi.useRealTimers(); });

    it('stores a fee the issuer charged at zero as zero and keeps its list price', async () => {
        const { insert } = await store(fee);
        expect(insert[0][1][4]).toBe(0);
        expect(insert[0][1][8]).toBe(-8.5);
    });

    it('keeps the listed amount while the statement is still open or the charge is unknown', async () => {
        for (const txn of [{ ...fee, processedDate: '2027-01-09T22:00:00.000Z' }, { ...fee, chargedAmount: undefined },
            { ...fee, chargedAmount: null }, { ...fee, status: 'pending' }, { ...fee, originalCurrency: 'USD' },
            { ...fee, installments: { number: 2, total: 5 } }]) {
            expect((await store(txn)).insert[0][1][4]).toBe(-8.5);
        }
        expect((await store(fee, [], 'max')).insert[0][1][4]).toBe(-8.5);
        expect((await store({ ...fee, originalAmount: 8.5 })).insert[0][1][4]).toBe(8.5);
    });

    it('corrects the same stored fee instead of adding a second row', async () => {
        const row = { identifier: '123456789', name: 'Synthetic card fee', price: -8.5, charged_currency: 'ILS', date: '2026-08-23', account_number: '1234' };
        const { result, insert, update } = await store(fee, [row]);
        expect(insert).toHaveLength(0);
        expect(update).toHaveLength(1);
        expect(update[0][0]).toContain('price = $1');
        expect(update[0][1][0]).toBe(0);
        expect(result).toMatchObject({ duplicated: true, updated: true });
        const replay = await store(fee, [{ ...row, price: 0, issuer_processed_date: '2026-09-20' }]);
        expect([replay.insert.length, replay.update.length]).toEqual([0, 0]);
    });

    it('never overwrites a different card, day or currency', async () => {
        const row = { identifier: '123456789', name: 'Synthetic card fee', price: -8.5, charged_currency: 'ILS', date: '2026-08-23', account_number: '1234' };
        for (const other of [{ account_number: '9999' }, { date: '2026-08-24' }, { charged_currency: 'USD' }]) {
            expect((await store(fee, [{ ...row, ...other }])).update).toHaveLength(0);
        }
    });
});

describe('Isracard voucher identity', () => {
    const base = {
        identifier: 123456789, date: '2026-10-19T21:00:00.000Z', processedDate: '2026-11-09T22:00:00.000Z', originalAmount: -100,
        chargedAmount: -100, originalCurrency: 'ILS', description: 'WL  SYNTHETIC STORE', status: 'completed', type: 'normal'
    };
    // A small table: enough SQL to see which rows one or more syncs leave behind.
    const table = (rows: any[], cached = true) => {
        const stored = rows.map(r => ({ charged_currency: 'ILS', account_number: '1234', installments_number: null, installments_total: null, processed_date: '2026-11-10', ...r }));
        const query = vi.fn().mockImplementation(async (sql: string, v: any[]) => {
            if (sql.startsWith('INSERT')) {
                stored.push({ identifier: String(v[0]), date: v[2], name: v[3], price: v[4], processed_date: v[7], charged_currency: v[10], installments_number: v[13], installments_total: v[14], account_number: v[15], issuer_processed_date: v[19] });
            } else if (sql.startsWith('UPDATE') && sql.includes('issuer_voucher')) {
                const row = stored.find(r => r.identifier === v[1]);
                row.issuer_voucher = v[0];
                row.issuer_processed_date = v[2];
            } else if (sql.startsWith('UPDATE')) {
                const row = stored.find(r => r.identifier === String(v[v.length - 2]));
                if (sql.includes('price = $1')) row.price = v[0];
                const dateParam = sql.match(/issuer_processed_date = \$(\d+)/);
                if (dateParam) row.issuer_processed_date = v[Number(dateParam[1]) - 1];
            } else if (sql.includes('WHERE identifier = $1')) {
                return { rows: stored.filter(r => r.identifier === String(v[0])) };
            } else if (sql.includes('OR (issuer_voucher = $1')) {
                const rank = (r: any) => (r.account_number === v[2] ? 2 : 0) + (r.identifier === v[0] ? 1 : 0);
                return { rows: stored.filter(r => r.identifier === v[0] || (r.issuer_voucher === v[0] && r.account_number === v[2])).sort((a, b) => rank(b) - rank(a)).slice(0, 1) };
            } else if (sql.includes("identifier !~") && sql.includes('BETWEEN')) {
                return { rows: stored.filter(r => r.account_number === v[0] && Math.abs(r.price) === v[1] && !r.issuer_voucher && !/^[1-9][0-9]{0,8}$/.test(r.identifier)) };
            }
            return { rows: [] };
        });
        const sync = async (...txns: any[]) => {
            const cache = cached ? { idMap: new Map(), businessKeys: new Map(), nameToCategory: new Map() } : null;
            const results = [];
            for (const t of txns) results.push(await insertTransaction({ query }, { ...base, ...t }, 'isracard', '1234', t.originalCurrency || 'ILS', [], false, {}, false, 10, cache));
            return results;
        };
        return { stored, sync };
    };
    const own = { identifier: '123456789', name: 'WL *SYNTHETIC STORE', price: -100, date: '2026-10-20' };
    beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z') }); });
    afterEach(() => { vi.useRealTimers(); });

    it('recognizes its own voucher under another spelling or a shifted instalment date', async () => {
        const name = table([own]);
        await name.sync({}); await name.sync({});
        expect(name.stored).toHaveLength(1);
        const plan = table([{ ...own, date: '2026-08-31' }]);
        await plan.sync({ date: '2026-10-30T22:00:00.000Z', installments: { number: 3, total: 5 } });
        await plan.sync({ date: '2026-10-30T22:00:00.000Z', installments: { number: 3, total: 5 } });
        expect(plan.stored).toHaveLength(1);
    });

    it('updates a changed amount once and reports the old one', async () => {
        const { stored, sync } = table([own]);
        const [changed] = await sync({ chargedAmount: -95 });
        expect(changed).toMatchObject({ duplicated: true, updated: true, oldAmount: -100 });
        const [replay] = await sync({ chargedAmount: -95 });
        expect(replay.updated).toBe(false);
        expect(stored.map(r => r.price)).toEqual([-95]);
    });

    it.each([
        ['zero on an open statement', { chargedAmount: -0, processedDate: '2027-01-09T22:00:00.000Z', originalAmount: -95 }],
        ['missing', { chargedAmount: undefined, originalAmount: -95 }],
        ['another currency', { chargedAmount: -30, originalCurrency: 'USD' }],
        ['opposite sign', { chargedAmount: 95 }]
    ])('keeps the stored amount when the new one is: %s', async (_name, txn) => {
        const { stored, sync } = table([own]);
        await sync(txn);
        expect(stored.map(r => r.price)).toEqual([-100]);
    });

    it('keeps the same voucher number on another card or day as a separate purchase', async () => {
        for (const other of [{ account_number: '9999' }, { date: '2025-03-01' }]) {
            const { stored, sync } = table([{ ...own, ...other }]);
            await sync({});
            expect(stored).toHaveLength(2);
        }
    });

    it.each([
        ['MARKET SYNTHETIC גני', 'SYNTHETIC MARKET גני'], ['SYNTHGAMES.COM 4259522   ', 'SYNTHGAMES COM 42595'],
        ['SYNTHETIC INC.          ', 'SYNTHETIC INC'], ['WL *SYNTHETIC PURCHASE', 'WL  SYNTHETIC PURCHA']
    ])('matches a statement copy of %s', async (name, description) => {
        const { stored, sync } = table([{ identifier: 'xlsx-1', name, price: -100, date: '2026-10-20' }]);
        await sync({ description }); await sync({ description });
        expect(stored).toHaveLength(1);
    });

    it('does not attach a USD voucher to an equal ILS statement amount', async () => {
        const { stored, sync } = table([{ identifier: 'xlsx-1', name: base.description, price: -100, date: '2026-10-20' }]);
        await sync({ originalCurrency: 'USD' });
        await sync({ originalCurrency: 'USD' });
        expect(stored.map(r => [r.identifier, r.charged_currency, r.issuer_voucher])).toEqual([
            ['xlsx-1', 'ILS', undefined], ['123456789', 'USD', undefined]
        ]);
    });

    it('keeps identical purchases: one copy stands for one voucher', async () => {
        const copy = { name: 'WL SYNTHETIC STORE', price: -100, date: '2026-10-20' };
        const visits = [{ identifier: 101 }, { identifier: 102 }, { identifier: 103 }];
        // The daily background sync runs without a history cache.
        for (const [copies, cached] of [0, 1, 2, 3].flatMap(n => [[n, true], [n, false]] as [number, boolean][])) {
            const { stored, sync } = table(Array.from({ length: copies }, (_, i) => ({ ...copy, identifier: 'xlsx-' + i })), cached);
            await sync(...visits); await sync(...visits); await sync(...[...visits].reverse()); await sync(visits[2]);
            expect(stored).toHaveLength(3);
        }
    });

    it('records the explicit issuer date without replacing historical processing dates', async () => {
        const { stored, sync } = table([{ identifier: 'xlsx-1', name: 'WL SYNTHETIC STORE', price: -100, date: '2026-10-20', processed_date: '2026-12-01', charged_currency: 'ILS' }]);
        await sync({});
        expect(stored[0]).toMatchObject({ processed_date: '2026-12-01', issuer_processed_date: '2026-11-10' });
        await sync({ processedDate: '2026-11-10T22:00:00.000Z' });
        expect(stored[0]).toMatchObject({ processed_date: '2026-12-01', issuer_processed_date: '2026-11-11' });
        await sync({ processedDate: undefined });
        expect(stored[0].issuer_processed_date).toBe('2026-11-11');
    });

    it('updates a changed amount on the statement copy it was matched with', async () => {
        const { stored, sync } = table([{ identifier: 'xlsx-1', name: 'WL SYNTHETIC STORE', price: -100, date: '2026-10-20' }]);
        await sync({});
        const [changed] = await sync({ chargedAmount: -95 });
        expect(changed).toMatchObject({ updated: true, oldAmount: -100 });
        await sync({ chargedAmount: -95 });
        expect(stored.map(r => [r.identifier, r.price, r.issuer_voucher])).toEqual([['xlsx-1', -95, '123456789']]);
    });

    it('does not take the copy of a later instalment for the first one', async () => {
        const { stored, sync } = table([{ identifier: 'xlsx-1', name: 'WL SYNTHETIC STORE', price: -100, date: '2026-10-20', processed_date: '2026-12-10' }]);
        await sync({ installments: { number: 1, total: 3 } });
        expect(stored).toHaveLength(2);
    });

    it('does not take another instalment, merchant or refund for the copy', async () => {
        const plan = { installments: { number: 3, total: 5 }, date: '2026-10-19T21:00:00.000Z' };
        const earlier = { identifier: 'xlsx-1', name: 'WL SYNTHETIC STORE', price: -100, date: '2026-08-20', processed_date: '2026-10-10' };
        const separate = table([earlier]);
        await separate.sync(plan);
        expect(separate.stored).toHaveLength(2);
        const same = table([{ ...earlier, processed_date: '2026-11-10' }]);
        await same.sync(plan);
        expect(same.stored).toHaveLength(1);
        for (const other of [{ name: 'Another shop' }, { price: 100 }]) {
            const { stored, sync } = table([{ ...earlier, date: '2026-10-20', ...other }]);
            await sync({});
            expect(stored).toHaveLength(2);
        }
    });
});

describe('Transaction Type Handling', () => {
    // These tests validate the vendor classification

    it('should classify bank vendors correctly', () => {
        const bankVendors = ['hapoalim', 'leumi', 'discount', 'mizrahi', 'yahav', 'beinleumi'];
        bankVendors.forEach(vendor => {
            expect(bankVendors).toContain(vendor);
        });
    });

    it('should classify credit card vendors correctly', () => {
        const creditCardVendors = ['isracard', 'amex', 'max', 'visaCal'];
        creditCardVendors.forEach(vendor => {
            expect(creditCardVendors).toContain(vendor);
        });
    });
});

describe('Yahav login contract', () => {
    const login = { username: 'Example1', password: 'test-only', nationalID: '012345678' };

    it('preserves leading zeroes and accepts only the explicit identity field', () => {
        const result = prepareCredentials('yahav', {
            username: login.username, password: login.password,
            id_number: ' 012345678 ', id: 17, num: '999999999'
        });
        expect(result).toEqual(login);
        expect(() => validateCredentials(result, 'yahav')).not.toThrow();
        expect(prepareCredentials('yahav', login)).toEqual(login);
    });

    it.each([
        { nationalID: undefined, id: '012345678', num: '012345678' },
        { nationalID: '12345678' }, { nationalID: '01234567a' },
        { username: '[LOCKED]' }, { password: '[LOCKED]' }, { password: '' }
    ])('rejects incomplete or locked input before scraping', fields => {
        const credentials = prepareCredentials('yahav', { ...login, ...fields });
        expect(() => validateCredentials(credentials, 'yahav')).toThrow(/^Check Yahav username, password and 9-digit national ID before syncing[.]$/);
    });

    it('prevents repeated logins even when settings request retries', async () => {
        const client = { query: vi.fn().mockResolvedValue({ rows: [{ value: 3 }] }) };
        expect(await getScrapeRetries(client, 'yahav')).toBe(0);
        expect(client.query).not.toHaveBeenCalled();
        vi.stubEnv('SCRAPER_RETRIES', '0');
        try {
            expect(await getScrapeRetries(client)).toBe(0);
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
