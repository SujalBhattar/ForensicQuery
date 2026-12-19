export type EvidenceDocument = {
  id: string;
  title: string;
  kind: string;
  date: string;
  pages: number;
  text: string;
  pageTexts?: string[];
  pagesWithoutText?: number[];
  ocrPages?: number[];
  ocrConfidence?: Record<string, number>;
  contentHash?: string;
  source: "demo" | "upload";
};

export type EvidenceHit = {
  document: EvidenceDocument;
  excerpt: string;
  score: number;
  location: string;
};

export type QueryResult = {
  question: string;
  hits: EvidenceHit[];
  status: "supported" | "insufficient";
};
