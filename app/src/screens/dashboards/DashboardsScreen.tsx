// Edit dashboards on the phone: add, rename, delete and reorder dashboards,
// and add, remove and reorder their widgets. Desktop Actual edits these on a
// grid; a phone shows widgets one under another, so here the order is what
// you edit. After a reorder the widgets are laid out again left to right in
// the new order, keeping each widget's size.
import { useState } from 'react';
import { Button as AriaButton, GridList } from 'react-aria-components';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router';

import type { DashboardPageEntity, DashboardWidgetEntity } from '@actual-app/core/types/models';
import { useDashboardPages, useDashboardPageWidgets } from '@actual-app/web/src/hooks/useDashboardPages';
import { useFeatureFlag } from '@actual-app/web/src/hooks/useFeatureFlag';
import { useReports } from '@actual-app/web/src/hooks/useReports';
import {
  useAddDashboardWidgetMutation,
  useCreateDashboardPageMutation,
  useDeleteDashboardPageMutation,
  useMoveDashboardPageMutation,
  useRemoveDashboardWidgetMutation,
  useRenameDashboardPageMutation,
  useUpdateDashboardWidgetsMutation,
} from '@actual-app/web/src/reports/mutations';

import { Icon } from '../../ui/icons';
import { Button, Empty, Header, IconButton, ListRow, Loading, Screen, Section } from '../../ui/kit';
import { ReorderRow, beforeId, useListDnd } from '../../ui/Reorderable';
import { ActionSheet, Sheet, type SheetAction } from '../../ui/Sheet';
import { useSyncNow } from '../../ui/useSyncNow';

type Widget = DashboardWidgetEntity;
const PAGE_TYPE = 'application/x-signal-dashboard-page';
const WIDGET_TYPE = 'application/x-signal-dashboard-widget';

// The order a phone shows widgets in (top to bottom, then left to right).
export function phoneOrder<W extends Pick<Widget, 'x' | 'y'>>(widgets: W[]) {
  return [...widgets].sort((a, b) => a.y - b.y || a.x - b.x);
}

// Lay widgets out on desktop's 12-column grid in the given order, keeping
// their sizes, the same way Actual places a new widget.
export function packLayout(widgets: Array<Pick<Widget, 'id' | 'width' | 'height'>>) {
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  return widgets.map(w => {
    if (x + w.width > 12) {
      x = 0;
      y += rowHeight;
      rowHeight = 0;
    }
    const placed = { id: w.id, width: w.width, height: w.height, x, y };
    x += w.width;
    rowHeight = Math.max(rowHeight, w.height);
    return placed;
  });
}

function useWidgetTypes() {
  const { t } = useTranslation();
  const budgetAnalysis = useFeatureFlag('budgetAnalysisReport');
  const balanceForecast = useFeatureFlag('balanceForecastReport');
  const formula = useFeatureFlag('formulaMode');
  const sankey = useFeatureFlag('sankeyReport');
  return [
    { type: 'cash-flow-card', label: t('Cash flow graph') },
    { type: 'net-worth-card', label: t('Net worth graph') },
    { type: 'crossover-card', label: t('Crossover point') },
    { type: 'age-of-money-card', label: t('Age of Money') },
    { type: 'spending-card', label: t('Spending analysis') },
    ...(budgetAnalysis ? [{ type: 'budget-analysis-card', label: t('Budget analysis') }] : []),
    ...(balanceForecast ? [{ type: 'balance-forecast-card', label: t('Balance forecast') }] : []),
    { type: 'monte-carlo-card', label: t('Monte Carlo analysis') },
    { type: 'markdown-card', label: t('Text widget') },
    { type: 'summary-card', label: t('Summary card') },
    { type: 'calendar-card', label: t('Calendar card') },
    ...(formula ? [{ type: 'formula-card', label: t('Formula card') }] : []),
    ...(sankey ? [{ type: 'sankey-card', label: t('Sankey card') }] : []),
  ] as Array<{ type: Widget['type']; label: string }>;
}

function NameSheet({
  title,
  initial,
  onSave,
  onClose,
}: {
  title: string;
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  return (
    <Sheet title={title} onClose={onClose} testId="name-sheet">
      <form
        className="s-form"
        style={{ padding: 16 }}
        onSubmit={e => {
          e.preventDefault();
          if (name.trim()) onSave(name.trim());
        }}
      >
        <input className="s-input" aria-label={t('Dashboard name')} value={name} onChange={e => setName(e.target.value)} autoFocus />
        <Button variant="primary" type="submit" disabled={!name.trim()}>
          {t('Save')}
        </Button>
      </form>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// All dashboards

export function DashboardsScreen() {
  const { t } = useTranslation();
  const syncNow = useSyncNow();
  const navigate = useNavigate();
  const { data: pages = [], isPending } = useDashboardPages();
  const createPage = useCreateDashboardPageMutation();
  const movePage = useMoveDashboardPageMutation();
  const [naming, setNaming] = useState(false);
  const { dragAndDropHooks } = useListDnd({
    type: PAGE_TYPE,
    getId: key => pages.find(p => p.id === key)?.id,
    onMove: (id, target) =>
      movePage.mutate({ id, targetId: String(target.key) === '__end__' ? null : beforeId(pages, target) }),
  });
  const header = <Header back backLabel={t('Reports')} title={t('Dashboards')} right={<IconButton icon="plus" label={t('New dashboard')} onClick={() => setNaming(true)} />} />;
  if (isPending) return <Screen header={header}><Loading /></Screen>;
  return (
    <Screen onRefresh={syncNow} header={header} testId="dashboards">
      <p className="s-hint" style={{ padding: '12px 16px 0' }}>{t('Tap a dashboard to edit it. Press and hold to change the order.')}</p>
      <Section>
        <GridList
          aria-label={t('Dashboards')}
          items={pages}
          dragAndDropHooks={dragAndDropHooks}
          className="s-reorder-list"
          onAction={key => navigate(`/dashboards/${String(key)}`)}
        >
          {(page: DashboardPageEntity) => <ReorderRow id={page.id} name={page.name} testId={`dashboard-${page.name}`} />}
        </GridList>
      </Section>
      {naming && (
        <NameSheet
          title={t('New dashboard')}
          initial={t('New dashboard')}
          onClose={() => setNaming(false)}
          onSave={name => {
            setNaming(false);
            createPage.mutate(
              { name },
              { onSuccess: (id: unknown) => typeof id === 'string' && navigate(`/dashboards/${id}`) },
            );
          }}
        />
      )}
    </Screen>
  );
}

// ---------------------------------------------------------------------------
// One dashboard

export function DashboardEditScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { id } = useParams();
  const { data: pages = [] } = useDashboardPages();
  const page = pages.find(p => p.id === id);
  const { data: widgets = [], isPending } = useDashboardPageWidgets(id);
  const { data: customReports = [] } = useReports();
  const types = useWidgetTypes();
  const addWidget = useAddDashboardWidgetMutation();
  const removeWidget = useRemoveDashboardWidgetMutation();
  const updateWidgets = useUpdateDashboardWidgetsMutation();
  const renamePage = useRenameDashboardPageMutation();
  const deletePage = useDeleteDashboardPageMutation();
  const [sheet, setSheet] = useState<null | 'add' | 'rename' | 'delete'>(null);

  const ordered = phoneOrder(widgets);
  const reportName = (reportId: string) => customReports.find(r => r.id === reportId)?.name;
  const label = (w: Widget): string => {
    const meta = (w.meta ?? {}) as { name?: string; id?: string; content?: string };
    if (w.type === 'custom-report') return reportName(meta.id ?? '') ?? t('Custom report');
    if (meta.name) return meta.name;
    if (w.type === 'markdown-card' && meta.content) {
      const first = meta.content.split('\n').find(line => line.trim()) ?? '';
      return first.replace(/^#+\s*/, '') || t('Text widget');
    }
    return types.find(x => x.type === w.type)?.label ?? w.type;
  };

  const { dragAndDropHooks } = useListDnd({
    type: WIDGET_TYPE,
    getId: key => ordered.find(w => w.id === key)?.id,
    onMove: (widgetId, target) => {
      const moving = ordered.find(w => w.id === widgetId);
      const before = String(target.key) === '__end__' ? null : beforeId(ordered, target);
      if (!moving || before === widgetId) return;
      const rest = ordered.filter(w => w.id !== widgetId);
      const idx = before == null ? rest.length : rest.findIndex(w => w.id === before);
      rest.splice(idx < 0 ? rest.length : idx, 0, moving);
      updateWidgets.mutate({ widgets: packLayout(rest) });
    },
  });

  const add = (type: Widget['type'], meta: unknown = null) => {
    if (!id) return;
    addWidget.mutate({
      widget: { type, width: 4, height: type === 'sankey-card' ? 3 : 2, meta, dashboard_page_id: id } as never,
    });
  };

  const addActions: SheetAction[] = [
    ...types.map(x => ({
      key: x.type,
      label: x.label,
      onSelect: () =>
        add(
          x.type,
          x.type === 'markdown-card'
            ? { content: `### ${t('Text Widget')}\n\n${t('Edit this widget to change the **markdown** content.')}` }
            : x.type === 'summary-card'
              ? { fontSizeMode: 'matched' }
              : null,
        ),
    })),
    ...customReports.map(r => ({ key: `custom-${r.id}`, label: r.name, icon: 'reports' as const, onSelect: () => add('custom-report', { id: r.id }) })),
  ];

  const header = (
    <Header
      back
      backLabel={t('Dashboards')}
      title={page?.name ?? t('Dashboard')}
      right={<IconButton icon="plus" label={t('Add widget')} onClick={() => setSheet('add')} />}
    />
  );
  if (!page || isPending) return <Screen header={header}><Loading /></Screen>;

  return (
    <Screen header={header} testId="dashboard-edit">
      <Section title={t('Widgets')}>
        {ordered.length === 0 ? (
          <Empty icon="dashboard" title={t('No widgets yet')}>
            <Button variant="primary" icon="plus" onClick={() => setSheet('add')}>
              {t('Add widget')}
            </Button>
          </Empty>
        ) : (
          <GridList aria-label={t('Widgets')} items={ordered} dragAndDropHooks={dragAndDropHooks} className="s-reorder-list">
            {(w: Widget) => (
              <ReorderRow
                id={w.id}
                name={label(w)}
                testId={`widget-${w.type}`}
                right={
                  <AriaButton className="s-reorder-grip" aria-label={t('Remove {{name}}', { name: label(w) })} onPress={() => removeWidget.mutate({ id: w.id })}>
                    <Icon name="trash" size={18} />
                  </AriaButton>
                }
              />
            )}
          </GridList>
        )}
      </Section>
      <Section>
        <ListRow icon="dashboard" title={t('Open dashboard')} onClick={() => navigate(`/reports/${page.id}`)} chevron />
        <ListRow icon="edit" title={t('Rename dashboard')} onClick={() => setSheet('rename')} testId="rename-dashboard" />
        {pages.length > 1 && <ListRow icon="trash" title={t('Delete dashboard')} danger onClick={() => setSheet('delete')} testId="delete-dashboard" />}
      </Section>

      {sheet === 'add' && <ActionSheet title={t('Add widget')} actions={addActions} onClose={() => setSheet(null)} testId="add-widget" />}
      {sheet === 'rename' && (
        <NameSheet
          title={t('Rename dashboard')}
          initial={page.name}
          onClose={() => setSheet(null)}
          onSave={name => {
            setSheet(null);
            renamePage.mutate({ id: page.id, name });
          }}
        />
      )}
      {sheet === 'delete' && (
        <ActionSheet
          title={t('Delete {{name}} and its widgets?', { name: page.name })}
          onClose={() => setSheet(null)}
          testId="delete-dashboard-sheet"
          actions={[
            {
              key: 'delete',
              label: t('Delete dashboard'),
              icon: 'trash',
              danger: true,
              onSelect: () => deletePage.mutate({ id: page.id }, { onSuccess: () => navigate('/dashboards', { replace: true }) }),
            },
          ]}
        />
      )}
    </Screen>
  );
}
