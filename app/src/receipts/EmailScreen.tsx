// A receipt email, read inside the app. The email sits in a sandboxed frame
// that can't run scripts; links open in the browser, and pictures stay off
// until the reader taps Show images.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { Button, Empty, Header, Loading, Screen } from '../ui/kit';

import { emailDocument, safeLink } from './emailDocument';
import { Gmail, NeedsSignIn, type EmailPreview } from './gmail';
import { gmailLink } from './parse';

function open(url: string) {
  window.open(url, '_blank', 'noopener');
}

export function EmailScreen() {
  const { t, i18n } = useTranslation();
  const { messageId = '' } = useParams();
  const [email, setEmail] = useState<EmailPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showImages, setShowImages] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    let live = true;
    setProblem(null);
    new Gmail(true)
      .preview(messageId)
      .then(found => live && setEmail(found))
      .catch(e => {
        if (!live) return;
        setProblem(
          e instanceof NeedsSignIn
            ? t('Gmail needs you to sign in again before this email can be shown.')
            : t('This email couldn’t be loaded: {{message}}', { message: e instanceof Error ? e.message : String(e) }),
        );
      });
    return () => {
      live = false;
    };
  }, [messageId, attempt, t]);

  const doc = useMemo(() => (email ? emailDocument(email, showImages) : null), [email, showImages]);

  // Links open in the browser, and the frame grows to fit the email, scaling
  // a wide email down to the screen's width.
  const fit = useCallback(() => {
    const inner = frame.current?.contentDocument;
    if (!frame.current || !inner?.body) return;
    inner.querySelectorAll('a').forEach(a => {
      a.onclick = event => {
        event.preventDefault();
        const href = safeLink(a.getAttribute('href'));
        if (href) open(href);
      };
    });
    const body = inner.body;
    body.style.zoom = '';
    const width = frame.current.clientWidth;
    const wide = inner.documentElement.scrollWidth;
    if (width && wide > width) body.style.zoom = String(width / wide);
    frame.current.style.height = `${Math.max(inner.documentElement.scrollHeight, 120)}px`;
  }, []);

  const gmail = (
    <Button icon="mail" onClick={() => open(gmailLink(messageId))} data-testid="open-in-gmail">
      {t('Open in Gmail')}
    </Button>
  );

  return (
    <Screen testId="email-screen" header={<Header back title={t('Email')} />}>
      {problem ? (
        <Empty icon="mail" title={problem}>
          <div className="s-email-actions">
            <Button variant="primary" onClick={() => setAttempt(n => n + 1)}>
              {t('Try again')}
            </Button>
            {gmail}
          </div>
        </Empty>
      ) : !email || !doc ? (
        <Loading text={t('Loading the email…')} />
      ) : (
        <div className="s-email">
          <div className="s-email-head">
            <p className="s-email-subject" data-testid="email-subject">{email.subject || t('(no subject)')}</p>
            <p className="s-email-meta">{email.from}</p>
            <p className="s-email-meta">{new Date(email.date).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}</p>
          </div>
          <div className="s-email-actions">
            {doc.remoteImages && !showImages && (
              <Button icon="eye" onClick={() => setShowImages(true)} data-testid="show-images">
                {t('Show images')}
              </Button>
            )}
            {gmail}
          </div>
          <iframe
            ref={frame}
            className="s-email-frame"
            title={t('Email')}
            sandbox="allow-same-origin"
            referrerPolicy="no-referrer"
            srcDoc={doc.html}
            onLoad={fit}
            data-testid="email-frame"
          />
        </div>
      )}
    </Screen>
  );
}
