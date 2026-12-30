import assert from "node:assert/strict";
import test from "node:test";
import { areaCells, cleanArea, rowsInArea } from "../src/areas.js";
import { conditionEdges, rollModeFor, targetOptions, targetText } from "../src/distance.js";
import { cleanMap } from "../src/mapgrid.js";
import { multiattackPlan, SRD_MONSTERS, monsterRows } from "../src/monsters.js";
import { cleanOrder, playerOrder } from "../src/order.js";
import { practiceFight } from "../src/practice.js";
import { coverBonus, landHeld } from "../src/prompts.js";
import { noteAfter, pushStep, stateOf, takeStep, undoPlan, UNDO_CAP } from "../src/undo.js";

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

test("undo takes back only what the DM's step changed, and leaves later changes alone", () => {
  const order = { round: 2, combatants: [row("o", "Ogre"), row("m", "Mira"), row("t", "Tam")] };
  const map = { tokens: [{ id: "t1", x: 1, y: 1 }, { id: "t2", x: 5, y: 5 }] };
  const combat = { reactions: { m: false }, moved: {}, prompts: [{ id: "p1", status: "pending" }] };
  let stack = pushStep([], takeStep({ label: "Ogre's Greatclub", order, combat, map, at: 1000 }));
  // The step: Mira takes 8, the ogre's token walks, its move raises a prompt, Mira's reaction is spent.
  const afterOrder = { ...order, combatants: [row("o", "Ogre"), { ...row("m", "Mira"), hp: 2 }, row("t", "Tam")] };
  stack = noteAfter(stack, stateOf({ order: afterOrder }), 2000);
  stack = noteAfter(stack, { reactions: { m: true }, moved: { o: 15 }, prompts: ["p1", "p2"], tokens: { t1: { x: 4, y: 1, elevation: 0 }, t2: { x: 5, y: 5, elevation: 0 } } }, 2500);
  // Then, outside the step: Mira gets poisoned, Tam heals, Tam's token moves, a later prompt p3 appears.
  const now = {
    order: { ...afterOrder, combatants: [row("o", "Ogre"), { ...row("m", "Mira", ["poisoned"]), hp: 2 }, { ...row("t", "Tam"), hp: 4 }] },
    combat: { reactions: { m: true }, moved: { o: 15 }, prompts: [{ id: "p1", status: "pending" }, { id: "p2", status: "pending" }, { id: "p3", status: "pending" }] },
    map: { tokens: [{ id: "t1", x: 4, y: 1 }, { id: "t2", x: 9, y: 9 }] },
  };
  const plan = undoPlan(stack.at(-1), now);
  const mira = plan.order.combatants.find((person) => person.id === "m");
  assert.equal(mira.hp, 10, "the step's damage goes back");
  assert.deepEqual(mira.marks, ["poisoned"], "a mark added since stays");
  assert.equal(plan.order.combatants.find((person) => person.id === "t").hp, 4, "a row the step never touched stays as it is now");
  assert.deepEqual(plan.reactions, [{ id: "m", used: false }]);
  assert.deepEqual(plan.moved, [{ id: "o", feet: 0 }]);
  assert.deepEqual(plan.tokens, [{ id: "t1", x: 1, y: 1, elevation: 0 }], "only the token the step moved");
  assert.deepEqual(plan.skip, ["p2"], "only the prompt the step raised");
  const added = undoPlan({ ...takeStep({ label: "Add", order, combat, map }), after: { ...stateOf({ order: { ...order, combatants: [...order.combatants, row("g", "Goblin")] }, combat, map }) } }, { order: { ...order, combatants: [...order.combatants, row("g", "Goblin")] }, combat, map });
  assert.ok(!added.order.combatants.some((person) => person.id === "g"), "a row the step added goes");
  assert.equal(noteAfter(stack, {}, 1000 + 10 * 60 * 1000), stack, "long after the step, nothing more counts as it");
  let many = [];
  for (let i = 0; i < UNDO_CAP + 3; i += 1) many = pushStep(many, takeStep({ label: String(i), order, combat, map, at: i }));
  assert.equal(many.length, UNDO_CAP);
  const one = takeStep({ label: "x", order, combat, map, at: 0 });
  assert.equal(pushStep([one], { ...one, at: 1000 }).length, 1, "quick taps of the same thing are one step");
  assert.equal(pushStep([one], { ...one, at: 9000 }).length, 2);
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

test("fog of war: hero tokens clear the fog around them, and it stays clear", async () => {
  const { revealAround, REVEAL_FEET } = await import("../src/mapgrid.js");
  const map = cleanMap({ cols: 10, rows: 10, fog: "1".repeat(100), reveal: 10, tokens: [{ id: "a".repeat(16), name: "Mira", kind: "pc", x: 5, y: 5 }, { id: "b".repeat(16), name: "Orc", kind: "foe", x: 0, y: 0 }] });
  const fog = revealAround(map);
  const open = (x, y) => fog[y * 10 + x] === "0";
  assert.ok(open(5, 5) && open(7, 5) && open(5, 3), "10 ft: two squares each way");
  assert.ok(!open(8, 5) && !open(7, 7), "not past 10 ft, and not the far diagonal");
  assert.ok(!open(0, 0), "a foe clears nothing");
  assert.equal(revealAround({ ...map, reveal: 0 }), map.fog);
  assert.equal(cleanMap({ reveal: 25 }).reveal, 0, "only the offered distances");
  assert.ok(REVEAL_FEET.includes(30));
});

test("a fight that ends leaves a card with rounds, damage, who went down, the big hits, and the XP", async () => {
  const { followOrder } = await import("../src/combatstate.js");
  const { fightXp, summaryLines } = await import("../src/fightcard.js");
  const start = cleanOrder({ started: true, round: 1, activeId: "mira", combatants: [
    { id: "mira", name: "Mira", seat: "Ann", hp: 20, maxHp: 20, init: 15 },
    { id: "gob", name: "Goblin", ref: "Goblin", hp: 7, maxHp: 7, init: 12 },
    { id: "ogre", name: "Ogre", ref: "Ogre", hp: 59, maxHp: 59, init: 8 },
  ] });
  let combat = followOrder(null, start, { now: 0 });
  assert.equal(combat.fight.hp.mira, 20, "hit points are noted when the fight starts");
  combat.fight.hits.push({ by: "Ogre", to: "Mira", what: "Greatclub", amount: 13 });
  const hurt = cleanOrder({ ...start, round: 4, combatants: start.combatants.map((person) => ({ ...person, hp: { mira: 0, gob: 0, ogre: 30 }[person.id] })) });
  combat = followOrder(combat, hurt, { now: 60000 });
  const ended = followOrder(combat, cleanOrder({ ...hurt, started: false, round: 1, activeId: null }), {
    now: 6 * 60000,
    events: [{ at: 30000, name: "Ann", summary: "Ann rolled 18 for Rapier damage.", total: 18 }, { at: 30000, name: "Ann", summary: "Ann rolled 99 for Rapier damage.", total: 99, secret: true }],
  });
  assert.equal(ended.fight, null);
  const card = ended.summary;
  assert.equal(card.rounds, 4);
  assert.equal(card.minutes, 6);
  assert.deepEqual(card.hits.map((hit) => hit.amount), [18, 13], "the biggest first, and a secret roll is left out");
  assert.deepEqual(card.defeated, [{ name: "Goblin", ref: "Goblin" }]);
  const lines = summaryLines(card);
  assert.match(lines[0], /4 rounds, about 6 minutes/);
  assert.ok(lines.some((line) => /party took: Mira \(20\)/.test(line)));
  assert.ok(lines.some((line) => /Went down: Mira, Goblin/.test(line)));
  assert.ok(lines.some((line) => /Ann's Rapier for 18/.test(line)));
  const xp = fightXp([...card.defeated, { name: "Thing", ref: "" }], (ref) => (ref === "Goblin" ? "1/4" : ""), 3);
  assert.deepEqual([xp.total, xp.each, xp.unknown], [50, 16, ["Thing"]]);
  assert.equal(followOrder(ended, cleanOrder({ combatants: [] })).summary.at, card.at, "the card stays until the next fight ends");
});

test("a saved encounter keeps the creatures, their spots, the hidden ones, and the fog, and starts fresh", async () => {
  const { captureScene, cleanScene, fogCells, sceneLines, sceneStart } = await import("../src/scenes.js");
  const { cleanStory } = await import("../src/dmstory.js").catch(() => ({}));
  const order = cleanOrder({ started: false, combatants: [
    { id: "hero", name: "Mira", seat: "Ann", hp: 20, maxHp: 20 },
    { id: "npc", name: "Brann", hp: 28, maxHp: 28 },
    { id: "g1", name: "Goblin 1", ref: "Goblin", hp: 3, maxHp: 7, bonus: 2, mods: { dex: 2 } },
    { id: "g2", name: "Goblin 2", ref: "Goblin", hp: 7, maxHp: 7, bonus: 2, mods: { dex: 2 }, hidden: true },
  ] });
  const map = cleanMap({ cols: 8, rows: 6, fog: "1".repeat(8) + "0".repeat(40), reveal: 30, tokens: [
    { id: "a".repeat(16), name: "Mira", kind: "pc", seat: "Ann", x: 0, y: 5 },
    { id: "d".repeat(16), name: "Brann", kind: "pc", combatantId: "npc", x: 1, y: 5 },
    { id: "b".repeat(16), name: "Goblin 1", kind: "foe", combatantId: "g1", x: 3, y: 2 },
    { id: "c".repeat(16), name: "Goblin 2", kind: "foe", combatantId: "g2", x: 6, y: 0, hidden: true },
  ] });
  const scene = captureScene({ order, map });
  assert.equal(scene.creatures.length, 2, "heroes are never saved");
  assert.deepEqual(scene.creatures.map((item) => [item.token.x, item.token.y, item.token.hidden === true]), [[3, 2, false], [6, 0, true]]);
  assert.equal(sceneLines(scene), "2 Goblin");
  assert.deepEqual(cleanScene(JSON.parse(JSON.stringify(scene))), scene, "it survives being stored");
  assert.equal(cleanScene({ creatures: [] }), null);
  assert.equal(cleanScene(null), null);
  assert.deepEqual(fogCells(scene.fog), [0, 1, 2, 3, 4, 5, 6, 7]);
  let n = 0;
  const { rows, tokens } = sceneStart(scene, { makeId: () => `new-${n++}`, rollD20: () => 11, existing: order.combatants });
  assert.deepEqual(rows.map((row) => [row.id, row.hp, row.init, row.seat]), [["new-0", 7, 13, ""], ["new-1", 7, 13, ""]], "full hit points and one initiative roll per kind");
  assert.ok(rows[1].hidden, "a hidden row stays hidden");
  assert.deepEqual(tokens.map((token) => token.combatantId), ["new-0", "new-1"]);
  assert.equal(scene.reveal, 30);
  if (cleanStory) {
    const old = cleanStory({ sets: [{ name: "Wolves", lines: "3 Wolf" }] });
    assert.equal(old.sets[0].scene, undefined, "an old set still loads");
  }
});

test("the table's fight card leaves out a creature that is still hidden", async () => {
  const { combatFor, followOrder } = await import("../src/combatstate.js");
  const start = cleanOrder({ started: true, activeId: "mira", combatants: [
    { id: "mira", name: "Mira", seat: "Ann", hp: 20, maxHp: 20 },
    { id: "lurk", name: "Lurker", hp: 30, maxHp: 30, hidden: true },
  ] });
  let combat = followOrder(null, start, { now: 0 });
  combat.fight.hits.push({ by: "Lurker", to: "Mira", what: "Bite", amount: 9 });
  combat = followOrder(combat, cleanOrder({ ...start, started: false, activeId: null, combatants: start.combatants.map((p) => ({ ...p, hp: p.id === "mira" ? 11 : 30 })) }), { now: 1000 });
  const ann = combatFor(combat, start, { role: "player", name: "Ann" }).summary;
  assert.deepEqual(ann.rows.map((row) => row.name), ["Mira"]);
  assert.deepEqual(ann.hits, []);
  assert.equal(combatFor(combat, start, { role: "dm" }).summary.rows.length, 2);
});
