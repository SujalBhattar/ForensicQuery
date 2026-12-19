import { describe, expect, it } from "vitest";
import { InvalidJsonBodyError, RequestBodyTooLargeError, readBoundedBody, readBoundedJson } from "./request-body";

describe("bounded request body reader", () => {
  it("rejects an oversized Content-Length before reading the body", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-length": "1025" },
      body: "x"
    });
    await expect(readBoundedBody(request, 1024)).rejects.toBeInstanceOf(RequestBodyTooLargeError);
  });

  it("enforces the limit while streaming when Content-Length is absent", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      body: "x".repeat(1025)
    });
    await expect(readBoundedBody(request, 1024)).rejects.toBeInstanceOf(RequestBodyTooLargeError);
  });

  it("returns a bounded JSON body", async () => {
    const request = new Request("http://localhost/api", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Where is the record?" })
    });
    await expect(readBoundedJson<{ question: string }>(request, 1024))
      .resolves.toEqual({ question: "Where is the record?" });
  });

  it("rejects malformed JSON with a typed error", async () => {
    const request = new Request("http://localhost/api", { method: "POST", body: "{" });
    await expect(readBoundedJson(request, 1024)).rejects.toBeInstanceOf(InvalidJsonBodyError);
  });
});
