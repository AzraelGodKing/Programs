// "Do you want to react?" prompts, as plain data. The server makes them when a
// trigger happens, sends each only to the seat it asks and the DM, and expires
// them lazily: a prompt past expiresAt is a "no". The DM can answer or skip any.
// Rules are 2014: opportunity attacks, the Shield spell, legendary actions.

import { distanceFeet, tokenOf } from "./distance.js";
import { incapacitated } from "./combatstate.js";
import { DM_NAME } from "./names.js";

export const PROMPT_CAP = 30;
export const PROMPT_KINDS = ["opportunity", "shield", "legendary", "resistance"];
const STATUSES = ["pending", "yes", "no", "expired", "skipped"];
const ID = /^[a-f0-9]{16}$/;
const ROW = /^[A-Za-z0-9-]{1,80}$/;

function text(value, max) {
  return typeof value === "string" ? value.split(/\s+/).filter(Boolean).join(" ").slice(0, max) : "";
}

function int(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function blankPromptSettings() {
  return { on: true, seconds: 30, quiet: {} };
}

/** Prompts a player can choose not to be asked about. */
export const QUIET_KINDS = ["opportunity", "shield"];

function cleanQuiet(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [name, kinds] of Object.entries(raw).slice(0, 12)) {
    const key = text(name, 40).toLowerCase();
    const list = (Array.isArray(kinds) ? kinds : []).filter((kind) => QUIET_KINDS.includes(kind));
    if (key && list.length) out[key] = [...new Set(list)];
  }
  return out;
}

/**
 * The DM's switches: prompts on or off, and how long a prompt waits (0 waits
 * until answered). `quiet` holds each player's own "don't ask me", by seat name.
 */
export function cleanPromptSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return { on: source.on !== false, seconds: int(source.seconds, 30, 0, 300), quiet: cleanQuiet(source.quiet) };
}

/** Whether a seat said not to be asked about this kind of prompt. */
export function quietFor(settings, seat, kind) {
  return Boolean(seat) && (settings?.quiet?.[String(seat).toLowerCase()] || []).includes(kind);
}

function cleanOption(raw) {
  const id = text(raw?.id, 20);
  const label = text(raw?.label, 120);
  if (!id || !/^[a-z0-9-]+$/.test(id) || !label) return null;
  const option = { id, label };
  const cost = int(raw.cost, 0, 0, 5);
  if (cost) option.cost = cost;
  const level = int(raw.level, 0, 0, 9);
  if (level) option.level = level;
  return option;
}

/** An attack held until a Shield answer: who swung, what it rolled, and the damage waiting. */
function cleanHeld(raw) {
  if (!raw || typeof raw !== "object") return null;
  const total = int(raw.total, null, -20, 99);
  const damage = int(raw.damage, null, 0, 9999);
  if (total == null || damage == null) return null;
  const held = { attacker: text(raw.attacker, 80), attack: text(raw.attack, 40), total, natural: int(raw.natural, 0, 0, 20), damage };
  const cover = coverBonus(raw.cover);
  if (cover) held.cover = cover;
  return held;
}

export function cleanPrompt(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (typeof raw.id !== "string" || !ID.test(raw.id) || !PROMPT_KINDS.includes(raw.kind)) return null;
  if (typeof raw.row !== "string" || !ROW.test(raw.row)) return null;
  const to = text(raw.to, 40);
  if (!to) return null;
  const options = (Array.isArray(raw.options) ? raw.options : []).map(cleanOption).filter(Boolean).slice(0, 8);
  if (!options.length) return null;
  const prompt = {
    id: raw.id,
    kind: raw.kind,
    to,
    row: raw.row,
    trigger: text(raw.trigger, 200),
    options,
    created: int(raw.created, 0, 0, Number.MAX_SAFE_INTEGER),
    expiresAt: int(raw.expiresAt, 0, 0, Number.MAX_SAFE_INTEGER),
    status: STATUSES.includes(raw.status) ? raw.status : "pending",
  };
  if (typeof raw.target === "string" && ROW.test(raw.target)) prompt.target = raw.target;
  // Where the mover stood before it left reach, so the attack is measured from there.
  if (raw.from && typeof raw.from === "object") {
    prompt.from = { x: int(raw.from.x, 0, 0, 99), y: int(raw.from.y, 0, 0, 99), elevation: int(raw.from.elevation, 0, -500, 5000) };
  }
  const held = cleanHeld(raw.held);
  if (held) prompt.held = held;
  if (raw.kind === "resistance" && raw.keep === "concentrating") prompt.keep = "concentrating";
  const answer = text(raw.answer, 20);
  if (answer) prompt.answer = answer;
  const result = text(raw.result, 200);
  if (result) prompt.result = result;
  return prompt;
}

export function cleanPrompts(value) {
  return (Array.isArray(value) ? value : []).map(cleanPrompt).filter(Boolean).slice(-PROMPT_CAP);
}

/** Keeps every pending prompt and the newest answered ones, inside the cap. */
export function trimPrompts(prompts) {
  const pending = prompts.filter((prompt) => prompt.status === "pending");
  const done = prompts.filter((prompt) => prompt.status !== "pending");
  return [...done.slice(-Math.max(0, PROMPT_CAP - pending.length)), ...pending].sort((a, b) => a.created - b.created);
}

/** Prompts past their time, still pending. The caller turns each into a "no". */
export function overdue(prompts, now) {
  return prompts.filter((prompt) => prompt.status === "pending" && prompt.expiresAt && prompt.expiresAt <= now);
}

/** Who sees a prompt: the DM sees all; a player sees only what asks their seat. */
export function promptsFor(prompts, who) {
  if (who?.role === "dm") return prompts;
  if (who?.role !== "player") return [];
  const name = String(who.name || "").toLowerCase();
  return prompts.filter((prompt) => prompt.to.toLowerCase() === name).map(({ held, ...prompt }) => prompt);
}

export function expiry(settings, now) {
  return settings.seconds ? now + settings.seconds * 1000 : 0;
}

// --- Opportunity attacks ------------------------------------------------------

const MELEE_DEFAULT = { name: "Unarmed strike", reach: 5 };

/** Melee options for a reactor: a creature's attacks with reach, or a hero's saved rolls with reach, or an unarmed strike. */
export function meleeOptions(person, macros = []) {
  if (person.seat) {
    const melee = macros.filter((macro) => macro?.reach > 0).map((macro) => ({ name: macro.label, reach: macro.reach }));
    return melee.length ? melee : [MELEE_DEFAULT];
  }
  return (person.attacks || [])
    .map((attack, index) => ({ name: attack.name, reach: attack.reach, hit: attack.hit, damage: attack.damage, index }))
    .filter((attack) => attack.reach > 0);
}

const sees = (watcher, mover) => !(watcher.marks || []).includes("blinded") && !(mover.marks || []).includes("invisible");
const sideOf = (person, token) => (person.seat || token?.kind === "pc" || token?.kind === "ally" ? "party" : "foe");

/**
 * Who may take an opportunity attack when a creature walks from one spot to
 * another: a hostile that can see it, can act, has its reaction, and had it in
 * reach before the move but not after. Disengage, teleports and forced moves
 * never provoke; the caller does not ask for those. A hidden creature does not
 * provoke a hero, who cannot know it is there.
 */
export function opportunityReactors({ order, map, moverId, from, to, used = () => false, macrosFor = () => [] }) {
  const mover = order.combatants.find((person) => person.id === moverId);
  const moverToken = map.tokens.find((token) => token.combatantId === moverId);
  if (!mover || !moverToken) return [];
  const before = { ...moverToken, ...from };
  const after = { ...moverToken, ...to };
  const out = [];
  for (const person of order.combatants) {
    if (person.id === moverId || used(person.id) || incapacitated(person) || !sees(person, mover)) continue;
    const token = tokenOf(map, person);
    if (!token || sideOf(person, token) === sideOf(mover, moverToken)) continue;
    if (person.seat && mover.hidden) continue;
    const options = meleeOptions(person, macrosFor(person));
    if (!options.length) continue;
    const reach = Math.max(...options.map((option) => option.reach));
    const was = distanceFeet(token, before, map.diagonals);
    const now = distanceFeet(token, after, map.diagonals);
    if (was <= reach && now > reach) out.push({ person, options: options.filter((option) => option.reach >= was) });
  }
  return out;
}

export function opportunityPrompt({ id, reactor, options, mover, from, now, settings }) {
  return cleanPrompt({
    id,
    kind: "opportunity",
    to: reactor.seat || DM_NAME,
    row: reactor.id,
    target: mover.id,
    from,
    trigger: `${mover.name} is leaving ${reactor.seat ? "your" : `${reactor.name}'s`} reach. Take an opportunity attack?`,
    options: options.slice(0, 6).map((option, index) => ({ id: `attack-${option.index ?? index}`, label: option.hit != null ? `${option.name} ${option.hit >= 0 ? "+" : ""}${option.hit}, ${option.damage}` : option.name })),
    created: now,
    expiresAt: expiry(settings, now),
  });
}

// --- Shield -------------------------------------------------------------------

const ORDINAL = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

/** Slot choices for Shield from a seat's shared sheet: it must know Shield and have a slot of level 1 or higher. */
export function shieldOptions(character) {
  const extras = character?.extras || {};
  const book = Array.isArray(extras.spellbook) ? extras.spellbook : [];
  if (!book.some((spell) => String(spell?.name || "").trim().toLowerCase() === "shield")) return [];
  const slots = Array.isArray(extras.slots) ? extras.slots : [];
  return slots
    .map((slot, index) => ({ level: index + 1, left: int(slot?.max, 0, 0, 9) - int(slot?.used, 0, 0, 9) }))
    .filter((slot) => slot.left > 0)
    .map((slot) => ({ id: `slot-${slot.level}`, label: `Yes, with a ${ORDINAL[slot.level]}-level slot (${slot.left} left)`, level: slot.level }));
}

/** Cover the DM chose for one attack: half is +2 AC, three-quarters +5. Anything else is none. */
export function coverBonus(value) {
  return value === 2 || value === 5 ? value : 0;
}

export function shieldPrompt({ id, target, attacker, attack, total, natural, damage, cover = 0, options, now, settings }) {
  const ac = target.ac + coverBonus(cover);
  return cleanPrompt({
    id,
    kind: "shield",
    to: target.seat,
    row: target.id,
    target: target.id,
    trigger: `${attacker.name}'s ${attack} hits you: ${total} against AC ${ac}${cover ? " with cover" : ""}, ${damage} damage. Cast Shield for +5 AC?`,
    options,
    held: { attacker: attacker.id, attack, total, natural, damage, cover },
    created: now,
    expiresAt: expiry(settings, now),
  });
}

/** Whether an attack total hits an AC by 2014 rules: a natural 20 always hits, a natural 1 always misses. */
export function attackHits(total, natural, ac) {
  if (natural === 20) return true;
  if (natural === 1) return false;
  return total >= ac;
}

/**
 * Lands an attack a Shield prompt held, against the target's AC plus any
 * bonus (5 for Shield). Changes the order in place and says what happened.
 */
export function landHeld(order, prompt, bonus = 0) {
  const target = order.combatants.find((person) => person.id === prompt.target);
  const held = prompt.held;
  if (!held || !target) return "";
  const ac = (target.ac ?? 0) + bonus + coverBonus(held.cover);
  if (!attackHits(held.total, held.natural, ac)) return `${held.attack} misses ${target.name}: ${held.total} against AC ${ac}.`;
  target.hp = Math.max(0, target.hp - held.damage);
  const concentration = (target.marks || []).includes("concentrating") ? ` Concentration: Constitution save DC ${Math.max(10, Math.floor(held.damage / 2))}.` : "";
  return `${held.attack} hits ${target.name} for ${held.damage}, now ${target.hp}/${target.maxHp}.${concentration}`;
}

// --- Legendary Resistance -----------------------------------------------------

/** After a failed save: ask the DM whether the creature uses Legendary Resistance. `refund` is the damage that success would take back. */
export function resistancePrompt({ id, person, left, save, total, refund, keep = "", now, settings }) {
  return cleanPrompt({
    id,
    kind: "resistance",
    to: DM_NAME,
    row: person.id,
    target: person.id,
    trigger: `${person.name} fails a ${save} save with ${total}. Use Legendary Resistance to succeed instead?`,
    options: [{ id: "resist", label: `Use it (${left} of the day left)` }],
    held: { attacker: "", attack: `${save} save`, total, natural: 0, damage: refund },
    keep,
    created: now,
    expiresAt: expiry(settings, now),
  });
}

// --- Legendary actions --------------------------------------------------------

/** "Wing Attack (Costs 2 Actions)" is 2; anything else is 1. */
export function legendaryCost(name = "", body = "") {
  const found = `${name} ${body}`.match(/costs?\s+(\d)\s+actions?/i);
  return found ? Number(found[1]) : 1;
}

/** Legendary options a creature can still afford. */
export function legendaryOptions(person) {
  const left = (person.legendary?.max || 0) - (person.legendary?.used || 0);
  return (person.legendText || [])
    .filter((entry) => entry.cost <= left)
    .slice(0, 6)
    .map((entry, index) => ({ id: `legend-${index}`, label: `${entry.name}${entry.cost > 1 && !/costs?\s+\d/i.test(entry.name) ? ` (costs ${entry.cost})` : ""}`, cost: entry.cost }));
}

/** At the end of another creature's turn, every creature with legendary actions left gets asked, unless it cannot act. */
export function legendaryPrompts({ order, endingId, now, settings, makeId }) {
  const prompts = [];
  for (const person of order.combatants) {
    if (!person.legendary || person.id === endingId || incapacitated(person)) continue;
    const left = person.legendary.max - person.legendary.used;
    if (left <= 0) continue;
    const options = legendaryOptions(person);
    const fallback = options.length ? options : [{ id: "legend-any", label: "Use one (from the stat block)", cost: 1 }];
    const prompt = cleanPrompt({
      id: makeId(),
      kind: "legendary",
      to: DM_NAME,
      row: person.id,
      trigger: `${person.name} can take a legendary action: ${left} of ${person.legendary.max} left.`,
      options: fallback,
      created: now,
      // No timer: it waits in the DM's bar and is replaced when the next turn ends.
      expiresAt: 0,
    });
    if (prompt) prompts.push(prompt);
  }
  return prompts;
}
