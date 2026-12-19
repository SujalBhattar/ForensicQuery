// @ts-expect-error This CommonJS module is exercised through its runtime exports.
import security from "./server-security.cjs";
import { describe, expect, it } from "vitest";

const {
  AUTH_WINDOW_MS,
  API_WINDOW_MS,
  createFixedWindowLimiter,
  createAuthFailureLimiter
} = security;

describe("production server rate-limit primitives", () => {
  it("allows requests up to the configured limit and then blocks", () => {
    const limiter = createFixedWindowLimiter({ limit: 2, windowMs: API_WINDOW_MS });
    expect(limiter.consume("client-a", 1_000).allowed).toBe(true);
    expect(limiter.consume("client-a", 1_001).allowed).toBe(true);
    expect(limiter.consume("client-a", 1_002)).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });

  it("resets a fixed window after its duration", () => {
    const limiter = createFixedWindowLimiter({ limit: 1, windowMs: 1_000 });
    expect(limiter.consume("client-a", 5_000).allowed).toBe(true);
    expect(limiter.consume("client-a", 5_500).allowed).toBe(false);
    expect(limiter.consume("client-a", 6_000).allowed).toBe(true);
  });

  it("keeps limits isolated between client keys", () => {
    const limiter = createFixedWindowLimiter({ limit: 1, windowMs: API_WINDOW_MS });
    expect(limiter.consume("client-a", 1_000).allowed).toBe(true);
    expect(limiter.consume("client-b", 1_000).allowed).toBe(true);
    expect(limiter.consume("client-a", 1_001).allowed).toBe(false);
  });

  it("bounds the number of tracked client keys", () => {
    const limiter = createFixedWindowLimiter({ limit: 2, windowMs: API_WINDOW_MS, maxKeys: 2 });
    limiter.consume("client-a", 1_000);
    limiter.consume("client-b", 1_000);
    limiter.consume("client-c", 1_000);
    expect(limiter.size()).toBe(2);
  });

  it("counts failed authentication attempts, not successful requests", () => {
    const limiter = createAuthFailureLimiter();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(limiter.consume("client-a", 10_000 + attempt).allowed).toBe(true);
    }
    const blocked = limiter.check("client-a", 10_020);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(limiter.check("client-a", 10_000 + AUTH_WINDOW_MS).allowed).toBe(true);
  });

  it("clears failed attempts after a successful authentication", () => {
    const limiter = createAuthFailureLimiter();
    for (let attempt = 0; attempt < 9; attempt += 1) limiter.consume("client-a", 20_000 + attempt);
    limiter.reset("client-a");
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(limiter.consume("client-a", 21_000 + attempt).allowed).toBe(true);
    }
    expect(limiter.check("client-a", 21_020).allowed).toBe(false);
  });
});
