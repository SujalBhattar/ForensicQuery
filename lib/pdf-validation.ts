/**
 * PDF files must contain the PDF header within the first 1,024 bytes.
 * Checking the bytes (not the filename or MIME type) rejects renamed uploads
 * before handing them to the PDF parser.
 */
export function hasPdfHeader(bytes: Uint8Array): boolean {
  const signature = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  const searchLimit = Math.min(bytes.length - signature.length + 1, 1024);
  for (let offset = 0; offset < searchLimit; offset++) {
    if (signature.every((byte, index) => bytes[offset + index] === byte)) return true;
  }
  return false;
}
