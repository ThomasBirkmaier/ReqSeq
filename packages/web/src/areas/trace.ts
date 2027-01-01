// The wider trace of an element: its graph over the whole derivation chain (`#/graph/<ref>`, trace-graph.ts), and what
// a change of it can affect (`#/impact/<ref>`, `trace.affected`).
import "../css/trace.css";
import type { ElementGetOutput, TraceAffectedOutput } from "@reqseq/core";
import { call } from "../api.js";
import type { Child } from "../dom.js";
import { h } from "../dom.js";
import { isWanted, openedId, readBeside, showBeside } from "../beside.js";
import { elementErrorPage, elementPage } from "../element-head.js";
import { addElementTab, tabHref } from "../element-tabs.js";
import { dateTimeText } from "../dates.js";
import { errorBox } from "../layout.js";
import { isInvalid, propDef, relKind, sentence, statusName, typeName } from "../meaning.js";
import type { Route } from "../router.js";
import { addRoute, hashOf } from "../router.js";
import { el, refOf, shownId, store } from "../store.js";
import { GRAPH, graphPage, readGraph } from "./trace-graph.js";
import { centreGraph } from "./trace-picture.js";
import { leadingBack, wayBack } from "../way-back.js";

const IMPACT = "impact";

/**
 * Draws `draw` for the element of the route, or the error of a command. `current` is the page, `name` its name. Gives
 * whether it drew the element: not after the person moved on.
 */
async function page<T>(
  root: HTMLElement,
  route: Route,
  { current, name }: { readonly current: string; readonly name: string },
  read: (ref: string) => Promise<T>,
  draw: (answer: T, element: ElementGetOutput["element"]) => Child,
): Promise<boolean> {
  const ref = route.parts[1] ?? "";
  const reading = readBeside(route);
  let got: ElementGetOutput;
  let answer: T;
  try {
    [got, answer] = await Promise.all([call("element.get", { ref }), read(ref)]);
  } catch (error) {
    const pane = await reading;
    if (isWanted(route)) {
      await showBeside(
        root,
        route,
        pane,
        elementErrorPage(current, route, name, errorBox(error)),
        openedId(route),
      );
    }
    return false;
  }
  const pane = await reading;
  if (!isWanted(route)) {
    return false;
  }
  const { element } = got;
  const drawn = elementPage(got, { current, route, name }, draw(answer, element));
  if (!(await showBeside(root, route, pane, drawn, element.id))) {
    return false;
  }
  document.title = `${name} · ${shownId(element) === "" ? "" : `${shownId(element)} `}${element.title === "" ? element.shortId : element.title} · ReqSeq`;
  return true;
}

async function renderGraph(root: HTMLElement, route: Route): Promise<void> {
  const shown = await page(root, route, { current: GRAPH, name: "Trace graph" }, readGraph, (data, element) =>
    graphPage(data, element, route, root),
  );
  if (shown) {
    centreGraph(root);
  }
}

const PAGE_AFFECTED = 5000;

/** How an affected element points at the one before it on its path. */
const viaWords = (via: TraceAffectedOutput["affected"][number]["via"]): string => {
  if (via.kind === "reference") {
    return "inline reference";
  }
  const key = via.key ?? "";
  return sentence(relKind(store.mm, key)?.name ?? propDef(store.mm, key)?.name ?? key);
};

const nameOfId = (id: string): string => {
  const e = el(id);
  return e === undefined ? id : (e.identifier ?? e.title ?? e.shortId);
};

type Affected = TraceAffectedOutput["affected"][number];

const isObsolete = (a: Affected): boolean => isInvalid(store.mm, el(a.id)?.status);

/** An affected element: its ID, or its type where it has none, its title, and how it points at the element. */
function affectedRow(a: Affected, from: string): HTMLElement {
  const type = typeName(store.mm, a.type);
  const id = shownId(a);
  const path = a.path.slice(1, -1).map((p) => nameOfId(p.id));
  return h(
    "div",
    { role: "listitem" },
    h(
      "a",
      {
        class: `it${isObsolete(a) ? " obs" : ""}`,
        href: leadingBack(hashOf("e", el(a.id) === undefined ? a.shortId : refOf(a)), from),
        "data-id": a.id,
      },
      h("span", { class: "id" }, id === "" ? type : id),
      h("span", { class: "t" }, a.title === "" ? a.shortId : a.title),
      h("span", null),
      h(
        "span",
        { class: "m" },
        [id === "" ? "" : type, viaWords(a.via), path.length === 0 ? "" : `via ${path.join(", ")}`]
          .filter((part) => part !== "")
          .join(" · "),
      ),
    ),
  );
}

const stepsText = (distance: number): string =>
  distance === 1 ? "Directly" : `${String(distance)} steps away`;

/**
 * The elements in force by their distance, then those with a status the metamodel marks invalid, folded; `part`
 * says that they are one page of several.
 */
function affectedList(affected: readonly Affected[], from: string, part: boolean): Child {
  const by = new Map<number, Affected[]>();
  for (const a of affected.filter((x) => !isObsolete(x))) {
    by.set(a.distance, [...(by.get(a.distance) ?? []), a]);
  }
  const obsolete = affected.filter(isObsolete);
  const words = [...new Set(obsolete.map((a) => statusName(store.mm, el(a.id)?.status)))].map((name, at) =>
    at === 0 ? name : name.toLowerCase(),
  );
  const rows = (list: readonly Affected[]): HTMLElement =>
    h(
      "div",
      { role: "list" },
      list.map((a) => affectedRow(a, from)),
    );
  return [
    [...by].map(([distance, list]) =>
      h(
        "section",
        { class: "dist" },
        h("h2", { class: "group" }, stepsText(distance), h("b", null, list.length)),
        rows(list),
      ),
    ),
    obsolete.length === 0
      ? null
      : h(
          "details",
          // Kept open across a redraw (`refresh` in main.ts), and open where there is nothing else.
          { class: "dist gone", "data-open-key": "impact:obsolete", open: by.size === 0 },
          h(
            "summary",
            { class: "group" },
            `${words.join(" or ")}${part ? " on this page" : ""}`,
            h("b", null, obsolete.length),
          ),
          rows(obsolete),
        ),
  ];
}

async function renderImpact(root: HTMLElement, route: Route): Promise<void> {
  const offset = Math.max(0, Math.floor(Number(route.params.get("offset") ?? "0")) || 0);
  await page(
    root,
    route,
    { current: IMPACT, name: "Impact of a change" },
    (r) => call("trace.affected", { ref: r, limit: PAGE_AFFECTED, offset }),
    (answer, element) => {
      const pager = (at: number, text: string): HTMLElement =>
        h(
          "a",
          {
            class: "btn sm",
            href: tabHref(IMPACT, element, wayBack(route), at === 0 ? {} : { offset: String(at) }),
          },
          text,
        );
      return [
        h(
          "p",
          { class: "lead" },
          answer.total === 0
            ? "Nothing points at it, so a change of it affects no other element."
            : `${String(answer.total)} ${answer.total === 1 ? "element points" : "elements point"} at it, directly or through others. A change of it can affect ${answer.total === 1 ? "it" : "them"}.`,
        ),
        affectedList(answer.affected, route.hash, answer.total > PAGE_AFFECTED),
        answer.total > PAGE_AFFECTED
          ? h(
              "div",
              { class: "pager" },
              offset > 0 ? pager(Math.max(0, offset - PAGE_AFFECTED), "Previous") : null,
              h(
                "span",
                null,
                `${String(offset + 1)}–${String(Math.min(answer.total, offset + PAGE_AFFECTED))} of ${String(answer.total)}`,
              ),
              offset + PAGE_AFFECTED < answer.total ? pager(offset + PAGE_AFFECTED, "Next") : null,
            )
          : null,
        answer.records.length === 0
          ? null
          : h(
              "section",
              { class: "olderrec" },
              h("h2", { class: "group" }, "Evidence of older versions", h("b", null, answer.records.length)),
              h(
                "p",
                { class: "note" },
                "These records were made for an earlier version of the element. Check them again against the current one.",
              ),
              h(
                "ul",
                null,
                answer.records.map((r) =>
                  h(
                    "li",
                    null,
                    `${dateTimeText(r.date)} · ${r.result} · ${r.testCase ?? r.method ?? r.kind} · version ${r.version}`,
                  ),
                ),
              ),
            ),
        answer.incomplete
          ? h(
              "p",
              { class: "note" },
              "A repository of the workspace is not on this machine; elements there may point at it too.",
            )
          : null,
      ];
    },
  );
}

addRoute(GRAPH, renderGraph);
addRoute(IMPACT, renderImpact);
addElementTab({ route: GRAPH, name: "Trace graph", order: 20 });
addElementTab({ route: IMPACT, name: "Impact", order: 30 });
