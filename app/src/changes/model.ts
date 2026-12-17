// Turns the engine's cell changes into rows a person can read: one row per
// category and month, a row for money held for next month, and the new
// order of a sorted group. Pure, so it is unit tested.

export type Cell = {
  dataset: string;
  row: string;
  column: string;
  before: unknown;
  after: unknown;
  month?: string;
  category?: string;
  identity?: boolean;
};

export type CategoryInfo = { id: string; name: string; group?: string; groupName?: string; sortOrder?: number };

export type PreviewRow = {
  key: string;
  kind: 'amount' | 'goal' | 'held' | 'other';
  label: string;
  group?: string;
  month?: string;
  before: number;
  after: number;
  cells: Cell[];
  /** Changed by something else since this was recorded (for undo). */
  changedSince?: boolean;
};

export type Preview = {
  rows: PreviewRow[];
  /** Set when the change only reorders categories: names, old and new order. */
  order?: { group?: string; before: string[]; after: string[] };
  /** Cells that belong to no row, applied with whatever is ticked. */
  shared: Cell[];
  budgetedDelta: number;
  heldDelta: number;
  months: string[];
};

const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v) || 0);

export function buildPreview(cells: Cell[], categories: CategoryInfo[]): Preview {
  const byId = new Map(categories.map(c => [c.id, c]));
  const rows = new Map<string, PreviewRow>();
  const shared: Cell[] = [];
  const sortCells: Cell[] = [];
  const months = new Set<string>();

  for (const cell of cells) {
    if (cell.dataset === 'zero_budgets' || cell.dataset === 'reflect_budgets') {
      const key = `${cell.category}/${cell.month}`;
      let row = rows.get(key);
      if (!row) {
        const cat = cell.category ? byId.get(cell.category) : undefined;
        row = {
          key,
          kind: 'goal',
          label: cat?.name ?? '?',
          group: cat?.groupName,
          month: cell.month,
          before: 0,
          after: 0,
          cells: [],
        };
        rows.set(key, row);
      }
      row.cells.push(cell);
      if (cell.month) months.add(cell.month);
      if (cell.column === 'amount') {
        row.kind = 'amount';
        row.before = num(cell.before);
        row.after = num(cell.after);
      } else if (cell.column === 'goal' && row.kind === 'goal') {
        row.before = num(cell.before);
        row.after = num(cell.after);
      }
    } else if (cell.dataset === 'zero_budget_months' && cell.column === 'buffered') {
      const key = `held/${cell.row}`;
      if (cell.month) months.add(cell.month);
      rows.set(key, { key, kind: 'held', label: 'held', month: cell.month, before: num(cell.before), after: num(cell.after), cells: [cell] });
    } else if (cell.dataset === 'categories' && cell.column === 'sort_order') {
      sortCells.push(cell);
    } else {
      shared.push(cell);
    }
  }

  // A row only of identity cells (a new row whose amount stays 0) shows nothing.
  const list = [...rows.values()].filter(r => r.cells.some(c => !c.identity) && (r.before !== r.after || r.kind === 'goal'));
  for (const r of rows.values()) if (!list.includes(r)) shared.push(...r.cells.filter(c => !c.identity));
  const order = sortCells.length > 0 ? buildOrder(sortCells, categories) : undefined;
  if (order) shared.push(...sortCells);

  list.sort((a, b) => (a.month ?? '').localeCompare(b.month ?? '') || orderOf(a, byId) - orderOf(b, byId));

  return {
    rows: list,
    order,
    shared,
    budgetedDelta: list.filter(r => r.kind === 'amount').reduce((s, r) => s + (r.after - r.before), 0),
    heldDelta: list.filter(r => r.kind === 'held').reduce((s, r) => s + (r.after - r.before), 0),
    months: [...months].sort(),
  };
}

function orderOf(row: PreviewRow, byId: Map<string, CategoryInfo>) {
  const id = row.cells[0]?.category;
  return (id && byId.get(id)?.sortOrder) ?? 0;
}

function buildOrder(cells: Cell[], categories: CategoryInfo[]) {
  const ids = new Set(cells.map(c => c.row));
  const group = categories.find(c => ids.has(c.id))?.group;
  const inGroup = categories.filter(c => (group ? c.group === group : ids.has(c.id)));
  const next = new Map(cells.map(c => [c.row, num(c.after)]));
  const before = [...inGroup].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const after = [...inGroup].sort((a, b) => (next.get(a.id) ?? a.sortOrder ?? 0) - (next.get(b.id) ?? b.sortOrder ?? 0));
  return {
    group: inGroup[0]?.groupName,
    before: before.map(c => c.name),
    after: after.map(c => c.name),
  };
}

/** The cells to write for the ticked rows: their cells plus the shared ones. */
export function cellsFor(preview: Preview, ticked: Set<string>): Cell[] {
  return [...preview.shared, ...preview.rows.filter(r => ticked.has(r.key)).flatMap(r => r.cells)];
}

/** The same cells set back to what they were. Identity cells stay. */
export function reverse(cells: Cell[]): Cell[] {
  return cells.filter(c => !c.identity).map(c => ({ ...c, before: c.after, after: c.before }));
}

/** Joins the changes of several steps into one: each cell keeps what it
 *  held before the first step and what it holds after the last. */
export function mergeCells(steps: Cell[][]): Cell[] {
  const out = new Map<string, Cell>();
  for (const step of steps) {
    for (const c of step) {
      const k = `${c.dataset}/${c.row}/${c.column}`;
      const prev = out.get(k);
      out.set(k, prev ? { ...prev, after: c.after } : c);
    }
  }
  return [...out.values()];
}
