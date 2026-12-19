import type { EvidenceDocument } from "./types";
import { splitSentences } from "./text-splitting";

export type ChronologyEvent = {
  id: string;
  sourceId: string;
  sourceTitle: string;
  sourceKind: string;
  sourceDate: string;
  eventDate: string;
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

const CLOCK_TIME = /\b(\d{1,2}):(\d{2})(?:\s*(AM|PM))?(?:\s*(?:or|\/)\s*(\d{1,2}):(\d{2})(?:\s*(AM|PM))?)?\b/gi;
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

  const iso = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]) - 1;
    const day = Number(iso[3]);
    const date = new Date(Date.UTC(year, month, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day
      ? date.getTime()
      : Number.MAX_SAFE_INTEGER;
  }

  const textual = normalized.match(/^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/);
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

function eventDateFromExcerpt(excerpt: string, sourceDate: string): string {
  const iso = excerpt.match(/\b\d{4}-\d{2}-\d{2}\b/);
  if (iso) return iso[0];
  const monthPattern = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
  const full = excerpt.match(new RegExp(`\\b\\d{1,2}\\s+(?:${monthPattern})\\s+\\d{4}\\b`, "i"));
  if (full) return full[0];
  const short = excerpt.match(new RegExp(`\\b(\\d{1,2})\\s+(${monthPattern})\\b`, "i"));
  const year = sourceDate.match(/\b\d{4}\b/)?.[0];
  return short && year ? `${short[1]} ${short[2]} ${year}` : sourceDate;
}

function minutes(value: string, meridiem?: string): number {
  let [hours, mins] = value.split(":").map(Number);
  if (meridiem) {
    hours = hours % 12;
    if (meridiem.toUpperCase() === "PM") hours += 12;
  }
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
      const sentences = splitSentences(page);
      sentences.forEach((excerpt, sentenceIndex) => {
        const location = doc.pageTexts?.length ? `p. ${pageIndex + 1}` : "text";
        const matches = [...excerpt.matchAll(CLOCK_TIME)].filter((match) => {
          const firstHour = Number(match[1]);
          const firstMinute = Number(match[2]);
          const firstMeridiem = match[3]?.toUpperCase();
          if (firstMinute > 59 || (firstMeridiem ? firstHour < 1 || firstHour > 12 : firstHour > 23)) return false;
          if (!match[4]) return true;
          const secondHour = Number(match[4]);
          const secondMinute = Number(match[5]);
          const secondMeridiem = match[6]?.toUpperCase();
          return secondMinute <= 59 && (secondMeridiem ? secondHour >= 1 && secondHour <= 12 : secondHour <= 23);
        });
        if (matches.length) {
          matches.forEach((match, timeIndex) => {
            const first = `${match[1]}:${match[2]}`;
            const firstMeridiem = match[3]?.toUpperCase();
            const second = match[4] ? `${match[4]}:${match[5]}` : undefined;
            const secondMeridiem = match[6]?.toUpperCase();
            const firstLabel = firstMeridiem ? `${first} ${firstMeridiem}` : first;
            const secondLabel = second ? `${second}${secondMeridiem ? ` ${secondMeridiem}` : ""}` : undefined;
            const label = secondLabel ? `${firstLabel} / ${secondLabel}` : firstLabel;
            const eventDate = eventDateFromExcerpt(excerpt, doc.date);
            events.push({
              id: `${doc.id}-${pageIndex}-${sentenceIndex}-${timeIndex}`,
              sourceId: doc.id,
              sourceTitle: doc.title,
              sourceKind: doc.kind,
              sourceDate: doc.date,
              eventDate,
              location,
              timeLabel: label,
              sortMinutes: minutes(first, firstMeridiem),
              sortDate: parseSourceDate(eventDate),
              uncertain: Boolean(second) || /\b(unclear|approximately|about|around|roughly|circa|estimated|estimate|possibly|maybe|illegible|uncertain)\b/i.test(excerpt),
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

  events.sort((a, b) => {
    const undated = a.sortDate === Number.MAX_SAFE_INTEGER && b.sortDate === Number.MAX_SAFE_INTEGER;
    if (undated && a.sourceId !== b.sourceId) return a.sourceId.localeCompare(b.sourceId);
    return a.sortDate - b.sortDate || a.sortMinutes - b.sortMinutes || a.sourceId.localeCompare(b.sourceId);
  });
  return { events, approximate };
}
