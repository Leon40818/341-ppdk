import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Activity, Bundle, ClassroomDevice, HelpRequest } from '../../api/types';
import content from '../../mocks/activities.json';
import { deriveClassroomDeviceState } from './device-state';
import { MiniLiveCanvas } from './MiniLiveCanvas';
import {
  ObserverSwitcherBar,
  resolveAdjacentObserverDeviceId,
  shouldIgnoreObserverShortcut,
  sortDevicesForObserverSwitcher,
} from './ObserverSwitcherBar';

const activities = content.activities as Activity[];
const selectActivity = activities.find((a) => a.type === 'SELECT_ONE')!;
const orderActivity = activities.find((a) => a.type === 'ORDER_STEPS')!;

const NOW_ISO = '2026-12-08T02:02:00Z';
const NOW_MS = Date.parse(NOW_ISO);

const sampleBundle: Bundle = {
  contextId: 'ctx-mini-1',
  bundleDigest: 'a'.repeat(64),
  planRevisionId: 'rev-1',
  student: {
    id: 'stu-1',
    alias: 'Aina',
    avatarKey: 'AVATAR_1',
    ownerTeacherId: 't-1',
    settings: {
      optionCount: 3,
      soundEnabled: true,
      celebrationEnabled: true,
      rewardKind: 'STAR',
      language: 'en',
    },
  },
  settings: {
    optionCount: 3,
    soundEnabled: true,
    celebrationEnabled: true,
    rewardKind: 'STAR',
    language: 'en',
  },
  activities: [selectActivity, orderActivity],
} as unknown as Bundle;

function makeHelp(overrides: Partial<HelpRequest> = {}): HelpRequest {
  return {
    helpRequestId: 'help-1',
    classroomDeviceId: 'dev-1',
    deviceLabel: 'Tablet 1',
    contextId: 'ctx-mini-1',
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

function makeDevice(overrides: Partial<ClassroomDevice> = {}): ClassroomDevice {
  return {
    classroomDeviceId: 'dev-1',
    ownerTeacherId: 't-1',
    deviceId: 'client-dev-1',
    label: 'Tablet 1',
    status: 'PAIRED',
    version: 1,
    online: true,
    pairedAt: '2026-12-08T01:00:00Z',
    lastSeenAt: '2026-12-08T02:01:55Z',
    releaseRequestedAt: null,
    currentStudent: {
      id: 'stu-1',
      alias: 'Aina',
      avatarKey: 'AVATAR_1',
      language: 'en',
    },
    currentContext: {
      contextId: 'ctx-mini-1',
      status: 'ACTIVE',
      bundleDigest: 'a'.repeat(64),
      plannedActivityCount: 2,
      createdAt: '2026-12-08T02:00:00Z',
      activatedAt: '2026-12-08T02:00:05Z',
    },
    liveState: {
      classroomDeviceId: 'dev-1',
      screen: 'ATTEMPT',
      contextId: 'ctx-mini-1',
      activityId: selectActivity.id,
      activityVersion: selectActivity.version,
      attemptId: 'att-1',
      itemIndex: 0,
      itemCount: selectActivity.itemCount,
      displaySeed: 'ctx-mini-1:' + selectActivity.id,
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
        [selectActivity.id]: 'IN_PROGRESS',
        [orderActivity.id]: 'LATER',
      },
      resultSummary: null,
      lastInteractionAt: '2026-12-08T02:01:50Z',
      updatedAt: '2026-12-08T02:01:55Z',
    },
    openHelpRequest: null,
    ...overrides,
  };
}

function renderMini(device: ClassroomDevice, bundle: Bundle | null = sampleBundle) {
  const fsm = deriveClassroomDeviceState(device, {
    idleThresholdSec: 90,
    nowServerMs: NOW_MS,
    bundle,
  });
  return {
    fsm,
    html: renderToStaticMarkup(
      createElement(MiniLiveCanvas, {
        device,
        bundle,
        fsm,
        lastSeenSeconds: 18,
        onObserve: vi.fn(),
      }),
    ),
  };
}

describe('MiniLiveCanvas (UX2-06) state rendering & accessibility invariants', () => {
  it('renders equal-height inert canvas with sibling button (zero nested buttons and zero live regions) across all states', () => {
    // STANDBY
    const standby = renderMini(
      makeDevice({ currentContext: null, currentStudent: null, liveState: null }),
      null,
    );
    expect(standby.fsm.id).toBe('STANDBY');
    expect(standby.html).toContain('data-mini-state="STANDBY"');
    expect(standby.html).toContain('Ready for student assignment');
    expect(standby.html).toContain('inert=""');
    expect(standby.html).toContain('aria-hidden="true"');
    expect(standby.html).toContain('class="mini-live-canvas-hit"');
    expect(standby.html).not.toContain('role="status"');

    // PREPARING
    const preparing = renderMini(
      makeDevice({
        currentContext: { ...makeDevice().currentContext!, status: 'PREPARED', activatedAt: null },
        liveState: null,
      }),
      null,
    );
    expect(preparing.fsm.id).toBe('PREPARING');
    expect(preparing.html).toContain('Preparing activities on Tablet 1');

    // ON_PLAN with planActivityStates
    const onPlan = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'PLAN',
          activityId: null,
          itemIndex: null,
          planActivityStates: {
            [selectActivity.id]: 'FINISHED',
            [orderActivity.id]: 'UP_NEXT',
          },
        },
      }),
    );
    expect(onPlan.fsm.id).toBe('ON_PLAN');
    expect(onPlan.html).toContain(selectActivity.title);
    expect(onPlan.html).toContain('Finished');
    expect(onPlan.html).toContain('Up next');

    // IN_ACTIVITY (SELECT_ONE with hint + feedback)
    const selectStage = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          stage: {
            ...makeDevice().liveState!.stage!,
            helpStep: 1,
            hinted: true,
            feedbackKind: 'TRY_AGAIN',
          },
        },
      }),
    );
    expect(selectStage.fsm.id).toBe('IN_ACTIVITY');
    expect(selectStage.html).toContain(selectActivity.items[0].instruction);
    expect(selectStage.html).toContain('Try again');
    expect(selectStage.html).toContain('data-help-dimmed="true"');
    expect(selectStage.html).not.toContain('<h1');

    // IN_ACTIVITY (ORDER_STEPS with placed order card)
    const firstOrderItem = orderActivity.items[0];
    const placedId = firstOrderItem.type === 'ORDER_STEPS' ? firstOrderItem.cards[0].id : '';
    const orderStage = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          activityId: orderActivity.id,
          activityVersion: orderActivity.version,
          itemIndex: 0,
          itemCount: orderActivity.itemCount,
          stage: {
            ...makeDevice().liveState!.stage!,
            orderedChoiceIds: [placedId],
          },
        },
      }),
    );
    expect(orderStage.html).toContain(firstOrderItem.instruction);
    expect(orderStage.html).toContain('order-slots');

    // ON_BREAK renders frosted pause overlay over visible stage
    const onBreak = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'BREAK',
          stage: { ...makeDevice().liveState!.stage!, paused: true },
        },
      }),
    );
    expect(onBreak.fsm.id).toBe('ON_BREAK');
    expect(onBreak.html).toContain('data-mirror-overlay="ON_BREAK"');
    expect(onBreak.html).toContain(selectActivity.items[0].instruction);
    expect(onBreak.html).toContain('Aina is taking a break');

    // ACTIVITY_DONE & SESSION_ALL_DONE
    const activityDone = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          planActivityStates: {
            [selectActivity.id]: 'FINISHED',
            [orderActivity.id]: 'UP_NEXT',
          },
          resultSummary: {
            state: 'completed',
            rewardKind: 'STAR',
            skippedItems: 0,
            resting: false,
          },
        },
      }),
    );
    expect(activityDone.fsm.id).toBe('ACTIVITY_DONE');
    expect(activityDone.html).toContain('Activity completed');

    const allDone = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          planActivityStates: {
            [selectActivity.id]: 'FINISHED',
            [orderActivity.id]: 'FINISHED',
          },
          resultSummary: {
            state: 'completed',
            rewardKind: 'STAR',
            skippedItems: 0,
            resting: false,
          },
        },
      }),
    );
    expect(allDone.fsm.id).toBe('SESSION_ALL_DONE');
    expect(allDone.html).toContain('is-all-done');

    // SESSION_STOPPED Brick Red stop card on teacher monitor mirror
    const stopped = renderMini(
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
        openHelpRequest: makeHelp({ reason: 'session_stopped', status: 'OPEN' }),
      }),
    );
    expect(stopped.fsm.id).toBe('SESSION_STOPPED');
    expect(stopped.html).toContain('live-mirror-stopped');
    expect(stopped.html).toContain('Session stopped');

    // HELP_WAITING & HELP_ACK keep stage underneath + top semantic overlay ribbon
    const helpWaiting = renderMini(
      makeDevice({ openHelpRequest: makeHelp({ status: 'OPEN', reason: 'learner_button' }) }),
    );
    expect(helpWaiting.fsm.id).toBe('HELP_WAITING');
    expect(helpWaiting.html).toContain('data-mirror-overlay="HELP_WAITING"');
    expect(helpWaiting.html).toContain(selectActivity.items[0].instruction);

    const helpAck = renderMini(
      makeDevice({
        openHelpRequest: makeHelp({
          status: 'ACKNOWLEDGED',
          acknowledgedAt: '2026-12-08T02:01:30Z',
        }),
      }),
    );
    expect(helpAck.fsm.id).toBe('HELP_ACK');
    expect(helpAck.html).toContain('data-mirror-overlay="HELP_ACK"');

    // OFFLINE keeps dimmed last-known canvas + offline veil
    const offline = renderMini(makeDevice({ online: false }));
    expect(offline.fsm.id).toBe('OFFLINE');
    expect(offline.html).toContain('data-mirror-overlay="OFFLINE"');
    expect(offline.html).toContain(selectActivity.items[0].instruction);
    expect(offline.html).toContain('Last seen 18s ago');
  });

  it('keeps all_ended as Forest Green SESSION_ALL_DONE (never HELP_WAITING), avoids fabricating activity titles, tags ORDER_STEPS, and shows informative cold-load fallback', () => {
    // SESSION_ALL_DONE with `all_ended` notification stays Forest Green SESSION_ALL_DONE with zero Help ribbon
    const allDoneWithNotice = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'RESULT',
          planActivityStates: {
            [selectActivity.id]: 'FINISHED',
            [orderActivity.id]: 'FINISHED',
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
    );
    expect(allDoneWithNotice.fsm.id).toBe('SESSION_ALL_DONE');
    expect(allDoneWithNotice.fsm.channel).toBe('done');
    expect(allDoneWithNotice.html).toContain('is-all-done');
    expect(allDoneWithNotice.html).toContain('All 2 activities completed!');
    expect(allDoneWithNotice.html).not.toContain('data-mirror-overlay="HELP_WAITING"');

    // BREAK without activityId must NOT fabricate bundle.activities[0].title
    const breakNoActivity = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          screen: 'BREAK',
          activityId: null,
          stage: null,
        },
      }),
    );
    expect(breakNoActivity.html).toContain('Voluntary break screen is open on the tablet.');
    expect(breakNoActivity.html).not.toContain(selectActivity.title);

    // ORDER_STEPS stage frame receives .ordering-attempt parity class
    const orderMirror = renderMini(
      makeDevice({
        liveState: {
          ...makeDevice().liveState!,
          activityId: orderActivity.id,
          activityVersion: orderActivity.version,
          itemIndex: 0,
          itemCount: orderActivity.itemCount,
        },
      }),
    );
    expect(orderMirror.html).toContain('observer-stage-frame ordering-attempt');

    // Cold-load bundle === null still shows FSM label & humanized subtitle instead of blank syncing text
    const coldFallback = renderMini(makeDevice(), null);
    expect(coldFallback.html).toContain('Working · Q1/5');
    expect(coldFallback.html).toContain('Object Recognition');
  });
});

describe('ObserverSwitcherBar (UX2-07) urgency ordering, circular navigation & shortcut guard', () => {
  it('sorts paired tablets by alert urgency (Stop > Help > Ack > Idle > Resumed > Active > Standby > Offline) then numeric label', () => {
    const devices: ClassroomDevice[] = [
      makeDevice({
        classroomDeviceId: 'd-offline',
        label: 'Tablet 1',
        online: false,
      }),
      makeDevice({
        classroomDeviceId: 'd-standby',
        label: 'Tablet 2',
        currentContext: null,
        currentStudent: null,
        liveState: null,
      }),
      makeDevice({
        classroomDeviceId: 'd-active-10',
        label: 'Tablet 10',
      }),
      makeDevice({
        classroomDeviceId: 'd-active-3',
        label: 'Tablet 3',
      }),
      makeDevice({
        classroomDeviceId: 'd-resumed',
        label: 'Tablet 4',
        openHelpRequest: makeHelp({
          classroomDeviceId: 'd-resumed',
          deviceLabel: 'Tablet 4',
          studentResumedAt: '2026-12-08T02:01:40Z',
        }),
      }),
      makeDevice({
        classroomDeviceId: 'd-idle',
        label: 'Tablet 5',
        liveState: {
          ...makeDevice().liveState!,
          classroomDeviceId: 'd-idle',
          lastInteractionAt: '2026-12-08T02:00:00Z',
        },
      }),
      makeDevice({
        classroomDeviceId: 'd-ack',
        label: 'Tablet 6',
        openHelpRequest: makeHelp({
          classroomDeviceId: 'd-ack',
          deviceLabel: 'Tablet 6',
          status: 'ACKNOWLEDGED',
          acknowledgedAt: '2026-12-08T02:01:30Z',
        }),
      }),
      makeDevice({
        classroomDeviceId: 'd-stop',
        label: 'Tablet 7',
        openHelpRequest: makeHelp({
          classroomDeviceId: 'd-stop',
          deviceLabel: 'Tablet 7',
          status: 'OPEN',
          reason: 'session_stopped',
        }),
      }),
      makeDevice({
        classroomDeviceId: 'd-help',
        label: 'Tablet 8',
        openHelpRequest: makeHelp({
          classroomDeviceId: 'd-help',
          deviceLabel: 'Tablet 8',
          status: 'OPEN',
          reason: 'learner_button',
        }),
      }),
    ];

    const sorted = sortDevicesForObserverSwitcher(devices, {
      idleThresholdSec: 90,
      nowServerMs: NOW_MS,
      bundleCache: { 'ctx-mini-1': sampleBundle },
    });

    expect(sorted.map((entry) => entry.device.classroomDeviceId)).toEqual([
      'd-stop',
      'd-help',
      'd-ack',
      'd-idle',
      'd-resumed',
      'd-active-3',
      'd-active-10',
      'd-standby',
      'd-offline',
    ]);

    // Circular `[` / `]` adjacent tablet lookup
    const ids = sorted.map((entry) => entry.device.classroomDeviceId);
    expect(resolveAdjacentObserverDeviceId(ids, 'd-stop', 'prev')).toBe('d-offline');
    expect(resolveAdjacentObserverDeviceId(ids, 'd-stop', 'next')).toBe('d-help');
    expect(resolveAdjacentObserverDeviceId(ids, 'd-offline', 'next')).toBe('d-stop');
    expect(resolveAdjacentObserverDeviceId(['only-one'], 'only-one', 'next')).toBeUndefined();

    // Render switcher bar markup with active indicator & channel badges
    const html = renderToStaticMarkup(
      createElement(ObserverSwitcherBar, {
        entries: sorted,
        activeDeviceId: 'd-stop',
        onSelect: vi.fn(),
      }),
    );
    expect(html).toContain('aria-label="Classroom tablets switcher"');
    expect(html).toContain('data-testid="observer-switch-d-stop"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('has-alert-help');
    expect(html).toContain('has-alert-stop');
    expect(html).toContain('has-alert-idle');
  });

  it('ignores `[` / `]` / `Esc` shortcuts when focus is in editable elements or open dialogs', () => {
    expect(shouldIgnoreObserverShortcut(null)).toBe(false);
    expect(shouldIgnoreObserverShortcut({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(
      false,
    );
    expect(shouldIgnoreObserverShortcut({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(shouldIgnoreObserverShortcut({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(
      true,
    );
    expect(shouldIgnoreObserverShortcut({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(
      true,
    );
    expect(
      shouldIgnoreObserverShortcut({
        tagName: 'DIV',
        isContentEditable: true,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      shouldIgnoreObserverShortcut({
        tagName: 'BUTTON',
        closest: (selector: string) => (selector.includes('dialog[open]') ? {} : null),
      } as unknown as EventTarget),
    ).toBe(true);
  });
});
