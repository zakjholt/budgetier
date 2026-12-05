/**
 * Jar targets, stored the way Actual stores them: `#template` lines in the
 * category's note. Budgetier only writes the three simple forms below; any
 * other template is shown as "custom" and left alone.
 *
 *   #template 650                 put $650 in every month
 *   #template up to 200           top the jar back up to $200 each month
 *   #template 1200 by 2027-06     save $1,200 by June 2027
 */

export type Target =
  | { kind: 'monthly'; amount: number } // cents
  | { kind: 'upto'; amount: number }
  | { kind: 'by'; amount: number; month: string }; // YYYY-MM

export type TargetInfo =
  | { kind: 'none' }
  | Target
  | { kind: 'custom'; lines: string[] }; // templates Budgetier won't rewrite

const TEMPLATE_LINE = /^\s*#(template|goal)\b/i;
const MONTHLY = /^\s*#template\s+\$?(\d+(?:\.\d{1,2})?)\s*$/i;
const UPTO = /^\s*#template\s+up\s+to\s+\$?(\d+(?:\.\d{1,2})?)\s*$/i;
const BY = /^\s*#template\s+\$?(\d+(?:\.\d{1,2})?)\s+by\s+(\d{4}-\d{2})\s*$/i;

const toCents = (dollars: string) => Math.round(Number(dollars) * 100);
const dollars = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

export function readTarget(note: string | null | undefined): TargetInfo {
  const lines = (note ?? '').split('\n').filter((l) => TEMPLATE_LINE.test(l));
  if (lines.length === 0) return { kind: 'none' };
  if (lines.length === 1) {
    const l = lines[0];
    let m: RegExpMatchArray | null;
    if ((m = l.match(UPTO))) return { kind: 'upto', amount: toCents(m[1]) };
    if ((m = l.match(BY))) return { kind: 'by', amount: toCents(m[1]), month: m[2] };
    if ((m = l.match(MONTHLY))) return { kind: 'monthly', amount: toCents(m[1]) };
  }
  return { kind: 'custom', lines: lines.map((l) => l.trim()) };
}

export function templateLine(t: Target): string {
  if (t.kind === 'upto') return `#template up to ${dollars(t.amount)}`;
  if (t.kind === 'by') return `#template ${dollars(t.amount)} by ${t.month}`;
  return `#template ${dollars(t.amount)}`;
}

export class TargetError extends Error {}

export function validateTarget(t: unknown): Target {
  const x = t as Target;
  if (!x || typeof x !== 'object') throw new TargetError('target must be an object');
  if (!Number.isInteger(x.amount) || x.amount <= 0 || x.amount > 100_000_000) throw new TargetError('target amount must be positive cents');
  if (x.kind === 'monthly' || x.kind === 'upto') return { kind: x.kind, amount: x.amount };
  if (x.kind === 'by') {
    if (!/^\d{4}-\d{2}$/.test(x.month ?? '')) throw new TargetError('target month must be YYYY-MM');
    return { kind: 'by', amount: x.amount, month: x.month };
  }
  throw new TargetError('target kind must be monthly, upto or by');
}

/**
 * Returns the note with its target replaced (or removed when `target` is null),
 * keeping every other line. Refuses to touch notes with custom templates.
 */
export function writeTarget(note: string | null | undefined, target: Target | null): string {
  const current = readTarget(note);
  if (current.kind === 'custom') throw new TargetError('this jar has a custom template in Actual; change it there');
  const kept = (note ?? '').split('\n').filter((l) => !TEMPLATE_LINE.test(l));
  while (kept.length && kept[kept.length - 1].trim() === '') kept.pop();
  if (target) kept.push(templateLine(target));
  return kept.join('\n');
}

export function describeTarget(t: TargetInfo): string {
  const money = (c: number) => `$${(c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  switch (t.kind) {
    case 'none':
      return 'No target';
    case 'monthly':
      return `${money(t.amount)} a month`;
    case 'upto':
      return `Refill up to ${money(t.amount)}`;
    case 'by': {
      const [y, m] = t.month.split('-').map(Number);
      return `Save ${money(t.amount)} by ${new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })}`;
    }
    case 'custom':
      return 'Custom template in Actual';
  }
}
