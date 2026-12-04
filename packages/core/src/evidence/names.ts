// The elements that verification entries name by UUID only (ThomasBirkmaier/ReqSeq-archive#588): the variant of a view other than
// the core and the missing children (SR-034). The commands that give such entries (`evidence.status`,
// `trace.matrix`) name them in `names` (`namesOf` of the model block), so a reader shows short IDs.
import type { DataExportVerificationEntry } from "../generated/types.js";

/** The UUID of the variant of a view (`viewId`), none for the core. */
export const variantIdsOf = (view: string): string[] => (view === "core" ? [] : [view]);

/**
 * The UUIDs of the variants the own validities of `criteria` name (SR-205 AK5), in their order, so
 * a reader names them by short ID (ADR-0002: no lookup in the CLI).
 */
export const validityIdsOf = (
  criteria: Iterable<{ readonly validity?: { readonly variants: readonly Record<string, unknown>[] } }>,
): string[] =>
  [...criteria].flatMap((c) =>
    (c.validity?.variants ?? []).flatMap((entry) => (typeof entry["id"] === "string" ? [entry["id"]] : [])),
  );

/**
 * The UUIDs that `entries` name: of each entry the variant of its view, then its missing children,
 * then the variants of the validities of the criteria that do not hold there (SR-031 AK16); each
 * once, in that order.
 */
export const verificationNameIds = (entries: Iterable<DataExportVerificationEntry>): string[] => {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (entry.view !== "core") {
      ids.add(entry.view);
    }
    entry.missingChildren?.forEach((id) => ids.add(id));
    if (entry.notApplying !== undefined) {
      validityIdsOf(entry.notApplying).forEach((id) => ids.add(id));
    }
  }
  return [...ids];
};
