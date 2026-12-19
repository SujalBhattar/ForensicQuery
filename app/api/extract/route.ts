import { NextResponse } from "next/server";
import { PDFParse } from "pdf-parse";
import { readBoundedBody, RequestBodyTimeoutError, RequestBodyTooLargeError } from "@/lib/request-body";
import { hasPdfHeader } from "@/lib/pdf-validation";
import { withTimeout } from "@/lib/async-timeout";

export const runtime = "nodejs";

const MAX_PDF_BYTES = 12 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_PDF_BYTES + 256 * 1024;
const MAX_PDF_PAGES = 250;
const MAX_EXTRACTED_CHARS = 1_500_000;
const MAX_PAGE_CHARS = 500_000;
const MAX_CONCURRENT_EXTRACTIONS = 2;
const EXTRACTION_TIMEOUT_MS = 60_000;
let activeExtractions = 0;

export async function POST(request: Request) {
  if (activeExtractions >= MAX_CONCURRENT_EXTRACTIONS) {
    return NextResponse.json({ error: "The PDF extraction service is busy. Please retry shortly." }, { status: 503 });
  }
  activeExtractions++;
  let extractionLimitExceeded = false;

  try {
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data;")) {
      return NextResponse.json({ error: "A multipart PDF upload is required." }, { status: 400 });
    }

    // Bound the complete multipart body before invoking the multipart parser.
    const bytes = await readBoundedBody(request, MAX_MULTIPART_BYTES);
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

    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    let parserCleanup: Promise<void> | undefined;
    const destroyParser = () => parserCleanup ??= parser.destroy();
    const pageTexts: string[] = [];
    let totalChars = 0;
    let pageCount = 0;

    try {
      const deadline = Date.now() + EXTRACTION_TIMEOUT_MS;
      const info = await withTimeout(parser.getInfo(), Math.max(1, deadline - Date.now()), destroyParser);
      pageCount = info.total;
      if (pageCount > MAX_PDF_PAGES) {
        return NextResponse.json({ error: `PDFs may contain at most ${MAX_PDF_PAGES} pages.` }, { status: 413 });
      }
      if (pageCount < 1) {
        return NextResponse.json({ error: "The PDF does not contain any readable pages." }, { status: 422 });
      }

      // Parse one page at a time so extracted text limits are checked before
      // accumulating the next page in application memory.
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
        const remainingTime = deadline - Date.now();
        if (remainingTime <= 0) throw new Error("PDF extraction timed out.");
        const parsed = await withTimeout(parser.getText({ partial: [pageNumber], pageJoiner: "" }), remainingTime, destroyParser);
        const pageText = parsed.pages.find((page) => page.num === pageNumber)?.text.trim() ?? "";

        if (pageText.length > MAX_PAGE_CHARS || totalChars + pageText.length > MAX_EXTRACTED_CHARS) {
          extractionLimitExceeded = true;
          break;
        }

        pageTexts.push(pageText);
        totalChars += pageText.length;
      }
    } finally {
      await destroyParser();
    }

    if (extractionLimitExceeded) {
      return NextResponse.json({ error: "The upload exceeds the current size or extraction limits." }, { status: 413 });
    }

    const text = pageTexts.filter((pageText) => pageText.trim()).join("\n\n").trim();
    const pagesWithoutText = pageTexts.flatMap((pageText, index) => pageText.trim() ? [] : [index + 1]);
    if (!text) {
      return NextResponse.json({
        error: "No selectable text was found in this PDF. The app can attempt local browser OCR on pages without selectable text.",
        pages: pageTexts,
        pagesWithoutText
      }, { status: 422 });
    }

    return NextResponse.json({ text, pages: pageTexts, pagesWithoutText });
  } catch (error) {
    if (error instanceof RequestBodyTimeoutError) {
      return NextResponse.json({ error: "The PDF upload took too long. Please retry." }, { status: 408 });
    }
    if (error instanceof RequestBodyTooLargeError || extractionLimitExceeded) {
      return NextResponse.json({ error: "The upload exceeds the current size or extraction limits." }, { status: 413 });
    }
    console.error("[pdf-extract] Unexpected extraction failure", error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : { error: String(error) });
    return NextResponse.json({ error: "The PDF could not be read. It may be damaged, password-protected, or malformed." }, { status: 422 });
  } finally {
    activeExtractions = Math.max(0, activeExtractions - 1);
  }
}
