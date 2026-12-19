import { describe, expect, it } from "vitest";
import { getOcrRenderScale } from "./ocr-rendering";

describe("OCR render scaling", () => {
  it("uses the normal render scale for ordinary page dimensions", () => {
    expect(getOcrRenderScale(612, 792)).toBe(1.6);
  });

  it("keeps extremely large page dimensions within the canvas cap", () => {
    const scale = getOcrRenderScale(10_000_000, 20_000_000);
    expect(Math.max(10_000_000, 20_000_000) * scale).toBeLessThanOrEqual(2_400);
  });

  it("rejects invalid page dimensions", () => {
    expect(() => getOcrRenderScale(0, 792)).toThrow("invalid dimensions");
    expect(() => getOcrRenderScale(Number.POSITIVE_INFINITY, 792)).toThrow("invalid dimensions");
    expect(() => getOcrRenderScale(612, Number.NaN)).toThrow("invalid dimensions");
  });
});
