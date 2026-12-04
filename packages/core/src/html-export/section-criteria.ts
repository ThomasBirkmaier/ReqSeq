// The acceptance criteria on a requirement's page (SR-232 AK2): each with its number, criterion key, text (formatted
// when the metamodel marks the property Markdown, its references then as SR-231 AK6 says; else as written) and verification status, with a button that copies the reference for test names
// (`[SR-036/AK-k7f3]`, SR-205 AK1); a criterion without reference has no button. A criterion with its own validity
// (D-020, SR-261 AK1) names it after its key, "only in" or "not in" and each variant as the status names a view
// (AK11), "?" for an entry without a string UUID, as `element.get` gives it (`criterionValidityField`): none only
// without exactly one of `only-in` and `not-in` with a list that is not empty of mappings. One whose entries the
// holding rule cannot read (no string UUID, or a repository that is no text) is still shown, while the criterion holds
// wherever the requirement holds (SR-261 AK4 reports it). The status is that of each view the requirement
// applies in and the criterion holds in (`criterionStatusesByView`, SR-031 AK16, AK11), compact: the status in the
// core as a badge, then each view whose status differs from it, named, with its badge; without the core each view,
// named; none where it holds in no view. The full list of views and statuses is the title of the status. Below its
// text, the evidence records that bear its status (collapsed, `section-evidence.ts`, AK3).
import { markdownKeysOf } from "../metamodel/index.js";
import type { CriterionValidityOutput } from "../model/index.js";
import { badge, verificationVariant } from "./element-badge.js";
import { copyButton } from "./copy-script.js";
import type { ElementPage, ElementPageContext } from "./element-page.js";
import { escapeHtml } from "./markdown.js";
import { criterionEvidence } from "./section-evidence.js";
import { viewName } from "./section-fields.js";

/**
 * A criterion's own validity in words: "only in" or "not in", then each variant as the status names a view
 * (`viewName`), "?" for an entry without UUID. Also the old and new validity of the change since a baseline (AK11).
 */
export const validityWords = (
  context: ElementPageContext,
  validity: {
    readonly kind: CriterionValidityOutput["kind"];
    readonly variants: readonly Readonly<Record<string, unknown>>[];
  },
): string =>
  `${validity.kind === "only-in" ? "only in" : "not in"} ${validity.variants
    .map((entry) => (typeof entry["id"] === "string" ? viewName(context, entry["id"]) : "?"))
    .join(", ")}`;

/** The verification status of criterion `index` (from 0) as the page shows it (see the file comment). */
const statusOf = (context: ElementPageContext, page: ElementPage, index: number): string => {
  // Only the views the criterion holds in (D-020, SR-031 AK16).
  const views = (page.data.criterionStatuses ?? []).flatMap((v) => {
    const status = v.statuses[index];
    return status === undefined ? [] : [{ view: v.view, status }];
  });
  if (views.length === 0) {
    return "";
  }
  const core = views.find((v) => v.view === "core");
  const named = (v: { view: string; status: string }): string =>
    `<span class="rq-legend">${escapeHtml(viewName(context, v.view))}</span> ${badge(v.status, verificationVariant(v.status))}`;
  const shown =
    core === undefined
      ? views.map(named)
      : [
          badge(core.status, verificationVariant(core.status)),
          ...views.filter((v) => v.view !== "core" && v.status !== core.status).map(named),
        ];
  const all = views.map((v) => `${viewName(context, v.view)}: ${v.status}`).join(" · ");
  return ` <span class="rq-criterion-status" title="${escapeHtml(all)}">${shown.join(" ")}</span>`;
};

/** The section of acceptance criteria, or nothing for an element without one. */
export const criteriaSection = async (context: ElementPageContext, page: ElementPage): Promise<string> => {
  const { criteria } = page.data;
  if (criteria === undefined || criteria.criteria.length === 0) {
    return "";
  }
  const markdown = markdownKeysOf(context.metamodel).has(criteria.property);
  const items: string[] = [];
  for (const [index, criterion] of criteria.criteria.entries()) {
    const label = `AK${String(criterion.criterion)}`;
    const key = criterion.key === undefined ? "" : ` <code>${escapeHtml(criterion.key)}</code>`;
    const copy =
      criterion.reference === undefined
        ? ""
        : copyButton(criterion.reference, `Copy criterion reference ${criterion.reference}`);
    const text = markdown
      ? await page.markdown(criterion.text, `Acceptance criterion ${String(criterion.criterion)}`)
      : `<p>${escapeHtml(criterion.text)}</p>`;
    const validity =
      criterion.validity === undefined
        ? ""
        : ` <span class="rq-criterion-validity">${escapeHtml(validityWords(context, criterion.validity))}</span>`;
    items.push(
      `<li><p class="rq-criterion rq-copyable"><strong>${label}</strong>${key}${validity}${statusOf(context, page, index)}${copy}</p>${text}${criterionEvidence(context, page, criterion.criterion)}</li>`,
    );
  }
  return `<section class="rq-criteria"><h2 id="acceptance-criteria">Acceptance criteria</h2><ol class="rq-criteria-list">${items.join("")}</ol></section>`;
};

/** The styles of the criteria. */
export const CRITERIA_CSS = [
  ".sl-markdown-content ol.rq-criteria-list { list-style: none; padding-inline-start: 0; }",
  ".sl-markdown-content ol.rq-criteria-list > li { border-inline-start: 2px solid var(--sl-color-gray-5); padding-inline-start: 1rem; margin-top: 1rem; }",
  ".rq-criterion { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }",
  ".rq-criterion-validity { font-size: var(--sl-text-sm); }",
  ".rq-criterion-status { color: var(--sl-color-gray-3); font-size: var(--sl-text-sm); }",
  ".rq-criterion-status .rq-legend { margin-inline-start: 0.25rem; }",
];
