// The Ask sheet: opened from any screen with the Ask button, it knows what
// that screen shows. Suggestions it makes wait for the Review screen.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Sheet } from '../ui/Sheet';
import { Icon } from '../ui/icons';
import { Button, Chip, IconButton, Spinner } from '../ui/kit';

import { stepList } from './agent';
import { useAssistant } from './AssistantProvider';
import { Markdown } from './Markdown';
import { ensureModel } from './models';
import { isConnected, subscribeConnection } from './openrouter';
import { useAssistantSettings } from './settings';
import { skillHints, skillsFor, type Skill, type SkillHints } from './skills';
import type { BudgetType, ScreenContext } from './tools';

/**
 * What a skill could help with on this screen (uncategorized transactions,
 * overspending, the turn of the month, receipts waiting). Local queries only.
 */
function useSkillHints(screen: ScreenContext, budgetType: BudgetType, enabled: boolean) {
  const [hints, setHints] = useState<SkillHints>({});
  const key = JSON.stringify(screen);
  useEffect(() => {
    if (!enabled) {
      setHints({});
      return;
    }
    let cancelled = false;
    skillHints(JSON.parse(key) as ScreenContext, budgetType)
      .then(h => !cancelled && setHints(h))
      .catch(() => !cancelled && setHints({}));
    return () => {
      cancelled = true;
    };
  }, [key, budgetType, enabled]);
  return hints;
}

function skillChipLabel(skill: Skill, hints: SkillHints, t: TFunction) {
  const count = hints[skill.id]?.count;
  switch (skill.id) {
    case 'categorize':
      return count ? t('Categorize {{count}} new transactions', { count }) : t('Categorize new transactions');
    case 'cover-overspending':
      return count ? t('Cover {{count}} overspent categories', { count }) : t('Cover overspending');
    case 'spending-questions':
      return t('Explain my spending');
    case 'month-end':
      return t('Wrap up the month');
    case 'match-receipts':
      return count ? t('Match {{count}} unmatched receipts', { count }) : t('Match unmatched receipts');
    case 'find-bills':
      return count === 1 ? t('Turn 1 repeating charge into a bill') : count ? t('Turn {{count}} repeating charges into bills', { count }) : t('Find bills');
    case 'bill-checkup':
      return t('Check my bills');
    case 'fill-from-goals':
      return t('Fill from goals');
    case 'tune-goals':
      return t('Tune my goals');
    case 'rules-from-patterns':
      return t('Suggest rules');
    case 'unusual-charges':
      return t('Spot unusual charges');
  }
}

/** The Ask button for a screen's header. Hidden when turned off in Settings. */
export function AskButton({ screen }: { screen: ScreenContext }) {
  const { t } = useTranslation();
  const assistant = useAssistant();
  const settings = useAssistantSettings();
  const connected = useConnected();
  const hints = useSkillHints(screen, assistant?.budgetType ?? 'envelope', !!assistant && settings.showButton && connected === true && !!settings.model);
  if (!assistant || !settings.showButton) return null;
  const waiting = assistant.proposals.length;
  const helpful = Object.keys(hints).some(id => id !== 'month-end' || screen.kind === 'budget');
  return (
    <span className="s-ask-wrap">
      <IconButton icon="ask" label={t('Ask')} onClick={() => assistant.openAsk(screen)} data-testid="ask-button" />
      {waiting > 0 ? (
        <span className="s-ask-dot" aria-hidden />
      ) : (
        helpful && <span className="s-ask-dot s-ask-dot-hint" aria-hidden data-testid="ask-hint" />
      )}
    </span>
  );
}

function suggestions(screen: ScreenContext, t: (s: string) => string) {
  switch (screen.kind) {
    case 'budget':
      return [t('Why am I over this month?'), t('How does this month compare to last?')];
    case 'category':
      return [t('What did I spend on this?'), t('Is this budget realistic?'), t('Anything miscategorized here?')];
    case 'account':
      return [t('Anything unusual here?'), t('What are my biggest expenses?')];
    case 'transaction':
      return [t('Categorize this like similar ones'), t('Have I paid this before?')];
    case 'receipts':
      return [t('Why didn’t these receipts match?'), t('Hide any duplicates or non-charges')];
    case 'bills':
      return [t('What do my bills cost a month?'), t('Which bills are due before payday?')];
    default:
      return [t('How am I doing this month?'), t('What bills are coming up?')];
  }
}

export function useConnected() {
  const [connected, setConnected] = useState<boolean | null>(null);
  const version = useSyncExternalStore(subscribeConnection, () => connectionVersion, () => connectionVersion);
  useEffect(() => {
    let cancelled = false;
    void isConnected()
      .then(v => !cancelled && setConnected(v))
      .catch(() => !cancelled && setConnected(false));
    return () => {
      cancelled = true;
    };
  }, [version]);
  return connected;
}
let connectionVersion = 0;
subscribeConnection(() => {
  connectionVersion++;
});

export function AskSheet() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const assistant = useAssistant();
  const settings = useAssistantSettings();
  const connected = useConnected();
  const hints = useSkillHints(assistant?.screen ?? { kind: 'general' }, assistant?.budgetType ?? 'envelope', !!assistant?.open && connected === true);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  // Connected with no model yet: start with the recommended one. Only when
  // that fails does the sheet ask the person to pick.
  const [choosing, setChoosing] = useState<'idle' | 'busy' | 'failed'>('idle');
  const needsModel = !!assistant?.open && connected === true && !settings.model;
  useEffect(() => {
    if (!needsModel) return;
    let cancelled = false;
    setChoosing('busy');
    ensureModel()
      .then(model => !cancelled && setChoosing(model ? 'idle' : 'failed'))
      .catch(() => !cancelled && setChoosing('failed'));
    return () => {
      cancelled = true;
    };
  }, [needsModel]);

  const itemCount = assistant?.items.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [itemCount, assistant?.activity]);

  if (!assistant?.open) return null;
  const { screen, items, busy, activity, proposals } = assistant;

  const send = (question: string, skillId?: string) => {
    setText('');
    void assistant.ask(question, skillId);
  };
  // Skills the app noticed work for come first.
  const skills = skillsFor(screen).sort((a, b) => Number(!!hints[b.id]) - Number(!!hints[a.id]));
  const goTo = (path: string) => {
    assistant.closeAsk();
    navigate(path);
  };

  return (
    <Sheet title={t('Ask')} onClose={assistant.closeAsk} testId="ask-sheet">
      <div className="s-ask">
        <div className="s-ask-top">
          <ContextChip screen={screen} />
          {items.length > 0 && (
            <button type="button" className="s-plain-button s-hint" onClick={assistant.newChat} data-testid="ask-new">
              {t('New chat')}
            </button>
          )}
        </div>

        {connected === false ? (
          <div className="s-ask-empty">
            <p>{t('Connect your OpenRouter account to ask questions about your budget: sign in with OpenRouter, or paste an API key. You choose the model and a monthly spending limit.')}</p>
            <Button variant="primary" onClick={() => goTo('/preferences/assistant')} data-testid="ask-connect">
              {t('Set up the assistant')}
            </Button>
          </div>
        ) : connected && !settings.model && choosing !== 'failed' ? (
          <div className="s-ask-empty" data-testid="ask-choosing-model">
            <Spinner />
          </div>
        ) : connected && !settings.model ? (
          <div className="s-ask-empty">
            <p>{t('Pick a model to use first.')}</p>
            <Button variant="primary" onClick={() => goTo('/preferences/assistant')}>
              {t('Pick a model')}
            </Button>
          </div>
        ) : (
          <>
            <div className="s-ask-log" data-testid="ask-log">
              {items.length === 0 && (
                <p className="s-hint s-ask-intro">
                  {t('I can look through your budget and suggest changes. Nothing changes until you approve it.')}
                </p>
              )}
              {items.map(item => (
                <div key={item.id} className={`s-ask-msg s-ask-${item.role}${item.error ? ' s-ask-error' : ''}`} data-testid={`ask-${item.role}`}>
                  {item.activities && item.activities.length > 0 && (
                    <div className="s-ask-steps">
                      {stepList(item.activities).map(step => (
                        <span key={step.label} data-testid="ask-step">
                          <Icon name="check" size={12} />{' '}
                          {step.count > 1 ? t('{{step}} ({{count}} times)', { step: step.label, count: step.count }) : step.label}
                        </span>
                      ))}
                    </div>
                  )}
                  {item.role === 'assistant' ? (
                    <Markdown text={item.text} className="s-ask-text" testId="ask-answer" />
                  ) : (
                    <div className="s-ask-text">{item.text}</div>
                  )}
                </div>
              ))}
              {busy && (
                <div className="s-ask-msg s-ask-assistant s-ask-working" data-testid="ask-working">
                  <Spinner size={14} /> <span>{activity ?? t('Thinking…')}</span>
                  <button type="button" className="s-plain-button s-hint" onClick={assistant.stop}>
                    {t('Stop')}
                  </button>
                </div>
              )}
              <div ref={end} />
            </div>

            {proposals.length > 0 && !busy && (
              <button type="button" className="s-ask-review" onClick={() => goTo('/assistant/review')} data-testid="ask-review">
                <span>
                  {proposals.length === 1 ? t('1 change ready') : t('{{count}} changes ready', { count: proposals.length })}
                </span>
                <span className="s-ask-review-go">
                  {t('Review')} <Icon name="chevronRight" size={14} />
                </span>
              </button>
            )}

            {items.length === 0 && (
              <div className="s-ask-suggest">
                {skills.map(skill => (
                  <Chip key={skill.id} icon={skill.icon} active={!!hints[skill.id]} onClick={() => send(skillChipLabel(skill, hints, t), skill.id)}>
                    <span data-testid={`ask-skill-${skill.id}`}>{skillChipLabel(skill, hints, t)}</span>
                  </Chip>
                ))}
                {suggestions(screen, t).map(s => (
                  <Chip key={s} onClick={() => send(s)}>
                    {s}
                  </Chip>
                ))}
              </div>
            )}

            <form
              className="s-ask-input"
              onSubmit={e => {
                e.preventDefault();
                send(text);
              }}
            >
              <input
                className="s-input"
                value={text}
                onChange={e => setText(e.target.value)}
                placeholder={t('Ask about your budget')}
                aria-label={t('Question')}
                enterKeyHint="send"
                data-testid="ask-input"
              />
              <IconButton icon="arrowUp" label={t('Send')} type="submit" disabled={busy || !text.trim()} data-testid="ask-send" />
            </form>
            {assistant.costUsd > 0 && (
              <p className="s-hint s-ask-cost">{t('This chat: ${{cost}}', { cost: assistant.costUsd.toFixed(assistant.costUsd < 0.01 ? 4 : 2) })}</p>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

function ContextChip({ screen }: { screen: ScreenContext }) {
  const { t } = useTranslation();
  const label = screen.label
    ? screen.label
    : screen.kind === 'budget'
      ? t('This month’s budget')
      : screen.kind === 'category'
        ? t('This category')
        : screen.kind === 'account'
          ? t('This account')
          : screen.kind === 'transaction'
            ? t('This transaction')
            : screen.kind === 'receipts'
              ? t('Your receipts')
              : screen.kind === 'bills'
                ? t('Your bills')
                : t('Your budget');
  return (
    <span className="s-ask-context" data-testid="ask-context">
      <Icon name="eye" size={12} /> {label}
    </span>
  );
}
