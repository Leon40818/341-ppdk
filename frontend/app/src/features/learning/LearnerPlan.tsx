import { useEffect, useRef, useState } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { Icon, Notice } from '../../components/ui';
import {
  allLocal,
  deviceId,
  probeStorage,
  saveDraft,
  type LocalContext,
} from '../../storage/database';
import { acquireLearningLock } from '../../storage/learning-lock';
import { beginAdultHelp } from '../../storage/session-handover';
import { useQuery } from '../../api/useQuery';
import { navigate } from '../../routes/navigation';
import { createDraft, type Draft } from './draft';
import { markFreshAttempt } from './useLearning';
import { primeAudioGesture } from '../../media/audio';
import { useOnline } from '../../routes/useOnline';
import { Avatar } from '../shared/Identity';
import { learnerCopy, resolveBundleLocale } from './learner-copy';
import { orderedPlan } from './plan';
import { SoundToggle, useSound } from './useSound';

export function LearnerPlan({ local }: { local: LocalContext }) {
  const drafts = useQuery('plan:' + local.info.contextId, async () =>
    (await allLocal<Draft>('draft:')).filter(
      (draft) => draft.envelope.contextId === local.info.contextId,
    ),
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const candidate = useRef<Draft | undefined>(undefined);
  const online = useOnline();
  const sound = useSound(local);
  const plan = orderedPlan(local.bundle, drafts.data ?? []);
  const recommended = plan.active
    ? local.bundle.activities.find((activity) => activity.id === plan.active?.envelope.activityId)
    : plan.next;
  const planLocale = resolveBundleLocale(local.bundle, recommended?.locale);
  const copy = learnerCopy(planLocale);
  const recLocale = resolveBundleLocale(local.bundle, recommended?.locale);
  const recCopy = learnerCopy(recLocale);
  useEffect(() => {
    document.querySelector<HTMLElement>('.learning-plan-title')?.focus();
  }, []);
  async function teacher() {
    if (writing.current || drafts.loading || drafts.error) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      if (plan.active) await saveDraft({ ...plan.active, paused: true }, local);
      await beginAdultHelp(local, {
        originReason: recommended ? 'plan' : 'all_ended',
        returnPath: '/learn',
        ...(plan.active && recommended
          ? {
              activityId: recommended.id,
              activityTitle: recommended.title,
              itemIndex: plan.active.index + 1,
              itemCount: recommended.itemCount,
            }
          : {}),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ask teacher could not open. Try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  async function start() {
    if (writing.current || !recommended || drafts.loading || drafts.error) return;
    if (sound.enabled) primeAudioGesture();
    if (plan.active) {
      navigate('/learn/attempt/' + plan.active.envelope.attemptId);
      return;
    }
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      await probeStorage();
      await acquireLearningLock(local.info.contextId);
      candidate.current ??= createDraft(local.bundle, recommended, await deviceId());
      await saveDraft(candidate.current, local);
      markFreshAttempt(candidate.current.envelope.attemptId);
      navigate('/learn/attempt/' + candidate.current.envelope.attemptId);
    } catch {
      setError("Couldn't save on this device. Nothing has started yet. Try Start activity again.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return (
    <PageFrame className="learner-main" lang={copy.lang}>
      <div className="learner-top learner-plan-header">
        <div className="learner-plan-identity">
          <Avatar avatarKey={local.bundle.student.avatarKey} large />
          <p className="learner-plan-name">{local.bundle.student.alias}</p>
        </div>
      </div>
      <h1 className="learning-plan-title" tabIndex={-1}>
        {copy.plan.heading}
      </h1>
      {error && (
        <Notice title={copy.plan.tryAgain} tone="warning" live="alert">
          {error}
        </Notice>
      )}
      {drafts.loading && <p role="status">{copy.plan.opening}</p>}
      {drafts.error && (
        <Notice
          title={copy.plan.savedUnavailable}
          tone="warning"
          live="alert"
          action={
            <Button learner onClick={drafts.reload}>
              {copy.plan.tryAgain}
            </Button>
          }
        >
          {copy.plan.savedUnavailableBody}
        </Notice>
      )}
      {!drafts.loading && !drafts.error && (
        <>
          {recommended ? (
            <section
              className="panel recommended-activity"
              lang={recLocale === 'ms' && planLocale !== 'ms' ? 'ms' : undefined}
            >
              <p>{plan.active ? recCopy.plan.waiting : recCopy.plan.upNext}</p>
              <Icon name={recommended.type === 'ORDER_STEPS' ? 'arrange' : 'cup'} size={112} />
              <h2>{recommended.title}</h2>
              <p>
                {plan.active
                  ? recCopy.plan.questionProgress(plan.active.index + 1, recommended.itemCount)
                  : recCopy.plan.questionCount(recommended.itemCount)}
              </p>
              <Button learner disabled={busy} pending={busy} onClick={() => void start()}>
                {plan.active ? recCopy.plan.resumeActivity : recCopy.plan.startActivity}
              </Button>
            </section>
          ) : (
            <section className="centered-task">
              <h2>{copy.plan.allEnded}</h2>
              <p>{copy.plan.teacherNext}</p>
            </section>
          )}
          <ol className="learning-plan-list" aria-label={copy.plan.orderAria}>
            {local.bundle.activities.map((activity) => {
              const terminal = drafts.data?.find(
                (draft) => draft.terminal && draft.envelope.activityId === activity.id,
              );
              let label = copy.plan.later;
              if (plan.next?.id === activity.id) label = copy.plan.upNext;
              if (plan.active?.envelope.activityId === activity.id) label = copy.plan.inProgress;
              if (terminal)
                label =
                  terminal.envelope.endReason === 'STOPPED'
                    ? copy.plan.endedEarly
                    : copy.plan.finished;
              return (
                <li key={activity.id}>
                  <span lang={activity.locale === 'ms' && planLocale !== 'ms' ? 'ms' : undefined}>
                    {activity.title}
                  </span>
                  <strong>{label}</strong>
                </li>
              );
            })}
          </ol>
          <div className="learning-plan-help">
            <Button
              learner
              variant={recommended ? 'secondary' : 'primary'}
              disabled={busy || !online}
              onClick={() => void teacher()}
            >
              {recommended ? copy.plan.askTeacher : copy.plan.askTeacherToFinish}
            </Button>
            <SoundToggle
              sound={sound}
              disabled={busy}
              label={copy.sound.label}
              onLabel={copy.sound.on}
              offLabel={copy.sound.off}
            />
          </div>
          {!online && <p className="muted">{copy.plan.askTeacherOnlineNote}</p>}
        </>
      )}
    </PageFrame>
  );
}
