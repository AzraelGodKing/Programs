// The card after a fight: plain lines everyone reads, and for the DM the
// experience the defeated creatures are worth (2014 rules: the sum of their
// XP, split evenly; the encounter multiplier is for planning, not awards).

import { CR_XP } from "./encounter.js";
import { h } from "./dom.js";

const XP = new Map(CR_XP);

/** "4 rounds, about 6 minutes." and the rest, as lines. */
export function summaryLines(summary) {
  if (!summary) return [];
  const lines = [`${summary.rounds} ${summary.rounds === 1 ? "round" : "rounds"}${summary.minutes ? `, about ${summary.minutes} ${summary.minutes === 1 ? "minute" : "minutes"}` : ""}.`];
  const hurt = summary.rows.filter((row) => row.lost > 0);
  const side = (name) => hurt.filter((row) => row.side === name).map((row) => `${row.name} (${row.lost})`).join(", ");
  if (side("party")) lines.push(`Damage the party took: ${side("party")}.`);
  if (side("foe")) lines.push(`Damage dealt to foes: ${side("foe")}.`);
  const down = summary.rows.filter((row) => row.down).map((row) => row.name);
  if (down.length) lines.push(`Went down: ${down.join(", ")}.`);
  if (summary.hits.length) {
    lines.push(`Biggest hits: ${summary.hits.map((hit) => `${hit.by}${hit.what ? `'s ${hit.what.replace(/\s*damage$/i, "")}` : ""} for ${hit.amount}${hit.to ? ` on ${hit.to}` : ""}`).join("; ")}.`);
  }
  return lines;
}

/** Experience for the defeated creatures. crFor(ref) gives a challenge rating, or "" when unknown. */
export function fightXp(defeated, crFor, players = 0) {
  let total = 0;
  const unknown = [];
  let topCr = 0;
  for (const creature of defeated || []) {
    const cr = crFor(creature.ref || creature.name);
    if (!XP.has(cr)) {
      unknown.push(creature.name);
      continue;
    }
    total += XP.get(cr);
    topCr = Math.max(topCr, cr.includes("/") ? 0 : Number(cr));
  }
  return { total, each: players ? Math.floor(total / players) : total, unknown, topCr };
}

/** The card itself. `extra` is DM-only content, such as the hand-out buttons. Close is a [data-summary-close] button. */
export function summaryCard(summary, { extra = null } = {}) {
  return h("section", { class: "fight-summary-card", "aria-label": "Fight summary" }, [
    h("div", { class: "turn-actions" }, [
      h("strong", {}, "The fight is over"),
      h("button", { type: "button", class: "text-btn", "data-summary-close": String(summary.at) }, "Close"),
    ]),
    ...summaryLines(summary).map((line) => h("p", {}, line)),
    extra,
  ]);
}
