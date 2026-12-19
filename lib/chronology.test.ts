import { describe, expect, it } from "vitest";
import { buildCaseChronology } from "./chronology";
import type { EvidenceDocument } from "./types";

const document = (text: string, date = "14 Oct 2026"): EvidenceDocument => ({
  id: "TEST-001",
  title: "Test record",
  kind: "Log",
  date,
  pages: 1,
  text,
  source: "upload"
});

describe("case chronology", () => {
  it("keeps valid 24-hour clock times", () => {
    const result = buildCaseChronology([document("The alert was recorded at 19:42.")]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].timeLabel).toBe("19:42");
  });

  it("does not create timed events from impossible clock values", () => {
    const result = buildCaseChronology([document("The alert was recorded at 25:61.")]);
    expect(result.events).toHaveLength(0);
  });

  it("rejects an alternative-time range if either reading is impossible", () => {
    const invalidHour = buildCaseChronology([document("The handwritten time may read 19:40 or 29:48.")]);
    const invalidMinute = buildCaseChronology([document("The handwritten time may read 19:40 or 19:68.")]);

    expect(invalidHour.events).toHaveLength(0);
    expect(invalidMinute.events).toHaveLength(0);
  });

  it("preserves uncertain alternative times", () => {
    const result = buildCaseChronology([document("The handwritten time is unclear and may read 19:40 or 19:48.")]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].timeLabel).toBe("19:40 / 19:48");
    expect(result.events[0].uncertain).toBe(true);
  });
  it("does not normalize impossible or ambiguous source dates into chronology dates", () => {
    const result = buildCaseChronology([
      document("The alert was recorded at 08:15.", "2026-02-30"),
      document("The alert was recorded at 09:15.", "02/03/2026"),
      document("The alert was recorded at 19:42.", "13 Oct 2026")
    ]);

    expect(result.events.map((event) => event.timeLabel)).toEqual(["19:42", "08:15", "09:15"]);
    expect(result.events[1].sourceDate).toBe("2026-02-30");
    expect(result.events[2].sourceDate).toBe("02/03/2026");
  });

  it("places undated records after dated events without inventing a date", () => {
    const result = buildCaseChronology([
      document("The alert was recorded at 08:15.", "date unavailable"),
      document("The alert was recorded at 19:42.", "13 Oct 2026")
    ]);

    expect(result.events.map((event) => event.timeLabel)).toEqual(["19:42", "08:15"]);
    expect(result.events[1].sourceDate).toBe("date unavailable");
  });

});
