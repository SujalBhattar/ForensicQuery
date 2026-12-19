import { describe, expect, it } from "vitest";
import { PDFParse } from "pdf-parse";

function createTextPdf(pages: string[]): Uint8Array {
  const pageObjectIds = pages.map((_, index) => 3 + index * 2);
  const fontObjectId = 3 + pages.length * 2;
  const kids = pageObjectIds.map((id) => `${id} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`
  ];

  for (let index = 0; index < pages.length; index++) {
    const pageId = pageObjectIds[index];
    const contentId = pageId + 1;
    const stream = `BT /F1 12 Tf 72 720 Td (${pages[index]}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontObjectId} 0 R >> >> /Contents ${contentId} 0 R >>`,
      `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
    );
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, "binary"));
}

describe("pdf-parse v2 integration", () => {
  it("extracts selectable text with its page number from a real PDF byte stream", async () => {
    const parser = new PDFParse({
      data: createTextPdf(["ForensicQuery integration sample"])
    });

    try {
      const info = await parser.getInfo();
      expect(info.total).toBe(1);

      const result = await parser.getText({ partial: [1], pageJoiner: "" });
      expect(result.pages).toHaveLength(1);
      expect(result.pages[0].num).toBe(1);
      expect(result.pages[0].text).toContain("ForensicQuery integration sample");
    } finally {
      await parser.destroy();
    }
  });

  it("keeps text from separate real PDF pages independently addressable", async () => {
    const parser = new PDFParse({
      data: createTextPdf(["FIRST PAGE UNIQUE FACT", "SECOND PAGE UNIQUE FACT"])
    });

    try {
      const info = await parser.getInfo();
      expect(info.total).toBe(2);

      const first = await parser.getText({ partial: [1], pageJoiner: "" });
      const second = await parser.getText({ partial: [2], pageJoiner: "" });

      expect(first.pages).toHaveLength(1);
      expect(first.pages[0].num).toBe(1);
      expect(first.pages[0].text).toContain("FIRST PAGE UNIQUE FACT");
      expect(first.pages[0].text).not.toContain("SECOND PAGE UNIQUE FACT");

      expect(second.pages).toHaveLength(1);
      expect(second.pages[0].num).toBe(2);
      expect(second.pages[0].text).toContain("SECOND PAGE UNIQUE FACT");
      expect(second.pages[0].text).not.toContain("FIRST PAGE UNIQUE FACT");
    } finally {
      await parser.destroy();
    }
  });
});
