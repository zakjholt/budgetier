// Goal lines in a category's notes, read and written the way Actual reads
// them: a line whose text from its first "#" starts with #template or #goal.
// Editing only ever touches the one line being changed, so the rest of the
// note, other goal lines and any text around them stay exactly as written.

export type GoalForm =
  | { kind: 'monthly'; amount: number; priority: number }
  | { kind: 'by'; amount: number; month: string; yearly: boolean; priority: number }
  | { kind: 'upTo'; amount: number; hold: boolean; priority: number }
  // A set amount each month until the balance reaches a target.
  | { kind: 'build'; amount: number; target: number; hold: boolean; priority: number }
  | { kind: 'percent'; percent: number; source: string; priority: number }
  | { kind: 'schedule'; name: string; priority: number }
  | { kind: 'average'; months: number; priority: number }
  | { kind: 'goal'; amount: number }
  | { kind: 'remainder' }
  | { kind: 'custom'; text: string };

export type GoalKind = GoalForm['kind'];

export type NoteGoal = { index: number; line: string; form: GoalForm };

const AMOUNT = String.raw`(?:\p{Sc}\s*)?(\d+(?:\.\d{1,2})?)`;
const TEMPLATE = /^#template(?:-(\d+))?(?=\s|$)\s*(.*)$/u;

export function isGoalLine(line: string): boolean {
  const i = line.indexOf('#');
  if (i < 0) return false;
  const text = line.substring(i).trim();
  return text.startsWith('#template') || text.startsWith('#goal');
}

/** The goal a single note line describes, or a custom goal when it's a form this editor doesn't offer. */
export function parseGoalLine(line: string): GoalForm {
  const text = line.substring(line.indexOf('#')).trim();
  const custom: GoalForm = { kind: 'custom', text };

  const goal = text.match(new RegExp(`^#goal\\s+${AMOUNT}$`, 'u'));
  if (goal) return { kind: 'goal', amount: +goal[1] };

  const t = text.match(TEMPLATE);
  if (!t) return custom;
  const priority = t[1] ? +t[1] : 0;
  const rest = t[2].trim();
  let m: RegExpMatchArray | null;

  if (/^remainder$/i.test(rest)) return t[1] ? custom : { kind: 'remainder' };
  if ((m = rest.match(new RegExp(`^${AMOUNT}$`, 'u')))) return { kind: 'monthly', amount: +m[1], priority };
  if ((m = rest.match(new RegExp(`^${AMOUNT}\\s+by\\s+(\\d{4}-\\d{2})(\\s+repeat\\s+every\\s+year)?$`, 'iu')))) {
    return { kind: 'by', amount: +m[1], month: m[2], yearly: !!m[3], priority };
  }
  if ((m = rest.match(new RegExp(`^up\\s+to\\s+${AMOUNT}(\\s+hold)?$`, 'iu')))) {
    return { kind: 'upTo', amount: +m[1], hold: !!m[2], priority };
  }
  if ((m = rest.match(new RegExp(`^${AMOUNT}\\s+up\\s+to\\s+${AMOUNT}(\\s+hold)?$`, 'iu')))) {
    return { kind: 'build', amount: +m[1], target: +m[2], hold: !!m[3], priority };
  }
  if ((m = rest.match(/^(\d+(?:\.\d+)?)\s*%\s+of\s+(?!previous\b)(.+)$/i))) {
    return { kind: 'percent', percent: +m[1], source: m[2].trim(), priority };
  }
  if ((m = rest.match(/^schedule\s+(?!full\b)(.+)$/i)) && !/\[(increase|decrease)/i.test(m[1])) {
    return { kind: 'schedule', name: m[1].trim(), priority };
  }
  if ((m = rest.match(/^average\s+([1-9]\d*)\s+months?$/i))) return { kind: 'average', months: +m[1], priority };
  return custom;
}

export function formatAmount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/** Reads an amount typed by a person: "1,200.50", "$45", "12,5". */
export function parseAmountInput(input: string): number | null {
  let s = input.replace(/[^\d.,-]/g, '');
  if (s.includes('.') && s.includes(',')) s = s.replace(/,/g, '');
  else if (/,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function prefix(priority: number) {
  return priority > 0 ? `#template-${priority}` : '#template';
}

/** The note line for a goal, in Actual's own template language. */
export function formatGoalLine(form: GoalForm): string {
  switch (form.kind) {
    case 'monthly':
      return `${prefix(form.priority)} ${formatAmount(form.amount)}`;
    case 'by':
      return `${prefix(form.priority)} ${formatAmount(form.amount)} by ${form.month}${form.yearly ? ' repeat every year' : ''}`;
    case 'upTo':
      return `${prefix(form.priority)} up to ${formatAmount(form.amount)}${form.hold ? ' hold' : ''}`;
    case 'build':
      return `${prefix(form.priority)} ${formatAmount(form.amount)} up to ${formatAmount(form.target)}${form.hold ? ' hold' : ''}`;
    case 'percent':
      return `${prefix(form.priority)} ${form.percent}% of ${form.source}`;
    case 'schedule':
      return `${prefix(form.priority)} schedule ${form.name}`;
    case 'average':
      return `${prefix(form.priority)} average ${form.months} months`;
    case 'goal':
      return `#goal ${formatAmount(form.amount)}`;
    case 'remainder':
      return '#template remainder';
    case 'custom':
      return form.text.trim();
  }
}

export function goalPriority(form: GoalForm): number | null {
  return 'priority' in form && form.priority > 0 ? form.priority : null;
}

export function noteGoals(note: string): NoteGoal[] {
  return note
    .split('\n')
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => isGoalLine(line))
    .map(({ line, index }) => ({ index, line, form: parseGoalLine(line) }));
}

/**
 * Replaces one goal line, keeping any text before its "#". Returns null when
 * the line has changed since it was read, so a stale edit never lands.
 */
export function replaceGoalLine(note: string, index: number, expected: string, next: string): string | null {
  const lines = note.split('\n');
  if (lines[index] !== expected) return null;
  const lead = expected.substring(0, expected.indexOf('#'));
  lines[index] = lead + next;
  return lines.join('\n');
}

export function removeGoalLine(note: string, index: number, expected: string): string | null {
  const lines = note.split('\n');
  if (lines[index] !== expected) return null;
  lines.splice(index, 1);
  return lines.join('\n');
}

/** Adds a goal line at the end of the note, on a line of its own. */
export function addGoalLine(note: string, line: string): string {
  if (note === '') return line;
  return note.endsWith('\n') ? `${note}${line}` : `${note}\n${line}`;
}
