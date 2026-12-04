// The list of fields at the top of an element's page (SR-232 AK1): type, identifier, short ID, status (without one
// "–"), the status version as `element.get` gives it (`statusVersionOf`, SR-175 AK11) when the element has one, and
// packages, each package by its title (else as a relation names it); the repository when the workspace has
// more than one; for a requirement its verification status in the core and in each variant it applies in ("not in the
// core" when the core does not hold it), worded by `verificationLabel` (ADR-0019), and for a need its validation status. Status and verification status are
// badges, as on the docs site. Each row has a button that copies its value (`copyButton`), the text the row shows.
import type { ElementPageDisplay, VerificationCell } from "../displays/index.js";
import { verificationLabel } from "../displays/index.js";
import type { DataExportElement, DataExportRelation } from "../generated/types.js";
import { findType, propertyWithMeaning } from "../metamodel/index.js";
import { statusVersionOf } from "../model/index.js";
import { badge, verificationVariant } from "./element-badge.js";
import { copyButton } from "./copy-script.js";
import type { ElementPage, ElementPageContext } from "./element-page.js";
import { linked, relationText } from "./links.js";
import { escapeHtml } from "./markdown.js";

/** One row: its label, its value as HTML, and the text the copy button copies. */
interface Row {
  readonly label: string;
  readonly html: string;
  readonly copy: string;
}

const NONE = "–";

const plain = (label: string, value: string): Row => ({ label, html: escapeHtml(value), copy: value });

const badged = (label: string, value: string, variant: Parameters<typeof badge>[1]): Row => ({
  label,
  html: badge(value, variant),
  copy: value,
});

/** A verification status as the row shows it: the long form of the display words (`verificationLabel`). */
const verificationText = (cell: VerificationCell): string => verificationLabel(cell, "long");

/** The name of the view `view` (`core` or a variant's UUID), as rows and criteria name it. */
export const viewName = (context: ElementPageContext, view: string): string => {
  if (view === "core") {
    return "core";
  }
  const variant = context.store.byId.get(view)?.[0];
  if (variant === undefined) {
    return view;
  }
  const identifier = context.shortIds.identifierOf(variant);
  const shortId = context.shortIds.of(variant);
  return identifier === undefined ? shortId : `${shortId} (${identifier})`;
};

/** The rows of the verification status (see the file comment); none for an element that is no requirement. */
const verificationRows = (context: ElementPageContext, cells: ElementPageDisplay["verification"]): Row[] => {
  if (cells === undefined) {
    return [];
  }
  const core = cells.find((entry) => entry.view === "core");
  return [
    core === undefined
      ? plain("Verification status in the core", "not in the core")
      : badged("Verification status in the core", verificationText(core), verificationVariant(core.status)),
    ...cells
      .filter((entry) => entry.view !== "core")
      .map((entry) =>
        badged(
          `Verification status in ${viewName(context, entry.view)}`,
          verificationText(entry),
          verificationVariant(entry.status),
        ),
      ),
  ];
};

/** A package as the row names it: its title, else as a relation names it. */
const packageText = (relation: DataExportRelation): string =>
  relation.targetState === "available" && relation.title !== undefined && relation.title !== ""
    ? relation.title
    : relationText(relation);

/** The packages of the element, each as a link to its page. */
const packagesRow = (context: ElementPageContext, element: DataExportElement): Row => {
  const key = propertyWithMeaning(context.metamodel, "packages")?.key;
  const packages = element.relations.filter((r) => r.property === true && r.kind === key);
  return packages.length === 0
    ? plain("Packages", NONE)
    : {
        label: "Packages",
        html: packages
          .map((r) =>
            linked(packageText(r), r.targetState === "available" ? context.links.href(r.id) : undefined),
          )
          .join(", "),
        copy: packages.map(packageText).join(", "),
      };
};

/** The list of fields (see the file comment). */
export const fieldsSection = (
  context: ElementPageContext,
  page: ElementPage,
  display: ElementPageDisplay,
): string => {
  const { element } = page.data;
  const statusVersion = statusVersionOf(page.record);
  const rows: Row[] = [
    plain("Type", findType(context.metamodel, element.type)?.name ?? element.type),
    plain("Identifier", element.identifier ?? NONE),
    plain("Short ID", element.shortId),
    element.status === undefined ? plain("Status", NONE) : badged("Status", element.status, "default"),
    ...(statusVersion === undefined ? [] : [plain("Status version", statusVersion)]),
    packagesRow(context, element),
    ...(context.layout.repositories.length > 1 ? [plain("Repository", element.repository)] : []),
    ...verificationRows(context, display.verification),
    ...(element.validation === undefined ? [] : [plain("Validation status", element.validation)]),
  ];
  const html = rows
    .map(
      ({ label, html: value, copy }) =>
        `<dt>${escapeHtml(label)}</dt><dd class="rq-copyable"><span class="rq-value">${value}</span>${copyButton(copy, `Copy ${label}`)}</dd>`,
    )
    .join("");
  return `<dl class="rq-fields">${html}</dl>`;
};

/** The styles of the list of fields. */
export const FIELDS_CSS = [
  ".rq-fields { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 0.3rem 1.25rem; font-size: var(--sl-text-sm); align-items: center; }",
  ".sl-markdown-content .rq-fields dt { color: var(--sl-color-gray-3); margin: 0; font-weight: normal; }",
  ".sl-markdown-content .rq-fields dd { display: flex; align-items: center; gap: 0.4rem; margin: 0; min-height: 1.6rem; }",
  // On a narrow screen a long label wraps, so the values keep their room within the content width.
  "@media (max-width: 40rem) { .rq-fields { grid-template-columns: fit-content(45%) minmax(0, 1fr); } .rq-fields .rq-value { min-width: 0; overflow-wrap: anywhere; } }",
];
