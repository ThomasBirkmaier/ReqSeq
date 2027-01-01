// The requirements that are not verified, each with what is missing: on the check before a baseline (release.ts),
// so that a person sees why without opening each of them.
import "../css/not-verified.css";
import type { DataExportRowVerification } from "@reqseq/core";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { referencesAsWords, statusPill, verificationMark } from "../marks.js";
import { isInitial, isInvalid, reqWords, typeDef, typesWith } from "../meaning.js";
import { fromOf, hashOf } from "../router.js";
import type { ElementPart } from "../store.js";
import { el, hasVariants, refOf, shownId, store, viewSelection } from "../store.js";
import { leadingBack } from "../way-back.js";
import { verificationList } from "./overview.js";

/** What the degree counts neither as verified nor as verified through children, the worst first. */
const OPEN = ["failed", "outdated", "open"] as const;
/** The most requirements the page names; the list has them all. */
const HEAD = 20;

interface NotVerified {
  readonly element: ElementPart;
  readonly status: (typeof OPEN)[number];
  readonly row: DataExportRowVerification | undefined;
}

/** The first requirements the verification degree of the chosen view counts as not verified, the worst first. */
export async function notVerified(): Promise<readonly NotVerified[]> {
  const types = typesWith(store.mm, "requirement");
  if (types.length === 0) {
    return [];
  }
  const statuses = new Set(types.flatMap((type) => typeDef(store.mm, type)?.statuses ?? []));
  const read = await Promise.all(
    OPEN.map(async (status) => {
      const { partial = [], rowVerification = [] } = await call("element.list", {
        fields: ["title", "identifier", "type", "status"],
        withVerification: true,
        selection: {
          ...viewSelection(),
          where: {
            all: [
              { type: types },
              { status: [...statuses].filter((key) => !isInvalid(store.mm, key)) },
              { verification: [status], ...(hasVariants() ? { variant: store.view } : {}) },
            ],
          },
        },
        limit: HEAD,
        offset: 0,
      });
      return partial.map((element) => ({
        element,
        status,
        row: rowVerification.find(({ id }) => id === element.id),
      }));
    }),
  );
  return read.flat().slice(0, HEAD);
}

/** What a requirement lacks: criteria without passed evidence, children that are not verified, or any evidence. */
function missing(row: NotVerified["row"]): Child {
  const entry = row?.verification?.[0];
  const children = entry?.missingChildren;
  if (entry?.criteria === undefined && children !== undefined) {
    const names = children.map((id) => el(id)?.title ?? "one that is not on this machine");
    return h("p", { class: "nv-why" }, `Derived from it and not verified: ${names.join(", ")}.`);
  }
  const criteria = (entry?.criteria ?? row?.criteria)?.notVerified;
  return criteria === undefined
    ? h("p", { class: "nv-why" }, "No passed evidence for the current version.")
    : h(
        "ul",
        { class: "nv-why" },
        criteria.map((c) =>
          h(
            "li",
            null,
            h("span", { class: "num" }, `Criterion ${String(c.criterion)}`),
            ` ${referencesAsWords(c.text ?? "")}`,
          ),
        ),
      );
}

/** The section of the page with the first of these `total` requirements, or nothing where there is none. */
export function notVerifiedSection(
  rows: readonly NotVerified[],
  total: number,
  id: string,
  from: readonly string[],
): Child {
  if (rows.length === 0) {
    return null;
  }
  return h(
    "section",
    { class: "nv", "aria-labelledby": id },
    h(
      "div",
      { class: "nv-head" },
      h("h2", { id, tabindex: -1 }, `${reqWords(store.mm)} not verified`),
      h(
        "a",
        { class: "link", href: verificationList(OPEN) },
        total > rows.length ? `Show all ${String(total)}` : "Open as a list",
      ),
    ),
    h(
      "ul",
      { class: "nv-rows" },
      rows.map(({ element, status, row }) =>
        h(
          "li",
          { "data-id": element.id },
          h(
            "div",
            { class: "nv-what" },
            shownId(element) === "" ? null : h("span", { class: "id" }, shownId(element)),
            h(
              "a",
              { href: leadingBack(hashOf("evidence", refOf(element)), fromOf(...from)) },
              element.title ?? element.shortId,
            ),
          ),
          h(
            "div",
            { class: "nv-marks" },
            isInitial(store.mm, element.status) ? statusPill(element.status) : null,
            verificationMark(status),
          ),
          missing(row),
        ),
      ),
    ),
  );
}
