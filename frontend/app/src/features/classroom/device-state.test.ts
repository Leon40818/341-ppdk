import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bundle, ClassroomDevice, HelpRequest } from '../../api/types';
import {
  deriveClassroomDeviceState,
  formatElapsedDuration,
  sortClassroomAlerts,
} from './device-state';
import { TeacherChimeController, type MinimalAudioContext } from './teacher-chime';

const NOW_ISO = '2026-12-08T02:02:00Z';
const NOW_MS = Date.parse(NOW_ISO);

const sampleBundle = {
  contextId: 'ctx-1',
  bundleDigest: '0'.repeat(64),
  planRevisionId: 'rev-1',
  student: { id: 'stu-1', alias: 'Aina', avatarKey: 'AVATAR_1', ownerTeacherId: 't-1' },
  settings: {
    optionCount: 3,
    soundEnabled: true,
    celebrationEnabled: true,
    rewardKind: 'STAR',
    language: 'en',
  },
  activities: [
    {
      id: 'object-recognition',
      version: 1,
      type: 'SELECT_ONE',
      title: 'Everyday objects',
      locale: 'en',
      itemCount: 5,
      items: [],
      resources: [],
    },
    {
      id: 'quantity-one-five',
      version: 1,
      type: 'SELECT_ONE',
      title: 'Count 1 to 5',
      locale: 'en',
      itemCount: 5,
      items: [],
      resources: [],
    },
    {
      id: 'daily-sequences',
      version: 1,
      type: 'ORDER_STEPS',
      title: 'Daily sequences',
      locale: 'en',
      itemCount: 3,
      items: [],
      resources: [],
    },
  ],
} as unknown as Bundle;

function makeHelp(overrides: Partial<HelpRequest> = {}): HelpRequest {
  return {
    helpRequestId: 'help-1',
    classroomDeviceId: 'dev-1',
    deviceLabel: 'Tablet 1',
    contextId: 'ctx-1',
    studentId: 'stu-1',
    studentAlias: 'Aina',
    status: 'OPEN',
    reason: 'learner_button',
    requestedAt: '2026-12-08T02:01:00Z',
    acknowledgedAt: null,
    resolvedAt: null,
    studentResumedAt: null,
    ...overrides,
  };
}

function makeDevice(
  overrides: Partial<ClassroomDevice> = {},
): Pick<
  ClassroomDevice,
  'online' | 'releaseRequestedAt' | 'currentContext' | 'liveState' | 'openHelpRequest'
> {
  return {
    online: true,
    releaseRequestedAt: null,
    currentContext: {
      contextId: 'ctx-1',
      status: 'ACTIVE',
      bundleDigest: '0'.repeat(64),
      plannedActivityCount: 3,
      createdAt: '2026-12-08T02:00:00Z',
      activatedAt: '2026-12-08T02:00:05Z',
    },
    liveState: {
      classroomDeviceId: 'dev-1',
      screen: 'ATTEMPT',
      contextId: 'ctx-1',
      activityId: 'object-recognition',
      activityVersion: 1,
      attemptId: 'att-1',
      itemIndex: 1,
      itemCount: 5,
      displaySeed: 'ctx-1:object-recognition',
      stage: {
        selectedChoiceId: null,
        orderedChoiceIds: [],
        helpStep: 0,
        hinted: false,
        demonstrated: false,
        terminal: false,
        feedbackKind: 'NONE',
        blockReason: 'NONE',
        soundEnabled: true,
        paused: false,
      },
      planActivityStates: {
        'object-recognition': 'IN_PROGRESS',
        'quantity-one-five': 'UP_NEXT',
        'daily-sequences': 'LATER',
      },
      resultSummary: null,
      lastInteractionAt: '2026-12-08T02:01:50Z',
      updatedAt: '2026-12-08T02:01:55Z',
    },
    openHelpRequest: null,
    ...overrides,
  };
}

describe('Classroom v2.1 16-State Monitor FSM (UX2-05)', () => {
  it('enforces strict priority: OFFLINE > SESSION_STOPPED > HELP_WAITING > HELP_ACK > RELEASING', () => {
    // P1 OFFLINE wins over open help
    const offline = deriveClassroomDeviceState(
      makeDevice({ online: false, openHelpRequest: makeHelp() }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(offline.id).toBe('OFFLINE');
    expect(offline.label).toBe('Offline');
    expect(offline.alertDot).toBeNull();

    // P2 SESSION_STOPPED (Brick Red) via session_stopped OPEN ticket
    const stoppedByTicket = deriveClassroomDeviceState(
      makeDevice({
        openHelpRequest: makeHelp({ status: 'OPEN', reason: 'session_stopped' }),
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(stoppedByTicket.id).toBe('SESSION_STOPPED');
    expect(stoppedByTicket.label).toBe('Session stopped');
    expect(stoppedByTicket.channel).toBe('stop');
    expect(stoppedByTicket.alertDot).toBe('stop');

    // P2 SESSION_STOPPED also triggers from ended_early RESULT screen even if offline ticket not yet posted
    const stoppedByResult = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          resultSummary: {
            state: 'ended_early',
            rewardKind: null,
            skippedItems: 0,
            resting: false,
          },
        },
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(stoppedByResult.id).toBe('SESSION_STOPPED');
    expect(stoppedByResult.channel).toBe('stop');

    // P3 HELP_WAITING (Warm Amber-Orange) when learner taps Ask teacher
    const helpWaiting = deriveClassroomDeviceState(
      makeDevice({ openHelpRequest: makeHelp({ status: 'OPEN', reason: 'learner_button' }) }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(helpWaiting.id).toBe('HELP_WAITING');
    expect(helpWaiting.label).toBe('Needs help');
    expect(helpWaiting.channel).toBe('help');
    expect(helpWaiting.alertDot).toBe('help');

    // P4 HELP_ACK (Calm Slate Blue) applies ONLY to acknowledged mid-activity help; session_stopped stays Brick Red SESSION_STOPPED
    const ackedHelp = deriveClassroomDeviceState(
      makeDevice({
        openHelpRequest: makeHelp({
          status: 'ACKNOWLEDGED',
          reason: 'learner_button',
          acknowledgedAt: '2026-12-08T02:01:30Z',
        }),
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(ackedHelp.id).toBe('HELP_ACK');
    expect(ackedHelp.label).toBe('Teacher coming');
    expect(ackedHelp.channel).toBe('ack');

    // Terminal all_ended completion notice maps cleanly to Forest Green SESSION_ALL_DONE (never HELP_WAITING)
    const allEndedDone = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          planActivityStates: {
            'object-recognition': 'FINISHED',
            'quantity-one-five': 'FINISHED',
            'daily-sequences': 'FINISHED',
          },
          resultSummary: {
            state: 'completed',
            rewardKind: 'STAR',
            skippedItems: 0,
            resting: false,
          },
        },
        openHelpRequest: makeHelp({ status: 'OPEN', reason: 'all_ended' }),
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(allEndedDone.id).toBe('SESSION_ALL_DONE');
    expect(allEndedDone.channel).toBe('done');
    expect(allEndedDone.alertDot).toBeNull();

    // P5 RELEASING
    const releasing = deriveClassroomDeviceState(
      makeDevice({ releaseRequestedAt: '2026-12-08T02:01:55Z' }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(releasing.id).toBe('RELEASING');
    expect(releasing.label).toBe('Ending…');
  });

  it('distinguishes STANDBY, PREPARING, IDLE_STUCK, ON_BREAK, SESSION_ALL_DONE, ACTIVITY_DONE, IN_ACTIVITY, and ON_PLAN', () => {
    // P6 STANDBY
    const standby = deriveClassroomDeviceState(
      makeDevice({ currentContext: null, liveState: null }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS },
    );
    expect(standby.id).toBe('STANDBY');
    expect(standby.subtitle).toBe('Ready for student assignment');

    // P7 PREPARING
    const preparing = deriveClassroomDeviceState(
      makeDevice({
        currentContext: { ...makeDevice().currentContext!, status: 'PREPARED', activatedAt: null },
        liveState: null,
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS },
    );
    expect(preparing.id).toBe('PREPARING');
    expect(preparing.label).toBe('Preparing…');

    // P8 IDLE_STUCK (95s idle -> Warm Amber 'Idle · 1m 35s')
    const idle = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          lastInteractionAt: '2026-12-08T02:00:25Z',
        },
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(idle.id).toBe('IDLE_STUCK');
    expect(idle.label).toBe('Idle · 1m 35s');
    expect(idle.channel).toBe('idle');
    expect(idle.alertDot).toBe('idle');

    // P9 ON_BREAK never triggers Idle even after 10 minutes
    const onBreak = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'BREAK',
          lastInteractionAt: '2026-12-08T01:50:00Z',
          planActivityStates: {
            'object-recognition': 'FINISHED',
            'quantity-one-five': 'IN_PROGRESS',
            'daily-sequences': 'LATER',
          },
        },
      }),
      { idleThresholdSec: 60, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(onBreak.id).toBe('ON_BREAK');
    expect(onBreak.label).toBe('On break · 1/3');
    expect(onBreak.isIdle).toBe(false);

    // P10 SESSION_ALL_DONE (Forest Green 3/3)
    const allDone = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          planActivityStates: {
            'object-recognition': 'FINISHED',
            'quantity-one-five': 'FINISHED',
            'daily-sequences': 'FINISHED',
          },
          resultSummary: {
            state: 'completed',
            rewardKind: 'STAR',
            skippedItems: 0,
            resting: false,
          },
        },
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(allDone.id).toBe('SESSION_ALL_DONE');
    expect(allDone.label).toBe('All done · 3/3');
    expect(allDone.channel).toBe('done');

    // P11 ACTIVITY_DONE (1/3 finished, 2 remaining -> NEVER falsely green All Done!)
    const oneDone = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          planActivityStates: {
            'object-recognition': 'FINISHED',
            'quantity-one-five': 'UP_NEXT',
            'daily-sequences': 'LATER',
          },
          resultSummary: {
            state: 'completed',
            rewardKind: 'STAR',
            skippedItems: 0,
            resting: false,
          },
        },
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(oneDone.id).toBe('ACTIVITY_DONE');
    expect(oneDone.label).toBe('Done 1/3 · Next');
    expect(oneDone.channel).toBe('active');
    expect(oneDone.subtitle).toBe('Everyday objects completed · 2 remaining');

    // P12 IN_ACTIVITY with localized title from bundleCache (no raw slug!)
    const working = deriveClassroomDeviceState(makeDevice(), {
      idleThresholdSec: 90,
      nowServerMs: NOW_MS,
      bundle: sampleBundle,
    });
    expect(working.id).toBe('IN_ACTIVITY');
    expect(working.label).toBe('Working · Q2/5');
    expect(working.subtitle).toBe('Everyday objects · Task 1/3 · Q2/5');

    // P13 ON_PLAN
    const onPlan = deriveClassroomDeviceState(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'PLAN',
          activityId: null,
          itemIndex: null,
          itemCount: null,
          planActivityStates: {
            'object-recognition': 'FINISHED',
            'quantity-one-five': 'UP_NEXT',
            'daily-sequences': 'LATER',
          },
        },
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(onPlan.id).toBe('ON_PLAN');
    expect(onPlan.label).toBe('On plan · 1/3');
  });

  it('surfaces companion Asked help · Resumed chip alongside true task state when studentResumedAt is set', () => {
    const resumed = deriveClassroomDeviceState(
      makeDevice({
        openHelpRequest: makeHelp({
          status: 'OPEN',
          studentResumedAt: '2026-12-08T02:01:40Z',
        }),
      }),
      { idleThresholdSec: 90, nowServerMs: NOW_MS, bundle: sampleBundle },
    );
    expect(resumed.id).toBe('IN_ACTIVITY');
    expect(resumed.label).toBe('Working · Q2/5');
    expect(resumed.resumedHelp?.helpRequestId).toBe('help-1');
    expect(resumed.alertDot).toBeNull();
  });

  it('sorts multi-student alerts into 5 deterministic tiers (Stop > Help > Ack > Resumed > All done)', () => {
    const alerts = [
      makeHelp({
        helpRequestId: 'done-1',
        status: 'OPEN',
        reason: 'all_ended',
        requestedAt: '2026-12-08T02:00:05Z',
      }),
      makeHelp({
        helpRequestId: 'resumed-old',
        status: 'OPEN',
        studentResumedAt: '2026-12-08T02:01:00Z',
      }),
      makeHelp({
        helpRequestId: 'resumed-new',
        status: 'ACKNOWLEDGED',
        acknowledgedAt: '2026-12-08T02:00:50Z',
        studentResumedAt: '2026-12-08T02:01:50Z',
      }),
      makeHelp({
        helpRequestId: 'ack-1',
        status: 'ACKNOWLEDGED',
        acknowledgedAt: '2026-12-08T02:01:10Z',
      }),
      makeHelp({
        helpRequestId: 'stop-new',
        status: 'OPEN',
        reason: 'session_stopped',
        requestedAt: '2026-12-08T02:01:40Z',
      }),
      makeHelp({
        helpRequestId: 'stop-old',
        status: 'OPEN',
        reason: 'session_stopped',
        requestedAt: '2026-12-08T02:00:30Z',
      }),
      makeHelp({
        helpRequestId: 'help-new',
        status: 'OPEN',
        reason: 'learner_button',
        requestedAt: '2026-12-08T02:01:30Z',
      }),
      makeHelp({
        helpRequestId: 'help-old',
        status: 'OPEN',
        reason: 'learner_button',
        requestedAt: '2026-12-08T02:00:10Z',
      }),
    ];

    const sorted = sortClassroomAlerts(alerts);
    expect(sorted.map((item) => item.request.helpRequestId)).toEqual([
      'stop-old',
      'stop-new',
      'help-old',
      'help-new',
      'ack-1',
      'resumed-new',
      'resumed-old',
      'done-1',
    ]);
    expect(sorted.map((item) => item.tier)).toEqual([1, 1, 2, 2, 3, 4, 4, 5]);
    expect(sorted[7].channel).toBe('done');
    expect(sorted[7].isDone).toBe(true);
    expect(formatElapsedDuration(45)).toBe('45s');
    expect(formatElapsedDuration(60)).toBe('1m');
    expect(formatElapsedDuration(95)).toBe('1m 35s');
  });
});

describe('TeacherChimeController WebAudio synthesizer, dedup, 1200ms priority merge & multi-tab lock (UX2-08)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function makeFakeAudio() {
    const frequencies: number[] = [];
    const ctx: MinimalAudioContext = {
      state: 'running',
      currentTime: 0,
      destination: {} as AudioNode,
      resume: vi.fn().mockResolvedValue(undefined),
      createOscillator: () =>
        ({
          type: 'sine',
          frequency: {
            setValueAtTime: (freq: number) => {
              frequencies.push(freq);
            },
          },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        }) as unknown as OscillatorNode,
      createGain: () =>
        ({
          gain: {
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        }) as unknown as GainNode,
    };
    return { ctx, frequencies };
  }

  it('deduplicates event keys and merges concurrent bursts by priority (STOP > HELP > IDLE) within 1200ms', () => {
    const { ctx, frequencies } = makeFakeAudio();
    const controller = new TeacherChimeController({
      mergeWindowMs: 1200,
      batchDelayMs: 40,
      createAudioContext: () => ctx,
      createBroadcastChannel: () => null,
    });
    controller.setEnabled(true);

    // Burst of IDLE + HELP + STOP arriving within 40ms merges into a single STOP settling 5th (392, 392, 293.66, 293.66)
    controller.notify('IDLE', 'idle:dev-1:1');
    controller.notify('HELP', 'help:h-1:t1');
    controller.notify('STOP', 'stop:h-2:t1');
    vi.advanceTimersByTime(50);
    expect(frequencies).toEqual([392, 392, 293.66, 293.66]);

    // Same event key never replays; lower-priority HELP within 1200ms is suppressed
    controller.notify('STOP', 'stop:h-2:t1');
    controller.notify('HELP', 'help:h-3:t2');
    vi.advanceTimersByTime(1100);
    expect(frequencies).toEqual([392, 392, 293.66, 293.66]);

    // After 1200ms window clears, a new HELP plays warm rising Major-3rd (523.25 -> 659.25)
    vi.advanceTimersByTime(200);
    controller.notify('HELP', 'help:h-4:t3');
    vi.advanceTimersByTime(50);
    expect(frequencies.slice(4)).toEqual([523.25, 659.25]);

    // After another 1200ms, DONE plays celebratory triad (C5->E5->G5) and IDLE plays soft A4 (440Hz)
    vi.advanceTimersByTime(1300);
    controller.notify('DONE', 'done:h-5:t4');
    vi.advanceTimersByTime(50);
    expect(frequencies.slice(6)).toEqual([523.25, 659.25, 783.99]);

    vi.advanceTimersByTime(1300);
    controller.notify('IDLE', 'idle:dev-2:2');
    vi.advanceTimersByTime(50);
    expect(frequencies.slice(9)).toEqual([440]);
    controller.dispose();
  });

  it('prevents double chime across multiple teacher tabs via BroadcastChannel', () => {
    const peers: Array<{ onmessage: ((ev: MessageEvent) => void) | null }> = [];
    const createChannel = () => {
      const peer = {
        onmessage: null as ((ev: MessageEvent) => void) | null,
        postMessage(msg: unknown) {
          for (const other of peers) {
            if (other !== peer) other.onmessage?.({ data: msg } as MessageEvent);
          }
        },
        close: vi.fn(),
      };
      peers.push(peer);
      return peer;
    };

    const audioA = makeFakeAudio();
    const audioB = makeFakeAudio();
    const tabA = new TeacherChimeController({
      batchDelayMs: 20,
      createAudioContext: () => audioA.ctx,
      createBroadcastChannel: createChannel,
    });
    const tabB = new TeacherChimeController({
      batchDelayMs: 60,
      createAudioContext: () => audioB.ctx,
      createBroadcastChannel: createChannel,
    });
    tabA.setEnabled(true);
    tabB.setEnabled(true);

    tabA.notify('HELP', 'help:shared:t1');
    tabB.notify('HELP', 'help:shared:t1');

    vi.advanceTimersByTime(100);
    expect(audioA.frequencies).toEqual([523.25, 659.25]);
    expect(audioB.frequencies).toEqual([]);

    tabA.dispose();
    tabB.dispose();
  });
});
