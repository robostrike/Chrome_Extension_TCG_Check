// Turns what the user typed (or what a page reported) into structured parts.
import { fold } from "./text.js";

const CODE_GAMES = [
  ["onepiece", /^(?:OP|EB|ST|PRB)\d{2}-\d{3}$/i],
  ["gundam", /^(?:GD|ST|EB|EXB?|T)\d{2,3}-\d{3}$/i],
  ["other", /^(?:BT|EX|LM|P|FB|FS|SB)\d{1,2}-\d{2,3}$/i]
];
const FINISH = /[\s,]+\(?((?:reverse\s+)?holo(?:foil)?|(?:non[-\s]?)?foil|etched)\)?$/i;

export function isProductCode(text) {
  return CODE_GAMES.some(([, pattern]) => pattern.test(String(text || "").trim()));
}

// Finds a printed product code (OP05-119, GD06-066) inside longer text such as a page title.
export function findProductCode(text) {
  for (const word of String(text || "").split(/[\s()[\]|,]+/)) if (isProductCode(word)) return word.toUpperCase();
  return null;
}

export function parseQuery(raw, game = "any") {
  let text = String(raw || "").replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  const query = { raw: text, game, name: "", number: null, total: null, setCode: null, setName: null, finish: null };

  const bracket = text.match(/\[([^\]]+)\]/);
  if (bracket) { query.setName = bracket[1].trim(); text = text.replace(bracket[0], " ").replace(/\s+/g, " ").trim(); }

  if (game === "magic" || game === "pokemon") {
    const finish = text.match(FINISH);
    if (finish) { query.finish = finish[1].toLowerCase(); text = text.slice(0, finish.index).trim(); }
  }

  // 199/165, 6/165, TG03/TG30 only ever mean Pokémon among the supported games.
  const slash = game === "magic" ? null : text.match(/#?\b([A-Z]{0,4}\d{1,3})\s*\/\s*([A-Z]{0,4}\d{1,3})\b/i);
  if (slash) {
    query.number = slash[1].toUpperCase();
    query.total = slash[2].toUpperCase();
    if (game === "any") query.game = "pokemon";
    // TCGplayer titles read "Name - 199/165 - Set (CODE)": what follows the number is the set.
    const after = text.slice(slash.index + slash[0].length).replace(/^[\s)\-:]+/, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
    if (after && !query.setName) query.setName = after;
    query.name = cleanName(text.slice(0, slash.index) || (after && !slash.index ? after : ""));
    if (!slash.index) query.setName = bracket ? query.setName : null;
    return query;
  }

  if (game !== "pokemon") {
    // "DMU-107", "Sheoldred (DMU) 107", "Sheoldred (DMU-107)"
    const decklist = text.match(/\(([A-Z0-9]{3,5})\)\s*#?(\d{1,4}[a-z★]?)\s*$/i);
    const coded = text.match(/(?:^|[\s(])([A-Z0-9]{3,5})-(\d{1,4}[a-z★]?)\)?$/i);
    const bare = text.match(/^([A-Z0-9]{3,5})\s+(\d{1,4}[a-z★]?)$/) || null;
    const found = decklist || coded || bare;
    if (found && /[A-Z]/i.test(found[1])) {
      query.setCode = found[1].toLowerCase();
      query.number = found[2].toLowerCase().replace(/^0+(?=\d)/, "");
      query.name = cleanName(text.slice(0, found.index));
      return query;
    }
    const code = text.match(/\(([A-Z0-9]{3,5})\)\s*$/);
    if (code && /[A-Z]/.test(code[1])) {
      query.setCode = code[1].toLowerCase();
      text = text.slice(0, code.index).trim();
    }
  }

  const hash = text.match(/\s#\s?([A-Z]{0,4}\d{1,4}[a-z]?)$/i);
  if (hash) { query.number = hash[1].replace(/^0+(?=\d)/, ""); text = text.slice(0, hash.index); }
  query.name = cleanName(text);
  return query;
}

function cleanName(value) {
  return String(value || "").replace(/\s*\([^)]*\)?\s*$/, "").replace(/[\s\-:,(]+$/, "").trim();
}

// Splits "4x Name", "Name x2" and plain lines. Commas are part of many Magic names, so only lines separate cards.
export function parseReferences(text, fallback = 1) {
  return String(text || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const leading = line.match(/^(\d{1,3})\s*x\s+/i);
    const trailing = line.match(/\s+(?:x|\*)\s*(\d+)\s*$/i);
    let reference = line;
    if (trailing) reference = line.slice(0, trailing.index).trim();
    else if (leading) reference = line.slice(leading[0].length).trim();
    const quantity = Number(trailing?.[1] || leading?.[1] || fallback) || 1;
    return { reference, quantity: Math.max(1, quantity) };
  }).filter(entry => entry.reference);
}

// True when leftover words ("151", "obsidian flames", "dmu") describe this printing.
export function cardMatchesWords(card, words) {
  const haystack = ` ${fold(`${card.setName} ${card.setCode} ${card.number} ${String(card.number).replace(/^0+/, "")} ${(card.treatments || []).join(" ")} ${card.rarity || ""}`)} `;
  return words.every(word => haystack.includes(` ${fold(word)} `));
}
