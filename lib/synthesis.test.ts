import { describe, expect, it } from "vitest";
import { buildGroundedAnswer } from "./synthesis";

describe("grounded synthesis answer", () => {
  it("builds the displayed answer only from validated claims", () => {
    const answer = buildGroundedAnswer([
      { text: "The maintenance log lists the inspection as pending." },
      { text: "No completion signature appears in the supplied record." }
    ]);

    expect(answer).toBe(
      "The maintenance log lists the inspection as pending.\n\nNo completion signature appears in the supplied record."
    );
  });

  it("ignores blank claim text", () => {
    expect(buildGroundedAnswer([{ text: "  " }, { text: "A recorded claim." }]))
      .toBe("A recorded claim.");
  });

  it("caps the visible answer length", () => {
    expect(buildGroundedAnswer([{ text: "x".repeat(9000) }])).toHaveLength(8000);
  });
});
