// Generate a separate candidate from the installed Yahav scraper, including
// any local login changes. Never edit the dependency or a live mount in place.
const fs = require('node:fs');

function observedYahavBalance(rows) {
  if (rows.length < 2) return undefined;
  const clean = s => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  function cents(value, optional) {
    const s = clean(value).replace(/^\u20aa\s*|\s*\u20aa$/g, '').replace(/\u2212/g, '-');
    if (optional && (!s || s === '-')) return 0;
    const m = /^(-?)(\d{1,12}|\d{1,3}(?:,\d{3}){1,3})(?:\.(\d{1,2}))?(-?)$/.exec(s);
    if (!m || (m[1] && m[4])) return NaN;
    const n = Number(m[2].replace(/,/g, '')) * 100 + Number((m[3] || '').padEnd(2, '0'));
    return m[1] || m[4] ? -n : n;
  }
  const parsed = [];
  for (const { cells, innerDivs } of rows) {
    if (cells?.length !== 6 || !cells.every(v => typeof v === 'string')) return undefined;
    const [day, , , debit, credit, balance] = cells;
    if (clean(day) !== innerDivs[1]?.trim() || !/^\d\d\/\d\d\/\d{4}$/.test(clean(day))) return undefined;
    const [d, m, y] = clean(day).split('/').map(Number);
    const time = Date.UTC(y, m - 1, d);
    const date = new Date(time);
    if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
    const out = cents(debit, true), incoming = cents(credit, true), amount = cents(balance, false);
    if (![out, incoming, amount].every(Number.isSafeInteger) || out < 0 || incoming < 0 ||
        (out > 0) === (incoming > 0) || out !== cents(innerDivs[4] ?? '', true) ||
        incoming !== cents(innerDivs[5] ?? '', true)) return undefined;
    parsed.push({ time, amount, delta: incoming - out });
  }
  function reconciles(list) {
    return list.every((r, i) => !i || (r.time >= list[i - 1].time &&
      list[i - 1].amount + r.delta === r.amount));
  }
  const forward = reconciles(parsed);
  const backward = reconciles([...parsed].reverse());
  if (forward === backward) return undefined;
  return (forward ? parsed[parsed.length - 1] : parsed[0]).amount / 100;
}

function render(source) {
  const replace = (anchor, replacement) => {
    if (source.split(anchor).length !== 2) throw new Error('Unexpected Yahav scraper layout');
    source = source.replace(anchor, () => replacement);
  };
  replace('async function getAccountTransactions(', observedYahavBalance.toString() + '\nasync function getAccountTransactions(');
  replace('innerDivs: Array.from(', 'cells: Array.from(div.querySelectorAll(\'[role="gridcell"]\'), cell => cell.innerText),\n      innerDivs: Array.from(');
  replace('return convertTransactions(txns, options);', 'return { txns: convertTransactions(txns, options), balance: observedYahavBalance(transactionsDivs) };');
  replace('const txns = await getAccountTransactions(', 'const { txns, balance } = await getAccountTransactions(');
  replace('accountNumber: accountID,', 'accountNumber: accountID,\n    balance,');
  return source;
}

module.exports = { observedYahavBalance, render };
if (require.main === module) {
  const [, , input, output] = process.argv;
  fs.writeFileSync(output, render(fs.readFileSync(input, 'utf8')), { flag: 'wx' });
}
