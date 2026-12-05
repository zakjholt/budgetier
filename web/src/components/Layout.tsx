import { NavLink, Outlet } from 'react-router-dom';
import { Icon } from './Icon';

export function Layout() {
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : '');
  return (
    <div className="shell">
      <nav className="nav" aria-label="Primary">
        <span className="brand">Budgetier</span>
        <NavLink to="/" end className={cls}>
          <Icon name="jar" />
          Jars
        </NavLink>
        <NavLink to="/activity" className={cls}>
          <Icon name="list" />
          Activity
        </NavLink>
        <NavLink to="/add" className={({ isActive }) => `add ${isActive ? 'active' : ''}`} aria-label="Add a purchase">
          <Icon name="plus" size={24} />
          <span className="add-label">Add a purchase</span>
        </NavLink>
        <NavLink to="/receipts" className={cls}>
          <Icon name="receipt" />
          Receipts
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
