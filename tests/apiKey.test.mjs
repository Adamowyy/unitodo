// API key helpers: generation, hashing, previews and header extraction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { KEY_PREFIX, generateApiKey, hashApiKey, keyPreview, extractApiKey } = require('../lib/apiKey');

test('a new key has the prefix and enough random material', () => {
  const key = generateApiKey();
  assert.ok(key.startsWith(KEY_PREFIX));
  assert.ok(key.length >= KEY_PREFIX.length + 32);
  assert.notEqual(generateApiKey(), generateApiKey());
});

test('the hash is stable, 64 hex characters and does not contain the key', () => {
  const key = generateApiKey();
  const hash = hashApiKey(key);
  assert.equal(hash, hashApiKey(key));
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.ok(!hash.includes(key));
  assert.notEqual(hashApiKey('ut_one'), hashApiKey('ut_two'));
});

test('the preview keeps only the start of the key', () => {
  const key = generateApiKey();
  const preview = keyPreview(key);
  assert.ok(key.startsWith(preview.replace('…', '')));
  assert.ok(preview.length < key.length);
});

test('the key is read from Bearer and X-API-Key headers', () => {
  assert.equal(extractApiKey({ authorization: 'Bearer ut_abc' }), 'ut_abc');
  assert.equal(extractApiKey({ authorization: 'bearer   ut_abc  ' }), 'ut_abc');
  assert.equal(extractApiKey({ 'x-api-key': ' ut_abc ' }), 'ut_abc');
  assert.equal(extractApiKey({ 'X-API-Key': 'ut_abc' }), 'ut_abc');
  assert.equal(extractApiKey({}), null);
  assert.equal(extractApiKey({ authorization: 'Basic dXNlcjpwYXNz' }), null);
  assert.equal(extractApiKey({ authorization: 'Bearer ' }), null);
  assert.equal(extractApiKey({ 'x-api-key': '   ' }), null);
});
