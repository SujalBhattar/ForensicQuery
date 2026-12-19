export type EvidenceDocument = {
  id: string;
  title: string;
  kind: string;
  date: string;
  pages: number;
  text: string;
  source: "demo" | "upload";
};

export type EvidenceHit = {
  document: EvidenceDocument;
  excerpt: string;
  score: number;
  page: number;
};

export type QueryResult = {
  question: string;
  hits: EvidenceHit[];
  status: "supported" | "insufficient";
};
