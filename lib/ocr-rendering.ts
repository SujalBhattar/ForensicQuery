const MAX_RENDER_DIMENSION = 2_400;
const RENDER_SCALE = 1.6;

/**
 * Keep browser OCR canvases within a predictable maximum dimension, including
 * PDFs whose page dimensions are far larger than ordinary paper sizes.
 */
export function getOcrRenderScale(width: number, height: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error("The PDF page has invalid dimensions and cannot be rendered for OCR.");
  }

  return Math.min(RENDER_SCALE, MAX_RENDER_DIMENSION / Math.max(width, height));
}
