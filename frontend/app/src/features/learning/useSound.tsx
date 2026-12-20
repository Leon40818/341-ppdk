import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { readLocal, saveLocal, type LocalContext } from '../../storage/database';
import {
  isAudioPlaying,
  primeAudioGesture,
  stopAudio,
  subscribeAudioPlayback,
} from '../../media/audio';

export function useAudioPlaying(): boolean {
  return useSyncExternalStore(subscribeAudioPlayback, isAudioPlaying, () => false);
}

export function SpeakerWaveSvg({
  active,
  playing = false,
  mutedCueSeq = 0,
  size = 28,
}: {
  active: boolean;
  playing?: boolean;
  mutedCueSeq?: number;
  size?: number;
}) {
  return (
    <svg
      className="speaker-wave-svg"
      data-active={active ? 'true' : 'false'}
      data-playing={active && playing ? 'true' : 'false'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M11 5L6.5 9H3.5C2.95 9 2.5 9.45 2.5 10V14C2.5 14.55 2.95 15 3.5 15H6.5L11 19V5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className="speaker-wave-arc speaker-wave-inner"
        d="M15.5 8.5C16.8 9.8 17.5 10.85 17.5 12C17.5 13.15 16.8 14.2 15.5 15.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        className="speaker-wave-arc speaker-wave-outer"
        d="M18.5 5.5C20.5 7.5 21.5 9.65 21.5 12C21.5 14.35 20.5 16.5 18.5 18.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <g
        key={mutedCueSeq}
        className={!active && mutedCueSeq > 0 ? 'speaker-mute-slash-cue' : undefined}
        data-muted-cue={!active && mutedCueSeq > 0 ? String(mutedCueSeq) : undefined}
      >
        <path
          className="speaker-mute-slash"
          d="M16 9L21 15M21 9L16 15"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}

/** Distinct circular replay-play icon for reading the prompt aloud (separate from mute toggle). */
export function PromptReplaySvg({
  active,
  playing = false,
  size = 28,
}: {
  active: boolean;
  playing?: boolean;
  size?: number;
}) {
  return (
    <svg
      className="prompt-replay-svg"
      data-active={active ? 'true' : 'false'}
      data-playing={active && playing ? 'true' : 'false'}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <g className="prompt-replay-ring">
        <path
          d="M20 12A8 8 0 1 1 17.65 6.34"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M20 4.5V8.5H16"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <path
        className="prompt-replay-triangle"
        d="M10.25 9.2L15.25 12L10.25 14.8V9.2Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Playback preference belongs to this Context, never to its frozen settings. */
export function useSound(local: LocalContext) {
  const [enabled, setEnabled] = useState(local.bundle.settings.soundEnabled);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mutedCueSeq, setMutedCueSeq] = useState(0);
  const audioPlaying = useAudioPlaying();
  const writing = useRef(false);
  const alive = useRef(true);
  const pending = useRef<boolean | undefined>(undefined);
  const key = 'sound:' + local.info.contextId;
  useEffect(() => {
    alive.current = true;
    void readLocal<boolean>(key)
      .then(async (stored) => {
        const value = stored ?? local.bundle.settings.soundEnabled;
        if (stored === undefined) await saveLocal(key, value);
        if (alive.current) {
          setEnabled(value);
          setReady(true);
        }
      })
      .catch(() => {
        if (alive.current) setError('Sound preference could not be saved. Try the switch again.');
      });
    return () => {
      alive.current = false;
      stopAudio();
    };
  }, [key, local.bundle.settings.soundEnabled]);
  async function setValue(next: boolean): Promise<boolean> {
    if (writing.current) return false;
    pending.current = next;
    if (!next) {
      stopAudio();
      if (alive.current) setEnabled(false);
    }
    writing.current = true;
    if (alive.current) {
      setMutedCueSeq(0);
      setBusy(true);
      setError('');
    }
    try {
      await saveLocal(key, next);
      if (alive.current) {
        setEnabled(next);
        setReady(true);
      }
      pending.current = undefined;
      return true;
    } catch {
      if (alive.current) {
        if (!next) setEnabled(true);
        setError('Sound preference could not be saved. Try the switch again.');
      }
      return false;
    } finally {
      writing.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function toggle() {
    const next = pending.current ?? !enabled;
    if (next) primeAudioGesture();
    return setValue(next);
  }
  async function enable() {
    primeAudioGesture();
    if (enabled && ready) return true;
    return setValue(true);
  }
  function remindMuted() {
    if (alive.current) setMutedCueSeq((current) => current + 1);
  }
  const isPlaying = enabled && audioPlaying;
  return { enabled, ready, busy, error, isPlaying, mutedCueSeq, remindMuted, toggle, enable };
}

export function useMutedAnnouncement(
  soundEnabled: boolean,
  mutedCueSeq: number,
  mutedNoticeLabel: string,
): string {
  const [announcedMuted, setAnnouncedMuted] = useState(
    !soundEnabled && mutedCueSeq > 0 ? mutedNoticeLabel : '',
  );
  const prevCueRef = useRef(mutedCueSeq);
  useEffect(() => {
    if (soundEnabled || mutedCueSeq === 0) {
      prevCueRef.current = mutedCueSeq;
      setAnnouncedMuted('');
      return;
    }
    if (prevCueRef.current === mutedCueSeq) {
      setAnnouncedMuted(mutedNoticeLabel);
      return;
    }
    prevCueRef.current = mutedCueSeq;
    setAnnouncedMuted('');
    const timer = setTimeout(() => {
      setAnnouncedMuted(mutedNoticeLabel);
    }, 20);
    return () => clearTimeout(timer);
  }, [mutedCueSeq, mutedNoticeLabel, soundEnabled]);
  return announcedMuted;
}

export function SoundToggle({
  sound,
  disabled = false,
  label = 'Sound',
  onLabel = 'On',
  offLabel = 'Off',
  mutedNoticeLabel = 'Sound is muted',
  iconOnly = false,
}: {
  sound: ReturnType<typeof useSound>;
  disabled?: boolean;
  label?: string;
  onLabel?: string;
  offLabel?: string;
  mutedNoticeLabel?: string;
  iconOnly?: boolean;
}) {
  const stateLabel = `${label}: ${sound.enabled ? onLabel : offLabel}`;
  const mutedCueSeq = sound.mutedCueSeq ?? 0;
  const announcedMuted = useMutedAnnouncement(sound.enabled, mutedCueSeq, mutedNoticeLabel);
  return (
    <div className="learning-sound">
      <label className={`sound-toggle${iconOnly ? ' sound-toggle--icon-only' : ''}`}>
        <SpeakerWaveSvg
          active={sound.enabled}
          playing={Boolean(sound.isPlaying)}
          mutedCueSeq={mutedCueSeq}
          size={26}
        />
        <input
          type="checkbox"
          role="switch"
          aria-label={stateLabel}
          checked={sound.enabled}
          disabled={disabled || sound.busy || (!sound.ready && !sound.error)}
          onChange={() => void sound.toggle()}
        />
        <span className={iconOnly ? 'sr-only' : undefined}>{stateLabel}</span>
      </label>
      <span
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-muted-cue-seq={mutedCueSeq > 0 ? mutedCueSeq : undefined}
      >
        {announcedMuted}
      </span>
      {sound.error && <p role="alert">{sound.error}</p>}
    </div>
  );
}
