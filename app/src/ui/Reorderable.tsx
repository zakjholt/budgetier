// Drag-and-drop lists for reordering (react-aria): press and hold on a phone,
// or the grip button with a keyboard or screen reader.
import type { ReactNode } from 'react';
import {
  Button as AriaButton,
  DropIndicator,
  GridListItem,
  isTextDropItem,
  useDragAndDrop,
  type ItemDropTarget,
} from 'react-aria-components';
import { useTranslation } from 'react-i18next';

import { Icon } from './icons';

// Actual's move handlers put the moved item *before* targetId (null = end).
export function beforeId<T extends { id: string }>(list: T[], target: ItemDropTarget) {
  const key = String(target.key);
  if (target.dropPosition === 'before') return key;
  const idx = list.findIndex(item => item.id === key);
  return idx >= 0 && idx + 1 < list.length ? list[idx + 1].id : null;
}

export function ReorderRow({ id, name, testId, right }: { id: string; name: string; testId: string; right?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <GridListItem id={id} textValue={name} className="s-reorder-row" data-testid={testId}>
      <AriaButton slot="drag" className="s-reorder-grip" aria-label={t('Drag {{name}}', { name })}>
        <Icon name="grip" size={18} />
      </AriaButton>
      <span className="s-reorder-name">{name}</span>
      {right}
    </GridListItem>
  );
}

export function useListDnd({
  type,
  getId,
  onMove,
}: {
  type: string;
  getId: (key: string) => string | undefined;
  onMove: (id: string, target: ItemDropTarget) => void;
}) {
  return useDragAndDrop({
    getItems: keys => [...keys].map(key => ({ [type]: String(key), 'text/plain': String(key) })),
    acceptedDragTypes: [type],
    // Rows can't be dropped onto each other, only between them.
    getDropOperation: target => (target.type === 'item' && target.dropPosition === 'on' ? 'cancel' : 'move'),
    renderDropIndicator: target => <DropIndicator target={target} className="s-reorder-drop" />,
    onReorder: e => {
      const [key] = e.keys;
      if (e.target.dropPosition !== 'on' && getId(String(key))) onMove(String(key), e.target);
    },
    onInsert: async e => {
      if (e.target.dropPosition === 'on') return;
      const [item] = e.items;
      if (!item || !isTextDropItem(item)) return;
      const id = await item.getText(type);
      onMove(id, e.target);
    },
    onRootDrop: async e => {
      const [item] = e.items;
      if (!item || !isTextDropItem(item)) return;
      const id = await item.getText(type);
      onMove(id, { type: 'item', key: '__end__', dropPosition: 'after' });
    },
  });
}

