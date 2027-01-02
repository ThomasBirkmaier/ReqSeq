// The marks every page shows the same way: the verification status and the status pill.
import { h } from "./dom.js";
import { statusName, statusRole } from "./meaning.js";
import { store } from "./store.js";

/** `text` with each reference to an element as its words, where a line of a list has no place for the link. */
export const referencesAsWords = (text: string): string =>
  text.replace(/\[([^\]]*)\]\(reqseq:[^)]*\)/g, "$1");

/** The verification statuses of ReqSeq in words for people. */
export const VERIFICATION: Readonly<Record<string, string>> = {
  verified: "Verified",
  indirect: "Verified through children",
  open: "Not yet verified",
  outdated: "Evidence outdated",
  failed: "Failed",
};

export const verificationWord = (status: string): string => VERIFICATION[status] ?? status;

/** A verification mark: a dot in the colour of the status and its words. */
export const verificationMark = (status: string | undefined, text?: string): HTMLElement | null =>
  status === undefined ? null : h("span", { class: `st ${status}` }, text ?? verificationWord(status));

/** The verification of a row of a list as a bar at its edge; its words show on hover and are read out with the row. */
export const rowBar = (status: string | undefined): HTMLElement | null =>
  status === undefined
    ? null
    : h(
        "span",
        { class: `vbar ${status}`, title: verificationWord(status) },
        h("span", { class: "sr" }, ` ${verificationWord(status)}`),
      );

/** The status of an element in a row of a list or table: a word of one kind for every status. */
export const statusWord = (status: string | undefined): HTMLElement | null =>
  status === undefined
    ? null
    : h("span", { class: `ns st-${statusRole(store.mm, status) || "none"}` }, statusName(store.mm, status));

/** The status pill in the head of an element, coloured by the role of the status in the metamodel. */
export const statusPill = (status: string | undefined): HTMLElement | null =>
  status === undefined
    ? null
    : h("span", { class: `pill st-${statusRole(store.mm, status) || "none"}` }, statusName(store.mm, status));

/** Where an acceptance criterion applies, when it says so itself (SR-261): only in, or not in, the variants `names`. */
export const validityMark = (
  kind: string,
  names: readonly string[],
  title: string | null = null,
): HTMLElement =>
  h(
    "span",
    { class: `cv${kind === "only-in" ? " only" : ""}`, title },
    `${kind === "only-in" ? "Only in" : "Not in"} ${names.join(", ")}`,
  );

/** The ID of an element named in a line, before its title; its type only for assistive technology. */
export const idAndType = (shown: string, type: string): HTMLElement =>
  h(
    "span",
    { class: shown === "" ? "nk sr" : "nk" },
    shown,
    h("span", { class: "sr" }, `${shown === "" ? "" : " "}${type}`),
  );
