import assert from "node:assert/strict";
import test from "node:test";
import { TableError, TableRoom } from "../worker/room.js";
import { memoryStorage } from "../worker/memory-storage.js";
import { advanceTurn, cleanOrder, playerOrder } from "../src/order.js";
import { attackHits, cleanPrompt, cleanPrompts, legendaryCost, legendaryOptions, shieldOptions } from "../src/prompts.js";
import { fromLibrary, monsterRows, SRD_MONSTERS } from "../src/monsters.js";
import { targetOptions } from "../src/distance.js";
import { roll, typedFace, typedResult } from "../src/dice.js";

const refused = (message) => (error) => error instanceof TableError && error.message === message;
const SHIELD_SHEET = { character: { name: "Mira", extras: { spellbook: [{ name: "Shield", level: 1 }], slots: [{ max: 2, used: 0 }, { max: 1, used: 1 }] } } };

/**
 * Ann plays Mira (AC 14, knows Shield), Bo plays Tam. An ogre (reach 5) and a
 * giant (reach 10) stand on a 20 by 20 map. The fight starts on Mira's turn.
 */
async function arena() {
  const storage = memoryStorage();
  const table = new TableRoom(storage);
  const dm = await table.create();
  const ann = await table.join("", { name: "Ann" });
  const bo = await table.join("", { name: "Bo" });
  await table.update(ann.token, { name: "Ann", snapshot: SHIELD_SHEET });
  await table.rollInitiative(ann.token, { name: "Mira", init: 20, hp: 20, maxHp: 20, ac: 14 });
  await table.rollInitiative(bo.token, { name: "Tam", init: 3, hp: 20, maxHp: 20, ac: 12 });
  const order = (await table.view(dm)).order;
  order.combatants.push(
    { id: "ogre", name: "Ogre", init: 15, hp: 59, maxHp: 59, ac: 11, order: 8, attacks: [{ name: "Greatclub", hit: 6, damage: "2d8+4", reach: 5 }, { name: "Javelin", hit: 6, damage: "2d6+4", reach: 5, range: 30, long: 120 }] },
    { id: "giant", name: "Giant", init: 10, hp: 105, maxHp: 105, ac: 13, order: 9, attacks: [{ name: "Greatclub", hit: 8, damage: "3d8+5", reach: 10 }] },
  );
  await table.setOrder(dm, advanceTurn(order, 1).order);
  const ids = Object.fromEntries((await table.view(dm)).order.combatants.map((person) => [person.name, person.id]));
  await table.map(dm, { op: "show" });
  await table.map(dm, { op: "party" });
  await table.map(dm, { op: "token-add", name: "Ogre", combatantId: "ogre", x: 5, y: 5 });
  await table.map(dm, { op: "token-add", name: "Giant", combatantId: "giant", x: 15, y: 14 });
  const tokens = Object.fromEntries((await table.view(dm)).map.tokens.map((token) => [token.name, token.id]));
  const place = (name, x, y) => table.map(dm, { op: "token-move", id: tokens[name], x, y, kind: "teleport" });
  await place("Mira", 6, 5);
  await place("Bo", 0, 14);
  return { storage, table, dm, ann, bo, ids, tokens, place };
}

const pending = async (table, token) => ((await table.view(token)).combat?.prompts || []).filter((prompt) => prompt.status === "pending");

test("prompts clean up, and old fight state without them still loads", () => {
  assert.equal(cleanPrompt({ id: "x", kind: "shield" }), null);
  assert.equal(cleanPrompt({ id: "a".repeat(16), kind: "nope", to: "Ann", row: "r", options: [{ id: "x", label: "X" }] }), null);
  const prompt = cleanPrompt({ id: "a".repeat(16), kind: "shield", to: "Ann", row: "r", options: [{ id: "slot-1", label: "Yes", level: 1 }], status: "weird" });
  assert.equal(prompt.status, "pending");
  assert.deepEqual(cleanPrompts(null), []);
});

test("a natural 20 always hits and a natural 1 always misses", () => {
  assert.equal(attackHits(5, 20, 30), true);
  assert.equal(attackHits(40, 1, 10), false);
  assert.equal(attackHits(14, 10, 14), true);
  assert.equal(attackHits(13, 10, 14), false);
});

test("Shield needs the spell and a slot of level 1 or higher", () => {
  assert.deepEqual(shieldOptions(SHIELD_SHEET.character).map((option) => option.level), [1]);
  assert.deepEqual(shieldOptions({ extras: { spellbook: [{ name: "Shield" }], slots: [{ max: 2, used: 2 }] } }), []);
  assert.deepEqual(shieldOptions({ extras: { spellbook: [{ name: "Mage armor" }], slots: [{ max: 2, used: 0 }] } }), []);
  assert.deepEqual(shieldOptions(undefined), []);
});

test("legendary costs come from \"Costs 2 Actions\", and options stay within what is left", () => {
  assert.equal(legendaryCost("Wing Attack (Costs 2 Actions)"), 2);
  assert.equal(legendaryCost("Detect"), 1);
  const dragon = fromLibrary({
    name: "Dragon", ac: 19, hp: 256, actions: [], scores: {},
    legendary: [{ name: "", text: "The dragon can take 3 legendary actions." }, { name: "Detect.", text: "The dragon makes a Wisdom (Perception) check." }, { name: "Wing Attack (Costs 2 Actions).", text: "The dragon beats its wings." }],
    reactions: [{ name: "Parry.", text: "Adds 3 to its AC." }],
  });
  assert.deepEqual(dragon.legendText.map((entry) => [entry.name, entry.cost]), [["Detect", 1], ["Wing Attack (Costs 2 Actions)", 2]]);
  assert.equal(dragon.reactionText[0].name, "Parry");
  const row = cleanOrder({ combatants: [{ id: "d", name: "Dragon", hp: 9, legendary: { max: 3, used: 2 }, legendText: dragon.legendText, reactionText: dragon.reactionText }] }).combatants[0];
  assert.deepEqual(legendaryOptions(row).map((option) => option.label), ["Detect"]);
  assert.equal(playerOrder({ combatants: [row] }).combatants[0].legendText, undefined, "players never get stat block text");
  assert.equal(playerOrder({ combatants: [row] }).combatants[0].reactionText, undefined);
});

test("opportunity attack: walking out of a creature's reach asks the DM", async () => {
  const { table, dm, ann, bo, tokens } = await arena();
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 9, y: 5 });
  const asks = await pending(table, dm);
  assert.equal(asks.length, 1);
  assert.equal(asks[0].row, "ogre");
  assert.deepEqual(asks[0].options.map((option) => option.id), ["attack-0", "attack-1"]);
  assert.deepEqual(await pending(table, ann.token), [], "the hero is not told");
  assert.deepEqual(await pending(table, bo.token), []);
});

test("opportunity attack: moving within reach, Disengage, a teleport, or the DM's switch does not provoke", async () => {
  const { table, dm, ann, tokens, place } = await arena();
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 6, y: 6 });
  assert.equal((await pending(table, dm)).length, 0, "still next to the ogre");
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 9, y: 6, kind: "disengage" });
  assert.equal((await pending(table, dm)).length, 0);
  await place("Mira", 6, 5);
  await table.map(dm, { op: "token-move", id: tokens.Mira, x: 12, y: 5, kind: "teleport" });
  await place("Mira", 6, 5);
  await table.map(dm, { op: "token-move", id: tokens.Mira, x: 12, y: 5, noOpportunity: true });
  assert.equal((await pending(table, dm)).length, 0);
});

test("opportunity attack: a 10 ft reach holds at 10 ft and provokes past it", async () => {
  const { table, dm, ann, tokens, place } = await arena();
  await place("Mira", 15, 13);
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 15, y: 12 });
  assert.equal((await pending(table, dm)).length, 0, "5 ft to 10 ft stays in reach");
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 15, y: 11 });
  const [ask] = await pending(table, dm);
  assert.equal(ask.row, "giant");
});

test("a hero is asked when a creature leaves their reach, and only that hero sees it", async () => {
  const { table, dm, ann, bo, tokens } = await arena();
  await table.board(ann.token, { op: "end-turn" });
  await table.map(dm, { op: "token-move", id: tokens.Ogre, x: 1, y: 1 });
  const [ask] = await pending(table, ann.token);
  assert.equal(ask.kind, "opportunity");
  assert.equal(ask.held, undefined);
  assert.deepEqual(await pending(table, bo.token), []);
  const { token: watchToken } = await table.board(dm, { op: "watch-link" });
  assert.equal((await table.view(watchToken)).combat, undefined);
  await assert.rejects(() => table.combat(bo.token, { op: "answer", id: ask.id, option: "attack-0" }), refused("That prompt is not yours to answer."));
  const [first, second] = await Promise.allSettled([
    table.combat(ann.token, { op: "answer", id: ask.id, option: "attack-0" }),
    table.combat(ann.token, { op: "answer", id: ask.id, option: "attack-0" }),
  ]);
  assert.equal(first.status, "fulfilled");
  assert.equal(second.status, "rejected");
  assert.equal(second.reason.message, "That prompt is already answered.");
  assert.equal((await table.view(ann.token)).combat.reactions[(await table.view(dm)).order.combatants.find((person) => person.seat === "Ann").id], true);
});

test("a hidden creature leaving a hero's reach does not ask the hero", async () => {
  const { table, dm, ann, tokens } = await arena();
  await table.combat(dm, { op: "hide", id: "ogre", hidden: true });
  await table.board(ann.token, { op: "end-turn" });
  await table.map(dm, { op: "token-move", id: tokens.Ogre, x: 1, y: 1 });
  assert.deepEqual(await pending(table, ann.token), []);
});

test("expired prompts mean no and cannot be answered; a spent reaction stops another prompt", async () => {
  const { storage, table, dm, ann, tokens } = await arena();
  await table.board(ann.token, { op: "end-turn" });
  await table.map(dm, { op: "token-move", id: tokens.Ogre, x: 1, y: 1 });
  const [ask] = await pending(table, ann.token);
  const combat = await storage.get("combat");
  combat.prompts.find((prompt) => prompt.id === ask.id).expiresAt = Date.now() - 1;
  await storage.put("combat", combat);
  assert.equal((await table.view(ann.token)).combat.prompts[0].status, "expired");
  await assert.rejects(() => table.combat(ann.token, { op: "answer", id: ask.id, option: "attack-0" }), refused("That prompt timed out."));
  await table.combat(ann.token, { op: "reaction-use" });
  await table.map(dm, { op: "token-move", id: tokens.Ogre, x: 6, y: 6, kind: "teleport" });
  await table.map(dm, { op: "token-move", id: tokens.Ogre, x: 12, y: 12 });
  assert.deepEqual(await pending(table, ann.token), [], "no reaction, no prompt");
});

test("Shield turns a hit into a miss, holds the damage until then, and spends the reaction", async () => {
  const { table, dm, ann, ids } = await arena();
  const swing = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 12 });
  assert.equal(swing.hits, true);
  assert.ok(swing.held);
  assert.equal((await table.view(dm)).order.combatants.find((person) => person.id === ids.Mira).hp, 20, "the damage waits");
  const [ask] = await pending(table, ann.token);
  assert.equal(ask.kind, "shield");
  assert.equal(ask.held, undefined, "the player does not get the held numbers twice");
  const answer = await table.combat(ann.token, { op: "answer", id: ask.id, option: "slot-1" });
  assert.equal(answer.slot, 1, "the player's page spends a level 1 slot");
  assert.match(answer.prompt.result, /misses Mira: 17 against AC 19/);
  const view = await table.view(dm);
  assert.equal(view.order.combatants.find((person) => person.id === ids.Mira).hp, 20);
  assert.equal(view.combat.reactions[ids.Mira], true);
  assert.equal(view.combat.shield[ids.Mira], true);
  const next = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 18, natural: 12, damage: 9 });
  assert.deepEqual([next.hits, next.ac, next.held], [false, 19, undefined], "+5 AC lasts until the start of their next turn");
});

test("Shield that is not enough lets the hit land; a natural 20 is never offered Shield", async () => {
  const { table, dm, ann, ids } = await arena();
  await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 21, natural: 15, damage: 12 });
  const [ask] = await pending(table, ann.token);
  const answer = await table.combat(ann.token, { op: "answer", id: ask.id, option: "slot-1" });
  assert.match(answer.prompt.result, /hits Mira for 12, now 8\/20/);
  const { table: other, dm: dm2, ann: ann2, ids: ids2 } = await arena();
  const crit = await other.combat(dm2, { op: "attack", attacker: "ogre", target: ids2.Mira, attack: "Greatclub", total: 26, natural: 20, damage: 20 });
  assert.deepEqual([crit.hits, crit.held], [true, undefined]);
  assert.deepEqual(await pending(other, ann2.token), []);
});

test("saying no, or letting Shield time out, lands the held damage", async () => {
  const { storage, table, dm, ann, ids } = await arena();
  await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  const [ask] = await pending(table, ann.token);
  await table.combat(ann.token, { op: "answer", id: ask.id, option: "no" });
  assert.equal((await table.view(dm)).order.combatants.find((person) => person.id === ids.Mira).hp, 15);
  await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  const combat = await storage.get("combat");
  for (const prompt of combat.prompts) prompt.expiresAt = Date.now() - 1;
  await storage.put("combat", combat);
  assert.equal((await table.view(dm)).order.combatants.find((person) => person.id === ids.Mira).hp, 10);
});

test("a stale DM setOrder does not undo a reaction spent through a prompt", async () => {
  const { table, dm, ann, ids } = await arena();
  const stale = (await table.view(dm)).order;
  await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  const [ask] = await pending(table, ann.token);
  await table.combat(ann.token, { op: "answer", id: ask.id, option: "slot-1" });
  await table.setOrder(dm, stale);
  const view = await table.view(dm);
  assert.equal(view.combat.reactions[ids.Mira], true);
  assert.equal(view.combat.shield[ids.Mira], true);
});

test("legendary actions: the DM is asked at the end of another creature's turn, and costs count", async () => {
  const { table, dm } = await arena();
  const order = (await table.view(dm)).order;
  order.combatants.push({ id: "dragon", name: "Dragon", init: 1, hp: 200, maxHp: 200, ac: 19, order: 20, legendary: { max: 3, used: 0 }, legendText: [{ name: "Detect", cost: 1 }, { name: "Wing Attack", cost: 2 }] });
  await table.setOrder(dm, order);
  assert.equal((await pending(table, dm)).length, 0, "no turn ended yet");
  await table.setOrder(dm, advanceTurn((await table.view(dm)).order, 1).order);
  const [ask] = (await pending(table, dm)).filter((prompt) => prompt.kind === "legendary");
  assert.equal(ask.row, "dragon");
  assert.deepEqual(ask.options.map((option) => [option.label, option.cost || 1]), [["Detect", 1], ["Wing Attack (costs 2)", 2]]);
  await table.combat(dm, { op: "answer", id: ask.id, option: "legend-1" });
  assert.equal((await table.view(dm)).order.combatants.find((person) => person.id === "dragon").legendary.used, 2);
  await table.setOrder(dm, advanceTurn((await table.view(dm)).order, 1).order);
  const [again] = (await pending(table, dm)).filter((prompt) => prompt.kind === "legendary");
  assert.deepEqual(again.options.map((option) => option.label), ["Detect"]);
  const stunned = (await table.view(dm)).order;
  stunned.combatants.find((person) => person.id === "dragon").marks = ["stunned"];
  await table.setOrder(dm, stunned);
  await table.setOrder(dm, advanceTurn((await table.view(dm)).order, 1).order);
  assert.equal((await pending(table, dm)).filter((prompt) => prompt.kind === "legendary").length, 0, "not while incapacitated");
});

test("the DM can skip any prompt, and turn prompts off", async () => {
  const { table, dm, ann, ids } = await arena();
  await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  const [ask] = await pending(table, ann.token);
  await assert.rejects(() => table.combat(ann.token, { op: "skip", id: ask.id }), refused("Only the DM skips a prompt."));
  await table.combat(dm, { op: "skip", id: ask.id });
  assert.equal((await table.view(dm)).order.combatants.find((person) => person.id === ids.Mira).hp, 15);
  await table.combat(dm, { op: "prompt-settings", on: false });
  const swing = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  assert.deepEqual([swing.hits, swing.held], [true, undefined]);
  assert.equal((await table.view(dm)).combat.settings.on, false);
});

test("Shield ends at the start of the caster's next turn, when the reaction comes back", async () => {
  const { table, dm, ann, ids } = await arena();
  await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  const [ask] = await pending(table, ann.token);
  await table.combat(ann.token, { op: "answer", id: ask.id, option: "slot-1" });
  let order = (await table.view(dm)).order;
  for (let turn = 0; turn < order.combatants.length; turn += 1) {
    order = advanceTurn(order, 1).order;
    await table.setOrder(dm, order);
    const view = await table.view(dm);
    if (view.order.activeId === ids.Mira) {
      assert.equal(view.combat.shield[ids.Mira], undefined);
      assert.equal(view.combat.reactions[ids.Mira], false);
      return;
    }
    assert.equal(view.combat.shield[ids.Mira], true, "still up before Mira's turn");
  }
  assert.fail("Mira's turn never came round");
});

test("an opportunity attack prompt remembers where the mover stood, and the picker measures from there", async () => {
  const { table, dm, ann, tokens } = await arena();
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 12, y: 5 });
  const [ask] = await pending(table, dm);
  assert.deepEqual(ask.from, { x: 6, y: 5, elevation: 0 });
  const view = await table.view(dm);
  const ogre = view.order.combatants.find((person) => person.id === "ogre");
  const options = targetOptions({ attacker: ogre, attack: ogre.attacks[0], order: view.order, map: view.map, at: { id: ask.target, ...ask.from } });
  const mira = options.find((option) => option.id === ask.target);
  assert.deepEqual([mira.feet, mira.band], [5, "reach"]);
  const now = targetOptions({ attacker: ogre, attack: ogre.attacks[0], order: view.order, map: view.map }).find((option) => option.id === ask.target);
  assert.equal(now.band, "out");
});

test("the SRD adult red dragon's legendary prompt lists its real options and costs", () => {
  const dragon = SRD_MONSTERS.find((item) => item.name === "Adult red dragon");
  const [row] = monsterRows(dragon, { rollD20: () => 10 });
  const clean = cleanOrder({ combatants: [row] }).combatants[0];
  assert.deepEqual(legendaryOptions(clean).map((option) => [option.label, option.cost || 1]), [["Detect", 1], ["Tail Attack", 1], ["Wing Attack (Costs 2 Actions)", 2]]);
});

test("a typed d20 is the die that counts", () => {
  const result = roll({ count: 1, sides: 20, modifier: 5, rng: typedFace(13) });
  assert.equal(result.total, 18);
  for (let face = 1; face <= 20; face += 1) assert.equal(roll({ sides: 20, rng: typedFace(face) }).total, face);
});

test("a player who says don't ask is not prompted for opportunity attacks or Shield, and the hit lands", async () => {
  const { table, dm, ann, bo, ids, tokens } = await arena();
  await table.combat(ann.token, { op: "prompt-prefs", shield: false });
  const view = await table.view(ann.token);
  assert.deepEqual(view.combat.quiet, ["shield"]);
  assert.equal((await table.view(bo.token)).combat.quiet.length, 0, "Bo's own choice is untouched");
  const swing = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 17, natural: 11, damage: 5 });
  assert.deepEqual([swing.hits, swing.held], [true, undefined]);
  await table.combat(ann.token, { op: "prompt-prefs", opportunity: false });
  await table.board(ann.token, { op: "end-turn" });
  await table.map(dm, { op: "token-move", id: tokens.Ogre, x: 1, y: 1 });
  assert.deepEqual(await pending(table, ann.token), []);
  await table.combat(ann.token, { op: "prompt-prefs", opportunity: true, shield: true });
  assert.deepEqual((await table.view(ann.token)).combat.quiet, []);
});

test("legendary prompts wait without a timer, and a failed concentration save can keep concentrating", async () => {
  const { table, dm } = await arena();
  const order = (await table.view(dm)).order;
  order.combatants.push({ id: "dragon", name: "Dragon", init: 1, hp: 200, maxHp: 200, ac: 19, order: 20, marks: [], legendary: { max: 3, used: 0 }, uses: [{ name: "Legendary Resistance", kind: "day", max: 3, left: 3, resist: true }] });
  await table.setOrder(dm, order);
  await table.setOrder(dm, advanceTurn((await table.view(dm)).order, 1).order);
  const [legend] = (await pending(table, dm)).filter((prompt) => prompt.kind === "legendary");
  assert.equal(legend.expiresAt, 0);
  const offer = await table.combat(dm, { op: "resist-offer", id: "dragon", save: "Con", total: 7, refund: 0, keep: "concentrating" });
  const [ask] = offer.combat.prompts.filter((prompt) => prompt.kind === "resistance" && prompt.status === "pending");
  const answer = await table.combat(dm, { op: "answer", id: ask.id, option: "resist" });
  assert.match(answer.prompt.result, /keeps concentrating\. 2 left today/);
  assert.ok((await table.view(dm)).order.combatants.find((person) => person.id === "dragon").marks.includes("concentrating"));
});

test("a typed damage total must be one the dice can make", () => {
  assert.equal(typedResult({ count: 2, sides: 6, modifier: 3 }, 11).total, 11);
  assert.equal(typedResult({ count: 2, sides: 6, modifier: 3 }, 4), null);
  assert.equal(typedResult({ count: 2, sides: 6, modifier: 3 }, 16), null);
  assert.equal(typedResult({ count: 2, sides: 6, modifier: 3 }, "x"), null);
});

test("cover the DM picks raises the AC for that one attack, and a held Shield remembers it", async () => {
  const { table, dm, ann, ids } = await arena();
  const miss = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 15, natural: 9, damage: 9, cover: 2 });
  assert.deepEqual([miss.hits, miss.ac], [false, 16], "half cover: AC 14 + 2");
  const odd = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 15, natural: 9, damage: 9, cover: 3 });
  assert.deepEqual([odd.hits, odd.ac], [true, 14], "anything but 2 or 5 is no cover");
  await table.combat(ann.token, { op: "answer", id: (await pending(table, ann.token))[0].id, option: "no" });
  const held = await table.combat(dm, { op: "attack", attacker: "ogre", target: ids.Mira, attack: "Greatclub", total: 20, natural: 14, damage: 9, cover: 5 });
  assert.equal(held.ac, 19);
  assert.ok(held.held);
});

test("the DM places a spell area everyone can see, and clears it", async () => {
  const { table, dm, ann } = await arena();
  await table.map(dm, { op: "show", on: true });
  await table.map(dm, { op: "area", area: { shape: "cone", size: 15, x: 2, y: 2, tx: 6, ty: 2 } });
  assert.deepEqual((await table.view(ann.token)).map.area, { shape: "cone", size: 15, x: 2, y: 2, tx: 6, ty: 2 });
  await assert.rejects(() => table.map(ann.token, { op: "area", area: null }));
  await assert.rejects(() => table.map(dm, { op: "area", area: { shape: "blob", x: 1, y: 1 } }), refused("That area does not fit the map."));
  await table.map(dm, { op: "area", area: null });
  assert.equal((await table.view(dm)).map.area, null);
});

test("with fog of war on, a hero walking into the dark uncovers it for everyone, and the DM's brush still works", async () => {
  const { table, dm, ann, tokens } = await arena();
  await table.map(dm, { op: "fog", all: true, hidden: true });
  await table.map(dm, { op: "reveal", feet: 10 });
  const fogAt = async (x, y) => (await table.view(dm)).map.fog[y * 20 + x];
  assert.equal(await fogAt(6, 5), "0", "turning it on clears around the heroes at once");
  await table.map(ann.token, { op: "token-move", id: tokens.Mira, x: 7, y: 5 });
  assert.equal(await fogAt(9, 5), "0");
  assert.equal(await fogAt(4, 5), "0", "where Mira was stays clear");
  await table.map(dm, { op: "fog", cells: [7 * 1 + 5 * 20], hidden: true });
  assert.equal(await fogAt(7, 5), "1", "the DM can cover a hero on purpose");
});
