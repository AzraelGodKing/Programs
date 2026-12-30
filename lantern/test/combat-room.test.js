import assert from "node:assert/strict";
import test from "node:test";
import { TableError, TableRoom } from "../worker/room.js";
import { memoryStorage } from "../worker/memory-storage.js";

const refused = (message) => (error) => error instanceof TableError && error.message === message;

async function fightRoom() {
  const table = new TableRoom(memoryStorage());
  const dm = await table.create();
  const ann = await table.join("", { name: "Ann" });
  const bo = await table.join("", { name: "Bo" });
  await table.rollInitiative(ann.token, { name: "Mira", init: 18, hp: 20, maxHp: 20, ac: 14 });
  await table.rollInitiative(bo.token, { name: "Tam", init: 12, hp: 20, maxHp: 20, ac: 12 });
  const order = (await table.view(dm)).order;
  order.combatants.push({ id: "ogre-1", name: "Ogre", init: 15, hp: 59, maxHp: 59, ac: 11, hidden: true, order: 9 });
  order.combatants.push({ id: "wolf-1", name: "Wolf", init: 5, hp: 11, maxHp: 11, ac: 13, order: 10 });
  await table.setOrder(dm, order);
  const ids = Object.fromEntries((await table.view(dm)).order.combatants.map((person) => [person.name, person.id]));
  return { table, dm, ann, bo, ids };
}

async function step(table, dm, direction = 1) {
  const view = await table.view(dm);
  const { advanceTurn } = await import("../src/order.js");
  return table.setOrder(dm, advanceTurn(view.order, direction).order);
}

test("a player spends their reaction on the server, once", async () => {
  const { table, dm, ann, ids } = await fightRoom();
  await step(table, dm);
  const used = await table.combat(ann.token, { op: "reaction-use" });
  assert.deepEqual(used.combat.reactions, { [ids.Mira]: true });
  await assert.rejects(() => table.combat(ann.token, { op: "reaction-use" }), refused("That reaction is already used this round."));
  assert.equal((await table.view(dm)).combat.reactions[ids.Mira], true);
});

test("a stale DM setOrder does not restore a spent reaction or change hidden", async () => {
  const { table, dm, ann, ids } = await fightRoom();
  await step(table, dm);
  const stale = (await table.view(dm)).order;
  await table.combat(ann.token, { op: "reaction-use" });
  await table.combat(dm, { op: "hide", id: ids.Ogre, hidden: false });
  stale.combatants.find((person) => person.id === ids.Ogre).hidden = true;
  await table.setOrder(dm, stale);
  const view = await table.view(dm);
  assert.equal(view.combat.reactions[ids.Mira], true);
  assert.equal(view.order.combatants.find((person) => person.id === ids.Ogre).hidden, undefined);
});

test("reactions reset at their owner's turn, from end-turn or a DM step, and not on Back", async () => {
  const { table, dm, ann, bo, ids } = await fightRoom();
  await step(table, dm);
  await table.combat(bo.token, { op: "reaction-use" });
  await table.combat(ann.token, { op: "reaction-use" });
  await table.board(ann.token, { op: "end-turn" });
  await step(table, dm);
  let view = await table.view(dm);
  assert.equal(view.order.activeId, ids.Tam);
  assert.equal(view.combat.reactions[ids.Tam], false);
  assert.equal(view.combat.reactions[ids.Mira], true);
  await table.combat(bo.token, { op: "reaction-use" });
  await step(table, dm, -1);
  await step(table, dm, 1);
  view = await table.view(dm);
  assert.equal(view.combat.reactions[ids.Tam], true, "Back then Next in one round gives nothing back");
});

test("the DM can set any reaction, and an incapacitated player cannot react", async () => {
  const { table, dm, ann, ids } = await fightRoom();
  await step(table, dm);
  await table.combat(dm, { op: "reaction-use", id: ids.Ogre });
  await table.combat(dm, { op: "reaction-set", id: ids.Ogre, used: false });
  assert.equal((await table.view(dm)).combat.reactions[ids.Ogre], false);
  await assert.rejects(() => table.combat(ann.token, { op: "reaction-set", id: ids.Mira, used: false }), refused("Only the DM resets a reaction."));
  await table.setVitals(ann.token, { marks: ["stunned"] });
  await assert.rejects(() => table.combat(ann.token, { op: "reaction-use" }), refused("No reactions while stunned."));
});

test("players get their own reactions only, spectators none, and no hidden creature anywhere", async () => {
  const { table, dm, ann, ids } = await fightRoom();
  await table.map(dm, { op: "show" });
  await table.map(dm, { op: "token-add", name: "Ogre", combatantId: ids.Ogre });
  await table.map(dm, { op: "party" });
  const seen = await table.view(ann.token);
  assert.deepEqual(Object.keys(seen.combat.reactions), [ids.Mira]);
  assert.equal(JSON.stringify(seen.order).includes("Ogre"), false);
  assert.equal(JSON.stringify(seen.map).includes("Ogre"), false);
  const { token: watchToken } = await table.board(dm, { op: "watch-link" });
  const watch = await table.view(watchToken);
  assert.equal(watch.combat, undefined);
  assert.equal(JSON.stringify(watch).includes("Ogre"), false);
});

test("hiding from the order or the map hides both, and a hidden hero still sees themself", async () => {
  const { table, dm, ann, ids } = await fightRoom();
  await table.map(dm, { op: "show" });
  await table.map(dm, { op: "party" });
  let dmView = await table.view(dm);
  const mira = dmView.map.tokens.find((token) => token.seat === "Ann");
  assert.equal(mira.combatantId, ids.Mira, "party tokens link by seat");
  await table.map(dm, { op: "token-edit", id: mira.id, hidden: true });
  dmView = await table.view(dm);
  assert.equal(dmView.order.combatants.find((person) => person.id === ids.Mira).hidden, true);
  const own = await table.view(ann.token);
  assert.equal(own.order.combatants.find((person) => person.id === ids.Mira).hidden, true);
  assert.equal(own.map.tokens.find((token) => token.id === mira.id).hidden, true);
  await table.map(ann.token, { op: "token-move", id: mira.id, x: 3, y: 3 });
  const { token: watchToken } = await table.board(dm, { op: "watch-link" });
  const watch = await table.view(watchToken);
  assert.equal(watch.order.combatants.some((person) => person.id === ids.Mira), false);
  assert.equal(watch.map.tokens.some((token) => token.id === mira.id), false);
  await table.combat(dm, { op: "hide", id: ids.Mira, hidden: false });
  dmView = await table.view(dm);
  assert.equal(dmView.map.tokens.find((token) => token.id === mira.id).hidden, undefined);
});

test("removing a row clears its token's link", async () => {
  const { table, dm, ids } = await fightRoom();
  await table.map(dm, { op: "token-add", name: "Wolf", combatantId: ids.Wolf });
  const order = (await table.view(dm)).order;
  order.combatants = order.combatants.filter((person) => person.id !== ids.Wolf);
  await table.setOrder(dm, order);
  const wolf = (await table.view(dm)).map.tokens.find((token) => token.name === "Wolf");
  assert.equal(wolf.combatantId, undefined);
});

test("old tables without fight state or links still load", async () => {
  const storage = memoryStorage();
  const table = new TableRoom(storage);
  const dm = await table.create();
  await storage.put("order", { round: 2, activeId: "x", combatants: [{ id: "x", name: "Old", hp: 3 }] });
  await storage.put("map", { on: true, cols: 5, rows: 5, tokens: [{ id: "a".repeat(16), name: "Old", x: 1, y: 1 }] });
  const view = await table.view(dm);
  assert.deepEqual(view.combat.reactions, { x: false });
  await table.map(dm, { op: "show" });
  assert.equal((await table.view(dm)).map.tokens[0].combatantId, "x");
});

test("walking on your own turn counts against movement; teleports, shoves and other turns do not", async () => {
  const { table, dm, ann, ids } = await fightRoom();
  await table.map(dm, { op: "show" });
  await table.map(dm, { op: "party" });
  const mira = (await table.view(dm)).map.tokens.find((token) => token.seat === "Ann");
  await table.map(ann.token, { op: "token-move", id: mira.id, x: mira.x, y: mira.y + 2 });
  assert.equal((await table.view(dm)).combat.moved[ids.Mira], undefined, "before the fight starts nothing counts");
  await step(table, dm);
  const walked = await table.map(ann.token, { op: "token-move", id: mira.id, x: mira.x + 3, y: mira.y + 2 });
  assert.deepEqual(walked.moved, { id: ids.Mira, feet: 15 });
  await table.map(dm, { op: "token-move", id: mira.id, x: mira.x + 9, y: mira.y + 2, kind: "teleport" });
  await table.map(ann.token, { op: "token-move", id: mira.id, x: mira.x + 9, y: mira.y + 4, kind: "forced" });
  assert.equal((await table.view(ann.token)).combat.moved[ids.Mira], 25, "a player cannot call their own move forced");
  await table.combat(dm, { op: "move-set", id: ids.Mira, feet: 10 });
  assert.equal((await table.view(dm)).combat.moved[ids.Mira], 10);
  await table.board(ann.token, { op: "end-turn" });
  await table.map(dm, { op: "token-move", id: mira.id, x: 0, y: 0 });
  assert.equal((await table.view(dm)).combat.moved[ids.Mira], 10, "moving off your turn does not count");
  for (let turn = 0; turn < 4; turn += 1) await step(table, dm);
  assert.equal((await table.view(dm)).combat.moved[ids.Mira], undefined, "a new turn starts at 0");
});
