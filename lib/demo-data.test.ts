import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";

describe("demo evidence integrity", () => {
  it("keeps declared page counts aligned with indexed page text", () => {
    for (const document of demoDocuments) {
      expect(Number.isInteger(document.pages), \`\${document.id} page count must be an integer\`).toBe(true);
      expect(document.pages, \`\${document.id} must declare at least one page\`).toBeGreaterThan(0);
      expect(document.pageTexts, \`\${document.id} must provide page-level text\`).toBeDefined();
      expect(document.pageTexts, \`\${document.id} page count must match page-level text\`).toHaveLength(document.pages);
    }
  });

  it("keeps each demo document's full text consistent with its page text", () => {
    for (const document of demoDocuments) {
      const pageText = document.pageTexts?.join(" ").replace(/\s+/g, " ").trim();
      const fullText = document.text.replace(/\s+/g, " ").trim();
      expect(pageText, \`\${document.id} full text should match its page text\`).toBe(fullText);
    }
  });

  it("uses unique stable IDs for every demo document", () => {
    const ids = demoDocuments.map((document) => document.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
