// Paper receipts read from a photo's text and matched to bank charges,
// without the UI. The lines are laid out the way a phone's text recognition
// returns them: a label and its amount often as two lines on one row.
import { amountFit, isClear, matchScans, optionsFor } from '../src/receipts/scan/matchScan';
import type { Scan } from '../src/receipts/scan/matchScan';
import { amounts, dateFrom, merchantFrom, parseScan, toRows } from '../src/receipts/scan/parseScan';
import type { TextLine } from '../src/receipts/scan/parseScan';
import type { MatchTx } from '../src/receipts/match';

const TODAY = new Date('2026-12-18T15:00:00Z');

/** Lines in two columns: [left, right] per row, 0.03 apart, as a phone returns them. */
function receipt(rows: Array<[string, string?]>): TextLine[] {
  const lines: TextLine[] = [];
  rows.forEach(([left, right], i) => {
    const y = 0.05 + i * 0.03;
    // Right-hand text sits a hair lower, as on a slightly tilted photo.
    lines.push({ text: left, x: 0.1, y, w: 0.4, h: 0.02 });
    if (right) lines.push({ text: right, x: 0.7, y: y + 0.004, w: 0.2, h: 0.02 });
  });
  // Text recognition doesn't promise any order.
  return lines.reverse();
}

describe('reading the rows of a receipt photo', () => {
  it('puts a label and its amount back on one row, top to bottom', () => {
    const rows = toRows(receipt([['TRADER JOE\'S'], ['BANANAS', '1.47'], ['TOTAL', '23.45']]));
    expect(rows).toEqual(["TRADER JOE'S", 'BANANAS  1.47', 'TOTAL  23.45']);
  });

  it('keeps lines in their order when they have no place', () => {
    expect(toRows([{ text: 'A', x: 0, y: 0, w: 0, h: 0 }, { text: 'B', x: 0, y: 0, w: 0, h: 0 }])).toEqual(['A', 'B']);
  });

  it('reads amounts, not dates or percentages', () => {
    expect(amounts('TOTAL $1,234.50')).toEqual([123450]);
    expect(amounts('TOTAL 23 .45')).toEqual([2345]);
    expect(amounts('12.18.26 14:02')).toEqual([]);
    expect(amounts('18% 7.84')).toEqual([784]);
    expect(amounts('Refund -5.00')).toEqual([-500]);
  });
});

describe('a grocery receipt', () => {
  const lines = receipt([
    ['WHOLE FOODS MARKET'],
    ['1250 BROADWAY'],
    ['NEW YORK NY 10001'],
    ['(212) 555-0199'],
    ['ORGANIC MILK', '5.99'],
    ['SOURDOUGH', '6.49'],
    ['SUBTOTAL', '12.48'],
    ['TAX', '0.00'],
    ['TOTAL', '12.48'],
    ['VISA ****4421', '12.48'],
    ['CHANGE', '0.00'],
    ['12/16/2026 6:42 PM'],
    ['THANK YOU FOR SHOPPING'],
  ]);

  it('reads the store, day and total', () => {
    expect(parseScan(toRows(lines), TODAY)).toEqual({ merchant: 'Whole Foods Market', date: '2026-12-16', total: 1248, tip: null, tipAdded: false });
  });
});

describe('a restaurant receipt', () => {
  it('knows a tip goes on after when the tip line is blank', () => {
    const rows = toRows(
      receipt([
        ["JOE'S DINER"],
        ['Server: Maria  Table 12'],
        ['Burger', '16.00'],
        ['Fries', '5.50'],
        ['Subtotal', '21.50'],
        ['Tax', '1.91'],
        ['Total', '23.41'],
        ['Tip ________'],
        ['Total ________'],
        ['Suggested: 18% $4.21  20% $4.68'],
        ['Dec 17, 2026'],
      ]),
    );
    expect(parseScan(rows, TODAY)).toEqual({ merchant: "Joe's Diner", date: '2026-12-17', total: 2341, tip: null, tipAdded: true });
  });

  it('adds a printed tip that comes after the total', () => {
    const rows = toRows(receipt([['Corner Cafe'], ['Amount', '40.00'], ['Total', '40.00'], ['Tip', '8.00'], ['2026-12-15']]));
    expect(parseScan(rows, TODAY)).toMatchObject({ total: 4800, tip: 800, tipAdded: false, date: '2026-12-15' });
  });

  it('takes the total after the tip when the receipt prints one', () => {
    const rows = toRows(receipt([['Corner Cafe'], ['Total', '40.00'], ['Tip', '8.00'], ['Grand Total', '48.00']]));
    expect(parseScan(rows, TODAY)).toMatchObject({ total: 4800, tip: 800 });
  });
});

describe('a receipt that says little', () => {
  it('falls back to the biggest amount when nothing is labelled', () => {
    expect(parseScan(['Farm Stand', 'Apples 4.00', 'Pie 12.00', '16.00'], TODAY).total).toBe(1600);
  });

  it('finds no total when there are no amounts', () => {
    expect(parseScan(['Blurry'], TODAY)).toMatchObject({ total: null, date: null });
  });

  it('skips addresses, phone numbers and greetings for the store name', () => {
    expect(merchantFrom(['Welcome!', '123 Main St', 'ACE HARDWARE #4412', 'Hammer 9.99'])).toBe('Ace Hardware');
  });

  it('reads US dates, ISO dates and written ones, and ignores ones out of range', () => {
    expect(dateFrom(['DATE: 12/05/26'], TODAY)).toBe('2026-12-05');
    expect(dateFrom(['25/11/2026'], TODAY)).toBe('2026-11-25');
    expect(dateFrom(['3 Dec 2026'], TODAY)).toBe('2026-12-03');
    expect(dateFrom(['12/25/2031', '01/02/2019'], TODAY)).toBeNull();
  });
});

const scan = (over: Partial<Scan> = {}): Scan => ({
  id: 's1',
  merchant: "Joe's Diner",
  date: '2026-12-10',
  total: 2341,
  tip: null,
  tipAdded: false,
  createdAt: 1,
  photo: true,
  ...over,
});

const tx = (id: string, amount: number, date: string, payee: string | null = null): MatchTx => ({
  id,
  amount,
  date,
  payeeName: null,
  importedPayee: payee,
});

describe('how a charge fits a receipt', () => {
  it('fits exactly, closely, or with a tip', () => {
    expect(amountFit(scan(), -2341)).toBe('exact');
    expect(amountFit(scan(), -2360)).toBe('close');
    expect(amountFit(scan(), -2809)).toBe('tip');
    expect(amountFit(scan(), -4000)).toBeNull();
    expect(amountFit(scan(), 2341)).toBeNull();
  });
});

describe('matching scanned receipts to charges', () => {
  it('links a charge that posts days later with a tip on top, when the payee looks like the store', () => {
    const result = matchScans([scan({ tipAdded: true })], [tx('a', -2809, '2026-12-12', "SQ *JOE'S DINER")]);
    expect(result.pairs.map(p => p.tx.id)).toEqual(['a']);
  });

  it('links the only charge of the exact total, even when the bank names the store differently', () => {
    const result = matchScans([scan()], [tx('a', -2341, '2026-12-13', 'POS PURCHASE 4471'), tx('b', -1999, '2026-12-11', 'NETFLIX')]);
    expect(result.pairs.map(p => p.tx.id)).toEqual(['a']);
  });

  it('asks when two charges of the same total could be it', () => {
    const result = matchScans([scan()], [tx('a', -2341, '2026-12-11', 'POS 1'), tx('b', -2341, '2026-12-12', 'POS 2')]);
    expect(result.pairs).toEqual([]);
    expect(result.choices.get('s1')?.map(t => t.id)).toEqual(['a', 'b']);
  });

  it('asks before taking a bigger charge as a tip when nothing says it is the store', () => {
    const result = matchScans([scan({ tipAdded: true })], [tx('a', -2800, '2026-12-11', 'CHECKCARD 1211')]);
    expect(result.pairs).toEqual([]);
    expect(result.choices.get('s1')?.map(t => t.id)).toEqual(['a']);
  });

  it('ignores bigger charges from other places when no tip was expected', () => {
    const result = matchScans([scan()], [tx('a', -2800, '2026-12-11', 'GAS STATION')]);
    expect(result.choices.size).toBe(0);
  });

  it('waits while the charge hasn’t posted, and ignores charges outside the window', () => {
    const result = matchScans([scan()], [tx('a', -2341, '2026-12-01', "JOE'S DINER"), tx('b', -2341, '2026-12-25', "JOE'S DINER")]);
    expect(result.pairs).toEqual([]);
    expect(result.choices.size).toBe(0);
  });

  it('leaves charges already linked, or unlinked from this receipt by hand', () => {
    const charges = [tx('a', -2341, '2026-12-11', "JOE'S DINER"), tx('b', -2341, '2026-12-12', "JOE'S DINER")];
    expect(optionsFor(scan(), charges, new Set(['a'])).map(o => o.tx.id)).toEqual(['b']);
    expect(optionsFor(scan({ skip: ['b'] }), charges, new Set(['a']))).toEqual([]);
  });

  it('never gives one charge to two receipts', () => {
    const scans = [scan({ id: 'one' }), scan({ id: 'two', createdAt: 2 })];
    const result = matchScans(scans, [tx('a', -2341, '2026-12-11', "JOE'S DINER")]);
    expect(result.pairs).toHaveLength(1);
    expect(result.choices.size).toBe(0);
  });

  it('prefers the charge whose payee looks like the store', () => {
    const options = optionsFor(scan(), [tx('a', -2341, '2026-12-11', 'POS 1'), tx('b', -2341, '2026-12-12', "JOE'S DINER #12")]);
    expect(options[0].tx.id).toBe('b');
    expect(isClear(options)).toBe(true);
  });
});
