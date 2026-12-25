import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Bundle, ClassroomDevice } from '../../api/types';
import { LiveScreenMirror } from './LiveScreenMirror';
import type { DerivedClassroomDeviceState } from './device-state';

const VIRTUAL_WIDTH = 960;
const DEFAULT_SCALE = 0.35;

/**
 * Equal-height 16:10 inert decorative live preview canvas (`UX2-06`) rendered on every
 * `ClassroomDeviceCard` (including `STANDBY`). Reuses SSE `liveState` + `bundleCache`
 * with zero extra network calls and a sibling accessible button (no nested interactive DOM).
 */
export function MiniLiveCanvas({
  device,
  bundle,
  fsm,
  lastSeenSeconds,
  onObserve,
}: {
  device: ClassroomDevice;
  bundle?: Bundle | null;
  fsm: DerivedClassroomDeviceState;
  lastSeenSeconds: number;
  onObserve: () => void;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(DEFAULT_SCALE);

  useEffect(() => {
    const el = shellRef.current;
    if (!el) return;
    const measure = (width: number) => {
      if (width > 0) {
        const next = Math.min(1, Math.max(0.18, Number((width / VIRTUAL_WIDTH).toFixed(4))));
        setScale(next);
      }
    };
    measure(el.clientWidth || el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      measure(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const targetName = device.currentStudent
    ? `${device.label} (${device.currentStudent.alias})`
    : device.label;

  return (
    <div
      ref={shellRef}
      className={`mini-live-canvas-shell channel-${fsm.channel}`}
      data-testid={`mini-live-canvas-${device.classroomDeviceId}`}
      data-mini-state={fsm.id}
      style={{ '--mini-scale': String(scale) } as CSSProperties}
    >
      <div className="mini-live-canvas-stage" inert aria-hidden="true">
        <div className="mini-live-canvas-virtual">
          <LiveScreenMirror
            device={device}
            liveState={device.liveState}
            bundle={bundle ?? null}
            fsm={fsm}
            mini
            lastSeenSeconds={lastSeenSeconds}
          />
        </div>
      </div>
      <button
        type="button"
        className="mini-live-canvas-hit"
        aria-label={`Open live observer for ${targetName} · ${fsm.label}`}
        onClick={onObserve}
      >
        <span className="mini-live-canvas-hover-pill" aria-hidden="true">
          Observe live
        </span>
      </button>
    </div>
  );
}

export const MiniTabletPreview = MiniLiveCanvas;
