export async function createStudent(h, suffix = 'learner') {
  const { page, expect, result } = h;
  h.step('ui_create_synthetic_student');
  const alias = `${result.runTag}-${suffix}`.slice(0, 40);
  await page.getByRole('button', { name: 'Add student', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Alias', { exact: true }).fill(alias);
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/v1/students' && r.request().method() === 'POST',
    ),
    page.getByRole('button', { name: 'Save student', exact: true }).click(),
  ]);
  const student = await response.json();
  h.check(
    'UI create returns synthetic owned student',
    response.status() === 201 && student.alias === alias && student.version === 1,
  );
  await expect(page.getByRole('heading', { name: alias, exact: true })).toBeVisible();
  result.synthetic.studentId = student.id;
  result.synthetic.studentAlias = alias;
  return student;
}

export async function setPlan(
  h,
  titles = ['Everyday objects', 'Daily sequences', 'Count one to five'],
  moveUp,
) {
  const { page, expect } = h;
  h.step('ui_choose_and_save_arrangement');
  await page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Activities', exact: true })
    .click();
  for (const title of titles)
    await page.getByRole('button', { name: `Add ${title}`, exact: true }).click();
  if (moveUp) await page.getByRole('button', { name: `Move ${moveUp} up`, exact: true }).click();
  await page.getByRole('button', { name: 'Save activities', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: h.result.synthetic.studentAlias, exact: true }),
  ).toBeVisible();
}

async function editAndConflict(h, student) {
  const { page, expect, result } = h;
  const route = '/api/v1/students/' + student.id;
  h.step('ui_profile_edit_with_real_ETag_conflict');
  const initial = await h.call(route);
  h.check('Student GET carries quoted ETag', initial.status === 200 && /^".+"$/.test(initial.etag));
  const absent = await h.call(route, { method: 'PATCH', body: { alias: student.alias } });
  h.check('Missing If-Match is actually rejected', absent.status === 428);
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click();
  const candidate = `${result.runTag}-candidate`;
  await page.getByRole('dialog').getByLabel('Alias', { exact: true }).fill(candidate);
  await page.getByRole('dialog').getByLabel('Two options', { exact: true }).check();
  await page.getByRole('dialog').getByLabel('Leaf', { exact: true }).check();
  const other = await h.call(route, {
    method: 'PATCH',
    etag: initial.etag,
    body: { alias: `${result.runTag}-newer` },
  });
  h.check(
    'Concurrent provider write advances version',
    other.status === 200 && other.body.version === student.version + 1,
  );
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Review the current version', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Alias', { exact: true })).toHaveValue(
    candidate,
  );
  h.check(
    'Actual UI request saw stale ETag 412',
    result.requests.some((r) => r.method === 'PATCH' && r.path === route && r.status === 412),
  );
  await page.getByRole('button', { name: 'Reload current version', exact: true }).click();
  await page.getByRole('button', { name: 'Keep my edits; enable Save', exact: true }).click();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('heading', { name: candidate, exact: true })).toBeVisible();
  result.synthetic.studentAlias = candidate;
  await page.reload();
  await expect(page.getByRole('heading', { name: candidate, exact: true })).toBeVisible();
  const saved = await h.call(route);
  h.check(
    'UI support candidate survives conflict and reload',
    saved.body.settings.optionCount === 2 && saved.body.settings.rewardKind === 'LEAF',
  );
}

async function planConflict(h, student, current) {
  const { page, expect } = h;
  const route = '/api/v1/students/' + student.id + '/plan';
  h.step('ui_arrangement_real_version_conflict');
  const absent = await h.call(route, { method: 'PUT', body: { entries: current.body.entries } });
  h.check('Plan missing If-Match is actually rejected', absent.status === 428);
  await page
    .getByRole('navigation', { name: 'Student workspace' })
    .getByRole('link', { name: 'Activities', exact: true })
    .click();
  await page.getByRole('button', { name: 'Move Count one to five up', exact: true }).click();
  const changed = await h.call(route, {
    method: 'PUT',
    etag: current.etag,
    body: { entries: [...current.body.entries].reverse() },
  });
  h.check('Concurrent real plan write succeeds', changed.status === 200);
  await page.getByRole('button', { name: 'Save activities', exact: true }).click();
  await expect(page.getByText('Review the newer activities', { exact: true })).toBeVisible();
  await expect(page.locator('.plan-column-selected .panel').locator('.activity-row h3')).toHaveText(
    ['Daily sequences', 'Count one to five', 'Everyday objects'],
  );
  h.check(
    'Actual plan UI receives 412',
    h.result.requests.some((r) => r.path === route && r.method === 'PUT' && r.status === 412),
  );
  await page.getByRole('button', { name: 'Reload current version', exact: true }).click();
  await page
    .getByRole('button', { name: 'I reviewed latest; keep my selection', exact: true })
    .click();
  await page.getByRole('button', { name: 'Save activities', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: h.result.synthetic.studentAlias, exact: true }),
  ).toBeVisible();
  const saved = await h.call(route);
  h.check(
    'Reviewed UI candidate order persists',
    saved.body.entries.map((entry) => entry.activityId).join(',') ===
      'daily-sequences,quantity-one-five,object-recognition',
  );
  h.result.synthetic.plan = { version: saved.body.version, planRevisionId: saved.body.revisionId };
}

export async function signOut(h) {
  h.step('ui_logout');
  await h.page.locator('.account summary').click();
  await h.page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await h
    .expect(h.page.getByRole('heading', { name: 'Teacher sign in', exact: true }))
    .toBeVisible();
  const anonymous = await h.call('/api/v1/auth/session');
  h.check(
    'UI logout leaves an anonymous real session',
    anonymous.status === 200 && anonymous.body.mode === 'ANONYMOUS',
  );
}

async function previewWithoutRecords(h, student) {
  const { page, expect } = h;
  h.step('real_catalog_and_both_nonpersistent_previews');
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Activities', exact: true })
    .click();
  await page.locator('summary', { hasText: 'Preview Everyday objects' }).click();
  await page.getByRole('link', { name: 'Open full preview', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: 'Teacher preview controls' })).toBeVisible();
  await page.getByRole('button', { name: 'Cup', exact: true }).click();
  await expect(page.getByText("That's right", { exact: true }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Exit preview', exact: true }).click();
  await page.locator('summary', { hasText: 'Preview Daily sequences' }).click();
  await page.getByRole('link', { name: 'Open full preview', exact: true }).click();
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: 'More help', exact: true }).click();
  await page.getByRole('button', { name: 'Done with example', exact: true }).click();
  await page.getByRole('link', { name: 'Exit preview', exact: true }).click();
  const summary = await h.call('/api/v1/students/' + student.id + '/summary');
  h.check(
    'Both actual previews leave personal attempts and rewards empty',
    summary.status === 200 &&
      summary.body.completedCount === 0 &&
      summary.body.finishedWithSkipsCount === 0 &&
      summary.body.endedEarlyCount === 0 &&
      summary.body.rewardCount === 0 &&
      summary.body.completionRate === null,
  );
  await page.goto(h.options.browserOrigin + '/teacher/students/' + student.id);
  await expect(page.getByRole('heading', { name: student.alias, exact: true })).toBeVisible();
}

async function archiveAndPage(h, student) {
  const { page, expect } = h;
  h.step('ui_archive_and_paginate_students');
  await page.getByRole('button', { name: 'Archive student', exact: true }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Archive student', exact: true })
    .click();
  await expect(page.getByText('Archived profile', { exact: true })).toBeVisible();
  const stored = await h.call('/api/v1/students/' + student.id);
  h.check(
    'Archived profile persists on the provider',
    stored.status === 200 && stored.body.archived === true,
  );
  await page.goto(h.options.browserOrigin + '/teacher/students');
  const rows = page.locator('.student-list li');
  await expect(rows.filter({ hasText: h.result.synthetic.studentAlias })).toHaveCount(0);
  await page.getByLabel('Include archived', { exact: true }).check();
  await page
    .locator('.pagination--top')
    .getByRole('combobox', { name: 'Rows per page', exact: true })
    .selectOption('50');
  const withArchived = await h.call('/api/v1/students?page=0&pageSize=50&includeArchived=true');
  h.check(
    'Student page echoes explicit pagination',
    withArchived.status === 200 &&
      withArchived.body.page === 0 &&
      withArchived.body.pageSize === 50,
  );
  h.check(
    'Archived synthetic student remains in owner list',
    withArchived.body.items.some((entry) => entry.id === student.id),
  );
}

export async function run(h) {
  await h.login();
  const student = await createStudent(h);
  const empty = await h.call('/api/v1/students/' + student.id + '/plan');
  h.check(
    'New plan is exact empty version zero',
    empty.status === 200 &&
      empty.body.version === 0 &&
      empty.body.planId === null &&
      empty.body.revisionId === null &&
      empty.body.entries.length === 0 &&
      empty.etag === '"0"',
  );
  await previewWithoutRecords(h, student);
  await editAndConflict(h, student);
  await setPlan(h, undefined, 'Daily sequences');
  const plan = await h.call('/api/v1/students/' + student.id + '/plan');
  h.check(
    'UI arrangement persisted authored selection order',
    plan.status === 200 &&
      plan.body.entries.map((entry) => entry.activityId).join(',') ===
        'daily-sequences,object-recognition,quantity-one-five',
  );
  await planConflict(h, student, plan);
  await archiveAndPage(h, student);
  await signOut(h);
}
