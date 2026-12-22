import type { DTO, Envelope } from './types';
import { ApiResponseError } from './errors';
import { assertApiTransportReady } from './transport';
export type ActivityCatalog = DTO['ActivityCatalog'];
function parseRetryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (/^\d+$/.test(trimmed)) return Math.max(0, Number(trimmed) * 1000);
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) return Math.max(0, dateMs - Date.now());
  return undefined;
}
export function formatRetryWait(retryAfterMs?: number): string {
  if (retryAfterMs === undefined || retryAfterMs <= 0) return 'a moment';
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  if (seconds >= 60) {
    const minutes = Math.ceil(seconds / 60);
    return `about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
}
export class ApiError extends Error {
  constructor(
    public status: number,
    public problem: DTO['Problem'],
    public retryAfterMs?: number,
  ) {
    super(problem.detail);
    this.name = 'ApiError';
  }
}
const etags = new Map<string, string>();
let csrf: DTO['Csrf'] | undefined;
let sessionEpoch = 0;
let sessionTransitions = 0;
let pendingCsrf: { epoch: number; promise: Promise<DTO['Csrf']> } | undefined;
export function currentSessionEpoch() {
  return sessionEpoch;
}
export function isSessionTransitioning() {
  return sessionTransitions > 0;
}
function resetSessionState() {
  sessionEpoch++;
  csrf = undefined;
  pendingCsrf = undefined;
  etags.clear();
}
async function runSessionTransition<T>(action: () => Promise<T>): Promise<T> {
  sessionTransitions++;
  try {
    const result = await action();
    resetSessionState();
    return result;
  } finally {
    sessionTransitions--;
  }
}
export async function refreshCsrf() {
  const epoch = sessionEpoch;
  if (pendingCsrf && pendingCsrf.epoch === epoch) return pendingCsrf.promise;
  const promise = request('Csrf', '/api/v1/auth/csrf')
    .then((token) => {
      if (sessionEpoch === epoch) csrf = token;
      return token;
    })
    .finally(() => {
      if (pendingCsrf?.promise === promise) pendingCsrf = undefined;
    });
  pendingCsrf = { epoch, promise };
  return promise;
}

async function readDto<K extends keyof DTO>(schema: K, response: Response): Promise<DTO[K]> {
  const mediaType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  const json = mediaType === 'application/json';
  if (!json && !(schema === 'Problem' && mediaType === 'application/problem+json'))
    throw new ApiResponseError(response.status, schema);
  try {
    const value: unknown = await response.json();
    // Validation is loaded on demand; it does not add schema parsing to the first paint.
    const { parseDto } = await import('./parse');
    return parseDto(schema, value);
  } catch {
    throw new ApiResponseError(response.status, schema);
  }
}

async function send(
  path: string,
  init: RequestInit = {},
  retryCsrf = true,
  allowDuringTransition = false,
): Promise<Response> {
  assertApiTransportReady();
  if (!navigator.onLine)
    throw new Error(
      'Offline. Teacher actions and confirmation need an online connection. Saved learning can continue on this device.',
    );
  const url = new URL(path, 'http://same-origin.invalid');
  if (
    !path.startsWith('/api/v1/') ||
    path.includes('\\') ||
    url.origin !== 'http://same-origin.invalid' ||
    !url.pathname.startsWith('/api/v1/') ||
    url.hash
  )
    throw new Error('Only same-origin API paths are allowed.');
  const mutation = init.method !== undefined && init.method.toUpperCase() !== 'GET';
  const requestEpoch = sessionEpoch;
  if (mutation && !csrf) await refreshCsrf();
  assertApiTransportReady();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body) headers.set('Content-Type', 'application/json');
  if (csrf && mutation) headers.set(csrf.headerName, csrf.token);
  const response = await fetch(path, { ...init, credentials: 'same-origin', headers });
  assertApiTransportReady();
  if (!response.ok) {
    const problem = await readDto('Problem', response);
    assertApiTransportReady();
    if (problem.status !== response.status) throw new ApiResponseError(response.status, 'Problem');
    if (
      mutation &&
      response.status === 403 &&
      problem.code === 'CSRF_INVALID' &&
      retryCsrf &&
      (allowDuringTransition || (sessionTransitions === 0 && sessionEpoch === requestEpoch))
    ) {
      await refreshCsrf();
      return send(path, init, false, allowDuringTransition);
    }
    throw new ApiError(
      response.status,
      problem,
      parseRetryAfterMs(response.headers.get('Retry-After')),
    );
  }
  return response;
}

export async function request<K extends keyof DTO>(
  schema: K,
  path: string,
  init: RequestInit = {},
  options?: { allowDuringTransition?: boolean; etagPath?: (value: DTO[K]) => string },
): Promise<DTO[K]> {
  const response = await send(path, init, true, options?.allowDuringTransition ?? false);
  const value = await readDto(schema, response);
  assertApiTransportReady();
  const etag = response.headers.get('ETag');
  if (etag) etags.set(options?.etagPath ? options.etagPath(value) : path, etag);
  return value;
}
const id = encodeURIComponent;
const studentPath = (studentId: string) => '/api/v1/students/' + id(studentId);
const contextPath = (contextId: string) => '/api/v1/learning-contexts/' + id(contextId);
const attemptPath = (attemptId: string) => '/api/v1/attempts/' + id(attemptId);
const classroomDevicePath = (classroomDeviceId: string) =>
  '/api/v1/classroom/devices/' + id(classroomDeviceId);
const pairingTokenPath = (tokenId: string) => '/api/v1/classroom/pairing-tokens/' + id(tokenId);
const helpRequestPath = (helpRequestId: string) =>
  '/api/v1/classroom/help-requests/' + id(helpRequestId);

function rememberDeviceEtag(device: DTO['ClassroomDeviceView']) {
  etags.set(classroomDevicePath(device.classroomDeviceId), `"${device.version}"`);
  return device;
}

async function sendNoContent(
  path: string,
  method: string,
  body?: unknown,
  allowDuringTransition = false,
): Promise<void> {
  const response = await send(
    path,
    {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    },
    true,
    allowDuringTransition,
  );
  if (response.status !== 204) throw new ApiResponseError(response.status);
  assertApiTransportReady();
}

function write<K extends keyof DTO>(
  schema: K,
  path: string,
  method: string,
  body?: unknown,
  versioned = false,
  options?: {
    allowDuringTransition?: boolean;
    etagPath?: (value: DTO[K]) => string;
    explicitIfMatch?: string;
  },
) {
  const etag = options?.explicitIfMatch ?? etags.get(path);
  return request(
    schema,
    path,
    {
      method,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      ...(versioned && etag ? { headers: { 'If-Match': etag } } : {}),
    },
    options,
  );
}
export function query(values: Record<string, string | number | boolean | undefined>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== '') params.set(key, String(value));
  return params.size ? '?' + params : '';
}
export const api = {
  csrf: refreshCsrf,
  session: () => request('SessionView', '/api/v1/auth/session'),
  login: (body: DTO['LoginRequest']) =>
    runSessionTransition(() =>
      write('SessionView', '/api/v1/auth/login', 'POST', body, false, {
        allowDuringTransition: true,
      }),
    ),
  registerTeacher: async (body: DTO['TeacherRegisterRequest']) => {
    const session = await runSessionTransition(() =>
      write('SessionView', '/api/v1/auth/register', 'POST', body, false, {
        allowDuringTransition: true,
      }),
    );
    await refreshCsrf();
    return session;
  },
  logout: () =>
    runSessionTransition(async () => {
      const response = await send('/api/v1/auth/logout', { method: 'POST' }, true, true);
      if (response.status !== 204) throw new ApiResponseError(response.status);
      assertApiTransportReady();
    }),
  students: (
    filters: {
      page?: number;
      pageSize?: number;
      includeArchived?: boolean;
      q?: string;
      sortBy?: 'alias' | 'createdAt' | 'lastActivityAt';
      sortDir?: 'asc' | 'desc';
    } = {},
  ) => request('StudentPage', '/api/v1/students' + query(filters)),
  createStudent: (body: DTO['StudentCreate']) =>
    write('Student', '/api/v1/students', 'POST', body, false, {
      etagPath: (student) => studentPath(student.id),
    }),
  student: (studentId: string) => request('Student', studentPath(studentId)),
  updateStudent: (studentId: string, body: DTO['StudentPatch']) =>
    write('Student', studentPath(studentId), 'PATCH', body, true),
  activities: (locale?: 'en' | 'ms') =>
    request('ActivityCatalog', '/api/v1/activities' + query({ locale })),
  activity: (activityId: string, version: number, locale?: 'en' | 'ms') =>
    request(
      'ActivityDefinition',
      `/api/v1/activities/${id(activityId)}/versions/${version}` + query({ locale }),
    ),
  plan: (studentId: string) => request('Plan', studentPath(studentId) + '/plan'),
  replacePlan: (studentId: string, body: DTO['PlanWrite']) =>
    write('Plan', studentPath(studentId) + '/plan', 'PUT', body, true),
  context: (contextId: string) => request('ContextInfo', contextPath(contextId)),
  bundle: (contextId: string) => request('LearningBundle', contextPath(contextId) + '/bundle'),
  putAttempt: (envelope: Envelope) =>
    write('AttemptReceipt', attemptPath(envelope.attemptId), 'PUT', envelope),
  attempt: (attemptId: string) => request('AttemptDetail', attemptPath(attemptId)),
  attempts: (studentId: string, filters: Record<string, string | number | undefined> = {}) =>
    request('AttemptPage', studentPath(studentId) + '/attempts' + query(filters)),
  contexts: (studentId: string, filters: Record<string, string | number | undefined> = {}) =>
    request('StudentContextListResponse', studentPath(studentId) + '/contexts' + query(filters)),
  summary: (studentId: string, filters: Record<string, string | number | undefined> = {}) =>
    request('Summary', studentPath(studentId) + '/summary' + query(filters)),

  // Teacher Classroom supervision & 1-to-N dispatch (11 REST operations)
  issuePairingToken: (body: DTO['IssuePairingTokenRequest'] = {}) =>
    write('PairingTokenIssued', '/api/v1/classroom/pairing-tokens', 'POST', body),
  revokePairingToken: (tokenId: string) => sendNoContent(pairingTokenPath(tokenId), 'DELETE'),
  classroomDevices: async () => {
    const response = await request('ClassroomDeviceListResponse', '/api/v1/classroom/devices');
    for (const device of response.devices) rememberDeviceEtag(device);
    return response;
  },
  renameClassroomDevice: async (
    classroomDeviceId: string,
    body: DTO['RenameClassroomDeviceRequest'],
    version?: number,
  ) =>
    rememberDeviceEtag(
      await write(
        'ClassroomDeviceView',
        classroomDevicePath(classroomDeviceId),
        'PATCH',
        body,
        true,
        version !== undefined ? { explicitIfMatch: `"${version}"` } : undefined,
      ),
    ),
  unpairClassroomDevice: (classroomDeviceId: string) =>
    sendNoContent(classroomDevicePath(classroomDeviceId), 'DELETE'),
  assignStudentToDevice: async (classroomDeviceId: string, body: DTO['AssignDeviceRequest']) => {
    const assigned = await write(
      'DeviceAssignmentResponse',
      classroomDevicePath(classroomDeviceId) + '/assign',
      'POST',
      body,
    );
    rememberDeviceEtag(assigned.device);
    return assigned;
  },
  cancelDeviceAssignment: async (classroomDeviceId: string) =>
    rememberDeviceEtag(
      await write(
        'ClassroomDeviceView',
        classroomDevicePath(classroomDeviceId) + '/cancel-assign',
        'POST',
      ),
    ),
  releaseClassroomDevice: async (
    classroomDeviceId: string,
    body: DTO['ReleaseDeviceRequest'] = { force: false },
  ) =>
    rememberDeviceEtag(
      await write(
        'ClassroomDeviceView',
        classroomDevicePath(classroomDeviceId) + '/release',
        'POST',
        body,
      ),
    ),
  deviceSnapshot: async (classroomDeviceId: string) => {
    const snapshot = await request(
      'DeviceObservationSnapshot',
      classroomDevicePath(classroomDeviceId) + '/snapshot',
    );
    rememberDeviceEtag(snapshot.device);
    return snapshot;
  },
  acknowledgeHelpRequest: (helpRequestId: string) =>
    write('HelpRequestView', helpRequestPath(helpRequestId) + '/acknowledge', 'POST'),
  resolveHelpRequest: (helpRequestId: string) =>
    write('HelpRequestView', helpRequestPath(helpRequestId) + '/resolve', 'POST'),

  // Kiosk Student Tablet operations (8 REST operations)
  pairKioskDevice: async (body: DTO['PairKioskDeviceRequest']) => {
    const session = await runSessionTransition(() =>
      write('SessionView', '/api/v1/kiosk/pair', 'POST', body, false, {
        allowDuringTransition: true,
      }),
    );
    await refreshCsrf();
    return session;
  },
  kioskState: () => request('KioskStateResponse', '/api/v1/kiosk/state'),
  activateKioskContext: (contextId: string, bundleDigest: string) =>
    write('ActivationReceipt', `/api/v1/kiosk/contexts/${id(contextId)}/activate`, 'POST', {
      bundleDigest,
    }),
  updateKioskLiveState: (body: DTO['LiveStateUpdateRequest']) =>
    write('DeviceLiveState', '/api/v1/kiosk/live-state', 'PUT', body),
  requestKioskHelp: (body: DTO['CreateHelpRequest'] = { reason: 'learner_button' }) =>
    write('HelpRequestView', '/api/v1/kiosk/help-request', 'POST', body),
  cancelKioskHelp: () => sendNoContent('/api/v1/kiosk/help-request/cancel', 'POST'),
  acknowledgeKioskRelease: () => write('KioskStateResponse', '/api/v1/kiosk/release-ack', 'POST'),
  unpairKioskSelf: async (body: DTO['LoginRequest']) => {
    await runSessionTransition(() =>
      sendNoContent('/api/v1/kiosk/unpair-self', 'POST', body, true),
    );
    await refreshCsrf();
  },
};
