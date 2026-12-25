// scripts/api-key.js: create, list and revoke UniTodo API keys.
// Usage:
//   node scripts/api-key.js create <userId or username> [label]
//   node scripts/api-key.js list
//   node scripts/api-key.js revoke <keyId>
// Reads the database from .env.local the same way the migrations do.
require('dotenv').config({ path: '.env.local' });
const { Pool } = require('pg');
const { generateApiKey, hashApiKey, keyPreview } = require('../lib/apiKey');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

async function resolveUser(ref) {
  const asId = parseInt(ref, 10);
  const byId = Number.isInteger(asId) && String(asId) === String(ref)
    ? await pool.query('SELECT id, username FROM users WHERE id = $1', [asId])
    : { rows: [] };
  if (byId.rows[0]) return byId.rows[0];
  const byName = await pool.query('SELECT id, username FROM users WHERE username = $1', [ref]);
  return byName.rows[0] || null;
}

async function create(ref, label) {
  const user = await resolveUser(ref);
  if (!user) throw new Error(`No user matches "${ref}"`);
  const key = generateApiKey();
  const result = await pool.query(
    `INSERT INTO api_keys (user_id, label, key_hash, key_preview)
     VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
    [user.id, label || '', hashApiKey(key), keyPreview(key)]
  );
  console.log(`Created API key #${result.rows[0].id} for ${user.username} (id ${user.id})`);
  console.log(`Key (shown once, store it now): ${key}`);
}

async function list() {
  const rows = (await pool.query(
    `SELECT k.id, u.username, k.label, k.key_preview, k.created_at, k.last_used_at, k.revoked_at
     FROM api_keys k JOIN users u ON u.id = k.user_id ORDER BY k.id`
  )).rows;
  if (rows.length === 0) return console.log('No API keys.');
  for (const r of rows) {
    console.log(
      `#${r.id} ${r.username} ${r.key_preview} "${r.label}" created ${r.created_at.toISOString()}` +
      ` last used ${r.last_used_at ? r.last_used_at.toISOString() : 'never'}` +
      (r.revoked_at ? ` REVOKED ${r.revoked_at.toISOString()}` : '')
    );
  }
}

async function revoke(id) {
  const result = await pool.query(
    'UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
    [parseInt(id, 10)]
  );
  if (result.rows[0]) console.log(`Revoked API key #${result.rows[0].id}`);
  else console.log('No active key with that id.');
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'create') await create(args[0], args.slice(1).join(' '));
  else if (command === 'list') await list();
  else if (command === 'revoke') await revoke(args[0]);
  else {
    console.log('Usage: node scripts/api-key.js create <userId or username> [label] | list | revoke <keyId>');
    process.exitCode = 1;
  }
}

main()
  .catch(err => { console.error('API key command failed:', err.message); process.exitCode = 1; })
  .finally(() => pool.end());
