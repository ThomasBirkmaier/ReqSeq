// What the pages of the workspace area share (workspace.ts, settings.ts): paths, problems, buttons that run a command,
// and its answer.
import type { OutputOf } from "../api.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { focusNotice } from "../focus.js";
import { errorBox } from "../layout.js";

export type Problem = OutputOf<"workspace.check">["problems"][number];

/** The text of a path as ReqSeq wrote it, selectable. */
export const path = (text: string): HTMLElement => h("code", { class: "wpath" }, text);

export const problemList = (problems: readonly Problem[] | undefined): Child =>
  problems === undefined || problems.length === 0
    ? null
    : h(
        "ul",
        { class: "wproblems" },
        problems.map((p) =>
          h("li", { class: `sev-${p.severity}` }, h("span", { class: "sev" }, p.severity), p.message),
        ),
      );

/** The answer of a command: ReqSeq's sentence, then what the page adds. */
export const result = (answer: string, ...more: Child[]): HTMLElement =>
  h("div", { class: "notice wok", role: "status" }, h("p", null, answer), more);

/**
 * Runs `action` when `button` is pressed: the button waits, and the answer or the error goes into `out`, which
 * is a live region; until then `waiting` stands there. The answer takes the focus, since `out` can lie outside the
 * view.
 */
export function onPress(
  button: HTMLButtonElement,
  out: HTMLElement,
  action: () => Promise<HTMLElement | null>,
  waiting: string | null = null,
): void {
  button.addEventListener("click", () => {
    // Not `disabled`, which would take the focus from the button; a second press while it runs does nothing.
    if (button.getAttribute("aria-disabled") === "true") {
      return;
    }
    void (async () => {
      button.setAttribute("aria-disabled", "true");
      button.setAttribute("aria-busy", "true");
      out.replaceChildren(...(waiting === null ? [] : [h("p", { class: "note" }, waiting)]));
      try {
        const shown = await action();
        if (shown !== null) {
          out.replaceChildren(shown);
          // Unless the action moved the focus itself.
          if (document.activeElement === button || document.activeElement === document.body) {
            focusNotice(shown);
          }
        }
      } catch (error) {
        out.replaceChildren(errorBox(error));
      } finally {
        button.removeAttribute("aria-disabled");
        button.removeAttribute("aria-busy");
      }
    })();
  });
}

export const button = (text: string, primary = true): HTMLButtonElement =>
  h("button", { type: "button", class: primary ? "btn primary" : "btn" }, text);

/** The findings on the pinned ReqSeq version (SR-255 AK2, AK3), which the settings show next to it and
 * the page Problems links to the settings, where they are pinned. */
export const PIN_FINDINGS: readonly string[] = [
  "workspace.pinned-version-mismatch",
  "workspace.pinned-version-missing",
];
