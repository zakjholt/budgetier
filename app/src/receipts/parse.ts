// Reads order confirmation, receipt and refund emails from any store into
// small records that can be matched to bank transactions: who sold it, the
// total, the order number and the email's own subject.
//
// Amazon gets a little extra: its order numbers have a fixed shape, and since
// July 2026 its emails name a category instead of the items ("Ordered: 2 Home
// and Kitchen items"), so that label and the item count are kept.

export type ReceiptEmail = {
  id: string;
  subject: string;
  /** The From header, e.g. `Target <orders@oe.target.com>`. */
  from: string;
  /** When the email was received, in milliseconds. */
  date: number;
  /** The body as plain text (HTML already turned into text). */
  text: string;
};

export type Receipt = {
  messageId: string;
  kind: 'order' | 'refund';
  merchant: string;
  /** The sender's registrable domain, e.g. target.com. */
  domain: string;
  orderId: string | null;
  /** The email's day, YYYY-MM-DD in the phone's time zone. */
  date: string;
  /** In cents, always positive. */
  total: number;
  subject: string;
  /** Amazon's category label, or an item name the subject quotes. */
  label: string | null;
  count: number | null;
  /** Set for a paper receipt scanned with the camera (its messageId is `scan:<id>`). */
  source?: 'scan';
  /** A scanned receipt's printed tip, in cents. */
  tip?: number | null;
  /** A scanned receipt left room for a tip, so the charge can be more than its total. */
  tipAdded?: boolean;
  /** What the bank charged, in cents, when that differs from the receipt's total. */
  charged?: number;
  /** When a paper receipt was scanned, in milliseconds. */
  scannedAt?: number;
  /** Whether a scanned receipt's photo was kept (on the phone that took it). */
  photo?: boolean;
  /** Budgetier made the transaction from this receipt when it was scanned. */
  created?: boolean;
  /** The person said to keep it though no charge came: don't ask or remove it. */
  kept?: boolean;
  /** Charges it was taken off by hand, so it isn't merged with or linked to them again. */
  skip?: string[];
  /** The bank's charge folded into this transaction, and what that replaced, to put both back. */
  merged?: {
    before: { amount: number; imported_id: string | null; imported_payee: string | null; cleared: boolean; category: string | null };
    bank: {
      account: string;
      date: string;
      amount: number;
      payee: string | null;
      imported_id: string | null;
      imported_payee: string | null;
      cleared: boolean;
      category: string | null;
      notes: string | null;
    };
  };
};

const MONEY = String.raw`(?:USD|US\$)?\s*\$\s?([\d,]+\.\d{2})(?!\d)`;

// Labels for the amount actually charged, best first. "Subtotal" and
// "Item total" are left out on purpose: they are before tax and shipping.
const ORDER_TOTALS = [
  'Order total',
  'Grand total',
  'Total charged',
  'Amount charged',
  'Charged',
  'Total paid',
  'Amount paid',
  'You paid',
  'Payment total',
  'Total amount',
  'Total',
];
const REFUND_TOTALS = ['Refund total', 'Total refund', 'Refund amount', 'Amount refunded', 'Refunded', 'Refund subtotal', 'Refund'];

const SKIP_SUBJECT = /\b(?:shipped|shipping|on (?:its|the) way|out for delivery|delivered|arriving|tracking|review|rate your|survey|password|sign[- ]in|verify|newsletter|sale|deals?|coupon|cart|wish ?list|subscribe|return request|drop[- ]?off confirmed|awaiting confirmation|how did it go|you authorized a payment)\b|% off/i;
const ORDER_SUBJECT = /\b(?:order|ordered|receipt|purchase|invoice|payment|paid|confirm(?:ed|ation)|booking|reservation|trip|ride|rental|subscription|renewal|thanks for (?:your|shopping))\b/i;
// Receipts whose subject says none of that still say so in the body.
const RECEIPT_BODY = /\b(?:receipt|order (?:number|no\.?|#|id)|amount charged|total charged|charged to|paid with|payment method|thanks for (?:riding|your order|your purchase|shopping))\b/i;
const REFUND_SUBJECT = /\brefund/i;
// A refund paid back as store credit never posts to a bank or card.
const STORE_CREDIT_REFUND = [
  /\b(?:to|credited to)\s+your\s+amazon(?:\s+account)?\s+balance\b/i,
  /\brefund method\b[^\n]{0,40}\b(?:amazon(?:\s+account)?\s+balance|gift card balance|store credit)\b/i,
];
// "Charged" in a sentence about the future, like "will be automatically charged".
const FUTURE_CHARGE = /\b(?:will be(?: automatically)?|would be|to be|be automatically)\s*$/i;

export function senderParts(from: string) {
  const address = (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
  const name = from.replace(/<[^>]*>/, '').replace(/^["'\s]+|["'\s]+$/g, '').trim();
  const host = address.split('@')[1] ?? '';
  return { address, name, host, domain: registrableDomain(host) };
}

// Good enough for the senders that send receipts: keeps two labels, or three
// for hosts like amazon.co.uk.
export function registrableDomain(host: string) {
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return parts.join('.');
  const twoLevel = /^(?:co|com|net|org|gov|ac|ne|or)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2;
  return parts.slice(twoLevel ? -3 : -2).join('.');
}

const SENDER_NOISE = /\b(?:receipts?|orders?|confirmations?|no[- ]?reply|do not reply|notifications?|customer service|support|team|billing|payments?|online|via|the|inc|llc|ltd)\b/gi;

export function merchantName(from: string) {
  const { name, domain } = senderParts(from);
  const cleaned = name
    .replace(/\.com\b/i, '')
    .replace(SENDER_NOISE, ' ')
    .replace(/[^\p{L}\p{N}&'+ .-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned) return cleaned;
  const stem = domain.split('.')[0] ?? domain;
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

export function localDay(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function toCents(amount: string) {
  const [whole, fraction = '0'] = amount.replace(/,/g, '').split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
}

function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function amountAfter(text: string, labels: string[]) {
  for (const label of labels) {
    // The label, then the amount on the same line or the next one
    // (receipts are often two-column tables). A bracket in between means the
    // amount belongs to a side note, like "(currently $19.99/month)".
    const re = new RegExp(`(?:^|[\\s|])${escape(label)}\\b[^\\n$\\d(]{0,30}(?:\\n[^\\n$\\d(]{0,10})?${MONEY}`, 'gim');
    let found: number | null = null;
    for (const m of text.matchAll(re)) {
      if (label === 'Charged' && FUTURE_CHARGE.test(text.slice(Math.max(0, m.index - 30), m.index))) continue;
      found = toCents(m[1]);
      // For a bare "Total" the last one on a receipt is the final amount.
      if (label !== 'Total') break;
    }
    // A labelled $0.00 is the answer (a free trial), not a reason to try a looser label.
    if (found != null) return found;
  }
  return null;
}

const AMAZON_ORDER = /\b\d{3}-\d{7}-\d{7}\b/;
const ORDER_NUMBER = /\b(?:order|confirmation|receipt|invoice|booking|reference)\s*(?:number|no\.?|num|id)?\s*[:#]?\s*#?\s*([A-Z0-9][A-Z0-9-]{3,24})\b/gi;

export function orderNumber(subject: string, text: string) {
  const amazon = `${subject}\n${text}`.match(AMAZON_ORDER);
  if (amazon) return amazon[0];
  for (const source of [subject, text]) {
    for (const m of source.matchAll(ORDER_NUMBER)) {
      // Needs a digit, so words like "Order Details" don't count.
      if (/\d/.test(m[1])) return m[1].replace(/-+$/, '');
    }
  }
  return null;
}

// "Ordered: 2 Home Improvement and Skincare items", "Your Beauty item is
// confirmed!", or the older 'Ordered: "Bounty Paper..." and 2 more items'.
export function labelFromSubject(subject: string): { label: string | null; count: number | null } {
  const body = subject.replace(/^\s*(?:(?:re|fwd?):\s*)*/i, '');
  const generic = body.match(/^(?:ordered|shipped|delivered|arriving[^:]*):\s*(\d+)\s+(.+?)\s+items?\b/i);
  if (generic) return { label: generic[2].trim(), count: Number(generic[1]) };
  const confirmed = body.match(/^your\s+(.+?)\s+items?\s+(?:is|are)\s+confirmed/i);
  if (confirmed) return { label: confirmed[1].trim(), count: 1 };
  const quoted = body.match(/^(?:ordered|shipped|delivered):\s*["“](.+?)(?:\.\.\.|…)?["”](?:\s+and\s+(\d+)\s+more\s+items?)?/i);
  if (quoted) return { label: quoted[1].trim(), count: quoted[2] ? Number(quoted[2]) + 1 : 1 };
  return { label: null, count: null };
}

// PayPal sends the receipt for what you bought elsewhere; the store's name is
// in the subject ("Wayfair US: $38.15 USD") or in the body.
function paypalMerchant(subject: string, text: string) {
  const found =
    subject.match(/^(.+?):\s*(?:USD|US\$)?\s*\$[\d,]+\.\d{2}\b/)?.[1] ??
    text.match(/\bYou paid\s+(?:USD|US\$)?\s*\$[\d,]+\.\d{2}(?:\s+USD)?\s+to\s+([^\n.]{2,60})/i)?.[1] ??
    text.match(/\bPayment to\s*\n\s*([^\n]{2,60})/i)?.[1];
  return found?.replace(/\s*(?:\.{3}|…)\s*$/, '').trim() || 'PayPal';
}

export function parseReceiptEmail(email: ReceiptEmail): Receipt | null {
  const subject = email.subject.trim();
  const refund = REFUND_SUBJECT.test(subject);
  if (!refund && (SKIP_SUBJECT.test(subject) || !(ORDER_SUBJECT.test(subject) || RECEIPT_BODY.test(email.text)))) return null;
  const { domain, address } = senderParts(email.from);
  // Amazon's return emails quote what a return will refund; they aren't charges.
  if (!refund && (/^return@amazon\./.test(address) || /total estimated refund/i.test(email.text))) return null;
  if (refund && STORE_CREDIT_REFUND.some(re => re.test(email.text))) return null;
  const total = amountAfter(email.text, refund ? REFUND_TOTALS : ORDER_TOTALS);
  if (total == null || total <= 0) return null;
  const { label, count } = labelFromSubject(subject);
  return {
    messageId: email.id,
    kind: refund ? 'refund' : 'order',
    merchant: domain === 'paypal.com' ? paypalMerchant(subject, email.text) : merchantName(email.from),
    domain,
    orderId: orderNumber(subject, email.text),
    date: localDay(email.date),
    total,
    subject,
    label,
    count,
  };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function htmlToText(html: string) {
  return html
    .replace(/<(script|style|head|title)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(?:p|div|tr|li|h\d|table|section)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, code: string) => {
      const named = ENTITIES[code.toLowerCase()];
      if (named) return named;
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
      }
      return m;
    })
    .replace(/[ \t ​‌]+/g, ' ')
    .replace(/(?:\s*\|\s*)+\n/g, '\n')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

// Amazon's own storefronts. Only these get an Open order link, so an email
// from a look-alike such as amazon.support never opens a site of its own.
const AMAZON_STORES = new Set([
  'amazon.com', 'amazon.ca', 'amazon.com.mx', 'amazon.com.br', 'amazon.co.uk', 'amazon.ie',
  'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.be', 'amazon.com.be',
  'amazon.se', 'amazon.pl', 'amazon.com.tr', 'amazon.ae', 'amazon.sa', 'amazon.eg', 'amazon.in',
  'amazon.sg', 'amazon.co.jp', 'amazon.com.au',
]);

/** A link that opens the order on the store's site, when the store is known. */
export function orderLink(receipt: Pick<Receipt, 'domain' | 'orderId'>) {
  if (AMAZON_STORES.has(receipt.domain.toLowerCase()) && receipt.orderId && AMAZON_ORDER.test(receipt.orderId)) {
    return `https://www.${receipt.domain}/gp/your-account/order-details?orderID=${encodeURIComponent(receipt.orderId)}`;
  }
  return null;
}

/** Opens the email itself in Gmail. */
export function gmailLink(messageId: string) {
  return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(messageId)}`;
}
