import type { OcrPageResult } from "./browser-ocr";

export type MergedOcrPages = {
  pageTexts: string[];
  pagesWithoutText: number[];
  ocrPages: number[];
  ocrConfidence: Record<string, number>;
  text: string;
};

export function mergeOcrPageResults(
  originalPages: string[],
  results: OcrPageResult[]
): MergedOcrPages {
  const pageTexts = [...originalPages];
  const seen = new Set<number>();
  const ocrPages: number[] = [];
  const ocrConfidence: Record<string, number> = {};

  for (const result of results) {
    if (
      !Number.isInteger(result.page) ||
      result.page < 1 ||
      result.page > pageTexts.length ||
      seen.has(result.page) ||
      typeof result.text !== "string" ||
      typeof result.confidence !== "number" ||
      !Number.isFinite(result.confidence) ||
      result.confidence < 0 ||
      result.confidence > 100
    ) {
      throw new Error("OCR returned invalid or duplicate page metadata.");
    }
    seen.add(result.page);
    ocrConfidence[String(result.page)] = result.confidence;
    if (result.text.trim()) {
      pageTexts[result.page - 1] = result.text.trim();
      ocrPages.push(result.page);
    }
  }

  const pagesWithoutText = pageTexts.flatMap((pageText, index) => pageText.trim() ? [] : [index + 1]);
  return {
    pageTexts,
    pagesWithoutText,
    ocrPages,
    ocrConfidence,
    text: pageTexts.filter((pageText) => pageText.trim()).join("\n\n").trim()
  };
}
