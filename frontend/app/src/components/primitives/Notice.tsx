import type { ReactNode } from 'react';
import { Icon } from '../Icon';

export function Notice({
  title,
  children,
  tone = 'info',
  action,
  live,
  id,
  hideIcon = false,
}: {
  title: string;
  children?: ReactNode;
  tone?: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
  action?: ReactNode;
  live?: 'alert' | 'status' | 'none';
  id?: string;
  hideIcon?: boolean;
}) {
  let artwork = 'info';
  if (tone === 'success') artwork = 'check';
  if (tone === 'warning' || tone === 'danger') artwork = 'warning';
  const defaultRole = tone === 'danger' ? 'alert' : undefined;
  const role = live === 'none' ? undefined : (live ?? defaultRole);
  return (
    <div id={id} className={`notice ${tone}`} role={role}>
      {!hideIcon && (
        <span className="notice-icon">
          <Icon name={artwork} />
        </span>
      )}
      <div>
        <strong>{title}</strong>
        {children && <div>{children}</div>}
        {action}
      </div>
    </div>
  );
}
