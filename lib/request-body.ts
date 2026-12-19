export class RequestBodyTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the configured limit.");
    this.name = "RequestBodyTooLargeError";
  }
}

export class RequestBodyTimeoutError extends Error {
  constructor() {
    super("Request body read deadline exceeded.");
    this.name = "RequestBodyTimeoutError";
  }
}

export class InvalidJsonBodyError extends Error {
  constructor() {
    super("Request body must contain valid JSON.");
    this.name = "InvalidJsonBodyError";
  }
}

/**
 * Reads a request body with a hard byte ceiling before parsing or buffering it
 * in a higher-level parser. Content-Length is an early rejection hint; the
 * streamed byte count remains authoritative when the header is absent.
 */
export async function readBoundedBody(request: Request, maxBytes: number, timeoutMs = 20_000): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError("maxBytes must be a positive safe integer.");
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength) && Number(contentLength) > maxBytes) {
    throw new RequestBodyTooLargeError();
  }

  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError("timeoutMs must be a positive safe integer.");
  }

  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();

  const chunks: Uint8Array[] = [];
  const deadline = Date.now() + timeoutMs;
  let total = 0;

  let timedOut = false;
  try {
    while (true) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        timedOut = true;
        throw new RequestBodyTimeoutError();
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      let readResult: ReadableStreamReadResult<Uint8Array>;
      try {
        readResult = await Promise.race([
          reader.read(),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              timedOut = true;
              reject(new RequestBodyTimeoutError());
            }, remainingMs);
          })
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
      const { done, value } = readResult;
      if (done) break;
      if (!value) continue;

      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new RequestBodyTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    if (timedOut) {
      // Cancel without waiting for a potentially stalled underlying source.
      void reader.cancel().catch(() => undefined);
    } else {
      reader.releaseLock();
    }
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function readBoundedJson<T>(request: Request, maxBytes: number, timeoutMs = 20_000): Promise<T> {
  const bytes = await readBoundedBody(request, maxBytes, timeoutMs);
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    throw new InvalidJsonBodyError();
  }
}
