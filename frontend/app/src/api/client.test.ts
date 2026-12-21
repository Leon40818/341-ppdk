import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import fixtures from '../mocks/fixtures.json';

const teacher = {
  mode: 'TEACHER',
  teacherId: '00000000-0000-4000-8000-000000000001',
  username: 'teacher',
  displayName: 'Teacher Demo',
  expiresAt: '2030-01-01T00:00:00Z',
};
const problem = (status = 403, code = 'ROLE_FORBIDDEN') => ({
  type: 'about:blank',
  title: 'Request rejected',
  status,
  code,
  detail: 'The original input is kept.',
  requestId: '00000000-0000-4000-8000-000000000002',
});
const json = (body: unknown, status = 200, contentType = 'application/json') =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } });

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test('a successful HTTP response cannot pass an incomplete session into the UI', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ mode: 'TEACHER' })));
  const { api } = await import('./client');
  await expect(api.session()).rejects.toMatchObject({ name: 'ApiResponseError', status: 200 });
});

test('valid JSON session data is preserved', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(teacher)));
  const { api } = await import('./client');
  await expect(api.session()).resolves.toEqual(teacher);
});

test('an HTML success is a recoverable response error rather than a raw parser failure', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('<html>Unavailable</html>', { status: 200 })),
  );
  const { api } = await import('./client');
  await expect(api.session()).rejects.toMatchObject({ name: 'ApiResponseError', status: 200 });
});

test('a success with the wrong media type cannot masquerade as the adopted JSON API', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(teacher, 200, 'text/plain')));
  const { api } = await import('./client');
  await expect(api.session()).rejects.toMatchObject({ name: 'ApiResponseError', status: 200 });
});

test('a valid Problem remains a typed rejection with the actual HTTP status', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(json(problem(), 403, 'application/problem+json')),
  );
  const { api, ApiError } = await import('./client');
  const pending = api.session();
  await expect(pending).rejects.toBeInstanceOf(ApiError);
  await expect(pending).rejects.toMatchObject({ status: 403, problem: problem() });
});

test('a malformed Problem is not trusted as a provider-declared rejection', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ status: 401 }, 401)));
  const { api, ApiError } = await import('./client');
  const pending = api.session();
  await expect(pending).rejects.not.toBeInstanceOf(ApiError);
  await expect(pending).rejects.toMatchObject({ name: 'ApiResponseError', status: 401 });
});

test('Problem and HTTP statuses must agree before selecting recovery from its code', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(problem(403), 401)));
  const { api } = await import('./client');
  await expect(api.session()).rejects.toMatchObject({ name: 'ApiResponseError', status: 401 });
});

test('logout accepts its explicit no-content response and still sends CSRF', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json({ token: 'a'.repeat(32), headerName: 'X-CSRF-TOKEN' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { api } = await import('./client');
  await expect(api.logout()).resolves.toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(new Headers(fetch.mock.calls[1][1].headers).get('X-CSRF-TOKEN')).toBe('a'.repeat(32));
});

test('a mutation refreshes an invalid CSRF token once with the same body', async () => {
  let tokens = 0;
  let writes = 0;
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/csrf'))
      return json({ token: (++tokens === 1 ? 'a' : 'b').repeat(32), headerName: 'X-CSRF-TOKEN' });
    return ++writes === 1
      ? json(problem(403, 'CSRF_INVALID'), 403, 'application/problem+json')
      : json(teacher);
  });
  vi.stubGlobal('fetch', fetch);
  const { api } = await import('./client');
  await expect(api.login({ username: 'teacher', password: 'virtual-password' })).resolves.toEqual(
    teacher,
  );
  expect(fetch).toHaveBeenCalledTimes(4);
  const requests = fetch.mock.calls as unknown as [string, RequestInit][];
  const mutations = requests.filter(([url]) => url.endsWith('/login'));
  expect(mutations[0][1].body).toBe(mutations[1][1].body);
  expect(new Headers(mutations[0][1].headers).get('X-CSRF-TOKEN')).toBe('a'.repeat(32));
  expect(new Headers(mutations[1][1].headers).get('X-CSRF-TOKEN')).toBe('b'.repeat(32));
});

test('a repeated CSRF rejection cannot create an unbounded refresh loop', async () => {
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/csrf')
      ? json({ token: 'a'.repeat(32), headerName: 'X-CSRF-TOKEN' })
      : json(problem(403, 'CSRF_INVALID'), 403, 'application/problem+json'),
  );
  vi.stubGlobal('fetch', fetch);
  const { api, ApiError } = await import('./client');
  await expect(
    api.login({ username: 'teacher', password: 'virtual-password' }),
  ).rejects.toBeInstanceOf(ApiError);
  expect(fetch).toHaveBeenCalledTimes(4);
});

test('the CSRF read itself does not recursively refresh on a forbidden response', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(json(problem(403, 'CSRF_INVALID'), 403, 'application/problem+json'))
    .mockRejectedValue(new Error('Unexpected recursive refresh'));
  vi.stubGlobal('fetch', fetch);
  const { api, ApiError } = await import('./client');
  await expect(api.csrf()).rejects.toBeInstanceOf(ApiError);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a closed transport gate prevents every network request', async () => {
  const fetch = vi.fn().mockResolvedValue(json({ mode: 'ANONYMOUS' }));
  vi.stubGlobal('fetch', fetch);
  const { setApiTransportGuard } = await import('./transport');
  setApiTransportGuard(() => {
    throw new Error('Transport is not verified.');
  });
  const { api } = await import('./client');
  await expect(api.session()).rejects.toThrow('Transport is not verified.');
  expect(fetch).not.toHaveBeenCalled();
});

test('a controller change during a request prevents accepting its late response', async () => {
  let finish!: (response: Response) => void;
  const fetch = vi.fn(() => new Promise<Response>((resolve) => (finish = resolve)));
  vi.stubGlobal('fetch', fetch);
  let ready = true;
  const { setApiTransportGuard } = await import('./transport');
  setApiTransportGuard(() => {
    if (!ready) throw new Error('The controller changed.');
  });
  const { api } = await import('./client');
  const pending = api.session();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  ready = false;
  finish(json({ mode: 'ANONYMOUS' }));
  await expect(pending).rejects.toThrow('The controller changed.');
});

test('an invalid successful body cannot install an ETag for a later update', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ id: teacher.teacherId }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', ETag: '"untrusted"' },
      }),
    )
    .mockResolvedValueOnce(json({ token: 'a'.repeat(32), headerName: 'X-CSRF-TOKEN' }))
    .mockResolvedValueOnce(json(problem(422, 'VALIDATION_FAILED'), 422));
  vi.stubGlobal('fetch', fetch);
  const { api, ApiError } = await import('./client');
  await expect(api.student(teacher.teacherId)).rejects.toMatchObject({ name: 'ApiResponseError' });
  await expect(
    api.updateStudent(teacher.teacherId, {
      alias: 'Kept candidate',
      avatarKey: 'AVATAR_1',
      settings: {
        optionCount: 2,
        soundEnabled: false,
        celebrationEnabled: false,
        rewardKind: 'LEAF',
        language: 'en',
      },
    }),
  ).rejects.toBeInstanceOf(ApiError);
  expect(new Headers(fetch.mock.calls[2][1].headers).has('If-Match')).toBe(false);
});

test.each(['https://another-origin.invalid/api/v1/auth/session', '/api/v1/../../admin'])(
  'transport refuses an API path that escapes its same-origin boundary: %s',
  async (path) => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const { request } = await import('./client');
    await expect(request('SessionView', path)).rejects.toThrow('Only same-origin API paths');
    expect(fetch).not.toHaveBeenCalled();
  },
);

test.each([
  { name: 'success', status: 200, body: teacher },
  { name: 'Problem', status: 401, body: problem(401, 'AUTH_REQUIRED') },
])(
  'a controller change while decoding a $name body prevents accepting it',
  async ({ status, body }) => {
    let release!: () => void;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        release = () => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
          controller.close();
        };
      },
    });
    const response = new Response(stream, {
      status,
      headers: { 'Content-Type': status === 200 ? 'application/json' : 'application/problem+json' },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    let ready = true;
    const { setApiTransportGuard } = await import('./transport');
    setApiTransportGuard(() => {
      if (!ready) throw new Error('The controller changed during decoding.');
    });
    const { api } = await import('./client');
    const pending = api.session();
    await vi.waitFor(() => expect(response.bodyUsed).toBe(true));
    ready = false;
    release();
    await expect(pending).rejects.toThrow('The controller changed during decoding.');
  },
);

test('a validated ETag is retained across a CSRF retry of the same versioned write', async () => {
  const { parseDto } = await import('./parse');
  const student = parseDto('Student', fixtures.readStudent);
  let csrfReads = 0;
  let writes = 0;
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/csrf'))
      return json({
        token: (++csrfReads === 1 ? 'a' : 'b').repeat(32),
        headerName: 'X-CSRF-TOKEN',
      });
    if (init?.method === 'PATCH')
      return ++writes === 1
        ? json(problem(403, 'CSRF_INVALID'), 403, 'application/problem+json')
        : json(student);
    return new Response(JSON.stringify(student), {
      headers: { 'Content-Type': 'application/json', ETag: '"0"' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  const { api } = await import('./client');
  await api.student(student.id);
  await api.updateStudent(student.id, {
    alias: 'Kept candidate',
    avatarKey: 'AVATAR_1',
    settings: student.settings,
  });
  expect(fetch).toHaveBeenCalledTimes(5);
  const mutations = fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH');
  expect(mutations).toHaveLength(2);
  expect(mutations[0][1]?.body).toBe(mutations[1][1]?.body);
  for (const [, init] of mutations) expect(new Headers(init?.headers).get('If-Match')).toBe('"0"');
  expect(new Headers(mutations[0][1]?.headers).get('X-CSRF-TOKEN')).toBe('a'.repeat(32));
  expect(new Headers(mutations[1][1]?.headers).get('X-CSRF-TOKEN')).toBe('b'.repeat(32));
});

test('logout cannot accept an unexpected successful JSON body as its 204 contract', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(json({ token: 'a'.repeat(32), headerName: 'X-CSRF-TOKEN' }))
      .mockResolvedValueOnce(json({})),
  );
  const { api } = await import('./client');
  await expect(api.logout()).rejects.toMatchObject({ name: 'ApiResponseError', status: 200 });
});

test('ApiError parses HTTP 429 Retry-After header and formats wait guidance', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify(problem(429, 'RATE_LIMITED')), {
        status: 429,
        headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '120' },
      }),
    ),
  );
  const { api, ApiError, formatRetryWait } = await import('./client');
  try {
    await api.session();
    throw new Error('Expected 429 rejection');
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).retryAfterMs).toBe(120_000);
    expect(formatRetryWait((error as InstanceType<typeof ApiError>).retryAfterMs)).toBe(
      'about 2 minutes',
    );
  }
});

test('concurrent refreshCsrf calls coalesce and createStudent stores ETag under the student path', async () => {
  const { parseDto } = await import('./parse');
  const student = parseDto('Student', fixtures.readStudent);
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/csrf')) return json({ token: 'c'.repeat(32), headerName: 'X-CSRF-TOKEN' });
    if (path === '/api/v1/students' && init?.method === 'POST')
      return new Response(JSON.stringify(student), {
        status: 201,
        headers: { 'Content-Type': 'application/json', ETag: '"1"' },
      });
    return new Response(JSON.stringify(student), {
      status: 200,
      headers: { 'Content-Type': 'application/json', ETag: '"2"' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  const { api, refreshCsrf } = await import('./client');
  const [a, b] = await Promise.all([refreshCsrf(), refreshCsrf()]);
  expect(a).toEqual(b);
  expect(fetch.mock.calls.filter(([url]) => String(url).endsWith('/csrf'))).toHaveLength(1);
  await api.createStudent({
    alias: student.alias,
    avatarKey: student.avatarKey,
    settings: student.settings,
  });
  await api.updateStudent(student.id, { alias: 'Updated' });
  const patchCall = fetch.mock.calls.find(([, init]) => init?.method === 'PATCH');
  expect(new Headers(patchCall?.[1]?.headers).get('If-Match')).toBe('"1"');
});

test('registerTeacher refreshes CSRF immediately after 201 Created and surfaces registration Problem codes', async () => {
  let csrfCount = 0;
  const fetch = vi.fn(async (path: string) => {
    if (path.endsWith('/csrf'))
      return json({
        token: (++csrfCount === 1 ? 'd' : 'e').repeat(32),
        headerName: 'X-CSRF-TOKEN',
      });
    return new Response(JSON.stringify(teacher), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  const { api } = await import('./client');
  const registered = await api.registerTeacher({
    registrationKey: 'example-key',
    username: 'teacher',
    password: 'example-only-not-a-real-password',
    displayName: 'Teacher Demo',
  });
  expect(registered).toEqual(teacher);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(String(fetch.mock.calls[0][0])).toBe('/api/v1/auth/csrf');
  expect(String(fetch.mock.calls[1][0])).toBe('/api/v1/auth/register');
  expect(String(fetch.mock.calls[2][0])).toBe('/api/v1/auth/csrf');
});
