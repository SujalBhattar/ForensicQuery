import { describe, expect, it } from "vitest";
import { hasPdfHeader } from "./pdf-validation";

describe("PDF signature validation", () => {
  it("accepts a PDF header at the start of the file", () => {
    expect(hasPdfHeader(new TextEncoder().encode("%PDF-1.7\\nbody"))).toBe(true);
  });

  it("accepts a PDF header within the first 1,024 bytes", () => {
    const bytes = new Uint8Array(1030);
    bytes.set(new TextEncoder().encode("%PDF-1.4"), 1016);
    expect(hasPdfHeader(bytes)).toBe(true);
  });

  it("rejects renamed non-PDF content", () => {
    expect(hasPdfHeader(new TextEncoder().encode("not a PDF, just text"))).toBe(false);
  });

  it("rejects a header beyond the allowed header window", () => {
    const bytes = new Uint8Array(1100);
    bytes.set(new TextEncoder().encode("%PDF-1.7"), 1024);
    expect(hasPdfHeader(bytes)).toBe(false);
  });

  it("rejects a buffer shorter than the signature", () => {
    expect(hasPdfHeader(new Uint8Array([0x25, 0x50]))).toBe(false);
  });
});
