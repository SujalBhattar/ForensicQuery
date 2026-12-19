import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const pdfMock = vi.hoisted(() => ({
  total: 1,
  pageTexts: ["Extracted sample text."],
  destroyed: false,
  failDuringExtraction: false
}));

vi.mock("pdf-parse", () => ({
  PDFParse: class {
    async getInfo() {
      if (pdfMock.failDuringExtraction) throw new Error("Synthetic parser failure");
      return { total: pdfMock.total };
    }

    async getText({ partial }: { partial: number[] }) {
      if (pdfMock.failDuringExtraction) throw new Error("Synthetic page extraction failure");
      const pageNumber = partial[0];
      return {
        pages: [{ num: pageNumber, text: pdfMock.pageTexts[pageNumber - 1] ?? "" }]
      };
    }

    async destroy() {
      pdfMock.destroyed = true;
    }
  }
}));

function uploadRequest(contents = "%PDF-1.7\\nsynthetic fixture") {
  const form = new FormData();
  form.set("file", new File([contents], "sample.pdf", { type: "application/pdf" }));
  return new Request("http://localhost/api/extract", { method: "POST", body: form });
}

afterEach(() => vi.useRealTimers());

beforeEach(() => {
  pdfMock.total = 1;
  pdfMock.pageTexts = ["Extracted sample text."];
  pdfMock.destroyed = false;
  pdfMock.failDuringExtraction = false;
});

describe("PDF extraction API input validation", () => {
  it("releases extraction slots after stalled multipart uploads time out", async () => {
    vi.useFakeTimers();
    const makeStalledRequest = () => {
      const stream = new ReadableStream<Uint8Array>({ pull() { /* Stalled client. */ } });
      return new Request("http://localhost/api/extract", {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=fixture" },
        body: stream,
        duplex: "half"
      } as RequestInit & { duplex: "half" });
    };
    const pending = [POST(makeStalledRequest()), POST(makeStalledRequest())];
    const busy = await POST(uploadRequest());
    expect(busy.status).toBe(503);

    await vi.advanceTimersByTimeAsync(20_001);
    const timedOut = await Promise.all(pending);
    expect(timedOut.every((response) => response.status === 408)).toBe(true);

    const recovered = await POST(uploadRequest());
    expect(recovered.status).toBe(200);
  });

  it("rejects an oversized multipart request from Content-Length before parsing it", async () => {
    const request = new Request("http://localhost/api/extract", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=test-boundary",
        "content-length": String(12 * 1024 * 1024 + 256 * 1024 + 1)
      },
      body: "--test-boundary--"
    });

    const response = await POST(request);
    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toEqual({
      error: "The upload exceeds the current size or extraction limits."
    });
    expect(pdfMock.destroyed).toBe(false);
  });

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
    const request = new Request("http://localhost/api/extract", { method: "POST", body: form });

    const response = await POST(request);
    expect(response.status).toBe(415);
    await expect(response.json()).resolves.toEqual({
      error: "The uploaded file does not have a valid PDF header."
    });
  });

  it("rejects multipart requests without a PDF file", async () => {
    const form = new FormData();
    form.set("note", "no file attached");
    const request = new Request("http://localhost/api/extract", { method: "POST", body: form });

    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it("extracts page text separately and always releases parser resources", async () => {
    pdfMock.total = 2;
    pdfMock.pageTexts = ["First page evidence.", "Second page evidence."];

    const response = await POST(uploadRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      text: "First page evidence.\n\nSecond page evidence.",
      pages: ["First page evidence.", "Second page evidence."],
      pagesWithoutText: []
    });
    expect(pdfMock.destroyed).toBe(true);
  });

  it("rejects PDFs over the page limit before extracting page text", async () => {
    pdfMock.total = 251;

    const response = await POST(uploadRequest());
    expect(response.status).toBe(413);
    expect(pdfMock.destroyed).toBe(true);
  });

  it("stops when a page exceeds the extracted-text limit", async () => {
    pdfMock.pageTexts = ["x".repeat(500_001)];

    const response = await POST(uploadRequest());
    expect(response.status).toBe(413);
    expect(pdfMock.destroyed).toBe(true);
  });

  it("rejects PDFs with no readable pages and releases parser resources", async () => {
    pdfMock.total = 0;

    const response = await POST(uploadRequest());
    expect(response.status).toBe(422);
    expect(pdfMock.destroyed).toBe(true);
  });

  it("releases parser resources when page extraction throws", async () => {
    pdfMock.failDuringExtraction = true;

    const response = await POST(uploadRequest());
    expect(response.status).toBe(422);
    expect(pdfMock.destroyed).toBe(true);
  });

  it("reports pages without selectable text while preserving other page text", async () => {
    pdfMock.total = 3;
    pdfMock.pageTexts = ["Cover page text.", "", "Final page text."];

    const response = await POST(uploadRequest());
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      text: "Cover page text.\n\nFinal page text.",
      pages: ["Cover page text.", "", "Final page text."],
      pagesWithoutText: [2]
    });
    expect(pdfMock.destroyed).toBe(true);
  });

  it("explains when a PDF has no selectable text", async () => {
    pdfMock.pageTexts = [""];

    const response = await POST(uploadRequest());
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error).toContain("local browser OCR");
    expect(body.pages).toEqual([""]);
    expect(body.pagesWithoutText).toEqual([1]);
    expect(pdfMock.destroyed).toBe(true);
  });
});
