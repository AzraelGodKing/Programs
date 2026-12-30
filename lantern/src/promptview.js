// The "Do you want to react?" dialog, for the player seat and the DM screen.
// It shows one pending prompt with its choices, No, and a countdown. The
// server decides; this only paints and sends the answer.

import { h } from "./dom.js";

let dialog = null;
let shownId = "";
let ticker = null;

function ensureDialog() {
  if (dialog) return dialog;
  dialog = h("dialog", { class: "gear-dialog prompt-dialog", role: "alertdialog", "aria-labelledby": "prompt-title", "aria-describedby": "prompt-trigger" });
  document.body.append(dialog);
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  return dialog;
}

function secondsLeft(prompt, offset) {
  if (!prompt.expiresAt) return null;
  return Math.max(0, Math.ceil((prompt.expiresAt - (Date.now() + offset)) / 1000));
}

/**
 * Shows the oldest pending prompt from `prompts`, or closes the dialog when
 * there is none. `offset` is server time minus this clock. `onAnswer(prompt,
 * option)` sends the answer; option is "no" for No. `extra(prompt)` may add a
 * line, like who the prompt is for on the DM screen. Returns the prompt shown.
 */
export function paintPrompt({ prompts, offset = 0, onAnswer, onNew = () => {}, extra = () => null, typed = () => false, title = "Do you want to react?" }) {
  const pending = (prompts || []).filter((prompt) => prompt.status === "pending" && secondsLeft(prompt, offset) !== 0);
  const prompt = pending[0] || null;
  const box = ensureDialog();
  if (!prompt) {
    if (box.open) box.close();
    shownId = "";
    clearInterval(ticker);
    return null;
  }
  if (prompt.id === shownId && box.open) return prompt;
  shownId = prompt.id;
  const count = h("p", { class: "prompt-count hint", "aria-live": "off" });
  const paintCount = () => {
    const left = secondsLeft(prompt, offset);
    count.textContent = left == null ? "No time limit." : left > 0 ? `${left} seconds to answer. No answer means no.` : "Time is up.";
    if (left === 0) {
      clearInterval(ticker);
      if (box.open) box.close();
      shownId = "";
    }
  };
  // A roll made with physical dice can ride along with Yes: the d20 that was kept.
  const dieInput = typed(prompt) ? h("input", { type: "number", min: "1", max: "20", inputmode: "numeric", placeholder: "Roll here", "aria-describedby": "prompt-die-hint" }) : null;
  const answer = (option) => {
    for (const button of box.querySelectorAll("button")) button.disabled = true;
    const die = Number(dieInput?.value);
    void onAnswer(prompt, option, { die: Number.isInteger(die) && die >= 1 && die <= 20 ? die : null });
  };
  box.replaceChildren(
    h("h2", { id: "prompt-title" }, prompt.kind === "legendary" ? "Legendary action?" : title),
    h("p", { id: "prompt-trigger" }, prompt.trigger),
    extra(prompt) || "",
    dieInput ? h("label", {}, ["Rolled a real d20?", dieInput]) : "",
    dieInput ? h("p", { id: "prompt-die-hint", class: "hint" }, "Yes rolls the attack now. Type the d20 you kept, or leave it empty to roll here.") : "",
    count,
    h("div", { class: "turn-actions prompt-options" }, [
      ...prompt.options.map((option) => {
        const button = h("button", { type: "button", class: "btn primary" }, option.label);
        button.addEventListener("click", () => answer(option.id));
        return button;
      }),
      (() => {
        const button = h("button", { type: "button", class: "btn" }, "No");
        button.addEventListener("click", () => answer("no"));
        return button;
      })(),
    ]),
  );
  clearInterval(ticker);
  paintCount();
  ticker = setInterval(paintCount, 1000);
  if (!box.open) box.showModal();
  box.querySelector(".prompt-options button")?.focus();
  onNew(prompt);
  return prompt;
}
