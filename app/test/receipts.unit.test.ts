// Receipt emails from several stores, read and matched to transactions,
// without the UI. The emails are written in the shapes these stores use;
// Amazon's follow its July 2026 format, which names a category, not items.
import { matchReceipts, nameScore } from '../src/receipts/match';
import type { MatchTx } from '../src/receipts/match';
import { gmailProblem } from '../src/receipts/gmail';
import { htmlToText, orderLink, parseReceiptEmail } from '../src/receipts/parse';
import type { ReceiptEmail } from '../src/receipts/parse';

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
