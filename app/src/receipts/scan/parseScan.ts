// Reads a photo of a paper receipt, as lines of text the phone recognised,
// into the few facts that pair it with a bank charge: the store, the day and
// the total, and whether a tip was (or may yet be) added.
//
// Text recognition gives lines with their place on the photo. A receipt's
// label ("TOTAL") and its amount ("23.45") often come back as two lines on
// the same row, so rows are put back together first.

export type TextLine = {
  text: string;
  /** Left, top, width and height as fractions of the photo (0 to 1). */
  x: number;
  y: number;
  w: number;
  h: number;
};

export type ScanFields = {
  merchant: string | null;
  /** YYYY-MM-DD, or null when no date could be read. */
  date: string | null;
  /** In cents. */
  total: number | null;
  /** A tip printed on the receipt, in cents. */
  tip: number | null;
  /** The receipt has a tip line left for a tip, so the charge may be more than the total. */
  tipAdded: boolean;
};

/** Puts lines that sit side by side back into rows, top to bottom. */
export function toRows(lines: TextLine[]): string[] {
  const usable = lines.filter(l => l.text.trim());
  if (usable.length === 0) return [];
  const placed = usable.every(l => l.h > 0);
  if (!placed) return usable.map(l => l.text.trim());
  const sorted = [...usable].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
  const rows: Array<{ center: number; height: number; items: TextLine[] }> = [];
  for (const line of sorted) {
    const center = line.y + line.h / 2;
    const row = rows[rows.length - 1];
    if (row && Math.abs(center - row.center) < Math.min(row.height, line.h) * 0.6) {
      row.items.push(line);
      row.center = (row.center * (row.items.length - 1) + center) / row.items.length;
      continue;
    }
    rows.push({ center, height: line.h, items: [line] });
  }
  return rows.map(r =>
    r.items
      .sort((a, b) => a.x - b.x)
      .map(l => l.text.trim())
      .join('  '),
  );
}

// An amount with cents, as receipts print them: 23.45, $1,234.50, 23,45.
// Text recognition sometimes puts a space around the point.
const MONEY = /(-)?\$?\s?(\d{1,3}(?:,\d{3})+|\d{1,6})\s?[.,]\s?(\d{2})(?![\d%])/g;

export function amounts(row: string): number[] {
  const out: number[] = [];
  for (const m of row.matchAll(MONEY)) {
    // Dates like 12.25.26 aren't money.
    const before = row.slice(0, m.index);
    const after = row.slice((m.index ?? 0) + m[0].length);
    if (/[./-]\d{2,4}\b/.test(after.slice(0, 5)) || /\d[./-]$/.test(before)) continue;
    const cents = Number(m[2].replace(/,/g, '')) * 100 + Number(m[3]);
    out.push(m[1] ? -cents : cents);
  }
  return out;
}

function label(row: string) {
  return row.toLowerCase().replace(/[^a-z%# ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Rows whose amount is never what was charged.
const NOT_TOTAL =
  /\b(?:sub ?total|subtotal|tax|taxes|vat|gst|hst|sav(?:ed|ings?)|you save|discount|coupon|change|due back|cash|tendered|points?|rewards?|previous|items?|qty|quantity|count|suggested|net|before)\b|%/;
const TIP = /\b(?:tip|tips|gratuity)\b/;
const CARD = /\b(?:visa|mastercard|master card|amex|american express|discover|debit|credit|card|chip|contactless|tap|apple pay|google pay|approved|charged|payment)\b/;

function totalScore(text: string) {
  if (/\bgrand total\b/.test(text)) return 5;
  if (/\b(?:total (?:due|charged|paid|amount|sale|purchase)|amount (?:due|paid|charged)|balance due|order total|you paid)\b/.test(text)) return 4;
  if (/\btotal\b/.test(text)) return 3;
  if (CARD.test(text)) return 3.5;
  return 0;
}

/** The store, day, total and tip read from a receipt's rows. */
export function parseScan(rows: string[], today: Date = new Date()): ScanFields {
  let best: { score: number; amount: number; index: number } | null = null;
  let tip: number | null = null;
  let tipAdded = false;
  let tipRow = -1;
  let largest = 0;
  rows.forEach((row, index) => {
    const text = label(row);
    const found = amounts(row).filter(a => a > 0);
    const amount = found[found.length - 1];
    if (TIP.test(text)) {
      // "Tip ______" or "18% tip 7.84": a tip goes on by hand, after.
      if (amount == null || text.includes('%') || /\bsuggest/.test(text)) tipAdded = true;
      else if (!/\b(?:total)\b/.test(text)) {
        tip = amount;
        tipRow = index;
      }
      if (!/\btotal\b/.test(text) || amount == null) return;
    }
    if (amount == null) return;
    if (NOT_TOTAL.test(text)) return;
    largest = Math.max(largest, amount);
    const score = totalScore(text);
    if (score === 0) return;
    // The same label lower down wins: the total after a tip comes last.
    if (!best || score > best.score || (score === best.score && index > best.index)) {
      best = { score, amount, index };
    }
  });
  const chosen = best as { amount: number; index: number } | null;
  // A printed tip that comes after the last total isn't in it yet.
  let total = chosen?.amount ?? (largest > 0 ? largest : null);
  if (total != null && tip != null && chosen && tipRow > chosen.index) total += tip;
  if (tip != null) tipAdded = false;
  return { merchant: merchantFrom(rows), date: dateFrom(rows, today), total, tip, tipAdded };
}

const NOT_NAME =
  /\b(?:receipt|welcome|thank|thanks|visit|store ?#|tel|phone|fax|www|http|cashier|server|table|guest|order|check|ticket|invoice|date|time|register|terminal|merchant|copy|customer)\b|@|\d{3}[-.)\s]+\d{3}[-.\s]\d{4}|^\d+\s+\S+.*\b(?:st|ave|rd|blvd|street|avenue|road|dr|drive|hwy|highway|ln|lane|way|pkwy|ct|pl|plaza|sq)\b\.?|\b[A-Z]{2}\s+\d{5}\b/i;

/** The store's name: the first line near the top that reads like a name. */
export function merchantFrom(rows: string[]): string | null {
  for (const row of rows.slice(0, 6)) {
    const text = row.replace(/\s{2,}/g, ' ').trim();
    const letters = text.replace(/[^A-Za-z]/g, '').length;
    if (letters < 3 || letters / text.replace(/\s/g, '').length < 0.6) continue;
    if (NOT_NAME.test(text) || amounts(text).length > 0) continue;
    const clean = text.replace(/\s*#\s*\d+\s*$/, '').replace(/[*=_~]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (clean.length < 3) continue;
    return clean === clean.toUpperCase() ? titleCase(clean) : clean;
  }
  return null;
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/\b([a-z])([a-z']*)/g, (_, a: string, b: string) => a.toUpperCase() + b);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function day(y: number, m: number, d: number) {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1) return null;
  return date.toISOString().slice(0, 10);
}

/** The purchase day: the first date on the receipt within the last year. */
export function dateFrom(rows: string[], today: Date = new Date()): string | null {
  const latest = new Date(today.getTime() + 86400000).toISOString().slice(0, 10);
  const earliest = new Date(today.getTime() - 366 * 86400000).toISOString().slice(0, 10);
  const ok = (d: string | null) => (d && d >= earliest && d <= latest ? d : null);
  for (const row of rows) {
    const lower = row.toLowerCase();
    for (const m of lower.matchAll(/\b(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})\b/g)) {
      const d = ok(day(+m[1], +m[2], +m[3]));
      if (d) return d;
    }
    for (const m of lower.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/g)) {
      // Month first, as US receipts print it; day first when it can't be a month.
      const a = +m[1];
      const b = +m[2];
      const d = ok(day(+m[3], a, b)) ?? (a > 12 ? ok(day(+m[3], b, a)) : null);
      if (d) return d;
    }
    for (const m of lower.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/g)) {
      const d = ok(day(+m[3], MONTHS.indexOf(m[1]) + 1, +m[2]));
      if (d) return d;
    }
    for (const m of lower.matchAll(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/g)) {
      const d = ok(day(+m[3], MONTHS.indexOf(m[2]) + 1, +m[1]));
      if (d) return d;
    }
  }
  return null;
}
