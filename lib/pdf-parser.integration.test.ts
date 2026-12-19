import { describe, expect, it } from "vitest";
import { PDFParse } from "pdf-parse";

function createTextPdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`
  ];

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
      data: createTextPdf("ForensicQuery integration sample")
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
});
