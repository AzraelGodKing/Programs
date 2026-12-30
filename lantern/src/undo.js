// Undo on the DM screen: a short stack of the DM's own steps, each with how
// the fight stood before it and right after it. Undo takes back only what
// that step changed, field by field, so a player's change since then (their
// hit points, a mark, their token) stays. It never reaches a player's sheet.

export const UNDO_CAP = 10;

const clone = (value) => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The parts of the fight a step can change. */
export function stateOf({ order, combat, map }) {
  return {
    order: clone(order),
    reactions: Object.fromEntries(Object.entries(combat?.reactions || {}).map(([id, used]) => [id, used === true || used?.used === true])),
    moved: { ...(combat?.moved || {}) },
    tokens: Object.fromEntries((map?.tokens || []).map((token) => [token.id, { x: token.x, y: token.y, elevation: token.elevation || 0 }])),
    prompts: (combat?.prompts || []).map((prompt) => prompt.id),
  };
}

/** How things stood before one step. Its `after` is filled in as the step's own saves land. */
export function takeStep({ label, order, combat, map, at = Date.now() }) {
  return { label: String(label || "Last step").slice(0, 80), at, before: stateOf({ order, combat, map }), after: null, doneAt: at };
}

/**
 * Adds a step to the stack, newest last, keeping the last UNDO_CAP. Taps of
 * the same thing a few seconds apart, like −1 −1 −1, are one step.
 */
export function pushStep(stack, step, burstMs = 4000) {
  const last = stack[stack.length - 1];
  if (last && last.label === step.label && step.at - last.at <= burstMs) return [...stack.slice(0, -1), { ...last, at: step.at }];
  return [...stack, step].slice(-UNDO_CAP);
}

/**
 * Records how things stand after the newest step's own save. Only the DM's
 * screen calls this, right after it sends a change, and only for a few
 * minutes after the step, so a later poll never counts as the step.
 */
export function noteAfter(stack, state, now = Date.now(), windowMs = 3 * 60 * 1000) {
  const last = stack[stack.length - 1];
  if (!last || now - last.at > windowMs) return stack;
  const merged = { ...(last.after || clone(last.before)), ...state };
  return [...stack.slice(0, -1), { ...last, after: merged, doneAt: now }];
}

/** Puts back the fields one row or the order changed, leaving the rest as it is now. */
function revertFields(current, before, after) {
  const out = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (key === "combatants" || same(before[key], after[key])) continue;
    if (before[key] === undefined) delete out[key];
    else out[key] = clone(before[key]);
  }
  return out;
}

/**
 * What undoing a step takes: the order to save, and the server changes that
 * bring back reactions, movement, tokens, and prompts. Only what the step
 * changed goes back. A step with no `after` counts everything since it.
 */
export function undoPlan(step, current) {
  const now = stateOf(current);
  const before = step.before;
  const after = step.after ? { ...now, ...step.after } : now;
  const rowsOf = (order) => new Map((order?.combatants || []).map((person) => [person.id, person]));
  const was = rowsOf(before.order);
  const then = rowsOf(after.order);
  const order = revertFields(clone(now.order), before.order, after.order);
  let combatants = clone(now.order.combatants);
  for (const id of new Set([...was.keys(), ...then.keys()])) {
    const b = was.get(id);
    const a = then.get(id);
    if (b && !a) {
      if (!combatants.some((person) => person.id === id)) combatants.push(clone(b));
    } else if (!b && a) {
      combatants = combatants.filter((person) => person.id !== id);
    } else if (!same(a, b)) {
      combatants = combatants.map((person) => (person.id === id ? revertFields(person, b, a) : person));
    }
  }
  order.combatants = combatants;
  const live = new Set(combatants.map((person) => person.id));
  const changed = (key, keep) => [...new Set([...Object.keys(before[key]), ...Object.keys(after[key])])]
    .filter((id) => live.has(id) && keep(id));
  const reactions = changed("reactions", (id) => (before.reactions[id] === true) !== (after.reactions[id] === true) && (now.reactions[id] === true) !== (before.reactions[id] === true))
    .map((id) => ({ id, used: before.reactions[id] === true }));
  const moved = changed("moved", (id) => (before.moved[id] || 0) !== (after.moved[id] || 0) && (now.moved[id] || 0) !== (before.moved[id] || 0))
    .map((id) => ({ id, feet: before.moved[id] || 0 }));
  const tokens = Object.entries(before.tokens)
    .filter(([id, spot]) => after.tokens[id] && !same(spot, after.tokens[id]) && now.tokens[id] && !same(spot, now.tokens[id]))
    .map(([id, spot]) => ({ id, ...spot }));
  const had = new Set(before.prompts);
  const raised = new Set(after.prompts.filter((id) => !had.has(id)));
  const skip = (current.combat?.prompts || []).filter((prompt) => prompt.status === "pending" && raised.has(prompt.id)).map((prompt) => prompt.id);
  return { order, reactions, moved, tokens, skip };
}
