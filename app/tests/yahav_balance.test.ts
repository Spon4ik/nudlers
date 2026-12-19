import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const local = createRequire(import.meta.url);
const { observedYahavBalance: read, render } = local('../scripts/yahav-balance.cjs');

function row(day: string, debit: string, credit: string, balance: string) {
    const cells = [day, '123', 'Merchant', debit, credit, balance];
    return { cells, innerDivs: ['', ...cells] };
}

describe('Yahav running balances', () => {
    const a = row('01/12/2026', '100', '', '1,000.01');
    const b = row('02/12/2026', '1,000.01', '', '0.00');
    const c = row('02/12/2026', '5.12', '', '5.12-');
    const d = row('03/12/2026', '', '6', '0.88');

    it('preserves zero, overdrafts and credits in either table direction', () => {
        expect(read([a, b])).toBe(0);
        expect(read([a, b, c])).toBe(-5.12);
        expect(read([d, c, b, a])).toBe(0.88);
    });
    it('rejects partial, ambiguous, inconsistent or misaligned rows', () => {
        expect(read([])).toBeUndefined();
        expect(read([a])).toBeUndefined();
        expect(read([a, c])).toBeUndefined();
        expect(read([a, { ...b, cells: b.cells.slice(0, 5) }])).toBeUndefined();
        expect(read([a, { ...b, innerDivs: a.innerDivs }])).toBeUndefined();
        expect(read([c, row('02/12/2026', '', '5.12', '0')])).toBeUndefined();
    });
    it.each(['', 'unknown', '0x0', '0.000', '0,0', '--0', '0 USD'])('rejects %s', value => {
        expect(read([a, row('02/12/2026', '1,000.01', '', value)])).toBeUndefined();
    });
    it('renders the installed scraper once and refuses layout drift', () => {
        const source = readFileSync(local.resolve('israeli-bank-scrapers/lib/scrapers/yahav.js'), 'utf8');
        const result = render(source);
        expect(result).toContain('balance: observedYahavBalance(transactionsDivs)');
        expect(() => render(result)).toThrow();
        expect(() => render('')).toThrow();
    });
});
