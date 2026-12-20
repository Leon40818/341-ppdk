import { PageFrame } from './components/PageFrame';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from './api/types';
import { useSession } from './session/useSession';
import { Button } from './components/Button';
import { Notice } from './components/ui';
import { navigate, useLocation } from './routes/navigation';
import { Login } from './features/teacher/Login';
import { syncQueue } from './storage/sync';
import { ownedQueue, readLocal, type LocalContext, type QueueEntry } from './storage/database';
import { releaseLearningLock } from './storage/learning-lock';
import { adultContextKey, readAdultContext } from './storage/session-handover';
import { isMock } from './config/runtime';
const AdultHelp = lazy(() =>
  import('./features/adult/AdultHelp').then((module) => ({ default: module.AdultHelp })),
);
const Register = lazy(() =>
  import('./features/teacher/Register').then((module) => ({ default: module.Register })),
);
const TeacherArea = lazy(() => import('./features/teacher/TeacherArea'));
const LearnerArea = lazy(() => import('./features/learning/LearnerArea'));
const DevPage =
  __PPDK_BUILD_MODE__ === 'mock' && import.meta.env.DEV
    ? lazy(() => import('./features/dev/DevPage').then((module) => ({ default: module.DevPage })))
    : undefined;

async function pendingRowsForSession(session: Session): Promise<QueueEntry[]> {
  if (session.mode === 'ANONYMOUS') return [];
  if (session.mode === 'TEACHER') {
    return (await ownedQueue(session.teacherId)).filter((row) => row.state === 'pending');
  }
  const local = await readLocal<LocalContext>('context:' + session.contextId);
  if (!local) return [];
  return (await ownedQueue(local.info.ownerTeacherId)).filter(
    (row) => row.envelope.contextId === session.contextId && row.state === 'pending',
  );
}

export function App({ initializing = false }: { initializing?: boolean }) {
  const path = useLocation();
  const { session, error, applySession, refresh } = useSession();
  const [adult, setAdult] = useState<{
    loading: boolean;
    revalidating?: boolean;
    data?: LocalContext;
    error?: Error;
  }>({ loading: true });
  const adultGeneration = useRef(0);
  const clearAdult = useCallback(() => {
    adultGeneration.current += 1;
    setAdult({ loading: false, revalidating: false, data: undefined, error: undefined });
  }, []);
  const reloadAdult = useCallback((showLoading = false) => {
    const requestId = ++adultGeneration.current;
    if (showLoading) {
      setAdult((previous) => ({
        ...previous,
        loading: true,
        revalidating: false,
        error: undefined,
      }));
    } else {
      setAdult((previous) => (previous.data ? { ...previous, revalidating: true } : previous));
    }
    void readAdultContext()
      .then((data) => {
        if (requestId !== adultGeneration.current) return;
        setAdult((previous) => {
          if (
            !previous.loading &&
            !previous.revalidating &&
            !previous.error &&
            previous.data?.info.contextId === data?.info.contextId &&
            previous.data?.info.status === data?.info.status &&
            previous.data?.info.bundleDigest === data?.info.bundleDigest &&
            previous.data?.closeUnknown === data?.closeUnknown
          )
            return previous;
          return { loading: false, revalidating: false, data };
        });
      })
      .catch((reason) => {
        if (requestId !== adultGeneration.current) return;
        setAdult({
          loading: false,
          revalidating: false,
          error: reason instanceof Error ? reason : new Error('Saved session check unavailable.'),
        });
      });
  }, []);
  useEffect(() => {
    reloadAdult(true);
  }, [reloadAdult]);
  useEffect(() => {
    const change = (event: Event) => {
      const keys = (event as CustomEvent<string[]>).detail;
      if (keys?.includes(adultContextKey)) reloadAdult(false);
    };
    addEventListener('ppdk-storage', change);
    return () => removeEventListener('ppdk-storage', change);
  }, [reloadAdult]);
  useEffect(() => {
    if (!initializing) void refresh();
  }, [initializing]);
  useEffect(() => {
    if (session && session.mode !== 'LEARNER' && !adult.data) {
      releaseLearningLock('learning');
    }
  }, [session, adult.data]);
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
    if (adult.data || pathname === '/learn/teacher') section = 'Teacher help';
    else if (pathname === '/register') section = 'Create teacher account';
    else if (pathname === '/login' || session?.mode === 'ANONYMOUS') section = 'Teacher sign in';
    else if (pathname.startsWith('/learn/result/')) section = 'Activity result';
    else if (pathname.startsWith('/learn/attempt/')) section = 'Learning activity';
    else if (pathname.startsWith('/learn')) section = 'Your activities';
    else if (pathname.includes('/preview')) section = 'Activity preview';
    else if (pathname.endsWith('/handoff')) section = 'Prepare learning';
    else if (pathname.endsWith('/plan')) section = 'Student activities';
    else if (pathname.endsWith('/progress')) section = 'Progress';
    else if (pathname.startsWith('/teacher/attempts/')) section = 'Practice detail';
    else if (pathname === '/teacher/sync') section = 'This device’s sync';
    else if (pathname === '/teacher/activities') section = 'Activities';
    else if (pathname.startsWith('/teacher/students/')) section = 'Student profile';
    else if (pathname === '/teacher/students') section = 'Students';
    const suffix = isMock ? 'PPDK Learning · Mock prototype' : 'PPDK Learning';
    document.title = section === 'PPDK Learning' ? suffix : `${section} · ${suffix}`;
  }, [path, session?.mode, adult.data]);
  useEffect(() => {
    if (!session || adult.loading || adult.revalidating || adult.error) return;
    const pathname = path.split('?')[0];
    if (adult.data) {
      if (pathname !== '/learn/teacher') navigate('/learn/teacher', true);
      return;
    }
    if (session.mode === 'ANONYMOUS' && pathname !== '/login' && pathname !== '/register')
      navigate('/login', true);
    const reauth = new URLSearchParams(path.split('?')[1]).get('reauth') === '1';
    if (
      session.mode === 'TEACHER' &&
      (pathname === '/' || pathname === '/register' || (pathname === '/login' && !reauth))
    )
      navigate('/teacher/students', true);
    if (session.mode === 'LEARNER' && !pathname.startsWith('/learn')) navigate('/learn', true);
  }, [session, path, adult.loading, adult.revalidating, adult.error, adult.data]);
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
  if (adult.error)
    return (
      <PageFrame className="teacher-main">
        <h1>Saved session check unavailable</h1>
        <Notice
          title="Saved session check unavailable"
          tone="warning"
          live="alert"
          action={<Button onClick={() => reloadAdult(true)}>Retry saved session</Button>}
        >
          {adult.error.message}
        </Notice>
      </PageFrame>
    );
  if (session && adult.data)
    return (
      <Suspense
        fallback={
          <PageFrame className="teacher-main">
            <p role="status">Opening teacher help…</p>
          </PageFrame>
        }
      >
        <AdultHelp
          local={adult.data}
          session={session}
          onSession={applySession}
          onClearAdult={clearAdult}
        />
      </Suspense>
    );
  if (adult.loading)
    return (
      <PageFrame className="teacher-main">
        <p role="status">Checking this device’s session…</p>
      </PageFrame>
    );
  if (!session && path.split('?')[0] === '/register')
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
  if (!session && ['/', '/login'].includes(path.split('?')[0]))
    return <Login initializing onSession={applySession} />;
  if (!session)
    return (
      <PageFrame className="teacher-main">
        <p role="status">Opening PPDK Learning…</p>
      </PageFrame>
    );
  if (path.split('?')[0] === '/register' && session.mode === 'ANONYMOUS')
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
  if (path.split('?')[0] === '/login' || session.mode === 'ANONYMOUS')
    return <Login onSession={applySession} />;
  let content = (
    <LearnerArea session={session as Extract<Session, { mode: 'LEARNER' }>} path={path} />
  );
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
    <RouteErrorBoundary resetKey={path.split('?')[0]}>
      <Suspense
        fallback={
          <PageFrame className="teacher-main">
            <p role="status">Opening this view…</p>
          </PageFrame>
        }
      >
        {content}
      </Suspense>
    </RouteErrorBoundary>
  );
}
