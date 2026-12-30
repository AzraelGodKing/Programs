import assert from "node:assert/strict";
import test from "node:test";
import { blankCombat, cleanCombat, combatFor, followOrder, incapacitated, setReaction } from "../src/combatstate.js";
import { cleanMap, cleanToken, linkTokens, mapFor, setHidden } from "../src/mapgrid.js";
import { advanceTurn, cleanOrder, playerOrder } from "../src/order.js";

const id = (n) => String(n).repeat(16).slice(0, 16);
const row = (name, extra = {}) => ({ id: name.toLowerCase().replace(/\s+/g, "-"), name, hp: 10, maxHp: 10, init: 10, ...extra });

test("tokens keep a valid combatant link and old tokens load without one", () => {
  assert.equal(cleanToken({ id: id(1), name: "Orc", combatantId: "orc-1" }, 10, 10).combatantId, "orc-1");
  assert.equal(cleanToken({ id: id(1), name: "Orc", combatantId: "no spaces!" }, 10, 10).combatantId, undefined);
  assert.equal(cleanToken({ id: id(1), name: "Orc" }, 10, 10).combatantId, undefined);
});

test("tokens link by seat, then by one exact name, and lose a link when the row goes", () => {
  const order = cleanOrder({ combatants: [row("Mira", { seat: "Ann" }), row("Goblin 1"), row("Bat"), row("Bat", { id: "bat-2" })] });
  const map = cleanMap({
    tokens: [
      { id: id(1), name: "Hero", kind: "pc", seat: "ann" },
      { id: id(2), name: "Goblin 1" },
      { id: id(3), name: "Bat" },
      { id: id(4), name: "Ghost", combatantId: "gone" },
    ],
  });
  const { map: linked, changed } = linkTokens(map, order);
  assert.equal(changed, true);
  assert.deepEqual(linked.tokens.map((token) => token.combatantId), ["mira", "goblin-1", undefined, undefined]);
  assert.equal(linkTokens(linked, order).changed, false);
});

test("a new link never reveals: if either side is hidden, both are", () => {
  const order = cleanOrder({ combatants: [row("Ogre", { hidden: true })] });
  const map = cleanMap({ tokens: [{ id: id(1), name: "Ogre" }] });
  const out = linkTokens(map, order);
  assert.equal(out.map.tokens[0].hidden, true);
  assert.equal(out.order.combatants[0].hidden, true);
});

test("one hidden switch changes the row and its tokens together", () => {
  const order = cleanOrder({ combatants: [row("Ogre")] });
  const map = cleanMap({ tokens: [{ id: id(1), name: "Ogre", combatantId: "ogre" }, { id: id(2), name: "Crate", kind: "thing" }] });
  const fromRow = setHidden(map, order, { rowId: "ogre" }, true);
  assert.equal(fromRow.order.combatants[0].hidden, true);
  assert.equal(fromRow.map.tokens[0].hidden, true);
  const fromToken = setHidden(fromRow.map, fromRow.order, { tokenId: id(1) }, false);
  assert.equal(fromToken.order.combatants[0].hidden, undefined);
  assert.equal(fromToken.map.tokens[0].hidden, undefined);
  const lone = setHidden(map, order, { tokenId: id(2) }, true);
  assert.equal(lone.map.tokens[1].hidden, true);
  assert.equal(setHidden(map, order, { rowId: "nobody" }, true), null);
});

test("a hidden hero stays on players' screens, marked, and leaves spectators'", () => {
  const order = cleanOrder({ activeId: "mira", started: true, combatants: [row("Mira", { seat: "Ann", hidden: true }), row("Ogre", { hidden: true }), row("Wolf")] });
  const players = playerOrder(order);
  assert.deepEqual(players.combatants.map((person) => [person.name, person.hidden === true]), [["Mira", true], ["Wolf", false]]);
  assert.equal(players.activeId, "mira");
  const watch = playerOrder(order, "watch");
  assert.deepEqual(watch.combatants.map((person) => person.name), ["Wolf"]);
  assert.equal(watch.hiddenTurn, true);
  const map = cleanMap({ on: true, tokens: [{ id: id(1), name: "Mira", kind: "pc", seat: "Ann", hidden: true }, { id: id(2), name: "Ogre", hidden: true }] });
  assert.deepEqual(mapFor(map, { role: "player", name: "Ann" }).tokens.map((token) => token.name), ["Mira"]);
  assert.deepEqual(mapFor(map, { role: "watch" }).tokens, []);
});

test("a reaction comes back at the start of its owner's own turn, once a round", () => {
  let order = cleanOrder({ combatants: [row("A", { init: 20 }), row("B", { init: 10 })] });
  order = advanceTurn(order, 1).order;
  let combat = followOrder(blankCombat(), order);
  combat = setReaction(combat, "b", true);
  combat = setReaction(combat, "a", true);
  order = advanceTurn(order, 1).order;
  combat = followOrder(combat, order);
  assert.equal(combat.reactions.b.used, false, "B's turn gives B's reaction back");
  assert.equal(combat.reactions.a.used, true);
  combat = setReaction(combat, "b", true);
  order = advanceTurn(order, -1).order;
  combat = followOrder(combat, order);
  assert.equal(combat.reactions.a.used, true, "Back to A does not refresh A");
  order = advanceTurn(order, 1).order;
  combat = followOrder(combat, order);
  assert.equal(combat.reactions.b.used, true, "Forward again in the same round does not refresh B");
  order = advanceTurn(order, 1).order;
  combat = followOrder(combat, order);
  assert.equal(order.round, 2);
  assert.equal(combat.reactions.a.used, false, "Round 2 refreshes A");
  order = advanceTurn(order, -1).order;
  combat = setReaction(followOrder(combat, order), "a", true);
  order = advanceTurn(order, 1).order;
  assert.equal(followOrder(combat, order).reactions.a.used, true, "Back across a round and forward again does not refresh");
});

test("rows that leave lose their state and a finished fight forgets it", () => {
  const order = cleanOrder({ started: true, activeId: "a", combatants: [row("A")] });
  const combat = cleanCombat({ reactions: { a: { used: true, reset: 1 }, gone: { used: true, reset: 1 } } });
  assert.deepEqual(Object.keys(followOrder(combat, order).reactions), ["a"]);
  assert.deepEqual(followOrder(combat, cleanOrder({ combatants: [row("A")] })), blankCombat());
  assert.deepEqual(cleanCombat(null), blankCombat());
  assert.deepEqual(cleanCombat({ reactions: { "bad id": { used: true } } }).reactions, {});
});

test("viewers get only their share of the fight state", () => {
  const order = cleanOrder({ combatants: [row("Mira", { seat: "Ann" }), row("Ogre")] });
  const combat = setReaction(blankCombat(), "ogre", true);
  const dm = combatFor(combat, order, { role: "dm" });
  assert.deepEqual([dm.reactions, dm.moved, dm.prompts, dm.settings], [{ mira: false, ogre: true }, {}, [], { on: true, seconds: 30, quiet: {} }]);
  assert.deepEqual(combatFor(combat, order, { role: "player", name: "ann" }).reactions, { mira: false });
  assert.equal(combatFor(combat, order, { role: "watch" }), null);
});

test("incapacitated covers the 2014 conditions and 0 hit points", () => {
  for (const mark of ["incapacitated", "stunned", "paralyzed", "petrified", "unconscious"]) assert.equal(incapacitated({ hp: 5, marks: [mark] }), mark);
  assert.equal(incapacitated({ hp: 0, marks: [] }), "unconscious");
  assert.equal(incapacitated({ hp: 5, marks: ["prone"] }), "");
});
