import assert from "node:assert/strict";
import test from "node:test";
import { TableError, TableRoom } from "../worker/room.js";
import { memoryStorage } from "../worker/memory-storage.js";
import { advanceTurn, cleanOrder, playerOrder } from "../src/order.js";
import { fromLibrary, monsterRows, SRD_MONSTERS } from "../src/monsters.js";
import { cleanUses, parseLimit, resourcesFrom, rollRecharges } from "../src/resources.js";

const refused = (message) => (error) => error instanceof TableError && error.message === message;

const DRAGON = {
  name: "Test dragon",
  ac: 18,
  hp: 150,
  scores: { dex: 10 },
  traits: [
    { name: "Legendary Resistance (3/Day).", text: "If the dragon fails a saving throw, it can choose to succeed instead." },
    { name: "Shapechanger.", text: "It can change shape once per long rest, maybe." },
    { name: "Odd Gift.", text: "Recharges after a Short or Long Rest." },
  ],
  actions: [
    { name: "Bite.", text: "Melee Weapon Attack: +10 to hit, reach 10 ft., one target. Hit: 17 (2d10 + 6) piercing damage." },
    { name: "Fire Breath (Recharge 5\u20136).", text: "The dragon exhales fire in a 30-foot cone." },
    { name: "Roar (Recharge 6).", text: "Each creature must make a save." },
    { name: "Wing Buffet (Recharge 5-6).", text: "The dragon beats its wings." },
    { name: "Fly.", text: "It can cast fly (1/Day)." },
  ],
};

test("recharge and per-day limits parse from names and text, with a hyphen or an en dash", () => {
  assert.deepEqual(parseLimit("Fire Breath (Recharge 5\u20136)"), { kind: "recharge", min: 5 });
  assert.deepEqual(parseLimit("Wing Buffet (Recharge 5-6)"), { kind: "recharge", min: 5 });
  assert.deepEqual(parseLimit("Roar (Recharge 6)"), { kind: "recharge", min: 6 });
  assert.deepEqual(parseLimit("Legendary Resistance (3/Day)"), { kind: "day", max: 3 });
  assert.deepEqual(parseLimit("Fly", "It can cast fly (1/Day)."), { kind: "day", max: 1 });
  assert.equal(parseLimit("Bite", "Melee Weapon Attack"), null);
});

test("a stat block's limited abilities become counters; text that does not parse stays plain", () => {
  const { uses, notes } = resourcesFrom(DRAGON);
  assert.deepEqual(uses.map((use) => [use.name, use.kind, use.left, use.resist === true]), [
    ["Legendary Resistance", "day", 3, true],
    ["Fire Breath", "recharge", 1, false],
    ["Roar", "recharge", 1, false],
    ["Wing Buffet", "recharge", 1, false],
    ["Fly", "day", 1, false],
  ]);
  assert.deepEqual(notes, ["Odd Gift: Recharges after a Short or Long Rest."]);
});

test("five goblins from one stat block keep separate counters", () => {
  const monster = fromLibrary(DRAGON);
  const rows = cleanOrder({ combatants: monsterRows(monster, { count: 5, rollD20: () => 10 }) }).combatants;
  rows[0].uses.find((use) => use.name === "Fire Breath").left = 0;
  assert.deepEqual(rows.map((row) => row.uses.find((use) => use.name === "Fire Breath").left), [0, 1, 1, 1, 1]);
  assert.equal(rows[0].useNotes.length, 1);
  assert.equal(playerOrder({ combatants: rows }).combatants[0].uses, undefined, "players never see creature resources");
  assert.equal(playerOrder({ combatants: rows }).combatants[0].useNotes, undefined);
});

test("the SRD red dragons carry Fire Breath and Legendary Resistance", () => {
  const dragon = SRD_MONSTERS.find((item) => item.name === "Adult red dragon");
  assert.deepEqual(dragon.uses.map((use) => [use.name, use.left]), [["Fire Breath", 1], ["Legendary Resistance", 3]]);
});

test("spent recharge abilities roll at the start of the creature's own turn, and say so", () => {
  const person = { name: "Dragon", uses: cleanUses([{ name: "Fire Breath", kind: "recharge", min: 5, left: 0 }, { name: "Roar", kind: "recharge", min: 6, left: 0 }, { name: "Bite", kind: "recharge", min: 5, left: 1 }]) };
  const rolls = [5, 5];
  const lines = rollRecharges(person, () => rolls.shift());
  assert.deepEqual(person.uses.map((use) => use.left), [1, 0, 1]);
  assert.deepEqual(lines, ["Dragon: Fire Breath recharge roll 5 (needs 5-6), recharged.", "Dragon: Roar recharge roll 5 (needs 6), not yet."]);
  const order = cleanOrder({
    started: true,
    round: 1,
    activeId: "a",
    combatants: [
      { id: "a", name: "Ann", init: 20, hp: 9, order: 1 },
      { id: "d", name: "Dragon", init: 10, hp: 99, order: 2, uses: [{ name: "Fire Breath", kind: "recharge", min: 5, left: 0 }] },
    ],
  });
  const step = advanceTurn(order, 1, 0, () => 6);
  assert.equal(step.order.combatants.find((row) => row.id === "d").uses[0].left, 1);
  assert.match(step.notes.join(" "), /Fire Breath recharge roll 6/);
  assert.equal(playerOrder(step.order).notes, undefined, "the roll is for the DM's log only");
  const back = advanceTurn({ ...order, activeId: "d" }, -1, 0, () => 6);
  assert.equal(back.notes.length, 0, "going Back rolls nothing");
});

test("old rows without counters still load, and bad counters are cleaned", () => {
  const row = cleanOrder({ combatants: [{ id: "x", name: "Old", hp: 5 }] }).combatants[0];
  assert.equal(row.uses, undefined);
  assert.deepEqual(cleanUses([{ name: "A", kind: "day", max: 3, left: 9 }, { name: "B", kind: "weird" }, { kind: "day" }]), [{ name: "A", kind: "day", max: 3, left: 3 }]);
});

async function resistTable() {
  const table = new TableRoom(memoryStorage());
  const dm = await table.create();
  const ann = await table.join("", { name: "Ann" });
  const rows = monsterRows(fromLibrary(DRAGON), { count: 2, rollD20: () => 10 });
  rows.forEach((row, index) => { row.id = `dragon-${index}`; });
  rows[0].hp = 100;
  await table.setOrder(dm, { started: true, round: 1, activeId: "dragon-1", combatants: rows });
  return { table, dm, ann };
}

test("a failed save offers the DM Legendary Resistance, and yes takes back the extra damage", async () => {
  const { table, dm, ann } = await resistTable();
  const offer = await table.combat(dm, { op: "resist-offer", id: "dragon-0", save: "Dex", total: 9, refund: 14 });
  assert.equal(offer.offered, true);
  const [ask] = offer.combat.prompts.filter((prompt) => prompt.status === "pending");
  assert.equal(ask.kind, "resistance");
  assert.deepEqual((await table.view(ann.token)).combat.prompts, [], "players never see it");
  await assert.rejects(() => table.combat(ann.token, { op: "answer", id: ask.id, option: "resist" }), refused("That prompt is not yours to answer."));
  const answer = await table.combat(dm, { op: "answer", id: ask.id, option: "resist" });
  assert.match(answer.prompt.result, /taking back 14 damage \(now 114\/150\)\. 2 left today/);
  const rows = (await table.view(dm)).order.combatants;
  assert.equal(rows[0].uses.find((use) => use.resist).left, 2);
  assert.equal(rows[1].uses.find((use) => use.resist).left, 3, "the other dragon keeps its own");
});

test("no Legendary Resistance left means no offer", async () => {
  const { table, dm } = await resistTable();
  const order = (await table.view(dm)).order;
  order.combatants[0].uses.find((use) => use.resist).left = 0;
  await table.setOrder(dm, order);
  const offer = await table.combat(dm, { op: "resist-offer", id: "dragon-0", save: "Dex", total: 9, refund: 14 });
  assert.equal(offer.offered, false);
  assert.equal(offer.combat.prompts.length, 0);
});
