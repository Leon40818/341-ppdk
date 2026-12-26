/**
 * Pure WebAudio API teacher alert synthesizer (UX2-08):
 * HELP (C5->E5), STOP (G4->D4), IDLE (A4), with sessionStorage toggle,
 * autoplay unlock, event-ID dedup, 1200ms priority merge, and BroadcastChannel lock.
 */

export type TeacherChimeKind = 'HELP' | 'STOP' | 'DONE' | 'IDLE';

export const ALERT_SOUND_STORAGE_KEY = 'ppdk.classroom.alertSoundEnabled';
export const CHIME_BROADCAST_CHANNEL = 'ppdk-teacher-chime-lock';

const PRIORITY: Record<TeacherChimeKind, number> = { STOP: 4, HELP: 3, DONE: 2, IDLE: 1 };
const MAX_KEYS = 500;

export function readAlertSoundEnabled(): boolean {
  try {
    const v = sessionStorage.getItem(ALERT_SOUND_STORAGE_KEY);
    if (v === 'false' || v === '0' || v === 'off') return false;
    if (v === 'true' || v === '1' || v === 'on') return true;
  } catch {
    // Ignore storage restriction
  }
  return true;
}

export function writeAlertSoundEnabled(enabled: boolean): void {
  try {
    sessionStorage.setItem(ALERT_SOUND_STORAGE_KEY, String(enabled));
  } catch {
    // Ignore storage restriction
  }
}

export type MinimalAudioContext = {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: AudioNode;
  resume(): Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
};

type MinimalChannel = {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
};

type BroadcastMsg = {
  tabId: string;
  key: string;
  kind: TeacherChimeKind;
  priority: number;
  ts: number;
};

type ChimeOptions = {
  mergeWindowMs?: number;
  batchDelayMs?: number;
  now?: () => number;
  createAudioContext?: () => MinimalAudioContext | null;
  createBroadcastChannel?: (name: string) => MinimalChannel | null;
};

type ToneSpec = readonly [OscillatorType, number, number, number, number];

const TONES: Record<TeacherChimeKind, readonly ToneSpec[]> = {
  HELP: [
    ['sine', 523.25, 0, 0.13, 0.18],
    ['sine', 659.25, 0.12, 0.22, 0.18],
  ],
  STOP: [
    ['sine', 392, 0, 0.15, 0.1],
    ['triangle', 392, 0, 0.15, 0.06],
    ['sine', 293.66, 0.14, 0.26, 0.1],
    ['triangle', 293.66, 0.14, 0.26, 0.06],
  ],
  DONE: [
    ['sine', 523.25, 0, 0.12, 0.13],
    ['sine', 659.25, 0.11, 0.14, 0.13],
    ['sine', 783.99, 0.22, 0.22, 0.13],
  ],
  IDLE: [['sine', 440, 0, 0.17, 0.1]],
};

function defaultAudio(): MinimalAudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  try {
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
}

function defaultChannel(name: string): MinimalChannel | null {
  try {
    return typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(name) : null;
  } catch {
    return null;
  }
}

function playTone(ctx: MinimalAudioContext, [type, freq, offset, dur, peak]: ToneSpec) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + offset;
  const end = start + dur;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.018, dur * 0.2));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(end + 0.02);
}

export function synthesizeTeacherChime(ctx: MinimalAudioContext, kind: TeacherChimeKind): void {
  for (const tone of TONES[kind]) playTone(ctx, tone);
}

export class TeacherChimeController {
  private readonly tabId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `tab-${Math.random().toString(36).slice(2)}`;
  private readonly mergeMs: number;
  private readonly batchMs: number;
  private readonly nowFn: () => number;
  private readonly audioFactory: () => MinimalAudioContext | null;
  private ctx: MinimalAudioContext | null = null;
  private channel: MinimalChannel | null = null;
  private enabled = readAlertSoundEnabled();
  private blocked = false;
  private readonly seen = new Set<string>();
  private lastAt = -Infinity;
  private lastPrio = 0;
  private pending: { kind: TeacherChimeKind; key: string } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();
  private gestureAttached = false;

  constructor(options: ChimeOptions = {}) {
    this.mergeMs = options.mergeWindowMs ?? 1200;
    this.batchMs = options.batchDelayMs ?? 40;
    this.nowFn = options.now ?? (() => Date.now());
    this.audioFactory = options.createAudioContext ?? defaultAudio;
    this.channel = (options.createBroadcastChannel ?? defaultChannel)(CHIME_BROADCAST_CHANNEL);
    if (this.channel) {
      this.channel.onmessage = (event: MessageEvent) => {
        const d = event.data as BroadcastMsg | undefined;
        if (!d || d.tabId === this.tabId) return;
        this.remember(d.key);
        if (d.ts >= this.lastAt) {
          this.lastAt = d.ts;
          this.lastPrio = d.priority;
        }
        if (
          this.pending &&
          PRIORITY[this.pending.kind] <= d.priority &&
          this.nowFn() - d.ts < this.mergeMs
        ) {
          this.clearPending();
        }
      };
    }
  }

  private remember(key: string) {
    this.seen.add(key);
    if (this.seen.size > MAX_KEYS) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }

  private markBlocked() {
    this.blocked = true;
    if (!this.gestureAttached && typeof document !== 'undefined') {
      this.gestureAttached = true;
      const onGesture = () => {
        this.gestureAttached = false;
        document.removeEventListener('pointerdown', onGesture);
        document.removeEventListener('keydown', onGesture);
        if (this.enabled) void this.unlock(false);
      };
      document.addEventListener('pointerdown', onGesture, { once: true });
      document.addEventListener('keydown', onGesture, { once: true });
    }
    this.emit();
  }

  private clearPending() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.pending = null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isAutoplayBlocked(): boolean {
    return this.enabled && this.blocked;
  }

  setEnabled(next: boolean, playConfirm = false): void {
    this.enabled = next;
    writeAlertSoundEnabled(next);
    if (!next) {
      this.clearPending();
      this.blocked = false;
    } else {
      void this.unlock(playConfirm);
    }
    this.emit();
  }

  seedSeenKeys(keys: readonly string[]): void {
    for (const k of keys) this.remember(k);
  }

  async unlock(playConfirm = false): Promise<boolean> {
    const ctx = (this.ctx ??= this.audioFactory());
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended') await ctx.resume();
      const ok = ctx.state === 'running';
      if (this.blocked !== !ok) {
        this.blocked = !ok;
        this.emit();
      }
      if (ok && playConfirm) playTone(ctx, ['sine', 523.25, 0, 0.11, 0.08]);
      return ok;
    } catch {
      this.markBlocked();
      return false;
    }
  }

  notify(kind: TeacherChimeKind, eventKey: string): boolean {
    if (this.seen.has(eventKey)) return false;
    this.remember(eventKey);
    if (!this.enabled) return false;

    const now = this.nowFn();
    const prio = PRIORITY[kind];
    const inWin = now - this.lastAt < this.mergeMs;
    if (inWin && prio <= this.lastPrio) return false;

    if (!this.pending || prio > PRIORITY[this.pending.kind]) {
      this.pending = { kind, key: eventKey };
    }
    if (!this.timer) {
      const delay = inWin
        ? Math.max(this.batchMs, this.mergeMs - (now - this.lastAt))
        : this.batchMs;
      this.timer = setTimeout(() => this.flush(), delay);
    }
    return true;
  }

  private flush() {
    const item = this.pending;
    this.clearPending();
    if (!item || !this.enabled) return;
    if (this.nowFn() - this.lastAt < this.mergeMs && PRIORITY[item.kind] <= this.lastPrio) return;

    const ctx = (this.ctx ??= this.audioFactory());
    if (!ctx) return;
    const play = () => {
      if (this.blocked) {
        this.blocked = false;
        this.emit();
      }
      const ts = this.nowFn();
      this.lastAt = ts;
      this.lastPrio = PRIORITY[item.kind];
      try {
        this.channel?.postMessage({
          tabId: this.tabId,
          key: item.key,
          kind: item.kind,
          priority: this.lastPrio,
          ts,
        } satisfies BroadcastMsg);
      } catch {
        // Ignore closed channel
      }
      try {
        synthesizeTeacherChime(ctx, item.kind);
      } catch {
        // Ignore audio hardware restriction
      }
    };

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => (ctx.state === 'running' ? play() : this.markBlocked()))
        .catch(() => this.markBlocked());
      return;
    }
    play();
  }

  dispose() {
    this.clearPending();
    this.channel?.close();
    this.channel = null;
    this.listeners.clear();
  }
}

export const teacherChime = new TeacherChimeController();
