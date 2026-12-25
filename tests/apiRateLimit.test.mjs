// The per-key API rate limiter answers 429 JSON once a key is over the limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const { createApiLimiter, REQUESTS_PER_WINDOW, WINDOW_MS } = require('../lib/apiRateLimit');

test('the shipped limits are a minute and a sane number of requests', () => {
  assert.equal(WINDOW_MS, 60_000);
  assert.equal(REQUESTS_PER_WINDOW, 120);
});

test('a key over the limit gets 429 with JSON and another key is untouched', async () => {
  const app = express();
  app.use((req, res, next) => {
    req.apiUser = { keyId: Number(req.headers['x-test-key']) };
    next();
  });
  app.use(createApiLimiter({ windowMs: 60_000, limit: 2 }));
  app.get('/', (req, res) => res.json({ ok: true }));

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}/`;

  try {
    const call = key => fetch(url, { headers: { 'x-test-key': String(key) } });
    assert.equal((await call(7)).status, 200);
    assert.equal((await call(7)).status, 200);

    const blocked = await call(7);
    assert.equal(blocked.status, 429);
    const body = await blocked.json();
    assert.equal(body.error, 'rate_limited');
    assert.equal(body.retry_after_seconds, 60);
    assert.match(blocked.headers.get('ratelimit') || blocked.headers.get('ratelimit-policy') || '', /"2-in-1min"/);

    assert.equal((await call(8)).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
