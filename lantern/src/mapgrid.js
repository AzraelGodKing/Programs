// The battle map as plain data: a grid, a fog layer, and tokens. The room
// rules and every screen use this module, so the map means the same everywhere.

import { cleanArea } from "./areas.js";

const MAP_SIDE = 40;
export const TOKEN_CAP = 60;
export const TOKEN_KINDS = ["pc", "foe", "ally", "thing"];
const KIND_COLOR = { pc: "#6ca0dc", foe: "#d1603d", ally: "#7fb069", thing: "#e5c07b" };

function int(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function words(value, max) {
  return typeof value === "string" ? value.split(/\s+/).filter(Boolean).join(" ").slice(0, max) : "";
}

export function blankMap() {
  return { on: false, cols: 20, rows: 15, fog: "", tokens: [], image: 0, diagonals: "5" };
}

/** The fog as one character per cell, row by row: "1" is hidden. */
function cleanFog(value, cols, rows) {
  const size = cols * rows;
  const raw = typeof value === "string" ? value.replace(/[^01]/g, "0") : "";
  return raw.slice(0, size).padEnd(size, "0");
}

export function cleanToken(raw, cols, rows) {
  if (!raw || typeof raw !== "object") return null;
  const name = words(raw.name, 40);
  if (!name || typeof raw.id !== "string" || !/^[a-f0-9]{16}$/.test(raw.id)) return null;
  const kind = TOKEN_KINDS.includes(raw.kind) ? raw.kind : "foe";
  const token = {
    id: raw.id,
    name,
    kind,
    color: typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color.toLowerCase() : KIND_COLOR[kind],
    x: int(raw.x, 0, 0, cols - 1),
    y: int(raw.y, 0, 0, rows - 1),
    size: int(raw.size, 1, 1, 4),
  };
  if (raw.hidden === true) token.hidden = true;
  const seat = words(raw.seat, 40);
  if (seat) token.seat = seat;
  if (typeof raw.combatantId === "string" && ROW_ID.test(raw.combatantId)) token.combatantId = raw.combatantId;
  const elevation = int(raw.elevation, 0, -500, 5000);
  if (elevation) token.elevation = elevation;
  return token;
}

const ROW_ID = /^[A-Za-z0-9-]{1,80}$/;

/** A hero's token, by its kind or its seat. A hidden hero still sees their own token. */
export const heroToken = (token) => token.kind === "pc" || Boolean(token.seat);

/** How far the party's tokens clear the fog around them, in feet. */
export const REVEAL_FEET = [0, 10, 15, 30, 60, 120];

/**
 * Fog of war: clears the fog within the map's reveal distance of every hero
 * and ally token. The fog stays cleared after they move on, so players keep
 * seeing where they have been. Walls and sight lines are not counted.
 */
export function revealAround(map) {
  if (!map.reveal) return map.fog;
  const reach = map.reveal / 5;
  const cells = map.fog.split("");
  for (const token of map.tokens) {
    if (!heroToken(token) && token.kind !== "ally") continue;
    const size = token.size || 1;
    const cx = token.x + (size - 1) / 2;
    const cy = token.y + (size - 1) / 2;
    const edge = reach + (size - 1) / 2;
    for (let y = Math.max(0, Math.floor(cy - edge)); y <= Math.min(map.rows - 1, Math.ceil(cy + edge)); y += 1) {
      for (let x = Math.max(0, Math.floor(cx - edge)); x <= Math.min(map.cols - 1, Math.ceil(cx + edge)); x += 1) {
        // Distance from the nearest square the token fills, so a Large hero sees as far from each edge.
        const dx = Math.max(0, Math.abs(x - cx) - (size - 1) / 2);
        const dy = Math.max(0, Math.abs(y - cy) - (size - 1) / 2);
        if (Math.hypot(dx, dy) <= reach + 1e-9) cells[y * map.cols + x] = "0";
      }
    }
  }
  return cells.join("");
}

export function cleanMap(raw) {
  const base = { ...blankMap(), ...(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) };
  const cols = int(base.cols, 20, 4, MAP_SIDE);
  const rows = int(base.rows, 15, 4, MAP_SIDE);
  return {
    on: base.on === true,
    cols,
    rows,
    fog: cleanFog(base.fog, cols, rows),
    tokens: (Array.isArray(base.tokens) ? base.tokens : []).map((token) => cleanToken(token, cols, rows)).filter(Boolean).slice(0, TOKEN_CAP),
    image: int(base.image, 0, 0, Number.MAX_SAFE_INTEGER),
    // How diagonals count: "5" for every diagonal 5 feet, "5105" for the optional 5/10/5 rule.
    diagonals: base.diagonals === "5105" ? "5105" : "5",
    // Fog of war: feet of fog the party's tokens clear around them as they go. 0 is off.
    reveal: REVEAL_FEET.includes(base.reveal) ? base.reveal : 0,
    // A spell area the DM placed, or null. Old maps have none.
    area: cleanArea(base.area, cols, rows),
  };
}

export const cellIndex = (map, x, y) => y * map.cols + x;

export function fogged(map, x, y) {
  return map.fog[cellIndex(map, x, y)] === "1";
}

/** Hides or reveals a list of cells, or every cell when `cells` is "all". */
export function paintFog(map, cells, hidden) {
  const mark = hidden ? "1" : "0";
  if (cells === "all") return mark.repeat(map.cols * map.rows);
  const fog = map.fog.split("");
  for (const cell of Array.isArray(cells) ? cells.slice(0, MAP_SIDE * MAP_SIDE) : []) {
    if (Number.isInteger(cell) && cell >= 0 && cell < fog.length) fog[cell] = mark;
  }
  return fog.join("");
}

/** A new size keeps what was drawn where the two grids overlap. */
export function resizeMap(map, cols, rows) {
  const next = { ...map, cols: int(cols, map.cols, 4, MAP_SIDE), rows: int(rows, map.rows, 4, MAP_SIDE) };
  let fog = "";
  for (let y = 0; y < next.rows; y += 1) {
    for (let x = 0; x < next.cols; x += 1) fog += x < map.cols && y < map.rows && fogged(map, x, y) ? "1" : "0";
  }
  next.fog = fog;
  next.tokens = map.tokens.map((token) => ({ ...token, x: Math.min(token.x, next.cols - 1), y: Math.min(token.y, next.rows - 1) }));
  return next;
}

/** The first cell with no token on it, reading left to right from the top. */
export function freeCell(map) {
  const taken = new Set(map.tokens.map((token) => cellIndex(map, token.x, token.y)));
  for (let cell = 0; cell < map.cols * map.rows; cell += 1) {
    if (!taken.has(cell)) return { x: cell % map.cols, y: Math.floor(cell / map.cols) };
  }
  return { x: 0, y: 0 };
}

/**
 * What a viewer sees. The DM sees everything. Everyone else gets nothing until
 * the map is shown, and never a hidden token or a creature standing in the fog.
 * A hero's own token always shows, so nobody loses themselves.
 */
export function mapFor(input, who) {
  const map = cleanMap(input);
  if (who?.role === "dm") return map;
  if (!map.on) return null;
  const player = who?.role === "player";
  return {
    ...map,
    tokens: map.tokens
      .filter((token) => (!token.hidden || (player && heroToken(token))) && (token.kind === "pc" || !fogged(map, token.x, token.y))),
  };
}

/**
 * Ties tokens to order rows. A link to a row that is gone is cleared. A token
 * with no link takes the row with its seat, then the one row with its exact
 * name. A linked pair is hidden if either side is, so linking never reveals.
 * Returns copies and whether anything changed.
 */
export function linkTokens(mapInput, orderInput) {
  const map = { ...mapInput, tokens: mapInput.tokens.map((token) => ({ ...token })) };
  const rows = orderInput.combatants.map((person) => ({ ...person }));
  const order = { ...orderInput, combatants: rows };
  const byId = new Map(rows.map((person) => [person.id, person]));
  let changed = false;
  for (const token of map.tokens) {
    if (token.combatantId && !byId.has(token.combatantId)) {
      delete token.combatantId;
      changed = true;
    }
  }
  const taken = () => new Set(map.tokens.map((token) => token.combatantId).filter(Boolean));
  const join = (token, person) => {
    token.combatantId = person.id;
    changed = true;
  };
  for (const token of map.tokens) {
    if (token.combatantId || !token.seat) continue;
    const seat = token.seat.toLowerCase();
    const free = taken();
    const matches = rows.filter((person) => !free.has(person.id) && (person.seat || "").toLowerCase() === seat);
    if (matches.length === 1) join(token, matches[0]);
  }
  for (const token of map.tokens) {
    if (token.combatantId) continue;
    const free = taken();
    const matches = rows.filter((person) => !free.has(person.id) && person.name === token.name);
    const twins = map.tokens.filter((other) => !other.combatantId && other.name === token.name);
    if (matches.length === 1 && twins.length === 1) join(token, matches[0]);
  }
  for (const token of map.tokens) {
    const person = token.combatantId && byId.get(token.combatantId);
    if (person && Boolean(token.hidden) !== Boolean(person.hidden)) {
      token.hidden = true;
      person.hidden = true;
      changed = true;
    }
  }
  return { map, order, changed };
}

/** One hidden switch: the row and every token linked to it, or a lone token. */
export function setHidden(mapInput, orderInput, { rowId = "", tokenId = "" }, hidden) {
  const map = { ...mapInput, tokens: mapInput.tokens.map((token) => ({ ...token })) };
  const order = { ...orderInput, combatants: orderInput.combatants.map((person) => ({ ...person })) };
  const token = tokenId ? map.tokens.find((item) => item.id === tokenId) : null;
  const id = rowId || token?.combatantId || "";
  const row = id ? order.combatants.find((person) => person.id === id) : null;
  if (!row && !token) return null;
  const apply = (item) => {
    if (hidden) item.hidden = true;
    else delete item.hidden;
  };
  if (row) apply(row);
  if (token) apply(token);
  if (row) for (const item of map.tokens) if (item.combatantId === row.id) apply(item);
  return { map, order, row, token };
}

/** Two letters for a token: "Goblin 2" is G2, "Mira Thorn" is MT, "Orc" is OR. */
export function tokenLabel(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1];
  return (parts[0][0] + (/^\d+$/.test(last) ? last.slice(-1) : last[0])).toUpperCase();
}

/** The cell under a point, given the map's box on screen. */
export function cellAt(map, box, clientX, clientY) {
  const x = Math.floor(((clientX - box.left) / box.width) * map.cols);
  const y = Math.floor(((clientY - box.top) / box.height) * map.rows);
  if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) return null;
  return { x, y };
}
