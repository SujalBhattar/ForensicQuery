/**
 * Races an operation against a deadline and starts resource cleanup as soon
 * as the deadline expires. The caller should await the same cleanup promise
 * in its own finally block before releasing request-level resources.
 */
export function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  onTimeout?: () => void | Promise<void>
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        const cleanup = onTimeout?.();
        if (cleanup) void Promise.resolve(cleanup).catch(() => undefined);
      } catch {
        // Preserve the timeout error; final cleanup is awaited by the caller.
      }
      reject(new Error("Operation timed out."));
    }, timeoutMs);
  });

  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}
