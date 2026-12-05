import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, type Account } from '../lib/api';
import { money } from '../lib/format';

export function AccountsPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['accounts'], queryFn: () => api.get<Account[]>('/api/accounts') });
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<{ email: string; name: string }>('/api/me') });
  const onBudget = (data ?? []).filter((a) => !a.offbudget);
  const tracking = (data ?? []).filter((a) => a.offbudget);

  const signOut = async () => {
    await api.post('/api/auth/signout');
    location.assign('/signin');
  };

  const section = (title: string, list: Account[]) =>
    list.length > 0 && (
      <section>
        <h2 className="label" style={{ paddingBottom: 4 }}>
          {title}
        </h2>
        <div className="list">
          {list.map((a) => (
            <div key={a.id} className="list-row">
              <div className="body">
                <span className="title">{a.name}</span>
              </div>
              <span className={`amount ${a.balance < 0 ? '' : 'in'}`} style={{ color: a.balance < 0 ? 'var(--over)' : undefined }}>
                {money(a.balance)}
              </span>
            </div>
          ))}
        </div>
      </section>
    );

  return (
    <>
      <h1>Accounts</h1>
      {error && <p className="error">Couldn’t load accounts: {(error as Error).message}</p>}
      {isLoading && <p className="empty">Loading accounts…</p>}
      {section('In the budget', onBudget)}
      {section('Tracking only', tracking)}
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
