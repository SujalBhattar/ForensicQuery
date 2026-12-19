import { NextResponse } from "next/server";
import pdf from "pdf-parse";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf")) {
      return NextResponse.json({ error: "A PDF file is required." }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) {
      return NextResponse.json({ error: "PDFs must be 12 MB or smaller." }, { status: 413 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const pageTexts: string[] = [];
    const parsed = await pdf(buffer, {
      pagerender: async (pageData: { getTextContent: () => Promise<{ items: Array<{ str?: string; transform?: number[] }> }> }) => {
        const content = await pageData.getTextContent();
        const lines: string[] = [];
        let previousY: number | undefined;
        for (const item of content.items) {
          if (!item.str) continue;
          const y = item.transform?.[5];
          if (previousY !== undefined && y !== undefined && Math.abs(y - previousY) > 3) lines.push("\n");
          lines.push(item.str);
          previousY = y;
        }
        const pageText = lines.join(" ").replace(/ +\n/g, "\n").trim();
        pageTexts.push(pageText);
        return pageText;
      }
    });

    const text = pageTexts.join("\n\n").trim() || parsed.text?.trim() || "";
    if (!text) {
      return NextResponse.json({ error: "No selectable text was found in this PDF." }, { status: 422 });
    }
    return NextResponse.json({ text, pages: pageTexts.length ? pageTexts : [text] });
  } catch {
    return NextResponse.json({ error: "The PDF could not be read. It may be damaged or password-protected." }, { status: 422 });
  }
}
