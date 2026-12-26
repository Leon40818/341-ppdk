import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PageFrame } from '../../components/PageFrame';
import { Button } from '../../components/Button';
import { Icon, Notice } from '../../components/ui';
import type { DTO, HelpRequest } from '../../api/types';
import {
  allLocal,
  deviceId,
  probeStorage,
  saveDraft,
  type LocalContext,
} from '../../storage/database';
import { acquireLearningLock } from '../../storage/learning-lock';
import { useQuery } from '../../api/useQuery';
import { navigate } from '../../routes/navigation';
import { createDraft, type Draft } from './draft';
import { markFreshAttempt } from './useLearning';
import { primeAudioGesture } from '../../media/audio';
import { useOnline } from '../../routes/useOnline';
import { Avatar } from '../shared/Identity';
import { learnerCopy, resolveBundleLocale } from './learner-copy';
import { findStoppedSessionDraft, orderedPlan } from './plan';
import { buildPlanActivityStates } from './plan-states';
import { SoundToggle, useSound } from './useSound';
import type { TelemetrySnapshotInput } from './useKioskTelemetry';

export function LearnerPlan({
  local,
  topChrome,
  activeHelpRequest,
  onAskTeacher,
  onNotifySessionDone,
  onTelemetry,
}: {
  local: LocalContext;
  topChrome?: ReactNode;
  activeHelpRequest?: HelpRequest | null;
  onAskTeacher?: (reason: DTO['CreateHelpRequest']['reason']) => Promise<void>;
  onNotifySessionDone?: () => Promise<HelpRequest | null>;
  onTelemetry?: (snapshot: TelemetrySnapshotInput) => void;
}) {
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
  const notifiedDoneRef = useRef(false);
  const stoppedDraft = findStoppedSessionDraft(local.info.contextId, drafts.data ?? []);
  const plan = orderedPlan(local.bundle, drafts.data ?? []);
  const recommended = plan.active
    ? local.bundle.activities.find((activity) => activity.id === plan.active?.envelope.activityId)
    : plan.next;
  const planLocale = resolveBundleLocale(local.bundle, recommended?.locale);
  const copy = learnerCopy(planLocale);
  const recLocale = resolveBundleLocale(local.bundle, recommended?.locale);
  const recCopy = learnerCopy(recLocale);
  useEffect(() => {
    if (stoppedDraft) {
      navigate('/learn/result/' + stoppedDraft.envelope.attemptId, true);
    }
  }, [stoppedDraft]);
  useEffect(() => {
    if (
      !onNotifySessionDone ||
      !online ||
      drafts.loading ||
      drafts.error ||
      stoppedDraft ||
      recommended ||
      activeHelpRequest?.reason === 'all_ended' ||
      notifiedDoneRef.current
    )
      return;
    notifiedDoneRef.current = true;
    void onNotifySessionDone().catch(() => {
      notifiedDoneRef.current = false;
    });
  }, [
    activeHelpRequest?.reason,
    drafts.error,
    drafts.loading,
    onNotifySessionDone,
    online,
    recommended,
    stoppedDraft,
  ]);
  useEffect(() => {
    if (!stoppedDraft) {
      document.querySelector<HTMLElement>('.learning-plan-title')?.focus();
    }
  }, [stoppedDraft]);
  useEffect(() => {
    if (!onTelemetry || drafts.loading || drafts.error || stoppedDraft) return;
    const planActivityStates = buildPlanActivityStates(local.bundle, drafts.data ?? []);
    onTelemetry({
      screen: 'PLAN',
      contextId: local.info.contextId,
      activityId: recommended?.id ?? null,
      activityVersion: recommended?.version ?? null,
      attemptId: plan.active?.envelope.attemptId ?? null,
      itemIndex: plan.active ? plan.active.index : null,
      itemCount: recommended?.itemCount ?? null,
      displaySeed: null,
      stage: null,
      planActivityStates,
      resultSummary: null,
    });
  }, [
    drafts.loading,
    drafts.error,
    drafts.data,
    local.bundle,
    local.info.contextId,
    onTelemetry,
    plan.active,
    recommended,
  ]);
  async function teacher() {
    if (writing.current || drafts.loading || drafts.error) return;
    writing.current = true;
    setBusy(true);
    setError('');
    try {
      if (plan.active) await saveDraft({ ...plan.active, paused: true }, local);
      if (onAskTeacher) {
        await onAskTeacher(recommended ? 'plan' : 'all_ended');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ask teacher could not send. Try again.');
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
      await acquireLearningLock(local.info.contextId, 'learning', { lockScope: local.deviceId });
      const resolvedDeviceId = local.deviceId ?? (await deviceId());
      candidate.current ??= createDraft(local.bundle, recommended, resolvedDeviceId);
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
  if (stoppedDraft) return null;

  return (
    <PageFrame className="learner-main" lang={copy.lang}>
      {topChrome}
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
            <section className="panel session-all-done-card" data-testid="plan-all-done-card">
              <h2>{copy.plan.allEnded}</h2>
              <p>{online ? copy.plan.allEndedNotified : copy.plan.teacherNext}</p>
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
            {recommended && (
              <Button
                learner
                variant="secondary"
                disabled={busy || !online}
                onClick={() => void teacher()}
              >
                {copy.plan.askTeacher}
              </Button>
            )}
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
