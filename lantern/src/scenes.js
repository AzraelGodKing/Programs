// Saved encounters: a fight set up ahead of time. The creatures' order rows,
// where their tokens stand and which are hidden, plus the map's size, fog,
// fog of war, and diagonals. Heroes are never saved: their sheets are theirs.

import { cleanMap, heroToken } from "./mapgrid.js";
import { blankDeath, cleanOrder } from "./order.js";

const SCENE_ROWS = 24;

/** Takes the fight on the table now: every row that is not a hero (no seat, no hero token), and its token. */
export function captureScene({ order, map }) {
  const clean = cleanMap(map || {});
  const hero = (row) => row.seat || clean.tokens.some((token) => token.combatantId === row.id && heroToken(token));
  const rows = cleanOrder(order || {}).combatants.filter((row) => !hero(row)).slice(0, SCENE_ROWS);
  const creatures = rows.map((row) => {
    const token = clean.tokens.find((item) => item.combatantId === row.id);
    const { id, ...rest } = row;
    return {
      row: rest,
      token: token ? { x: token.x, y: token.y, size: token.size, kind: token.kind, color: token.color, ...(token.hidden ? { hidden: true } : {}), ...(token.elevation ? { elevation: token.elevation } : {}) } : null,
    };
  });
  return cleanScene({ cols: clean.cols, rows: clean.rows, fog: clean.fog, reveal: clean.reveal, diagonals: clean.diagonals, creatures });
}

/** Keeps a saved encounter in shape, whatever was stored. Null when it holds nothing. */
export function cleanScene(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.creatures)) return null;
  const map = cleanMap({ cols: raw.cols, rows: raw.rows, fog: raw.fog, reveal: raw.reveal, diagonals: raw.diagonals });
  // The rows go through the order's own cleaner, so a saved row is never more than an order row.
  const rows = cleanOrder({ combatants: raw.creatures.slice(0, SCENE_ROWS).map((item, index) => ({ ...item?.row, id: `scene-${index}` })) }).combatants;
  const creatures = rows.map((row, index) => {
    const spot = raw.creatures[index]?.token;
    const token = spot && typeof spot === "object" ? cleanMap({ cols: map.cols, rows: map.rows, tokens: [{ ...spot, id: "0".repeat(16), name: row.name }] }).tokens[0] : null;
    const { id, seat, ...rest } = row;
    return { row: rest, token: token ? { x: token.x, y: token.y, size: token.size, kind: token.kind, color: token.color, ...(token.hidden ? { hidden: true } : {}), ...(token.elevation ? { elevation: token.elevation } : {}) } : null };
  });
  if (!creatures.length) return null;
  return { cols: map.cols, rows: map.rows, fog: map.fog, reveal: map.reveal, diagonals: map.diagonals, creatures };
}

/** "3 Goblin, 1 Owlbear", for the list. */
export function sceneLines(scene) {
  const counts = new Map();
  for (const { row } of scene?.creatures || []) {
    const name = row.ref || row.name.replace(/\s+\d+$/, "");
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts].map(([name, count]) => `${count} ${name}`).join(", ");
}

/**
 * The rows and tokens to start a saved encounter with. Each row gets a new
 * id, its full hit points, and a fresh initiative roll, one roll for each
 * kind of creature as the quick add does; each token is tied to its row.
 * Rows go after the ones already in the order. rollD20 gives one d20.
 */
export function sceneStart(scene, { makeId, rollD20, existing = [] }) {
  const rows = [];
  const tokens = [];
  const dice = new Map();
  let sequence = existing.reduce((max, person) => Math.max(max, person.order || 0), 0);
  for (const { row, token } of scene.creatures) {
    const id = makeId();
    const kind = row.ref || row.name;
    if (!dice.has(kind)) dice.set(kind, rollD20());
    const die = dice.get(kind);
    const bonus = row.bonus ?? row.mods?.dex ?? 0;
    sequence += 1;
    rows.push({ ...row, id, seat: "", hp: row.maxHp, die, init: die + bonus, death: blankDeath(), order: sequence });
    if (token) tokens.push({ ...token, name: row.name, combatantId: id });
  }
  return { rows, tokens };
}

/** The squares the fog covers, as cell numbers, for the map's fog brush. */
export function fogCells(fog) {
  const cells = [];
  for (let index = 0; index < fog.length; index += 1) if (fog[index] === "1") cells.push(index);
  return cells;
}
