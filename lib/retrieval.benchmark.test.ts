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
    name: "alarm panel returned to normal status",
    question: "alarm panel returned to normal status at 19:49",
    relevantSource: "EV-001"
  },
  {
    name: "scheduled sensor inspection request",
    question: "maintenance log scheduled sensor inspection requested earlier afternoon",
    relevantSource: "EV-001"
  },
  {
    name: "witness account of the corridor alert",
    question: "witness heard short alert east corridor before evening shift handover",
    relevantSource: "EV-002"
  },
  {
    name: "contractor observed near reception",
    question: "maintenance contractor near reception desk earlier evening",
    relevantSource: "EV-002"
  },
  {
    name: "inspection status and completion signature",
    question: "sensor inspection pending at 16:10 no completion signature",
    relevantSource: "EV-003"
  },
  {
    name: "technician reception maintenance visit",
    question: "technician separate reception area maintenance visit at 18:55",
    relevantSource: "EV-003"
  },
  {
    name: "uncertain handwritten alert time",
    question: "handwritten time unclear corridor alert may read 19:40 or 19:48",
    relevantSource: "EV-004"
  },
  {
    name: "desk notes do not identify a person",
    question: "desk notes do not identify a person associated with alert",
    relevantSource: "EV-004"
  }
] as const;

const irrelevantDocuments = Array.from({ length: 120 }, (_, index) => ({
  id: `NOISE-${index + 1}`,
  title: `Routine inventory note ${index + 1}`,
  kind: "Inventory note",
  date: "16 Oct 2026",
  pages: 1,
  source: "upload" as const,
  text: `Routine inventory count ${index + 1} was recorded in the north storage room. The supply list was checked and filed for the afternoon shift.`
}));

const hardNegativeDocuments = Array.from({ length: 24 }, (_, index) => ({
  id: `DECOY-${index + 1}`,
  title: `Unrelated facilities note ${index + 1}`,
  kind: "Facilities note",
  date: "17 Oct 2026",
  pages: 1,
  source: "upload" as const,
  text: [
    "A routine inspection of the west loading bay was completed; no alarm event was recorded.",
    "The reception desk received a delivery note for replacement shelves, with no contractor access recorded.",
    "A maintenance checklist lists a scheduled inspection of the north storage room, unrelated to the east entrance.",
    "The shift handover noted a routine equipment alert from the kitchen timer, not the corridor."
  ][index % 4]
}));

const evaluationCorpus = [...demoDocuments, ...irrelevantDocuments, ...hardNegativeDocuments];

describe("synthetic retrieval evaluation", () => {
  it("keeps expected case sources in the top three across a 148-document corpus", () => {
    const reciprocalRanks = evaluationCases.map((testCase) => {
      const result = searchEvidence(testCase.question, evaluationCorpus);
      expect(result.status, testCase.name).toBe("supported");

      const rank = result.hits.findIndex((hit) => hit.document.id === testCase.relevantSource);
      expect(rank, testCase.name).toBeGreaterThanOrEqual(0);
      expect(rank, testCase.name).toBeLessThan(3);
      return 1 / (rank + 1);
    });

    const meanReciprocalRank = reciprocalRanks.reduce((sum, rank) => sum + rank, 0) / reciprocalRanks.length;
    expect(meanReciprocalRank).toBeGreaterThanOrEqual(0.75);
  });

  it("keeps unrelated inventory and domain-adjacent decoys below the strongest passages", () => {
    const result = searchEvidence("east service entrance access alarm", evaluationCorpus);
    expect(result.hits.some((hit) => hit.document.id.startsWith("NOISE-"))).toBe(false);
    expect(result.hits.slice(0, 2).some((hit) => hit.document.id.startsWith("DECOY-"))).toBe(false);
  });

  it("abstains for a query unsupported by the full synthetic corpus", () => {
    const result = searchEvidence("underwater telescope serial number", evaluationCorpus);
    expect(result.status).toBe("insufficient");
    expect(result.hits).toHaveLength(0);
  });
});
