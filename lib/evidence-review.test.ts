import { describe, expect, it } from "vitest";
import { detectEvidenceReviewSignals } from "./evidence-review";
import type { EvidenceDocument } from "./types";

function document(id: string, text: string): EvidenceDocument {
  return {
    id,
    title: `Record ${id}`,
    kind: "Log",
    date: "14 Oct 2026",
    pages: 1,
    text,
    source: "upload"
  };
}

describe("evidence review clock validation", () => {
  it("flags differing valid alert times for review", () => {
    const result = detectEvidenceReviewSignals([
      document("A", "The sensor inspection alert was recorded at 19:42 near the entrance."),
      document("B", "The sensor inspection alert was recorded at 20:05 near the entrance.")
    ]);

    expect(result.signals.some((signal) => signal.kind === "time-variance")).toBe(true);
  });

  it("does not treat impossible clock values as a time discrepancy", () => {
    const result = detectEvidenceReviewSignals([
      document("A", "The sensor inspection alert was recorded at 25:61 near the entrance."),
      document("B", "The sensor inspection alert was recorded at 20:05 near the entrance.")
    ]);

    expect(result.signals.some((signal) => signal.kind === "time-variance")).toBe(false);
  });

  it("rejects an impossible alternative time in a clock range", () => {
    const result = detectEvidenceReviewSignals([
      document("A", "The sensor inspection alert was recorded at 19:42 or 25:61 near the entrance."),
      document("B", "The sensor inspection alert was recorded at 20:05 near the entrance.")
    ]);

    expect(result.signals.some((signal) => signal.kind === "time-variance")).toBe(false);
  });
});

describe("evidence review scaling and context", () => {
  it("caps candidate-pair analysis for large repeated-token workspaces", () => {
    const documents = ["A", "B", "C"].map((id) => ({
      ...document(id, "The maintenance alert was recorded at 19:42 near the sensor entrance."),
      pages: 50,
      pageTexts: Array.from({ length: 50 }, () => "The maintenance alert was recorded at 19:42 near the sensor entrance.")
    }));
    const result = detectEvidenceReviewSignals(documents);
    expect(result.analysisTruncated).toBe(true);
    expect(result.signals.length).toBeLessThanOrEqual(12);
  });

  it("does not flag unrelated alarm contexts solely because both mention an alarm", () => {
    const result = detectEvidenceReviewSignals([
      document("A", "Alarm at 03:00 in the car park."),
      document("B", "Fire alarm test at 14:00 in building C.")
    ]);
    expect(result.signals.some((signal) => signal.kind === "time-variance")).toBe(false);
  });
});
