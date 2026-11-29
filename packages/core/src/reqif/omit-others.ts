// The warnings of a mapping that leaves out what it does not name (`omit-others: true`, SR-169 AK6),
// the same for `reqif.analyze` and `reqif.import`: one `reqif.mapping-entry-unused` per entry that
// names nothing in the delivery, in the order of `types`, `relations` and `attributes`. An entry
// under `types` names a SPEC-OBJECT-TYPE and one under `relations` a SPEC-RELATION-TYPE by its
// LONG-NAME or IDENTIFIER; one under `attributes` names an attribute of a SPEC-OBJECT-TYPE so, when
// it has no `source-type` or that of the attribute's type (SR-169 AK1). Whether the entry maps or
// omits does not count. Without `omit-others` there is no such warning (SR-169 AK4): the entries the
// delivery lacks a name for are then listed as unmapped instead.
import type { Problem } from "../catalog.js";
import { matches } from "./import-context.js";
import type { AnyMapping } from "./mapping.js";
import type { ReqifFile, ReqifSpecType } from "./model.js";

/** One warning for the entry at `field` with source `source`, which names no `what` of the delivery. */
const unused = (field: string, source: string, what: string): Problem => ({
  code: "reqif.mapping-entry-unused",
  severity: "warning",
  message: `${field} (${source}) names no ${what} of the delivery; check its name, or remove it`,
});

/** The warnings for the entries of `mapping` that name nothing in `file` (see the file comment). */
export const unusedEntries = (file: ReqifFile, mapping: AnyMapping): Problem[] => {
  if (mapping["omit-others"] !== true) {
    return [];
  }
  const of = (category: ReqifSpecType["category"]): ReqifSpecType[] =>
    file.specTypes.filter((t) => t.category === category);
  const objectTypes = of("spec-object");
  const relationTypes = of("spec-relation");
  return [
    ...(mapping.types ?? []).flatMap(({ source }, i) =>
      objectTypes.some((t) => matches(source, t))
        ? []
        : [unused(`mapping.types[${String(i)}]`, source, "SPEC-OBJECT-TYPE")],
    ),
    ...(mapping.relations ?? []).flatMap(({ source }, i) =>
      relationTypes.some((t) => matches(source, t))
        ? []
        : [unused(`mapping.relations[${String(i)}]`, source, "SPEC-RELATION-TYPE")],
    ),
    ...(mapping.attributes ?? []).flatMap((entry, i) => {
      const sourceType = entry["source-type"];
      const named = objectTypes.some(
        (t) =>
          (sourceType === undefined || matches(sourceType, t)) &&
          t.attributes.some((a) => matches(entry.source, a)),
      );
      return named
        ? []
        : [
            unused(
              `mapping.attributes[${String(i)}]`,
              sourceType === undefined ? entry.source : `${entry.source} of ${sourceType}`,
              "attribute of a SPEC-OBJECT-TYPE",
            ),
          ];
    }),
  ];
};
