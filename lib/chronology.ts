import type { EvidenceDocument } from "./types";

export type ChronologyEvent = {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourceKind: string;
  sourceDate: string;
  location: string;
  timeLabel: string;
  sortMinutes: number;
  sortDate: number;
  uncertain: boolean;
  title: string;
  excerpt: string;
};

export type ApproximateMention = {
  id: string;
  sourceId: string;
  sourceTitle: string;
  location: string;
  excerpt: string;
};

const CLOCK_TIME = /\b(\d{1,2}):(\d{2})(?:\s*(?:or|\/)\s*(\d{1,2}:\d{2}))?\b/gi;
const TEMPORAL_CUE = /\b(earlier|shortly before|later that|evening|morning|afternoon|shift handover|overnight|before|after)\b/i;

function eventTitle(excerpt: string): string {
  if (/inspection|sensor/i.test(excerpt)) return "Inspection entry recorded";
  if (/reception|technician|maintenance visit/i.test(excerpt)) return "Maintenance entry recorded";
  if (/alarm|alert/i.test(excerpt)) return "Alert or alarm recorded";
  if (/panel|normal status/i.test(excerpt)) return "System status recorded";
  return "Timed record entry";
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
  apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
  aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9,
  october: 9, nov: 10, november: 10, dec: 11, december: 11
};

function parseSourceDate(value: string): number {
  const normalized = value.trim();
  if (!normalized || /^date unavailable$/i.test(normalized)) return Number.MAX_SAFE_INTEGER;

  const iso = normalized.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]) - 1;
    const day = Number(iso[3]);
    const date = new Date(Date.UTC(year, month, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
      ? date.getTime()
      : Number.MAX_SAFE_INTEGER;
  }

  const textual = normalized.match(/^(\\d{1,2})\\s+([A-Za-z]+)\\s+(\\d{4})$/);
  if (!textual) return Number.MAX_SAFE_INTEGER;
  const day = Number(textual[1]);
  const month = MONTHS[textual[2].toLowerCase()];
  const year = Number(textual[3]);
  if (month === undefined) return Number.MAX_SAFE_INTEGER;
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
    ? date.getTime()
    : Number.MAX_SAFE_INTEGER;
}

function minutes(value: string): number {
  const [hours, mins] = value.split(":").map(Number);
  return hours * 60 + mins;
}

export function buildCaseChronology(documents: EvidenceDocument[]): {
  events: ChronologyEvent[];
  approximate: ApproximateMention[];
} {
  const events: ChronologyEvent[] = [];
  const approximate: ApproximateMention[] = [];

  for (const doc of documents) {
    const pages = doc.pageTexts?.length ? doc.pageTexts : [doc.text];
    pages.forEach((page, pageIndex) => {
      const sentences = page.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
      sentences.forEach((excerpt, sentenceIndex) => {
        const location = doc.pageTexts?.length ? `p. ${pageIndex + 1}` : "text";
        const matches = [...excerpt.matchAll(CLOCK_TIME)].filter((match) => {
          const firstHour = Number(match[1]);
          const firstMinute = Number(match[2]);
          if (firstHour > 23 || firstMinute > 59) return false;
          if (!match[3]) return true;
          const [secondHour, secondMinute] = match[3].split(":").map(Number);
          return secondHour <= 23 && secondMinute <= 59;
        });
        if (matches.length) {
          matches.forEach((match, timeIndex) => {
            const first = `${match[1]}:${match[2]}`;
            const second = match[3];
            const label = second ? `${first} / ${second}` : first;
            events.push({
              id: `${doc.id}-${pageIndex}-${sentenceIndex}-${timeIndex}`,
              sourceId: doc.id,
              sourceTitle: doc.title,
              sourceKind: doc.kind,
              sourceDate: doc.date,
              location,
              timeLabel: label,
              sortMinutes: minutes(first),
              sortDate: parseSourceDate(doc.date),
              uncertain: Boolean(second) || /unclear|approximately/i.test(excerpt),
              title: eventTitle(excerpt),
              excerpt
            });
          });
        } else if (TEMPORAL_CUE.test(excerpt)) {
          approximate.push({
            id: `${doc.id}-${pageIndex}-${sentenceIndex}`,
            sourceId: doc.id,
            sourceTitle: doc.title,
            location,
            excerpt
          });
        }
      });
    });
  }

  events.sort((a, b) => a.sortDate - b.sortDate || a.sortMinutes - b.sortMinutes || a.sourceId.localeCompare(b.sourceId));
  return { events, approximate };
}
