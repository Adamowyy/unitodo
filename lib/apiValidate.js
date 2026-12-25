// Validation rules for the key based JSON API, kept free of Express and the database
// so the tests can exercise every rule without a running server.
const STATUSES = ['todo', 'in_progress', 'done'];
const PRIORITIES = [1, 2, 3, 4];

const LIMITS = {
  title: 300,
  content: 20000,
  groupName: 120,
  description: 2000,
  category: 60
};

/** True when dateText is a real calendar day written as YYYY-MM-DD. */
function isValidDate(dateText) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText)) return false;
  const date = new Date(`${dateText}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === dateText;
}

function parsePriority(value) {
  const n = typeof value === 'number' ? value : parseInt(value, 10);
  return PRIORITIES.includes(n) ? n : null;
}

/** Required title: trimmed, 1..LIMITS.title characters. */
function parseTitle(value) {
  if (typeof value !== 'string') return { error: 'title is required' };
  const title = value.trim();
  if (!title) return { error: 'title is required' };
  if (title.length > LIMITS.title) return { error: `title is longer than ${LIMITS.title} characters` };
  return { value: title };
}

function parseContent(value) {
  if (typeof value !== 'string') return { error: 'content must be a string' };
  if (value.length > LIMITS.content) return { error: `content is longer than ${LIMITS.content} characters` };
  return { value };
}

function parseStatus(value) {
  return STATUSES.includes(value) ? value : null;
}

/** Due date: null or '' clears it, otherwise a YYYY-MM-DD string. */
function parseDueDate(value) {
  if (value === null || value === '') return { value: null };
  if (typeof value !== 'string' || !isValidDate(value)) return { error: 'due_date must be YYYY-MM-DD or null' };
  return { value };
}

/** Assignee: null clears it, otherwise a positive integer user id (membership checked by the route). */
function parseAssignee(value) {
  if (value === null) return { value: null };
  const n = typeof value === 'number' ? value : parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? { value: n } : { error: 'assigned_to must be a user id or null' };
}

/** Body for POST /groups/:id/tasks and POST /tasks/:id/subtasks. */
function validateTaskCreate(body) {
  const input = body && typeof body === 'object' ? body : {};
  const title = parseTitle(input.title);
  if (title.error) return title;

  const content = input.content === undefined ? { value: '' } : parseContent(input.content);
  if (content.error) return content;

  const priority = input.priority === undefined ? { value: 1 } : { value: parsePriority(input.priority) };
  if (priority.value === null) return { error: 'priority must be an integer from 1 to 4' };

  const status = input.status === undefined ? { value: 'todo' } : { value: parseStatus(input.status) };
  if (status.value === null) return { error: `status must be one of: ${STATUSES.join(', ')}` };

  const dueDate = input.due_date === undefined ? { value: null } : parseDueDate(input.due_date);
  if (dueDate.error) return dueDate;

  return {
    fields: {
      title: title.value,
      content: content.value,
      priority: priority.value,
      status: status.value,
      due_date: dueDate.value
    }
  };
}

/** Body for PATCH /tasks/:id: only the keys present are touched, at least one is needed. */
function validateTaskPatch(body) {
  const input = body && typeof body === 'object' ? body : {};
  const fields = {};

  if (input.title !== undefined) {
    const title = parseTitle(input.title);
    if (title.error) return title;
    fields.title = title.value;
  }
  if (input.content !== undefined) {
    const content = parseContent(input.content);
    if (content.error) return content;
    fields.content = content.value;
  }
  if (input.priority !== undefined) {
    const priority = parsePriority(input.priority);
    if (priority === null) return { error: 'priority must be an integer from 1 to 4' };
    fields.priority = priority;
  }
  if (input.status !== undefined) {
    const status = parseStatus(input.status);
    if (status === null) return { error: `status must be one of: ${STATUSES.join(', ')}` };
    fields.status = status;
  }
  if (input.due_date !== undefined) {
    const dueDate = parseDueDate(input.due_date);
    if (dueDate.error) return dueDate;
    fields.due_date = dueDate.value;
  }
  if (input.assigned_to !== undefined) {
    const assignee = parseAssignee(input.assigned_to);
    if (assignee.error) return assignee;
    fields.assigned_to = assignee.value;
  }

  if (Object.keys(fields).length === 0) {
    return { error: 'nothing to update; send at least one of: title, content, priority, status, due_date, assigned_to' };
  }
  return { fields };
}

function parseGroupName(value) {
  if (typeof value !== 'string') return { error: 'name is required' };
  const name = value.trim();
  if (!name) return { error: 'name is required' };
  if (name.length > LIMITS.groupName) return { error: `name is longer than ${LIMITS.groupName} characters` };
  return { value: name };
}

function parseDescription(value) {
  if (typeof value !== 'string') return { error: 'description must be a string' };
  if (value.length > LIMITS.description) return { error: `description is longer than ${LIMITS.description} characters` };
  return { value };
}

function parseCategory(value) {
  if (typeof value !== 'string') return { error: 'category must be a string' };
  const category = value.trim();
  if (category.length > LIMITS.category) return { error: `category is longer than ${LIMITS.category} characters` };
  return { value: category };
}

/** Body for POST /groups. */
function validateGroupCreate(body) {
  const input = body && typeof body === 'object' ? body : {};
  const name = parseGroupName(input.name);
  if (name.error) return name;
  const description = input.description === undefined ? { value: '' } : parseDescription(input.description);
  if (description.error) return description;
  const category = input.category === undefined ? { value: '' } : parseCategory(input.category);
  if (category.error) return category;
  return { fields: { name: name.value, description: description.value, category: category.value } };
}

/** Body for PATCH /groups/:id. */
function validateGroupPatch(body) {
  const input = body && typeof body === 'object' ? body : {};
  const fields = {};
  if (input.name !== undefined) {
    const name = parseGroupName(input.name);
    if (name.error) return name;
    fields.name = name.value;
  }
  if (input.description !== undefined) {
    const description = parseDescription(input.description);
    if (description.error) return description;
    fields.description = description.value;
  }
  if (input.category !== undefined) {
    const category = parseCategory(input.category);
    if (category.error) return category;
    fields.category = category.value;
  }
  if (Object.keys(fields).length === 0) {
    return { error: 'nothing to update; send at least one of: name, description, category' };
  }
  return { fields };
}

module.exports = {
  STATUSES,
  PRIORITIES,
  LIMITS,
  isValidDate,
  validateTaskCreate,
  validateTaskPatch,
  validateGroupCreate,
  validateGroupPatch
};
