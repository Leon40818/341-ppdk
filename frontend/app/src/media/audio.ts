import { contentResponse } from './content-cache';
const RESUME_TIMEOUT_MS = 1500;
let context: AudioContext | undefined;
let source: AudioBufferSourceNode | undefined;
let generation = 0;
let playing = false;
const listeners = new Set<(isPlaying: boolean) => void>();
const decoded = new Map<string, AudioBuffer>();

function setPlaying(next: boolean) {
  if (playing === next) return;
  playing = next;
  for (const listener of listeners) listener(playing);
}

export function isAudioPlaying(): boolean {
  return playing;
}

export function subscribeAudioPlayback(listener: (isPlaying: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function audioContext() {
  if (typeof AudioContext === 'undefined') throw new Error('Audio playback is unavailable.');
  if (!context) {
    const created = new AudioContext();
    created.addEventListener?.('statechange', () => {
      if (created.state !== 'running') setPlaying(false);
    });
    context = created;
  }
  return context;
}
async function resumeWithTimeout(ctx: AudioContext) {
  if (ctx.state === 'running') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ctx.resume(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Audio playback did not become ready in time.')),
          RESUME_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
export function primeAudioGesture() {
  if (typeof AudioContext === 'undefined') return;
  try {
    const ctx = audioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
  } catch {
    // Ignore environments without Web Audio support.
  }
}
export async function decodeAudio(url: string, bytes: ArrayBuffer) {
  decoded.set(url, await audioContext().decodeAudioData(bytes.slice(0)));
}
export async function playAudio(url: string) {
  const requestedAt = performance.now();
  const requestGeneration = ++generation;
  const ctx = audioContext();
  await resumeWithTimeout(ctx);
  if (ctx.state !== 'running') throw new Error('Audio playback was not enabled.');
  if (!decoded.has(url)) {
    const response = await contentResponse(url);
    if (!response.ok) throw new Error('Audio is unavailable.');
    await decodeAudio(url, await response.arrayBuffer());
  }
  if (requestGeneration !== generation) throw new DOMException('Playback cancelled.', 'AbortError');
  stopCurrentSource();
  const nextSource = ctx.createBufferSource();
  nextSource.buffer = decoded.get(url)!;
  nextSource.connect(ctx.destination);
  nextSource.onended = () => {
    if (source === nextSource) {
      source = undefined;
      setPlaying(false);
    }
    try {
      nextSource.disconnect();
    } catch {
      // Node may already be disconnected.
    }
  };
  source = nextSource;
  const scheduledAt = performance.now();
  try {
    nextSource.start(ctx.currentTime);
    setPlaying(true);
  } catch (err) {
    if (source === nextSource) source = undefined;
    setPlaying(false);
    throw err;
  }
  const metrics = window as unknown as { __PPDK_AUDIO__?: { url: string; ms: number }[] };
  metrics.__PPDK_AUDIO__ ??= [];
  metrics.__PPDK_AUDIO__.push({ url, ms: scheduledAt - requestedAt });
  return scheduledAt;
}
export function stopAudio() {
  generation++;
  stopCurrentSource();
}
export function __resetAudioForTest() {
  generation++;
  stopCurrentSource();
  decoded.clear();
  context = undefined;
  setPlaying(false);
}
function stopCurrentSource() {
  const currentSource = source;
  source = undefined;
  setPlaying(false);
  if (!currentSource) return;
  currentSource.onended = null;
  try {
    currentSource.stop();
  } catch {
    // Ignore InvalidStateError if the source already ended or was never started.
  }
  try {
    currentSource.disconnect();
  } catch {
    // Ignore disconnect errors on already-detached audio nodes.
  }
}
