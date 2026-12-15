// The page an email is shown in: scripts and handlers removed, nothing loaded
// from the web until pictures are asked for, and only web and mail links kept.
import { emailDocument, safeLink } from '../src/receipts/emailDocument';

const tracked = `
  <style>.hero { background: url("https://t.example.com/bg.png") }</style>
  <p onclick="steal()">Order Total <b>$54.17</b></p>
  <script>steal()</script>
  <img src="https://t.example.com/open.gif" onerror="steal()">
  <iframe src="https://example.com"></iframe>
  <a href="javascript:steal()">bad</a>
  <a href="https://www.example.com/orders/1">Your orders</a>`;

test('strips scripts and handlers, and blocks pictures until asked', () => {
  const { html, remoteImages } = emailDocument({ html: tracked, text: '' }, false);
  expect(remoteImages).toBe(true);
  expect(html).toContain('Order Total');
  expect(html).not.toMatch(/<script|onclick|onerror|<iframe|javascript:/i);
  expect(html).toContain('href="https://www.example.com/orders/1"');
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
  expect(policy).toContain("default-src 'none'");
  expect(policy).toContain('img-src data: cid:;');
  expect(policy).not.toContain('https:');
});

test('lets pictures load once the reader asks', () => {
  const { html } = emailDocument({ html: tracked, text: '' }, true);
  const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
  expect(policy).toContain('img-src data: cid: https: http:');
  expect(policy).not.toContain('script-src');
});

test('shows a plain text email as text, and says when there are no pictures', () => {
  const { html, remoteImages } = emailDocument({ html: null, text: 'Total <$12.50>' }, false);
  expect(remoteImages).toBe(false);
  expect(html).toContain('<pre class="plain">Total &lt;$12.50&gt;</pre>');
});

test('opens only web and mail links', () => {
  expect(safeLink('https://example.com/a')).toBe('https://example.com/a');
  expect(safeLink('mailto:help@example.com')).toBe('mailto:help@example.com');
  expect(safeLink('javascript:alert(1)')).toBeNull();
  expect(safeLink('/relative')).toBeNull();
  expect(safeLink(null)).toBeNull();
});
