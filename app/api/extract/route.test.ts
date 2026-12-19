import { describe, expect, it } from "vitest";
import { POST } from "./route";

describe("PDF extraction API input validation", () => {
  it("rejects non-multipart uploads", async () => {
    const request = new Request("http://localhost/api/extract", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: "A multipart PDF upload is required."
    });
  });

  it("rejects a file with a PDF extension but no PDF signature", async () => {
    const form = new FormData();
    form.set("file", new File(["not a PDF"], "misleading.pdf", { type: "application/pdf" }));
    const request = new Request("http://localhost/api/extract", {
      method: "POST",
      body: form
    });

    const response = await POST(request);
    expect(response.status).toBe(415);
    await expect(response.json()).resolves.toEqual({
      error: "The uploaded file does not have a valid PDF header."
    });
  });

  it("rejects multipart requests without a PDF file", async () => {
    const form = new FormData();
    form.set("note", "no file attached");
    const request = new Request("http://localhost/api/extract", {
      method: "POST",
      body: form
    });

    const response = await POST(request);
    expect(response.status).toBe(400);
  });
});
