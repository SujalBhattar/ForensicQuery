import { createWorker } from "tesseract.js";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import { getOcrRenderScale } from "./ocr-rendering";

export type OcrProgress = {
  page: number;
  completed: number;
  total: number;
  phase: string;
};

export type OcrPageResult = {
  page: number;
  text: string;
  confidence: number;
};

const MAX_OCR_PAGES = 25;
const MAX_PDF_PAGES = 250;
const MAX_PAGE_CHARS = 500_000;
const MAX_TOTAL_CHARS = 1_500_000;

let workerConfigured = false;

export type ExtractedPdfText = {
  pages: string[];
  pagesWithoutText: number[];
  text: string;
};

/**
 * Extract selectable PDF text directly in the browser. The original PDF never
 * needs to be sent to the application server for indexing.
 */
export async function extractPdfTextInBrowser(file: File): Promise<ExtractedPdfText> {
  if (typeof window === "undefined") {
    throw new Error("PDF extraction is available only in a browser.");
  }
  if (!workerConfigured) {
    GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    workerConfigured = true;
  }

  const loadingTask = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const pdf = await loadingTask.promise;
    if (pdf.numPages < 1) throw new Error("The PDF does not contain any readable pages.");
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDFs may contain at most ${MAX_PDF_PAGES} pages.`);
    }

    const pages: string[] = [];
    let totalChars = 0;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const pageText = content.items
          .filter((item): item is typeof item & { str: string } => "str" in item)
          .map((item) => item.str)
          .join(" ")
          .replace(/[\\t ]+/g, " ")
          .trim();
        if (pageText.length > MAX_PAGE_CHARS || totalChars + pageText.length > MAX_TOTAL_CHARS) {
          throw new Error("The PDF exceeds the current extracted-text limits.");
        }
        pages.push(pageText);
        totalChars += pageText.length;
      } finally {
        page.cleanup();
      }
    }

    return {
      pages,
      pagesWithoutText: pages.flatMap((pageText, index) => pageText ? [] : [index + 1]),
      text: pages.filter(Boolean).join("\\n\\n").trim()
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * OCR runs entirely in the user's browser. PDF page images and OCR text are
 * not uploaded to the application server or an external AI provider.
 * Tesseract's worker/runtime and English language data are fetched from the
 * package's configured public asset hosts on first use.
 */
export async function recognizeScannedPdfPages(
  file: File,
  pages: number[],
  onProgress?: (progress: OcrProgress) => void
): Promise<OcrPageResult[]> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("PDF OCR is available only in a browser.");
  }
  if (pages.length === 0) return [];
  if (pages.length > MAX_OCR_PAGES) {
    throw new Error(`OCR is limited to ${MAX_OCR_PAGES} scanned pages per PDF. Split the document and try again.`);
  }

  const requestedPages = [...new Set(pages)].sort((a, b) => a - b);
  if (requestedPages.some((page) => !Number.isInteger(page) || page < 1)) {
    throw new Error("The PDF contains an invalid page reference for OCR.");
  }

  if (!workerConfigured) {
    GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
    workerConfigured = true;
  }

  const loadingTask = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  let worker: Awaited<ReturnType<typeof createWorker>> | undefined;
  try {
    const pdf = await loadingTask.promise;
    if (requestedPages.some((page) => page > pdf.numPages)) {
      throw new Error("The PDF page metadata changed during OCR. Please upload the file again.");
    }

    worker = await createWorker("eng");
    const results: OcrPageResult[] = [];

    for (let index = 0; index < requestedPages.length; index++) {
      const pageNumber = requestedPages[index];
      onProgress?.({ page: pageNumber, completed: index, total: requestedPages.length, phase: "rendering" });

      const page = await pdf.getPage(pageNumber);
      const canvas = document.createElement("canvas");
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: getOcrRenderScale(baseViewport.width, baseViewport.height)
        });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("This browser could not prepare a page image for OCR.");

        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        onProgress?.({ page: pageNumber, completed: index, total: requestedPages.length, phase: "recognizing" });

        const recognized = await worker.recognize(canvas);
        results.push({
          page: pageNumber,
          text: recognized.data.text.trim(),
          confidence: Math.max(0, Math.min(100, recognized.data.confidence))
        });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
      onProgress?.({ page: pageNumber, completed: index + 1, total: requestedPages.length, phase: "complete" });
    }

    return results;
  } finally {
    await worker?.terminate();
    await loadingTask.destroy();
  }
}
