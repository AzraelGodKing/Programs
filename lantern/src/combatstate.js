// Fight state the server keeps beside the order, under its own key, so a DM
// save of the whole order can never bring back a spent reaction. Keyed by
// combatant id.

/** Conditions that take away actions and reactions (2014 rules). A row at 0 hit points counts too. */
export const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];

export function incapacitated(person) {
  if (!person) return "";
  const mark = INCAPACITATING.find((item) => (person.marks || []).includes(item));
  if (mark) return mark;
  return person.hp <= 0 ? "unconscious" : "";
}

export function blankCombat() {
  return { reactions: {} };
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
  return { ...blankCombat(), reactions: cleanReactions(source.reactions) };
}

/**
 * Follows a new order. Rows that are gone lose their state, and a fight that
 * is over forgets everything. When a combatant's own turn starts, its
 * reaction comes back once for that round: going Back, or a stale save that
 * steps back, never hands out a second one.
 */
export function followOrder(combatInput, order) {
  const combat = cleanCombat(combatInput);
  if (!order.started) return blankCombat();
  const ids = new Set(order.combatants.map((person) => person.id));
  for (const id of Object.keys(combat.reactions)) if (!ids.has(id)) delete combat.reactions[id];
  const active = order.activeId;
  if (active && ids.has(active)) {
    const record = combat.reactions[active];
    if (!record || order.round > record.reset) combat.reactions[active] = { used: false, reset: order.round };
  }
  return combat;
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

/** What one viewer gets: the DM sees every row, a player their own rows, a spectator nothing. */
export function combatFor(combatInput, order, who) {
  const combat = cleanCombat(combatInput);
  if (who?.role === "dm") {
    return { reactions: Object.fromEntries(order.combatants.map((person) => [person.id, reactionUsed(combat, person.id)])) };
  }
  if (who?.role !== "player") return null;
  const name = String(who.name || "").toLowerCase();
  const mine = order.combatants.filter((person) => (person.seat || "").toLowerCase() === name);
  return { reactions: Object.fromEntries(mine.map((person) => [person.id, reactionUsed(combat, person.id)])) };
}
