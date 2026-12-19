import { describe, expect, it } from "vitest";
import { mergeOcrPageResults } from "./ocr-results";

describe("OCR page result merging", () => {
  it("fills only scanned page slots and preserves original page alignment", () => {
    const merged = mergeOcrPageResults(
      ["Selectable page one.", "", "Selectable page three."],
      [{ page: 2, text: "  OCR page two.  ", confidence: 88 }]
    );

    expect(merged.pageTexts).toEqual([
      "Selectable page one.",
      "OCR page two.",
      "Selectable page three."
    ]);
    expect(merged.text).toBe("Selectable page one.\n\nOCR page two.\n\nSelectable page three.");
    expect(merged.ocrPages).toEqual([2]);
    expect(merged.pagesWithoutText).toEqual([]);
    expect(merged.ocrConfidence).toEqual({ "2": 88 });
  });

  it("keeps unreadable pages flagged when OCR returns no text", () => {
    const merged = mergeOcrPageResults(["", ""], [
      { page: 1, text: "", confidence: 12 },
      { page: 2, text: "Recognized page two.", confidence: 71 }
    ]);

    expect(merged.ocrPages).toEqual([2]);
    expect(merged.pagesWithoutText).toEqual([1]);
    expect(merged.text).toBe("Recognized page two.");
  });

  it("rejects out-of-range, duplicate, and invalid confidence results", () => {
    expect(() => mergeOcrPageResults([""], [{ page: 2, text: "bad", confidence: 90 }]))
      .toThrow("invalid or duplicate page metadata");
    expect(() => mergeOcrPageResults([""], [
      { page: 1, text: "first", confidence: 90 },
      { page: 1, text: "duplicate", confidence: 90 }
    ])).toThrow("invalid or duplicate page metadata");
    expect(() => mergeOcrPageResults([""], [{ page: 1, text: "bad", confidence: 101 }]))
      .toThrow("invalid or duplicate page metadata");
  });
});
