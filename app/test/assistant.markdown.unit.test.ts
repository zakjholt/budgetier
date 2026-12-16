// The assistant's answers are markdown; markdown.ts reads them into a tree
// that the Ask sheet draws. These check what models actually send.
import { stepList } from '../src/assistant/agent';
import { parseInline, parseMarkdown, type Block, type Inline } from '../src/assistant/parseMarkdown';

const text = (v: string): Inline => ({ t: 'text', v });
const strong = (...c: Inline[]): Inline => ({ t: 'strong', c });
const em = (...c: Inline[]): Inline => ({ t: 'em', c });
const p = (...c: Inline[]): Block => ({ t: 'p', c });

describe('inline marks', () => {
  test('bold, italics, strikethrough and code', () => {
    expect(parseInline('**Groceries** is *over* by `$42`, ~~not~~ fine')).toEqual([
      strong(text('Groceries')),
      text(' is '),
      em(text('over')),
      text(' by '),
      { t: 'code', v: '$42' },
      text(', '),
      { t: 'del', c: [text('not')] },
      text(' fine'),
    ]);
    expect(parseInline('__bold__ and _italic_')).toEqual([strong(text('bold')), text(' and '), em(text('italic'))]);
  });

  test('italics inside bold, and bold inside italics', () => {
    expect(parseInline('**very *much* over**')).toEqual([strong(text('very '), em(text('much')), text(' over'))]);
    expect(parseInline('*a **b** c*')).toEqual([em(text('a '), strong(text('b')), text(' c'))]);
    expect(parseInline('***both***')).toEqual([strong(em(text('both')))]);
  });

  test('stray marks stay as written', () => {
    expect(parseInline('2 * 3 = 6 and 4*5')).toEqual([text('2 * 3 = 6 and 4*5')]);
    expect(parseInline('** not bold**')).toEqual([text('** not bold**')]);
    expect(parseInline('**unclosed')).toEqual([text('**unclosed')]);
    expect(parseInline('snake_case_name and file_v2')).toEqual([text('snake_case_name and file_v2')]);
    expect(parseInline('\\*kept\\*')).toEqual([text('*kept*')]);
  });

  test('single new lines and <br> become line breaks', () => {
    expect(parseInline('one\ntwo<br>three')).toEqual([text('one'), { t: 'br' }, text('two'), { t: 'br' }, text('three')]);
  });

  test('links keep their words but not the address, and HTML is only text', () => {
    expect(parseInline('see [your bills](https://example.com/x) now')).toEqual([text('see '), text('your bills'), text(' now')]);
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([text('<img src=x onerror=alert(1)>')]);
  });
});

describe('blocks', () => {
  test('the answer from the screenshot: a paragraph, then a bullet list with bold', () => {
    const answer = [
      'Here is what to watch for the rest of December:',
      '- **Groceries** is already $42 over.',
      '- **Dining out**: $18 left for two weeks.',
      '',
      'Bills still to come: **$1,240**.',
    ].join('\n');
    expect(parseMarkdown(answer)).toEqual([
      p(text('Here is what to watch for the rest of December:')),
      {
        t: 'ul',
        items: [
          { blocks: [p(strong(text('Groceries')), text(' is already $42 over.'))] },
          { blocks: [p(strong(text('Dining out')), text(': $18 left for two weeks.'))] },
        ],
      },
      p(text('Bills still to come: '), strong(text('$1,240')), text('.')),
    ]);
  });

  test('numbered lists keep their first number, and nest', () => {
    const tree = parseMarkdown(['3. Rent', '4. Power', '   - due on the 20th', '   - about $90', '5. Phone'].join('\n'));
    expect(tree).toHaveLength(1);
    const list = tree[0] as Extract<Block, { t: 'ol' }>;
    expect(list.t).toBe('ol');
    expect(list.start).toBe(3);
    expect(list.items).toHaveLength(3);
    expect(list.items[1].blocks).toEqual([
      p(text('Power')),
      { t: 'ul', items: [{ blocks: [p(text('due on the 20th'))] }, { blocks: [p(text('about $90'))] }] },
    ]);
  });

  test('lists with blank lines between items, and wrapped item text', () => {
    const tree = parseMarkdown(['* one', '', '* two', 'still two', '', 'After.'].join('\n'));
    expect(tree).toEqual([
      { t: 'ul', items: [{ blocks: [p(text('one'))] }, { blocks: [p(text('two'), { t: 'br' }, text('still two'))] }] },
      p(text('After.')),
    ]);
  });

  test('headings, quotes, rules and code blocks', () => {
    const tree = parseMarkdown(['## This month', '> Payee notes say hi', '---', '```', 'a *b* c', '```'].join('\n'));
    expect(tree).toEqual([
      { t: 'h', level: 2, c: [text('This month')] },
      { t: 'quote', blocks: [p(text('Payee notes say hi'))] },
      { t: 'hr' },
      { t: 'code', v: 'a *b* c' },
    ]);
  });

  test('tables', () => {
    const tree = parseMarkdown(['| Category | Left |', '|---|--:|', '| **Food** | $12 |', '| Fun | -$4 |'].join('\n'));
    expect(tree).toEqual([
      {
        t: 'table',
        align: [null, 'right'],
        head: [[text('Category')], [text('Left')]],
        rows: [
          [[strong(text('Food'))], [text('$12')]],
          [[text('Fun')], [text('-$4')]],
        ],
      },
    ]);
  });

  test('plain text stays one paragraph per block of lines', () => {
    expect(parseMarkdown('Done.')).toEqual([p(text('Done.'))]);
    expect(parseMarkdown('a\nb\n\nc')).toEqual([p(text('a'), { t: 'br' }, text('b')), p(text('c'))]);
    expect(parseMarkdown('')).toEqual([]);
  });
});

test('steps show once each, with how many times', () => {
  expect(
    stepList(['Looked at bills due in the next 30 days', 'Looked through transactions', 'Looked at bills due in the next 30 days', 'Looked through transactions', 'Looked at rules']),
  ).toEqual([
    { label: 'Looked at bills due in the next 30 days', count: 2 },
    { label: 'Looked through transactions', count: 2 },
    { label: 'Looked at rules', count: 1 },
  ]);
});
