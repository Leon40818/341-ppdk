import type { Bundle, ClassroomDevice, HelpRequest } from '../../api/types';
import { summarizePlanStates, type PlanProgressSummary } from '../learning/plan-states';

export type IdleThresholdSec = 60 | 90 | 120 | null;

export type ClassroomSemanticChannel =
  'help' | 'stop' | 'idle' | 'ack' | 'done' | 'active' | 'break' | 'neutral';

export type ClassroomStatusIconKind =
  | 'help'
  | 'stop'
  | 'idle'
  | 'ack'
  | 'resumed'
  | 'done'
  | 'break'
  | 'active'
  | 'offline'
  | 'neutral';

export type ClassroomDeviceStateId =
  | 'OFFLINE'
  | 'HELP_WAITING'
  | 'SESSION_STOPPED'
  | 'HELP_ACK'
  | 'RELEASING'
  | 'STANDBY'
  | 'PREPARING'
  | 'IDLE_STUCK'
  | 'ON_BREAK'
  | 'SESSION_ALL_DONE'
  | 'ACTIVITY_DONE'
  | 'IN_ACTIVITY'
  | 'ON_PLAN';

export type DerivedClassroomDeviceState = {
  id: ClassroomDeviceStateId;
  priority: number;
  label: string;
  shortLabel: string;
  channel: ClassroomSemanticChannel;
  icon: ClassroomStatusIconKind;
  isIdle: boolean;
  idleSeconds: number;
  progress: PlanProgressSummary;
  subtitle: string;
  resumedHelp: HelpRequest | null;
  alertDot: 'help' | 'stop' | 'idle' | null;
};

export type AlertUrgencyTier = 1 | 2 | 3 | 4 | 5;

export type ClassifiedClassroomAlert = {
  request: HelpRequest;
  tier: AlertUrgencyTier;
  channel: 'help' | 'stop' | 'ack' | 'done';
  icon: 'help' | 'stop' | 'ack' | 'resumed' | 'done';
  resumed: boolean;
  isStop: boolean;
  isDone: boolean;
};

/** Computes Idle/Stuck status, excluding voluntary BREAK, RESULT, STANDBY, PREPARING, paused, and offline devices. */
export function computeDeviceIdleStatus(
  device: Pick<ClassroomDevice, 'online' | 'currentContext' | 'liveState'>,
  thresholdSec: IdleThresholdSec,
  nowServerMs: number,
): { isIdle: boolean; idleSeconds: number } {
  const iso = device.liveState?.lastInteractionAt;
  const parsed = iso ? Date.parse(iso) : Number.NaN;
  const idleSeconds = Number.isNaN(parsed)
    ? 0
    : Math.max(0, Math.floor((nowServerMs - parsed) / 1000));
  const live = device.liveState;
  const eligible =
    thresholdSec !== null &&
    device.online &&
    device.currentContext?.status === 'ACTIVE' &&
    Boolean(live) &&
    (live?.screen === 'ATTEMPT' || live?.screen === 'PLAN') &&
    !live.stage?.paused;
  return { isIdle: eligible && idleSeconds >= thresholdSec, idleSeconds };
}

export function formatElapsedDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
}

export function classifyClassroomAlert(request: HelpRequest): ClassifiedClassroomAlert {
  const isStop = request.reason === 'session_stopped';
  const isDone = request.reason === 'all_ended';
  if (isStop) {
    return {
      request,
      tier: 1,
      channel: 'stop',
      icon: 'stop',
      resumed: false,
      isStop: true,
      isDone: false,
    };
  }
  if (isDone) {
    return {
      request,
      tier: 5,
      channel: 'done',
      icon: 'done',
      resumed: false,
      isStop: false,
      isDone: true,
    };
  }
  const resumed = Boolean(request.studentResumedAt);
  if (resumed) {
    return {
      request,
      tier: 4,
      channel: 'ack',
      icon: 'resumed',
      resumed: true,
      isStop: false,
      isDone: false,
    };
  }
  if (request.status === 'OPEN') {
    return {
      request,
      tier: 2,
      channel: 'help',
      icon: 'help',
      resumed: false,
      isStop: false,
      isDone: false,
    };
  }
  return {
    request,
    tier: 3,
    channel: 'ack',
    icon: 'ack',
    resumed: false,
    isStop: false,
    isDone: false,
  };
}

/** Deterministic 5-tier sort: Stop (Red) > Help (Amber-Orange) > Ack (Blue) > Resumed (Blue) > All done (Green). */
export function sortClassroomAlerts(requests: readonly HelpRequest[]): ClassifiedClassroomAlert[] {
  return requests
    .filter((item) => item.status !== 'RESOLVED')
    .map(classifyClassroomAlert)
    .sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier === 4) {
        return (
          Date.parse(b.request.studentResumedAt ?? b.request.requestedAt) -
          Date.parse(a.request.studentResumedAt ?? a.request.requestedAt)
        );
      }
      if (a.tier === 3) {
        return (
          Date.parse(a.request.acknowledgedAt ?? a.request.requestedAt) -
          Date.parse(b.request.acknowledgedAt ?? b.request.requestedAt)
        );
      }
      return Date.parse(a.request.requestedAt) - Date.parse(b.request.requestedAt);
    });
}

function resolveActivityMeta(activityId: string | null | undefined, bundle?: Bundle | null) {
  if (!activityId) return { title: null, position: null, locale: null };
  const idx = bundle ? bundle.activities.findIndex((a) => a.id === activityId) : -1;
  if (idx !== -1 && bundle) {
    const act = bundle.activities[idx];
    return { title: act.title, position: idx + 1, locale: act.locale ?? null };
  }
  const title = activityId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  return { title: title || activityId, position: null, locale: null };
}

function resolveProgress(
  device: Pick<ClassroomDevice, 'currentContext' | 'liveState'>,
  bundle?: Bundle | null,
): PlanProgressSummary {
  const total = bundle?.activities.length ?? device.currentContext?.plannedActivityCount ?? 0;
  const states = device.liveState?.planActivityStates;
  if (states && Object.keys(states).length > 0) return summarizePlanStates(states, total);
  const screen = device.liveState?.screen;
  const resState = device.liveState?.resultSummary?.state;
  if (screen === 'RESULT' && resState && total > 0) {
    const stopped = resState === 'ended_early' ? 1 : 0;
    return {
      total,
      finished: 1 - stopped,
      stopped,
      inProgress: 0,
      remaining: Math.max(0, total - 1),
    };
  }
  return {
    total,
    finished: 0,
    stopped: 0,
    inProgress: screen === 'ATTEMPT' || screen === 'BREAK' ? 1 : 0,
    remaining: total,
  };
}

function formatSubtitle(
  stateId: ClassroomDeviceStateId,
  device: Pick<ClassroomDevice, 'currentContext' | 'liveState' | 'openHelpRequest'>,
  progress: PlanProgressSummary,
  bundle?: Bundle | null,
): string {
  const ctx = device.currentContext;
  if (!ctx || stateId === 'STANDBY') return 'Ready for student assignment';
  if (stateId === 'PREPARING') {
    const n = progress.total || ctx.plannedActivityCount;
    return `Downloading ${n} planned ${n === 1 ? 'activity' : 'activities'}…`;
  }
  const live = device.liveState;
  const meta = resolveActivityMeta(live?.activityId, bundle);
  const prefix = meta.title ? `${meta.title} · ` : '';
  if (stateId === 'SESSION_STOPPED') return `${prefix}Practice stopped · Ready to end & release`;
  if (stateId === 'SESSION_ALL_DONE') {
    return progress.total === 1
      ? `${prefix}Completed · Ready to release`
      : `All ${progress.total} planned activities completed`;
  }
  if (stateId === 'ACTIVITY_DONE') {
    return `${meta.title ? `${meta.title} completed` : 'Activity completed'} · ${progress.remaining} remaining`;
  }
  const taskPart =
    meta.position && progress.total > 1 ? `Task ${meta.position}/${progress.total}` : null;
  const qPart =
    typeof live?.itemIndex === 'number' && typeof live.itemCount === 'number'
      ? `${meta.locale === 'ms' ? 'S' : 'Q'}${live.itemIndex + 1}/${live.itemCount}`
      : null;
  if (meta.title && (qPart || taskPart))
    return [meta.title, taskPart, qPart].filter(Boolean).join(' · ');
  if (live?.screen === 'PLAN' || !live) {
    if (progress.total === 0) return 'On activity plan';
    return progress.finished > 0
      ? `Choosing next activity · ${progress.finished}/${progress.total} done`
      : `On activity plan · ${progress.total} planned`;
  }
  return meta.title ?? `Session active (${ctx.plannedActivityCount} planned)`;
}

/** Strict-priority 16-state Classroom Monitor FSM (UX2-05). */
export function deriveClassroomDeviceState(
  device: Pick<
    ClassroomDevice,
    'online' | 'releaseRequestedAt' | 'currentContext' | 'liveState' | 'openHelpRequest'
  >,
  options: { idleThresholdSec: IdleThresholdSec; nowServerMs: number; bundle?: Bundle | null },
): DerivedClassroomDeviceState {
  const { isIdle, idleSeconds } = computeDeviceIdleStatus(
    device,
    options.idleThresholdSec,
    options.nowServerMs,
  );
  const progress = resolveProgress(device, options.bundle);
  const live = device.liveState;
  const screen = live?.screen;
  const openHelp =
    device.openHelpRequest?.status && device.openHelpRequest.status !== 'RESOLVED'
      ? device.openHelpRequest
      : null;
  const isStopTicket = openHelp?.reason === 'session_stopped';
  const isDoneTicket = openHelp?.reason === 'all_ended';
  const midHelp = openHelp && !isStopTicket && !isDoneTicket ? openHelp : null;
  const resumedHelp = midHelp?.studentResumedAt ? midHelp : null;
  const waitingHelp = midHelp && !midHelp.studentResumedAt ? midHelp : null;

  const isStop = Boolean(
    isStopTicket || (screen === 'RESULT' && live?.resultSummary?.state === 'ended_early'),
  );
  const isHelp = Boolean(waitingHelp && waitingHelp.status === 'OPEN');
  const isAck = Boolean(waitingHelp && waitingHelp.status === 'ACKNOWLEDGED');
  const isAllDone = Boolean(
    isDoneTicket ||
    (progress.total > 0 && progress.finished === progress.total && progress.stopped === 0),
  );

  let alertDot: 'help' | 'stop' | 'idle' | null = null;
  if (device.online) {
    if (isStop) alertDot = 'stop';
    else if (isHelp) alertDot = 'help';
    else if (isIdle && !isAllDone) alertDot = 'idle';
  }

  const out = (
    id: ClassroomDeviceStateId,
    priority: number,
    label: string,
    shortLabel: string,
    channel: ClassroomSemanticChannel,
    icon: ClassroomStatusIconKind,
  ): DerivedClassroomDeviceState => ({
    id,
    priority,
    label,
    shortLabel,
    channel,
    icon,
    isIdle,
    idleSeconds,
    progress,
    subtitle: formatSubtitle(id, device, progress, options.bundle),
    resumedHelp,
    alertDot,
  });

  if (!device.online) return out('OFFLINE', 1, 'Offline', 'Offline', 'neutral', 'offline');
  if (isStop) return out('SESSION_STOPPED', 2, 'Session stopped', 'Stopped', 'stop', 'stop');
  if (isHelp) return out('HELP_WAITING', 3, 'Needs help', 'Help', 'help', 'help');
  if (isAck) return out('HELP_ACK', 4, 'Teacher coming', 'Coming', 'ack', 'ack');
  if (device.releaseRequestedAt)
    return out('RELEASING', 5, 'Ending…', 'Ending', 'neutral', 'neutral');
  if (!device.currentContext || screen === 'STANDBY') {
    return out('STANDBY', 6, 'Standby', 'Standby', 'neutral', 'neutral');
  }
  if (device.currentContext.status === 'PREPARED' || screen === 'PREPARING') {
    return out('PREPARING', 7, 'Preparing…', 'Prep', 'ack', 'neutral');
  }
  if (isIdle && !isAllDone) {
    return out(
      'IDLE_STUCK',
      8,
      `Idle · ${formatElapsedDuration(idleSeconds)}`,
      'Idle',
      'idle',
      'idle',
    );
  }
  if (screen === 'BREAK' || live?.stage?.paused) {
    const lbl =
      progress.total > 0 ? `On break · ${progress.finished}/${progress.total}` : 'On break';
    return out('ON_BREAK', 9, lbl, 'Break', 'break', 'break');
  }
  if (isAllDone) {
    const ratio = progress.total > 0 ? `${progress.total}/${progress.total}` : 'All';
    return out(
      'SESSION_ALL_DONE',
      10,
      progress.total > 0 ? `All done · ${ratio}` : 'All done',
      progress.total > 0 ? `Done ${ratio}` : 'Done',
      'done',
      'done',
    );
  }
  if (
    screen === 'RESULT' &&
    live?.resultSummary?.state !== 'ended_early' &&
    progress.remaining > 0
  ) {
    const ratio = `${progress.finished}/${progress.total}`;
    return out('ACTIVITY_DONE', 11, `Done ${ratio} · Next`, `Done ${ratio}`, 'active', 'active');
  }
  if (screen === 'ATTEMPT') {
    const q =
      typeof live?.itemIndex === 'number' && typeof live.itemCount === 'number'
        ? `Q${live.itemIndex + 1}/${live.itemCount}`
        : '';
    return out(
      'IN_ACTIVITY',
      12,
      q ? `Working · ${q}` : 'Working',
      q || 'Working',
      'active',
      'active',
    );
  }
  const ratio = progress.total > 0 ? ` ${progress.finished}/${progress.total}` : '';
  return out(
    'ON_PLAN',
    13,
    ratio ? `On plan ·${ratio}` : 'On plan',
    `Plan${ratio}`,
    'neutral',
    'neutral',
  );
}
