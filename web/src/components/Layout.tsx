import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet } from 'react-router-dom';
import { api, type Receipt, type Txn } from '../lib/api';
import { useOpenSuggestions } from '../lib/manage';
import { Icon } from './Icon';

function Badge({ count, warm = false, label }: { count: number; warm?: boolean; label: string }) {
  if (count <= 0) return null;
  return (
    <span className={`nav-badge ${warm ? 'warm' : ''}`} aria-label={label}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

export function Layout() {
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : '');
  const txnsQ = useQuery({
    queryKey: ['transactions', 45],
    queryFn: () => api.get<Txn[]>('/api/transactions?days=45'),
    staleTime: 30_000,
  });
  const receiptsQ = useQuery({
    queryKey: ['receipts'],
    queryFn: () => api.get<Receipt[]>('/api/receipts'),
    staleTime: 60_000,
  });
  const suggestionsQ = useOpenSuggestions();

  const uncatCount = (Array.isArray(txnsQ.data) ? txnsQ.data : []).filter((t) => !t.categoryId && !t.isSplit && !t.isTransfer).length;
  const receiptCount = (Array.isArray(receiptsQ.data) ? receiptsQ.data : []).filter((r) => r.status === 'matched' || r.status === 'review').length;
  const suggestionCount = Array.isArray(suggestionsQ.data) ? suggestionsQ.data.length : 0;

  return (
    <div className="shell">
      <nav className="nav" aria-label="Primary">
        <span className="brand">Budgetier</span>
        <NavLink to="/" end className={cls}>
          <Icon name="jar" />
          Jars
          <Badge count={suggestionCount} warm label={`${suggestionCount} suggestions waiting`} />
        </NavLink>
        <NavLink to="/activity" className={cls}>
          <Icon name="list" />
          Activity
          <Badge count={uncatCount} label={`${uncatCount} needing a jar`} />
        </NavLink>
        <NavLink to="/add" className={({ isActive }) => `add ${isActive ? 'active' : ''}`} aria-label="Add a purchase">
          <Icon name="plus" size={24} />
          <span className="add-label">Add a purchase</span>
        </NavLink>
        <NavLink to="/receipts" className={cls}>
          <Icon name="receipt" />
          Receipts
          <Badge count={receiptCount} label={`${receiptCount} receipts need attention`} />
        </NavLink>
        <NavLink to="/accounts" className={cls}>
          <Icon name="card" />
          Accounts
        </NavLink>
      </nav>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
