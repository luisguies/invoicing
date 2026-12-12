const crypto = require('crypto');

const WINDOW_MS = 60 * 1000;
const MAX_FAILURES = 20;
const failures = new Map();

function clientKey(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function failureState(key) {
  const now = Date.now();
  const current = failures.get(key);
  if (!current || current.resetAt <= now) {
    return { count: 0, resetAt: now + WINDOW_MS };
  }
  return current;
}

function readPresentedToken(req) {
  const authorization = req.get('authorization') || '';
  const bearer = authorization.match(/^Bearer\s+(\S+)\s*$/i);
  if (bearer) return bearer[1];
  const header = (req.get('x-openclaw-token') || '').trim();
  return header;
}

function tokensMatch(presented, expected) {
  const left = Buffer.from(String(presented));
  const right = Buffer.from(String(expected));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function requireAgent(req, res, next) {
  if (Object.prototype.hasOwnProperty.call(req.query || {}, 'token')) {
    return res.status(400).json({ ok: false, error: 'Pass the agent token in a header, not the query string' });
  }

  const expected = process.env.OPENCLAW_AGENT_TOKEN;
  if (!expected) {
    return res.status(503).json({ ok: false, error: 'Agent API is not configured' });
  }

  const key = clientKey(req);
  const state = failureState(key);
  if (state.count >= MAX_FAILURES) {
    const retryAfter = Math.max(1, Math.ceil((state.resetAt - Date.now()) / 1000));
    res.set('Retry-After', String(retryAfter));
    return res.status(429).json({ ok: false, error: 'Too many authentication attempts' });
  }

  const presented = readPresentedToken(req);
  if (!presented || !tokensMatch(presented, expected)) {
    state.count += 1;
    failures.set(key, state);
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }

  failures.delete(key);
  return next();
}

module.exports = { requireAgent };
