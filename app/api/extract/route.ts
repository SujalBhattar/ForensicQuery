import { NextResponse } from "next/server";
import pdf from "pdf-parse";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.type !== "application/pdf") {
      return NextResponse.json({ error: "A PDF file is required." }, { status: 400 });
    }
    if (file.size > 12 * 1024 * 1024) {
      return NextResponse.json({ error: "PDFs must be 12 MB or smaller." }, { status: 413 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const parsed = await pdf(buffer);
    const text = parsed.text?.trim() ?? "";
    if (!text) {
      return NextResponse.json({ error: "No selectable text was found in this PDF." }, { status: 422 });
    }
    return NextResponse.json({ text, pages: parsed.numpages });
  } catch {
    return NextResponse.json({ error: "The PDF could not be read. It may be damaged or password-protected." }, { status: 422 });
  }
}
