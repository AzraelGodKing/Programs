import assert from "node:assert/strict";
import test from "node:test";
import { TableError, TableRoom } from "../worker/room.js";
import { memoryStorage } from "../worker/memory-storage.js";

test("a kept table survives the idle alarm, and only the DM can keep it", async () => {
  const storage = memoryStorage();
  const table = new TableRoom(storage, { ownerKey: "owner-secret" });
  const dm = await table.create();
  const ann = await table.join("", { name: "Ann" });
  assert.equal((await table.view(dm)).keep, false, "old and new tables expire by default");
  assert.equal((await table.view(ann.token)).keep, undefined, "players are not told");
  await assert.rejects(() => table.board(ann.token, { op: "keep", on: true }), (error) => error instanceof TableError);
  await assert.rejects(() => table.board(dm, { op: "keep", on: true }), /owner/, "a DM without the key can't");
  await assert.rejects(() => table.board(dm, { op: "keep", on: true, owner: "guess" }), /owner/);
  await table.board(dm, { op: "keep", on: true, owner: "owner-secret" });
  assert.equal(await table.expire(), false);
  assert.equal((await table.view(dm)).keep, true, "still there after the alarm");
  await table.board(dm, { op: "keep", on: false });
  assert.equal(await table.expire(), true);
  assert.equal(await table.view(dm), null, "gone once it is no longer kept");
});

test("with no owner key set, nobody can keep a table", async () => {
  const table = new TableRoom(memoryStorage());
  const dm = await table.create();
  await assert.rejects(() => table.board(dm, { op: "keep", on: true, owner: "" }), /owner/);
  assert.equal(await table.expire(), true);
});
