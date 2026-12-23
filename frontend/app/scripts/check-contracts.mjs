import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import formats from 'ajv-formats';
const read = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const api = read('../contracts/http/openapi.json');
const cases = read('src/mocks/cases.json');
const activities = read('src/mocks/activities.json').activities;
const activitiesMs = read('src/mocks/activities_ms.json').activities;
const ajv = new Ajv2020({ strict: false, allErrors: true });
formats(ajv);
ajv.addSchema({ ...api, $id: 'urn:ppdk:openapi' });
let checked = 0;
function validate(schema, value, label) {
  // Compile against a root carrying components so local OpenAPI refs resolve correctly.
  const actual = ajv.compile({ ...schema, components: api.components });
  if (!actual(value)) throw new Error(label + ': ' + JSON.stringify(actual.errors));
  checked++;
}
const canonical = (value) =>
  value === null || typeof value !== 'object'
    ? typeof value === 'string'
      ? value.normalize('NFC')
      : value
    : Array.isArray(value)
      ? value.map(canonical)
      : Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((k) => [k, canonical(value[k])]),
        );
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const ops = Object.entries(api.paths).flatMap(([p, methods]) =>
  Object.entries(methods)
    .filter(([m]) => ['get', 'post', 'put', 'patch', 'delete'].includes(m))
    .map(([method, spec]) => ({ p, method, spec })),
);
if (
  cases.length !== 41 ||
  new Set(cases.map((c) => c.operationId)).size !== 41 ||
  ops.length !== 41
)
  throw new Error('Expected 41 unique operations');
for (const { p, method, spec } of ops) {
  const c = cases.find((c) => c.operationId === spec.operationId);
  if (!c || c.path !== p || c.method.toLowerCase() !== method)
    throw new Error('Missing operation: ' + spec.operationId);
  const response = spec.responses[String(c.status)];
  if (!response) throw new Error('Undeclared response ' + c.operationId);
  const schema =
    response.content?.['application/json']?.schema ??
    response.content?.['text/event-stream']?.schema;
  if (schema) validate(schema, c.body, c.operationId + ' response');
  const request = spec.requestBody?.content?.['application/json']?.schema;
  if (request) validate(request, c.request, c.operationId + ' request');
}
let resources = 0;
let items = 0;
if (activities.length !== 6) throw new Error('Expected 6 activities, got ' + activities.length);
for (const activity of activities) {
  validate({ $ref: '#/components/schemas/ActivityDefinition' }, activity, activity.id);
  const { digest, ...rest } = activity;
  if (hash(JSON.stringify(canonical(rest))) !== digest)
    throw new Error('Activity digest mismatch ' + activity.id);
  items += activity.items.length;
  for (const r of activity.resources) {
    const file = path.resolve('public', '.' + r.url);
    if (!file.startsWith(path.resolve('public/content') + path.sep))
      throw new Error('Unsafe resource URL');
    const bytes = fs.readFileSync(file);
    if (bytes.length !== r.bytes || hash(bytes) !== r.sha256)
      throw new Error('Resource bytes mismatch ' + r.url);
    resources++;
  }
}
if (items !== 25) throw new Error('Expected 25 total items, got ' + items);
if (resources !== 100) throw new Error('Expected 100 total resources, got ' + resources);
let resourcesMs = 0;
let itemsMs = 0;
if (activitiesMs.length !== 5)
  throw new Error('Expected 5 localized BM activities, got ' + activitiesMs.length);
for (const activity of activitiesMs) {
  validate({ $ref: '#/components/schemas/ActivityDefinition' }, activity, activity.id + ' (ms)');
  if (activity.locale !== 'ms')
    throw new Error('Expected ms locale for localized activity ' + activity.id);
  const { digest, ...rest } = activity;
  if (hash(JSON.stringify(canonical(rest))) !== digest)
    throw new Error('Localized activity digest mismatch ' + activity.id);
  itemsMs += activity.items.length;
  for (const r of activity.resources) {
    const file = path.resolve('public', '.' + r.url);
    if (!file.startsWith(path.resolve('public/content') + path.sep))
      throw new Error('Unsafe localized resource URL');
    const bytes = fs.readFileSync(file);
    if (bytes.length !== r.bytes || hash(bytes) !== r.sha256)
      throw new Error('Localized resource bytes mismatch ' + r.url);
    resourcesMs++;
  }
}
if (itemsMs !== 21) throw new Error('Expected 21 localized BM items, got ' + itemsMs);
if (resourcesMs !== 84) throw new Error('Expected 84 localized BM resources, got ' + resourcesMs);
const f = read('src/mocks/fixtures.json');
const { bundleDigest, ...bundle } = f.readBundle;
if (hash(JSON.stringify(canonical(bundle))) !== bundleDigest)
  throw new Error('Bundle digest mismatch');
console.log(
  JSON.stringify({
    operations: 41,
    schemaChecks: checked,
    activities: activities.length,
    localizedActivitiesMs: activitiesMs.length,
    items,
    localizedItemsMs: itemsMs,
    resources,
    localizedResourcesMs: resourcesMs,
    contractSha256: hash(fs.readFileSync('../contracts/http/openapi.json')),
  }),
);
