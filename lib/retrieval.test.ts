import { describe, expect, it } from "vitest";
import { demoDocuments } from "./demo-data";
import { buildExtractiveAnswer, getEvidenceSearchTerms, searchEvidence } from "./retrieval";
import { detectEvidenceReviewSignals } from "./evidence-review";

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

  it("bounds very long source paragraphs while retaining searchable evidence", () => {
    const document = {
      id: "LONG-1",
      title: "Long record",
      kind: "Log",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: `The sensor inspection was pending. ${"Routine administrative note. ".repeat(240)} The sensor inspection remained pending.`
    };
    const result = searchEvidence("sensor inspection pending", [document]);
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.hits.every((hit) => hit.excerpt.length <= 1_800)).toBe(true);
    expect(result.hits.some((hit) => hit.excerpt.includes("sensor inspection"))).toBe(true);
  });

  it("splits paragraphs and sentences into independently traceable passages", () => {
    const document = {
      id: "SPLIT-1",
      title: "Separated notes",
      kind: "Log",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: "The north sensor inspection remained pending. The west gate inspection was completed and signed.\n\nThe south door inspection is awaiting review."
    };
    const result = searchEvidence("inspection", [document]);
    expect(result.hits.length).toBeGreaterThanOrEqual(3);
    expect(result.hits.every((hit) => {
      const hasNorth = hit.excerpt.includes("north sensor");
      const hasWest = hit.excerpt.includes("west gate");
      const hasSouth = hit.excerpt.includes("south door");
      return Number(hasNorth) + Number(hasWest) + Number(hasSouth) <= 1;
    })).toBe(true);
  });

  it("indexes short records instead of dropping them", () => {
    const document = {
      id: "SHORT-1",
      title: "Short log",
      kind: "Log",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: "OK"
    };
    const result = searchEvidence("OK", [document]);
    expect(result.status).toBe("supported");
    expect(result.hits[0].excerpt).toBe("OK");
  });

  it("keeps timestamped log rows independently retrievable", () => {
    const document = {
      id: "LOG-1",
      title: "Timestamped log",
      kind: "Log",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: "09:14 ENTRY RECEIVED\n09:16 REVIEW QUEUED\n09:19 REVIEW COMPLETE"
    };
    const result = searchEvidence("review completed", [document]);
    expect(result.status).toBe("supported");
    expect(result.hits[0].excerpt).toContain("09:19 REVIEW COMPLETE");
    expect(result.hits[0].excerpt).not.toContain("09:14 ENTRY RECEIVED");
  });

  it("does not collapse unrelated words ending in silent e", () => {
    const document = {
      id: "STATE-1",
      title: "State record",
      kind: "Note",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: "The state report was archived."
    };
    const result = searchEvidence("stat", [document]);
    expect(result.status).toBe("insufficient");
    expect(result.hits).toHaveLength(0);
  });

  it("shares normalized searchable terms with the evidence coverage audit", () => {
    expect(getEvidenceSearchTerms("cases in the records")).toEqual(["case"]);
    expect(getEvidenceSearchTerms("OK and state")).toEqual(["ok", "state"]);
  });

  it("matches ordinary plural forms without collapsing their root words", () => {
    const document = {
      id: "PLURAL-1",
      title: "Plural terms",
      kind: "Note",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: "The states were recorded alongside several cases and boxes."
    };

    expect(searchEvidence("state", [document]).status).toBe("supported");
    expect(searchEvidence("case", [document]).status).toBe("supported");
    expect(searchEvidence("box", [document]).status).toBe("supported");
    expect(searchEvidence("stat", [document]).status).toBe("insufficient");
  });

  it("normalizes tabs and line breaks inside a passage", () => {
    const document = {
      id: "SPACE-1",
      title: "Whitespace record",
      kind: "Log",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: "The sensor\tinspection\nremained pending in the north corridor."
    };
    const result = searchEvidence("sensor inspection pending north corridor", [document]);
    expect(result.hits.length).toBeGreaterThan(0);
    expect(result.hits[0].excerpt).toBe("The sensor inspection remained pending in the north corridor.");
  });

  it("does not invent a narrative in extractive fallback mode", () => {
    const result = searchEvidence("sensor inspection completed", demoDocuments);
    const answer = buildExtractiveAnswer(result.hits);
    expect(answer).toContain("source excerpt");
    expect(answer).toContain("missing documentation");
  });
});


describe("cross-document evidence review", () => {
  it("flags differing alert times as a review prompt, not a confirmed contradiction", () => {
    const signals = detectEvidenceReviewSignals(demoDocuments).signals;
    const timeSignal = signals.find((signal) => signal.kind === "time-variance");
    expect(timeSignal).toBeDefined();
    expect(timeSignal?.confidence).toBe("review");
    expect(timeSignal?.sources.map((source) => source.id)).toContain("EV-001");
    expect(timeSignal?.sources.map((source) => source.id)).toContain("EV-004");
    expect(timeSignal?.explanation).toContain("do not establish");
  });

  it("flags opposite inspection statuses for human review", () => {
    const docs = [
      { id: "A", title: "Log A", kind: "Log", date: "14 Oct", pages: 1, source: "upload" as const, text: "The east entrance sensor inspection was listed as pending." },
      { id: "B", title: "Log B", kind: "Log", date: "14 Oct", pages: 1, source: "upload" as const, text: "The east entrance sensor inspection was completed and signed off." }
    ];
    const signals = detectEvidenceReviewSignals(docs).signals;
    expect(signals.some((signal) => signal.kind === "status-conflict")).toBe(true);
  });

  it("ignores unrelated records without creating review candidates", () => {
    const docs = Array.from({ length: 80 }, (_, index) => ({
      id: `UNRELATED-${index}`,
      title: `Unrelated note ${index}`,
      kind: "Note",
      date: "14 Oct",
      pages: 1,
      source: "upload" as const,
      text: `Routine inventory count ${index} recorded in storage room.`
    }));
    expect(detectEvidenceReviewSignals(docs).signals).toHaveLength(0);
  });

  it("reports when the evidence review display limit omits signals", () => {
    const pending = Array.from({ length: 13 }, (_, index) => ({
      id: `P-${index}`, title: `Pending log ${index}`, kind: "Log", date: "14 Oct",
      pages: 1, source: "upload" as const,
      text: "The east entrance sensor inspection was pending."
    }));
    const completed = Array.from({ length: 13 }, (_, index) => ({
      id: `C-${index}`, title: `Completed log ${index}`, kind: "Log", date: "14 Oct",
      pages: 1, source: "upload" as const,
      text: "The east entrance sensor inspection was completed and signed off."
    }));

    const result = detectEvidenceReviewSignals([...pending, ...completed]);
    expect(result.signals).toHaveLength(12);
    expect(result.omittedCount).toBeGreaterThan(0);
  });

  it("does not create review signals from a single source", () => {
    const signals = detectEvidenceReviewSignals([demoDocuments[0]]).signals;
    expect(signals).toHaveLength(0);
  });

  it("preserves separate review locations between the same two documents", () => {
    const docs = [
      {
        id: "A", title: "Log A", kind: "Log", date: "14 Oct", pages: 2, source: "upload" as const,
        text: "",
        pageTexts: [
          "The east entrance sensor inspection was pending.",
          "The west entrance sensor inspection was pending."
        ]
      },
      {
        id: "B", title: "Log B", kind: "Log", date: "14 Oct", pages: 2, source: "upload" as const,
        text: "",
        pageTexts: [
          "The east entrance sensor inspection was completed and signed off.",
          "The west entrance sensor inspection was completed and signed off."
        ]
      }
    ];
    const signals = detectEvidenceReviewSignals(docs).signals.filter((signal) => signal.kind === "status-conflict");
    expect(signals).toHaveLength(2);
    expect(new Set(signals.map((signal) => signal.id)).size).toBe(signals.length);
    expect(signals.every((signal) => new Set(signal.sources.map((source) => /east/.test(source.excerpt))).size === 1)).toBe(true);
    expect(signals.some((signal) => signal.sources.some((source) => source.location === "p. 2"))).toBe(true);
  });

  it("does not flag pending and explicitly not-completed wording as conflicting", () => {
    const docs = [
      { id: "A", title: "Log A", kind: "Log", date: "14 Oct", pages: 1, source: "upload" as const, text: "The east entrance sensor inspection was listed as pending." },
      { id: "B", title: "Log B", kind: "Log", date: "14 Oct", pages: 1, source: "upload" as const, text: "The east entrance sensor inspection was not yet completed." }
    ];
    const signals = detectEvidenceReviewSignals(docs).signals;
    expect(signals.some((signal) => signal.kind === "status-conflict")).toBe(false);
  });

  it("does not treat a missing completion signature as proof of completion", () => {
    const docs = [
      { id: "A", title: "Log A", kind: "Log", date: "14 Oct", pages: 1, source: "upload" as const, text: "The east entrance sensor inspection was pending." },
      { id: "B", title: "Log B", kind: "Log", date: "14 Oct", pages: 1, source: "upload" as const, text: "The east entrance sensor inspection has no completion signature." }
    ];
    const signals = detectEvidenceReviewSignals(docs).signals;
    expect(signals.some((signal) => signal.kind === "status-conflict")).toBe(false);
  });
});

describe("Unicode and normalized query terms", () => {
  it("filters stopwords before stemming and normalizes singular/plural forms", () => {
    const terms = getEvidenceSearchTerms("Does this show the inspections and statuses?");
    expect(terms).toEqual(["inspect", "status"]);
    expect(getEvidenceSearchTerms("status")).toEqual(["status"]);
  });

  it("retains non-Latin evidence terms and folds accents consistently", () => {
    expect(getEvidenceSearchTerms("বাংলা নথি")).toHaveLength(2);
    expect(getEvidenceSearchTerms("José Müller café")).toEqual(["jose", "muller", "cafe"]);
  });
});
