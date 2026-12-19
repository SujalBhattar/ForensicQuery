import type { EvidenceDocument } from "./types";

export type EvidenceReviewSignal = {
  id: string;
  kind: "time-variance" | "status-conflict";
  title: string;
  explanation: string;
  sources: Array<{ id: string; title: string; location: string; excerpt: string }>;
  confidence: "review";
};

export type EvidenceReviewResult = { signals: EvidenceReviewSignal[]; omittedCount: number; analysisTruncated: boolean };

type Passage = EvidenceReviewSignal["sources"][number] & { text: string; tokens: Set<string>; contextTokens: Set<string> };

const STOP = new Set(["the","and","for","that","with","from","this","was","were","are","what","when","where","who","does","did","about","into","have","has","been","reported","show","tell","please","according","record","records","document","documents","evidence","case","file","files","on","in","do","is","it","at","to","of","by","as","or","be","not","no","a","an","their","they","there","had","has"]);
const EVENT_WORDS = new Set(["alert","alarm","inspection","sensor","visit","maintenance","panel","entrance","corridor"]);
const DIRECTION_WORDS = new Set(["east","west","north","south","northeast","northwest","southeast","southwest"]);
const TIME = /\b(?:at\s+)?(\d{1,2}:\d{2})(?!\d)(?:\s*(?:or|\/)\s*(\d{1,2}:\d{2})(?!\d))?/gi;
const MAX_CANDIDATE_PAIRS = 5_000;
const MAX_BUCKET_SIZE = 200;

function validClock(value: string): boolean {
  const [hours, minutes] = value.split(":").map(Number);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

function validTimeMatch(match: RegExpMatchArray | null): match is RegExpMatchArray {
  return Boolean(match && validClock(match[1]) && (!match[2] || validClock(match[2])));
}

function words(text: string): Set<string> {
  const normalized = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  return new Set((normalized.match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((word) => word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)
    .filter((word) => word.length > 2 && !STOP.has(word)));
}

function passages(documents: EvidenceDocument[]): Passage[] {
  return documents.flatMap((doc) => {
    const pages = doc.pageTexts?.length ? doc.pageTexts : [doc.text];
    const contextTokens = words(pages.join(" "));
    return pages.flatMap((page, index) => {
      const excerpt = page.trim();
      if (!excerpt) return [];
      return [{
        id: doc.id,
        title: doc.title,
        location: doc.pageTexts?.length ? `p. ${index + 1}` : "text",
        excerpt,
        text: excerpt.toLowerCase(),
        tokens: words(excerpt),
        contextTokens
      }];
    });
  });
}

function sourcePair(a: Passage, b: Passage) {
  return [
    { id: a.id, title: a.title, location: a.location, excerpt: a.excerpt },
    { id: b.id, title: b.title, location: b.location, excerpt: b.excerpt }
  ];
}

export function detectEvidenceReviewSignals(documents: EvidenceDocument[]): EvidenceReviewResult {
  const items = passages(documents);
  const signals: EvidenceReviewSignal[] = [];

  const candidatePairs = new Set<string>();
  let analysisTruncated = false;
  const byEventToken = new Map<string, number[]>();
  const alertItems: number[] = [];

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    for (const token of item.tokens) {
      if (!EVENT_WORDS.has(token)) continue;
      const bucket = byEventToken.get(token) ?? [];
      bucket.push(index);
      byEventToken.set(token, bucket);
    }
    if (/\b(alert|alarm)\b/.test(item.text)) alertItems.push(index);
  }

  function addPairs(indices: number[]) {
    if (indices.length > MAX_BUCKET_SIZE) {
      analysisTruncated = true;
      return;
    }
    for (let left = 0; left < indices.length; left++) {
      for (let right = left + 1; right < indices.length; right++) {
        const i = indices[left];
        const j = indices[right];
        if (items[i].id === items[j].id) continue;
        candidatePairs.add(`${i}:${j}`);
        if (candidatePairs.size >= MAX_CANDIDATE_PAIRS) {
          analysisTruncated = true;
          return;
        }
      }
    }
  }

  for (const indices of byEventToken.values()) {
    addPairs(indices);
    if (candidatePairs.size >= MAX_CANDIDATE_PAIRS) break;
  }
  if (candidatePairs.size < MAX_CANDIDATE_PAIRS) addPairs(alertItems);
  else analysisTruncated = true;

  for (const key of candidatePairs) {
    const [i, j] = key.split(":").map(Number);
    const a = items[i];
    const b = items[j];
    const shared = [...a.tokens].filter((token) => b.tokens.has(token));
    const alertPair = /\b(alert|alarm)\b/.test(a.text) && /\b(alert|alarm)\b/.test(b.text);
    const sharedContext = [...a.contextTokens].some((token) =>
      b.contextTokens.has(token) && ["sensor", "inspection", "entrance", "panel", "corridor", "maintenance", "visit", "access", "security", "site"].includes(token)
    );
    const sharedEvent = sharedContext && (shared.some((token) => EVENT_WORDS.has(token)) || alertPair);

    const aTimeMatches = [...a.text.matchAll(TIME)].filter(validTimeMatch);
    const bTimeMatches = [...b.text.matchAll(TIME)].filter(validTimeMatch);
    if (sharedEvent && aTimeMatches.length > 0 && bTimeMatches.length > 0) {
      const aTimes = aTimeMatches.flatMap((match) => [match[1], match[2]].filter((time): time is string => Boolean(time)));
      const bTimes = bTimeMatches.flatMap((match) => [match[1], match[2]].filter((time): time is string => Boolean(time)));
      const differs = aTimes.some((time) => !bTimes.includes(time)) || bTimes.some((time) => !aTimes.includes(time));
      if (differs && (a.text.includes("alert") || a.text.includes("alarm")) && (b.text.includes("alert") || b.text.includes("alarm"))) {
        signals.push({
          id: `time-${a.id}-${a.location}-${b.id}-${b.location}`,
          kind: "time-variance",
          title: "Potential time discrepancy",
          explanation: "Separate records describe an alert or alarm at different or uncertain times. They may refer to related events, but the records do not establish that they are the same event.",
          sources: sourcePair(a, b),
          confidence: "review"
        });
      }
    }

    const sharedSubjectTerms = shared.filter((token) => ["inspection","sensor","entrance","maintenance"].includes(token)).length >= 2;
    const aDirections = [...a.tokens].filter((token) => DIRECTION_WORDS.has(token));
    const bDirections = [...b.tokens].filter((token) => DIRECTION_WORDS.has(token));
    const directionCompatible = aDirections.length === 0 || bDirections.length === 0 || aDirections.some((direction) => bDirections.includes(direction));
    const sameSubject = sharedSubjectTerms && directionCompatible;
    const aPending = /\b(pending|scheduled|awaiting)\b/.test(a.text);
    const bPending = /\b(pending|scheduled|awaiting)\b/.test(b.text);
    const completionPattern = /\b(completed|complete|finished|signed off)\b/;
    const negatedCompletionPattern = /\b(?:not|never)\s+(?:(?:yet|been)\s+)*(?:completed|complete|finished|signed off)\b|\bno\s+completion\b/;
    const aComplete = completionPattern.test(a.text) && !negatedCompletionPattern.test(a.text);
    const bComplete = completionPattern.test(b.text) && !negatedCompletionPattern.test(b.text);
    if (sameSubject && ((aPending && bComplete) || (bPending && aComplete))) {
      signals.push({
        id: `status-${a.id}-${a.location}-${b.id}-${b.location}`,
        kind: "status-conflict",
        title: "Conflicting inspection status",
        explanation: "One record describes the inspection as pending while another describes it as completed. Check dates, scope and original context before treating these entries as a direct conflict.",
        sources: sourcePair(a, b),
        confidence: "review"
      });
    }
  }

  const seen = new Set<string>();
  const uniqueSignals = signals.filter((signal) => {
    if (seen.has(signal.id)) return false;
    seen.add(signal.id);
    return true;
  });
  return {
    signals: uniqueSignals.slice(0, 12),
    omittedCount: Math.max(0, uniqueSignals.length - 12),
    analysisTruncated
  };
}
