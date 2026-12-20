import { api } from '../../api/client';
import { useEffect, useRef, useState } from 'react';
import type { SessionSink } from '../../api/types';
import { clearStudentCache } from '../shared/student-cache';
import { TeacherShell } from '../../components/TeacherShell';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { useNavigationGuard } from '../../routes/useNavigationGuard';
import { Notice } from '../../components/ui';
import { navigate, requestNavigation } from '../../routes/navigation';
import { Catalog } from './Catalog';
import { PlanEditor } from './PlanEditor';
import { Preview } from './Preview';
import { StudentProfile } from './StudentProfile';
import { Students } from './Students';
import { Handoff } from './Handoff';
import { Report } from '../reporting/Report';
import { AttemptDetail } from '../reporting/AttemptDetail';
import { SyncCenter } from '../reporting/SyncCenter';
function safeDecode(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
export default function TeacherArea({
  path,
  onSession,
  expiresAt,
  teacherId,
  username,
  displayName,
}: {
  path: string;
  onSession: SessionSink;
  expiresAt: string;
  teacherId: string;
  username: string;
  displayName: string;
}) {
  const [logoutError, setLogoutError] = useState('');
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutUnknown, setLogoutUnknown] = useState(false);
  const navigationReady = useRef(false);
  useEffect(() => () => clearStudentCache(), [teacherId]);
  useNavigationGuard(
    () => !navigationReady.current && (logoutBusy || logoutUnknown),
    () => setLogoutError('Keep this session check open until the outcome is confirmed.'),
  );
  const pathname = path.split('?')[0];
  const preview = pathname.match(/^\/teacher\/activities\/([^/]+)\/versions\/(\d+)\/preview$/);
  const logoutBanner = logoutError ? (
    <Notice
      title="Sign out unconfirmed"
      tone="warning"
      live="alert"
      action={
        logoutUnknown ? (
          <Button pending={logoutBusy} onClick={() => void checkLogout()}>
            Check current session
          </Button>
        ) : undefined
      }
    >
      {logoutError}
    </Notice>
  ) : null;
  if (preview && !logoutUnknown) {
    const queryParams = new URLSearchParams(path.split('?')[1]);
    const rawLocale = queryParams.get('locale');
    let previewLocale: 'en' | 'ms' | undefined;
    if (rawLocale === 'ms') previewLocale = 'ms';
    else if (rawLocale === 'en') previewLocale = 'en';
    return (
      <Preview
        key={pathname}
        activityId={safeDecode(preview[1])}
        version={Number(preview[2])}
        initialLocale={previewLocale}
        returnTo={queryParams.get('returnTo') ?? undefined}
      />
    );
  }
  async function logout(reviewed = false) {
    if (logoutBusy || logoutUnknown) return;
    if (!reviewed && !requestNavigation({ path: '/login', resume: () => void logout(true) }))
      return;
    setLogoutBusy(true);
    setLogoutError('');
    try {
      await api.logout();
      clearStudentCache();
      navigationReady.current = true;
      await onSession({ mode: 'ANONYMOUS' });
      navigate('/login', true);
    } catch (error) {
      setLogoutUnknown(true);
      setLogoutError(
        error instanceof Error ? error.message : 'Sign out is unconfirmed. Retry while online.',
      );
    } finally {
      setLogoutBusy(false);
    }
  }
  async function checkLogout() {
    if (logoutBusy) return;
    setLogoutBusy(true);
    try {
      const checked = await api.session();
      navigationReady.current = checked.mode !== 'TEACHER';
      await onSession(checked);
      setLogoutUnknown(false);
      if (checked.mode === 'TEACHER')
        setLogoutError(
          'You are still signed in. You can review your work before retrying sign out.',
        );
      else navigate(checked.mode === 'LEARNER' ? '/learn' : '/login', true);
    } catch (e) {
      setLogoutError(
        e instanceof Error
          ? e.message
          : 'The session is still unconfirmed. Retry this check online.',
      );
    } finally {
      setLogoutBusy(false);
    }
  }
  let active = pathname.includes('/activities') ? 'Activities' : 'Students';
  if (pathname.includes('/sync')) active = 'Sync';
  if (/^\/teacher\/students\/[^/]+\/handoff$/.test(pathname))
    return (
      <PageFrame className="teacher-main">
        {logoutBanner}
        <div hidden={logoutUnknown}>
          <TeacherContent path={path} onSession={onSession} teacherId={teacherId} />
        </div>
      </PageFrame>
    );
  return (
    <TeacherShell
      active={active}
      expiresAt={expiresAt}
      username={username}
      displayName={displayName}
      logoutDisabled={logoutUnknown}
      logoutPending={logoutBusy}
      onLogout={() => void logout()}
    >
      {logoutBanner}
      <div hidden={logoutUnknown}>
        <TeacherContent path={path} onSession={onSession} teacherId={teacherId} />
      </div>
    </TeacherShell>
  );
}

// Route composition is separate from the session/logout lifecycle above.
function TeacherContent({
  path,
  onSession,
  teacherId,
}: {
  path: string;
  onSession: SessionSink;
  teacherId: string;
}) {
  const pathname = path.split('?')[0];
  if (pathname === '/teacher/students') return <Students />;
  if (pathname === '/teacher/activities') return <Catalog />;
  if (pathname === '/teacher/sync') return <SyncCenter teacherId={teacherId} />;
  const attempt = pathname.match(/^\/teacher\/attempts\/([^/]+)$/);
  if (attempt)
    return (
      <AttemptDetail
        key={pathname}
        attemptId={safeDecode(attempt[1])}
        returnTo={new URLSearchParams(path.split('?')[1]).get('returnTo') ?? undefined}
      />
    );
  const student = pathname.match(/^\/teacher\/students\/([^/]+)(?:\/(plan|handoff|progress))?$/);
  if (student)
    return (
      <StudentContent
        path={path}
        pathname={pathname}
        studentId={safeDecode(student[1])}
        section={student[2]}
        onSession={onSession}
      />
    );
  return (
    <Notice title="This view is not available">
      <a href="/teacher/students">Return to students</a>
    </Notice>
  );
}

function StudentContent({
  path,
  pathname,
  studentId,
  section,
  onSession,
}: {
  path: string;
  pathname: string;
  studentId: string;
  section?: string;
  onSession: SessionSink;
}) {
  if (section === 'plan') return <PlanEditor key={pathname} studentId={studentId} />;
  if (section === 'handoff')
    return <Handoff key={pathname} studentId={studentId} onSession={onSession} />;
  if (section === 'progress') return <Report key={studentId} path={path} studentId={studentId} />;
  return <StudentProfile key={pathname} studentId={studentId} />;
}
