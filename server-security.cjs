const { isIP } = require("node:net");

function getClientIp(request, trustProxy, trustedHops = 1) {
  if (trustProxy && Number.isSafeInteger(trustedHops) && trustedHops > 0) {
    const forwardedFor = request.headers["x-forwarded-for"];
    if (typeof forwardedFor === "string" && forwardedFor.trim()) {
      const parts = forwardedFor.split(",").map((part) => part.trim()).filter(Boolean);
      const index = parts.length - trustedHops;
      const candidate = index >= 0 ? parts[index] : "";
      if (candidate && isIP(candidate)) return candidate;
    }
  }
  return request.socket?.remoteAddress || "unknown";
}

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

  function check(key, now = Date.now()) {
    const entry = windows.get(key);
    if (!entry || now - entry.startedAt >= windowMs) return { allowed: true, retryAfterSeconds: 0 };
    if (entry.count >= limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((windowMs - (now - entry.startedAt)) / 1000))
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  return {
    check,
    consume(key, now = Date.now()) {
      const state = check(key, now);
      if (!state.allowed) return state;
      let entry = windows.get(key);
      if (!entry || now - entry.startedAt >= windowMs) {
        prune(now, key);
        entry = { startedAt: now, count: 0 };
      }
      entry.count += 1;
      windows.set(key, entry);
      return { allowed: true, retryAfterSeconds: 0 };
    },
    reset(key) {
      windows.delete(key);
    },
    size() {
      return windows.size;
    }
  };
}

function createAuthFailureLimiter(options = {}) {
  return createFixedWindowLimiter({
    limit: MAX_AUTH_FAILURES,
    windowMs: AUTH_WINDOW_MS,
    ...options
  });
}

module.exports = {
  AUTH_WINDOW_MS,
  MAX_AUTH_FAILURES,
  API_WINDOW_MS,
  createFixedWindowLimiter,
  createAuthFailureLimiter,
  getClientIp
};
