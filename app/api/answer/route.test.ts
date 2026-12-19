import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";
import { demoDocuments } from "@/lib/demo-data";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("answer API external synthesis consent", () => {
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
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
