import { useEffect, useRef } from 'react';
import type { Bundle, ClassroomDevice } from '../../api/types';
import { ClassroomStatusIcon } from './ClassroomEventContext';
import {
  deriveClassroomDeviceState,
  type DerivedClassroomDeviceState,
  type IdleThresholdSec,
} from './device-state';

export type ObserverSwitcherEntry = {
  device: ClassroomDevice;
  fsm: DerivedClassroomDeviceState;
};

function switcherUrgencyRank(fsm: DerivedClassroomDeviceState): number {
  if (fsm.id === 'SESSION_STOPPED') return 0;
  if (fsm.id === 'HELP_WAITING') return 1;
  if (fsm.id === 'HELP_ACK') return 2;
  if (fsm.id === 'IDLE_STUCK') return 3;
  if (fsm.resumedHelp) return 4;
  if (fsm.id === 'SESSION_ALL_DONE') return 5;
  if (fsm.id === 'OFFLINE') return 8;
  if (fsm.id === 'STANDBY') return 7;
  return 6;
}

/**
 * Deterministic ordering for `ObserverSwitcherBar` (`UX2-07`):
 * urgent alerts (`Stop > Help > Coming > Idle > Resumed`) first, then active learning,
 * standby, and offline, tie-broken naturally by tablet label.
 */
export function sortDevicesForObserverSwitcher(
  devices: readonly ClassroomDevice[],
  options: {
    idleThresholdSec: IdleThresholdSec;
    nowServerMs: number;
    bundleCache: Readonly<Record<string, Bundle>>;
  },
): ObserverSwitcherEntry[] {
  return devices
    .map((device) => ({
      device,
      fsm: deriveClassroomDeviceState(device, {
        idleThresholdSec: options.idleThresholdSec,
        nowServerMs: options.nowServerMs,
        bundle: device.currentContext
          ? options.bundleCache[device.currentContext.contextId]
          : undefined,
      }),
    }))
    .sort((a, b) => {
      const rankDiff = switcherUrgencyRank(a.fsm) - switcherUrgencyRank(b.fsm);
      if (rankDiff !== 0) return rankDiff;
      const labelDiff = a.device.label.localeCompare(b.device.label, undefined, {
        numeric: true,
        sensitivity: 'base',
      });
      if (labelDiff !== 0) return labelDiff;
      return a.device.classroomDeviceId.localeCompare(b.device.classroomDeviceId);
    });
}

/** Circular `[` / `]` adjacent tablet lookup for `ObserverSwitcherBar`. */
export function resolveAdjacentObserverDeviceId(
  orderedIds: readonly string[],
  currentId: string,
  direction: 'prev' | 'next',
): string | undefined {
  if (orderedIds.length <= 1) return undefined;
  const idx = orderedIds.indexOf(currentId);
  if (idx === -1) return orderedIds[0];
  const step = direction === 'prev' ? -1 : 1;
  return orderedIds[(idx + step + orderedIds.length) % orderedIds.length];
}

/** Ignore `[` / `]` / `Esc` observer shortcuts while focused in editable controls or open dialogs. */
export function shouldIgnoreObserverShortcut(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('dialog[open], [contenteditable="true"]')) {
    return true;
  }
  return false;
}

function dotChannelFor(device: ClassroomDevice, fsm: DerivedClassroomDeviceState): string {
  if (!device.online) return 'offline';
  if (fsm.alertDot) return fsm.alertDot;
  if (fsm.resumedHelp || fsm.id === 'HELP_ACK') return 'ack';
  if (fsm.id === 'SESSION_ALL_DONE') return 'done';
  return 'online';
}

export function ObserverSwitcherBar({
  entries,
  activeDeviceId,
  onSelect,
}: {
  entries: readonly ObserverSwitcherEntry[];
  activeDeviceId: string;
  onSelect: (classroomDeviceId: string) => void;
}) {
  const activeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const el = activeBtnRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
    }
  }, [activeDeviceId]);

  if (entries.length === 0) return null;

  const orderedIds = entries.map((entry) => entry.device.classroomDeviceId);
  const prevId = resolveAdjacentObserverDeviceId(orderedIds, activeDeviceId, 'prev');
  const nextId = resolveAdjacentObserverDeviceId(orderedIds, activeDeviceId, 'next');

  return (
    <nav
      className="observer-switcher-bar"
      aria-label="Classroom tablets switcher"
      data-testid="observer-switcher-bar"
    >
      <button
        type="button"
        className="observer-switcher-step"
        disabled={!prevId}
        aria-label="Previous tablet ([)"
        onClick={() => prevId && onSelect(prevId)}
      >
        <span aria-hidden="true">←</span>
        <span className="observer-switcher-step-text">Prev</span>
        <kbd className="observer-kbd" aria-hidden="true">
          [
        </kbd>
      </button>

      <ul className="observer-switcher-list" role="list">
        {entries.map(({ device, fsm }) => {
          const isCurrent = device.classroomDeviceId === activeDeviceId;
          const dotTone = dotChannelFor(device, fsm);
          return (
            <li key={device.classroomDeviceId} className="observer-switcher-item">
              <button
                ref={isCurrent ? activeBtnRef : undefined}
                type="button"
                className={[
                  'observer-switcher-pill',
                  `channel-${fsm.channel}`,
                  isCurrent ? 'is-current' : '',
                  fsm.alertDot ? `has-alert-${fsm.alertDot}` : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-current={isCurrent ? 'page' : undefined}
                data-testid={`observer-switch-${device.classroomDeviceId}`}
                data-channel={fsm.channel}
                data-fsm-state={fsm.id}
                onClick={() => onSelect(device.classroomDeviceId)}
              >
                <span className={`observer-switcher-dot is-${dotTone}`} aria-hidden="true" />
                {(fsm.alertDot || fsm.id === 'HELP_ACK' || fsm.id === 'SESSION_ALL_DONE') && (
                  <ClassroomStatusIcon kind={fsm.icon} size={13} />
                )}
                <span className="observer-switcher-name">
                  {device.currentStudent
                    ? `${device.currentStudent.alias} · ${device.label}`
                    : device.label}
                </span>
                <span className={`observer-switcher-badge channel-${fsm.channel}`}>
                  {fsm.shortLabel}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <button
        type="button"
        className="observer-switcher-step"
        disabled={!nextId}
        aria-label="Next tablet (])"
        onClick={() => nextId && onSelect(nextId)}
      >
        <span className="observer-switcher-step-text">Next</span>
        <kbd className="observer-kbd" aria-hidden="true">
          ]
        </kbd>
        <span aria-hidden="true">→</span>
      </button>
    </nav>
  );
}
