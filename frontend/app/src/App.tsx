import { PageFrame } from './components/PageFrame';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { lazy, Suspense, useEffect } from 'react';
import { useSession } from './session/useSession';
import { Button } from './components/Button';
import { Notice } from './components/ui';
import { navigate, useLocation } from './routes/navigation';
import { Login } from './features/teacher/Login';
import { syncQueue } from './storage/sync';
import { pendingRowsForSession } from './storage/queue-commands';
import { releaseLearningLock } from './storage/learning-lock';
import { isMock } from './config/runtime';

const Register = lazy(() =>
  import('./features/teacher/Register').then((module) => ({ default: module.Register })),
);
const TeacherArea = lazy(() => import('./features/teacher/TeacherArea'));
const LearnerArea = lazy(() => import('./features/learning/LearnerArea'));
const DevPage =
  __PPDK_BUILD_MODE__ === 'mock' && import.meta.env.DEV
    ? lazy(() => import('./features/dev/DevPage').then((module) => ({ default: module.DevPage })))
    : undefined;

export function App({ initializing = false }: { initializing?: boolean }) {
  const path = useLocation();
  const { session, error, applySession, refresh } = useSession();

  useEffect(() => {
    if (!initializing) void refresh();
  }, [initializing]);

  useEffect(() => {
    if (session && session.mode !== 'KIOSK') {
      releaseLearningLock('learning');
    }
  }, [session]);

  useEffect(() => {
    if (!session || session.mode === 'ANONYMOUS') return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let storageTimer: ReturnType<typeof setTimeout> | undefined;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const clearTimers = () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (storageTimer) clearTimeout(storageTimer);
      retryTimer = undefined;
      storageTimer = undefined;
    };
    const isExpired = () => 'expiresAt' in session && Date.parse(session.expiresAt) <= Date.now();
    const run = async () => {
      if (cancelled || !navigator.onLine || isExpired()) return;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      try {
        const rows = await pendingRowsForSession(session);
        if (cancelled || rows.length === 0) return;
        const now = Date.now();
        const ready = rows.some((row) => row.retryAt <= now);
        if (ready) {
          await syncQueue(session);
          if (cancelled || isExpired()) return;
        }
        const remaining = await pendingRowsForSession(session);
        if (cancelled || remaining.length === 0) return;
        const nextRetryAt = Math.min(...remaining.map((row) => row.retryAt));
        const waitMs = Math.max(500, Math.min(30000, nextRetryAt - Date.now()));
        retryTimer = setTimeout(() => void run(), waitMs);
      } catch (err) {
        console.error(err);
      }
    };
    if ('expiresAt' in session) {
      const remainingMs = Date.parse(session.expiresAt) - Date.now();
      if (remainingMs > 0) {
        expiryTimer = setTimeout(clearTimers, Math.min(remainingMs, 2147483647));
      } else {
        return;
      }
    }
    void run();
    const onStorage = (event: Event) => {
      const keys = (event as CustomEvent<string[]>).detail;
      if (!keys?.some((key) => key.startsWith('queue:'))) return;
      if (storageTimer) clearTimeout(storageTimer);
      storageTimer = setTimeout(() => void run(), 350);
    };
    const onWake = () => {
      if (!document.hidden) void run();
    };
    addEventListener('ppdk-storage', onStorage);
    addEventListener('online', onWake);
    addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onWake);
    return () => {
      cancelled = true;
      clearTimers();
      if (expiryTimer) clearTimeout(expiryTimer);
      removeEventListener('ppdk-storage', onStorage);
      removeEventListener('online', onWake);
      removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onWake);
    };
  }, [session]);

  useEffect(() => {
    const pathname = path.split('?')[0];
    let section = 'PPDK Learning';
    if (pathname === '/pair') section = 'Pair student tablet';
    else if (pathname === '/register') section = 'Create teacher account';
    else if (pathname === '/login' || (session?.mode === 'ANONYMOUS' && pathname !== '/pair'))
      section = 'Teacher sign in';
    else if (pathname.startsWith('/learn/result/')) section = 'Activity result';
    else if (pathname.startsWith('/learn/attempt/')) section = 'Learning activity';
    else if (pathname.startsWith('/learn'))
      section =
        session?.mode === 'KIOSK' && !session.contextId ? 'Tablet ready' : 'Your activities';
    else if (pathname.startsWith('/teacher/classroom/observe/')) section = 'Live observation';
    else if (pathname.startsWith('/teacher/classroom')) section = 'Classroom';
    else if (pathname.includes('/preview')) section = 'Activity preview';
    else if (pathname.endsWith('/plan')) section = 'Student activities';
    else if (pathname.endsWith('/progress')) section = 'Progress';
    else if (pathname.startsWith('/teacher/attempts/')) section = 'Practice detail';
    else if (pathname === '/teacher/sync') section = 'This device’s sync';
    else if (pathname === '/teacher/activities') section = 'Activities';
    else if (pathname.startsWith('/teacher/students/')) section = 'Student profile';
    else if (pathname === '/teacher/students') section = 'Students';
    const suffix = isMock ? 'PPDK Learning · Mock prototype' : 'PPDK Learning';
    document.title = section === 'PPDK Learning' ? suffix : `${section} · ${suffix}`;
  }, [path, session]);

  useEffect(() => {
    if (!session) return;
    const pathname = path.split('?')[0];
    if (
      session.mode === 'ANONYMOUS' &&
      pathname !== '/login' &&
      pathname !== '/register' &&
      pathname !== '/pair'
    ) {
      navigate('/login', true);
      return;
    }
    const reauth = new URLSearchParams(path.split('?')[1]).get('reauth') === '1';
    if (
      session.mode === 'TEACHER' &&
      (pathname === '/' ||
        pathname === '/register' ||
        pathname.startsWith('/learn') ||
        (pathname === '/login' && !reauth))
    ) {
      navigate('/teacher/students', true);
      return;
    }
    if (session.mode === 'KIOSK' && pathname !== '/pair' && !pathname.startsWith('/learn')) {
      navigate('/learn', true);
    }
  }, [session, path]);

  if (error)
    return (
      <PageFrame className="teacher-main">
        <h1>Session check unavailable</h1>
        <Notice
          title="Session check unavailable"
          tone="warning"
          live="alert"
          action={<Button onClick={() => void refresh()}>Retry session check</Button>}
        >
          {error}
        </Notice>
      </PageFrame>
    );

  const pathname = path.split('?')[0];

  if (!session && pathname === '/register')
    return (
      <Suspense
        fallback={
          <PageFrame className="teacher-main">
            <p role="status">Opening registration…</p>
          </PageFrame>
        }
      >
        <Register initializing onSession={applySession} />
      </Suspense>
    );
  if (!session && ['/', '/login'].includes(pathname))
    return <Login initializing onSession={applySession} />;
  if (!session)
    return (
      <PageFrame
        className={
          pathname === '/pair' || pathname.startsWith('/learn') ? 'learner-main' : 'teacher-main'
        }
      >
        <p role="status">Opening PPDK Learning…</p>
      </PageFrame>
    );

  if (pathname === '/register' && session.mode === 'ANONYMOUS')
    return (
      <Suspense
        fallback={
          <PageFrame className="teacher-main">
            <p role="status">Opening registration…</p>
          </PageFrame>
        }
      >
        <Register onSession={applySession} />
      </Suspense>
    );

  if (pathname === '/pair') {
    return (
      <RouteErrorBoundary resetKey={pathname}>
        <Suspense
          fallback={
            <PageFrame className="learner-main">
              <p role="status">Opening tablet pairing…</p>
            </PageFrame>
          }
        >
          <LearnerArea session={session} path={path} onSession={applySession} />
        </Suspense>
      </RouteErrorBoundary>
    );
  }

  if (pathname === '/login' || session.mode === 'ANONYMOUS')
    return <Login onSession={applySession} />;

  let content = <LearnerArea session={session} path={path} onSession={applySession} />;
  if (session.mode === 'TEACHER')
    content = (
      <TeacherArea
        key={session.teacherId}
        teacherId={session.teacherId}
        username={session.username}
        displayName={session.displayName}
        path={path}
        onSession={applySession}
        expiresAt={session.expiresAt}
      />
    );
  if (DevPage && path.startsWith('/dev') && session.mode === 'TEACHER') content = <DevPage />;
  return (
    <RouteErrorBoundary resetKey={pathname}>
      <Suspense
        fallback={
          <PageFrame className={session.mode === 'KIOSK' ? 'learner-main' : 'teacher-main'}>
            <p role="status">Opening this view…</p>
          </PageFrame>
        }
      >
        {content}
      </Suspense>
    </RouteErrorBoundary>
  );
}
