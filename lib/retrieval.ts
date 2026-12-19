import type { EvidenceDocument, EvidenceHit, QueryResult } from "./types";

const STOP_WORDS = new Set(["the", "and", "for", "that", "with", "from", "this", "was", "were", "are", "what", "when", "where", "who", "does", "did", "about", "into", "have", "has", "been", "reported"]);

function terms(value: string): string[] {
  return value.toLowerCase().match(/[a-z0-9]+/g)?.filter((word) => word.length > 2 && !STOP_WORDS.has(word)) ?? [];
}

function splitPassages(text: string): string[] {
  return text
    .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z])/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function searchEvidence(question: string, documents: EvidenceDocument[]): QueryResult {
  const queryTerms = terms(question);
  if (!queryTerms.length) return { question, hits: [], status: "insufficient" };

  const hits: EvidenceHit[] = [];
  for (const document of documents) {
    const sourcePages = document.pageTexts?.length ? document.pageTexts : [document.text];
    sourcePages.forEach((sourceText, pageIndex) => {
      const passages = splitPassages(sourceText);
      passages.forEach((excerpt, index) => {
      const passageTerms = terms(excerpt);
      const unique = new Set(passageTerms);
      const matched = queryTerms.filter((term) => unique.has(term));
      const coverage = matched.length / queryTerms.length;
      const density = matched.length / Math.max(unique.size, 1);
      const phraseBoost = excerpt.toLowerCase().includes(question.toLowerCase()) ? 0.35 : 0;
      const score = coverage * 0.75 + density * 0.25 + phraseBoost;
      if (matched.length > 0) {
        hits.push({
          document,
          excerpt,
          score: Math.min(score, 1),
          location: document.pageTexts?.length ? `p. ${pageIndex + 1}` : `text excerpt ${index + 1}`
        });
      }
      });
    });
  }

  hits.sort((a, b) => b.score - a.score);
  const selected = hits.filter((hit) => hit.score >= 0.16).slice(0, 5);
  return {
    question,
    hits: selected,
    status: selected.length > 0 && selected[0].score >= 0.22 ? "supported" : "insufficient"
  };
}
