// A practice fight: three sample heroes, goblins, and an owlbear (for Multiattack) on a small
// map, so a DM can try the order, attacks, areas, and undo alone. The heroes
// are Lantern's own, not a book's. Nobody sits in their seats, so the DM
// runs both sides; Shield and opportunity prompts for players don't come up.

import { monsterRows, SRD_MONSTERS } from "./monsters.js";

const HEROES = [
  { name: "Brann", ac: 18, hp: 28, mods: [3, 1, 3, 0, 1, 0], attacks: [{ name: "Longsword", hit: 5, damage: "1d8+3", reach: 5 }], spot: [5, 6] },
  { name: "Ilsa", ac: 12, hp: 16, mods: [-1, 2, 1, 3, 1, 0], attacks: [{ name: "Fire Bolt", hit: 5, damage: "1d10", range: 120 }], spot: [3, 8] },
  { name: "Tobin", ac: 14, hp: 22, mods: [0, 3, 1, 1, 0, 1], attacks: [{ name: "Shortsword", hit: 5, damage: "1d6+3", reach: 5 }, { name: "Shortbow", hit: 5, damage: "1d6+3", range: 80, long: 320 }], spot: [4, 4] },
];

const FOES = [
  { name: "Goblin", count: 3, spots: [[11, 4], [12, 7], [13, 9]] },
  { name: "Owlbear", count: 1, spots: [[14, 6]] },
];

const ABILITY_IDS = ["str", "dex", "con", "int", "wis", "cha"];

/** Order rows and where each token stands. rollD20 rolls initiative. */
export function practiceFight(rollD20) {
  const rows = [];
  const tokens = [];
  let sequence = 0;
  for (const hero of HEROES) {
    const die = rollD20();
    const mods = Object.fromEntries(ABILITY_IDS.map((id, index) => [id, hero.mods[index]]));
    sequence += 1;
    const id = crypto.randomUUID();
    rows.push({
      id,
      name: hero.name,
      seat: "",
      init: die + mods.dex,
      bonus: mods.dex,
      die,
      hp: hero.hp,
      maxHp: hero.hp,
      ac: hero.ac,
      marks: [],
      exhaustion: 0,
      death: { success: 0, failure: 0, stable: false },
      order: sequence,
      mods,
      attacks: hero.attacks.map((attack) => ({ ...attack })),
    });
    tokens.push({ name: hero.name, kind: "pc", combatantId: id, x: hero.spot[0], y: hero.spot[1], size: 1 });
  }
  for (const foe of FOES) {
    const monster = SRD_MONSTERS.find((item) => item.name === foe.name);
    const made = monsterRows(monster, { count: foe.count, existing: rows, rollD20 });
    made.forEach((row, index) => {
      rows.push(row);
      const [x, y] = foe.spots[index];
      tokens.push({ name: row.name, kind: "foe", combatantId: row.id, x, y, size: monster.size === "Large" ? 2 : 1 });
    });
  }
  return { rows, tokens };
}
