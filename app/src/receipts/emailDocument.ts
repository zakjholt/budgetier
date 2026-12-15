// Turns an email into a page for a sandboxed frame. The frame can't run
// scripts, and the page's own security policy stops it loading anything from
// the web (pictures, fonts, styles) until the reader asks for pictures,
// because receipt emails often carry trackers.
import type { EmailPreview } from './gmail';

const DROP = 'script, iframe, frame, frameset, object, embed, applet, form, base, link, meta, noscript, audio, video, source, track';

export type EmailDocument = { html: string; remoteImages: boolean };

function escape(text: string) {
  return text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function policy(showImages: boolean) {
  const web = showImages ? ' https: http:' : '';
  return [
    "default-src 'none'",
    `img-src data: cid:${web}`,
    `style-src 'unsafe-inline'${web}`,
    `font-src data:${web}`,
  ].join('; ');
}

const REMOTE = /url\(\s*['"]?\s*(https?:)?\/\//i;

export function emailDocument(email: Pick<EmailPreview, 'html' | 'text'>, showImages: boolean): EmailDocument {
  let body: string;
  let styles = '';
  let remoteImages = false;
  if (email.html) {
    const doc = new DOMParser().parseFromString(email.html, 'text/html');
    doc.querySelectorAll(DROP).forEach(el => el.remove());
    for (const el of Array.from(doc.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') el.removeAttribute(attr.name);
        else if ((name === 'href' || name === 'src' || name === 'background' || name === 'xlink:href') && /^\s*(javascript|vbscript|data:text)/i.test(attr.value)) {
          el.removeAttribute(attr.name);
        } else if (name === 'style' && REMOTE.test(attr.value)) remoteImages = true;
      }
      if (/^(img|image)$/i.test(el.tagName) && /^\s*(https?:)?\/\//i.test(el.getAttribute('src') ?? el.getAttribute('href') ?? '')) remoteImages = true;
      if (/^\s*(https?:)?\/\//i.test(el.getAttribute('background') ?? '')) remoteImages = true;
    }
    for (const style of Array.from(doc.querySelectorAll('style'))) {
      if (REMOTE.test(style.textContent ?? '')) remoteImages = true;
      styles += style.outerHTML;
      style.remove();
    }
    body = doc.body.innerHTML;
  } else {
    body = `<pre class="plain">${escape(email.text)}</pre>`;
  }
  const html = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy(showImages)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
html, body { margin: 0; background: #fff; color: #1b1b1b; }
body { padding: 12px; font: 15px/1.45 -apple-system, system-ui, Roboto, sans-serif; overflow-wrap: anywhere; }
img { max-width: 100%; height: auto; }
pre.plain { margin: 0; white-space: pre-wrap; font: inherit; }
</style>${styles}</head><body>${body}</body></html>`;
  return { html, remoteImages };
}

/** Where a tapped link in an email may go. */
export function safeLink(href: string | null) {
  if (!href) return null;
  try {
    const url = new URL(href);
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:' ? url.href : null;
  } catch {
    return null;
  }
}
