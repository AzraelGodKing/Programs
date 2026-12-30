// Creature resources from stat block text: recharge abilities, uses per day,
// and Legendary Resistance. Each order row keeps its own counters, so five
// goblins from one stat block never share them. Text that mentions a limit
// but does not parse stays plain text for the DM; nothing is guessed.

const ROW_CAP = 8;

function text(value, max) {
  return typeof value === "string" ? value.split(/\s+/).filter(Boolean).join(" ").slice(0, max) : "";
}

function int(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

const RECHARGE = /\(\s*recharge\s+([1-6])(?:\s*[-\u2013\u2014]\s*6)?\s*\)/i;
const PER_DAY = /\(\s*(\d{1,2})\s*\/\s*day(?:\s+each)?\s*\)/i;
const LOOKS_LIMITED = /recharge|\/\s*day|per day|times a day/i;

/**
 * One stat block entry's limit: "Fire Breath (Recharge 5-6)" is
 * {kind: "recharge", min: 5}; "Recharge 6" is min 6; "(3/Day)" is
 * {kind: "day", max: 3}. Name first, then the text. Null when there is none.
 */
export function parseLimit(name = "", body = "") {
  for (const source of [String(name), String(body)]) {
    const recharge = source.match(RECHARGE);
    if (recharge) return { kind: "recharge", min: Number(recharge[1]) };
    const day = source.match(PER_DAY);
    if (day && Number(day[1]) > 0) return { kind: "day", max: Math.min(20, Number(day[1])) };
  }
  return null;
}

const cleanName = (name) => String(name || "").replace(/\s*\([^)]*\)\s*\.?$/, "").replace(/\.$/, "").trim();

/**
 * Every limited ability in a stat block's traits, actions, reactions and
 * legendary actions, as counters with all uses left, and the entries that
 * mention a limit but could not be read, as plain notes.
 */
export function resourcesFrom(monster) {
  const uses = [];
  const notes = [];
  const entries = ["traits", "actions", "reactions", "legendary"].flatMap((key) => (Array.isArray(monster?.[key]) ? monster[key] : []));
  for (const entry of entries) {
    if (!entry?.name) continue;
    const limit = parseLimit(entry.name, entry.text);
    const name = cleanName(entry.name);
    if (limit && name) {
      if (uses.some((use) => use.name.toLowerCase() === name.toLowerCase())) continue;
      const resist = /^legendary resistance$/i.test(name);
      uses.push(limit.kind === "recharge"
        ? { name, kind: "recharge", min: limit.min, max: 1, left: 1 }
        : { name, kind: "day", max: limit.max, left: limit.max, ...(resist ? { resist: true } : {}) });
    } else if (LOOKS_LIMITED.test(`${entry.name} ${entry.text || ""}`)) {
      notes.push(`${String(entry.name).replace(/\.$/, "")}: ${text(entry.text, 160)}`.slice(0, 200));
    }
  }
  return { uses: uses.slice(0, ROW_CAP), notes: notes.slice(0, 4) };
}

function cleanUse(raw) {
  const name = text(raw?.name, 60);
  if (!name) return null;
  if (raw.kind === "recharge") {
    const min = int(raw.min, 6, 2, 6);
    return { name, kind: "recharge", min, max: 1, left: int(raw.left, 1, 0, 1) };
  }
  if (raw.kind === "day") {
    const max = int(raw.max, 1, 1, 20);
    return { name, kind: "day", max, left: int(raw.left, max, 0, max), ...(raw.resist === true ? { resist: true } : {}) };
  }
  return null;
}

/** A row's counters, cleaned. Old rows without them get none. */
export function cleanUses(value) {
  return (Array.isArray(value) ? value : []).map(cleanUse).filter(Boolean).slice(0, ROW_CAP);
}

export function cleanUseNotes(value) {
  return (Array.isArray(value) ? value : []).map((note) => text(note, 200)).filter(Boolean).slice(0, 4);
}

/**
 * At the start of a creature's own turn, each spent recharge ability rolls a
 * d6. Changes the row in place and returns the lines for the DM's log.
 */
export function rollRecharges(person, rollD6) {
  const lines = [];
  for (const use of person?.uses || []) {
    if (use.kind !== "recharge" || use.left > 0) continue;
    const die = rollD6();
    if (die >= use.min) use.left = 1;
    lines.push(`${person.name}: ${use.name} recharge roll ${die} (needs ${use.min}${use.min < 6 ? "-6" : ""}), ${use.left ? "recharged" : "not yet"}.`);
  }
  return lines;
}

/** Spends or gives back one use by index; the DM can set any counter by hand. */
export function setUse(person, index, left) {
  const use = person?.uses?.[index];
  if (!use) return false;
  use.left = Math.max(0, Math.min(use.max, Math.floor(Number(left)) || 0));
  return true;
}

export function resistanceLeft(person) {
  const use = (person?.uses || []).find((item) => item.resist);
  return use ? use.left : 0;
}

export function useText(use) {
  if (use.kind === "recharge") return `${use.name} (Recharge ${use.min}${use.min < 6 ? "-6" : ""}): ${use.left ? "ready" : "spent"}`;
  return `${use.name}: ${use.left} of ${use.max} a day left`;
}

/** SRD creatures in the quick list have no text; these are their limited abilities, from the 2014 SRD. */
export const SRD_USES = {
  "Young red dragon": [{ name: "Fire Breath", kind: "recharge", min: 5 }],
  "Adult red dragon": [{ name: "Fire Breath", kind: "recharge", min: 5 }, { name: "Legendary Resistance", kind: "day", max: 3, resist: true }],
};
