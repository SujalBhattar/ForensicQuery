import { describe, expect, it } from "vitest";
import { buildCaseChronology } from "./chronology";
import type { EvidenceDocument } from "./types";

const document = (text: string, date = "14 Oct 2026", id = "TEST-001"): EvidenceDocument => ({
  id,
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

describe("chronology time ordering", () => {
  it("interprets AM and PM when ordering events", () => {
    const result = buildCaseChronology([
      document("The alert was recorded at 7:42 PM."),
      document("The alert was recorded at 9:05 AM.")
    ]);
    expect(result.events.map((event) => event.timeLabel)).toEqual(["9:05 AM", "7:42 PM"]);
  });


  it("sorts by an explicit event date when it differs from the source file date", () => {
    const result = buildCaseChronology([
      document("The alarm was recorded at 22:00 on 14 Oct 2026.", "15 Oct 2026", "FILED-LATER"),
      document("The alert was recorded at 23:30.", "14 Oct 2026", "FILED-EARLIER")
    ]);
    expect(result.events.map((event) => event.sourceId)).toEqual(["FILED-LATER", "FILED-EARLIER"]);
    expect(result.events[0].eventDate).toBe("14 Oct 2026");
    expect(result.events[0].sourceDate).toBe("15 Oct 2026");
  });

  it("keeps undated sources grouped instead of interleaving their clock times", () => {
    const result = buildCaseChronology([
      document("The alert was recorded at 8:00.", "Date unavailable", "A"),
      document("The alert was recorded at 7:00.", "Date unavailable", "B")
    ]);
    expect(result.events.map((event) => event.sourceId)).toEqual(["A", "B"]);
  });
});
