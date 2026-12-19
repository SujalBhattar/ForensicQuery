import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { demoDocuments } from "@/lib/demo-data";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("answer API external synthesis consent", () => {
  it("releases answer concurrency slots after stalled request bodies time out", async () => {
    vi.useFakeTimers();
    const makeStalledRequest = () => {
      const stream = new ReadableStream<Uint8Array>({ pull() { /* Stalled client. */ } });
      return new Request("http://localhost/api/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: stream,
        duplex: "half"
      } as RequestInit & { duplex: "half" });
    };
    const pending = Array.from({ length: 4 }, () => POST(makeStalledRequest()));
    const busy = await POST(new Request("http://localhost/api/answer", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}"
    }));
    expect(busy.status).toBe(503);

    await vi.advanceTimersByTimeAsync(20_001);
    const timedOut = await Promise.all(pending);
    expect(timedOut.every((response) => response.status === 408)).toBe(true);

    const recovered = await POST(new Request("http://localhost/api/answer", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "What happened?", documents: [] })
    }));
    expect(recovered.status).toBe(200);
  });

  it("does not call Gemini when external synthesis is not explicitly enabled", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: "Was the sensor inspection completed on 14 October?",
        allowExternalSynthesis: false,
        documents: demoDocuments
      })
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.provider).toBe("extractive");
    expect(payload.hits[0].document.text).toBeUndefined();
    expect(payload.hits[0].document.pageTexts).toBeUndefined();
    expect(payload.hits[0].document.title).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("calls Gemini only after explicit opt-in", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                claims: [{ text: "The record documents an inspection entry.", refs: ["E1"] }]
              })
            }]
          }
        }]
      }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: "Was the sensor inspection completed on 14 October?",
        allowExternalSynthesis: true,
        documents: demoDocuments
      })
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.provider).toBe("gemini-review-required");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(sentBody.contents[0].parts[0].text).toContain("Was the sensor inspection completed on 14 October?");
    expect(sentBody.generationConfig.maxOutputTokens).toBe(2048);
  });

  it("rejects Gemini claims that have no lexical anchor in their cited excerpts", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ claims: [{ text: "A completely unrelated spacecraft landed yesterday.", refs: ["E1"] }] }) }]
          }
        }]
      }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: "Was the sensor inspection completed on 14 October?",
        allowExternalSynthesis: true,
        documents: demoDocuments
      })
    });
    const response = await POST(request);
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.provider).toBe("extractive-fallback");
    expect(payload.answer).not.toContain("spacecraft");
  });

  it("rejects non-JSON request content types", async () => {
    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "{"
    });

    const response = await POST(request);
    expect(response.status).toBe(415);
    await expect(response.json()).resolves.toEqual({
      error: "A JSON request body is required."
    });
  });

  it("rejects lookalike JSON media types", async () => {
    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/jsonp" },
      body: "{}"
    });

    const response = await POST(request);
    expect(response.status).toBe(415);
  });

  it("accepts JSON with a charset parameter", async () => {
    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ question: "What happened?", documents: [] })
    });

    const response = await POST(request);
    expect(response.status).toBe(200);
  });

  it("returns a bounded 400 response for malformed JSON", async () => {
    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{"
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "The request body must contain valid JSON."
    });
  });

  it("rejects malformed evidence metadata before retrieval", async () => {
    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: "What happened?",
        documents: [{}]
      })
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "An evidence document has invalid or oversized metadata."
    });
  });


  it("keeps structured claims aligned with the visible answer limit", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const generatedClaims = Array.from({ length: 12 }, (_, index) => ({
      text: `The inspection lacks a completion signature. ${"support ".repeat(130)}`,
      refs: ["E1"]
    }));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ claims: generatedClaims }) }]
          }
        }]
      }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: "Was the sensor inspection completed on 14 October?",
        allowExternalSynthesis: true,
        documents: demoDocuments
      })
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.answer.length).toBeLessThanOrEqual(8000);
    expect(payload.claims.length).toBeLessThan(generatedClaims.length);
    expect(payload.answer).toBe(payload.claims.map((claim: { text: string }) => claim.text).join("\n\n"));
  });

  it("falls back when Gemini cites only unknown evidence references", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                claims: [{ text: "Unsupported claim.", refs: ["E999"] }]
              })
            }]
          }
        }]
      }), { status: 200, headers: { "content-type": "application/json" } })
    );

    const request = new Request("http://localhost/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: "Was the sensor inspection completed on 14 October?",
        allowExternalSynthesis: true,
        documents: demoDocuments
      })
    });

    const response = await POST(request);
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.provider).toBe("extractive-fallback");
    expect(payload.claims.every((claim: { sourceIds: string[] }) =>
      claim.sourceIds.every((sourceId) => demoDocuments.some((doc) => doc.id === sourceId))
    )).toBe(true);
    expect(payload.answer).not.toContain("Unsupported claim.");
  });

});
