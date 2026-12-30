// Fight state the server keeps beside the order, under its own key, so a DM
// save of the whole order can never bring back a spent reaction. Keyed by
// combatant id: reactions, feet moved, Shield, and the prompts.

import { cleanPromptSettings, cleanPrompts, promptsFor } from "./prompts.js";

/** Conditions that take away actions and reactions (2014 rules). A row at 0 hit points counts too. */
export const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];

export function incapacitated(person) {
  if (!person) return "";
  const mark = INCAPACITATING.find((item) => (person.marks || []).includes(item));
  if (mark) return mark;
  return person.hp <= 0 ? "unconscious" : "";
}

export function blankCombat() {
  return { reactions: {}, moved: {}, shield: {}, prompts: [], settings: cleanPromptSettings() };
}

function cleanFlags(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, on] of Object.entries(value).slice(0, 48)) if (/^[A-Za-z0-9-]{1,80}$/.test(id) && on === true) out[id] = true;
  return out;
}

function cleanMoved(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, feet] of Object.entries(value).slice(0, 48)) {
    if (/^[A-Za-z0-9-]{1,80}$/.test(id) && Number.isInteger(feet) && feet > 0) out[id] = Math.min(feet, 9999);
  }
  return out;
}

function cleanReactions(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, raw] of Object.entries(value).slice(0, 48)) {
    if (!/^[A-Za-z0-9-]{1,80}$/.test(id) || !raw || typeof raw !== "object") continue;
    const reset = Number.isInteger(raw.reset) && raw.reset >= 0 && raw.reset <= 999 ? raw.reset : 0;
    out[id] = { used: raw.used === true, reset };
  }
  return out;
}

export function cleanCombat(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    reactions: cleanReactions(source.reactions),
    moved: cleanMoved(source.moved),
    shield: cleanFlags(source.shield),
    prompts: cleanPrompts(source.prompts),
    settings: cleanPromptSettings(source.settings),
  };
}

/**
 * Follows a new order. Rows that are gone lose their state, and a fight that
 * is over forgets everything. When a combatant's own turn starts, its
 * reaction comes back once for that round: going Back, or a stale save that
 * steps back, never hands out a second one.
 */
export function followOrder(combatInput, order) {
  const combat = cleanCombat(combatInput);
  if (!order.started) return { ...blankCombat(), settings: combat.settings };
  const ids = new Set(order.combatants.map((person) => person.id));
  for (const id of Object.keys(combat.reactions)) if (!ids.has(id)) delete combat.reactions[id];
  for (const id of Object.keys(combat.moved)) if (!ids.has(id)) delete combat.moved[id];
  for (const id of Object.keys(combat.shield)) if (!ids.has(id)) delete combat.shield[id];
  combat.prompts = combat.prompts.filter((prompt) => ids.has(prompt.row));
  const active = order.activeId;
  if (active && ids.has(active)) {
    const record = combat.reactions[active];
    if (!record || order.round > record.reset) {
      combat.reactions[active] = { used: false, reset: order.round };
      delete combat.moved[active];
      delete combat.shield[active];
    }
  }
  return combat;
}

/** The row whose own turn is starting with this order, once a round, or "". */
export function turnStarting(combatInput, order) {
  if (!order.started || !order.activeId) return "";
  const record = cleanCombat(combatInput).reactions[order.activeId];
  return !record || order.round > record.reset ? order.activeId : "";
}

export function reactionUsed(combat, id) {
  return combat.reactions[id]?.used === true;
}

/** Marks a reaction spent, or ready again when the DM says so. */
export function setReaction(combatInput, id, used) {
  const combat = cleanCombat(combatInput);
  const record = combat.reactions[id] || { used: false, reset: 0 };
  combat.reactions[id] = { ...record, used: used === true };
  return combat;
}

/** Adds walked feet to a row this turn, or sets them when the DM says so. */
export function addMoved(combatInput, id, feet, set = false) {
  const combat = cleanCombat(combatInput);
  const total = Math.max(0, Math.min(9999, Math.floor((set ? 0 : combat.moved[id] || 0) + feet)));
  if (total) combat.moved[id] = total;
  else delete combat.moved[id];
  return combat;
}

/** What one viewer gets: the DM sees every row, a player their own rows, a spectator nothing. */
export function combatFor(combatInput, order, who) {
  const combat = cleanCombat(combatInput);
  let rows = order.combatants;
  if (who?.role === "player") {
    const name = String(who.name || "").toLowerCase();
    rows = rows.filter((person) => (person.seat || "").toLowerCase() === name);
  } else if (who?.role !== "dm") return null;
  return {
    reactions: Object.fromEntries(rows.map((person) => [person.id, reactionUsed(combat, person.id)])),
    moved: Object.fromEntries(rows.filter((person) => combat.moved[person.id]).map((person) => [person.id, combat.moved[person.id]])),
    shield: Object.fromEntries(rows.filter((person) => combat.shield[person.id]).map((person) => [person.id, true])),
    prompts: promptsFor(combat.prompts, who),
    ...(who.role === "dm" ? { settings: combat.settings } : {}),
    ...(who.role === "player" ? { quiet: combat.settings.quiet[String(who.name || "").toLowerCase()] || [] } : {}),
  };
}
