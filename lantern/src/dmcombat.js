// DM screen: monster quick-add, hidden rows, attacks, damage across rows,
// timed conditions, legendary and lair reminders, the turn timer, and Delay.

import { ABILITIES, askBonus, characterSpeed } from "./character.js";
import { BAND_TEXT, reachRangeText, targetOptions, targetText, walkSpeed } from "./distance.js";
import { applyAreaDamage, delayTurn, turnTimerText } from "./combat.js";
import { roll } from "./dice.js";
import { critDamage, concentrationDc, formulaText, parseFormula } from "./extras.js";
import { MARKS } from "./marks.js";
import { advanceTurn, cleanOrder } from "./order.js";
import { fromLibrary, monsterRows, SRD_MONSTERS } from "./monsters.js";
import { normalize } from "./store.js";
import { fetchRoom, postCombat, postMap } from "./table.js";
import { noteAfter, pushStep, stateOf, takeStep, undoPlan } from "./undo.js";
import { attackHits } from "./prompts.js";
import { DM_NAME } from "./names.js";
import { resistanceLeft, useText } from "./resources.js";
import { paintPrompt } from "./promptview.js";
import { fightXp, summaryCard } from "./fightcard.js";
import { h } from "./dom.js";

const LOG_CAP = 30;
const LOG_KEY = "lantern.dm.rolls";
const picked = new Set();
let aiming = null;
// What the DM has typed into the target picker, so a poll that repaints the rows keeps it.
let aimDraft = {};
let showHiddenHeroes = false;
let hooks = null;
let log = [];
let undoStack = [];
// True while Undo sends its own changes, so they never count as the step before it.
let undoing = false;
// Shield prompts a Multiattack waits on, by prompt id: each resolves once the hero answers or time runs out.
const waitingOn = new Map();

const d20 = () => roll({ count: 1, sides: 20 }).kept[0];
const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);

function libraryMonsters() {
  try {
    const raw = JSON.parse(localStorage.getItem("lantern.library") || "{}");
    return Array.isArray(raw.monsters) ? raw.monsters.filter((monster) => monster?.name) : [];
  } catch {
    return [];
  }
}

/** Every monster the quick-add knows: the Library first, then the short SRD list. */
export function knownMonsters() {
  const fromLib = libraryMonsters().map(fromLibrary);
  const names = new Set(fromLib.map((monster) => monster.name.toLowerCase()));
  return [...fromLib, ...SRD_MONSTERS.filter((monster) => !names.has(monster.name.toLowerCase()))];
}

// --- The DM's own roll log ----------------------------------------------------

function logKey() {
  return `${LOG_KEY}.${hooks?.code() || "none"}`;
}

function loadLog() {
  try {
    const list = JSON.parse(localStorage.getItem(logKey()) || "[]");
    log = Array.isArray(list) ? list.filter((line) => typeof line?.text === "string").slice(-LOG_CAP) : [];
  } catch {
    log = [];
  }
}

function noteRoll(text, kind = "roll") {
  log.push({ at: Date.now(), text: String(text).slice(0, 300), kind });
  log = log.slice(-LOG_CAP);
  try { localStorage.setItem(logKey(), JSON.stringify(log)); } catch { /* the log still shows on this page */ }
  paintLog();
}

function paintLog() {
  const mount = document.getElementById("dm-roll-log");
  if (!mount) return;
  mount.replaceChildren(...(log.length
    ? [...log].reverse().map((line) => h("p", { class: `dm-log-line is-${line.kind}` }, [
      h("time", {}, new Date(line.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })),
      " ",
      line.text,
    ]))
    : [h("p", { class: "empty" }, "Monster attacks, saves, and round reminders land here. Only you see them.")]));
}

// --- Rows ---------------------------------------------------------------------

function find(id) {
  return hooks.getOrder().combatants.find((person) => person.id === id);
}

function seatCharacter(person) {
  if (!person?.seat) return null;
  const player = (hooks.room()?.players || []).find((item) => item.name.toLowerCase() === person.seat.toLowerCase());
  return player ? normalize(player.snapshot).character : null;
}

/** A save or check bonus for any row: the seat's own sheet, or the monster's modifiers. */
function rowBonus(person, ability, save = true) {
  const character = seatCharacter(person);
  const label = ABILITIES.find((item) => item.id === ability)?.label;
  if (character && label) return askBonus(character, `${label} ${save ? "save" : "check"}`)?.bonus ?? 0;
  return person?.mods?.[ability] ?? 0;
}

/** The stat block a row came from: the Library first, then the SRD list. */
export function statBlock(person) {
  const name = (person?.ref || "").toLowerCase();
  if (!name) return null;
  const library = libraryMonsters().find((monster) => monster.name.toLowerCase() === name);
  if (library) return { ...fromLibrary(library), speedText: library.speed || "" };
  return SRD_MONSTERS.find((monster) => monster.name.toLowerCase() === name) || null;
}

/** Walking speed for any row: the player's sheet, or the stat block. Unknown is null. */
export function rowSpeed(person) {
  const character = seatCharacter(person);
  if (character) return characterSpeed(character);
  return walkSpeed(statBlock(person)?.speed);
}

function movementLine(person) {
  const room = hooks?.room();
  const moved = room?.combat?.moved?.[person.id] || 0;
  const speed = rowSpeed(person);
  if (!moved && hooks.getOrder().activeId !== person.id) return null;
  const over = speed != null && moved > speed;
  return h("div", { class: "combat-move" }, [
    h("span", { class: over ? "tag warn-tag" : "hint" }, speed != null ? `Moved ${moved} of ${speed} ft${over ? ", over speed" : ""}` : `Moved ${moved} ft`),
    h("input", { type: "number", min: "0", max: "999", step: "5", value: String(moved), "aria-label": `Feet ${person.name} has moved this turn`, "data-combat-moved": person.id }),
  ]);
}

/** The target picker for one attack, or a whole Multiattack: distance, reach or range, advantage, cover, and dice you can type. */
function aimPanel(person, attack, routine = null) {
  const room = hooks.room();
  const options = targetOptions({ attacker: person, attack, order: hooks.getOrder(), map: room?.map, rule: room?.map?.diagonals, hiddenHeroes: showHiddenHeroes, at: aimDraft.at });
  const intro = routine
    ? `Multiattack: ${routine.map((index) => person.attacks[index].name).join(", ")}, in turn at one target. A hero's Shield answer is waited for before the next swing. Leave the dice empty to roll here.`
    : `${attack.name}${reachRangeText(attack) ? `, ${reachRangeText(attack)}` : ""}. Leave the dice empty to roll here, or type what you rolled.`;
  return h("form", { class: "combat-aim", "data-combat-aim": person.id }, [
    h("p", { class: "hint" }, intro),
    aimDraft.at ? h("p", { class: "hint" }, "Opportunity attack: measured from where the target stood before it left reach.") : "",
    h("label", {}, ["Target", h("select", { name: "target" }, [
      h("option", { value: "" }, "No target"),
      ...options.map((option) => h("option", { value: option.id, selected: aimDraft.target === option.id ? "selected" : null }, targetText(option))),
    ])]),
    h("label", { class: "check" }, [h("input", { type: "checkbox", name: "hiddenHeroes", checked: showHiddenHeroes ? "checked" : null }), "Include hidden heroes"]),
    routine ? null : h("label", {}, ["d20", h("input", { type: "number", name: "die", min: "1", max: "20", inputmode: "numeric", placeholder: "roll", value: aimDraft.die || null })]),
    routine ? null : h("label", {}, ["Damage", h("input", { type: "number", name: "damage", min: "0", max: "999", inputmode: "numeric", placeholder: "roll", value: aimDraft.damage || null })]),
    h("label", {}, ["Cover", h("select", { name: "cover" }, [
      ["0", "None"], ["2", "Half, +2 AC"], ["5", "Three-quarters, +5 AC"], ["total", "Total, can't be targeted"],
    ].map(([value, label]) => h("option", { value, selected: (aimDraft.cover || "0") === value ? "selected" : null }, label)))]),
    h("label", {}, ["Roll with", h("select", { name: "mode" }, [
      ["auto", "What the map and conditions say"], ["normal", "Normal"], ["advantage", "Advantage"], ["disadvantage", "Disadvantage"],
    ].map(([value, label]) => h("option", { value, selected: (aimDraft.mode || "auto") === value ? "selected" : null }, label)))]),
    h("div", { class: "turn-actions" }, [
      h("button", { type: "submit", class: "btn primary" }, routine ? "Run Multiattack" : "Attack"),
      h("button", { type: "button", class: "text-btn", "data-combat-aim-cancel": "1" }, "Cancel"),
    ]),
  ]);
}

/** Extra controls on one order row for the DM. */
export function combatRowBits(person) {
  const monster = !person.seat;
  const bits = [];
  bits.push(h("div", { class: "combat-tags" }, [
    h("label", { class: "pick" }, [
      h("input", { type: "checkbox", "data-combat-pick": person.id, checked: picked.has(person.id) ? "checked" : null }),
      "Pick",
    ]),
    person.hidden ? h("span", { class: "tag hidden-tag" }, "Hidden") : null,
    h("button", { type: "button", class: "text-btn", "data-combat-hide": person.id }, person.hidden ? "Reveal" : "Hide"),
    reactionChip(person),
    h("button", { type: "button", class: "text-btn", "data-combat-delay": person.id }, "Delay"),
    ...Object.entries(person.durations || {}).map(([mark, rounds]) => h("span", { class: "tag" }, `${mark} · ${rounds} rd`)),
  ]));
  if (person.attacks?.length) {
    bits.push(h("div", { class: "combat-attacks" }, person.attacks.map((attack, index) => h("button", {
      type: "button",
      class: "btn",
      "data-combat-attack": person.id,
      "data-index": String(index),
      "aria-expanded": aiming?.id === person.id && aiming.index === index ? "true" : "false",
    }, `${attack.name} ${signed(attack.hit)} · ${attack.damage}${reachRangeText(attack) ? ` · ${reachRangeText(attack)}` : ""}`)).concat(person.multiattack?.length ? [h("button", {
      type: "button",
      class: "btn",
      "data-combat-attack": person.id,
      "data-index": "multi",
      "aria-expanded": aiming?.id === person.id && aiming.index === "multi" ? "true" : "false",
    }, `Multiattack · ${person.multiattack.map((index) => person.attacks[index]?.name).join(", ")}`)] : [])));
    if (aiming?.id === person.id && aiming.index === "multi" && person.multiattack?.length) bits.push(aimPanel(person, person.attacks[person.multiattack[0]], person.multiattack));
    else {
      const chosen = aiming?.id === person.id ? person.attacks[aiming.index] : null;
      if (chosen) bits.push(aimPanel(person, chosen));
    }
  }
  const move = movementLine(person);
  if (move) bits.push(move);
  bits.push(h("div", { class: "combat-hit" }, [
    h("input", { type: "number", min: "0", max: "999", inputmode: "numeric", "aria-label": `Damage to ${person.name}`, placeholder: "Dmg", "data-combat-amount": person.id }),
    h("button", { type: "button", class: "btn", "data-combat-damage": person.id }, "Hit"),
    h("select", { "aria-label": `Timed condition on ${person.name}`, "data-combat-mark": person.id },
      MARKS.filter((mark) => mark !== "concentrating").map((mark) => h("option", { value: mark }, mark))),
    h("input", { type: "number", min: "1", max: "100", value: "1", "aria-label": "Rounds", "data-combat-rounds": person.id }),
    h("button", { type: "button", class: "text-btn", "data-combat-timed": person.id }, "Add for rounds"),
  ]));
  if (monster) {
    const legend = person.legendary;
    bits.push(h("div", { class: "combat-legend" }, [
      h("label", {}, [
        "Legendary",
        h("input", { type: "number", min: "0", max: "5", value: String(legend?.max || 0), "data-combat-legend": person.id }),
      ]),
      ...(legend ? Array.from({ length: legend.max }, (_, index) => h("button", {
        type: "button",
        class: `pip${index < legend.used ? " is-on" : ""}`,
        "aria-label": `Legendary action ${index + 1}`,
        "aria-pressed": index < legend.used ? "true" : "false",
        "data-combat-legend-pip": person.id,
        "data-index": String(index),
      })) : []),
      h("label", { class: "check" }, [
        h("input", { type: "checkbox", "data-combat-lair": person.id, checked: person.lair ? "checked" : null }),
        "Lair",
      ]),
    ]));
    bits.push(h("div", { class: "combat-hit combat-save" }, [
      h("select", { "aria-label": `Save for ${person.name}`, "data-save-ability": person.id },
        ABILITIES.map((item) => h("option", { value: item.id, selected: item.id === "dex" ? "selected" : null }, `${item.short} save`))),
      h("input", { type: "number", min: "1", max: "40", inputmode: "numeric", placeholder: "DC", "aria-label": `Save DC for ${person.name}`, "data-save-dc": person.id }),
      h("input", { type: "number", min: "1", max: "20", inputmode: "numeric", placeholder: "d20", "aria-label": `Typed d20 for ${person.name}'s save, or empty to roll`, "data-save-die": person.id }),
      h("button", { type: "button", class: "btn", "data-combat-save": person.id }, "Save"),
    ]));
    if (person.uses?.length || person.useNotes?.length) {
      // This row's own counters. Every one can be set by hand; text that did not parse stays plain text.
      bits.push(h("div", { class: "combat-uses" }, [
        ...(person.uses || []).map((use, index) => h("label", {}, [
          useText(use),
          h("input", {
            type: "number",
            min: "0",
            max: String(use.max),
            value: String(use.left),
            "aria-label": `${use.name} uses left for ${person.name}`,
            "data-combat-use": person.id,
            "data-index": String(index),
          }),
        ])),
        ...(person.useNotes || []).map((note) => h("p", { class: "hint" }, note)),
      ]));
    }
  }
  return bits;
}

/** The server's reaction state for a row. Tapping it flips it, for the DM's override. */
function reactionChip(person) {
  const used = hooks?.room()?.combat?.reactions?.[person.id] === true;
  return h("button", {
    type: "button",
    class: "chip",
    "aria-pressed": used ? "true" : "false",
    "data-combat-reaction": person.id,
    "data-used": used ? "true" : "false",
  }, used ? "Reaction used" : "Reaction ready");
}

/** Sends one fight change to the server and takes its order back. */
async function fight(body) {
  try {
    const result = await postCombat(hooks.code(), body, hooks.token());
    if (result.order) hooks.setOrder(cleanOrder(result.order));
    const room = hooks.room();
    if (room && result.combat) room.combat = result.combat;
    stepSaved({ order: Boolean(result.order), combat: result.combat });
    hooks.refresh?.();
    return result;
  } catch (error) {
    hooks.status(error.message);
    return null;
  }
}

// --- Undo ---------------------------------------------------------------------

/** Notes how the fight stands before one of the DM's steps, so Undo can put it back. */
export function remember(label) {
  if (!hooks) return;
  const room = hooks.room();
  undoStack = pushStep(undoStack, takeStep({ label, order: hooks.getOrder(), combat: room?.combat, map: room?.map }));
  paintUndo();
}

/**
 * After one of the DM's own saves: how the newest step left things. Only the
 * parts this save carried count, so a poll that brings a player's change in
 * between is never mistaken for the step.
 */
export function stepSaved({ order = true, combat = null, map = null } = {}) {
  if (!hooks || !undoStack.length || undoing) return;
  const state = stateOf({ order: hooks.getOrder(), combat, map });
  const part = {};
  if (order) part.order = state.order;
  if (combat) Object.assign(part, { reactions: state.reactions, moved: state.moved, prompts: state.prompts });
  if (map) part.tokens = state.tokens;
  undoStack = noteAfter(undoStack, part);
}

function paintUndo() {
  const last = undoStack[undoStack.length - 1];
  for (const button of document.querySelectorAll("[data-combat-undo]")) {
    button.disabled = !last;
    button.textContent = last ? `Undo: ${last.label}` : "Nothing to undo";
  }
}

/** Puts the fight back as it stood before the last step: the order, reactions, movement, tokens, and any prompt it raised. */
async function undoLast() {
  const step = undoStack.pop();
  paintUndo();
  if (!step) return;
  undoing = true;
  try {
    await undoStep(step);
  } finally {
    undoing = false;
  }
}

async function undoStep(step) {
  // A fresh look, so a token a moment ago moved or a player's latest change is what "now" means.
  const room = await fetchRoom(hooks.code(), hooks.token()).catch(() => hooks.room());
  const plan = undoPlan(step, { order: room?.order ? cleanOrder(room.order) : hooks.getOrder(), combat: room?.combat, map: room?.map });
  try {
    for (const id of plan.skip) await postCombat(hooks.code(), { op: "skip", id }, hooks.token());
    for (const token of plan.tokens) {
      await postMap(hooks.code(), { op: "token-move", id: token.id, x: token.x, y: token.y, kind: "teleport" }, hooks.token());
      const now = (room?.map?.tokens || []).find((item) => item.id === token.id);
      if ((now?.elevation || 0) !== token.elevation) await postMap(hooks.code(), { op: "token-edit", id: token.id, elevation: token.elevation }, hooks.token());
    }
  } catch (error) {
    hooks.status(error.message);
  }
  hooks.setOrder(cleanOrder(plan.order));
  await hooks.save();
  // The order is saved first, so a reaction or a move count lands on rows that exist again.
  for (const item of plan.reactions) await fight({ op: "reaction-set", id: item.id, used: item.used });
  for (const item of plan.moved) await fight({ op: "move-set", id: item.id, feet: item.feet });
  noteRoll(`Undid: ${step.label}.`, "note");
  hooks.refresh?.();
}

/** Ticks Pick on these rows, for Damage several rows: a spell area on the map sends who is inside. */
export function pickRows(ids) {
  picked.clear();
  for (const id of ids) if (find(id)) picked.add(id);
  const count = document.getElementById("dm-area-count");
  if (count) count.textContent = picked.size ? `${picked.size} picked` : "No rows picked";
  hooks?.refresh?.();
}

// --- Actions ------------------------------------------------------------------

/**
 * Rolls, or takes the DM's own dice, for one attack. With a target it says
 * how far, whether it is in range, and whether it hits that target's AC.
 */
function rollAttack(person, attack, { target = null, option = null, typedDie = null, typedDamage = null, mode = "normal", cover = 0 } = {}) {
  const rolled = typedDie != null ? [typedDie] : mode === "normal" ? [d20()] : [d20(), d20()];
  const die = rolled.length === 1 ? rolled[0] : mode === "advantage" ? Math.max(...rolled) : Math.min(...rolled);
  const hitTotal = die + attack.hit;
  // A paralyzed or unconscious target within 5 ft takes a critical hit from any hit.
  const crit = die === 20 || (option?.autoCrit && target?.ac != null && attackHits(hitTotal, die, target.ac + cover));
  const formula = parseFormula(attack.damage);
  let damageLine = attack.damage;
  let damage = null;
  if (typedDamage != null) {
    damage = typedDamage;
    damageLine = `${typedDamage} damage`;
  } else if (formula) {
    const dice = crit ? critDamage(formula) : formula;
    const result = roll(dice);
    damage = result.total;
    damageLine = `${result.total} damage (${formulaText(dice)}${crit ? ", crit" : ""})`;
  }
  const tag = die === 20 ? " Natural 20." : die === 1 ? " Natural 1." : "";
  const dice = rolled.length > 1 ? `${rolled.join(" and ")}, ${mode}` : `${die}`;
  const notes = [option?.feet != null ? `${option.feet} ft` : "", BAND_TEXT[option?.band] || "", cover ? `${cover === 2 ? "half" : "three-quarters"} cover` : ""].filter(Boolean);
  const aim = target ? ` vs ${target.name}${notes.length ? ` (${notes.join(", ")})` : ""}` : "";
  noteRoll(`${person.name}: ${attack.name}${aim} ${hitTotal} to hit (${dice}${signed(attack.hit)}), ${damageLine}.${tag}`);
  return { die, total: hitTotal, damage, cover };
}

/**
 * Sends a rolled attack to the server, which checks it against the target's
 * AC (with Shield, if it is up). A hit on a hero who could cast Shield waits
 * for their answer; any other hit lands here, as the Hit button would.
 */
async function resolveAttack(person, attack, target, rolled) {
  if (!target) return null;
  if (target.ac == null) {
    noteRoll(`${target.name} has no AC on the order. Use Hit if it lands.`, "note");
    return null;
  }
  const result = await fight({ op: "attack", attacker: person.id, target: target.id, attack: attack.name, total: rolled.total, natural: rolled.die, damage: rolled.damage ?? 0, cover: rolled.cover || 0 });
  if (!result) return null;
  if (result.held) {
    noteRoll(`That hits AC ${result.ac}. ${target.name} can cast Shield: the damage waits for their answer.`, "note");
    return result.held;
  }
  if (!result.hits) {
    noteRoll(`Misses ${target.name}, AC ${result.ac}.`, "note");
    return;
  }
  noteRoll(`Hits ${target.name}, AC ${result.ac}.`, "note");
  if (rolled.damage) await hitRow(target.id, rolled.damage);
  return null;
}

/** Resolves once a held Shield prompt is answered or times out, so the next swing sees the new AC. */
function waitForPrompt(id) {
  return new Promise((resolve) => {
    const done = () => { waitingOn.delete(id); resolve(); };
    waitingOn.set(id, done);
    // Prompts expire on their own; this is only a backstop if the page stops hearing about it.
    setTimeout(() => { if (waitingOn.get(id) === done) done(); }, 5 * 60 * 1000);
  });
}

/** One target for a creature's whole Multiattack. Each swing measures its own reach, and a held Shield pauses the rest. */
async function runMultiattack(person, targetId, { mode: chosen, cover }) {
  const target = targetId ? find(targetId) : null;
  noteRoll(`${person.name} uses Multiattack${target ? ` on ${target.name}` : ""}.`, "note");
  for (const index of person.multiattack) {
    const attack = person.attacks[index];
    const current = find(person.id);
    if (!attack || !current) break;
    const aimed = target && find(target.id);
    if (aimed && aimed.hp <= 0) {
      noteRoll(`${aimed.name} is down. The rest of the Multiattack waits for you.`, "note");
      break;
    }
    const room = hooks.room();
    const option = aimed ? targetOptions({ attacker: current, attack, order: hooks.getOrder(), map: room?.map, rule: room?.map?.diagonals, hiddenHeroes: true }).find((item) => item.id === aimed.id) : null;
    if (option?.band === "out") noteRoll(`${aimed.name} looks out of range for ${attack.name}. Rolled anyway: you decide.`, "note");
    const mode = chosen === "auto" ? (option?.mode || "normal") : chosen;
    const rolled = rollAttack(current, attack, { target: aimed, option, mode, cover });
    const held = await resolveAttack(current, attack, aimed, rolled);
    if (held) {
      noteRoll(`Waiting for ${aimed.name}'s Shield answer before the next attack.`, "note");
      await waitForPrompt(held);
    }
  }
}

function strike(form) {
  const person = find(form.dataset.combatAim);
  const routine = aiming?.index === "multi";
  const attack = routine ? person?.attacks?.[person?.multiattack?.[0]] : person?.attacks?.[aiming?.index];
  if (!person || !attack) return;
  const room = hooks.room();
  const targetId = form.elements.target.value;
  const coverValue = form.elements.cover.value;
  if (targetId && coverValue === "total") {
    noteRoll(`${find(targetId)?.name} has total cover: it can't be targeted directly.`, "note");
    return;
  }
  const cover = Number(coverValue) || 0;
  remember(routine ? `${person.name}'s Multiattack` : `${person.name}'s ${attack.name}`);
  if (routine) {
    const chosen = form.elements.mode.value;
    aiming = null;
    aimDraft = {};
    hooks.refresh?.();
    void runMultiattack(person, targetId, { mode: chosen, cover });
    return;
  }
  const option = targetId ? targetOptions({ attacker: person, attack, order: hooks.getOrder(), map: room?.map, rule: room?.map?.diagonals, hiddenHeroes: true, at: aimDraft.at }).find((item) => item.id === targetId) : null;
  const die = Number(form.elements.die.value);
  const damage = form.elements.damage.value.trim() === "" ? null : Number(form.elements.damage.value);
  const chosen = form.elements.mode.value;
  const mode = chosen === "auto" ? (option?.mode || "normal") : chosen;
  if (option?.band === "out") noteRoll(`${find(targetId)?.name} looks out of range for ${attack.name}. Rolled anyway: you decide.`, "note");
  const target = targetId ? find(targetId) : null;
  const rolled = rollAttack(person, attack, {
    target,
    option,
    typedDie: Number.isInteger(die) && die >= 1 && die <= 20 ? die : null,
    typedDamage: Number.isInteger(damage) && damage >= 0 ? damage : null,
    mode,
    cover,
  });
  aiming = null;
  aimDraft = {};
  hooks.refresh?.();
  void resolveAttack(person, attack, target, rolled);
}

function concentrationRoll(person, taken) {
  if (!person.marks.includes("concentrating") || taken <= 0) return;
  const dc = concentrationDc(taken);
  if (person.seat) {
    noteRoll(`${person.name} is concentrating: Constitution save DC ${dc}.`, "note");
    return;
  }
  const bonus = rowBonus(person, "con");
  const die = d20();
  const total = die + bonus;
  const holds = total >= dc;
  if (!holds) person.marks = person.marks.filter((mark) => mark !== "concentrating");
  noteRoll(`${person.name} concentration, DC ${dc}: ${total} (${die}${signed(bonus)}), ${holds ? "holds" : "drops it"}.`, holds ? "roll" : "note");
  if (!holds) failedSaves.push({ id: person.id, save: "Con", total, refund: 0, keep: "concentrating" });
}

// Creature saves that failed since the last save of the order. Each one with Legendary Resistance left asks the DM.
let failedSaves = [];

async function offerResistance() {
  const queue = failedSaves;
  failedSaves = [];
  for (const failed of queue) {
    if (!resistanceLeft(find(failed.id))) continue;
    await fight({ op: "resist-offer", ...failed });
  }
}

/** One creature rolls one save: the DM's own call, with a typed d20 for physical dice. */
async function creatureSave(button) {
  const person = find(button.dataset.combatSave);
  const row = button.closest(".combat-save");
  if (!person || !row) return;
  const ability = row.querySelector("[data-save-ability]")?.value || "dex";
  const dc = Number(row.querySelector("[data-save-dc]")?.value);
  const typed = Number(row.querySelector("[data-save-die]")?.value);
  const bonus = rowBonus(person, ability);
  remember(`${person.name}'s save`);
  const die = Number.isInteger(typed) && typed >= 1 && typed <= 20 ? typed : d20();
  const total = die + bonus;
  const name = ABILITIES.find((item) => item.id === ability)?.short || ability;
  if (!Number.isInteger(dc) || dc < 1) {
    noteRoll(`${person.name}: ${name} save ${total} (${die}${signed(bonus)}).`);
    return;
  }
  const saved = total >= dc;
  noteRoll(`${person.name}: ${name} save DC ${dc}, ${total} (${die}${signed(bonus)}), ${saved ? "saves" : "fails"}.`);
  if (!saved) {
    failedSaves.push({ id: person.id, save: name, total, refund: 0 });
    await offerResistance();
  }
}

async function hitRow(id, amount) {
  const person = find(id);
  if (!person || !(amount > 0)) return;
  person.hp = Math.max(0, person.hp - amount);
  noteRoll(`${person.name} takes ${amount}, now ${person.hp}/${person.maxHp}.`, "note");
  concentrationRoll(person, amount);
  await hooks.save();
  await offerResistance();
}

async function areaDamage(form) {
  const ids = [...picked].filter((id) => find(id));
  if (!ids.length) {
    hooks.status("Tick Pick on the rows the effect hits.");
    return;
  }
  remember(`Damage to ${ids.length} ${ids.length === 1 ? "row" : "rows"}`);
  const raw = form.elements.amount.value.trim();
  const formula = parseFormula(raw);
  const amount = /^\d+$/.test(raw) ? Number(raw) : formula ? roll(formula).total : NaN;
  if (!Number.isFinite(amount)) {
    hooks.status("Damage is a number or dice, like 8d6.");
    return;
  }
  const ability = form.elements.save.value;
  const dc = Number(form.elements.dc.value);
  const { order, results } = applyAreaDamage(hooks.getOrder(), {
    ids,
    amount,
    ability,
    dc: ability && Number.isInteger(dc) && dc > 0 ? dc : null,
    onSave: form.elements.onsave.value,
    bonusFor: (person, id) => rowBonus(person, id),
    rollD20: d20,
  });
  hooks.setOrder(order);
  const saveName = ABILITIES.find((item) => item.id === ability)?.short;
  noteRoll(`${amount} damage to ${results.length} ${results.length === 1 ? "row" : "rows"}${saveName ? `, ${saveName} save DC ${dc}` : ""}.`, "note");
  for (const result of results) {
    const save = result.save ? ` ${result.save.total} (${result.save.die}${signed(result.save.bonus)}) ${result.save.saved ? "saves" : "fails"},` : "";
    noteRoll(`${result.name}:${save} takes ${result.taken}, now ${result.hp}.`);
    if (result.concentration) concentrationRoll(find(result.id), result.taken);
  }
  picked.clear();
  // A creature that failed and has Legendary Resistance left: the DM is asked, and a yes takes back the extra damage.
  const success = (amount) => (form.elements.onsave.value === "none" ? 0 : Math.floor(amount / 2));
  for (const result of results) {
    if (!result.save || result.save.saved || find(result.id)?.seat) continue;
    const refund = Math.max(0, (result.before - result.hp) - Math.min(result.before, success(amount)));
    failedSaves.push({ id: result.id, save: saveName || "", total: result.save.total, refund });
  }
  await hooks.save();
  await offerResistance();
}

/** Next and Back on the DM screen. Notes, like a lair action, land in the log. */
export function stepTurn(direction) {
  remember(direction > 0 ? "Next turn" : "Back a turn");
  const { order, notes } = advanceTurn(hooks.getOrder(), direction);
  loggedTurns.add(order.turnStartedAt);
  hooks.setOrder(order);
  for (const note of notes) noteRoll(note, "note");
  void hooks.save();
}

async function quickAdd(form) {
  const name = form.elements.monster.value.trim().toLowerCase();
  const monster = knownMonsters().find((item) => item.name.toLowerCase() === name);
  if (!monster) {
    hooks.status("Pick a monster from the list, or add it by hand below.");
    return;
  }
  const order = hooks.getOrder();
  const count = Number(form.elements.count.value) || 1;
  if (order.combatants.length + count > 24) {
    hooks.status("The order holds 24.");
    return;
  }
  remember(`Add ${monster.name}`);
  const rows = monsterRows(monster, {
    count,
    hidden: form.elements.hidden.checked,
    shared: form.elements.shared.checked,
    existing: order.combatants,
    rollD20: d20,
  });
  order.combatants.push(...rows);
  hooks.setOrder(cleanOrder(order));
  noteRoll(`Added ${rows.length} × ${monster.name}${form.elements.shared.checked && rows.length > 1 ? ` on one initiative, ${rows[0].init}` : ""}${form.elements.hidden.checked ? ", hidden" : ""}.`, "note");
  form.elements.monster.value = "";
  await hooks.save();
}

function paintMonsterList() {
  const list = document.getElementById("monster-options");
  if (!list) return;
  list.replaceChildren(...knownMonsters().map((monster) => h("option", { value: monster.name }, `CR ${monster.cr} · AC ${monster.ac} · HP ${monster.hp}`)));
}

function paintTimer() {
  const line = document.getElementById("dm-turn-timer");
  if (line) line.textContent = turnTimerText(hooks.getOrder());
  const select = document.getElementById("dm-turn-limit");
  if (select && document.activeElement !== select) select.value = String(hooks.getOrder().turnLimit || 0);
}

async function onClick(event) {
  const target = event.target;
  const hide = target.closest("[data-combat-hide]");
  if (hide) {
    const person = find(hide.dataset.combatHide);
    if (!person) return;
    const hidden = !person.hidden;
    remember(`${hidden ? "Hide" : "Reveal"} ${person.name}`);
    if (await fight({ op: "hide", id: person.id, hidden })) {
      noteRoll(`${person.name} is ${hidden ? "hidden" : "revealed"}, on the order and the map.`, "note");
    }
    return;
  }
  const saveButton = target.closest("[data-combat-save]");
  if (saveButton) {
    await creatureSave(saveButton);
    return;
  }
  const answer = target.closest("[data-prompt-answer]");
  if (answer) {
    const prompt = (hooks.room()?.combat?.prompts || []).find((item) => item.id === answer.dataset.promptAnswer);
    if (prompt) await answerPrompt(prompt, answer.dataset.option);
    return;
  }
  const skip = target.closest("[data-prompt-skip]");
  if (skip) {
    const prompt = (hooks.room()?.combat?.prompts || []).find((item) => item.id === skip.dataset.promptSkip);
    if (prompt) await answerPrompt(prompt, "no", "skip");
    return;
  }
  const reaction = target.closest("[data-combat-reaction]");
  if (reaction) {
    remember(`${find(reaction.dataset.combatReaction)?.name || "A row"}'s reaction`);
    await fight({ op: "reaction-set", id: reaction.dataset.combatReaction, used: reaction.dataset.used !== "true" });
    return;
  }
  const delay = target.closest("[data-combat-delay]");
  if (delay) {
    const before = hooks.getOrder();
    const after = delayTurn(before, delay.dataset.combatDelay);
    if (after.combatants.every((person, index) => person.order === before.combatants[index]?.order && person.init === before.combatants[index]?.init)) {
      hooks.status("That row is already last in the round.");
      return;
    }
    remember(`${find(delay.dataset.combatDelay)?.name} delays`);
    hooks.setOrder(after);
    noteRoll(`${find(delay.dataset.combatDelay)?.name} delays.`, "note");
    await hooks.save();
    return;
  }
  const attack = target.closest("[data-combat-attack]");
  if (attack) {
    const index = attack.dataset.index === "multi" ? "multi" : Number(attack.dataset.index);
    aiming = aiming?.id === attack.dataset.combatAttack && aiming.index === index ? null : { id: attack.dataset.combatAttack, index };
    aimDraft = {};
    hooks.refresh?.();
    return;
  }
  if (target.closest("[data-combat-aim-cancel]")) {
    aiming = null;
    hooks.refresh?.();
    return;
  }
  const damage = target.closest("[data-combat-damage]");
  if (damage) {
    const field = damage.parentElement.querySelector("[data-combat-amount]");
    if (Number(field?.value) > 0) remember(`Hit on ${find(damage.dataset.combatDamage)?.name}`);
    await hitRow(damage.dataset.combatDamage, Number(field?.value));
    return;
  }
  const timed = target.closest("[data-combat-timed]");
  if (timed) {
    const person = find(timed.dataset.combatTimed);
    const box = timed.parentElement;
    const mark = box.querySelector("[data-combat-mark]")?.value;
    const rounds = Math.max(1, Math.min(100, Number(box.querySelector("[data-combat-rounds]")?.value) || 1));
    if (!person || !MARKS.includes(mark)) return;
    remember(`${person.name} ${mark}`);
    if (!person.marks.includes(mark)) person.marks.push(mark);
    person.durations = { ...(person.durations || {}), [mark]: rounds };
    noteRoll(`${person.name} is ${mark} for ${rounds} ${rounds === 1 ? "round" : "rounds"}. It clears at the end of their turn.`, "note");
    await hooks.save();
    return;
  }
  const pip = target.closest("[data-combat-legend-pip]");
  if (pip) {
    const person = find(pip.dataset.combatLegendPip);
    if (!person?.legendary) return;
    remember(`${person.name}'s legendary action`);
    const index = Number(pip.dataset.index);
    person.legendary.used = person.legendary.used === index + 1 ? index : index + 1;
    await hooks.save();
  }
}

async function onChange(event) {
  const target = event.target;
  if (target.dataset.combatPick) {
    if (target.checked) picked.add(target.dataset.combatPick);
    else picked.delete(target.dataset.combatPick);
    const count = document.getElementById("dm-area-count");
    if (count) count.textContent = picked.size ? `${picked.size} picked` : "No rows picked";
    return;
  }
  if (target.name === "hiddenHeroes" && target.closest("[data-combat-aim]")) {
    showHiddenHeroes = target.checked;
    hooks.refresh?.();
    return;
  }
  if (target.id === "dm-prompts-on" || target.id === "dm-prompts-seconds") {
    await fight({ op: "prompt-settings", on: document.getElementById("dm-prompts-on")?.checked !== false, seconds: Number(document.getElementById("dm-prompts-seconds")?.value) || 0 });
    return;
  }
  if (target.dataset.combatMoved) {
    const feet = Math.max(0, Math.min(999, Number(target.value) || 0));
    remember(`${find(target.dataset.combatMoved)?.name}'s movement`);
    await fight({ op: "move-set", id: target.dataset.combatMoved, feet });
    return;
  }
  if (target.dataset.combatUse) {
    const person = find(target.dataset.combatUse);
    const use = person?.uses?.[Number(target.dataset.index)];
    if (!use) return;
    remember(`${person.name}'s ${use.name}`);
    use.left = Math.max(0, Math.min(use.max, Math.floor(Number(target.value)) || 0));
    noteRoll(`${person.name}: ${useText(use)}.`, "note");
    await hooks.save();
    return;
  }
  if (target.dataset.combatLegend) {
    const person = find(target.dataset.combatLegend);
    if (!person) return;
    const max = Math.max(0, Math.min(5, Number(target.value) || 0));
    if (max) person.legendary = { max, used: Math.min(person.legendary?.used || 0, max) };
    else delete person.legendary;
    await hooks.save();
    return;
  }
  if (target.dataset.combatLair) {
    const person = find(target.dataset.combatLair);
    if (!person) return;
    if (target.checked) person.lair = true;
    else delete person.lair;
    await hooks.save();
    return;
  }
  if (target.id === "dm-turn-limit") {
    const order = hooks.getOrder();
    order.turnLimit = Number(target.value) || 0;
    if (!order.turnStartedAt && order.started) order.turnStartedAt = Date.now();
    await hooks.save();
  }
}

/** Wires the Order module. hooks: getOrder, setOrder, save, room, status, code, token, refresh. */
export function bootCombat(next) {
  hooks = next;
  loadLog();
  paintLog();
  paintMonsterList();
  const module = document.getElementById("module-order");
  module?.addEventListener("click", (event) => { void onClick(event); });
  module?.addEventListener("change", (event) => { void onChange(event); });
  module?.addEventListener("toggle", paintMonsterList);
  document.getElementById("dm-quick-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void quickAdd(event.target);
  });
  module?.addEventListener("input", (event) => {
    const form = event.target.closest("[data-combat-aim]");
    if (form && ["target", "die", "damage", "mode", "cover"].includes(event.target.name)) aimDraft[event.target.name] = event.target.value;
  });
  module?.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-combat-aim]");
    if (!form) return;
    event.preventDefault();
    strike(form);
  });
  document.getElementById("dm-area-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    void areaDamage(event.target);
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-combat-undo]")) void undoLast();
    const shut = event.target.closest("#dm-fight-summary [data-summary-close]");
    if (shut) {
      try { localStorage.setItem(`lantern.summary.${hooks.code()}`, shut.dataset.summaryClose); } catch { /* it closes anyway */ }
      document.getElementById("dm-fight-summary")?.replaceChildren();
    }
    const give = event.target.closest("[data-summary-xp], [data-summary-hoard]");
    if (give) handOut(give);
  });
  document.getElementById("dm-fight-end")?.addEventListener("click", () => {
    const order = hooks.getOrder();
    if (!order.started) {
      hooks.status("No fight is under way.");
      return;
    }
    remember("End the fight");
    // Hit points stay as they are. The round count and the turn go back to the start.
    hooks.setOrder(cleanOrder({ ...order, started: false, round: 1, activeId: null }));
    void hooks.save();
  });
  // The dock outside the Order module answers legendary prompts too.
  document.getElementById("dm-legend-dock")?.addEventListener("click", (event) => { void onPromptClick(event); });
  setInterval(paintTimer, 1000);
}

// --- Prompts --------------------------------------------------------------------

const loggedPrompts = new Set();
// Turns whose notes (lair, recharge rolls) are already in the log, by when they started.
const loggedTurns = new Set();
let promptsPrimed = "";

/** Answers a prompt, the DM's own or a player's, and logs what the server says happened. */
async function answerPrompt(prompt, option, op = "answer", { die = null } = {}) {
  remember(`Answer: ${prompt.trigger}`.slice(0, 80));
  const result = await fight({ op, id: prompt.id, option });
  if (result?.prompt) logPrompt(result.prompt);
  const target = result?.prompt?.target && find(result.prompt.target);
  if (result?.prompt?.status === "yes" && result.prompt.kind === "opportunity" && !find(result.prompt.row)?.seat) {
    // A creature's opportunity attack rolls at once, at the mover where it stood before it left reach.
    const person = find(result.prompt.row);
    const chosen = Number(String(result.prompt.answer).replace("attack-", ""));
    const attack = person?.attacks?.[chosen];
    if (attack && target) {
      const at = result.prompt.from ? { id: target.id, ...result.prompt.from } : null;
      const room = hooks.room();
      const aim = targetOptions({ attacker: person, attack, order: hooks.getOrder(), map: room?.map, rule: room?.map?.diagonals, hiddenHeroes: true, at }).find((item) => item.id === target.id) || null;
      const rolled = rollAttack(person, attack, { target, option: aim, typedDie: die, mode: aim?.mode || "normal" });
      await resolveAttack(person, attack, target, rolled);
    }
  }
}

function logPrompt(prompt) {
  if (!prompt || prompt.status === "pending" || loggedPrompts.has(prompt.id)) return;
  loggedPrompts.add(prompt.id);
  const how = { yes: "", no: "Declined. ", expired: "No answer in time. ", skipped: "Skipped. " }[prompt.status] || "";
  noteRoll(`${how}${prompt.result || prompt.trigger}`, "note");
}

/** Called after each look at the table: the DM's prompt dialog, the list of every prompt, and the log of answers. */
/** Fills in the Rewards forms from the fight card, and opens Rewards. */
function handOut(button) {
  if (button.dataset.summaryXp) {
    const form = document.getElementById("dm-xp-form");
    if (form) {
      form.elements.xp.value = button.dataset.summaryXp;
      form.elements.to.value = "";
      form.elements.split.checked = true;
      form.elements.reason.value = button.dataset.summaryReason || "";
    }
  }
  if (button.dataset.summaryHoard) {
    const select = document.getElementById("dm-hoard-form")?.elements.cr;
    if (select) select.value = button.dataset.summaryHoard;
  }
  const rewards = document.getElementById("module-rewards");
  if (rewards && !rewards.open) document.querySelector('[data-module="rewards"]')?.click();
}

/** The hoard table band for a challenge rating: 0 to 4, 5 to 10, 11 to 16, 17 and up. */
const hoardBand = (cr) => (cr >= 17 ? "18" : cr >= 11 ? "13" : cr >= 5 ? "7" : "2");

/** The card after a fight, with the experience it was worth, until the DM closes it. */
function paintSummary(room) {
  const mount = document.getElementById("dm-fight-summary");
  const summary = room?.combat?.summary;
  if (!mount) return;
  let seen = 0;
  try { seen = Number(localStorage.getItem(`lantern.summary.${hooks.code()}`)) || 0; } catch { /* show it */ }
  if (!summary || summary.at <= seen) {
    if (mount.childElementCount) mount.replaceChildren();
    return;
  }
  if (mount.dataset.at === String(summary.at) && mount.childElementCount) return;
  mount.dataset.at = String(summary.at);
  const players = (room.players || []).length;
  const xp = fightXp(summary.defeated, (ref) => String(statBlock({ ref })?.cr ?? ""), players);
  const names = summary.defeated.map((creature) => creature.name);
  const extra = h("div", { class: "stack" }, [
    summary.defeated.length
      ? h("p", {}, `Defeated: ${names.join(", ")}. Worth ${xp.total} XP${players > 1 ? `, ${xp.each} each for ${players} players` : ""}.${xp.unknown.length ? ` No challenge rating for ${xp.unknown.join(", ")}, so add theirs yourself.` : ""}`)
      : h("p", { class: "hint" }, "No creature was defeated, so there is no experience to give."),
    h("div", { class: "turn-actions" }, [
      xp.total ? h("button", { type: "button", class: "btn primary", "data-summary-xp": String(xp.total), "data-summary-reason": names.length ? `Defeated ${names.join(", ")}`.slice(0, 120) : "" }, `Give ${xp.total} XP`) : null,
      h("button", { type: "button", class: "btn", "data-summary-hoard": hoardBand(xp.topCr) }, "Roll loot"),
    ]),
    h("p", { class: "hint" }, "Players see the same card without the experience. Give XP fills in the Rewards form for you to check and send."),
  ]);
  mount.replaceChildren(summaryCard(summary, { extra }));
}

export function paintFight(room) {
  if (!hooks) return;
  paintSummary(room);
  const combat = room?.combat;
  const prompts = combat?.prompts || [];
  const key = hooks.code() || "";
  if (promptsPrimed !== key) {
    // Answers from before this page opened are already in the log.
    for (const prompt of prompts) if (prompt.status !== "pending") loggedPrompts.add(prompt.id);
    promptsPrimed = key;
  }
  for (const prompt of prompts) logPrompt(prompt);
  for (const [id, done] of waitingOn) {
    const prompt = prompts.find((item) => item.id === id);
    if (!prompt || prompt.status !== "pending") done();
  }
  paintUndo();
  // A turn the server moved on, like a hero's End turn, brings its notes here.
  const turn = room?.order?.turnStartedAt;
  if (turn && !loggedTurns.has(turn)) {
    if (loggedTurns.size) for (const note of room.order.notes || []) noteRoll(note, "note");
    loggedTurns.add(turn);
  }
  const offset = (combat?.now || Date.now()) - Date.now();
  paintPrompt({
    // Legendary actions wait in the bar instead, so they never block the screen.
    prompts: prompts.filter((prompt) => prompt.to === DM_NAME && prompt.kind !== "legendary"),
    offset,
    title: "React for a creature?",
    typed: (prompt) => prompt.kind === "opportunity",
    onAnswer: (prompt, option, extra) => answerPrompt(prompt, option, "answer", extra),
  });
  paintLegendBar(prompts.filter((prompt) => prompt.kind === "legendary" && prompt.status === "pending"));
  const on = document.getElementById("dm-prompts-on");
  if (on && combat?.settings && document.activeElement !== on) on.checked = combat.settings.on;
  const seconds = document.getElementById("dm-prompts-seconds");
  if (seconds && combat?.settings && document.activeElement !== seconds) seconds.value = String(combat.settings.seconds);
  const mount = document.getElementById("dm-prompts");
  if (!mount || mount.contains(document.activeElement)) return;
  const waiting = prompts.filter((prompt) => prompt.status === "pending");
  mount.replaceChildren(...(waiting.length ? waiting.map((prompt) => h("div", { class: "gear-row" }, [
    h("span", {}, `${prompt.to === DM_NAME ? "You" : prompt.to}: ${prompt.trigger}`),
    ...prompt.options.map((option) => h("button", { type: "button", class: "text-btn", "data-prompt-answer": prompt.id, "data-option": option.id }, option.label)),
    h("button", { type: "button", class: "text-btn", "data-prompt-answer": prompt.id, "data-option": "no" }, "No"),
    h("button", { type: "button", class: "text-btn", "data-prompt-skip": prompt.id }, "Skip"),
  ])) : [h("p", { class: "empty" }, "No prompt is waiting.")]));
}

/** Every creature that can take a legendary action, in one quiet bar: tap an option, or Not now. */
function paintLegendBar(waiting) {
  for (const mount of document.querySelectorAll(".dm-legend-bar")) {
    mount.replaceChildren(...waiting.map((prompt) => {
      const person = find(prompt.row);
      const left = person?.legendary ? person.legendary.max - person.legendary.used : null;
      return h("div", { class: "legend-row" }, [
        h("strong", {}, `${person?.name || "A creature"}${left != null ? ` · ${left} legendary left` : ""}`),
        ...prompt.options.map((option) => h("button", { type: "button", class: "btn", "data-prompt-answer": prompt.id, "data-option": option.id }, option.label)),
        h("button", { type: "button", class: "text-btn", "data-prompt-answer": prompt.id, "data-option": "no" }, "Not now"),
      ]);
    }));
  }
}

async function onPromptClick(event) {
  const answer = event.target.closest("[data-prompt-answer]");
  if (!answer) return;
  const prompt = (hooks.room()?.combat?.prompts || []).find((item) => item.id === answer.dataset.promptAnswer);
  if (prompt) await answerPrompt(prompt, answer.dataset.option);
}

/** Called when the table changes, so the roll log follows the table code. */
export function combatTableChanged() {
  picked.clear();
  undoStack = [];
  paintUndo();
  loadLog();
  paintLog();
  paintMonsterList();
}
