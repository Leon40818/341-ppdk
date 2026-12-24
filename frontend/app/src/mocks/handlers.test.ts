import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { setupServer } from 'msw/node';
import { handlers, setScenario } from './fixture-handlers';
import cases from './cases.json';
const server = setupServer(...handlers);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => setScenario('normal'));
afterAll(() => server.close());
for (const c of cases)
  it(`serves schema fixture: ${c.operationId}`, async () => {
    const p = c.path.replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000002');
    const response = await fetch('http://localhost/api/v1' + p, {
      method: c.method,
      headers: { 'Content-Type': 'application/json' },
      ...(c.request ? { body: JSON.stringify(c.request) } : {}),
    });
    expect(response.status).toBe(c.status);
    if (c.status !== 204) {
      if (response.headers.get('content-type')?.includes('text/event-stream')) {
        expect(await response.text()).toEqual(c.body);
      } else {
        expect(await response.json()).toEqual(c.body);
      }
    }
  });
it('injects recoverable error and empty catalog independently', async () => {
  setScenario('503');
  const failed = await fetch('http://localhost/api/v1/activities');
  expect(failed.status).toBe(503);
  expect((await failed.json()).code).toBe('SERVICE_UNAVAILABLE');
  setScenario('empty');
  const empty = await fetch('http://localhost/api/v1/activities');
  expect((await empty.json()).items).toEqual([]);
});
it('does not bypass an unknown API', async () => {
  await expect(fetch('http://localhost/api/v1/not-an-operation')).rejects.toThrow();
});
