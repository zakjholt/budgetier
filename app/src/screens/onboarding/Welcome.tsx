// The first screen of a new install: three equal ways to start. A budget on
// this phone opens straight away; a server goes on to its address; the demo
// opens a sample budget.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Icon, type IconName } from '../../ui/icons';
import { Spinner } from '../../ui/kit';

import { Brand, ServerExplainer, useStartDemo, useStartLocal } from './ServerSetup';

function Door({
  icon,
  title,
  text,
  busy,
  disabled,
  onClick,
  testId,
}: {
  icon: IconName;
  title: string;
  text: string;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <button type="button" className="s-door" onClick={onClick} disabled={disabled} aria-busy={busy || undefined} data-testid={testId}>
      <span className="s-door-icon">
        <Icon name={icon} size={20} />
      </span>
      <span className="s-door-text">
        <span className="s-door-title">{title}</span>
        <span className="s-door-sub">{text}</span>
      </span>
      <span className="s-door-go">{busy ? <Spinner size={16} /> : <Icon name="chevronRight" size={16} />}</span>
    </button>
  );
}

export function Welcome({ onServer, onLocalStarted }: { onServer: () => void; onLocalStarted: () => void }) {
  const { t } = useTranslation();
  const startLocal = useStartLocal();
  const startDemo = useStartDemo();
  const [busy, setBusy] = useState<null | 'local' | 'demo'>(null);
  const [explain, setExplain] = useState(false);

  async function onLocal() {
    setBusy('local');
    // Tell the budget list to make a budget before it shows, so this opens
    // straight into a new budget.
    onLocalStarted();
    await startLocal();
  }

  async function onDemo() {
    setBusy('demo');
    await startDemo();
  }

  return (
    <div className="s-onboard" data-testid="welcome">
      <Brand />
      <h2>{t('Where should your budget live?')}</h2>
      <p>{t('Pick one to start.')}</p>
      <div className="s-stack">
        <Door
          icon="device"
          title={t('On this phone')}
          text={t('Start now, nothing to set up. Your budget stays on this phone and isn’t backed up anywhere else.')}
          busy={busy === 'local'}
          disabled={busy != null}
          onClick={() => void onLocal()}
          testId="start-local"
        />
        <Door
          icon="server"
          title={t('On my Actual server')}
          text={t('Stays in sync with desktop Actual and your other devices. You’ll need your server’s address.')}
          disabled={busy != null}
          onClick={onServer}
          testId="start-server"
        />
        <Door
          icon="eye"
          title={t('Try the demo')}
          text={t('A sample budget with a few months of spending to explore. It stays apart from your own budgets.')}
          busy={busy === 'demo'}
          disabled={busy != null}
          onClick={() => void onDemo()}
          testId="start-demo"
        />
      </div>
      <div className="s-spacer" />
      <ServerExplainer open={explain} onToggle={() => setExplain(o => !o)} />
    </div>
  );
}
