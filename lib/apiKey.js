// API key helpers shared by the CLI, the API middleware and the tests.
// Only the SHA-256 hash of a key is stored, the plain key is shown once on creation.
const crypto = require('crypto');

const KEY_PREFIX = 'ut_';
const KEY_BYTES = 24;

/** Generates a new random API key, e.g. ut_3fA9... */
function generateApiKey() {
  return KEY_PREFIX + crypto.randomBytes(KEY_BYTES).toString('base64url');
}

/** SHA-256 hex digest of a key, this is what the database holds. */
function hashApiKey(key) {
  return crypto.createHash('sha256').update(String(key), 'utf8').digest('hex');
}

/** Short label for lists and logs, never enough to reconstruct the key. */
function keyPreview(key) {
  return String(key).slice(0, KEY_PREFIX.length + 6) + '…';
}

/** Extracts the presented key from the Authorization or X-API-Key header. */
function extractApiKey(headers = {}) {
  const auth = headers.authorization || headers.Authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim() || null;
  }
  const headerKey = headers['x-api-key'] || headers['X-API-Key'];
  if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
  return null;
}

module.exports = { KEY_PREFIX, KEY_BYTES, generateApiKey, hashApiKey, keyPreview, extractApiKey };
