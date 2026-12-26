import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../../api/client';
import { subscribeClassroomStream, type RealtimeTransportMode } from '../../api/sse';
import type {
  Activity,
  ClassroomDevice,
  ClassroomEvent,
  HelpRequest,
  KioskSession,
} from '../../api/types';
import { PairDevice } from '../learning/PairDevice';
import { KioskAskTeacherCard, KioskCornerBadge, KioskStandby } from '../learning/KioskChrome';
import { LearningStage } from '../learning/LearningStage';
import { learnerCopy } from '../learning/learner-copy';
import {
  ClassroomHelpAlertStrip,
  ClassroomHelpDock,
  computeDeviceIdleStatus,
  shouldSurfaceForceRelease,
} from './ClassroomEventContext';
import { buildPlanActivityStates, summarizePlanStates } from '../learning/plan-states';
import { computeInitialDeviceSelection } from './AssignTabletsDialog';
import { consumeResumedAttempt, markResumedAttempt } from '../../storage/session-handover';
import { MockRepository } from '../../mocks/repository';
import content from '../../mocks/activities.json';

const activities = content.activities as Activity[];

const sampleKioskSession: KioskSession = {
  mode: 'KIOSK',
  ownerTeacherId: '00000000-0000-4000-8000-000000000001',
  classroomDeviceId: '00000000-0000-4000-8000-000000000002',
  deviceId: '00000000-0000-4000-8000-000000000003',
  deviceLabel: 'Tablet 1',
  contextId: '00000000-0000-4000-8000-000000000004',
  expiresAt: '2099-01-01T00:00:00Z',
};

describe('Classroom v2 SSE Resilience, Kiosk UX, Idle Escalation, and Silent Inert Observer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('location', new URL('https://localhost:43429/pair?code=K7M-4PX'));
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('document', {
      hidden: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('subscribeClassroomStream receives named SSE events and probes /auth/session once on CLOSED to separate 401 revocation from 5s polling fallback', async () => {
    class FakeEventSource {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 2;
      static instances: FakeEventSource[] = [];
      readyState = FakeEventSource.CONNECTING;
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onmessage: ((ev: Event) => void) | null = null;
      listeners = new Map<string, Set<(ev: Event) => void>>();
      closed = false;

      constructor(
        public url: string,
        public init?: EventSourceInit,
      ) {
        FakeEventSource.instances.push(this);
      }
      addEventListener(type: string, fn: (ev: Event) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(fn);
      }
      emitNamed(type: string, payload: unknown, lastEventId = '') {
        const event = { data: JSON.stringify(payload), lastEventId } as unknown as Event;
        for (const fn of this.listeners.get(type) ?? []) fn(event);
      }
      close() {
        this.closed = true;
        this.readyState = FakeEventSource.CLOSED;
      }
    }

    vi.stubGlobal('EventSource', FakeEventSource);
    const sessionSpy = vi.spyOn(api, 'session').mockResolvedValue(sampleKioskSession);

    const received: ClassroomEvent[] = [];
    const modes: RealtimeTransportMode[] = [];
    const onResync = vi.fn();
    const onAuthRevoked = vi.fn();

    const unsubscribe = subscribeClassroomStream({
      url: '/api/v1/kiosk/events',
      expectedMode: 'KIOSK',
      ownerTeacherId: sampleKioskSession.ownerTeacherId,
      classroomDeviceId: sampleKioskSession.classroomDeviceId,
      pollIntervalMs: 5000,
      forceEventSource: true,
      onEvent: (e) => received.push(e),
      onResync,
      onAuthRevoked,
      onTransportChange: (m) => modes.push(m),
    });

    const es = FakeEventSource.instances[0];
    expect(es.url).toBe('/api/v1/kiosk/events');
    es.readyState = FakeEventSource.OPEN;
    es.onopen?.();
    expect(modes.at(-1)).toBe('sse');

    // Named Spring SseEmitter event delivered & duplicate lastEventId ignored
    es.emitNamed(
      'help_acknowledged',
      { eventType: 'help_acknowledged', occurredAt: '2026-12-08T01:00:00Z' },
      'evt-1',
    );
    es.emitNamed(
      'help_acknowledged',
      { eventType: 'help_acknowledged', occurredAt: '2026-12-08T01:00:00Z' },
      'evt-1',
    );
    expect(received).toHaveLength(1);
    expect(received[0].eventType).toBe('help_acknowledged');

    // Simulate reverse-proxy blocking SSE (CLOSED while session is still 200 KIOSK) -> 5s polling fallback
    es.readyState = FakeEventSource.CLOSED;
    es.onerror?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(sessionSpy).toHaveBeenCalledTimes(1);
    expect(onAuthRevoked).not.toHaveBeenCalled();
    expect(modes.at(-1)).toBe('polling');
    expect(onResync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5000);
    expect(onResync).toHaveBeenCalledTimes(2);
    unsubscribe();

    // Second subscription: when /auth/session returns ANONYMOUS (unpaired), revokes immediately without polling
    sessionSpy.mockResolvedValueOnce({ mode: 'ANONYMOUS' });
    const onRevoked2 = vi.fn();
    const onResync2 = vi.fn();
    const unsub2 = subscribeClassroomStream({
      url: '/api/v1/kiosk/events',
      expectedMode: 'KIOSK',
      ownerTeacherId: sampleKioskSession.ownerTeacherId,
      classroomDeviceId: sampleKioskSession.classroomDeviceId,
      pollIntervalMs: 5000,
      forceEventSource: true,
      onEvent: () => undefined,
      onResync: onResync2,
      onAuthRevoked: onRevoked2,
    });
    const es2 = FakeEventSource.instances[1];
    es2.readyState = FakeEventSource.CLOSED;
    es2.onerror?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(onRevoked2).toHaveBeenCalledWith({ mode: 'ANONYMOUS' });
    await vi.advanceTimersByTimeAsync(10000);
    expect(onResync2).not.toHaveBeenCalled();
    unsub2();

    // Third subscription: 401 ApiError also triggers onAuthRevoked
    sessionSpy.mockRejectedValueOnce(
      new ApiError(401, {
        type: 'about:blank',
        title: 'Unauthorized',
        status: 401,
        code: 'AUTH_REQUIRED',
        detail: 'Unpaired',
        requestId: 'req-1',
      }),
    );
    const onRevoked3 = vi.fn();
    const unsub3 = subscribeClassroomStream({
      url: '/api/v1/kiosk/events',
      expectedMode: 'KIOSK',
      ownerTeacherId: sampleKioskSession.ownerTeacherId,
      forceEventSource: true,
      onEvent: () => undefined,
      onResync: () => undefined,
      onAuthRevoked: onRevoked3,
    });
    const es3 = FakeEventSource.instances[2];
    es3.readyState = FakeEventSource.CLOSED;
    es3.onerror?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(onRevoked3).toHaveBeenCalledWith({ mode: 'ANONYMOUS' });
    unsub3();
  });

  it('PairDevice auto-fills ?code=, omits password prompts, warns on BR-43 re-pair, and guides single-PC teacher tabs', () => {
    const anonHtml = renderToStaticMarkup(
      createElement(PairDevice, {
        session: { mode: 'ANONYMOUS' },
        onSession: vi.fn(),
      }),
    );
    expect(anonHtml).toContain('value="K7M-4PX"');
    expect(anonHtml).toContain('Pair this tablet');
    expect(anonHtml).not.toContain('type="password"');

    const replaceHtml = renderToStaticMarkup(
      createElement(PairDevice, {
        session: sampleKioskSession,
        onSession: vi.fn(),
      }),
    );
    expect(replaceHtml).toContain('Already paired as Tablet 1');
    expect(replaceHtml).toContain('I want to pair this tablet to the new classroom code');
    expect(replaceHtml).toContain('Return to Kiosk');

    const teacherTabHtml = renderToStaticMarkup(
      createElement(PairDevice, {
        session: {
          mode: 'TEACHER',
          teacherId: sampleKioskSession.ownerTeacherId,
          username: 'teacher',
          displayName: 'Teacher Demo',
          expiresAt: '2099-01-01T00:00:00Z',
        },
        onSession: vi.fn(),
      }),
    );
    expect(teacherTabHtml).toContain('This window is signed in as a teacher');
    expect(teacherTabHtml).toContain('Back to Classroom');
    // Live copy-status bubble sits outside <button> per Modern Web Guidance
    expect(teacherTabHtml).toContain('<span class="copy-status-bubble" role="status"></span>');
  });

  it('KioskStandby, KioskCornerBadge, and bilingual EN/BM KioskAskTeacherCard remain calm, distraction-free, and password-free', () => {
    const standbyHtml = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(KioskCornerBadge, {
          session: { ...sampleKioskSession, deviceLabel: 'Tablet 3', contextId: null },
          online: true,
          onSession: vi.fn(),
        }),
        createElement(KioskStandby, {
          deviceLabel: 'Tablet 3',
          online: true,
        }),
      ),
    );
    expect(standbyHtml).toContain('Tablet 3');
    expect(standbyHtml).toContain('Ready for your teacher');
    expect(standbyHtml).toContain('Adult maintenance: press and hold for 3 seconds');
    expect(standbyHtml).not.toContain('/login');
    expect(standbyHtml).not.toContain('type="password"');

    const ackHelp: HelpRequest = {
      helpRequestId: '00000000-0000-4000-8000-000000000099',
      classroomDeviceId: sampleKioskSession.classroomDeviceId,
      deviceLabel: 'Tablet 1',
      contextId: sampleKioskSession.contextId ?? null,
      studentId: '00000000-0000-4000-8000-000000000088',
      studentAlias: 'Aiman',
      status: 'ACKNOWLEDGED',
      reason: 'learner_button',
      requestedAt: '2026-12-08T01:00:00Z',
      acknowledgedAt: '2026-12-08T01:00:10Z',
      resolvedAt: null,
      studentResumedAt: null,
    };

    const enAskAck = renderToStaticMarkup(
      createElement(KioskAskTeacherCard, {
        locale: 'en',
        studentAlias: ackHelp.studentAlias,
        helpRequest: { status: ackHelp.status },
        busy: false,
        onContinueLearning: vi.fn(),
      }),
    );
    expect(enAskAck).toContain('Your teacher is on the way.');
    expect(enAskAck).toContain('Continue learning');
    expect(enAskAck).not.toContain('type="password"');

    const msAskOpen = renderToStaticMarkup(
      createElement(KioskAskTeacherCard, {
        locale: 'ms',
        studentAlias: ackHelp.studentAlias,
        helpRequest: { status: 'OPEN' },
        busy: false,
        onContinueLearning: vi.fn(),
      }),
    );
    expect(msAskOpen).toContain('Guru anda telah dimaklumkan');
    expect(msAskOpen).toContain('Teruskan belajar');
    expect(msAskOpen).not.toContain('type="password"');

    const msAskAck = renderToStaticMarkup(
      createElement(KioskAskTeacherCard, {
        locale: 'ms',
        studentAlias: ackHelp.studentAlias,
        helpRequest: { status: 'ACKNOWLEDGED' },
        busy: false,
        onContinueLearning: vi.fn(),
      }),
    );
    expect(msAskAck).toContain('Guru anda sedang datang');
  });

  it('computeDeviceIdleStatus highlights stuck ATTEMPT/PLAN past 60s/90s/120s while excluding voluntary BREAK, RESULT, STANDBY, paused, and Off', () => {
    const nowMs = Date.parse('2026-12-08T02:02:00Z');
    const hundredSecAgo = '2026-12-08T02:00:20Z';

    const makeDevice = (
      screen: NonNullable<ClassroomDevice['liveState']>['screen'],
      paused = false,
      online = true,
    ): Pick<ClassroomDevice, 'online' | 'currentContext' | 'liveState'> => ({
      online,
      currentContext: {
        contextId: 'ctx-1',
        status: 'ACTIVE',
        bundleDigest: '0'.repeat(64),
        plannedActivityCount: 2,
        createdAt: '2026-12-08T02:00:00Z',
        activatedAt: '2026-12-08T02:00:01Z',
      },
      liveState: {
        classroomDeviceId: 'dev-1',
        screen,
        contextId: 'ctx-1',
        activityId: 'object-recognition',
        activityVersion: 1,
        attemptId: 'att-1',
        itemIndex: 0,
        itemCount: 4,
        displaySeed: 'seed-1',
        stage: {
          selectedChoiceId: null,
          orderedChoiceIds: ['a', 'b'],
          helpStep: 0,
          hinted: false,
          demonstrated: false,
          terminal: false,
          feedbackKind: 'NONE',
          blockReason: 'NONE',
          soundEnabled: false,
          paused,
        },
        planActivityStates: null,
        resultSummary: null,
        lastInteractionAt: hundredSecAgo,
        updatedAt: '2026-12-08T02:01:55Z',
      },
    });

    expect(computeDeviceIdleStatus(makeDevice('ATTEMPT'), 90, nowMs)).toEqual({
      isIdle: true,
      idleSeconds: 100,
    });
    expect(computeDeviceIdleStatus(makeDevice('ATTEMPT'), 120, nowMs).isIdle).toBe(false);
    expect(computeDeviceIdleStatus(makeDevice('ATTEMPT'), null, nowMs).isIdle).toBe(false);
    expect(computeDeviceIdleStatus(makeDevice('PLAN'), 60, nowMs).isIdle).toBe(true);

    // Voluntary BREAK, RESULT, ASKING_TEACHER, paused, and offline NEVER trigger Idle/Stuck alarm
    expect(computeDeviceIdleStatus(makeDevice('BREAK'), 60, nowMs).isIdle).toBe(false);
    expect(computeDeviceIdleStatus(makeDevice('RESULT'), 60, nowMs).isIdle).toBe(false);
    expect(computeDeviceIdleStatus(makeDevice('ASKING_TEACHER'), 60, nowMs).isIdle).toBe(false);
    expect(computeDeviceIdleStatus(makeDevice('ATTEMPT', true), 60, nowMs).isIdle).toBe(false);
    expect(computeDeviceIdleStatus(makeDevice('ATTEMPT', false, false), 60, nowMs).isIdle).toBe(
      false,
    );

    // 8-second escalation for Force release now
    expect(shouldSurfaceForceRelease(null, true, nowMs)).toBe(false);
    expect(shouldSurfaceForceRelease('2026-12-08T02:01:55Z', true, nowMs)).toBe(false);
    expect(shouldSurfaceForceRelease('2026-12-08T02:01:52Z', true, nowMs)).toBe(true);
    expect(shouldSurfaceForceRelease('2026-12-08T02:01:59Z', false, nowMs)).toBe(true);
  });

  it('ClassroomHelpAlertStrip surfaces Observe and Acknowledge across teacher pages', () => {
    const stripHtml = renderToStaticMarkup(
      createElement(ClassroomHelpAlertStrip, {
        requests: [
          {
            helpRequestId: 'help-1',
            classroomDeviceId: 'dev-1',
            deviceLabel: 'Tablet 2',
            contextId: 'ctx-1',
            studentId: 'stu-1',
            studentAlias: 'Siti',
            status: 'OPEN',
            reason: 'learner_button',
            requestedAt: '2026-12-08T02:00:00Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: null,
          },
        ],
        onAcknowledge: vi.fn(),
      }),
    );
    expect(stripHtml).toContain('Tablet 2');
    expect(stripHtml).toContain('Siti');
    expect(stripHtml).toContain('Observe');
    expect(stripHtml).toContain('Acknowledge');
    expect(stripHtml).toContain('data-alert-channel="help"');

    // Single-student session_stopped dock shows ONLY Observe + End & release (ZERO Acknowledge / Resolve help)
    const stopStripHtml = renderToStaticMarkup(
      createElement(ClassroomHelpDock, {
        requests: [
          {
            helpRequestId: 'stop-only',
            classroomDeviceId: 'dev-stop',
            deviceLabel: 'Tablet 4',
            contextId: 'ctx-stop',
            studentId: 'stu-stop',
            studentAlias: 'Mei Ling',
            status: 'OPEN',
            reason: 'session_stopped',
            requestedAt: '2026-12-08T02:00:00Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: null,
          },
        ],
      }),
    );
    expect(stopStripHtml).toContain('data-alert-channel="stop"');
    expect(stopStripHtml).toContain('End &amp; release');
    expect(stopStripHtml).not.toContain('Acknowledge');
    expect(stopStripHtml).not.toContain('Mark helped');

    // Single-student all_ended dock renders Forest Green Done with Finish & release (never orange Help)
    const doneStripHtml = renderToStaticMarkup(
      createElement(ClassroomHelpDock, {
        requests: [
          {
            helpRequestId: 'done-only',
            classroomDeviceId: 'dev-done',
            deviceLabel: 'Tablet 5',
            contextId: 'ctx-done',
            studentId: 'stu-done',
            studentAlias: 'Nurul',
            status: 'OPEN',
            reason: 'all_ended',
            requestedAt: '2026-12-08T02:00:00Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: null,
          },
        ],
      }),
    );
    expect(doneStripHtml).toContain('data-alert-channel="done"');
    expect(doneStripHtml).toContain('finished all activities');
    expect(doneStripHtml).toContain('Finish &amp; release');
    expect(doneStripHtml).not.toContain('Acknowledge');

    // Multi-student concurrent dock renders Brick Red Stop + Warm Amber Help + Calm Slate Blue Resumed + Forest Green Done
    const multiHtml = renderToStaticMarkup(
      createElement(ClassroomHelpDock, {
        requests: [
          {
            helpRequestId: 'done-1',
            classroomDeviceId: 'dev-4',
            deviceLabel: 'Tablet 4',
            contextId: 'ctx-4',
            studentId: 'stu-4',
            studentAlias: 'Nurul',
            status: 'OPEN',
            reason: 'all_ended',
            requestedAt: '2026-12-08T02:00:02Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: null,
          },
          {
            helpRequestId: 'help-resumed',
            classroomDeviceId: 'dev-3',
            deviceLabel: 'Tablet 3',
            contextId: 'ctx-3',
            studentId: 'stu-3',
            studentAlias: 'Bala',
            status: 'OPEN',
            reason: 'learner_button',
            requestedAt: '2026-12-08T02:00:00Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: '2026-12-08T02:00:40Z',
          },
          {
            helpRequestId: 'stop-1',
            classroomDeviceId: 'dev-2',
            deviceLabel: 'Tablet 2',
            contextId: 'ctx-2',
            studentId: 'stu-2',
            studentAlias: 'Siti',
            status: 'OPEN',
            reason: 'session_stopped',
            requestedAt: '2026-12-08T02:00:10Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: null,
          },
          {
            helpRequestId: 'help-1',
            classroomDeviceId: 'dev-1',
            deviceLabel: 'Tablet 1',
            contextId: 'ctx-1',
            studentId: 'stu-1',
            studentAlias: 'Aina',
            status: 'OPEN',
            reason: 'learner_button',
            requestedAt: '2026-12-08T02:00:05Z',
            acknowledgedAt: null,
            resolvedAt: null,
            studentResumedAt: null,
          },
        ],
      }),
    );
    expect(multiHtml).toContain('1 Help');
    expect(multiHtml).toContain('1 Stopped');
    expect(multiHtml).toContain('1 Resumed');
    expect(multiHtml).toContain('1 Done');
    expect(multiHtml).toContain('Acknowledge all');
    expect(multiHtml).toContain('Dismiss resumed');
    expect(multiHtml).toContain('Show all (4)');
    expect(multiHtml).toContain('Observe Aina (Tablet 1)');
    expect(multiHtml).toContain('Observe Siti (Tablet 2)');
    expect(multiHtml).toContain('Release Siti (Tablet 2)');
    expect(multiHtml).toContain('Release Nurul (Tablet 4)');
    expect(multiHtml).toContain('Dismiss Bala (Tablet 3)');

    // buildPlanActivityStates maps multi-activity progress accurately
    const states = buildPlanActivityStates(
      {
        contextId: 'ctx-plan',
        activities: [activities[0], activities[1], activities[2]],
      },
      [
        {
          envelope: {
            contextId: 'ctx-plan',
            attemptId: 'att-1',
            activityId: activities[0].id,
            activityVersion: 1,
            endReason: 'FINISHED',
          },
          terminal: true,
        },
        {
          envelope: {
            contextId: 'ctx-plan',
            attemptId: 'att-2',
            activityId: activities[1].id,
            activityVersion: 1,
            endReason: 'STOPPED',
          },
          terminal: true,
        },
      ] as unknown as Parameters<typeof buildPlanActivityStates>[1],
    );
    expect(states).toEqual({
      [activities[0].id]: 'FINISHED',
      [activities[1].id]: 'ENDED_EARLY',
      [activities[2].id]: 'UP_NEXT',
    });
    expect(summarizePlanStates(states)).toEqual({
      total: 3,
      finished: 1,
      stopped: 1,
      inProgress: 0,
      remaining: 1,
    });
  });

  it('LearningStage observerMode renders inert, silent read-only mirror with zero speaker buttons and zero aria-live inside inert DOM', () => {
    const en = learnerCopy('en');
    const item = activities[0].items[0];
    const selectedChoiceId = item.type === 'SELECT_ONE' ? item.choices[0].id : undefined;
    const observerHtml = renderToStaticMarkup(
      createElement(LearningStage, {
        item,
        optionCount: 3,
        selected: selectedChoiceId,
        order: [],
        hinted: true,
        demonstrated: false,
        terminal: false,
        feedback: en.attempt.tryAgain,
        sound: true,
        observerMode: true,
        replayLabel: en.supports.replay,
        turnOnAndReplayLabel: en.supports.turnOnAndReplay,
        onReplay: vi.fn(),
        onEnableAndReplay: vi.fn(),
        onChoose: vi.fn(),
        onUndo: vi.fn(),
        onCheck: vi.fn(),
        onExampleDone: vi.fn(),
      }),
    );

    expect(observerHtml).toContain('class="learning-stage-observer"');
    expect(observerHtml).toContain('inert=""');
    expect(observerHtml).toContain('data-observer-mode="true"');
    expect(observerHtml).not.toContain('instruction-speaker-button');
    expect(observerHtml).not.toContain('aria-live');
    expect(observerHtml).not.toContain('role="status"');
    expect(observerHtml).toContain(en.attempt.tryAgain);
  });

  it('computeInitialDeviceSelection prevents multi-student collision on a single preselected Standby tablet (MD-SUP-07)', () => {
    const standby = [{ classroomDeviceId: 'dev-1' }, { classroomDeviceId: 'dev-2' }];
    const multiRows = [
      { student: { id: 's-1' }, plan: { entries: [{ activityId: 'a1' }] } },
      { student: { id: 's-2' }, plan: { entries: [{ activityId: 'a1' }] } },
      { student: { id: 's-3' }, plan: { entries: [] } },
    ];

    // Single-tablet Classroom Wall "Assign student" leaves all rows unselected when >1 student
    expect(computeInitialDeviceSelection(multiRows, standby, 'dev-1')).toEqual({
      's-1': '',
      's-2': '',
      's-3': '',
    });

    // Single-student dispatch preselects the requested Standby tablet
    expect(computeInitialDeviceSelection([multiRows[0]], standby, 'dev-2')).toEqual({
      's-1': 'dev-2',
    });

    // Batch dispatch assigns distinct Standby tablets 1-to-1 and skips 0-entry plans
    expect(computeInitialDeviceSelection(multiRows, standby)).toEqual({
      's-1': 'dev-1',
      's-2': 'dev-2',
      's-3': '',
    });
  });

  it('markResumedAttempt clears paused overlay exactly once on Ask teacher resume (MD-SUP-06)', () => {
    markResumedAttempt('attempt-resume-1');
    expect(consumeResumedAttempt('attempt-resume-1')).toBe(true);
    expect(consumeResumedAttempt('attempt-resume-1')).toBe(false);
    expect(consumeResumedAttempt('attempt-other')).toBe(false);
  });

  it('MockRepository persistent mode does not leak X-PPDK-MOCK-CLIENT session into a fresh default tab (MD-SUP-14)', async () => {
    const store = new Map<string, string>();
    const tabStore = new Map<string, string>();
    const fakeStorage = (map: Map<string, string>) => ({
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size;
      },
    });
    const prevLocal = globalThis.localStorage;
    const prevSession = globalThis.sessionStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: fakeStorage(store),
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: fakeStorage(tabStore),
    });
    try {
      const repo = new MockRepository(true);
      const auxHeaders = { 'X-PPDK-MOCK-CLIENT': 'demo-fixture-teacher' };
      const csrfRes = await repo.dispatch(
        'readCsrf',
        new Request('http://mock.local/api/v1/auth/csrf', { headers: auxHeaders }),
        {},
      );
      const csrf = (csrfRes.body as { token: string }).token;
      const loginRes = await repo.dispatch(
        'login',
        new Request('http://mock.local/api/v1/auth/login', {
          method: 'POST',
          headers: { ...auxHeaders, 'Content-Type': 'application/json', 'X-CSRF-TOKEN': csrf },
          body: JSON.stringify({ username: 'teacher', password: 'virtual-password' }),
        }),
        {},
      );
      expect((loginRes.body as { mode: string }).mode).toBe('TEACHER');

      // Fresh default tab (empty sessionStorage, no X-PPDK-MOCK-CLIENT header) must stay ANONYMOUS
      const defaultSession = await repo.dispatch(
        'readSession',
        new Request('http://mock.local/api/v1/auth/session'),
        {},
      );
      expect((defaultSession.body as { mode: string }).mode).toBe('ANONYMOUS');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLocal });
      Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: prevSession,
      });
    }
  });
});
