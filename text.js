// Text helpers shared by the listing reader, matcher and card lookup.
export function plainText(value) {
  return String(value || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#0*39;|&apos;|&rsquo;/gi, "'")
    .replace(/&quot;/gi, "\"")
    .replace(/\s+/g, " ")
    .trim();
}

// Lower-case, accent-free, punctuation-free form used for every comparison.
export function fold(value) {
  return String(value || "")
    .replace(/♀/g, " f ").replace(/♂/g, " m ")
    .replace(/&/g, " ")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function containsPhrase(haystack, needle) {
  return Boolean(needle) && ` ${haystack} `.includes(` ${needle} `);
}
