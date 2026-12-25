// Validation rules of the key based JSON API, no database or Express involved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  LIMITS,
  isValidDate,
  validateTaskCreate,
  validateTaskPatch,
  validateGroupCreate,
  validateGroupPatch
} = require('../lib/apiValidate');

test('dates must be real calendar days in YYYY-MM-DD', () => {
  assert.equal(isValidDate('2026-12-31'), true);
  assert.equal(isValidDate('2028-02-29'), true);
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('31.12.2026'), false);
  assert.equal(isValidDate('2026-1-5'), false);
});

test('a new task needs a trimmed title and fills the defaults', () => {
  const ok = validateTaskCreate({ title: '  Check logs  ' });
  assert.equal(ok.error, undefined);
  assert.deepEqual(ok.fields, { title: 'Check logs', content: '', priority: 1, status: 'todo', due_date: null });

  assert.equal(validateTaskCreate({}).error, 'title is required');
  assert.equal(validateTaskCreate({ title: '   ' }).error, 'title is required');
  assert.equal(validateTaskCreate({ title: 'x'.repeat(LIMITS.title + 1) }).error, `title is longer than ${LIMITS.title} characters`);
});

test('a new task rejects bad priority, status and dates', () => {
  assert.equal(validateTaskCreate({ title: 'a', priority: 5 }).error, 'priority must be an integer from 1 to 4');
  assert.equal(validateTaskCreate({ title: 'a', priority: 0 }).error, 'priority must be an integer from 1 to 4');
  assert.equal(validateTaskCreate({ title: 'a', status: 'blocked' }).error, 'status must be one of: todo, in_progress, done');
  assert.equal(validateTaskCreate({ title: 'a', due_date: 'tomorrow' }).error, 'due_date must be YYYY-MM-DD or null');
  assert.equal(validateTaskCreate({ title: 'a', content: 5 }).error, 'content must be a string');

  const done = validateTaskCreate({ title: 'a', status: 'done', due_date: '2026-12-31', priority: '3' });
  assert.equal(done.fields.status, 'done');
  assert.equal(done.fields.priority, 3);
  assert.equal(done.fields.due_date, '2026-12-31');
});

test('a patch touches only the keys that were sent and needs at least one', () => {
  assert.equal(validateTaskPatch({}).error.startsWith('nothing to update'), true);
  assert.equal(validateTaskPatch({ nope: 1 }).error.startsWith('nothing to update'), true);

  const status = validateTaskPatch({ status: 'done' });
  assert.deepEqual(status.fields, { status: 'done' });

  const cleared = validateTaskPatch({ due_date: null, assigned_to: null, content: '' });
  assert.deepEqual(cleared.fields, { due_date: null, assigned_to: null, content: '' });

  const assignee = validateTaskPatch({ assigned_to: '7', priority: '4' });
  assert.deepEqual(assignee.fields, { assigned_to: 7, priority: 4 });

  assert.equal(validateTaskPatch({ title: '' }).error, 'title is required');
  assert.equal(validateTaskPatch({ status: 'nope' }).error, 'status must be one of: todo, in_progress, done');
  assert.equal(validateTaskPatch({ priority: 9 }).error, 'priority must be an integer from 1 to 4');
  assert.equal(validateTaskPatch({ assigned_to: 0 }).error, 'assigned_to must be a user id or null');
  assert.equal(validateTaskPatch({ due_date: '2026-13-01' }).error, 'due_date must be YYYY-MM-DD or null');
});

test('a group needs a name; description and category default to empty', () => {
  const ok = validateGroupCreate({ name: ' Renovation ' });
  assert.deepEqual(ok.fields, { name: 'Renovation', description: '', category: '' });

  const full = validateGroupCreate({ name: 'Flat', description: 'paint', category: ' Home ' });
  assert.deepEqual(full.fields, { name: 'Flat', description: 'paint', category: 'Home' });

  assert.equal(validateGroupCreate({}).error, 'name is required');
  assert.equal(validateGroupCreate({ name: 'x'.repeat(LIMITS.groupName + 1) }).error, `name is longer than ${LIMITS.groupName} characters`);
  assert.equal(validateGroupCreate({ name: 'a', category: 'x'.repeat(LIMITS.category + 1) }).error, `category is longer than ${LIMITS.category} characters`);
});

test('a group patch takes name, description or category alone', () => {
  assert.deepEqual(validateGroupPatch({ category: 'Work' }).fields, { category: 'Work' });
  assert.deepEqual(validateGroupPatch({ category: '' }).fields, { category: '' });
  assert.equal(validateGroupPatch({}).error.startsWith('nothing to update'), true);
  assert.equal(validateGroupPatch({ name: ' ' }).error, 'name is required');
});
