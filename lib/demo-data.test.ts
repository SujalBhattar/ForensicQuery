import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";

describe("demo evidence integrity", () => {
  it("keeps declared page counts aligned with indexed page text", () => {
    for (const document of demoDocuments) {
      expect(Number.isInteger(document.pages)).toBe(true);
      expect(document.pages).toBeGreaterThan(0);
      expect(document.pageTexts).toBeDefined();
      expect(document.pageTexts).toHaveLength(document.pages);
    }
  });

  it("keeps each demo document's full text consistent with its page text", () => {
    for (const document of demoDocuments) {
      const pageText = document.pageTexts?.join(" ").replace(/\\s+/g, " ").trim();
      const fullText = document.text.replace(/\\s+/g, " ").trim();
      expect(pageText).toBe(fullText);
    }
  });

  it("uses unique stable IDs for every demo document", () => {
    const ids = demoDocuments.map((document) => document.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
