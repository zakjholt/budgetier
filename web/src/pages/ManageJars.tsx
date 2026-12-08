import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { JarPicker } from '../components/JarPicker';
import { MiniJar } from '../components/MiniJar';
import { Sheet } from '../components/Sheet';
import { api } from '../lib/api';
import { currentMonth } from '../lib/format';
import { fillPercent } from '../lib/jars';
import { useAdminChange, useManage, useOpenSuggestions, type AdminGroup } from '../lib/manage';

const FILLS = ['var(--fill-sage)', 'var(--fill-blue)', 'var(--fill-honey)', 'var(--fill-clay)'];

function GroupOptions({ group, onClose }: { group: AdminGroup | null; onClose: () => void }) {
  const change = useAdminChange();
  const [name, setName] = useState(group?.name ?? '');
  const [deleting, setDeleting] = useState(false);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    setName(group?.name ?? '');
    setDeleting(false);
    setPicking(false);
  }, [group?.id, group?.name]);
  if (!group) return null;
  const done = { onSuccess: onClose };
  return (
    <Sheet open={!!group} onClose={onClose} label={`${group.name} group options`}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingBottom: 8 }}>
        <h2 style={{ fontSize: 28 }}>{group.name}</h2>
        <label className="field">
          <span>Rename group</span>
          <div className="row">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
            <button
              className="btn primary"
              disabled={!name.trim() || name.trim() === group.name || change.isPending}
              onClick={() => change.mutate({ run: () => api.patch(`/api/groups/${group.id}`, { name: name.trim() }), message: `Renamed to ${name.trim()}.` }, done)}
            >
              Save
            </button>
          </div>
        </label>
        <button
          className="btn"
          onClick={() =>
            change.mutate({ run: () => api.patch(`/api/groups/${group.id}`, { hidden: !group.hidden }), message: group.hidden ? `${group.name} is showing again.` : `${group.name} is hidden.` }, done)
          }
        >
          {group.hidden ? 'Show this group' : 'Hide this group'}
        </button>
        {!deleting ? (
          <button className="btn" style={{ border: 'none', color: 'var(--over)' }} onClick={() => setDeleting(true)}>
            Delete group…
          </button>
        ) : group.jars.length === 0 ? (
          <button
            className="btn"
            style={{ background: 'var(--over)', borderColor: 'var(--over)', color: 'var(--on-danger)' }}
            onClick={() => change.mutate({ run: () => api.del(`/api/groups/${group.id}`), message: `Deleted ${group.name}.` }, done)}
          >
            Delete the empty {group.name} group
          </button>
        ) : (
          <div className="card" style={{ borderColor: 'var(--over)', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span>
              {group.name} has {group.jars.length} jar{group.jars.length > 1 ? 's' : ''}. Their purchases and money need a new home.
            </span>
            <button className="btn" style={{ background: 'var(--over)', borderColor: 'var(--over)', color: 'var(--on-danger)' }} onClick={() => setPicking(true)}>
              Choose a jar, then delete
            </button>
          </div>
        )}
        <JarPicker
          open={picking}
          onClose={() => setPicking(false)}
          onPick={(j) => {
            setPicking(false);
            if (group.jars.some((x) => x.id === j.id)) return;
            change.mutate({ run: () => api.del(`/api/groups/${group.id}`, { moveTo: j.id }), message: `Deleted ${group.name}; everything moved to ${j.name}.` }, done);
          }}
          title={`Move ${group.name}’s jars into…`}
          subtitle="Pick a jar outside this group"
          amount={0}
          month={currentMonth()}
          excludeIds={group.jars.map((j) => j.id)}
        />
      </div>
    </Sheet>
  );
}

export function ManageJarsPage() {
  const { data, isLoading, error } = useManage();
  const suggestions = useOpenSuggestions();
  const change = useAdminChange();
  const [adding, setAdding] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [newGroup, setNewGroup] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [options, setOptions] = useState<AdminGroup | null>(null);
  const hiddenCount = (data ?? []).reduce((a, g) => a + (g.hidden ? g.jars.length : g.jars.filter((j) => j.hidden).length), 0);
  const open = suggestions.data?.length ?? 0;

  const addJar = (groupId: string) =>
    change.mutate(
      { run: () => api.post('/api/jars', { name: draft.trim(), groupId }), message: `Added ${draft.trim()}.` },
      { onSuccess: () => { setAdding(null); setDraft(''); } },
    );

  return (
    <>
      <div className="row">
        <Link className="icon-btn" aria-label="Back to jars" to="/">
          <Icon name="left" size={18} />
        </Link>
        <h1 style={{ fontSize: 30 }}>Manage jars</h1>
      </div>

      {open > 0 && (
        <Link to="/suggestions" className="card warm row" style={{ textDecoration: 'none', color: 'inherit', gap: 12 }}>
          <span className="waiting-dot" style={{ width: 34, height: 34, borderRadius: 12 }} aria-hidden="true">
            {open}
          </span>
          <span style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
            <strong>Suggestions from your agent</strong>
            <span className="eyebrow">{open} waiting for you</span>
          </span>
          <Icon name="right" size={16} />
        </Link>
      )}

      {error && <p className="error">Couldn’t load jars: {(error as Error).message}</p>}
      {isLoading && <p className="empty">Loading jars…</p>}

      {data
        ?.filter((g) => showHidden || !g.hidden)
        .map((g, gi) => {
          const jars = g.jars.filter((j) => showHidden || !j.hidden);
          return (
            <section key={g.id}>
              <div className="spread" style={{ minHeight: 40 }}>
                <h2 className="label">
                  {g.name}
                  {g.hidden ? ' · hidden' : ''}
                </h2>
                <button className="icon-btn plain" aria-label={`Options for ${g.name} group`} onClick={() => setOptions(g)}>
                  ⋯
                </button>
              </div>
              <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                {jars.map((j, ji) => (
                  <Link key={j.id} to={`/manage/jar/${j.id}`} className="manage-row">
                    <MiniJar fillPct={fillPercent(j.balance, j.spent)} color={FILLS[(gi + ji) % FILLS.length]} over={j.balance < 0} size={20} />
                    <span className="body">
                      <span className="title">
                        {j.name}
                        {j.hidden ? ' · hidden' : ''}
                      </span>
                      <span className="sub" style={{ color: j.target.kind === 'none' ? 'var(--low)' : undefined }}>
                        {j.targetText}
                      </span>
                    </span>
                    <Icon name="right" size={14} />
                  </Link>
                ))}
                {adding === g.id ? (
                  <form
                    className="row"
                    style={{ padding: '8px 10px', borderTop: 'var(--bw-line) solid var(--line)' }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (draft.trim()) addJar(g.id);
                    }}
                  >
                    <label style={{ flex: 1 }}>
                      <span className="sr-only">New jar name</span>
                      <input className="input" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="New jar name" />
                    </label>
                    <button className="btn primary" disabled={!draft.trim() || change.isPending}>
                      Add
                    </button>
                    <button type="button" className="icon-btn plain" aria-label="Cancel adding jar" onClick={() => { setAdding(null); setDraft(''); }}>
                      <Icon name="close" size={18} />
                    </button>
                  </form>
                ) : (
                  <button className="manage-add" onClick={() => { setAdding(g.id); setDraft(''); }}>
                    + Add a jar to {g.name}
                  </button>
                )}
              </div>
            </section>
          );
        })}

      {newGroup === null ? (
        <button className="btn" style={{ borderStyle: 'dashed' }} onClick={() => setNewGroup('')}>
          + New group
        </button>
      ) : (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            change.mutate({ run: () => api.post('/api/groups', { name: newGroup.trim() }), message: `Added the ${newGroup.trim()} group.` }, { onSuccess: () => setNewGroup(null) });
          }}
        >
          <label style={{ flex: 1 }}>
            <span className="sr-only">New group name</span>
            <input className="input" autoFocus value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="New group name" />
          </label>
          <button className="btn primary" disabled={!newGroup.trim() || change.isPending}>
            Add
          </button>
          <button type="button" className="icon-btn plain" aria-label="Cancel new group" onClick={() => setNewGroup(null)}>
            <Icon name="close" size={18} />
          </button>
        </form>
      )}
      {hiddenCount > 0 && (
        <button className="btn" style={{ border: 'none', color: 'var(--muted)' }} onClick={() => setShowHidden(!showHidden)}>
          {showHidden ? 'Hide hidden jars' : `Show ${hiddenCount} hidden jar${hiddenCount > 1 ? 's' : ''}`}
        </button>
      )}

      <GroupOptions group={options} onClose={() => setOptions(null)} />
    </>
  );
}
