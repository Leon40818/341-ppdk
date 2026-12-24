import { http, HttpResponse, delay, type JsonBodyType } from 'msw';
import routes from './routes.generated.json';
import { getScenario, takeOperationFault, holdOperation } from './scenarios';
import { MockProblem, MockRepository } from './repository';
export { setScenario, setOperationFault } from './scenarios';
export function createHandlers(origin: string) {
  const repository = new MockRepository(typeof window !== 'undefined');
  return routes.map((c) => {
    const route = '/api/v1' + c.path.replace(/\{([^}]+)\}/g, ':$1');
    const make = http[c.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete'];
    return make(origin + route, async ({ request, params }) => {
      const scenario = getScenario();
      const fault = await takeOperationFault(c.operationId);
      if (fault === 'hold') await holdOperation(c.operationId);
      if (scenario === 'slow' || fault === 'slow') await delay(1200);
      if (scenario === 'network-error' || fault === 'network-error') return HttpResponse.error();
      try {
        if (fault && /^\d{3}$/.test(fault) && c.declaredStatuses.includes(fault)) {
          let conflictCode = 'CONTEXT_STALE';
          if (c.operationId === 'putAttempt') conflictCode = 'ATTEMPT_CONFLICT';
          else if (c.operationId === 'registerTeacher') conflictCode = 'USERNAME_TAKEN';
          else if (c.operationId === 'issuePairingToken' || c.operationId === 'pairKioskDevice')
            conflictCode = 'DEVICE_LIMIT_REACHED';
          else if (c.operationId === 'assignStudentToDevice') conflictCode = 'DEVICE_BUSY';
          const codes: Record<string, string> = {
            '401': 'AUTH_REQUIRED',
            '403': 'ROLE_FORBIDDEN',
            '404': 'RESOURCE_NOT_FOUND',
            '409': conflictCode,
            '412': 'VERSION_MISMATCH',
            '422': 'VALIDATION_FAILED',
            '429': 'RATE_LIMITED',
            '503': 'SERVICE_UNAVAILABLE',
          };
          throw new MockProblem(
            Number(fault),
            codes[fault],
            'Request not confirmed. Saved work is kept.',
            undefined,
            fault === '429' ? 60 : undefined,
          );
        }
        if (/^\d{3}$/.test(scenario) && c.declaredStatuses.includes(scenario)) {
          const status = Number(scenario);
          const codes: Record<number, string> = {
            401: 'AUTH_REQUIRED',
            403: 'ROLE_FORBIDDEN',
            404: 'RESOURCE_NOT_FOUND',
            409: c.operationId === 'registerTeacher' ? 'USERNAME_TAKEN' : 'CONTEXT_STALE',
            412: 'VERSION_MISMATCH',
            422: 'VALIDATION_FAILED',
            429: 'RATE_LIMITED',
            503: 'SERVICE_UNAVAILABLE',
          };
          throw new MockProblem(
            status,
            codes[status],
            'Deterministic Mock error; your input is kept.',
            undefined,
            status === 429 ? 60 : undefined,
          );
        }
        const execute = () =>
          repository.dispatch(c.operationId, request, params as Record<string, string>);
        const result =
          typeof navigator !== 'undefined' && navigator.locks
            ? await navigator.locks.request('ppdk.mock-server.v1', execute)
            : await execute();
        if (fault === 'lost-ack') return HttpResponse.error();
        let body = result.body as JsonBodyType;
        if (
          scenario === 'empty' &&
          ['listActivities', 'listStudents', 'listAttempts', 'listStudentContexts'].includes(
            c.operationId,
          ) &&
          body &&
          typeof body === 'object'
        )
          body = { ...body, items: [], ...('total' in body ? { total: 0 } : {}) };
        const headers = {
          'Cache-Control':
            result.contentType === 'text/event-stream'
              ? 'no-cache, no-store, no-transform'
              : 'no-store',
          ...(result.version !== undefined ? { ETag: `"${result.version}"` } : {}),
          ...(result.contentType === 'text/event-stream'
            ? { 'Content-Type': 'text/event-stream;charset=UTF-8' }
            : {}),
        };
        if (result.contentType === 'text/event-stream') {
          return new HttpResponse(typeof result.body === 'string' ? result.body : '', {
            status: result.status ?? 200,
            headers,
          });
        }
        return result.status === 204
          ? new HttpResponse(null, { status: 204, headers })
          : HttpResponse.json(body, { status: result.status ?? 200, headers });
      } catch (error) {
        if (!(error instanceof MockProblem)) throw error;
        return HttpResponse.json(
          {
            type: 'about:blank',
            title: 'Mock request rejected',
            status: error.status,
            code: error.code,
            detail: error.message,
            requestId: crypto.randomUUID(),
            ...(error.fieldErrors?.length ? { fieldErrors: error.fieldErrors } : {}),
            ...(error.extensions ? { extensions: error.extensions } : {}),
          },
          {
            status: error.status,
            headers: {
              'Content-Type': 'application/problem+json',
              'Cache-Control': 'no-store',
              ...(error.status === 429
                ? { 'Retry-After': String(error.retryAfterSeconds ?? 60) }
                : {}),
            },
          },
        );
      }
    });
  });
}
