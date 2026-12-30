import assert from "node:assert/strict";
import test from "node:test";
import { areaCells, cleanArea, rowsInArea } from "../src/areas.js";
import { conditionEdges, rollModeFor, targetOptions, targetText } from "../src/distance.js";
import { cleanMap } from "../src/mapgrid.js";
import { multiattackPlan, SRD_MONSTERS, monsterRows } from "../src/monsters.js";
import { cleanOrder, playerOrder } from "../src/order.js";
import { practiceFight } from "../src/practice.js";
import { coverBonus, landHeld } from "../src/prompts.js";
import { pushStep, takeStep, undoPlan, UNDO_CAP } from "../src/undo.js";

const cellsOf = (area, cols = 20, rows = 15) => areaCells(area, cols, rows).map((cell) => [cell % cols, Math.floor(cell / cols)]);
const row = (id, name, marks = []) => ({ id, name, seat: "", init: 10, hp: 10, maxHp: 10, marks, order: 1 });

test("conditions give advantage or disadvantage, and both cancel", () => {
  const ogre = row("o", "Ogre");
  const prone = row("m", "Mira", ["prone"]);
  assert.deepEqual(conditionEdges({ attacker: ogre, target: prone, feet: 5 }).advantage, ["Mira is prone"]);
  assert.deepEqual(conditionEdges({ attacker: ogre, target: prone, feet: 30 }).disadvantage, ["Mira is prone and farther than 5 ft"]);
  const poisoned = row("o", "Ogre", ["poisoned"]);
  const stunned = row("m", "Mira", ["stunned"]);
  const both = conditionEdges({ attacker: poisoned, target: stunned, feet: 5 });
  assert.equal(rollModeFor(both), "normal");
  assert.equal(rollModeFor({ advantage: [], disadvantage: ["x"] }), "disadvantage");
  assert.equal(conditionEdges({ attacker: ogre, target: row("m", "Mira", ["unconscious"]), feet: 5 }).autoCrit, true);
  assert.equal(conditionEdges({ attacker: ogre, target: row("m", "Mira", ["unconscious"]), feet: 10 }).autoCrit, false);
  assert.deepEqual(conditionEdges({ attacker: row("o", "Ogre", ["invisible"]), target: row("m", "Mira"), feet: 5 }).advantage, ["Ogre is invisible"]);
});

test("the target list carries the roll mode, and says why", () => {
  const order = { combatants: [{ ...row("o", "Ogre"), attacks: [] }, row("m", "Mira", ["restrained"])] };
  const map = { cols: 20, rows: 15, tokens: [{ id: "t1", combatantId: "o", x: 0, y: 0, size: 1 }, { id: "t2", combatantId: "m", x: 1, y: 0, size: 1 }] };
  const [option] = targetOptions({ attacker: order.combatants[0], attack: { reach: 5 }, order, map });
  assert.equal(option.mode, "advantage");
  assert.match(targetText(option), /advantage: Mira is restrained/);
});

test("spell areas cover the squares their shape reaches", () => {
  assert.equal(cleanArea({ shape: "blob", x: 1, y: 1 }, 20, 15), null);
  assert.deepEqual(cleanArea({ shape: "line", size: 33, x: 99, y: 2 }, 20, 15), { shape: "line", size: 30, x: 19, y: 2, tx: 19, ty: 2 });
  const sphere = cellsOf({ shape: "sphere", size: 10, x: 5, y: 5, tx: 5, ty: 5 });
  assert.equal(sphere.length, 13, "a 10 ft radius: the center and two squares out each way, rounded");
  assert.deepEqual(cellsOf({ shape: "line", size: 15, x: 2, y: 2, tx: 9, ty: 2 }), [[3, 2], [4, 2], [5, 2]]);
  const cone = cellsOf({ shape: "cone", size: 15, x: 2, y: 5, tx: 9, ty: 5 });
  assert.ok(!cone.some(([x, y]) => x === 2 && y === 5), "a cone leaves out the caster's square");
  assert.ok(cone.some(([x, y]) => x === 5 && y === 5) && cone.some(([x, y]) => x === 5 && y === 6));
  assert.ok(cone.every(([x]) => x > 2 && x <= 5));
  assert.equal(cellsOf({ shape: "cube", size: 10, x: 3, y: 3, tx: 0, ty: 0 }).length, 4);
  assert.deepEqual(cellsOf({ shape: "cube", size: 10, x: 0, y: 0, tx: 0, ty: 0 }), [[0, 0], [1, 0], [0, 1], [1, 1]]);
});

test("rows inside an area are the tokens touching it, any size", () => {
  const map = cleanMap({
    tokens: [
      { id: "a".repeat(16), name: "Goblin", x: 4, y: 2, combatantId: "g1" },
      { id: "b".repeat(16), name: "Ogre", x: 6, y: 3, size: 2, combatantId: "o1" },
      { id: "c".repeat(16), name: "Crate", x: 3, y: 2 },
    ],
  });
  assert.deepEqual(rowsInArea(map, { shape: "line", size: 30, x: 2, y: 2, tx: 9, ty: 2 }), ["g1"]);
  assert.deepEqual(rowsInArea(map, { shape: "line", size: 30, x: 2, y: 4, tx: 9, ty: 4 }), ["o1"]);
  assert.equal(cleanMap({}).area, null, "old maps have no area");
});

test("Multiattack reads the stat block, and order rows keep it from players", () => {
  const attacks = [{ name: "Bite" }, { name: "Claw" }, { name: "Tail" }];
  assert.deepEqual(multiattackPlan("It then makes three attacks: one with its bite and two with its claws.", attacks), [0, 1, 1]);
  assert.deepEqual(multiattackPlan("The giant makes two greatclub attacks.", [{ name: "Greatclub" }, { name: "Rock" }]), [0, 0]);
  assert.deepEqual(multiattackPlan("The orc makes two attacks.", [{ name: "Greataxe" }]), [0, 0]);
  assert.deepEqual(multiattackPlan("Something else.", attacks), []);
  const dragon = SRD_MONSTERS.find((monster) => monster.name === "Adult red dragon");
  const [made] = monsterRows(dragon, { rollD20: () => 10 });
  assert.deepEqual(made.multiattack, [0, 1, 1]);
  const order = cleanOrder({ combatants: [{ ...made, multiattack: [0, 1, 9, "x"] }] });
  assert.deepEqual(order.combatants[0].multiattack, [0, 1], "out-of-range steps drop");
  assert.equal(playerOrder(order).combatants[0]?.multiattack, undefined);
});

test("cover is +2 or +5, and a held Shield counts it", () => {
  assert.deepEqual([coverBonus(2), coverBonus(5), coverBonus(3), coverBonus("5")], [2, 5, 0, 0]);
  const order = { combatants: [{ id: "m", name: "Mira", ac: 14, hp: 20, maxHp: 20, marks: [] }] };
  assert.match(landHeld(order, { target: "m", held: { attack: "Bite", total: 20, natural: 12, damage: 5, cover: 2 } }, 5), /misses Mira: 20 against AC 21/);
});

test("undo puts the order back and lists what the server must undo", () => {
  const order = { combatants: [row("o", "Ogre"), row("m", "Mira")] };
  const map = { tokens: [{ id: "t", x: 1, y: 1 }] };
  const combat = { reactions: {}, moved: {}, prompts: [{ id: "p1", status: "pending" }] };
  const step = takeStep({ label: "Move Ogre", order, combat, map });
  order.combatants[1].hp = 2;
  const plan = undoPlan(step, {
    combat: { reactions: { m: true }, moved: { o: 15 }, prompts: [{ id: "p1", status: "pending" }, { id: "p2", status: "pending" }, { id: "p3", status: "yes" }] },
    map: { tokens: [{ id: "t", x: 4, y: 1 }] },
  });
  assert.equal(plan.order.combatants[1].hp, 10);
  assert.deepEqual(plan.reactions, [{ id: "m", used: false }]);
  assert.deepEqual(plan.moved, [{ id: "o", feet: 0 }]);
  assert.deepEqual(plan.tokens, [{ id: "t", x: 1, y: 1, elevation: 0 }]);
  assert.deepEqual(plan.skip, ["p2"], "only a prompt the step raised, still waiting");
  let stack = [];
  for (let i = 0; i < UNDO_CAP + 3; i += 1) stack = pushStep(stack, { ...step, label: String(i) });
  assert.equal(pushStep([step], { ...step, at: step.at + 1000 }).length, 1, "quick taps of the same thing are one step");
  assert.equal(pushStep([step], { ...step, at: step.at + 9000 }).length, 2);
  assert.equal(stack.length, UNDO_CAP);
  assert.equal(stack.at(-1).label, String(UNDO_CAP + 2));
});

test("a practice fight has heroes on one side and monsters on the other, all on the map", () => {
  const { rows, tokens } = practiceFight(() => 10);
  const order = cleanOrder({ combatants: rows });
  assert.equal(order.combatants.length, 7);
  assert.ok(order.combatants.every((person) => person.attacks?.length));
  assert.equal(tokens.filter((token) => token.kind === "pc").length, 3);
  assert.equal(tokens.length, rows.length);
  assert.ok(tokens.every((token) => rows.some((person) => person.id === token.combatantId)));
  const map = cleanMap({ tokens: tokens.map((token, index) => ({ ...token, id: index.toString(16).padStart(16, "0") })) });
  assert.equal(map.tokens.length, 7, "every token fits the default map");
});
