// routes/api.js: read, add, edit and delete tasks, create groups and set categories with an API key.
// Mounted at /api/v1 before the cookie based auth, so a key never needs a session.
const express = require('express');
const router = express.Router();
const { getAll, getOne, run } = require('../db/pg');
const { hashApiKey, extractApiKey } = require('../lib/apiKey');
const {
  STATUSES,
  validateTaskCreate,
  validateTaskPatch,
  validateGroupCreate,
  validateGroupPatch
} = require('../lib/apiValidate');
const { createApiLimiter } = require('../lib/apiRateLimit');

const LAST_USED_INTERVAL = '5 minutes';

const TASK_COLUMNS = `id, group_id, parent_id, title, content, priority, status,
  due_date, is_completed, created_by, assigned_to, created_at, updated_at`;
const GROUP_COLUMNS = 'id, name, description, category, invite_code, created_at';

// Express 4 does not forward rejected promises, every async route goes through this.
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function unauthorized(res) {
  res.set('WWW-Authenticate', 'Bearer');
  return res.status(401).json({ error: 'unauthorized', message: 'Send a valid key in Authorization: Bearer <key> or X-API-Key.' });
}

function badRequest(res, message) {
  return res.status(400).json({ error: 'bad_request', message });
}

function notFound(res) {
  return res.status(404).json({ error: 'not_found' });
}

function forbidden(res, message) {
  return res.status(403).json({ error: 'forbidden', message });
}

function toTask(row) {
  return { ...row, is_completed: Boolean(row.is_completed) };
}

// Key auth: the header key is hashed and looked up, revoked keys are rejected.
const apiAuth = wrap(async (req, res, next) => {
  const key = extractApiKey(req.headers);
  if (!key) return unauthorized(res);
  const row = await getOne(
    `SELECT k.id AS key_id, k.user_id, u.username
     FROM api_keys k JOIN users u ON u.id = k.user_id
     WHERE k.key_hash = $1 AND k.revoked_at IS NULL`,
    [hashApiKey(key)]
  );
  if (!row) return unauthorized(res);
  req.apiUser = { id: row.user_id, username: row.username, keyId: row.key_id };
  // last_used_at is a coarse audit trail, one write every five minutes is enough
  await run(
    `UPDATE api_keys SET last_used_at = NOW()
     WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '${LAST_USED_INTERVAL}')`,
    [row.key_id]
  );
  next();
});

router.use(apiAuth);
router.use(createApiLimiter());

// Group the user belongs to, null when they are not a member
async function membership(groupId, userId) {
  return getOne(
    'SELECT g.id, g.name, g.category, gm.role FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE g.id = $1 AND gm.user_id = $2',
    [groupId, userId]
  );
}

async function subtasksOf(taskIds) {
  const map = {};
  if (taskIds.length === 0) return map;
  const rows = await getAll(
    `SELECT ${TASK_COLUMNS} FROM items WHERE parent_id = ANY($1) AND type = 'task' ORDER BY id`,
    [taskIds]
  );
  for (const row of rows) {
    if (!map[row.parent_id]) map[row.parent_id] = [];
    map[row.parent_id].push(toTask(row));
  }
  return map;
}

/** Loads a task the key's user can see; null (after no response) when missing or foreign. */
async function loadVisibleTask(req, res) {
  const taskId = parseInt(req.params.id, 10);
  if (!Number.isInteger(taskId)) {
    notFound(res);
    return null;
  }
  const row = await getOne(`SELECT ${TASK_COLUMNS} FROM items WHERE id = $1 AND type = 'task'`, [taskId]);
  if (!row) {
    notFound(res);
    return null;
  }
  const group = await membership(row.group_id, req.apiUser.id);
  if (!group) {
    notFound(res);
    return null;
  }
  return row;
}

// GET /api/v1/me
router.get('/me', (req, res) => {
  res.json({ user: { id: req.apiUser.id, username: req.apiUser.username } });
});

// GET /api/v1/groups
router.get('/groups', wrap(async (req, res) => {
  const groups = await getAll(
    `SELECT g.id, g.name, g.description, g.category, gm.role, g.invite_code, g.created_at,
       (SELECT COUNT(*)::int FROM group_members x WHERE x.group_id = g.id) AS member_count,
       (SELECT COUNT(*)::int FROM items x WHERE x.group_id = g.id AND x.type = 'task' AND x.parent_id IS NULL) AS task_count,
       (SELECT COUNT(*)::int FROM items x WHERE x.group_id = g.id AND x.type = 'note') AS note_count
     FROM groups g JOIN group_members gm ON gm.group_id = g.id
     WHERE gm.user_id = $1
     ORDER BY g.category, g.created_at DESC`,
    [req.apiUser.id]
  );
  res.json({ groups });
}));

// GET /api/v1/categories: the distinct categories already used by this user's groups
router.get('/categories', wrap(async (req, res) => {
  const rows = await getAll(
    `SELECT DISTINCT g.category FROM groups g JOIN group_members gm ON gm.group_id = g.id
     WHERE gm.user_id = $1 AND g.category IS NOT NULL AND g.category <> ''
     ORDER BY g.category`,
    [req.apiUser.id]
  );
  res.json({ categories: rows.map(r => r.category) });
}));

// POST /api/v1/groups
router.post('/groups', wrap(async (req, res) => {
  const parsed = validateGroupCreate(req.body);
  if (parsed.error) return badRequest(res, parsed.error);
  const { name, description, category } = parsed.fields;
  const group = await getOne(
    `INSERT INTO groups (name, description, owner_id, category) VALUES ($1, $2, $3, $4) RETURNING ${GROUP_COLUMNS}`,
    [name, description, req.apiUser.id, category]
  );
  await run('INSERT INTO group_members (group_id, user_id, role) VALUES ($1, $2, $3)', [group.id, req.apiUser.id, 'owner']);
  res.status(201).json({ group: { ...group, role: 'owner' } });
}));

// PATCH /api/v1/groups/:id: rename, change the description or move the group to another category
router.patch('/groups/:id', wrap(async (req, res) => {
  const groupId = parseInt(req.params.id, 10);
  if (!Number.isInteger(groupId)) return notFound(res);
  const group = await membership(groupId, req.apiUser.id);
  if (!group) return notFound(res);
  if (group.role !== 'owner') return forbidden(res, 'Only the group owner can change it.');

  const parsed = validateGroupPatch(req.body);
  if (parsed.error) return badRequest(res, parsed.error);

  const columns = Object.keys(parsed.fields);
  const params = columns.map(c => parsed.fields[c]);
  const sets = columns.map((c, i) => `${c} = $${i + 1}`).join(', ');
  params.push(group.id);
  const row = await getOne(`UPDATE groups SET ${sets} WHERE id = $${params.length} RETURNING ${GROUP_COLUMNS}`, params);
  res.json({ group: { ...row, role: 'owner' } });
}));

// GET /api/v1/groups/:id/tasks?status=todo&q=text
router.get('/groups/:id/tasks', wrap(async (req, res) => {
  const group = await membership(req.params.id, req.apiUser.id);
  if (!group) return notFound(res);

  const conditions = ["group_id = $1", "type = 'task'", 'parent_id IS NULL'];
  const params = [group.id];
  let idx = 2;

  const status = typeof req.query.status === 'string' ? req.query.status : '';
  if (status && !STATUSES.includes(status)) {
    return badRequest(res, `status must be one of: ${STATUSES.join(', ')}`);
  }
  if (status === 'done') {
    conditions.push('(status = $2 OR is_completed = 1)');
    params.push(status);
    idx++;
  } else if (status) {
    conditions.push(`status = $${idx}`);
    params.push(status);
    idx++;
  }

  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q) {
    conditions.push(`(title ILIKE $${idx} OR content ILIKE $${idx})`);
    params.push(`%${q}%`);
  }

  const rows = await getAll(
    `SELECT ${TASK_COLUMNS} FROM items WHERE ${conditions.join(' AND ')} ORDER BY id DESC`,
    params
  );
  const byParent = await subtasksOf(rows.map(r => r.id));
  res.json({
    group: { id: group.id, name: group.name, category: group.category, role: group.role },
    tasks: rows.map(r => ({ ...toTask(r), subtasks: byParent[r.id] || [] }))
  });
}));

// POST /api/v1/groups/:id/tasks
router.post('/groups/:id/tasks', wrap(async (req, res) => {
  const group = await membership(req.params.id, req.apiUser.id);
  if (!group) return notFound(res);

  const parsed = validateTaskCreate(req.body);
  if (parsed.error) return badRequest(res, parsed.error);

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  let assignedTo = null;
  if (body.assigned_to !== undefined && body.assigned_to !== null) {
    const assignee = parseInt(body.assigned_to, 10);
    const member = Number.isInteger(assignee)
      ? await getOne('SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2', [group.id, assignee])
      : null;
    if (!member) return badRequest(res, 'assigned_to must be a member of the group');
    assignedTo = assignee;
  }

  const { title, content, priority, status, due_date } = parsed.fields;
  const row = await getOne(
    `INSERT INTO items (group_id, type, title, content, priority, status, due_date, is_completed, created_by, assigned_to)
     VALUES ($1, 'task', $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING ${TASK_COLUMNS}`,
    [group.id, title, content, priority, status, due_date, status === 'done' ? 1 : 0, req.apiUser.id, assignedTo]
  );
  res.status(201).json({ task: toTask(row) });
}));

// GET /api/v1/tasks/:id
router.get('/tasks/:id', wrap(async (req, res) => {
  const row = await loadVisibleTask(req, res);
  if (!row) return;
  const subs = await subtasksOf([row.id]);
  res.json({ task: { ...toTask(row), subtasks: subs[row.id] || [] } });
}));

// PATCH /api/v1/tasks/:id: edit fields, change status; status done also marks the task completed
router.patch('/tasks/:id', wrap(async (req, res) => {
  const task = await loadVisibleTask(req, res);
  if (!task) return;

  const parsed = validateTaskPatch(req.body);
  if (parsed.error) return badRequest(res, parsed.error);
  const fields = parsed.fields;

  if (fields.assigned_to !== undefined && fields.assigned_to !== null) {
    const member = await getOne('SELECT 1 FROM group_members WHERE group_id = $1 AND user_id = $2', [task.group_id, fields.assigned_to]);
    if (!member) return badRequest(res, 'assigned_to must be a member of the group');
  }

  const sets = [];
  const params = [];
  for (const [column, value] of Object.entries(fields)) {
    params.push(value);
    sets.push(`${column} = $${params.length}`);
  }
  if (fields.status !== undefined) {
    params.push(fields.status === 'done' ? 1 : 0);
    sets.push(`is_completed = $${params.length}`);
  }
  sets.push('updated_at = NOW()');
  params.push(task.id);
  const row = await getOne(
    `UPDATE items SET ${sets.join(', ')} WHERE id = $${params.length} AND type = 'task' RETURNING ${TASK_COLUMNS}`,
    params
  );
  res.json({ task: toTask(row) });
}));

// DELETE /api/v1/tasks/:id: removes the task together with its subtasks
router.delete('/tasks/:id', wrap(async (req, res) => {
  const task = await loadVisibleTask(req, res);
  if (!task) return;
  await run('DELETE FROM items WHERE parent_id = $1', [task.id]);
  await run("DELETE FROM items WHERE id = $1 AND type = 'task'", [task.id]);
  res.json({ deleted: true, id: task.id });
}));

// POST /api/v1/tasks/:id/subtasks
router.post('/tasks/:id/subtasks', wrap(async (req, res) => {
  const parent = await loadVisibleTask(req, res);
  if (!parent) return;
  if (parent.parent_id) return badRequest(res, 'subtasks can only be added to a top level task');

  const parsed = validateTaskCreate({ ...(req.body || {}), status: undefined, due_date: undefined });
  if (parsed.error) return badRequest(res, parsed.error);
  const body = req.body && typeof req.body === 'object' ? req.body : {};

  const row = await getOne(
    `INSERT INTO items (group_id, parent_id, type, title, content, priority, status, created_by)
     VALUES ($1, $2, 'task', $3, $4, $5, 'todo', $6)
     RETURNING ${TASK_COLUMNS}`,
    [
      parent.group_id,
      parent.id,
      parsed.fields.title,
      parsed.fields.content,
      body.priority === undefined ? parent.priority : parsed.fields.priority,
      req.apiUser.id
    ]
  );
  res.status(201).json({ task: { ...toTask(row), subtasks: [] } });
}));

// Anything else under /api/v1
router.use((req, res) => notFound(res));

// JSON errors for the API, no HTML pages leak out of here
router.use((err, req, res, next) => {
  console.error('API error:', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'server_error' });
});

module.exports = router;
