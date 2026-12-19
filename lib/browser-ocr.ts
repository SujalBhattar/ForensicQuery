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

let workerConfigured = false;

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
