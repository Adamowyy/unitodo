// Per-key rate limit for the JSON API.
// express-rate-limit counts in memory, which on Vercel means per warm instance; a busy
// key can therefore get a little more than the nominal number across cold instances,
// which is fine for a bot. Keys are counted by key id, never by the raw key.
const rateLimit = require('express-rate-limit');

const WINDOW_MS = 60_000;
const REQUESTS_PER_WINDOW = 120;

/** Builds the limiter; options exist so the tests can use a tiny limit. */
function createApiLimiter({ windowMs = WINDOW_MS, limit = REQUESTS_PER_WINDOW } = {}) {
  const windowSeconds = Math.ceil(windowMs / 1000);
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    // apiAuth runs first and puts the key id on the request
    keyGenerator: req => `key:${req.apiUser && req.apiUser.keyId ? req.apiUser.keyId : 'anonymous'}`,
    handler: (req, res) => {
      res.status(429).json({
        error: 'rate_limited',
        message: `Too many requests, a key may send ${limit} per ${windowSeconds} seconds. Retry in ${windowSeconds} seconds.`,
        retry_after_seconds: windowSeconds
      });
    }
  });
}

module.exports = { WINDOW_MS, REQUESTS_PER_WINDOW, createApiLimiter };
