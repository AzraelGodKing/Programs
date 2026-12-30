import assert from "node:assert/strict";
import test from "node:test";
import { attackBand, closeFoe, distanceFeet, moveFeet, parseReachRange, sizeSquares, squaresToFeet, targetOptions, walkSpeed } from "../src/distance.js";
import { attacksFromActions, fromLibrary, monsterRows, SRD_MONSTERS } from "../src/monsters.js";
import { cleanMap, cleanToken } from "../src/mapgrid.js";
import { cleanOrder } from "../src/order.js";
import { cleanExtras, weaponReach } from "../src/extras.js";

const at = (x, y, extra = {}) => ({ x, y, size: 1, ...extra });

test("adjacent squares are 5 ft and the same square is 0", () => {
  assert.equal(distanceFeet(at(2, 2), at(3, 2)), 5);
  assert.equal(distanceFeet(at(2, 2), at(2, 3)), 5);
  assert.equal(distanceFeet(at(2, 2), at(2, 2)), 0);
  assert.equal(distanceFeet(at(0, 0), at(6, 0)), 30);
});

test("diagonals: every one is 5 ft by default, every second is 10 ft under 5/10/5", () => {
  assert.equal(distanceFeet(at(0, 0), at(1, 1)), 5);
  assert.equal(distanceFeet(at(0, 0), at(1, 1), "5105"), 5);
  assert.equal(distanceFeet(at(0, 0), at(2, 2)), 10);
  assert.equal(distanceFeet(at(0, 0), at(2, 2), "5105"), 15);
  assert.equal(distanceFeet(at(0, 0), at(3, 3), "5105"), 20);
  assert.equal(distanceFeet(at(0, 0), at(4, 4), "5105"), 30);
  assert.equal(distanceFeet(at(0, 0), at(5, 2), "5105"), 30, "3 straight and 2 diagonal");
  assert.equal(distanceFeet(at(0, 0), at(5, 2)), 25);
});

test("large creatures measure from their nearest square", () => {
  const ogre = at(2, 2, { size: 2 });
  assert.equal(distanceFeet(ogre, at(4, 2)), 5, "touching the right edge");
  assert.equal(distanceFeet(ogre, at(1, 1)), 5, "touching the corner");
  assert.equal(distanceFeet(ogre, at(6, 3)), 15);
  assert.equal(distanceFeet(at(0, 0, { size: 3 }), at(5, 5, { size: 2 })), 15);
  assert.equal(distanceFeet(at(0, 0, { size: 4 }), at(3, 3)), 0, "inside a gargantuan's space");
});

test("elevation: the largest of horizontal and vertical by default", () => {
  assert.equal(distanceFeet(at(0, 0), at(0, 0, { elevation: 5 })), 5, "a creature flying just overhead");
  assert.equal(distanceFeet(at(0, 0), at(0, 0, { elevation: 30 })), 30);
  assert.equal(distanceFeet(at(0, 0), at(2, 0, { elevation: 30 })), 30);
  assert.equal(distanceFeet(at(0, 0), at(8, 0, { elevation: 30 })), 40);
  assert.equal(distanceFeet(at(0, 0, { size: 2 }), at(0, 0, { elevation: 10 })), 5, "a Large creature is 10 ft tall");
});

test("elevation under 5/10/5: height is a third axis and the shortest axis adds nothing", () => {
  assert.equal(distanceFeet(at(0, 0), at(2, 0, { elevation: 10 }), "5105"), 15, "2 across, 2 up: two diagonals");
  assert.equal(distanceFeet(at(0, 0), at(3, 3, { elevation: 15 }), "5105"), 20);
  assert.equal(distanceFeet(at(0, 0), at(4, 0, { elevation: 10 }), "5105"), 25);
  assert.equal(squaresToFeet([4, 2, 1], "5105"), 25);
});

test("movement counts squares travelled, not the gap between spaces", () => {
  assert.equal(moveFeet(at(0, 0, { size: 2 }), at(2, 0, { size: 2 })), 10);
  assert.equal(moveFeet(at(0, 0), at(3, 3), "5105"), 20);
  assert.equal(moveFeet(at(0, 0), at(0, 0, { elevation: 20 })), 20);
});

test("reach and range come out of attack text, or stay unknown", () => {
  assert.deepEqual(parseReachRange("Melee Weapon Attack: +6 to hit, reach 10 ft., one target."), { reach: 10 });
  assert.deepEqual(parseReachRange("Ranged Weapon Attack: +4 to hit, range 80/320 ft., one target."), { range: 80, long: 320 });
  assert.deepEqual(parseReachRange("Melee or Ranged Weapon Attack: +4 to hit, reach 5 ft. or range 20/60 ft."), { reach: 5, range: 20, long: 60 });
  assert.deepEqual(parseReachRange("The dragon exhales fire."), {});
  const [rock] = attacksFromActions([{ name: "Rock", text: "Ranged Weapon Attack: +8 to hit, range 60/240 ft., one target. Hit: 21 (3d10 + 5) bludgeoning damage." }]);
  assert.deepEqual(rock, { name: "Rock", hit: 8, damage: "3d10+5", range: 60, long: 240 });
});

test("the built-in list knows reach, range, speed and size, and rows keep their stat block's name", () => {
  const giant = SRD_MONSTERS.find((monster) => monster.name === "Hill giant");
  assert.deepEqual(giant.attacks.map((attack) => [attack.reach, attack.range]), [[10, undefined], [undefined, 60]]);
  assert.equal(giant.speed, 40);
  assert.equal(sizeSquares(giant.size), 3);
  const [row] = monsterRows(SRD_MONSTERS.find((monster) => monster.name === "Guard"), { existing: [], rollD20: () => 10 });
  const clean = cleanOrder({ combatants: [row] }).combatants[0];
  assert.equal(clean.ref, "Guard");
  assert.deepEqual(clean.attacks[0], { name: "Spear", hit: 3, damage: "1d6+1", reach: 5, range: 20, long: 60 });
  const imported = fromLibrary({ name: "Roc", size: "Gargantuan", speed: "20 ft., fly 120 ft.", ac: 15, hp: 248, actions: [] });
  assert.equal(imported.speed, 20);
  assert.equal(imported.size, "Gargantuan");
  assert.equal(walkSpeed("fly 60 ft."), null);
});

test("player weapons by name get the Player's Handbook reach and range", () => {
  assert.deepEqual(weaponReach("Longbow"), { range: 150, long: 600 });
  assert.deepEqual(weaponReach("Dagger (thrown)"), { reach: 5, range: 20, long: 60 });
  assert.deepEqual(weaponReach("Glaive"), { reach: 10 });
  assert.deepEqual(weaponReach("Fire bolt"), {});
  const extras = cleanExtras({ macros: [{ label: "Longbow", hit: "1d20+5", damage: "1d8+3", range: 150, long: 600 }, { label: "Old", hit: "+2" }] });
  assert.equal(extras.macros[0].range, 150);
  assert.equal(extras.macros[1].range, undefined);
});

test("attack bands: reach, normal range, long range, out of range, unknown", () => {
  const spear = { reach: 5, range: 20, long: 60 };
  assert.equal(attackBand(spear, 5), "reach");
  assert.equal(attackBand(spear, 15), "near");
  assert.equal(attackBand(spear, 40), "long");
  assert.equal(attackBand(spear, 65), "out");
  assert.equal(attackBand({ reach: 10 }, 15), "out");
  assert.equal(attackBand({}, 15), "unknown");
  assert.equal(attackBand(spear, null), "unknown");
});

function scene() {
  const order = cleanOrder({
    combatants: [
      { id: "archer", name: "Archer", seat: "Ann", hp: 10 },
      { id: "goblin", name: "Goblin", hp: 7 },
      { id: "orc", name: "Orc", hp: 15 },
      { id: "sneak", name: "Sneak", seat: "Bo", hp: 10, hidden: true },
    ],
  });
  const map = cleanMap({
    tokens: [
      { id: "a".repeat(16), name: "Archer", kind: "pc", seat: "Ann", x: 0, y: 0, combatantId: "archer" },
      { id: "b".repeat(16), name: "Goblin", x: 1, y: 1, combatantId: "goblin" },
      { id: "c".repeat(16), name: "Orc", x: 12, y: 0, combatantId: "orc" },
      { id: "d".repeat(16), name: "Sneak", kind: "pc", seat: "Bo", x: 3, y: 0, combatantId: "sneak", hidden: true },
    ],
  });
  return { order, map };
}

test("a hostile creature within 5 ft gives a ranged attack disadvantage, unless it cannot see or act", () => {
  const { order, map } = scene();
  const archer = order.combatants[0];
  const bow = { range: 80, long: 320 };
  const orc = targetOptions({ attacker: archer, attack: bow, order, map }).find((option) => option.id === "orc");
  assert.equal(orc.feet, 60);
  assert.equal(orc.band, "near");
  assert.deepEqual(orc.disadvantage, ["Goblin is within 5 ft"]);
  order.combatants[1].marks = ["blinded"];
  assert.equal(closeFoe({ attacker: archer, order, map }), null);
  order.combatants[1].marks = ["stunned"];
  assert.equal(closeFoe({ attacker: archer, order, map }), null);
  order.combatants[1].marks = [];
  const sword = targetOptions({ attacker: archer, attack: { reach: 5 }, order, map }).find((option) => option.id === "goblin");
  assert.deepEqual([sword.band, sword.disadvantage], ["reach", []]);
});

test("hidden heroes are left out of creature targets unless the DM asks", () => {
  const { order, map } = scene();
  const goblin = order.combatants[1];
  assert.deepEqual(targetOptions({ attacker: goblin, attack: { reach: 5 }, order, map }).map((option) => option.id), ["archer", "orc"]);
  assert.ok(targetOptions({ attacker: goblin, attack: { reach: 5 }, order, map, hiddenHeroes: true }).some((option) => option.id === "sneak"));
});

test("with no map or no linked token, targets still list without distance", () => {
  const { order } = scene();
  const options = targetOptions({ attacker: order.combatants[0], attack: { reach: 5 }, order, map: null });
  assert.deepEqual(options.map((option) => [option.feet, option.band]), [[null, "unknown"], [null, "unknown"]]);
  assert.deepEqual(targetOptions({ attacker: null, attack: {}, order, map: null }).length, 3);
});

test("old maps and tokens load with the default rule and no elevation", () => {
  const map = cleanMap({ cols: 10, rows: 10, tokens: [{ id: "a".repeat(16), name: "Old", x: 1, y: 1 }] });
  assert.equal(map.diagonals, "5");
  assert.equal(map.tokens[0].elevation, undefined);
  assert.equal(cleanToken({ id: "a".repeat(16), name: "Bird", elevation: 30 }, 5, 5).elevation, 30);
  assert.equal(cleanMap({ diagonals: "5105" }).diagonals, "5105");
  assert.equal(cleanMap({ diagonals: "7" }).diagonals, "5");
});
