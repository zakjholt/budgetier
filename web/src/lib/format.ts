const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** Cents to "$1,234.56". */
export function money(cents: number, opts: { whole?: boolean; sign?: boolean } = {}): string {
  const fmt = opts.whole && Math.abs(cents) >= 10000 ? usdWhole : usd;
  const text = fmt.format(Math.abs(cents) / 100);
  if (cents < 0) return `−${text}`;
  return opts.sign && cents > 0 ? `+${text}` : text;
}

export function todayISO(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function currentMonth(): string {
  return todayISO().slice(0, 7);
}

export function monthLabel(month: string, opts: { withYear?: boolean } = {}): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', opts.withYear ? { month: 'long', year: 'numeric' } : { month: 'long' });
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function dayLabel(iso: string): string {
  const today = todayISO();
  const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
  if (iso === today) return 'Today';
  if (iso === yesterday) return 'Yesterday';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
}

/** Same largest-remainder split as the server, for previews. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + Math.max(b, 0), 0);
  const safe = sum > 0 ? weights.map((w) => Math.max(w, 0)) : weights.map(() => 1);
  const safeSum = sum > 0 ? sum : weights.length;
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const exact = safe.map((w) => (abs * w) / safeSum);
  const floors = exact.map(Math.floor);
  let left = abs - floors.reduce((a, b) => a + b, 0);
  exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
    .forEach(({ i }) => {
      if (left > 0) {
        floors[i] += 1;
        left -= 1;
      }
    });
  return floors.map((v) => v * sign);
}
