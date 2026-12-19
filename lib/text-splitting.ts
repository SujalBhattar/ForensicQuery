const ABBREVIATIONS = new Set([
  "dr", "mr", "mrs", "ms", "prof", "approx", "etc", "vs", "no", "st",
  "jr", "sr", "inc", "ltd", "dept", "fig", "eq", "ref", "vol", "jan",
  "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"
]);

/**
 * Split sentences without regex lookbehind so older Safari engines can parse
 * the application. Common abbreviations are kept attached to the next word.
 */
export function splitSentences(value: string): string[] {
  const parts: string[] = [];
  let start = 0;

  for (let index = 0; index < value.length - 1; index++) {
    if (!/[.!?]/.test(value[index]) || !/\s/.test(value[index + 1])) continue;

    let next = index + 1;
    while (next < value.length && /\s/.test(value[next])) next++;
    if (next >= value.length || !/[A-Z0-9]/.test(value[next])) continue;

    const prefix = value.slice(start, index + 1).trim();
    if (/\b(?:e\.g|i\.e)\.$/i.test(prefix)) continue;
    const lastWord = prefix.match(/([A-Za-z]+)\.$/)?.[1]?.toLowerCase();
    if (lastWord && ABBREVIATIONS.has(lastWord)) continue;

    if (prefix) parts.push(prefix);
    start = next;
    index = next - 1;
  }

  const tail = value.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}
