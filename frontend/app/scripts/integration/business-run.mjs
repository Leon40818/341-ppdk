// Never publish Playwright exceptions, form inputs, raw auth headers, traces or HAR.
process.env.DEBUG = '';
const allowed = new Set([
  'teacher',
  'learning',
  'reporting',
  'recovery',
  'security',
  'adr0002',
  'classroom',
]);
const [name, ...args] = process.argv.slice(2);
if (!allowed.has(name)) throw new Error('Select one declared live scenario.');
const { openHarness } = await import('./live-harness.mjs');
let h;
try {
  h = await openHarness(args, name);
  const scenario = await import(`./scenarios/${name}.mjs`);
  await scenario.run(h);
  await h.finish();
} catch (error) {
  process.exitCode = 1;
  if (h) {
    h.result.status = 'failed';
    h.result.failure = { stage: h.result.stage, errorClass: error.constructor.name };
    h.result.failureUi = await h.page
      .evaluate(() => ({
        path: location.pathname,
        headings: [...document.querySelectorAll('h1')].map((element) => element.textContent),
        buttons: [...document.querySelectorAll('button')]
          .map((element) => element.textContent)
          .slice(0, 30),
      }))
      .catch(() => ({ unavailable: true }));
  }
} finally {
  if (h) {
    try {
      const closed = await h.close();
      if (!closed) process.exitCode = 1;
      console.log(
        JSON.stringify({
          status: h.result.status,
          stage: h.result.stage,
          evidence: h.options.output,
        }),
      );
    } catch {
      process.exitCode = 1;
      console.error(
        'Scoped cleanup or evidence publication failed; raw diagnostics were withheld.',
      );
    }
  } else {
    console.error(
      'The scoped live harness could not initialize; no private error details were published.',
    );
  }
}
