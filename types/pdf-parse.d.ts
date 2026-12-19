declare module "pdf-parse" {
  type PdfPage = { getTextContent: () => Promise<{ items: Array<{ str?: string; transform?: number[] }> }> };
  type PdfOptions = {
    max?: number;
    pagerender?: (pageData: PdfPage) => Promise<string>;
  };
  type PdfResult = { text: string; numpages: number };
  function pdfParse(data: Buffer, options?: PdfOptions): Promise<PdfResult>;
  export default pdfParse;
}
