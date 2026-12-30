// Distance on the battle map, by 2014 rules: one square is 5 feet, measured
// between the nearest squares two creatures occupy. The table picks how
// diagonals count: every diagonal 5 feet (the default), or the optional
// 5/10/5 rule where every second diagonal costs 10.
//
// Elevation is feet above the ground. A creature is as tall as it is wide, so
// a Large creature fills a 10-foot cube. Under the default rule, distance is
// the largest of the horizontal and vertical distances. Under 5/10/5, height
// is a third axis: the longest axis counts straight squares, the second
// longest counts diagonal squares at 5/10/5, and the shortest adds nothing,
// the same way a diagonal on the flat already covers one square of each axis.

export const SQUARE = 5;
export const DIAGONAL_RULES = ["5", "5105"];

/** Squares between two spans on one axis: 0 when they overlap, 1 when they touch. */
function gap(startA, sizeA, startB, sizeB) {
  return Math.max(0, startB - (startA + sizeA - 1), startA - (startB + sizeB - 1));
}

function size(token) {
  return Math.min(4, Math.max(1, Math.floor(Number(token?.size) || 1)));
}

function elevation(token) {
  const feet = Number(token?.elevation);
  return Number.isFinite(feet) ? feet : 0;
}

/** Feet for a count of squares on each axis, by the table's diagonal rule. */
export function squaresToFeet(axes, rule = "5") {
  const sorted = axes.map((n) => Math.max(0, Math.floor(n))).sort((a, b) => b - a);
  const [longest = 0, second = 0] = sorted;
  if (rule !== "5105") return longest * SQUARE;
  return (longest - second) * SQUARE + second * SQUARE + Math.floor(second / 2) * SQUARE;
}

/** Vertical squares between two creatures: each fills 5-foot cubes upward from its elevation. */
function verticalSquares(a, b) {
  return gap(Math.floor(elevation(a) / SQUARE), size(a), Math.floor(elevation(b) / SQUARE), size(b));
}

/** Feet between two tokens, nearest square to nearest square. Any size, with elevation. */
export function distanceFeet(a, b, rule = "5") {
  const dx = gap(a.x, size(a), b.x, size(b));
  const dy = gap(a.y, size(a), b.y, size(b));
  return squaresToFeet([dx, dy, verticalSquares(a, b)], rule);
}

/** Feet a token travels from one spot to another in a straight line. */
export function moveFeet(from, to, rule = "5") {
  const climb = Math.ceil(Math.abs(elevation(to) - elevation(from)) / SQUARE);
  return squaresToFeet([Math.abs(to.x - from.x), Math.abs(to.y - from.y), climb], rule);
}

/** Walking speed from a stat block's speed line: "40 ft., fly 80 ft." is 40. Unknown is null. */
export function walkSpeed(value) {
  if (Number.isInteger(value)) return value;
  const found = String(value || "").match(/^\s*(\d+)\s*ft/i);
  return found ? Number(found[1]) : null;
}

/** Token size for a stat block size: Tiny, Small and Medium fill one square. */
export function sizeSquares(name) {
  return { large: 2, huge: 3, gargantuan: 4 }[String(name || "").toLowerCase()] || 1;
}

/** "reach 10 ft." and "range 80/320 ft." from an attack's text. Missing parts are left out. */
export function parseReachRange(text) {
  const body = String(text || "");
  const out = {};
  const reach = body.match(/reach\s+(\d+)\s*(?:ft|feet)/i);
  if (reach) out.reach = Number(reach[1]);
  const range = body.match(/range\s+(\d+)(?:\s*\/\s*(\d+))?\s*(?:ft|feet)/i);
  if (range) {
    out.range = Number(range[1]);
    if (range[2]) out.long = Number(range[2]);
  }
  return out;
}

/** Cleans reach and range on an attack; unknown stays unknown. */
export function cleanReachRange(raw) {
  const out = {};
  const reach = Number(raw?.reach);
  if (Number.isInteger(reach) && reach > 0 && reach <= 300) out.reach = reach;
  const range = Number(raw?.range);
  if (Number.isInteger(range) && range > 0 && range <= 2000) {
    out.range = range;
    const long = Number(raw?.long);
    if (Number.isInteger(long) && long > range && long <= 5000) out.long = long;
  }
  return out;
}

/** "5 ft", "10 ft", "80/320 ft": a short label for an attack's reach or range. */
export function reachRangeText(attack) {
  const parts = [];
  if (attack?.reach) parts.push(`reach ${attack.reach} ft`);
  if (attack?.range) parts.push(`range ${attack.range}${attack.long ? `/${attack.long}` : ""} ft`);
  return parts.join(" or ");
}

/**
 * Where a target sits for an attack: "reach" (melee), "near" (normal range),
 * "long" (long range, disadvantage), "out", or "unknown" when the attack's
 * reach and range or the distance are not known. Never blocks: it proposes.
 */
export function attackBand(attack, feet) {
  if (feet == null || !Number.isFinite(feet)) return "unknown";
  const melee = attack?.reach ?? null;
  if (melee != null && feet <= melee) return "reach";
  if (attack?.range) {
    if (feet <= attack.range) return "near";
    if (attack.long && feet <= attack.long) return "long";
    return "out";
  }
  if (melee != null) return "out";
  return "unknown";
}

export const BAND_TEXT = {
  reach: "in reach",
  near: "in range",
  long: "long range, disadvantage",
  out: "out of range",
  unknown: "",
};

/** Which side a row fights on: seated heroes and allies on one side, creatures on the other. */
export function sideOf(person, token) {
  if (person?.seat) return "party";
  if (token?.kind === "pc" || token?.kind === "ally") return "party";
  return "foe";
}

const blind = (person) => (person?.marks || []).includes("blinded");
const unseen = (person) => (person?.marks || []).includes("invisible");
const down = (person) => ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].some((mark) => (person?.marks || []).includes(mark)) || person?.hp <= 0;

/** The token tied to a row, if the map has one. */
export function tokenOf(map, person) {
  if (!map || !person) return null;
  return (map.tokens || []).find((token) => token.combatantId === person.id) || null;
}

/** A hostile creature within 5 feet that can see the attacker and can act gives a ranged attack disadvantage. */
export function closeFoe({ attacker, order, map, rule = "5" }) {
  const from = tokenOf(map, attacker);
  if (!from || unseen(attacker)) return null;
  const side = sideOf(attacker, from);
  for (const person of order.combatants) {
    if (person.id === attacker.id || blind(person) || down(person)) continue;
    const token = tokenOf(map, person);
    if (!token || sideOf(person, token) === side) continue;
    if (distanceFeet(from, token, rule) <= SQUARE) return person;
  }
  return null;
}

const marksOf = (person) => person?.marks || [];

/**
 * What conditions do to one attack roll, by the 2014 rules: reasons for
 * advantage and for disadvantage, and whether a hit within 5 feet is a
 * critical hit (a paralyzed or unconscious target). `feet` may be unknown.
 */
export function conditionEdges({ attacker, target, feet = null }) {
  const advantage = [];
  const disadvantage = [];
  const own = marksOf(attacker);
  const theirs = marksOf(target);
  const close = feet != null && feet <= SQUARE;
  if (own.includes("invisible") && !theirs.includes("blinded")) advantage.push(`${attacker.name} is invisible`);
  for (const mark of ["blinded", "poisoned", "prone", "restrained"]) if (own.includes(mark)) disadvantage.push(`${attacker.name} is ${mark}`);
  if (own.includes("frightened")) disadvantage.push(`${attacker.name} is frightened, if it sees the source`);
  if (theirs.includes("invisible")) disadvantage.push(`${target.name} is invisible`);
  for (const mark of ["blinded", "restrained", "paralyzed", "petrified", "stunned", "unconscious"]) if (theirs.includes(mark)) advantage.push(`${target.name} is ${mark}`);
  if (theirs.includes("prone") && feet != null) {
    if (close) advantage.push(`${target.name} is prone`);
    else disadvantage.push(`${target.name} is prone and farther than 5 ft`);
  }
  const autoCrit = close && (theirs.includes("paralyzed") || theirs.includes("unconscious"));
  return { advantage, disadvantage, autoCrit };
}

/** Advantage and disadvantage cancel out, however many of each. */
export function rollModeFor(option) {
  const up = option?.advantage?.length > 0;
  const down = option?.disadvantage?.length > 0;
  return up && !down ? "advantage" : down && !up ? "disadvantage" : "normal";
}

/**
 * Targets for an attack, nearest first when the map knows. Each says how far
 * it is and whether it is in reach, in range, at long range, or out of range,
 * and why the roll has disadvantage. A hidden hero is left out unless the DM
 * asks for them. Rows the viewer cannot see should not be passed in.
 */
export function targetOptions({ attacker, attack, order, map, rule = "5", hiddenHeroes = false, at = null }) {
  const from = tokenOf(map, attacker);
  const near = closeFoe({ attacker, order, map, rule });
  const list = order.combatants
    .filter((person) => person.id !== attacker?.id && (!person.hidden || !person.seat || hiddenHeroes))
    .map((person) => {
      const found = tokenOf(map, person);
      // `at` puts one creature back where it stood, as for an opportunity attack on someone leaving reach.
      const token = found && at?.id === person.id ? { ...found, x: at.x, y: at.y, elevation: at.elevation || 0 } : found;
      const feet = from && token ? distanceFeet(from, token, rule) : null;
      const band = attackBand(attack, feet);
      const why = [];
      if (band === "long") why.push("long range");
      if ((band === "near" || band === "long") && near) why.push(`${near.name} is within 5 ft`);
      const edges = conditionEdges({ attacker, target: person, feet });
      const option = { id: person.id, name: person.name, feet, band, disadvantage: [...why, ...edges.disadvantage], advantage: edges.advantage, autoCrit: edges.autoCrit };
      return { ...option, mode: rollModeFor(option) };
    });
  return list.sort((a, b) => (a.feet ?? Infinity) - (b.feet ?? Infinity));
}

/** One line for a target: "Ogre · 10 ft, in reach". */
export function targetText(option) {
  const parts = [];
  if (option.feet != null) parts.push(`${option.feet} ft`);
  if (BAND_TEXT[option.band]) parts.push(BAND_TEXT[option.band]);
  if (option.disadvantage.length && option.band !== "long") parts.push(`disadvantage: ${option.disadvantage.join(", ")}`);
  else if (option.disadvantage.length > 1) parts.push(option.disadvantage.slice(1).join(", "));
  if (option.advantage?.length) parts.push(`advantage: ${option.advantage.join(", ")}`);
  if (option.advantage?.length && option.disadvantage.length) parts.push("they cancel, roll normally");
  if (option.autoCrit) parts.push("a hit is a critical hit");
  return parts.length ? `${option.name} · ${parts.join(", ")}` : option.name;
}
