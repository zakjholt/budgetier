// Signal's version of Actual's notifications: the same redux state, shown as
// small cards above the tab bar.
import { useEffect } from 'react';
import type { ReactNode } from 'react';

import { removeNotification } from '@actual-app/web/src/notifications/notificationsSlice';
import type { NotificationWithId } from '@actual-app/web/src/notifications/notificationsSlice';
import { useDispatch, useSelector } from '@actual-app/web/src/redux';

import { Icon } from './icons';
import { Button, cx, IconButton } from './kit';

// Actual writes in-message actions as [label](#action).
function renderMessage(message: string, actions?: Record<string, () => void>): ReactNode {
  if (!actions) return message;
  const parts: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(#([^)]+)\)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(message))) {
    parts.push(message.slice(last, match.index));
    const action = actions[match[2]];
    parts.push(
      <button key={match.index} type="button" className="s-btn-ghost" style={{ background: 'none', border: 0, padding: 0, color: 'var(--volt)' }} onClick={action}>
        {match[1]}
      </button>,
    );
    last = match.index + match[0].length;
  }
  parts.push(message.slice(last));
  return parts;
}

function Toast({ notification }: { notification: NotificationWithId }) {
  const dispatch = useDispatch();
  const close = () => {
    notification.onClose?.();
    dispatch(removeNotification({ id: notification.id }));
  };
  useEffect(() => {
    if (notification.sticky) return;
    const timer = setTimeout(close, notification.timeout ?? 6500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notification.id]);

  return (
    <div className={cx('s-toast', `s-toast-${notification.type ?? 'message'}`)} role={notification.type === 'error' ? 'alert' : 'status'}>
      {notification.type === 'error' && <Icon name="alert" size={16} className="t-danger" />}
      <div className="s-toast-body">
        {notification.title && <span className="s-toast-title">{notification.title}</span>}
        {notification.pre && <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 12 }}>{notification.pre}</pre>}
        <span>{renderMessage(notification.message, notification.messageActions)}</span>
        {notification.button && (
          <div className="s-toast-actions">
            <Button
              variant="primary"
              onClick={async () => {
                await notification.button!.action();
                close();
              }}
            >
              {notification.button.title}
            </Button>
          </div>
        )}
      </div>
      <IconButton icon="x" label="Dismiss" onClick={close} />
    </div>
  );
}

export function Toasts() {
  const notifications = useSelector(state => state.notifications.notifications);
  return (
    <div className="s-toasts" aria-live="polite">
      {notifications.map(n => (
        <Toast key={n.id} notification={n} />
      ))}
    </div>
  );
}
