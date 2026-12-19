import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";
import { buildExtractiveAnswer, searchEvidence } from "./retrieval";

describe("ForensicQuery evidence retrieval", () => {
  it("retrieves the maintenance log for the inspection completion question", () => {
    const result = searchEvidence("Was the sensor inspection completed on 14 October?", demoDocuments);
    expect(result.status).toBe("supported");
    expect(result.hits.some((hit) => hit.document.id === "EV-003")).toBe(true);
    expect(result.hits.some((hit) => hit.excerpt.includes("no completion signature"))).toBe(true);
  });

  it("retrieves records that explicitly avoid identifying a person", () => {
    const result = searchEvidence("Do the records identify who was associated with the alert?", demoDocuments);
    expect(result.status).toBe("supported");
    expect(result.hits.some((hit) => hit.document.id === "EV-004")).toBe(true);
  });

  it("abstains when the question has no evidence overlap", () => {
    const result = searchEvidence("Which spacecraft landed on Europa in 1984?", demoDocuments);
    expect(result.status).toBe("insufficient");
    expect(result.hits).toHaveLength(0);
  });

  it("keeps source locations attached to retrieved passages", () => {
    const result = searchEvidence("east service entrance alarm", demoDocuments);
    expect(result.hits[0].location).toMatch(/^p\. \d+$/);
  });

  it("does not invent a narrative in extractive fallback mode", () => {
    const result = searchEvidence("sensor inspection completed", demoDocuments);
    const answer = buildExtractiveAnswer(result.hits);
    expect(answer).toContain("source excerpt");
    expect(answer).toContain("missing documentation");
  });
});
