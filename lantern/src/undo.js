// Undo on the DM screen: a short stack of how the fight stood before each of
// the DM's own steps. Undo puts the order back as it was, and sends the
// server what else changed since: reactions, feet moved, token squares, and
// prompts the step raised. It never reaches a player's sheet.

export const UNDO_CAP = 10;

const clone = (value) => JSON.parse(JSON.stringify(value));

/** How things stood before one step. */
export function takeStep({ label, order, combat, map, at = Date.now() }) {
  return {
    label: String(label || "Last step").slice(0, 80),
    at,
    order: clone(order),
    reactions: { ...(combat?.reactions || {}) },
    moved: { ...(combat?.moved || {}) },
    tokens: (map?.tokens || []).map((token) => ({ id: token.id, x: token.x, y: token.y, elevation: token.elevation || 0 })),
    prompts: (combat?.prompts || []).map((prompt) => prompt.id),
  };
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
 * What undoing a step takes: the order to save, and the server changes
 * that bring reactions, movement, tokens, and prompts back.
 */
export function undoPlan(step, { combat, map }) {
  const rows = new Set(step.order.combatants.map((person) => person.id));
  const ids = new Set([...Object.keys(step.reactions), ...Object.keys(combat?.reactions || {})]);
  const reactions = [...ids]
    .filter((id) => rows.has(id) && (step.reactions[id] === true) !== (combat?.reactions?.[id] === true))
    .map((id) => ({ id, used: step.reactions[id] === true }));
  const movedIds = new Set([...Object.keys(step.moved), ...Object.keys(combat?.moved || {})]);
  const moved = [...movedIds]
    .filter((id) => rows.has(id) && (step.moved[id] || 0) !== (combat?.moved?.[id] || 0))
    .map((id) => ({ id, feet: step.moved[id] || 0 }));
  const now = new Map((map?.tokens || []).map((token) => [token.id, token]));
  const tokens = step.tokens.filter((token) => {
    const current = now.get(token.id);
    return current && (current.x !== token.x || current.y !== token.y || (current.elevation || 0) !== token.elevation);
  });
  const before = new Set(step.prompts);
  const skip = (combat?.prompts || []).filter((prompt) => prompt.status === "pending" && !before.has(prompt.id)).map((prompt) => prompt.id);
  return { order: clone(step.order), reactions, moved, tokens, skip };
}
