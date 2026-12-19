import { NextResponse } from "next/server";
import pdf from "pdf-parse";
import { readBoundedBody, RequestBodyTooLargeError } from "@/lib/request-body";
import { hasPdfHeader } from "@/lib/pdf-validation";

export const runtime = "nodejs";

const MAX_PDF_BYTES = 12 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_PDF_BYTES + 256 * 1024;
const MAX_PDF_PAGES = 250;
const MAX_EXTRACTED_CHARS = 1_500_000;
const MAX_PAGE_CHARS = 500_000;

export async function POST(request: Request) {
  let extractionLimitExceeded = false;

  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
      return NextResponse.json({ error: "A multipart PDF upload is required." }, { status: 400 });
    }

    // Bound the complete multipart body before invoking the multipart parser.
    const bytes = await readBoundedBody(request, MAX_MULTIPART_BYTES);
    // Copy into a standalone ArrayBuffer so the body type is compatible across TS/Node versions.
    const multipartBody = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(multipartBody).set(bytes);
    const form = await new Response(multipartBody, {
      headers: { "content-type": contentType }
    }).formData();
    const file = form.get("file");

    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf")) {
      return NextResponse.json({ error: "A PDF file is required." }, { status: 400 });
    }
    if (file.type && !["application/pdf", "application/octet-stream"].includes(file.type)) {
      return NextResponse.json({ error: "The uploaded file must be a PDF." }, { status: 400 });
    }
    if (file.size > MAX_PDF_BYTES) {
      return NextResponse.json({ error: "PDFs must be 12 MB or smaller." }, { status: 413 });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (!hasPdfHeader(buffer)) {
      return NextResponse.json({ error: "The uploaded file does not have a valid PDF header." }, { status: 415 });
    }
    const pageTexts: string[] = [];
    let totalChars = 0;
    const parsed = await pdf(buffer, {
      max: MAX_PDF_PAGES,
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
        totalChars += pageText.length;
        if (pageText.length > MAX_PAGE_CHARS || totalChars > MAX_EXTRACTED_CHARS) {
          extractionLimitExceeded = true;
          throw new Error("PDF extraction text limit exceeded.");
        }
        pageTexts.push(pageText);
        return pageText;
      }
    });

    if (parsed.numpages > MAX_PDF_PAGES) {
      return NextResponse.json({ error: `PDFs may contain at most ${MAX_PDF_PAGES} pages.` }, { status: 413 });
    }

    const text = pageTexts.join("\n\n").trim() || parsed.text?.trim() || "";
    if (text.length > MAX_EXTRACTED_CHARS) {
      return NextResponse.json({ error: "The extracted PDF text exceeds the current limit." }, { status: 413 });
    }
    if (!text) {
      return NextResponse.json({ error: "No selectable text was found in this PDF." }, { status: 422 });
    }
    return NextResponse.json({ text, pages: pageTexts.length ? pageTexts : [text] });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError || extractionLimitExceeded) {
      return NextResponse.json({ error: "The upload exceeds the current size or extraction limits." }, { status: 413 });
    }
    return NextResponse.json({ error: "The PDF could not be read. It may be damaged, password-protected, or malformed." }, { status: 422 });
  }
}
