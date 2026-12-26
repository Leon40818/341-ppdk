import content from './activities.json';
import contentMs from './activities_ms.json';
import fixtures from './seed.generated.json';
import type {
  Activity,
  Bundle,
  ClassroomDevice,
  ClassroomEvent,
  DeviceLiveState,
  DTO,
  HelpRequest,
  Session,
  Student,
} from '../api/types';
import {
  MOCK_CLASSROOM_CHANNEL,
  MOCK_CLASSROOM_LOCAL_EVENT,
  type MockClassroomBroadcast,
} from '../api/sse';
import { schemaErrors } from './validation';
import { replayAttempt } from '../features/learning/evidence';
import { canonical } from './canonical';
import { confirmedSet, listItem, listStudentContexts, summarize } from './reporting';

const NAMESPACE = 'ppdk.mock-server.v1';
const TAB_SESSION_NAMESPACE = 'ppdk.mock-session.v1';
const EXPIRES = '2099-01-01T00:00:00Z';
const MAX_PAIRED_DEVICES = 10;
const PAIRING_TTL_MS = 10 * 60 * 1000;
const ONLINE_WINDOW_MS = 45 * 1000;
const SHORT_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export const MOCK_REGISTRATION_KEY = 'ppdk-mock-register-key';

const SEED_TEACHER = fixtures.readStudent.ownerTeacherId;
const activities = content.activities as Activity[];
const activitiesMs = contentMs.activities as Activity[];
const ACTIVE_ACTIVITY_IDS = [
  'object-recognition',
  'quantity-one-five',
  'daily-sequences',
  'everyday-communication',
  'social-greetings',
] as const;
const RETIRED_ACTIVITY_IDS = new Set(['asas-komunikasi-ms']);

const NO_BODY_OPERATIONS = new Set([
  'revokePairingToken',
  'unpairClassroomDevice',
  'cancelDeviceAssignment',
  'acknowledgeHelpRequest',
  'resolveHelpRequest',
  'cancelKioskHelp',
  'acknowledgeKioskRelease',
]);

const AUTO_CLEAR_ACTIVATION_CODES = new Set([
  'CONTEXT_STALE',
  'STUDENT_ARCHIVED',
  'ACTIVE_CONTEXT_EXISTS',
]);

const VALID_HELP_REASONS = new Set<HelpRequest['reason']>([
  'learner_button',
  'attempt_pause',
  'plan',
  'result',
  'all_ended',
  'recovery',
  'session_stopped',
]);

function defaultDisplayName(username: string): string {
  if (username === 'teacher') return 'Teacher Demo';
  if (username === 'demo-a') return 'Teacher Demo A';
  if (username === 'demo-b') return 'Teacher Demo B';
  const words = username
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1));
  return (words.join(' ') || username).slice(0, 100);
}

function normalizeSettings(settings: DTO['SupportSettings']): DTO['SupportSettings'] {
  return { ...structuredClone(settings), language: settings.language ?? 'en' };
}

function resolveLocaleParam(url: URL, fallback?: 'en' | 'ms'): 'en' | 'ms' | undefined {
  const raw = url.searchParams.get('locale');
  if (raw === null || raw === '') return fallback;
  if (raw !== 'en' && raw !== 'ms')
    reject(422, 'VALIDATION_FAILED', 'Supported instructional locales are en and ms.');
  return raw;
}

function randomShortCode(existing: Set<string>): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    let raw = '';
    for (let i = 0; i < 6; i++) {
      raw += SHORT_CODE_ALPHABET[bytes[i] % SHORT_CODE_ALPHABET.length];
    }
    const formatted = `${raw.slice(0, 3)}-${raw.slice(3)}`;
    if (!existing.has(formatted)) return formatted;
  }
  return 'K7M-4PX';
}

function randomPairingToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function normalizePairingLookup(code: string): string {
  const trimmed = code.trim();
  const compact = trimmed.replace(/[\s-]+/g, '');
  if (compact.length === 6) {
    const upper = compact.toUpperCase();
    return `${upper.slice(0, 3)}-${upper.slice(3)}`;
  }
  return trimmed;
}

const responses: Record<string, string> = {
  readCsrf: 'Csrf',
  readSession: 'SessionView',
  login: 'SessionView',
  registerTeacher: 'SessionView',
  listStudents: 'StudentPage',
  createStudent: 'Student',
  readStudent: 'Student',
  updateStudent: 'Student',
  listActivities: 'ActivityCatalog',
  readActivity: 'ActivityDefinition',
  readPlan: 'Plan',
  replacePlan: 'Plan',
  readContext: 'ContextInfo',
  readBundle: 'LearningBundle',
  putAttempt: 'AttemptReceipt',
  readAttempt: 'AttemptDetail',
  listAttempts: 'AttemptPage',
  listStudentContexts: 'StudentContextListResponse',
  readSummary: 'Summary',
  issuePairingToken: 'PairingTokenIssued',
  listClassroomDevices: 'ClassroomDeviceListResponse',
  renameClassroomDevice: 'ClassroomDeviceView',
  assignStudentToDevice: 'DeviceAssignmentResponse',
  cancelDeviceAssignment: 'ClassroomDeviceView',
  releaseClassroomDevice: 'ClassroomDeviceView',
  readDeviceObservationSnapshot: 'DeviceObservationSnapshot',
  acknowledgeHelpRequest: 'HelpRequestView',
  resolveHelpRequest: 'HelpRequestView',
  pairKioskDevice: 'SessionView',
  readKioskState: 'KioskStateResponse',
  activateKioskContext: 'ActivationReceipt',
  updateKioskLiveState: 'DeviceLiveState',
  requestKioskHelp: 'HelpRequestView',
  acknowledgeKioskRelease: 'KioskStateResponse',
};

type Frozen = {
  info: DTO['ContextInfo'];
  bundle: Bundle;
  deviceId: string;
};

type StoredPairingToken = {
  tokenId: string;
  ownerTeacherId: string;
  token: string;
  shortCode: string;
  suggestedLabel: string | null;
  expiresAt: string;
  redeemedAt: string | null;
  revokedAt: string | null;
};

type StoredClassroomDevice = {
  classroomDeviceId: string;
  ownerTeacherId: string;
  deviceId: string;
  label: string;
  status: 'PAIRED' | 'UNPAIRED';
  pairedAt: string;
  unpairedAt: string | null;
  lastSeenAt: string;
  releaseRequestedAt: string | null;
  version: number;
  currentStudentId: string | null;
  currentContextId: string | null;
};

type StoredHelpRequest = {
  helpRequestId: string;
  ownerTeacherId: string;
  classroomDeviceId: string;
  contextId: string | null;
  studentId: string | null;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  reason: HelpRequest['reason'];
  requestedAt: string;
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  studentResumedAt: string | null;
};

type TabSessionEnvelope = {
  session: Session;
  csrf: string;
};

export type RepositoryState = {
  session: Session;
  csrf: string;
  teachers: Record<string, string>;
  teacherDisplayNames?: Record<string, string>;
  students: Record<string, Student>;
  studentCreatedAt?: Record<string, string>;
  plans: Record<string, DTO['Plan']>;
  contexts: Record<string, Frozen>;
  attempts: Record<string, DTO['AttemptDetail']>;
  pairingTokens: Record<string, StoredPairingToken>;
  classroomDevices: Record<string, StoredClassroomDevice>;
  liveStates: Record<string, DeviceLiveState>;
  helpRequests: Record<string, StoredHelpRequest>;
};

let monotonicCreatedAtMs = Date.now();
function nextMonotonicIso(): string {
  const now = Date.now();
  monotonicCreatedAtMs = now > monotonicCreatedAtMs ? now : monotonicCreatedAtMs + 1;
  return new Date(monotonicCreatedAtMs).toISOString();
}

export class MockProblem extends Error {
  constructor(
    public status: number,
    public code: string,
    detail: string,
    public fieldErrors?: { path: string; message: string }[],
    public retryAfterSeconds?: number,
    public extensions?: Record<string, unknown>,
  ) {
    super(detail);
  }
}

export function reject(
  status: number,
  code: string,
  detail: string,
  fieldErrors?: { path: string; message: string }[],
  retryAfterSeconds?: number,
  extensions?: Record<string, unknown>,
): never {
  throw new MockProblem(status, code, detail, fieldErrors, retryAfterSeconds, extensions);
}

export function assertSchema(name: string, body: unknown) {
  const errors = schemaErrors(name, body);
  if (errors) reject(422, 'VALIDATION_FAILED', errors);
}

function seed(): RepositoryState {
  const seededStudent = structuredClone(fixtures.readStudent) as Student;
  seededStudent.settings = normalizeSettings(seededStudent.settings);
  return {
    session: { mode: 'ANONYMOUS' },
    csrf: crypto.randomUUID(),
    teachers: { teacher: SEED_TEACHER },
    teacherDisplayNames: { teacher: 'Teacher Demo' },
    students: { [seededStudent.id]: seededStudent },
    studentCreatedAt: { [seededStudent.id]: '2026-01-01T00:00:00.000Z' },
    plans: { [fixtures.readStudent.id]: structuredClone(fixtures.readPlan) as DTO['Plan'] },
    contexts: {},
    attempts: {},
    pairingTokens: {},
    classroomDevices: {},
    liveStates: {},
    helpRequests: {},
  };
}

export type MockResult = {
  body: unknown;
  status?: number;
  version?: number;
  contentType?: 'application/json' | 'text/event-stream';
};

export class MockRepository {
  state = seed();
  private channel: BroadcastChannel | undefined;
  private clientSessions = new Map<string, TabSessionEnvelope>();
  private activeClientKey = 'default';

  constructor(private persistent = false) {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(MOCK_CLASSROOM_CHANNEL);
    }
    this.clientSessions.set('default', {
      session: this.state.session,
      csrf: this.state.csrf,
    });
    this.reload();
  }

  private selectClient(request: Request) {
    const nextKey = request.headers.get('X-PPDK-MOCK-CLIENT')?.trim() || 'default';
    if (!this.persistent || this.activeClientKey !== 'default') {
      this.clientSessions.set(this.activeClientKey, {
        session: this.state.session,
        csrf: this.state.csrf,
      });
    }
    this.activeClientKey = nextKey;
    if (this.persistent && nextKey === 'default') {
      const savedDefault = this.clientSessions.get('default');
      if (savedDefault) {
        this.state.session = savedDefault.session;
        this.state.csrf = savedDefault.csrf;
      } else {
        this.state.session = { mode: 'ANONYMOUS' };
        this.state.csrf = crypto.randomUUID();
      }
      return;
    }
    const existing = this.clientSessions.get(nextKey);
    if (existing) {
      this.state.session = existing.session;
      this.state.csrf = existing.csrf;
    } else {
      const created: TabSessionEnvelope = {
        session: { mode: 'ANONYMOUS' },
        csrf: crypto.randomUUID(),
      };
      this.clientSessions.set(nextKey, created);
      this.state.session = created.session;
      this.state.csrf = created.csrf;
    }
  }

  private emitBroadcast(message: MockClassroomBroadcast) {
    try {
      this.channel?.postMessage(message);
    } catch {
      // Ignore closed BroadcastChannel instances in teardown.
    }
    if (typeof dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      dispatchEvent(new CustomEvent(MOCK_CLASSROOM_LOCAL_EVENT, { detail: message }));
    }
  }

  private broadcastToTeacher(
    ownerTeacherId: string,
    eventType: ClassroomEvent['eventType'],
    extra: Partial<Omit<ClassroomEvent, 'eventType' | 'occurredAt'>> = {},
    occurredAt = new Date().toISOString(),
  ) {
    this.emitBroadcast({
      kind: 'classroom-stream-event',
      audience: 'teacher',
      ownerTeacherId,
      ...(extra.classroomDeviceId ? { classroomDeviceId: extra.classroomDeviceId } : {}),
      event: {
        eventType,
        occurredAt,
        ...extra,
      },
    });
  }

  private broadcastToKiosk(
    ownerTeacherId: string,
    classroomDeviceId: string,
    eventType: ClassroomEvent['eventType'],
    extra: Partial<Omit<ClassroomEvent, 'eventType' | 'occurredAt' | 'classroomDeviceId'>> = {},
    occurredAt = new Date().toISOString(),
  ) {
    this.emitBroadcast({
      kind: 'classroom-stream-event',
      audience: 'kiosk',
      ownerTeacherId,
      classroomDeviceId,
      event: {
        eventType,
        classroomDeviceId,
        occurredAt,
        ...extra,
      },
    });
  }

  private reconcileCurrentSession(): boolean {
    if (this.state.session.mode !== 'KIOSK') return false;
    const device = this.state.classroomDevices[this.state.session.classroomDeviceId];
    if (!device || device.status !== 'PAIRED') {
      this.state.session = { mode: 'ANONYMOUS' };
      this.state.csrf = crypto.randomUUID();
      return true;
    }
    if (
      this.state.session.deviceLabel !== device.label ||
      this.state.session.contextId !== device.currentContextId
    ) {
      this.state.session = {
        ...this.state.session,
        deviceLabel: device.label,
        contextId: device.currentContextId,
      };
      return true;
    }
    return false;
  }

  reload() {
    if (!this.persistent) {
      this.reconcileCurrentSession();
      return;
    }
    const saved = localStorage.getItem(NAMESPACE);
    const currentTabSession: TabSessionEnvelope = {
      session: this.state.session,
      csrf: this.state.csrf,
    };
    let tabEnvelope: TabSessionEnvelope | undefined;
    if (this.activeClientKey !== 'default') {
      tabEnvelope = this.clientSessions.get(this.activeClientKey);
    } else if (typeof sessionStorage !== 'undefined') {
      const rawTab = sessionStorage.getItem(TAB_SESSION_NAMESPACE);
      if (rawTab) {
        try {
          const parsedTab = JSON.parse(rawTab) as Partial<TabSessionEnvelope>;
          if (parsedTab.session && typeof parsedTab.csrf === 'string') {
            tabEnvelope = { session: parsedTab.session, csrf: parsedTab.csrf };
          }
        } catch {
          tabEnvelope = undefined;
        }
      } else {
        tabEnvelope = this.clientSessions.get('default');
      }
    }

    if (saved) {
      const parsed = JSON.parse(saved) as Partial<RepositoryState>;
      const defaults = seed();
      parsed.teacherDisplayNames ??= { teacher: 'Teacher Demo' };
      parsed.studentCreatedAt ??= {};
      parsed.pairingTokens ??= {};
      parsed.classroomDevices ??= {};
      parsed.liveStates ??= {};
      parsed.helpRequests ??= {};
      for (const student of Object.values(parsed.students ?? {})) {
        student.settings = normalizeSettings(student.settings);
        parsed.studentCreatedAt[student.id] ??= '2026-01-01T00:00:00.000Z';
      }
      this.state = {
        ...defaults,
        ...parsed,
        session: tabEnvelope?.session ?? currentTabSession.session,
        csrf: tabEnvelope?.csrf ?? currentTabSession.csrf,
      };
    } else if (tabEnvelope) {
      this.state.session = tabEnvelope.session;
      this.state.csrf = tabEnvelope.csrf;
    }

    if (this.state.session.mode === 'TEACHER') {
      const legacy = this.state.session as Partial<Extract<Session, { mode: 'TEACHER' }>> & {
        mode: 'TEACHER';
        teacherId: string;
        expiresAt: string;
      };
      const matchedName =
        legacy.username ??
        Object.entries(this.state.teachers ?? {}).find(([, id]) => id === legacy.teacherId)?.[0] ??
        'teacher';
      this.state.session = {
        mode: 'TEACHER',
        teacherId: legacy.teacherId,
        username: matchedName,
        displayName:
          legacy.displayName ??
          this.state.teacherDisplayNames?.[matchedName] ??
          defaultDisplayName(matchedName),
        expiresAt: legacy.expiresAt,
      };
    } else if ((this.state.session as { mode: string }).mode === 'LEARNER') {
      this.state.session = { mode: 'ANONYMOUS' };
      this.state.csrf = crypto.randomUUID();
    }

    if (this.reconcileCurrentSession()) {
      this.clientSessions.set(this.activeClientKey, {
        session: this.state.session,
        csrf: this.state.csrf,
      });
      if (this.activeClientKey === 'default' && typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(
          TAB_SESSION_NAMESPACE,
          JSON.stringify({ session: this.state.session, csrf: this.state.csrf }),
        );
      }
    }
  }

  persist() {
    this.reconcileCurrentSession();
    this.clientSessions.set(this.activeClientKey, {
      session: this.state.session,
      csrf: this.state.csrf,
    });
    if (!this.persistent) return;
    const { session, csrf, ...sharedState } = this.state;
    localStorage.setItem(
      NAMESPACE,
      JSON.stringify({
        ...sharedState,
        // Keep shared storage clean of tab-scoped session tokens so multi-tab Teacher + Kiosk coexist.
        session: { mode: 'ANONYMOUS' },
        csrf: 'per-tab-session-storage',
      }),
    );
    if (this.activeClientKey === 'default' && typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(TAB_SESSION_NAMESPACE, JSON.stringify({ session, csrf }));
    }
  }

  teacher() {
    if (this.state.session.mode !== 'TEACHER')
      reject(
        this.state.session.mode === 'ANONYMOUS' ? 401 : 403,
        this.state.session.mode === 'ANONYMOUS' ? 'AUTH_REQUIRED' : 'ROLE_FORBIDDEN',
        'Sign in to the teacher area.',
      );
    return this.state.session.teacherId;
  }

  kioskDevice(): StoredClassroomDevice {
    if (this.state.session.mode === 'ANONYMOUS')
      reject(401, 'AUTH_REQUIRED', 'Pair this student tablet to continue.');
    if (this.state.session.mode !== 'KIOSK')
      reject(403, 'ROLE_FORBIDDEN', 'This endpoint is reserved for paired classroom tablets.');
    const device = this.state.classroomDevices[this.state.session.classroomDeviceId];
    if (!device || device.status !== 'PAIRED') {
      this.state.session = { mode: 'ANONYMOUS' };
      this.state.csrf = crypto.randomUUID();
      this.persist();
      reject(401, 'AUTH_REQUIRED', 'This tablet has been unpaired.');
    }
    return device;
  }

  ownedPairedDevice(classroomDeviceId: string): StoredClassroomDevice {
    const teacherId = this.teacher();
    const device = this.state.classroomDevices[classroomDeviceId];
    if (!device || device.ownerTeacherId !== teacherId || device.status !== 'PAIRED') {
      reject(404, 'RESOURCE_NOT_FOUND', 'Classroom tablet was not found.');
    }
    return device;
  }

  student(id: string) {
    const teacherId = this.teacher();
    const student = this.state.students[id];
    if (!student || student.ownerTeacherId !== teacherId)
      reject(404, 'RESOURCE_NOT_FOUND', 'Student is unavailable for this teacher.');
    return student;
  }

  lastActivityAt(studentId: string): string | undefined {
    let latestMs = -Infinity;
    let latestIso: string | undefined;
    for (const attempt of Object.values(this.state.attempts)) {
      if (attempt.receipt.studentId !== studentId) continue;
      const ms = Date.parse(attempt.occurredAt);
      if (!Number.isNaN(ms) && ms > latestMs) {
        latestMs = ms;
        latestIso = attempt.occurredAt;
      }
    }
    return latestIso;
  }

  presentStudent(student: Student): Student {
    const { lastActivityAt: _existing, ...rest } = student;
    const latest = this.lastActivityAt(student.id);
    return {
      ...rest,
      settings: normalizeSettings(student.settings),
      ...(latest ? { lastActivityAt: latest } : {}),
    };
  }

  plan(id: string): DTO['Plan'] {
    this.student(id);
    return (
      this.state.plans[id] ?? {
        studentId: id,
        planId: null,
        revisionId: null,
        version: 0,
        entries: [],
      }
    );
  }

  contextForRead(id: string): Frozen {
    const frozen = this.state.contexts[id];
    const session = this.state.session;
    if (session.mode === 'ANONYMOUS') reject(401, 'AUTH_REQUIRED', 'Sign in to continue.');
    if (session.mode === 'TEACHER') {
      if (!frozen || frozen.info.ownerTeacherId !== session.teacherId)
        reject(404, 'RESOURCE_NOT_FOUND', 'Learning arrangement is unavailable.');
      return frozen;
    }
    const device = this.kioskDevice();
    if (
      !frozen ||
      frozen.info.ownerTeacherId !== device.ownerTeacherId ||
      device.currentContextId !== id
    ) {
      reject(404, 'RESOURCE_NOT_FOUND', 'Learning arrangement is unavailable.');
    }
    return frozen;
  }

  contextForAttemptUpload(id: string): Frozen {
    const frozen = this.state.contexts[id];
    const session = this.state.session;
    if (session.mode === 'ANONYMOUS') reject(401, 'AUTH_REQUIRED', 'Sign in to continue.');
    if (session.mode === 'TEACHER') {
      if (!frozen || frozen.info.ownerTeacherId !== session.teacherId)
        reject(404, 'RESOURCE_NOT_FOUND', 'Learning arrangement is unavailable.');
      return frozen;
    }
    // BR-41: Paired KIOSK tablet may upload delayed attempts for any context previously activated
    // on this browser deviceId under the same owning teacher during the current pairing epoch.
    const device = this.kioskDevice();
    if (
      !frozen ||
      frozen.info.ownerTeacherId !== device.ownerTeacherId ||
      frozen.deviceId !== device.deviceId ||
      Date.parse(frozen.info.createdAt) < Date.parse(device.pairedAt)
    ) {
      reject(404, 'RESOURCE_NOT_FOUND', 'Learning arrangement is unavailable.');
    }
    return frozen;
  }

  match(headers: Headers, version: number) {
    const etag = headers.get('If-Match');
    if (!etag)
      reject(
        428,
        'PRECONDITION_REQUIRED',
        'Reload the current version before saving. Your changes are kept.',
      );
    if (etag !== `"${version}"`)
      reject(
        412,
        'VERSION_MISMATCH',
        'This record changed. Your changes are kept; reload and review the current version.',
      );
  }

  private activeHelpOnDevice(classroomDeviceId: string): StoredHelpRequest | undefined {
    return Object.values(this.state.helpRequests).find(
      (h) =>
        h.classroomDeviceId === classroomDeviceId &&
        (h.status === 'OPEN' || h.status === 'ACKNOWLEDGED'),
    );
  }

  private resolveActiveHelpOnDevice(
    classroomDeviceId: string,
    stamp: string,
  ): StoredHelpRequest | undefined {
    const active = this.activeHelpOnDevice(classroomDeviceId);
    if (!active) return undefined;
    active.status = 'RESOLVED';
    active.resolvedAt = stamp;
    return active;
  }

  private presentHelpRequest(
    help: StoredHelpRequest,
    deviceLabel: string,
    studentAlias: string | null,
  ): HelpRequest {
    return {
      helpRequestId: help.helpRequestId,
      classroomDeviceId: help.classroomDeviceId,
      deviceLabel,
      contextId: help.contextId,
      studentId: help.studentId,
      studentAlias,
      status: help.status,
      reason: help.reason,
      requestedAt: help.requestedAt,
      acknowledgedAt: help.acknowledgedAt,
      resolvedAt: help.resolvedAt,
      studentResumedAt: help.studentResumedAt ?? null,
    };
  }

  private studentAliasForContextOrId(
    ownerTeacherId: string,
    studentId: string | null,
    contextId: string | null,
  ): string | null {
    if (studentId) {
      const student = this.state.students[studentId];
      if (student && student.ownerTeacherId === ownerTeacherId) return student.alias;
    }
    if (contextId) {
      const ctx = this.state.contexts[contextId];
      if (ctx && ctx.info.ownerTeacherId === ownerTeacherId) return ctx.bundle.student.alias;
    }
    return null;
  }

  private presentClassroomDevice(device: StoredClassroomDevice, nowIso: string): ClassroomDevice {
    const live = this.state.liveStates[device.classroomDeviceId] ?? null;
    const effectiveLastSeenAt =
      live && Date.parse(live.updatedAt) > Date.parse(device.lastSeenAt)
        ? live.updatedAt
        : device.lastSeenAt;
    const online =
      device.status === 'PAIRED' &&
      Date.parse(nowIso) - Date.parse(effectiveLastSeenAt) <= ONLINE_WINDOW_MS;

    const student =
      device.currentStudentId &&
      this.state.students[device.currentStudentId]?.ownerTeacherId === device.ownerTeacherId
        ? this.state.students[device.currentStudentId]
        : undefined;
    const context = device.currentContextId
      ? this.state.contexts[device.currentContextId]
      : undefined;
    const activeHelp = this.activeHelpOnDevice(device.classroomDeviceId);
    const alias = student?.alias ?? context?.bundle.student.alias ?? null;

    return {
      classroomDeviceId: device.classroomDeviceId,
      ownerTeacherId: device.ownerTeacherId,
      deviceId: device.deviceId,
      label: device.label,
      status: device.status,
      online,
      pairedAt: device.pairedAt,
      lastSeenAt: effectiveLastSeenAt,
      releaseRequestedAt: device.releaseRequestedAt,
      version: device.version,
      currentStudent: student
        ? {
            id: student.id,
            alias: student.alias,
            avatarKey: student.avatarKey,
            language: normalizeSettings(student.settings).language ?? 'en',
          }
        : null,
      currentContext: context
        ? {
            contextId: context.info.contextId,
            status: context.info.status,
            bundleDigest: context.info.bundleDigest,
            plannedActivityCount: context.bundle.activities.length,
            createdAt: context.info.createdAt,
            activatedAt: context.info.activatedAt,
          }
        : null,
      liveState: live ? structuredClone(live) : null,
      openHelpRequest: activeHelp ? this.presentHelpRequest(activeHelp, device.label, alias) : null,
    };
  }

  private presentKioskState(
    device: StoredClassroomDevice,
    nowIso: string,
  ): DTO['KioskStateResponse'] {
    const context = device.currentContextId
      ? this.state.contexts[device.currentContextId]
      : undefined;
    const activeHelp = this.activeHelpOnDevice(device.classroomDeviceId);
    const alias = context ? context.bundle.student.alias : null;
    return {
      classroomDeviceId: device.classroomDeviceId,
      ownerTeacherId: device.ownerTeacherId,
      deviceId: device.deviceId,
      deviceLabel: device.label,
      contextId: context ? context.info.contextId : null,
      contextStatus: context ? context.info.status : null,
      bundleDigest: context ? context.info.bundleDigest : null,
      studentAlias: alias,
      releaseRequested: device.releaseRequestedAt !== null,
      releaseRequestedAt: device.releaseRequestedAt,
      activeHelpRequest: activeHelp
        ? this.presentHelpRequest(activeHelp, device.label, alias)
        : null,
      serverTime: nowIso,
    };
  }

  private clearDeviceToStandby(device: StoredClassroomDevice, stamp: string) {
    device.currentStudentId = null;
    device.currentContextId = null;
    device.releaseRequestedAt = null;
    device.lastSeenAt = stamp;
    device.version += 1;
    this.state.liveStates[device.classroomDeviceId] = {
      classroomDeviceId: device.classroomDeviceId,
      screen: 'STANDBY',
      contextId: null,
      activityId: null,
      activityVersion: null,
      attemptId: null,
      itemIndex: null,
      itemCount: null,
      displaySeed: null,
      stage: null,
      planActivityStates: null,
      resultSummary: null,
      lastInteractionAt: stamp,
      updatedAt: stamp,
    };
  }

  private pairedDevicesForTeacher(ownerTeacherId: string): StoredClassroomDevice[] {
    return Object.values(this.state.classroomDevices)
      .filter((d) => d.ownerTeacherId === ownerTeacherId && d.status === 'PAIRED')
      .sort(
        (a, b) =>
          Date.parse(a.pairedAt) - Date.parse(b.pairedAt) ||
          a.classroomDeviceId.localeCompare(b.classroomDeviceId),
      );
  }

  private resolvePairLabel(
    ownerTeacherId: string,
    requestedLabel?: string | null,
    suggestedLabel?: string | null,
  ): string {
    const explicit = requestedLabel?.trim() || suggestedLabel?.trim();
    const taken = new Set(
      this.pairedDevicesForTeacher(ownerTeacherId).map((d) => d.label.toLowerCase()),
    );
    if (explicit) {
      if ([...explicit].length > 40)
        reject(422, 'VALIDATION_FAILED', 'Tablet name must be 40 characters or fewer.');
      if (!taken.has(explicit.toLowerCase())) return explicit;
    }
    for (let index = 1; index <= 99; index++) {
      const candidate = `Tablet ${index}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
    return `Tablet ${crypto.randomUUID().slice(0, 6)}`;
  }

  async dispatch(
    operation: string,
    request: Request,
    params: Record<string, string>,
  ): Promise<MockResult> {
    this.selectClient(request);
    this.reload();
    let body: unknown = undefined;
    if (request.method !== 'GET') {
      const rawText = await request.text();
      if (NO_BODY_OPERATIONS.has(operation)) {
        if (rawText.trim() !== '') {
          reject(422, 'VALIDATION_FAILED', `${operation} does not accept a request body.`);
        }
      } else if (rawText.trim() !== '') {
        try {
          body = JSON.parse(rawText);
        } catch {
          reject(400, 'MALFORMED_REQUEST', 'Malformed JSON request body.');
        }
      }
    }
    if (request.method !== 'GET' && request.headers.get('X-CSRF-TOKEN') !== this.state.csrf)
      reject(403, 'CSRF_INVALID', 'Refresh the session and try again.');
    const result = await this.execute(operation, request, params, body);
    if (responses[operation]) {
      const errors = schemaErrors(responses[operation], result.body);
      if (errors) throw new Error(`Mock ${operation} response violates contract: ${errors}`);
    }
    this.persist();
    return structuredClone(result);
  }

  async execute(
    operation: string,
    request: Request,
    p: Record<string, string>,
    body: unknown,
  ): Promise<MockResult> {
    const url = new URL(request.url);
    if (operation === 'readCsrf')
      return { body: { token: this.state.csrf, headerName: 'X-CSRF-TOKEN' } };
    if (operation === 'readSession') return { body: this.state.session };

    if (operation === 'login') {
      if (this.state.session.mode === 'KIOSK')
        reject(
          403,
          'ROLE_FORBIDDEN',
          'This browser is paired as a classroom student tablet. Unpair it first before signing in as a teacher.',
        );
      assertSchema('LoginRequest', body);
      const login = body as DTO['LoginRequest'];
      if (!login.username.trim() || !login.password.trim())
        reject(401, 'INVALID_CREDENTIALS', 'Enter a virtual username and password.');
      const name = login.username.trim().toLowerCase();
      this.state.teachers[name] ??= crypto.randomUUID();
      this.state.teacherDisplayNames ??= {};
      const displayName = (this.state.teacherDisplayNames[name] ??= defaultDisplayName(name));
      this.state.session = {
        mode: 'TEACHER',
        teacherId: this.state.teachers[name],
        username: name,
        displayName,
        expiresAt: EXPIRES,
      };
      this.state.csrf = crypto.randomUUID();
      return { body: this.state.session };
    }

    if (operation === 'registerTeacher') {
      if (this.state.session.mode === 'KIOSK')
        reject(
          403,
          'ROLE_FORBIDDEN',
          'This browser is paired as a classroom student tablet. Unpair it first before registering a teacher account.',
        );
      assertSchema('TeacherRegisterRequest', body);
      const input = body as DTO['TeacherRegisterRequest'];
      const fieldErrors: { path: string; message: string }[] = [];
      if (!input.registrationKey.trim())
        fieldErrors.push({
          path: 'registrationKey',
          message: 'Enter the institutional registration key.',
        });
      const username = input.username.trim().toLowerCase();
      if (!/^[a-z0-9._-]{1,100}$/.test(username))
        fieldErrors.push({
          path: 'username',
          message: 'Use 1–100 ASCII letters, numbers, dots, underscores, or hyphens.',
        });
      const displayName = input.displayName.trim();
      if (!displayName || displayName.length > 100)
        fieldErrors.push({
          path: 'displayName',
          message: 'Enter a display name of 1–100 characters.',
        });
      const pwBytes = new TextEncoder().encode(input.password).byteLength;
      if (!input.password.trim() || input.password.length < 8 || pwBytes > 72)
        fieldErrors.push({
          path: 'password',
          message: 'Use a password of 8–72 characters (up to 72 UTF-8 bytes).',
        });
      if (fieldErrors.length) reject(422, 'VALIDATION_FAILED', fieldErrors[0].message, fieldErrors);
      if (input.registrationKey !== MOCK_REGISTRATION_KEY)
        reject(
          403,
          'INVALID_REGISTRATION_SECRET',
          'Registration key was not accepted. Check the current institutional key and try again.',
        );
      if (this.state.teachers[username])
        reject(
          409,
          'USERNAME_TAKEN',
          'This username is already registered. Sign in or choose a different username.',
        );
      const teacherId = crypto.randomUUID();
      this.state.teachers[username] = teacherId;
      this.state.teacherDisplayNames ??= {};
      this.state.teacherDisplayNames[username] = displayName;
      this.state.session = {
        mode: 'TEACHER',
        teacherId,
        username,
        displayName,
        expiresAt: EXPIRES,
      };
      this.state.csrf = crypto.randomUUID();
      return { body: this.state.session, status: 201 };
    }

    if (operation === 'logout') {
      if (this.state.session.mode === 'KIOSK')
        reject(
          403,
          'ROLE_FORBIDDEN',
          'Use adult tablet maintenance to unpair a classroom student tablet.',
        );
      this.state.session = { mode: 'ANONYMOUS' };
      this.state.csrf = crypto.randomUUID();
      return { body: null, status: 204 };
    }

    if (operation === 'listStudents') {
      const owner = this.teacher();
      const rawQ = url.searchParams.get('q');
      const trimmedQ = rawQ ? rawQ.normalize('NFC').trim() : '';
      if ([...trimmedQ].length > 40)
        reject(400, 'MALFORMED_REQUEST', 'Search query must be 40 characters or fewer.');

      const rawSortBy = url.searchParams.get('sortBy');
      const sortBy = rawSortBy && rawSortBy !== '' ? rawSortBy : 'createdAt';
      if (sortBy !== 'alias' && sortBy !== 'createdAt' && sortBy !== 'lastActivityAt')
        reject(400, 'MALFORMED_REQUEST', 'Unsupported student sort field.');

      const rawSortDir = url.searchParams.get('sortDir');
      const sortDir = rawSortDir && rawSortDir !== '' ? rawSortDir : 'desc';
      if (sortDir !== 'asc' && sortDir !== 'desc')
        reject(400, 'MALFORMED_REQUEST', 'Unsupported student sort direction.');

      const dir = sortDir === 'asc' ? 1 : -1;
      const qLower = trimmedQ.toLowerCase();
      this.state.studentCreatedAt ??= {};
      const createdMap = this.state.studentCreatedAt;

      const filtered = Object.values(this.state.students)
        .filter(
          (s) =>
            s.ownerTeacherId === owner &&
            (url.searchParams.get('includeArchived') === 'true' || !s.archived) &&
            (!qLower || s.alias.toLowerCase().includes(qLower)),
        )
        .map((s) => this.presentStudent(s));

      filtered.sort((a, b) => {
        if (sortBy === 'alias') {
          const aAlias = a.alias.toLowerCase();
          const bAlias = b.alias.toLowerCase();
          if (aAlias !== bAlias) return (aAlias < bAlias ? -1 : 1) * dir;
        } else if (sortBy === 'lastActivityAt') {
          const aLast = a.lastActivityAt;
          const bLast = b.lastActivityAt;
          if (!aLast && bLast) return 1;
          if (aLast && !bLast) return -1;
          if (aLast && bLast) {
            const diff = Date.parse(aLast) - Date.parse(bLast);
            if (diff !== 0) return (diff < 0 ? -1 : 1) * dir;
          }
        } else {
          const aCreated = Date.parse(createdMap[a.id] ?? '2026-01-01T00:00:00.000Z');
          const bCreated = Date.parse(createdMap[b.id] ?? '2026-01-01T00:00:00.000Z');
          if (aCreated !== bCreated) return (aCreated < bCreated ? -1 : 1) * dir;
        }
        return b.id.localeCompare(a.id);
      });

      return { body: paginate(filtered, url) };
    }

    if (operation === 'createStudent') {
      const ownerTeacherId = this.teacher();
      assertSchema('StudentCreate', body);
      const candidate = body as DTO['StudentCreate'];
      if (!candidate.alias.trim()) reject(422, 'VALIDATION_FAILED', 'Alias cannot be blank.');
      const student: Student = {
        ...candidate,
        alias: candidate.alias.trim(),
        settings: normalizeSettings(candidate.settings),
        id: crypto.randomUUID(),
        ownerTeacherId,
        version: 1,
        archived: false,
      };
      this.state.students[student.id] = student;
      this.state.studentCreatedAt ??= {};
      this.state.studentCreatedAt[student.id] = nextMonotonicIso();
      return { body: this.presentStudent(student), status: 201, version: 1 };
    }

    if (operation === 'readStudent') {
      const student = this.student(p.studentId);
      return {
        body: this.presentStudent(student),
        version: student.version,
      };
    }

    if (operation === 'updateStudent') {
      const student = this.student(p.studentId);
      const currentSettings = normalizeSettings(student.settings);
      this.match(request.headers, student.version);
      assertSchema('StudentPatch', body);
      const candidate = body as DTO['StudentPatch'];
      if (candidate.alias !== undefined && !candidate.alias.trim())
        reject(422, 'VALIDATION_FAILED', 'Alias cannot be blank.');
      const nextAlias = candidate.alias !== undefined ? candidate.alias.trim() : student.alias;
      const nextAvatarKey = candidate.avatarKey ?? student.avatarKey;
      const nextSettings = candidate.settings
        ? {
            ...structuredClone(candidate.settings),
            language: candidate.settings.language ?? currentSettings.language ?? 'en',
          }
        : currentSettings;
      const nextArchived = candidate.archived ?? student.archived;
      const changed =
        nextAlias !== student.alias ||
        nextAvatarKey !== student.avatarKey ||
        canonical(nextSettings) !== canonical(currentSettings) ||
        nextArchived !== student.archived;
      if (student.archived) {
        if (!changed && candidate.archived === true)
          return {
            body: { ...student, settings: currentSettings },
            version: student.version,
          };
        reject(409, 'STUDENT_ARCHIVED', 'Archived profiles are read only. History is retained.');
      }
      if (!changed)
        return {
          body: { ...student, settings: currentSettings },
          version: student.version,
        };
      const updated: Student = {
        ...student,
        alias: nextAlias,
        avatarKey: nextAvatarKey,
        settings: structuredClone(nextSettings),
        archived: nextArchived,
        version: student.version + 1,
      };
      this.state.students[student.id] = updated;
      return { body: this.presentStudent(updated), version: updated.version };
    }

    if (operation === 'listActivities') {
      this.teacher();
      const locale = resolveLocaleParam(url, 'en')!;
      const source = locale === 'ms' ? activitiesMs : activities;
      const items = ACTIVE_ACTIVITY_IDS.map((activityId) => {
        const match = source.find((a) => a.id === activityId && a.version === 1)!;
        const { items: _items, resources: _resources, ...summary } = match;
        return { ...summary, availableLocales: ['en', 'ms'] as ('en' | 'ms')[] };
      });
      return { body: { items } };
    }

    if (operation === 'readActivity') {
      this.teacher();
      const locale = resolveLocaleParam(url);
      const version = Number(p.version);
      let activity: DTO['ActivityDefinition'] | undefined;
      if (locale === 'ms') {
        activity =
          activitiesMs.find((a) => a.id === p.activityId && a.version === version) ??
          activities.find(
            (a) => a.id === p.activityId && a.version === version && a.locale === 'ms',
          );
      } else if (locale === 'en') {
        activity = activities.find(
          (a) => a.id === p.activityId && a.version === version && a.locale === 'en',
        );
      } else {
        activity = activities.find((a) => a.id === p.activityId && a.version === version);
      }
      if (!activity) reject(404, 'ACTIVITY_NOT_FOUND', 'Activity version is unavailable.');
      return { body: activity };
    }

    if (operation === 'readPlan') {
      const plan = this.plan(p.studentId);
      return { body: plan, version: plan.version };
    }
    if (operation === 'replacePlan') return this.replacePlan(p.studentId, request.headers, body);
    if (operation === 'readContext') return { body: this.contextForRead(p.contextId).info };
    if (operation === 'readBundle') return { body: this.contextForRead(p.contextId).bundle };
    if (operation === 'putAttempt') return this.putAttempt(p.attemptId, body);
    if (operation === 'readAttempt') {
      const detail = this.state.attempts[p.attemptId];
      this.teacher();
      if (!detail) reject(404, 'RESOURCE_NOT_FOUND', 'Attempt is unavailable.');
      this.student(detail.receipt.studentId);
      return { body: { ...detail, context: this.state.contexts[detail.receipt.contextId].info } };
    }
    if (
      operation === 'listAttempts' ||
      operation === 'readSummary' ||
      operation === 'listStudentContexts'
    ) {
      this.student(p.studentId);
      const allAttempts = Object.values(this.state.attempts);
      const contexts = Object.values(this.state.contexts);
      if (operation === 'listStudentContexts') {
        return {
          body: paginate(listStudentContexts(contexts, allAttempts, p.studentId, url), url),
        };
      }
      const attempts = confirmedSet(allAttempts, p.studentId, url);
      return {
        body:
          operation === 'readSummary'
            ? summarize(attempts, p.studentId, url, contexts, allAttempts)
            : paginate(attempts.map(listItem), url),
      };
    }

    // --- Classroom Teacher Operations ---
    if (operation === 'issuePairingToken') return this.issuePairingToken(body);
    if (operation === 'revokePairingToken') return this.revokePairingToken(p.tokenId);
    if (operation === 'listClassroomDevices') return this.listClassroomDevices();
    if (operation === 'renameClassroomDevice')
      return this.renameClassroomDevice(p.classroomDeviceId, request.headers, body);
    if (operation === 'unpairClassroomDevice')
      return this.unpairClassroomDevice(p.classroomDeviceId);
    if (operation === 'assignStudentToDevice')
      return this.assignStudentToDevice(p.classroomDeviceId, body);
    if (operation === 'cancelDeviceAssignment')
      return this.cancelDeviceAssignment(p.classroomDeviceId);
    if (operation === 'releaseClassroomDevice')
      return this.releaseClassroomDevice(p.classroomDeviceId, body);
    if (operation === 'readDeviceObservationSnapshot')
      return this.readDeviceObservationSnapshot(p.classroomDeviceId);
    if (operation === 'acknowledgeHelpRequest') return this.acknowledgeHelpRequest(p.helpRequestId);
    if (operation === 'resolveHelpRequest') return this.resolveHelpRequest(p.helpRequestId);
    if (operation === 'streamClassroomEvents') {
      this.teacher();
      const stamp = new Date().toISOString();
      return {
        body: `event: connected\ndata: ${JSON.stringify({ eventType: 'connected', occurredAt: stamp })}\n\n`,
        contentType: 'text/event-stream',
      };
    }

    // --- Kiosk Student Tablet Operations ---
    if (operation === 'pairKioskDevice') return this.pairKioskDevice(body);
    if (operation === 'readKioskState') return this.readKioskState();
    if (operation === 'activateKioskContext') return this.activateKioskContext(p.contextId, body);
    if (operation === 'updateKioskLiveState') return this.updateKioskLiveState(body);
    if (operation === 'requestKioskHelp') return this.requestKioskHelp(body);
    if (operation === 'cancelKioskHelp') return this.cancelKioskHelp();
    if (operation === 'acknowledgeKioskRelease') return this.acknowledgeKioskRelease();
    if (operation === 'unpairKioskSelf') return this.unpairKioskSelf(body);
    if (operation === 'streamKioskEvents') {
      const device = this.kioskDevice();
      const stamp = new Date().toISOString();
      device.lastSeenAt = stamp;
      return {
        body: `event: connected\ndata: ${JSON.stringify({ eventType: 'connected', classroomDeviceId: device.classroomDeviceId, occurredAt: stamp })}\n\n`,
        contentType: 'text/event-stream',
      };
    }

    reject(503, 'SERVICE_UNAVAILABLE', 'This Mock operation is not implemented yet.');
  }

  issuePairingToken(body: unknown): MockResult {
    const ownerTeacherId = this.teacher();
    if (body !== undefined) assertSchema('IssuePairingTokenRequest', body);
    const input = (body as DTO['IssuePairingTokenRequest'] | undefined) ?? {};
    if (this.pairedDevicesForTeacher(ownerTeacherId).length >= MAX_PAIRED_DEVICES) {
      reject(
        409,
        'DEVICE_LIMIT_REACHED',
        `Maximum of ${MAX_PAIRED_DEVICES} classroom tablets are already paired.`,
      );
    }
    const suggestedLabel = input.suggestedLabel?.trim() || null;
    if (suggestedLabel && [...suggestedLabel].length > 40) {
      reject(422, 'VALIDATION_FAILED', 'Suggested tablet name must be 40 characters or fewer.');
    }
    const nowMs = Date.now();
    const activeCodes = new Set(
      Object.values(this.state.pairingTokens)
        .filter((t) => !t.redeemedAt && !t.revokedAt && Date.parse(t.expiresAt) > nowMs)
        .map((t) => t.shortCode),
    );
    const shortCode = randomShortCode(activeCodes);
    const token = randomPairingToken();
    const tokenId = crypto.randomUUID();
    const expiresAt = new Date(nowMs + PAIRING_TTL_MS).toISOString();
    this.state.pairingTokens[tokenId] = {
      tokenId,
      ownerTeacherId,
      token,
      shortCode,
      suggestedLabel,
      expiresAt,
      redeemedAt: null,
      revokedAt: null,
    };
    const response: DTO['PairingTokenIssued'] = {
      tokenId,
      token,
      shortCode,
      pairUrlPath: `/pair?code=${encodeURIComponent(token)}`,
      suggestedLabel: suggestedLabel ?? this.resolvePairLabel(ownerTeacherId, undefined, undefined),
      expiresAt,
    };
    return { body: response, status: 201 };
  }

  revokePairingToken(tokenId: string): MockResult {
    const ownerTeacherId = this.teacher();
    const token = this.state.pairingTokens[tokenId];
    if (!token || token.ownerTeacherId !== ownerTeacherId) {
      reject(404, 'RESOURCE_NOT_FOUND', 'Pairing token was not found.');
    }
    token.revokedAt ??= new Date().toISOString();
    return { body: null, status: 204 };
  }

  listClassroomDevices(): MockResult {
    const ownerTeacherId = this.teacher();
    const nowIso = new Date().toISOString();
    const devices = this.pairedDevicesForTeacher(ownerTeacherId).map((d) =>
      this.presentClassroomDevice(d, nowIso),
    );
    return {
      body: {
        devices,
        maxPairedDevices: MAX_PAIRED_DEVICES,
        serverTime: nowIso,
      },
    };
  }

  renameClassroomDevice(classroomDeviceId: string, headers: Headers, body: unknown): MockResult {
    const device = this.ownedPairedDevice(classroomDeviceId);
    this.match(headers, device.version);
    assertSchema('RenameClassroomDeviceRequest', body);
    const input = body as DTO['RenameClassroomDeviceRequest'];
    const trimmed = input.label.trim();
    if (!trimmed || [...trimmed].length > 40) {
      reject(422, 'VALIDATION_FAILED', 'Enter a tablet name between 1 and 40 characters.');
    }
    const stamp = new Date().toISOString();
    if (trimmed !== device.label) {
      device.label = trimmed;
      device.version += 1;
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'device_updated',
        { classroomDeviceId: device.classroomDeviceId, contextId: device.currentContextId },
        stamp,
      );
      this.broadcastToKiosk(
        device.ownerTeacherId,
        device.classroomDeviceId,
        'device_updated',
        { contextId: device.currentContextId },
        stamp,
      );
    }
    return {
      body: this.presentClassroomDevice(device, stamp),
      version: device.version,
    };
  }

  unpairClassroomDevice(classroomDeviceId: string): MockResult {
    const device = this.ownedPairedDevice(classroomDeviceId);
    const stamp = new Date().toISOString();
    if (device.currentContextId && this.state.contexts[device.currentContextId]) {
      const ctx = this.state.contexts[device.currentContextId];
      ctx.info.status = 'CLOSED';
      ctx.info.closedAt ??= stamp;
    }
    const resolvedHelp = this.resolveActiveHelpOnDevice(device.classroomDeviceId, stamp);
    device.status = 'UNPAIRED';
    device.unpairedAt = stamp;
    device.currentStudentId = null;
    device.currentContextId = null;
    device.releaseRequestedAt = null;
    device.version += 1;
    delete this.state.liveStates[device.classroomDeviceId];

    if (resolvedHelp) {
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'help_resolved',
        {
          classroomDeviceId: device.classroomDeviceId,
          contextId: resolvedHelp.contextId,
          helpRequest: this.presentHelpRequest(resolvedHelp, device.label, null),
        },
        stamp,
      );
    }
    this.broadcastToTeacher(
      device.ownerTeacherId,
      'device_unpaired',
      { classroomDeviceId: device.classroomDeviceId },
      stamp,
    );
    this.broadcastToKiosk(
      device.ownerTeacherId,
      device.classroomDeviceId,
      'device_unpaired',
      {},
      stamp,
    );
    return { body: null, status: 204 };
  }

  async assignStudentToDevice(classroomDeviceId: string, body: unknown): Promise<MockResult> {
    const device = this.ownedPairedDevice(classroomDeviceId);
    assertSchema('AssignDeviceRequest', body);
    const input = body as DTO['AssignDeviceRequest'];
    const student = this.student(input.studentId);
    const stamp = new Date().toISOString();

    if (device.currentContextId === input.contextId) {
      const existing = this.state.contexts[input.contextId];
      if (!existing || existing.info.studentId !== student.id) {
        reject(409, 'CONTEXT_ID_CONFLICT', 'Context ID is bound to a different student.');
      }
      return {
        body: {
          device: this.presentClassroomDevice(device, stamp),
          context: existing.info,
          replayed: true,
        },
        status: 200,
      };
    }

    if (device.currentContextId !== null) {
      reject(409, 'DEVICE_BUSY', 'Classroom tablet already has an assigned learning session.');
    }
    if (this.state.contexts[input.contextId]) {
      reject(409, 'CONTEXT_ID_CONFLICT', 'Context ID is already used by a previous session.');
    }

    const otherAssignedDevice = Object.values(this.state.classroomDevices).find(
      (d) =>
        d.status === 'PAIRED' &&
        d.classroomDeviceId !== device.classroomDeviceId &&
        d.currentStudentId === student.id,
    );
    if (otherAssignedDevice) {
      reject(
        409,
        'ACTIVE_CONTEXT_EXISTS',
        `Student is already assigned to ${otherAssignedDevice.label}.`,
        undefined,
        undefined,
        {
          activeDeviceLabel: otherAssignedDevice.label,
          activeClassroomDeviceId: otherAssignedDevice.classroomDeviceId,
        },
      );
    }

    const activeContext = Object.values(this.state.contexts).find(
      (c) => c.info.studentId === student.id && c.info.status === 'ACTIVE',
    );
    if (activeContext) {
      const onDevice = Object.values(this.state.classroomDevices).find(
        (d) => d.status === 'PAIRED' && d.currentContextId === activeContext.info.contextId,
      );
      reject(
        409,
        'ACTIVE_CONTEXT_EXISTS',
        onDevice
          ? `Student already has an active learning context on ${onDevice.label}.`
          : 'Another learning context is active for this student.',
        undefined,
        undefined,
        onDevice
          ? {
              activeDeviceLabel: onDevice.label,
              activeClassroomDeviceId: onDevice.classroomDeviceId,
            }
          : undefined,
      );
    }

    if (student.archived) {
      reject(
        409,
        'STUDENT_ARCHIVED',
        'Archived profiles are read only and cannot start a new learning session.',
      );
    }
    const plan = this.plan(student.id);
    if (!plan.revisionId || plan.entries.length === 0) {
      reject(
        409,
        'EMPTY_LEARNING_PLAN',
        'Choose 1 to 3 activities in the student plan before assigning a tablet.',
      );
    }

    const frozenSettings = normalizeSettings(student.settings);
    const language = frozenSettings.language ?? 'en';
    const bundle: Bundle = {
      contextId: input.contextId,
      bundleVersion: 1,
      bundleDigest: '0'.repeat(64),
      student: {
        id: student.id,
        alias: student.alias,
        avatarKey: student.avatarKey,
        ownerTeacherId: student.ownerTeacherId,
      },
      settings: frozenSettings,
      planRevisionId: plan.revisionId,
      activities: plan.entries.map((e) => {
        const source = language === 'ms' ? activitiesMs : activities;
        const resolved =
          source.find((a) => a.id === e.activityId && a.version === e.activityVersion) ??
          activities.find((a) => a.id === e.activityId && a.version === e.activityVersion)!;
        return structuredClone(resolved);
      }),
    };
    const { bundleDigest: _digest, ...digestInput } = bundle;
    const bytes = new TextEncoder().encode(canonical(digestInput));
    bundle.bundleDigest = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('');

    const info: DTO['ContextInfo'] = {
      contextId: input.contextId,
      ownerTeacherId: student.ownerTeacherId,
      studentId: student.id,
      planRevisionId: plan.revisionId,
      profileVersion: student.version,
      status: 'PREPARED',
      bundleDigest: bundle.bundleDigest,
      createdAt: stamp,
      activatedAt: null,
      closedAt: null,
    };

    this.state.contexts[input.contextId] = {
      info,
      bundle,
      deviceId: device.deviceId,
    };

    device.currentStudentId = student.id;
    device.currentContextId = input.contextId;
    device.releaseRequestedAt = null;
    device.version += 1;

    this.broadcastToKiosk(
      device.ownerTeacherId,
      device.classroomDeviceId,
      'assignment_ready',
      { contextId: input.contextId },
      stamp,
    );
    this.broadcastToTeacher(
      device.ownerTeacherId,
      'device_updated',
      { classroomDeviceId: device.classroomDeviceId, contextId: input.contextId },
      stamp,
    );

    return {
      body: {
        device: this.presentClassroomDevice(device, stamp),
        context: info,
        replayed: false,
      },
      status: 201,
    };
  }

  cancelDeviceAssignment(classroomDeviceId: string): MockResult {
    const device = this.ownedPairedDevice(classroomDeviceId);
    const stamp = new Date().toISOString();
    if (!device.currentContextId) {
      return { body: this.presentClassroomDevice(device, stamp) };
    }
    const context = this.state.contexts[device.currentContextId];
    if (context?.info.status === 'ACTIVE') {
      reject(409, 'DEVICE_BUSY', 'Session is already active; use release to end active learning.');
    }
    const closedContextId = device.currentContextId;
    if (context) {
      context.info.status = 'CLOSED';
      context.info.closedAt ??= stamp;
    }
    const resolvedHelp = this.resolveActiveHelpOnDevice(device.classroomDeviceId, stamp);
    this.clearDeviceToStandby(device, stamp);

    if (resolvedHelp) {
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'help_resolved',
        {
          classroomDeviceId: device.classroomDeviceId,
          contextId: resolvedHelp.contextId,
          helpRequest: this.presentHelpRequest(resolvedHelp, device.label, null),
        },
        stamp,
      );
    }
    this.broadcastToKiosk(
      device.ownerTeacherId,
      device.classroomDeviceId,
      'assignment_cancelled',
      { contextId: closedContextId },
      stamp,
    );
    this.broadcastToTeacher(
      device.ownerTeacherId,
      'device_updated',
      { classroomDeviceId: device.classroomDeviceId, contextId: null },
      stamp,
    );
    return { body: this.presentClassroomDevice(device, stamp) };
  }

  releaseClassroomDevice(classroomDeviceId: string, body: unknown): MockResult {
    const device = this.ownedPairedDevice(classroomDeviceId);
    if (body !== undefined) assertSchema('ReleaseDeviceRequest', body);
    const force = Boolean((body as DTO['ReleaseDeviceRequest'] | undefined)?.force);
    const stamp = new Date().toISOString();
    if (!device.currentContextId) {
      return { body: this.presentClassroomDevice(device, stamp) };
    }
    const context = this.state.contexts[device.currentContextId];
    const contextId = device.currentContextId;
    if (!context || context.info.status !== 'ACTIVE' || force) {
      if (context) {
        context.info.status = 'CLOSED';
        context.info.closedAt ??= stamp;
      }
      const resolvedHelp = this.resolveActiveHelpOnDevice(device.classroomDeviceId, stamp);
      this.clearDeviceToStandby(device, stamp);
      if (resolvedHelp) {
        this.broadcastToTeacher(
          device.ownerTeacherId,
          'help_resolved',
          {
            classroomDeviceId: device.classroomDeviceId,
            contextId: resolvedHelp.contextId,
            helpRequest: this.presentHelpRequest(resolvedHelp, device.label, null),
          },
          stamp,
        );
      }
      this.broadcastToKiosk(
        device.ownerTeacherId,
        device.classroomDeviceId,
        'device_released',
        { contextId },
        stamp,
      );
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'device_updated',
        { classroomDeviceId: device.classroomDeviceId, contextId: null },
        stamp,
      );
      return { body: this.presentClassroomDevice(device, stamp) };
    }

    device.releaseRequestedAt ??= stamp;
    device.version += 1;
    this.broadcastToKiosk(
      device.ownerTeacherId,
      device.classroomDeviceId,
      'release_requested',
      { contextId },
      stamp,
    );
    this.broadcastToTeacher(
      device.ownerTeacherId,
      'device_updated',
      { classroomDeviceId: device.classroomDeviceId, contextId },
      stamp,
    );
    return { body: this.presentClassroomDevice(device, stamp) };
  }

  readDeviceObservationSnapshot(classroomDeviceId: string): MockResult {
    const device = this.ownedPairedDevice(classroomDeviceId);
    const stamp = new Date().toISOString();
    const deviceView = this.presentClassroomDevice(device, stamp);
    const context = device.currentContextId
      ? this.state.contexts[device.currentContextId]
      : undefined;
    return {
      body: {
        device: deviceView,
        liveState: deviceView.liveState,
        openHelpRequest: deviceView.openHelpRequest,
        bundle: context ? structuredClone(context.bundle) : null,
        serverTime: stamp,
      },
    };
  }

  acknowledgeHelpRequest(helpRequestId: string): MockResult {
    const teacherId = this.teacher();
    const help = this.state.helpRequests[helpRequestId];
    if (!help || help.ownerTeacherId !== teacherId) {
      reject(404, 'RESOURCE_NOT_FOUND', 'Help request was not found.');
    }
    if (help.status === 'RESOLVED') {
      reject(409, 'HELP_REQUEST_CLOSED', 'This help request has already been resolved.');
    }
    const device = this.ownedPairedDevice(help.classroomDeviceId);
    const stamp = new Date().toISOString();
    if (help.status === 'OPEN') {
      help.status = 'ACKNOWLEDGED';
      help.acknowledgedAt = stamp;
    }
    const alias = this.studentAliasForContextOrId(teacherId, help.studentId, help.contextId);
    const helpView = this.presentHelpRequest(help, device.label, alias);
    this.broadcastToKiosk(
      teacherId,
      device.classroomDeviceId,
      'help_acknowledged',
      { contextId: help.contextId, helpRequest: helpView },
      stamp,
    );
    this.broadcastToTeacher(
      teacherId,
      'help_updated',
      {
        classroomDeviceId: device.classroomDeviceId,
        contextId: help.contextId,
        helpRequest: helpView,
      },
      stamp,
    );
    return { body: helpView };
  }

  resolveHelpRequest(helpRequestId: string): MockResult {
    const teacherId = this.teacher();
    const help = this.state.helpRequests[helpRequestId];
    if (!help || help.ownerTeacherId !== teacherId) {
      reject(404, 'RESOURCE_NOT_FOUND', 'Help request was not found.');
    }
    const stamp = new Date().toISOString();
    const device = this.state.classroomDevices[help.classroomDeviceId];
    const alias = this.studentAliasForContextOrId(teacherId, help.studentId, help.contextId);
    if (help.status !== 'RESOLVED') {
      help.status = 'RESOLVED';
      help.resolvedAt = stamp;
      const helpView = this.presentHelpRequest(help, device?.label ?? 'Unpaired tablet', alias);
      this.broadcastToKiosk(
        teacherId,
        help.classroomDeviceId,
        'help_resolved',
        { contextId: help.contextId, helpRequest: helpView },
        stamp,
      );
      this.broadcastToTeacher(
        teacherId,
        'help_resolved',
        {
          classroomDeviceId: help.classroomDeviceId,
          contextId: help.contextId,
          helpRequest: helpView,
        },
        stamp,
      );
    }
    return {
      body: this.presentHelpRequest(help, device?.label ?? 'Unpaired tablet', alias),
    };
  }

  pairKioskDevice(body: unknown): MockResult {
    if (this.state.session.mode === 'TEACHER') {
      reject(
        403,
        'ROLE_FORBIDDEN',
        'Teacher sessions cannot redeem a student tablet pairing code. Open pairing in a student tablet browser.',
      );
    }
    assertSchema('PairKioskDeviceRequest', body);
    const input = body as DTO['PairKioskDeviceRequest'];
    const lookup = normalizePairingLookup(input.code);
    const nowMs = Date.now();
    const stamp = new Date(nowMs).toISOString();

    const matchedToken = Object.values(this.state.pairingTokens).find(
      (t) =>
        (t.shortCode === lookup || t.token === input.code.trim()) &&
        !t.redeemedAt &&
        !t.revokedAt &&
        Date.parse(t.expiresAt) > nowMs,
    );
    if (!matchedToken) {
      reject(
        401,
        'PAIRING_TOKEN_INVALID',
        'Pairing code is invalid, expired, or has already been used.',
      );
    }

    // BR-43: Unpair any pre-existing PAIRED classroom_device bound to this session or browser deviceId first.
    const toReplace = new Set<string>();
    if (this.state.session.mode === 'KIOSK') {
      toReplace.add(this.state.session.classroomDeviceId);
    }
    for (const d of Object.values(this.state.classroomDevices)) {
      if (d.status === 'PAIRED' && d.deviceId === input.deviceId) {
        toReplace.add(d.classroomDeviceId);
      }
    }
    for (const oldId of toReplace) {
      const oldDevice = this.state.classroomDevices[oldId];
      if (!oldDevice || oldDevice.status !== 'PAIRED') continue;
      if (oldDevice.currentContextId && this.state.contexts[oldDevice.currentContextId]) {
        this.state.contexts[oldDevice.currentContextId].info.status = 'CLOSED';
        this.state.contexts[oldDevice.currentContextId].info.closedAt ??= stamp;
      }
      const resolvedHelp = this.resolveActiveHelpOnDevice(oldDevice.classroomDeviceId, stamp);
      oldDevice.status = 'UNPAIRED';
      oldDevice.unpairedAt = stamp;
      oldDevice.currentStudentId = null;
      oldDevice.currentContextId = null;
      oldDevice.releaseRequestedAt = null;
      oldDevice.version += 1;
      delete this.state.liveStates[oldDevice.classroomDeviceId];
      if (resolvedHelp) {
        this.broadcastToTeacher(
          oldDevice.ownerTeacherId,
          'help_resolved',
          {
            classroomDeviceId: oldDevice.classroomDeviceId,
            contextId: resolvedHelp.contextId,
            helpRequest: this.presentHelpRequest(resolvedHelp, oldDevice.label, null),
          },
          stamp,
        );
      }
      this.broadcastToTeacher(
        oldDevice.ownerTeacherId,
        'device_unpaired',
        { classroomDeviceId: oldDevice.classroomDeviceId },
        stamp,
      );
    }

    if (this.pairedDevicesForTeacher(matchedToken.ownerTeacherId).length >= MAX_PAIRED_DEVICES) {
      reject(
        409,
        'DEVICE_LIMIT_REACHED',
        `Maximum of ${MAX_PAIRED_DEVICES} classroom tablets are already paired.`,
      );
    }

    const label = this.resolvePairLabel(
      matchedToken.ownerTeacherId,
      input.label,
      matchedToken.suggestedLabel,
    );
    const classroomDeviceId = crypto.randomUUID();
    const pairedDevice: StoredClassroomDevice = {
      classroomDeviceId,
      ownerTeacherId: matchedToken.ownerTeacherId,
      deviceId: input.deviceId,
      label,
      status: 'PAIRED',
      pairedAt: stamp,
      unpairedAt: null,
      lastSeenAt: stamp,
      releaseRequestedAt: null,
      version: 1,
      currentStudentId: null,
      currentContextId: null,
    };
    this.state.classroomDevices[classroomDeviceId] = pairedDevice;
    this.state.liveStates[classroomDeviceId] = {
      classroomDeviceId,
      screen: 'STANDBY',
      contextId: null,
      activityId: null,
      activityVersion: null,
      attemptId: null,
      itemIndex: null,
      itemCount: null,
      displaySeed: null,
      stage: null,
      planActivityStates: null,
      resultSummary: null,
      lastInteractionAt: stamp,
      updatedAt: stamp,
    };
    matchedToken.redeemedAt = stamp;

    this.state.session = {
      mode: 'KIOSK',
      ownerTeacherId: pairedDevice.ownerTeacherId,
      classroomDeviceId: pairedDevice.classroomDeviceId,
      deviceId: pairedDevice.deviceId,
      deviceLabel: pairedDevice.label,
      contextId: null,
      expiresAt: EXPIRES,
    };
    this.state.csrf = crypto.randomUUID();

    this.broadcastToTeacher(
      pairedDevice.ownerTeacherId,
      'device_paired',
      { classroomDeviceId: pairedDevice.classroomDeviceId },
      stamp,
    );

    return { body: this.state.session };
  }

  readKioskState(): MockResult {
    const device = this.kioskDevice();
    const stamp = new Date().toISOString();
    device.lastSeenAt = stamp;
    return { body: this.presentKioskState(device, stamp) };
  }

  activateKioskContext(contextId: string, body: unknown): MockResult {
    const device = this.kioskDevice();
    assertSchema('ActivateRequest', body);
    const input = body as DTO['ActivateRequest'];
    const frozen = this.state.contexts[contextId];
    if (
      !frozen ||
      frozen.info.ownerTeacherId !== device.ownerTeacherId ||
      device.currentContextId !== contextId
    ) {
      reject(404, 'RESOURCE_NOT_FOUND', 'Assigned learning context was not found.');
    }
    if (frozen.info.status === 'CLOSED') {
      reject(409, 'CONTEXT_CLOSED', 'This learning arrangement has ended.');
    }
    if (input.bundleDigest !== frozen.info.bundleDigest) {
      reject(409, 'BUNDLE_MISMATCH', 'Prepare the matching resources again.');
    }

    const stamp = new Date().toISOString();
    const replayed = frozen.info.status === 'ACTIVE';
    if (!replayed) {
      const student = this.state.students[frozen.info.studentId];
      const currentPlan = this.state.plans[frozen.info.studentId];
      let autoClearError: { code: string; detail: string } | undefined;

      if (!student || student.archived) {
        autoClearError = {
          code: 'STUDENT_ARCHIVED',
          detail: 'Archived profiles are read only and cannot start a new learning session.',
        };
      } else if (
        student.version !== frozen.info.profileVersion ||
        !currentPlan ||
        currentPlan.revisionId !== frozen.info.planRevisionId ||
        currentPlan.entries.length === 0
      ) {
        autoClearError = {
          code: 'CONTEXT_STALE',
          detail: 'Profile or arrangement changed. Ask the teacher to assign again.',
        };
      } else if (
        Object.values(this.state.contexts).some(
          (c) => c !== frozen && c.info.studentId === student.id && c.info.status === 'ACTIVE',
        )
      ) {
        autoClearError = {
          code: 'ACTIVE_CONTEXT_EXISTS',
          detail: 'Another learning context is already active for this student.',
        };
      }

      if (autoClearError && AUTO_CLEAR_ACTIVATION_CODES.has(autoClearError.code)) {
        // BR-38: Commit closing the stale PREPARED context (activatedAt stays null) and returning tablet to Standby!
        frozen.info.status = 'CLOSED';
        frozen.info.closedAt ??= stamp;
        this.clearDeviceToStandby(device, stamp);
        this.persist();
        this.broadcastToKiosk(
          device.ownerTeacherId,
          device.classroomDeviceId,
          'assignment_cancelled',
          { contextId },
          stamp,
        );
        this.broadcastToTeacher(
          device.ownerTeacherId,
          'device_updated',
          { classroomDeviceId: device.classroomDeviceId, contextId: null },
          stamp,
        );
        reject(409, autoClearError.code, autoClearError.detail);
      }
    }

    frozen.info.status = 'ACTIVE';
    frozen.info.activatedAt ??= stamp;
    device.lastSeenAt = stamp;

    if (!replayed) {
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'device_updated',
        { classroomDeviceId: device.classroomDeviceId, contextId },
        stamp,
      );
    }

    return {
      body: {
        contextId,
        mode: 'KIOSK',
        activatedAt: frozen.info.activatedAt,
        replayed,
      },
    };
  }

  updateKioskLiveState(body: unknown): MockResult {
    const device = this.kioskDevice();
    assertSchema('LiveStateUpdateRequest', body);
    const input = body as DTO['LiveStateUpdateRequest'];
    if (input.contextId !== undefined && input.contextId !== null) {
      if (device.currentContextId !== input.contextId) {
        reject(
          422,
          'VALIDATION_FAILED',
          'Live state contextId does not match the tablet’s active assignment.',
        );
      }
    }
    if (
      input.itemIndex !== undefined &&
      input.itemIndex !== null &&
      input.itemCount !== undefined &&
      input.itemCount !== null &&
      (input.itemIndex < 0 || input.itemCount < 1 || input.itemIndex >= input.itemCount)
    ) {
      reject(422, 'VALIDATION_FAILED', 'Live state itemIndex must be within 0..itemCount-1.');
    }

    const stamp = new Date().toISOString();
    device.lastSeenAt = stamp;
    const saved: DeviceLiveState = {
      classroomDeviceId: device.classroomDeviceId,
      screen: input.screen,
      contextId: input.contextId ?? null,
      activityId: input.activityId ?? null,
      activityVersion: input.activityVersion ?? null,
      attemptId: input.attemptId ?? null,
      itemIndex: input.itemIndex ?? null,
      itemCount: input.itemCount ?? null,
      displaySeed: input.displaySeed ?? null,
      stage: input.stage
        ? {
            selectedChoiceId: input.stage.selectedChoiceId ?? null,
            orderedChoiceIds: [...input.stage.orderedChoiceIds],
            helpStep: input.stage.helpStep,
            hinted: input.stage.hinted,
            demonstrated: input.stage.demonstrated,
            terminal: input.stage.terminal,
            feedbackKind: input.stage.feedbackKind,
            blockReason: input.stage.blockReason,
            soundEnabled: input.stage.soundEnabled,
            paused: input.stage.paused,
          }
        : null,
      planActivityStates: input.planActivityStates ? { ...input.planActivityStates } : null,
      resultSummary: input.resultSummary
        ? {
            state: input.resultSummary.state,
            rewardKind: input.resultSummary.rewardKind ?? null,
            skippedItems: input.resultSummary.skippedItems,
            resting: input.resultSummary.resting,
          }
        : null,
      lastInteractionAt: input.lastInteractionAt,
      updatedAt: stamp,
    };
    this.state.liveStates[device.classroomDeviceId] = saved;

    this.broadcastToTeacher(
      device.ownerTeacherId,
      'device_live_state',
      {
        classroomDeviceId: device.classroomDeviceId,
        contextId: saved.contextId,
        liveState: structuredClone(saved),
      },
      stamp,
    );
    return { body: saved };
  }

  requestKioskHelp(body: unknown): MockResult {
    const device = this.kioskDevice();
    if (body !== undefined) assertSchema('CreateHelpRequest', body);
    const rawReason = (body as DTO['CreateHelpRequest'] | undefined)?.reason;
    const reason: HelpRequest['reason'] = rawReason ?? 'learner_button';
    if (!VALID_HELP_REASONS.has(reason)) {
      reject(422, 'VALIDATION_FAILED', 'Unsupported help request reason.');
    }

    const stamp = new Date().toISOString();
    device.lastSeenAt = stamp;
    let active = this.activeHelpOnDevice(device.classroomDeviceId);
    let shouldBroadcast = false;
    if (!active) {
      const helpRequestId = crypto.randomUUID();
      active = {
        helpRequestId,
        ownerTeacherId: device.ownerTeacherId,
        classroomDeviceId: device.classroomDeviceId,
        contextId: device.currentContextId,
        studentId: device.currentStudentId,
        status: 'OPEN',
        reason,
        requestedAt: stamp,
        acknowledgedAt: null,
        resolvedAt: null,
        studentResumedAt: null,
      };
      this.state.helpRequests[helpRequestId] = active;
      shouldBroadcast = true;
    } else if (reason === 'session_stopped') {
      if (active.reason !== 'session_stopped' || active.studentResumedAt !== null) {
        active.status = 'OPEN';
        active.reason = 'session_stopped';
        active.requestedAt = stamp;
        active.acknowledgedAt = null;
        active.resolvedAt = null;
        active.studentResumedAt = null;
        shouldBroadcast = true;
      }
    } else if (reason === 'all_ended') {
      if (
        active.reason !== 'session_stopped' &&
        (active.reason !== 'all_ended' || active.studentResumedAt !== null)
      ) {
        active.status = 'OPEN';
        active.reason = 'all_ended';
        active.requestedAt = stamp;
        active.acknowledgedAt = null;
        active.resolvedAt = null;
        active.studentResumedAt = null;
        shouldBroadcast = true;
      }
    } else if (active.studentResumedAt !== null) {
      active.status = 'OPEN';
      active.reason = reason;
      active.requestedAt = stamp;
      active.acknowledgedAt = null;
      active.resolvedAt = null;
      active.studentResumedAt = null;
      shouldBroadcast = true;
    }

    const alias = this.studentAliasForContextOrId(
      device.ownerTeacherId,
      active.studentId,
      active.contextId,
    );
    const helpView = this.presentHelpRequest(active, device.label, alias);
    if (shouldBroadcast) {
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'help_requested',
        {
          classroomDeviceId: device.classroomDeviceId,
          contextId: active.contextId,
          helpRequest: helpView,
        },
        stamp,
      );
    }
    return { body: helpView };
  }

  cancelKioskHelp(): MockResult {
    const device = this.kioskDevice();
    const stamp = new Date().toISOString();
    device.lastSeenAt = stamp;
    const active = this.activeHelpOnDevice(device.classroomDeviceId);
    if (active && !active.studentResumedAt) {
      active.studentResumedAt = stamp;
      const alias = this.studentAliasForContextOrId(
        device.ownerTeacherId,
        active.studentId,
        active.contextId,
      );
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'help_updated',
        {
          classroomDeviceId: device.classroomDeviceId,
          contextId: active.contextId,
          helpRequest: this.presentHelpRequest(active, device.label, alias),
        },
        stamp,
      );
    }
    return { body: null, status: 204 };
  }

  acknowledgeKioskRelease(): MockResult {
    const device = this.kioskDevice();
    const stamp = new Date().toISOString();
    if (device.currentContextId) {
      const closedContextId = device.currentContextId;
      const ctx = this.state.contexts[closedContextId];
      if (ctx) {
        ctx.info.status = 'CLOSED';
        ctx.info.closedAt ??= stamp;
      }
      const resolvedHelp = this.resolveActiveHelpOnDevice(device.classroomDeviceId, stamp);
      this.clearDeviceToStandby(device, stamp);
      if (resolvedHelp) {
        this.broadcastToTeacher(
          device.ownerTeacherId,
          'help_resolved',
          {
            classroomDeviceId: device.classroomDeviceId,
            contextId: resolvedHelp.contextId,
            helpRequest: this.presentHelpRequest(resolvedHelp, device.label, null),
          },
          stamp,
        );
      }
      this.broadcastToKiosk(
        device.ownerTeacherId,
        device.classroomDeviceId,
        'device_released',
        { contextId: closedContextId },
        stamp,
      );
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'device_updated',
        { classroomDeviceId: device.classroomDeviceId, contextId: null },
        stamp,
      );
    }
    return { body: this.presentKioskState(device, stamp) };
  }

  unpairKioskSelf(body: unknown): MockResult {
    const device = this.kioskDevice();
    assertSchema('LoginRequest', body);
    const input = body as DTO['LoginRequest'];
    const username = input.username.trim().toLowerCase();
    const password = input.password.trim();
    if (!username || !password || this.state.teachers[username] !== device.ownerTeacherId) {
      reject(401, 'INVALID_CREDENTIALS', 'Username or password is incorrect.');
    }

    const stamp = new Date().toISOString();
    if (device.currentContextId && this.state.contexts[device.currentContextId]) {
      this.state.contexts[device.currentContextId].info.status = 'CLOSED';
      this.state.contexts[device.currentContextId].info.closedAt ??= stamp;
    }
    const resolvedHelp = this.resolveActiveHelpOnDevice(device.classroomDeviceId, stamp);
    device.status = 'UNPAIRED';
    device.unpairedAt = stamp;
    device.currentStudentId = null;
    device.currentContextId = null;
    device.releaseRequestedAt = null;
    device.version += 1;
    delete this.state.liveStates[device.classroomDeviceId];

    this.state.session = { mode: 'ANONYMOUS' };
    this.state.csrf = crypto.randomUUID();

    if (resolvedHelp) {
      this.broadcastToTeacher(
        device.ownerTeacherId,
        'help_resolved',
        {
          classroomDeviceId: device.classroomDeviceId,
          contextId: resolvedHelp.contextId,
          helpRequest: this.presentHelpRequest(resolvedHelp, device.label, null),
        },
        stamp,
      );
    }
    this.broadcastToTeacher(
      device.ownerTeacherId,
      'device_unpaired',
      { classroomDeviceId: device.classroomDeviceId },
      stamp,
    );
    this.broadcastToKiosk(
      device.ownerTeacherId,
      device.classroomDeviceId,
      'device_unpaired',
      {},
      stamp,
    );
    return { body: null, status: 204 };
  }

  putAttempt(id: string, body: unknown): MockResult {
    assertSchema('AttemptEnvelope', body);
    const candidate = body as DTO['AttemptEnvelope'];
    if (id.toLowerCase() !== candidate.attemptId.toLowerCase())
      reject(422, 'ID_MISMATCH', 'Path and evidence ID must match.');
    const prior = this.state.attempts[id.toLowerCase()];
    const context = this.contextForAttemptUpload(prior?.receipt.contextId ?? candidate.contextId);
    if (!context.info.activatedAt)
      reject(
        403,
        'CONTEXT_NOT_ACTIVATED',
        'Only previously activated arrangements can submit records.',
      );
    if (prior) {
      if (canonical(prior.evidence) !== canonical(candidate))
        reject(
          409,
          'ATTEMPT_CONFLICT',
          'This ID already has different evidence. The original record is kept.',
        );
      return { body: { ...prior.receipt, replayed: true } };
    }
    if (candidate.deviceId !== context.deviceId)
      reject(422, 'EVIDENCE_CONTEXT_MISMATCH', 'Evidence must belong to the original device.');
    const activity = context.bundle.activities.find(
      (a) => a.id === candidate.activityId && a.version === candidate.activityVersion,
    );
    if (!activity)
      reject(
        422,
        'EVIDENCE_CONTEXT_MISMATCH',
        'Activity version must belong to the frozen arrangement.',
      );
    let derived: ReturnType<typeof replayAttempt>;
    try {
      derived = replayAttempt(activity, candidate, context.bundle.settings);
    } catch (error) {
      reject(422, 'INVALID_EVIDENCE', error instanceof Error ? error.message : 'Invalid evidence.');
    }
    const receipt: DTO['AttemptReceipt'] = {
      attemptId: candidate.attemptId,
      contextId: context.info.contextId,
      studentId: context.info.studentId,
      state: derived.state,
      receivedAt: new Date().toISOString(),
      counts: derived.counts,
      rewardKind: derived.rewardKind,
      replayed: false,
    };
    const detail: DTO['AttemptDetail'] = {
      receipt,
      activityId: activity.id,
      activityVersion: activity.version,
      settings: context.bundle.settings,
      deviceId: candidate.deviceId,
      occurredAt: candidate.endedAt,
      activeMs: candidate.activeMs,
      items: derived.items,
      adultAssistance: 'UNKNOWN',
      context: context.info,
      bundle: context.bundle,
      evidence: candidate,
    };
    this.state.attempts[id.toLowerCase()] = structuredClone(detail);
    return { body: receipt, status: 201 };
  }

  replacePlan(id: string, headers: Headers, body: unknown): MockResult {
    const student = this.student(id);
    const current = this.plan(id);
    this.match(headers, current.version);
    assertSchema('PlanWrite', body);
    const candidate = body as DTO['PlanWrite'];
    if (student.archived) reject(409, 'STUDENT_ARCHIVED', 'Archived profiles are read only.');
    if (new Set(candidate.entries.map((e) => e.activityId)).size !== candidate.entries.length)
      reject(422, 'VALIDATION_FAILED', 'Each activity can be added once.');
    if (candidate.entries.some((e) => RETIRED_ACTIVITY_IDS.has(e.activityId)))
      reject(
        422,
        'VALIDATION_FAILED',
        'This legacy activity pack is retired. Choose one of the five bilingual curriculum activities instead.',
      );
    if (
      candidate.entries.some(
        (e) =>
          !ACTIVE_ACTIVITY_IDS.includes(e.activityId as never) ||
          !activities.some((a) => a.id === e.activityId && a.version === e.activityVersion),
      )
    )
      reject(404, 'ACTIVITY_NOT_FOUND', 'Select an available activity version.');
    const updated = {
      ...current,
      planId: current.planId ?? crypto.randomUUID(),
      revisionId: crypto.randomUUID(),
      version: current.version + 1,
      entries: candidate.entries,
    };
    this.state.plans[id] = updated;
    return { body: updated, version: updated.version };
  }
}

export function paginate<T>(items: T[], url: URL) {
  const page = Number(url.searchParams.get('page') ?? 0);
  const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
  if (
    !Number.isInteger(page) ||
    page < 0 ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 50
  )
    reject(422, 'VALIDATION_FAILED', 'Use a valid page and page size (maximum 50).');
  return {
    items: items.slice(page * pageSize, (page + 1) * pageSize),
    page,
    pageSize,
    total: items.length,
  };
}
