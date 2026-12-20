// Receipt emails from several stores, read and matched to transactions,
// without the UI. The emails are written in the shapes these stores use;
// Amazon's follow its July 2026 format, which names a category, not items.
import { filterOpenReceipts, matchReceipts, nameScore } from '../src/receipts/match';
import type { MatchTx } from '../src/receipts/match';
import { gmailProblem } from '../src/receipts/gmail';
import { amountAfter, htmlToText, orderLink, parseReceiptEmail } from '../src/receipts/parse';
import type { Receipt, ReceiptEmail } from '../src/receipts/parse';
import { emptyState, loadState, PARSER_VERSION } from '../src/receipts/store';

const at = (day: string) => Date.parse(`${day}T15:00:00`);

const amazonHtml = `<html><head><style>.x{}</style></head><body>
<table><tr><td>Thanks for your order, Zak!</td></tr>
<tr><td>Order #</td><td>112-3456789-0123456</td></tr>
<tr><td>Ordered: 2 Home and Kitchen items</td></tr>
<tr><td>Order Total</td><td>$54.17</td></tr></table>
<a href="https://www.amazon.com/your-orders">View or manage order</a></body></html>`;

export const emails: Record<string, ReceiptEmail> = {
  amazon: {
    id: 'm-amazon',
    subject: 'Ordered: 2 Home and Kitchen items',
    from: '"Amazon.com" <auto-confirm@amazon.com>',
    date: at('2026-12-01'),
    text: htmlToText(amazonHtml),
  },
  amazonShipped: {
    id: 'm-amazon-ship',
    subject: 'Shipped: 1 Essentials item',
    from: 'Amazon.com <shipment-tracking@amazon.com>',
    date: at('2026-12-02'),
    text: 'Your package is on the way. Order # 112-3456789-0123456. Total $54.17',
  },
  target: {
    id: 'm-target',
    subject: 'Thanks for your order #912003456781',
    from: 'Target <orders@oe.target.com>',
    date: at('2026-12-03'),
    text: htmlToText(
      '<table><tr><td>Subtotal</td><td>$40.00</td></tr><tr><td>Estimated tax</td><td>$2.80</td></tr><tr><td>Total</td><td>$42.80</td></tr></table>',
    ),
  },
  uber: {
    id: 'm-uber',
    subject: 'Your Saturday evening trip with Uber',
    from: 'Uber Receipts <noreply@uber.com>',
    date: at('2026-12-05'),
    text: 'Thanks for riding\nTotal $18.42\nTrip fare $15.00',
  },
  apple: {
    id: 'm-apple',
    subject: 'Your receipt from Apple.',
    from: 'Apple <no_reply@email.apple.com>',
    date: at('2026-12-06'),
    text: 'ORDER ID MX2KD8F7Q\nDOCUMENT NO. 1234\niCloud+ 200 GB $2.99\nTOTAL $3.20',
  },
  bestBuyRefund: {
    id: 'm-bby-refund',
    subject: 'Your refund has been processed',
    from: 'Best Buy <BestBuyInfo@emailinfo.bestbuy.com>',
    date: at('2026-12-07'),
    text: 'Order number: BBY01-806123456789\nRefund total: $129.99',
  },
  promo: {
    id: 'm-promo',
    subject: '20% off your next order',
    from: 'Target <promo@oe.target.com>',
    date: at('2026-12-07'),
    text: 'Total savings $10.00',
  },
};

test('reads receipts from several stores and skips the rest', () => {
  const amazon = parseReceiptEmail(emails.amazon)!;
  expect(amazon).toMatchObject({
    kind: 'order',
    merchant: 'Amazon',
    domain: 'amazon.com',
    orderId: '112-3456789-0123456',
    date: '2026-12-01',
    total: 5417,
    label: 'Home and Kitchen',
    count: 2,
  });
  expect(orderLink(amazon)).toBe('https://www.amazon.com/gp/your-account/order-details?orderID=112-3456789-0123456');
  // A look-alike sender never gets a link to its own site.
  for (const domain of ['amazon.support', 'amazon.shop', 'amazon-orders.com', 'amazon.co']) {
    expect(orderLink({ domain, orderId: '112-3456789-0123456' })).toBeNull();
  }
  expect(orderLink({ domain: 'amazon.co.uk', orderId: '112-3456789-0123456' })).toBe(
    'https://www.amazon.co.uk/gp/your-account/order-details?orderID=112-3456789-0123456',
  );

  expect(parseReceiptEmail(emails.target)).toMatchObject({ merchant: 'Target', domain: 'target.com', orderId: '912003456781', total: 4280 });
  expect(parseReceiptEmail(emails.uber)).toMatchObject({ merchant: 'Uber', total: 1842, kind: 'order' });
  expect(parseReceiptEmail(emails.apple)).toMatchObject({ merchant: 'Apple', total: 320, orderId: 'MX2KD8F7Q' });
  expect(parseReceiptEmail(emails.bestBuyRefund)).toMatchObject({ kind: 'refund', merchant: 'Best Buy', total: 12999, orderId: 'BBY01-806123456789' });

  // Shipping notices and promotions are not receipts.
  expect(parseReceiptEmail(emails.amazonShipped)).toBeNull();
  expect(parseReceiptEmail(emails.promo)).toBeNull();
});

test('bank payees look like the store', () => {
  const amazon = { merchant: 'Amazon', domain: 'amazon.com' };
  expect(nameScore(amazon, 'AMZN Mktp US*2K4LL1')).toBe(1);
  expect(nameScore(amazon, 'Amazon.com')).toBe(1);
  expect(nameScore({ merchant: 'Best Buy', domain: 'bestbuy.com' }, 'BESTBUY 00012')).toBe(1);
  expect(nameScore({ merchant: 'Uber', domain: 'uber.com' }, 'UBER *TRIP HELP.UBER.COM')).toBe(1);
  expect(nameScore({ merchant: 'Target', domain: 'target.com' }, 'Kroger')).toBe(0);
});

test('matches each receipt to one transaction by amount, date and payee', () => {
  const receipts = ['amazon', 'target', 'uber', 'bestBuyRefund'].map(k => parseReceiptEmail(emails[k])!);
  const txs: MatchTx[] = [
    // Amazon charged when it shipped, four days after the order.
    { id: 't-amazon', date: '2026-12-05', amount: -5417, payeeName: 'Amazon', importedPayee: 'AMZN Mktp US*2K4LL1' },
    // Same amount, wrong store: not a match.
    { id: 't-other', date: '2026-12-01', amount: -5417, payeeName: 'Kroger', importedPayee: null },
    { id: 't-target', date: '2026-12-03', amount: -4280, payeeName: 'Target', importedPayee: 'TARGET 00012345' },
    { id: 't-target-2', date: '2026-12-20', amount: -4280, payeeName: 'Target', importedPayee: null },
    { id: 't-uber', date: '2026-12-06', amount: -1842, payeeName: null, importedPayee: 'UBER *TRIP' },
    { id: 't-bby', date: '2026-12-09', amount: 12999, payeeName: 'Best Buy', importedPayee: null },
    // A charge, not money back: a refund must not match it.
    { id: 't-bby-charge', date: '2026-12-08', amount: -12999, payeeName: 'Best Buy', importedPayee: null },
  ];
  const pairs = Object.fromEntries(matchReceipts(receipts, txs).map(p => [p.receipt.messageId, p.tx.id]));
  expect(pairs).toEqual({ 'm-amazon': 't-amazon', 'm-target': 't-target', 'm-uber': 't-uber', 'm-bby-refund': 't-bby' });

  // A transaction that already has a receipt is left alone.
  const again = matchReceipts(receipts, txs, new Set(['t-target']));
  expect(again.find(p => p.receipt.messageId === 'm-target')?.tx.id).toBe('t-target-2');

  // Too far from the email's date: no match.
  const late = matchReceipts([receipts[2]], [{ id: 'x', date: '2027-01-30', amount: -1842, payeeName: 'Uber', importedPayee: null }]);
  expect(late).toEqual([]);
});

test('Gmail errors say what to fix', () => {
  const disabled = gmailProblem(403, {
    error: {
      code: 403,
      message: 'Gmail API has not been used in project 123 before or it is disabled.',
      status: 'PERMISSION_DENIED',
      details: [{ reason: 'SERVICE_DISABLED' }],
    },
  });
  expect(disabled.kind).toBe('disabled');
  expect(disabled.message).toMatch(/Enable it/);

  const scope = gmailProblem(403, {
    error: { message: 'Request had insufficient authentication scopes.', status: 'PERMISSION_DENIED', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] },
  });
  expect(scope.kind).toBe('scope');
  expect(scope.message).toMatch(/tick the box/);

  expect(gmailProblem(403, { error: { errors: [{ reason: 'userRateLimitExceeded' }] } }).kind).toBe('busy');
  expect(gmailProblem(401, null).kind).toBe('expired');
  expect(
    gmailProblem(403, { error: { message: "Metadata scope does not support 'q' parameter", status: 'PERMISSION_DENIED' } }).message,
  ).toMatch(/gmail.metadata/);
  expect(gmailProblem(500, { error: { message: 'Backend Error' } }).message).toBe('Gmail answered 500: Backend Error');
});

const email = (from: string, subject: string, text: string, day = '2026-12-10', id = `m-${subject}`): ReceiptEmail => ({ id, subject, from, date: at(day), text });

test('Amazon return emails and store-credit refunds are not receipts', () => {
  const returns = 'Amazon.com <return@amazon.com>';
  expect(parseReceiptEmail(email(returns, 'Return request received', 'Order # 112-3456789-0123456\nTotal estimated refund: $12.99'))).toBeNull();
  expect(parseReceiptEmail(email(returns, 'Drop-off confirmed for your return', 'Total estimated refund: $12.99'))).toBeNull();
  // Whatever the subject says, a return email never reads as an order.
  expect(parseReceiptEmail(email(returns, 'Your Amazon.com order', 'Order # 112-3456789-0123456\nTotal estimated refund: $12.99\nTotal $12.99'))).toBeNull();

  const refund = (method: string) =>
    email('Amazon.com <return@amazon.com>', 'Your refund for order 112-3456789-0123456', `Refund total: $19.99\n${method}`);
  expect(parseReceiptEmail(refund('Your refund was credited to your Amazon Balance.'))).toBeNull();
  expect(parseReceiptEmail(refund('Refund method: Amazon Account Balance'))).toBeNull();
  expect(parseReceiptEmail(refund('Refund method: Gift card balance'))).toBeNull();
  // Money back to a card does post, so it is kept.
  expect(parseReceiptEmail(refund('Refund method: Visa ending in 1234'))).toMatchObject({ kind: 'refund', total: 1999 });
});

test('order follow-ups from AliExpress and PayPal authorizations are skipped', () => {
  const ali = 'AliExpress <transaction@notice.aliexpress.com>';
  expect(parseReceiptEmail(email(ali, 'Order 8123456789 is awaiting confirmation', 'Order ID: 8123456789\nOrder total: $23.10'))).toBeNull();
  expect(parseReceiptEmail(email(ali, 'How did it go? Order 8123456789', 'Order ID: 8123456789\nOrder total: $23.10'))).toBeNull();
  const paypal = 'PayPal <service@paypal.com>';
  expect(parseReceiptEmail(email(paypal, 'You authorized a payment to Wayfair US', 'You authorized a payment of $38.15 USD\nPaid with Visa'))).toBeNull();
});

test('PayPal receipts name the store they paid', () => {
  const paypal = 'PayPal <service@paypal.com>';
  const body = (to: string) => `Hello Zak,\nYou paid $38.15 USD to ${to}\nTransaction ID 1AB23456C7890123D\nPaid with Visa\nTotal $38.15 USD`;
  expect(parseReceiptEmail(email(paypal, 'Wayfair US: $38.15 USD', body('Wayfair US')))).toMatchObject({ merchant: 'Wayfair US', domain: 'paypal.com', total: 3815 });
  expect(parseReceiptEmail(email(paypal, 'Foam Factory Inc.: $301.87 USD', 'Paid with Visa\nTotal $301.87 USD'))?.merchant).toBe('Foam Factory Inc.');
  // No store in the subject: it is in the body, with any trailing ellipsis dropped.
  expect(parseReceiptEmail(email(paypal, 'Receipt for your payment', body('Chewy Inc…')))?.merchant).toBe('Chewy Inc');
  expect(parseReceiptEmail(email(paypal, 'Receipt for your payment', 'Payment to\nFoam Factory Inc.\nPaid with Visa\nTotal $301.87 USD'))?.merchant).toBe('Foam Factory Inc.');
  expect(parseReceiptEmail(email(paypal, 'Your receipt', 'Paid with Visa\nTotal $10.00 USD'))?.merchant).toBe('PayPal');
});

test('a free trial is not a receipt, and prose about a future charge is not a total', () => {
  const play = 'Google Play <googleplay-noreply@google.com>';
  const trial = [
    'Thanks for your order.',
    'You will be automatically charged the subscription cost (currently $19.99/month) at the end of your trial unless canceled.',
    'Order number: GPA.1234-5678-9012-34567',
    'Total: $0.00',
  ].join('\n');
  expect(parseReceiptEmail(email(play, 'Your Google Play Order Receipt', trial))).toBeNull();

  expect(amountAfter('You will be automatically charged $19.99 after the trial', ['Charged'])).toBeNull();
  expect(amountAfter('Your card would be charged $19.99 on renewal', ['Charged'])).toBeNull();
  expect(amountAfter('Charged $5.00 to Visa', ['Charged'])).toBe(500);
  // A labelled $0.00 is the answer, so a looser label further down isn't used.
  expect(amountAfter('Order total: $0.00\nTotal $19.99', ['Order total', 'Total'])).toBe(0);
  // A bracket between the label and an amount means a side note.
  expect(amountAfter('Total (was $20.00 before the coupon)', ['Total'])).toBeNull();
});

test('a bank name cut short still looks like the store', () => {
  const club = { merchant: 'Stay Home Club', domain: 'stayhomeclub.com' };
  expect(nameScore(club, 'Stayhomeclu St Xxxxxx')).toBe(1);
  expect(nameScore(club, 'Stripe Xxxxxx')).toBe(0);
  // Only long words count: a short start says little.
  // 'Stayh' is under 6 chars, so it only gets word-prefix credit (1/3), below the 0.5 cutoff.
  expect(nameScore(club, 'Stayh St Xxxxxx')).toBeLessThan(0.5);
});

let counter = 0;
const receipt = (over: Partial<Receipt>): Receipt => ({
  messageId: `r${counter++}`,
  kind: 'order',
  merchant: 'Wayfair',
  domain: 'wayfair.com',
  orderId: null,
  date: '2026-12-01',
  total: 3815,
  subject: 'Your order',
  label: null,
  count: null,
  ...over,
});
const ids = (list: Receipt[]) => list.map(r => r.messageId);

test('waiting receipts leave out duplicates of one purchase', () => {
  const none = new Set<string>();
  // The same order emailed twice: the order email stays, not the invoice.
  const invoice = receipt({ messageId: 'invoice', domain: 'target.com', orderId: 'A1', subject: 'Invoice for order A1' });
  const confirm = receipt({ messageId: 'confirm', domain: 'target.com', orderId: 'A1', date: '2026-12-02' });
  const other = receipt({ messageId: 'other', domain: 'target.com', orderId: 'A2' });
  expect(ids(filterOpenReceipts([invoice, confirm, other], [], none, none))).toEqual(['confirm', 'other']);
  // Same label and subject: the earliest wins.
  const early = receipt({ messageId: 'early', domain: 'target.com', orderId: 'B1', date: '2026-12-01' });
  const late = receipt({ messageId: 'late', domain: 'target.com', orderId: 'B1', date: '2026-12-04' });
  expect(ids(filterOpenReceipts([late, early], [], none, none))).toEqual(['early']);
  // An order that is linked already doesn't come back under another email.
  const linkedOrder = receipt({ messageId: 'linked', domain: 'target.com', orderId: 'A2' });
  expect(ids(filterOpenReceipts([other, confirm], [linkedOrder], none, none))).toEqual(['confirm']);
  // An invoice email with an order number is dropped when the store's order confirmation (no order number) is open or linked.
  const inv = receipt({ messageId: 'inv', domain: 'target.com', orderId: '001564345', subject: 'Invoice for your order', date: '2026-12-03' });
  const conf = receipt({ messageId: 'conf', domain: 'target.com', orderId: null });
  expect(ids(filterOpenReceipts([inv, conf], [], none, none))).toEqual(['conf']);
  expect(ids(filterOpenReceipts([inv], [conf], none, none))).toEqual([]);
  // Too far apart, or another store: kept.
  const farConf = receipt({ messageId: 'farConf', domain: 'target.com', orderId: null, date: '2026-11-20' });
  const otherStore = receipt({ messageId: 'otherStore', domain: 'wayfair.com', orderId: null });
  expect(ids(filterOpenReceipts([inv, farConf, otherStore], [], none, none))).toEqual(['inv', 'farConf', 'otherStore']);
  // A refund of an order is its own receipt.
  const refund = receipt({ messageId: 'refund', kind: 'refund', domain: 'target.com', orderId: 'A1', total: 1000 });
  expect(ids(filterOpenReceipts([confirm, refund], [], none, none))).toEqual(['confirm', 'refund']);

  // Hidden, dismissed and linked receipts are not waiting.
  const a = receipt({ messageId: 'a', domain: 'x.com' });
  const b = receipt({ messageId: 'b', domain: 'y.com' });
  const c = receipt({ messageId: 'c', domain: 'z.com' });
  const d = receipt({ messageId: 'd', domain: 'w.com' });
  expect(ids(filterOpenReceipts([a, b, c, d], [a], new Set(['b']), new Set(['c'])))).toEqual(['d']);
});

test('a payment service’s email for a charge that is covered is left out', () => {
  const none = new Set<string>();
  const wayfair = receipt({ messageId: 'wayfair', date: '2026-12-01' });
  const paypal = receipt({ messageId: 'paypal', domain: 'paypal.com', merchant: 'Wayfair US', date: '2026-12-02' });
  // The store's own receipt stays; the PayPal echo of it goes.
  expect(ids(filterOpenReceipts([paypal, wayfair], [], none, none))).toEqual(['wayfair']);
  // Or the store's receipt is linked already.
  expect(ids(filterOpenReceipts([paypal], [wayfair], none, none))).toEqual([]);
  // Synchrony's email for a PayPal Credit charge that is linked.
  const credit = receipt({ messageId: 'credit', domain: 'synchrony.com', merchant: 'Synchrony', date: '2026-12-04' });
  expect(ids(filterOpenReceipts([credit], [paypal], none, none))).toEqual([]);
  // Another amount, another kind or another week is another purchase.
  const far = receipt({ messageId: 'far', domain: 'paypal.com', date: '2026-12-09' });
  const more = receipt({ messageId: 'more', domain: 'paypal.com', total: 4000, date: '2026-12-02' });
  const back = receipt({ messageId: 'back', domain: 'paypal.com', kind: 'refund', date: '2026-12-02' });
  expect(ids(filterOpenReceipts([far, more, back], [wayfair], none, none))).toEqual(['far', 'more', 'back']);

  // Two PayPal emails for one charge: the one that names the store stays.
  const generic = receipt({ messageId: 'generic', domain: 'paypal.com', merchant: 'PayPal', total: 30187, date: '2026-12-03' });
  const named = receipt({ messageId: 'named', domain: 'paypal.com', merchant: 'Foam Factory Inc.', total: 30187, date: '2026-12-04' });
  expect(ids(filterOpenReceipts([generic, named], [], none, none))).toEqual(['named']);
  const twin = receipt({ messageId: 'twin', domain: 'paypal.com', merchant: 'Foam Factory Inc.', total: 30187, date: '2026-12-03' });
  expect(ids(filterOpenReceipts([named, twin], [], none, none))).toEqual(['twin']);
  // Two weeks apart they are two purchases.
  const later = receipt({ messageId: 'later', domain: 'paypal.com', merchant: 'Foam Factory Inc.', total: 30187, date: '2026-12-20' });
  expect(ids(filterOpenReceipts([named, later], [], none, none))).toEqual(['named', 'later']);
});

test('an order paid in two charges matches both', () => {
  const order = receipt({ messageId: 'order', merchant: 'Chewy', domain: 'chewy.com', total: 2459 });
  const txs: MatchTx[] = [
    { id: 't1', date: '2026-12-02', amount: -1859, payeeName: 'Chewy', importedPayee: 'CHEWY.COM' },
    { id: 't2', date: '2026-12-03', amount: -600, payeeName: null, importedPayee: 'CHEWY.COM 800-672-4399' },
    { id: 't3', date: '2026-12-02', amount: -1000, payeeName: 'Chewy', importedPayee: null },
    { id: 't4', date: '2026-12-02', amount: -600, payeeName: 'Kroger', importedPayee: null },
  ];
  const pairs = matchReceipts([order], txs);
  expect(pairs.map(p => [p.tx.id, p.receipt.charged])).toEqual(
    expect.arrayContaining([
      ['t1', 1859],
      ['t2', 600],
    ]),
  );
  expect(pairs).toHaveLength(2);

  // Another waiting receipt could be the same two charges: leave them.
  const twin = receipt({ messageId: 'twin', merchant: 'Chewy', domain: 'chewy.com', total: 2459, date: '2026-12-02' });
  expect(matchReceipts([order, twin], txs)).toEqual([]);
  // Two ways to make the total: not clear enough.
  const two = [...txs, { id: 't5', date: '2026-12-02', amount: -1459, payeeName: 'Chewy', importedPayee: null }, { id: 't6', date: '2026-12-02', amount: -1000, payeeName: 'Chewy', importedPayee: null }];
  expect(matchReceipts([order], two)).toEqual([]);
  // Charges too far apart aren't one order.
  expect(matchReceipts([order], [{ ...txs[0] }, { ...txs[1], date: '2026-12-12' }])).toEqual([]);
  // An exact single charge is matched first, as before.
  const exact = matchReceipts([order], [...txs, { id: 't7', date: '2026-12-02', amount: -2459, payeeName: 'Chewy', importedPayee: null }]);
  expect(exact.map(p => [p.tx.id, p.receipt.charged])).toEqual([['t7', undefined]]);
});

test('PayPal Pay in 4 installments match when only one receipt could own them', () => {
  const order = receipt({ messageId: 'order', merchant: 'Foam Factory', domain: 'foamfactory.com', total: 6093 });
  const installment = (id: string, date: string, amount: number, payee = 'PAYPAL PAY IN 4'): MatchTx => ({ id, date, amount, payeeName: null, importedPayee: payee });
  const txs: MatchTx[] = [
    installment('i1', '2026-12-02', -1523),
    installment('i2', '2026-12-16', -1523, 'PAYPAL *PAYIN4 FOAMFACT'),
    installment('i3', '2026-12-30', -1523),
    installment('i4', '2027-01-13', -1524),
    // Not a Pay in 4 charge, and not a quarter of the total.
    { id: 'x1', date: '2026-12-02', amount: -1523, payeeName: 'Kroger', importedPayee: null },
    installment('x2', '2026-12-02', -2000),
  ];
  const pairs = matchReceipts([order], txs);
  expect(pairs.map(p => [p.tx.id, p.receipt.charged])).toEqual([
    ['i1', 1523],
    ['i2', 1523],
    ['i3', 1523],
    ['i4', 1524],
  ]);

  // Two waiting receipts of the same amount: which one the installments pay is a guess.
  const twin = receipt({ messageId: 'twin', merchant: 'Foam Factory', domain: 'foamfactory.com', total: 6093, date: '2026-12-05' });
  expect(matchReceipts([order, twin], txs)).toEqual([]);
  // No installment near the order's date: not matched.
  expect(matchReceipts([order], txs.map(t => ({ ...t, date: t.date.replace('2026-12-02', '2026-12-20') })).filter(t => t.id !== 'i2'))).toEqual([]);
});

test('receipts read by an older parser are read again', () => {
  expect(emptyState().parserVersion).toBe(PARSER_VERSION);
  try {
    localStorage.setItem('budgetier.receipts', JSON.stringify({ connected: true, email: 'a@b.c', receipts: [receipt({})] }));
    expect(loadState().parserVersion).toBeUndefined();
    localStorage.setItem('budgetier.receipts', JSON.stringify({ connected: true, parserVersion: PARSER_VERSION }));
    expect(loadState().parserVersion).toBe(PARSER_VERSION);
  } finally {
    localStorage.removeItem('budgetier.receipts');
  }
});
