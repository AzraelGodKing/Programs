// Fight state the server keeps beside the order, under its own key, so a DM
// save of the whole order can never bring back a spent reaction. Keyed by
// combatant id: reactions, feet moved, Shield, and the prompts.

import { cleanPromptSettings, cleanPrompts, promptsFor } from "./prompts.js";
import { sideOf, tokenOf } from "./distance.js";

const ROW = /^[A-Za-z0-9-]{1,80}$/;
const text = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const whole = (value, max) => (Number.isInteger(value) && value >= 0 ? Math.min(value, max) : 0);

function cleanHits(list) {
  return (Array.isArray(list) ? list : []).map((hit) => ({ by: text(hit?.by, 80), to: text(hit?.to, 80), what: text(hit?.what, 60), amount: whole(hit?.amount, 9999) }))
    .filter((hit) => hit.by && hit.amount > 0).slice(-40);
}

/** The fight under way: when it started, each row's hit points then, who has gone down, and creature hits that landed. */
function cleanFight(raw) {
  if (!raw || typeof raw !== "object" || !Number.isInteger(raw.at)) return null;
  const hp = {};
  for (const [id, value] of Object.entries(raw.hp || {}).slice(0, 48)) if (ROW.test(id) && Number.isInteger(value)) hp[id] = Math.max(0, Math.min(value, 99999));
  return {
    at: raw.at,
    round: whole(raw.round, 9999) || 1,
    hp,
    down: (Array.isArray(raw.down) ? raw.down : []).filter((id) => typeof id === "string" && ROW.test(id)).slice(0, 48),
    hits: cleanHits(raw.hits),
  };
}

/** The last fight's card: rounds, minutes, damage each row took, who went down, the biggest hits, and the creatures defeated. */
function cleanSummary(raw) {
  if (!raw || typeof raw !== "object" || !Number.isInteger(raw.at)) return null;
  return {
    at: raw.at,
    rounds: whole(raw.rounds, 9999),
    minutes: whole(raw.minutes, 99999),
    rows: (Array.isArray(raw.rows) ? raw.rows : []).map((item) => ({ name: text(item?.name, 80), side: item?.side === "party" ? "party" : "foe", lost: whole(item?.lost, 99999), down: item?.down === true, ...(item?.hidden === true ? { hidden: true } : {}) }))
      .filter((item) => item.name).slice(0, 48),
    hits: cleanHits(raw.hits).slice(0, 3),
    defeated: (Array.isArray(raw.defeated) ? raw.defeated : []).map((item) => ({ name: text(item?.name, 80), ref: text(item?.ref, 80) })).filter((item) => item.name).slice(0, 48),
  };
}

/** The card the table sees: no creature still hidden, and no stat block names. */
function summaryForTable(summary) {
  const secret = new Set(summary.rows.filter((row) => row.hidden).map((row) => row.name));
  return {
    ...summary,
    rows: summary.rows.filter((row) => !row.hidden),
    hits: summary.hits.filter((hit) => !secret.has(hit.by) && !secret.has(hit.to)),
    defeated: summary.defeated.filter((item) => !secret.has(item.name)).map(({ name }) => ({ name, ref: "" })),
  };
}

/** A player's roll event that was damage: "Ann rolled 14 for Rapier damage." */
function damageFromEvent(event, since) {
  if (!event || event.secret || event.at < since || !Number.isInteger(event.total) || event.total <= 0) return null;
  const what = String(event.summary || "").match(/ for (.{1,60}? damage)\b/i);
  return what ? { by: event.name, to: "", what: what[1], amount: event.total } : null;
}

/** Builds the card when a fight ends, from where it started and where it stands now. */
export function fightSummary(fight, order, { now = Date.now(), events = [], map = null } = {}) {
  const hits = [...fight.hits, ...events.map((event) => damageFromEvent(event, fight.at)).filter(Boolean)]
    .sort((a, b) => b.amount - a.amount).slice(0, 3);
  // A row already at 0 when the fight began did not go down in this one.
  const fell = (person) => (fight.hp[person.id] ?? 1) > 0 && (fight.down.includes(person.id) || person.hp <= 0);
  const rows = order.combatants.map((person) => ({
    name: person.name,
    side: sideOf(person, tokenOf(map, person)),
    lost: Math.max(0, (fight.hp[person.id] ?? person.hp) - person.hp),
    down: fell(person),
    hidden: person.hidden === true,
  }));
  const defeated = order.combatants.filter((person) => !person.seat && person.hp <= 0 && fell(person) && sideOf(person, tokenOf(map, person)) === "foe")
    .map((person) => ({ name: person.name, ref: person.ref || "" }));
  return cleanSummary({ at: now, rounds: fight.round, minutes: Math.round((now - fight.at) / 60000), rows, hits, defeated });
}

/** Conditions that take away actions and reactions (2014 rules). A row at 0 hit points counts too. */
export const INCAPACITATING = ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"];

export function incapacitated(person) {
  if (!person) return "";
  const mark = INCAPACITATING.find((item) => (person.marks || []).includes(item));
  if (mark) return mark;
  return person.hp <= 0 ? "unconscious" : "";
}

export function blankCombat() {
  return { reactions: {}, moved: {}, shield: {}, prompts: [], settings: cleanPromptSettings(), fight: null, summary: null };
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
    fight: cleanFight(source.fight),
    summary: cleanSummary(source.summary),
  };
}

/**
 * Follows a new order. Rows that are gone lose their state, and a fight that
 * is over forgets everything. When a combatant's own turn starts, its
 * reaction comes back once for that round: going Back, or a stale save that
 * steps back, never hands out a second one.
 */
export function followOrder(combatInput, order, { now = Date.now(), events = [], map = null } = {}) {
  const combat = cleanCombat(combatInput);
  if (!order.started) {
    // The fight just ended: its card stays until the next one ends.
    const summary = combat.fight ? fightSummary(combat.fight, order, { now, events, map }) : combat.summary;
    return { ...blankCombat(), settings: combat.settings, fight: null, summary };
  }
  combat.fight ||= { at: now, round: order.round, hp: {}, down: [], hits: [] };
  combat.fight.round = Math.max(combat.fight.round, order.round);
  for (const person of order.combatants) {
    if (combat.fight.hp[person.id] === undefined) combat.fight.hp[person.id] = person.hp;
    if (person.hp <= 0 && !combat.fight.down.includes(person.id)) combat.fight.down.push(person.id);
  }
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
  const summary = combat.summary && (who.role === "dm" ? combat.summary : summaryForTable(combat.summary));
  return {
    ...(summary ? { summary } : {}),
    reactions: Object.fromEntries(rows.map((person) => [person.id, reactionUsed(combat, person.id)])),
    moved: Object.fromEntries(rows.filter((person) => combat.moved[person.id]).map((person) => [person.id, combat.moved[person.id]])),
    shield: Object.fromEntries(rows.filter((person) => combat.shield[person.id]).map((person) => [person.id, true])),
    prompts: promptsFor(combat.prompts, who),
    ...(who.role === "dm" ? { settings: combat.settings } : {}),
    ...(who.role === "player" ? { quiet: combat.settings.quiet[String(who.name || "").toLowerCase()] || [] } : {}),
  };
}
