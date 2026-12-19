const AUTH_WINDOW_MS = 15 * 60 * 1000;
const MAX_AUTH_FAILURES = 10;
const API_WINDOW_MS = 60 * 1000;
const MAX_TRACKED_KEYS = 1000;

function createFixedWindowLimiter({ limit, windowMs, maxKeys = MAX_TRACKED_KEYS }) {
  const windows = new Map();

  function prune(now, key) {
    for (const [candidate, entry] of windows) {
      if (now - entry.startedAt >= windowMs) windows.delete(candidate);
    }
    while (windows.size >= maxKeys && !windows.has(key)) {
      windows.delete(windows.keys().next().value);
    }
  }

  return {
    consume(key, now = Date.now()) {
      let entry = windows.get(key);
      if (!entry || now - entry.startedAt >= windowMs) {
        if (!entry) prune(now, key);
        entry = { startedAt: now, count: 0 };
      }
      if (entry.count >= limit) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - entry.startedAt)) / 1000))
        };
      }
      entry.count += 1;
      windows.set(key, entry);
      return { allowed: true, retryAfterSeconds: 0 };
    },
    size() {
      return windows.size;
    }
  };
}

function createAuthFailureLimiter(options = {}) {
  const limiter = createFixedWindowLimiter({
    limit: MAX_AUTH_FAILURES,
    windowMs: AUTH_WINDOW_MS,
    ...options
  });
  return limiter;
}

module.exports = {
  AUTH_WINDOW_MS,
  MAX_AUTH_FAILURES,
  API_WINDOW_MS,
  createFixedWindowLimiter,
  createAuthFailureLimiter
};
