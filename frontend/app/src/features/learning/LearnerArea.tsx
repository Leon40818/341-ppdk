import { PageFrame } from '../../components/PageFrame';
import type { Session } from '../../api/types';
import { api, ApiError } from '../../api/client';
import { ApiResponseError } from '../../api/errors';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { readLocal, saveLocal, type LocalContext } from '../../storage/database';
import { beginAdultHelp } from '../../storage/session-handover';
import { useEffect, useState } from 'react';
import { acquireLearningLock, releaseLearningLock } from '../../storage/learning-lock';
import { prepareResources } from '../../storage/resources';
import { prepareUiAssets } from '../../storage/ui-assets';
import { useQuery } from '../../api/useQuery';
import { LearnerPlan } from './LearnerPlan';
import { LearningAttempt } from './LearningAttempt';
import { LearningResult } from './LearningResult';
type LearnerSession = Extract<Session, { mode: 'LEARNER' }>;
class ServerSessionStateError extends Error {}

function isUnreachableBackendError(error: unknown) {
  if (error instanceof ServerSessionStateError) return false;
  if (error instanceof ApiResponseError) return false;
  if (error instanceof ApiError) return error.status >= 500;
  if (error instanceof Error && /transport|controller/i.test(error.message)) return false;
  return true;
}

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    addEventListener('online', sync);
    addEventListener('offline', sync);
    return () => {
      removeEventListener('online', sync);
      removeEventListener('offline', sync);
    };
  }, []);
  return online;
}

export async function loadLearnerContext(contextId: string) {
  let stored = await readLocal<LocalContext>('context:' + contextId);
  if (!stored || !stored.ready || !stored.info || !stored.bundle || stored.info.status !== 'ACTIVE')
    throw new Error('Ask an adult to check this learning session online.');
  validateBundle(stored, contextId);
  if (navigator.onLine) {
    try {
      const identity = await api.session();
      if (identity.mode !== 'LEARNER' || identity.contextId !== contextId)
        throw new ServerSessionStateError(
          'This learning sign-in has changed. Ask the original teacher to check it online.',
        );
      const info = await api.context(contextId);
      if (info.contextId !== contextId || info.status !== 'ACTIVE')
        throw new ServerSessionStateError(
          'This learning session is no longer active. Ask the original teacher for help.',
        );
      const bundle = await api.bundle(contextId);
      const refreshed = { ...stored, info, bundle };
      validateBundle(refreshed, contextId, ServerSessionStateError);
      if (
        info.ownerTeacherId !== stored.info.ownerTeacherId ||
        info.studentId !== stored.info.studentId
      )
        throw new ServerSessionStateError(
          'This saved learning session needs an adult to check its identity.',
        );
      // Migration refreshes only this Context snapshot; attempt and queue bodies stay untouched.
      if (info.bundleDigest !== stored.info.bundleDigest) {
        await saveLocal('context:' + contextId, refreshed);
        stored = refreshed;
      }
    } catch (error) {
      if (!isUnreachableBackendError(error)) throw error;
      // Backend is unreachable despite navigator.onLine === true; keep the verified local snapshot.
      console.warn('Continuing with verified local snapshot while server is unreachable:', error);
    }
  }
  await acquireLearningLock(stored.info.contextId);
  await prepareResources(stored.bundle, () => undefined);
  await prepareUiAssets({ essentialOnly: true });
  return stored;
}
function validateBundle(
  stored: LocalContext,
  contextId: string,
  ErrorType: new (message: string) => Error = Error,
) {
  if (
    stored.info.contextId !== contextId ||
    stored.bundle.contextId !== contextId ||
    stored.info.bundleDigest !== stored.bundle.bundleDigest ||
    stored.info.studentId !== stored.bundle.student.id ||
    stored.info.ownerTeacherId !== stored.bundle.student.ownerTeacherId ||
    stored.info.planRevisionId !== stored.bundle.planRevisionId ||
    !Array.isArray(stored.bundle.activities) ||
    stored.bundle.activities.length < 1 ||
    stored.bundle.activities.length > 3
  )
    throw new ErrorType('This learning session is incomplete. Ask an adult to check it online.');
}
export default function LearnerArea({ session, path }: { session: LearnerSession; path: string }) {
  const [helpError, setHelpError] = useState('');
  const [helpBusy, setHelpBusy] = useState(false);
  const online = useOnline();
  const local = useQuery('learner:' + session.contextId, () =>
    loadLearnerContext(session.contextId),
  );
  useEffect(() => {
    return () => {
      if (typeof location === 'undefined' || location.pathname !== '/learn/teacher') {
        releaseLearningLock('learning');
      }
    };
  }, [session.contextId]);
  async function teacher() {
    if (helpBusy) return;
    setHelpBusy(true);
    setHelpError('');
    try {
      const stored = await readLocal<LocalContext>('context:' + session.contextId);
      if (!stored || stored.info.contextId !== session.contextId)
        throw new Error(
          'Saved session unavailable. Keep this browser data and ask the original teacher.',
        );
      await beginAdultHelp(stored, {
        originReason: 'recovery',
        returnPath: '/learn',
      });
    } catch (e) {
      setHelpError(e instanceof Error ? e.message : 'Ask teacher could not open.');
    } finally {
      setHelpBusy(false);
    }
  }
  if (local.loading)
    return (
      <PageFrame className="learner-main">
        <p role="status">Getting your learning ready…</p>
      </PageFrame>
    );
  if (local.error || !local.data)
    return (
      <PageFrame className="learner-main">
        <section className="centered-task learner-recovery panel">
          <Icon name="device" size={64} />
          <h1>Ask an adult for help</h1>
          <p role="alert">{local.error?.message}</p>
          <Button learner onClick={local.reload}>
            Check again
          </Button>
          <Button
            learner
            variant="secondary"
            disabled={helpBusy || !online}
            onClick={() => void teacher()}
          >
            Ask teacher
          </Button>
          {helpError && <p role="alert">{helpError}</p>}
        </section>
      </PageFrame>
    );
  const attempt = path.match(/^\/learn\/attempt\/([^/?]+)/);
  const result = path.match(/^\/learn\/result\/([^/?]+)/);
  if (attempt)
    return <LearningAttempt key={attempt[1]} attemptId={attempt[1]} local={local.data} />;
  if (result) return <LearningResult key={result[1]} attemptId={result[1]} local={local.data} />;
  return <LearnerPlan local={local.data} />;
}
