import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";
import { searchEvidence } from "./retrieval";

const evaluationCases = [
  {
    name: "access alarm at the east service entrance",
    question: "east service entrance access alarm",
    relevantSource: "EV-001"
  },
  {
    name: "inspection status and completion signature",
    question: "sensor inspection pending completion signature",
    relevantSource: "EV-003"
  },
  {
    name: "witness account of the corridor alert",
    question: "witness heard alert contractor reception desk",
    relevantSource: "EV-002"
  },
  {
    name: "uncertain handwritten alert time",
    question: "handwritten time unclear corridor alert 19:40 19:48",
    relevantSource: "EV-004"
  }
] as const;

const irrelevantDocuments = Array.from({ length: 24 }, (_, index) => ({
  id: `NOISE-${index + 1}`,
  title: `Routine inventory note ${index + 1}`,
  kind: "Inventory note",
  date: "16 Oct 2026",
  pages: 1,
  source: "upload" as const,
  text: `Routine inventory count ${index + 1} was recorded in the north storage room. The supply list was checked and filed for the afternoon shift.`
}));

describe("synthetic retrieval evaluation", () => {
  it("keeps the expected source in the top three across a noisy evidence set", () => {
    const documents = [...demoDocuments, ...irrelevantDocuments];
    const reciprocalRanks = evaluationCases.map((testCase) => {
      const result = searchEvidence(testCase.question, documents);
      expect(result.status, testCase.name).toBe("supported");

      const rank = result.hits.findIndex((hit) => hit.document.id === testCase.relevantSource);
      expect(rank, testCase.name).toBeGreaterThanOrEqual(0);
      expect(rank, testCase.name).toBeLessThan(3);
      return 1 / (rank + 1);
    });

    const meanReciprocalRank = reciprocalRanks.reduce((sum, rank) => sum + rank, 0) / reciprocalRanks.length;
    expect(meanReciprocalRank).toBeGreaterThanOrEqual(0.75);
  });

  it("does not return unrelated inventory notes for a case-specific query", () => {
    const result = searchEvidence("east service entrance access alarm", [...demoDocuments, ...irrelevantDocuments]);
    expect(result.hits.some((hit) => hit.document.id.startsWith("NOISE-"))).toBe(false);
  });
});
