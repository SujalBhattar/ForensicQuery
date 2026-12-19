import { describe, expect, it } from "vitest";
import { splitSentences } from "./text-splitting";

describe("sentence segmentation", () => {
  it("keeps common abbreviations attached to the following sentence text", () => {
    expect(splitSentences("Dr. Patel reviewed the note. Approx. 10 minutes later, the alarm stopped."))
      .toEqual(["Dr. Patel reviewed the note.", "Approx. 10 minutes later, the alarm stopped."]);
  });

  it("splits ordinary sentences and timestamp-led lines without lookbehind", () => {
    expect(splitSentences("The alarm was recorded. Review began at 09:15."))
      .toEqual(["The alarm was recorded.", "Review began at 09:15."]);
  });
});
