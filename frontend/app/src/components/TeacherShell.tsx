import { PageFrame } from './PageFrame';
import type { ReactNode } from 'react';
import { Popover } from './ui';
import { Button } from './Button';
export function TeacherShell({
  children,
  active = 'Students',
  onLogout,
  expiresAt,
  username,
  displayName,
  logoutDisabled = false,
  logoutPending = false,
  classroomHelpCount = 0,
  alertBanner,
}: {
  children: ReactNode;
  active?: string;
  onLogout: () => void;
  expiresAt?: string;
  username?: string;
  displayName?: string;
  logoutDisabled?: boolean;
  logoutPending?: boolean;
  classroomHelpCount?: number;
  alertBanner?: ReactNode;
}) {
  const links = [
    { label: 'Students', href: '/teacher/students', badgeCount: 0 },
    { label: 'Classroom', href: '/teacher/classroom', badgeCount: classroomHelpCount },
    { label: 'Activities', href: '/teacher/activities', badgeCount: 0 },
    { label: 'Sync', href: '/teacher/sync', badgeCount: 0 },
  ];
  const teacherLabel = displayName?.trim() || username?.trim() || 'Teacher';
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="teacher-header">
        <a className="brand" href="/teacher/students">
          PPDK Learning
        </a>
        <nav aria-label="Main navigation">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              aria-current={active === link.label ? 'page' : undefined}
            >
              {link.label}
              {link.badgeCount > 0 && (
                <span
                  className="nav-help-badge"
                  aria-label={`${link.badgeCount} open help ${link.badgeCount === 1 ? 'request' : 'requests'}`}
                >
                  {link.badgeCount}
                </span>
              )}
            </a>
          ))}
        </nav>
        <div className="account">
          <Popover
            label={teacherLabel}
            ariaLabel={`${teacherLabel} · Teacher session`}
            title={teacherLabel}
            surfaceId="S-01"
            icon="teacher"
            showLabel
            labelTestId="teacher-display-name"
            actions={
              <Button
                variant="secondary"
                disabled={logoutDisabled}
                pending={logoutPending}
                onClick={(event) => {
                  const menu = event.currentTarget.closest('details');
                  if (menu) menu.open = false;
                  onLogout();
                }}
              >
                Sign out
              </Button>
            }
          >
            <p className="teacher-session-identity">
              <strong>{teacherLabel}</strong>
              {username && displayName?.trim() ? (
                <span className="muted"> (@{username})</span>
              ) : null}
            </p>
            <p>
              Session expires:{' '}
              {expiresAt ? (
                <time dateTime={expiresAt}>
                  {new Intl.DateTimeFormat('en-GB', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    timeZone: 'Asia/Kuala_Lumpur',
                  }).format(new Date(expiresAt))}
                </time>
              ) : (
                'Active'
              )}
            </p>
          </Popover>
        </div>
      </header>
      {alertBanner}
      <PageFrame id="main" className="teacher-main">
        {children}
      </PageFrame>
      <footer className="teacher-footer">
        <span>PPDK Learning</span>
        <span>Classroom workspace</span>
      </footer>
    </>
  );
}
