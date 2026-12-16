// Draws an assistant answer from parseMarkdown.ts's tree. Everything is React
// text, so nothing in an answer runs as HTML; colours come from the theme.
import { Fragment, useMemo, type ReactNode } from 'react';

import { parseMarkdown, type Block, type Inline } from './parseMarkdown';

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((n, i) => {
    switch (n.t) {
      case 'text':
        return <Fragment key={i}>{n.v}</Fragment>;
      case 'br':
        return <br key={i} />;
      case 'code':
        return <code key={i}>{n.v}</code>;
      case 'strong':
        return <strong key={i}>{inline(n.c)}</strong>;
      case 'em':
        return <em key={i}>{inline(n.c)}</em>;
      case 'del':
        return <del key={i}>{inline(n.c)}</del>;
    }
  });
}

function blocks(list: Block[]): ReactNode {
  return list.map((b, i) => {
    switch (b.t) {
      case 'p':
        return <p key={i}>{inline(b.c)}</p>;
      case 'h':
        return (
          <p key={i} className={`s-md-h s-md-h${Math.min(b.level, 3)}`}>
            {inline(b.c)}
          </p>
        );
      case 'ul':
        return (
          <ul key={i}>
            {b.items.map((item, k) => (
              <li key={k}>{blocks(item.blocks)}</li>
            ))}
          </ul>
        );
      case 'ol':
        return (
          <ol key={i} start={b.start}>
            {b.items.map((item, k) => (
              <li key={k}>{blocks(item.blocks)}</li>
            ))}
          </ol>
        );
      case 'code':
        return (
          <pre key={i}>
            <code>{b.v}</code>
          </pre>
        );
      case 'quote':
        return <blockquote key={i}>{blocks(b.blocks)}</blockquote>;
      case 'hr':
        return <hr key={i} />;
      case 'table':
        return (
          <div key={i} className="s-md-table">
            <table>
              <thead>
                <tr>
                  {b.head.map((cell, k) => (
                    <th key={k} style={b.align[k] ? { textAlign: b.align[k] } : undefined}>
                      {inline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, k) => (
                      <td key={k} style={b.align[k] ? { textAlign: b.align[k] } : undefined}>
                        {inline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export function Markdown({ text, className, testId }: { text: string; className?: string; testId?: string }) {
  const tree = useMemo(() => parseMarkdown(text), [text]);
  return (
    <div className={`s-md${className ? ` ${className}` : ''}`} data-testid={testId}>
      {blocks(tree)}
    </div>
  );
}
