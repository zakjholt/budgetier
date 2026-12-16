// A small markdown reader for the assistant's answers. Models answer in
// markdown (bold, lists, the odd table), so the Ask sheet shows it formatted.
// It turns text into a plain tree; Markdown.tsx draws that tree with React,
// so nothing in an answer is ever treated as HTML. Links keep their words
// but are not made tappable: an answer can repeat text from payee names and
// notes, which come from banks and other people.

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'br' }
  | { t: 'code'; v: string }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] };

export type Align = 'left' | 'center' | 'right' | null;

export type ListItem = { blocks: Block[] };

export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; level: number; c: Inline[] }
  | { t: 'ul'; items: ListItem[] }
  | { t: 'ol'; start: number; items: ListItem[] }
  | { t: 'code'; v: string }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'hr' }
  | { t: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] };

// ---- Blocks ----

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HR = /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const HEADING = /^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t#]*$/;
const QUOTE = /^\s{0,3}>[ ]?/;
const LIST_ITEM = /^(\s*)([-*+•]|\d{1,9}[.)])[ \t]+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const isBlank = (line: string) => !line.trim();
const indentOf = (line: string) => line.length - line.trimStart().length;

function startsTable(lines: string[], i: number) {
  return lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_RULE.test(lines[i + 1]);
}

/** Whether a line starts a block of its own, ending the paragraph above it. */
function startsBlock(lines: string[], i: number) {
  const line = lines[i];
  return FENCE.test(line) || HR.test(line) || HEADING.test(line) || QUOTE.test(line) || LIST_ITEM.test(line) || startsTable(lines, i);
}

function splitRow(line: string) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') {
      cell += '|';
      i++;
    } else if (s[i] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += s[i];
    }
  }
  cells.push(cell.trim());
  return cells;
}

function parseList(lines: string[], start: number): { block: Block; next: number } {
  const first = LIST_ITEM.exec(lines[start])!;
  const indent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = LIST_ITEM.exec(lines[i]);
    if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
    // Lines under the marker belong to the item, with the marker's width
    // taken off so nested lists and paragraphs read as their own blocks.
    const offset = m[1].length + m[2].length + 1;
    const own = [m[3]];
    i++;
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        // A blank line ends the item unless something indented under it follows.
        let j = i + 1;
        while (j < lines.length && isBlank(lines[j])) j++;
        if (j < lines.length && indentOf(lines[j]) > indent && !(LIST_ITEM.test(lines[j]) && indentOf(lines[j]) === indent)) {
          for (; i < j; i++) own.push('');
          continue;
        }
        break;
      }
      const sibling = LIST_ITEM.exec(line);
      if (sibling && sibling[1].length <= indent) break;
      if (indentOf(line) > indent) {
        own.push(line.slice(Math.min(indentOf(line), offset)));
        i++;
        continue;
      }
      // Text wrapped onto the next line without indenting still belongs to it.
      if (own.length && !isBlank(own[own.length - 1]) && !startsBlock(lines, i)) {
        own.push(line.trim());
        i++;
        continue;
      }
      break;
    }
    items.push({ blocks: parseBlocks(own) });
    // A blank line between items keeps the list going.
    let j = i;
    while (j < lines.length && isBlank(lines[j])) j++;
    const after = j < lines.length ? LIST_ITEM.exec(lines[j]) : null;
    if (after && after[1].length === indent && /\d/.test(after[2]) === ordered) i = j;
    else break;
  }
  const block: Block = ordered ? { t: 'ol', start: parseInt(first[2], 10) || 1, items } : { t: 'ul', items };
  return { block, next: i };
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const marker = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith(marker)) body.push(lines[i++]);
      i++;
      blocks.push({ t: 'code', v: body.join('\n') });
      continue;
    }
    if (HR.test(line)) {
      blocks.push({ t: 'hr' });
      i++;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: 'h', level: heading[1].length, c: parseInline(heading[2] ?? '') });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(QUOTE, ''));
      blocks.push({ t: 'quote', blocks: parseBlocks(body) });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const { block, next } = parseList(lines, i);
      blocks.push(block);
      i = next;
      continue;
    }
    if (startsTable(lines, i)) {
      const head = splitRow(line);
      const align: Align[] = splitRow(lines[i + 1]).map(cell =>
        cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : cell.startsWith(':') ? 'left' : null,
      );
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
        const cells = splitRow(lines[i++]);
        rows.push(head.map((_, k) => parseInline(cells[k] ?? '')));
      }
      blocks.push({ t: 'table', align: head.map((_, k) => align[k] ?? null), head: head.map(parseInline), rows });
      continue;
    }
    const para = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines, i)) para.push(lines[i++].trim());
    blocks.push({ t: 'p', c: parseInline(para.join('\n')) });
  }
  return blocks;
}

export function parseMarkdown(text: string): Block[] {
  return parseBlocks(text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n'));
}

// ---- Inline ----

const ESCAPABLE = '\\`*_{}[]()#+-.!|~>';
const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);
const isWord = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** Where a run of `delim` closes the one opened at `from`, or -1. */
function findClose(s: string, from: number, delim: string) {
  const single = delim.length === 1;
  for (let j = from; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '`') {
      // Skip code spans: a delimiter inside one doesn't count.
      const run = /^`+/.exec(s.slice(j))![0];
      const end = s.indexOf(run, j + run.length);
      if (end > 0) j = end + run.length - 1;
      continue;
    }
    if (!s.startsWith(delim, j) || j === from || isSpace(s[j - 1])) continue;
    if (single) {
      // `*` inside `**bold**` isn't the end of an italic run.
      if (s[j + 1] === delim) {
        j++;
        continue;
      }
      if (s[j - 1] === delim) continue;
    }
    if (delim[0] === '_' && isWord(s[j + delim.length])) continue;
    return j;
  }
  return -1;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  const s = text;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && ESCAPABLE.includes(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (c === '\n') {
      flush();
      out.push({ t: 'br' });
      i++;
      continue;
    }
    if (c === '<') {
      const br = /^<br\s*\/?>/i.exec(s.slice(i));
      if (br) {
        flush();
        out.push({ t: 'br' });
        i += br[0].length;
        continue;
      }
    }
    if (c === '`') {
      const run = /^`+/.exec(s.slice(i))![0];
      const end = s.indexOf(run, i + run.length);
      if (end > 0) {
        flush();
        out.push({ t: 'code', v: s.slice(i + run.length, end).trim() || s.slice(i + run.length, end) });
        i = end + run.length;
        continue;
      }
      buf += run;
      i += run.length;
      continue;
    }
    if (c === '[') {
      const link = /^\[([^\]\n]*)\]\(([^)\s]*)(?:\s+"[^"]*")?\)/.exec(s.slice(i));
      if (link) {
        // The words only, never a tappable link (see the note at the top).
        flush();
        out.push(...parseInline(link[1] || link[2]));
        i += link[0].length;
        continue;
      }
    }
    const triple = s.slice(i, i + 3);
    if ((triple === '***' || triple === '___') && !isSpace(s[i + 3])) {
      const end = s.indexOf(triple, i + 3);
      if (end > i + 3 && !isSpace(s[end - 1])) {
        flush();
        out.push({ t: 'strong', c: [{ t: 'em', c: parseInline(s.slice(i + 3, end)) }] });
        i = end + 3;
        continue;
      }
    }
    const pair = s.slice(i, i + 2);
    if (pair === '**' || pair === '__' || pair === '~~') {
      const open = !isSpace(s[i + 2]) && !(pair === '__' && isWord(s[i - 1]));
      const end = open ? findClose(s, i + 2, pair) : -1;
      if (end > i + 2) {
        flush();
        out.push({ t: pair === '~~' ? 'del' : 'strong', c: parseInline(s.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
      buf += pair;
      i += 2;
      continue;
    }
    if (c === '*' || c === '_') {
      const open = !isSpace(s[i + 1]) && !(c === '_' && isWord(s[i - 1]));
      const end = open ? findClose(s, i + 1, c) : -1;
      if (end > i + 1) {
        flush();
        out.push({ t: 'em', c: parseInline(s.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}
