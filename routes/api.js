// routes/api.js: read and add tasks with an API key, for bots and scripts.
// Mounted at /api/v1 before the cookie based auth, so a key never needs a session.
const express = require('express');
const router = express.Router();
const { getAll, getOne, run } = require('../db/pg');
const { hashApiKey, extractApiKey } = require('../lib/apiKey');

const STATUSES = ['todo', 'in_progress', 'done'];
const PRIORITIES = [1, 2, 3, 4];
const TITLE_MAX = 300;
const CONTENT_MAX = 20000;
const LAST_USED_INTERVAL = '5 minutes';

const TASK_COLUMNS = `id, group_id, parent_id, title, content, priority, status,
  due_date, is_completed, created_by, assigned_to, created_at, updated_at`;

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

function toTask(row) {
  return { ...row, is_completed: Boolean(row.is_completed) };
}

/** True when dateText is a real calendar day written as YYYY-MM-DD. */
function isValidDate(dateText) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return false;
  const date = new Date(`${dateText}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === dateText;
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

// Group the user belongs to, null when they are not a member
async function membership(groupId, userId) {
  return getOne(
    'SELECT g.id, g.name, gm.role FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE g.id = $1 AND gm.user_id = $2',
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

// GET /api/v1/me
router.get('/me', (req, res) => {
  res.json({ user: { id: req.apiUser.id, username: req.apiUser.username } });
});

// GET /api/v1/groups
router.get('/groups', wrap(async (req, res) => {
  const groups = await getAll(
    `SELECT g.id, g.name, g.description, g.category, gm.role,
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
    group: { id: group.id, name: group.name, role: group.role },
    tasks: rows.map(r => ({ ...toTask(r), subtasks: byParent[r.id] || [] }))
  });
}));

// POST /api/v1/groups/:id/tasks
router.post('/groups/:id/tasks', wrap(async (req, res) => {
  const group = await membership(req.params.id, req.apiUser.id);
  if (!group) return notFound(res);

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) return badRequest(res, 'title is required');
  if (title.length > TITLE_MAX) return badRequest(res, `title is longer than ${TITLE_MAX} characters`);

  const content = body.content === undefined ? '' : body.content;
  if (typeof content !== 'string') return badRequest(res, 'content must be a string');
  if (content.length > CONTENT_MAX) return badRequest(res, `content is longer than ${CONTENT_MAX} characters`);

  const priority = body.priority === undefined ? 1 : parseInt(body.priority, 10);
  if (!PRIORITIES.includes(priority)) return badRequest(res, 'priority must be an integer from 1 to 4');

  const status = body.status === undefined ? 'todo' : body.status;
  if (!STATUSES.includes(status)) return badRequest(res, `status must be one of: ${STATUSES.join(', ')}`);

  const dueDate = body.due_date === undefined || body.due_date === null || body.due_date === '' ? null : body.due_date;
  if (dueDate !== null && (typeof dueDate !== 'string' || !isValidDate(dueDate))) {
    return badRequest(res, 'due_date must be YYYY-MM-DD');
  }

  const row = await getOne(
    `INSERT INTO items (group_id, type, title, content, priority, status, due_date, is_completed, created_by)
     VALUES ($1, 'task', $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${TASK_COLUMNS}`,
    [group.id, title, content, priority, status, dueDate, status === 'done' ? 1 : 0, req.apiUser.id]
  );
  res.status(201).json({ task: toTask(row) });
}));

// GET /api/v1/tasks/:id
router.get('/tasks/:id', wrap(async (req, res) => {
  const taskId = parseInt(req.params.id, 10);
  if (!Number.isInteger(taskId)) return notFound(res);
  const row = await getOne(
    `SELECT ${TASK_COLUMNS} FROM items WHERE id = $1 AND type = 'task'`,
    [taskId]
  );
  if (!row) return notFound(res);
  const group = await membership(row.group_id, req.apiUser.id);
  if (!group) return notFound(res);
  const subs = await subtasksOf([row.id]);
  res.json({ task: { ...toTask(row), subtasks: subs[row.id] || [] } });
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
