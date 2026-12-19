import type { EvidenceDocument, EvidenceHit, QueryResult } from "./types";

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "with", "from", "this", "was", "were", "are",
  "what", "when", "where", "who", "does", "did", "about", "into", "have",
  "has", "been", "reported", "show", "tell", "please", "according", "record",
  "records", "document", "documents", "evidence", "file", "files",
  "on", "in", "do", "is", "it", "at", "to", "of", "by", "as", "or", "be"
]);

const SILENT_E_TERMS = new Set([
  "complete", "update", "create", "delete", "operate", "activate", "validate",
  "translate", "calculate", "separate", "generate", "integrate", "associate",
  "coordinate", "indicate", "locate", "communicate", "investigate", "demonstrate",
  "participate", "annotate", "automate", "navigate", "appreciate", "negotiate",
  "initiate", "estimate", "evaluate", "eliminate", "replicate", "execute", "migrate"
]);

export function normalizeEvidenceTerm(word: string): string {
  if (word.length > 5 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 4 && word.endsWith("ses")) return word.slice(0, -2);
  // Only normalize known silent-e verb forms. A blanket "-te" rule incorrectly
  // collapsed unrelated words such as "state" into "stat".
  if (word.length > 5 && word.endsWith("ted")) {
    const stem = word.slice(0, -2);
    if (SILENT_E_TERMS.has(`${stem}e`)) return stem;
  }
  if (word.length > 4 && SILENT_E_TERMS.has(word)) return word.slice(0, -1);
  if (word.length > 5 && word.endsWith("ion")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  // Remove -es only where English plural spelling adds a syllable. For
  // words such as "states" and "cases", remove only the final plural -s.
  if (/(?:ches|shes|xes|zes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function terms(value: string): string[] {
  const normalized = value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return normalized.match(/[\p{L}\p{N}]+/gu)
    ?.filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map(normalizeEvidenceTerm) ?? [];
}

export function getEvidenceSearchTerms(value: string): string[] {
  return [...new Set(terms(value))];
}

const MAX_PASSAGE_CHARS = 1_800;
const PASSAGE_OVERLAP_CHARS = 180;

function splitLongPassage(value: string): string[] {
  const chunks: string[] = [];
  let remaining = value.trim();

  while (remaining.length > MAX_PASSAGE_CHARS) {
    let boundary = remaining.lastIndexOf(" ", MAX_PASSAGE_CHARS);
    if (boundary < MAX_PASSAGE_CHARS * 0.6) boundary = MAX_PASSAGE_CHARS;
    const chunk = remaining.slice(0, boundary).trim();
    if (/[\p{L}\p{N}]/u.test(chunk)) chunks.push(chunk);
    const nextStart = Math.max(0, boundary - PASSAGE_OVERLAP_CHARS);
    remaining = remaining.slice(nextStart).trim();
  }

  if (/[\p{L}\p{N}]/u.test(remaining)) chunks.push(remaining);
  return chunks;
}

function splitPassages(text: string): string[] {
  return text
    // Keep timestamp-led log rows independently traceable even when a text
    // export separates them with only a single newline.
    .split(/\n{2,}|(?<=\n)(?=\s*\d{1,2}:\d{2}\b)|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => /[\p{L}\p{N}]/u.test(part))
    .flatMap(splitLongPassage);
}

type Passage = {
  document: EvidenceDocument;
  excerpt: string;
  location: string;
  tokens: string[];
};

function collectPassages(documents: EvidenceDocument[]): Passage[] {
  return documents.flatMap((document) => {
    const pages = document.pageTexts?.length ? document.pageTexts : [document.text];
    return pages.flatMap((pageText, pageIndex) =>
      splitPassages(pageText).map((excerpt, index) => ({
        document,
        excerpt,
        location: document.pageTexts?.length ? `p. ${pageIndex + 1}` : `text excerpt ${index + 1}`,
        tokens: terms(excerpt)
      }))
    );
  });
}

export function searchEvidence(question: string, documents: EvidenceDocument[]): QueryResult {
  const queryTerms = [...new Set(terms(question))];
  if (!queryTerms.length || !documents.length) {
    return { question, hits: [], status: "insufficient" };
  }

  const passages = collectPassages(documents);
  if (!passages.length) return { question, hits: [], status: "insufficient" };

  const queryTermSet = new Set(queryTerms);
  const documentFrequency = new Map<string, number>(queryTerms.map((term) => [term, 0]));

  // Count each query term once per passage in a single pass. The previous
  // query-term-by-passage filter repeatedly scanned every passage token list,
  // making worst-case work grow sharply for large, user-supplied workspaces.
  const passageTerms = passages.map((passage) => new Set(passage.tokens));
  for (const uniqueTerms of passageTerms) {
    for (const term of uniqueTerms) {
      if (queryTermSet.has(term)) {
        documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
      }
    }
  }

  const weightedTerms = queryTerms.map((term) => {
    const frequency = documentFrequency.get(term) ?? 0;
    return {
      term,
      weight: Math.log(1 + (passages.length - frequency + 0.5) / (frequency + 0.5))
    };
  });
  const weightedTotal = weightedTerms.reduce((sum, item) => sum + item.weight, 0);

  const ranked: EvidenceHit[] = passages.map((passage, index) => {
    const uniqueTerms = passageTerms[index];
    const matched = [...uniqueTerms].filter((term) => queryTermSet.has(term));
    const coverage = matched.length / queryTerms.length;
    const weightedMatched = matched.reduce((sum, term) => {
      const frequency = documentFrequency.get(term) ?? 0;
      return sum + Math.log(1 + (passages.length - frequency + 0.5) / (frequency + 0.5));
    }, 0);
    const weightedCoverage = weightedTotal ? weightedMatched / weightedTotal : 0;
    const phrase = question.trim().length > 5 &&
      passage.excerpt.toLowerCase().includes(question.trim().toLowerCase());
    const score = matched.length < Math.min(2, queryTerms.length)
      ? 0
      : Math.min(1, coverage * 0.55 + weightedCoverage * 0.35 + (phrase ? 0.1 : 0));

    return {
      document: passage.document,
      excerpt: passage.excerpt,
      location: passage.location,
      score
    };
  });

  ranked.sort((a, b) => b.score - a.score);
  const selected = ranked.filter((hit) => hit.score >= 0.22).slice(0, 6);

  return {
    question,
    hits: selected,
    status: selected.length > 0 && selected[0].score >= 0.30 ? "supported" : "insufficient"
  };
}

export function buildExtractiveAnswer(hits: EvidenceHit[]): string {
  if (!hits.length) {
    return "I couldn't locate enough relevant material in the indexed records to answer this question.";
  }
  const sourceCount = new Set(hits.map((hit) => hit.document.id)).size;
  return `I found ${hits.length} relevant passage${hits.length === 1 ? "" : "s"} across ${sourceCount} source${sourceCount === 1 ? "" : "s"}. The source excerpts below are the available evidence. Read them in context; missing documentation does not establish that an event did not happen.`;
}
