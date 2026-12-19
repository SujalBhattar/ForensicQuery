import { afterEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "./async-timeout";

afterEach(() => {
  vi.useRealTimers();
});

describe("operation timeout cleanup", () => {
  it("starts resource cleanup when the deadline expires", async () => {
    vi.useFakeTimers();
    const cleanup = vi.fn(async () => undefined);
    const operation = new Promise<string>(() => undefined);
    const result = withTimeout(operation, 100, cleanup);
    const rejection = expect(result).rejects.toThrow("Operation timed out.");

    await vi.advanceTimersByTimeAsync(100);
    await rejection;
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("clears the deadline when the operation succeeds", async () => {
    vi.useFakeTimers();
    const cleanup = vi.fn(async () => undefined);

    await expect(withTimeout(Promise.resolve("complete"), 100, cleanup)).resolves.toBe("complete");
    expect(cleanup).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("preserves an operation error without running timeout cleanup", async () => {
    vi.useFakeTimers();
    const cleanup = vi.fn(async () => undefined);

    await expect(withTimeout(Promise.reject(new Error("parser failed")), 100, cleanup))
      .rejects.toThrow("parser failed");
    expect(cleanup).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
