import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { api, type Account } from '../lib/api';
import { money } from '../lib/format';
import { THEMES, useTheme } from '../lib/theme';

export function AccountsPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/api/accounts') });
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<{ email: string; name: string }>('/api/me') });
  const onBudget = (data ?? []).filter((a) => !a.offbudget);
  const tracking = (data ?? []).filter((a) => a.offbudget);

  const [theme, setTheme] = useTheme();

  const signOut = async () => {
    await api.post('/api/auth/signout');
    location.assign('/signin');
  };

  const section = (title: string, list: Account[], linkToActivity: boolean) => {
    if (list.length === 0) return null;
    const total = list.reduce((sum, a) => sum + a.balance, 0);
    return (
      <section>
        <div className="spread" style={{ paddingBottom: 4 }}>
          <h2 className="label">{title}</h2>
          <span className="label" style={{ letterSpacing: 0, color: total < 0 ? 'var(--over)' : undefined }}>
            {money(total)}
          </span>
        </div>
        <div className="list">
          {list.map((a) =>
            linkToActivity ? (
              <Link key={a.id} to={`/activity?account=${encodeURIComponent(a.id)}`} className="list-row clickable" style={{ textDecoration: 'none' }}>
                <div className="body">
                  <span className="title">{a.name}</span>
                </div>
                <span className={`amount ${a.balance < 0 ? '' : 'in'}`} style={{ color: a.balance < 0 ? 'var(--over)' : undefined }}>
                  {money(a.balance)}
                </span>
                <Icon name="right" size={14} />
              </Link>
            ) : (
              <div key={a.id} className="list-row">
                <div className="body">
                  <span className="title">{a.name}</span>
                </div>
                <span className={`amount ${a.balance < 0 ? '' : 'in'}`} style={{ color: a.balance < 0 ? 'var(--over)' : undefined }}>
                  {money(a.balance)}
                </span>
              </div>
            ),
          )}
        </div>
      </section>
    );
  };

  return (
    <>
      <h1>Accounts</h1>
      {error && <p className="error">Couldn’t load accounts: {(error as Error).message}</p>}
      {isLoading && <p className="empty">Loading accounts…</p>}
      {section('In the budget', onBudget, true)}
      {section('Tracking only', tracking, false)}
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <h2 className="label">Look</h2>
        <div className="theme-options" role="group" aria-label="Theme">
          {THEMES.map((t) => (
            <button key={t.id} className="theme-option" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
              <span className="swatch" style={{ background: t.bg, border: `2px solid ${t.ink}` }} aria-hidden="true">
                {t.swatch.map((c, i) => (
                  <span key={c} style={{ background: c, height: 18 + i * 9, border: `2px solid ${t.ink}` }} />
                ))}
              </span>
              <strong>{t.name}</strong>
              <span className="eyebrow">{t.description}</span>
            </button>
          ))}
        </div>
        <span className="eyebrow">Saved on this device.</span>
      </section>
      <Link className="btn" to="/manage">
        Manage jars and groups
      </Link>
      {me.data && (
        <div className="spread card">
          <span>
            Signed in as <strong>{me.data.name}</strong>
            <br />
            <span className="eyebrow">{me.data.email}</span>
          </span>
          <button className="btn small" onClick={signOut}>
            Sign out
          </button>
        </div>
      )}
    </>
  );
}
