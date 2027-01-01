// The reference a test name carries, as the pages of an element give it for copying.
import type { OutputOf } from "./api.js";

/**
 * The reference a test name carries for the criterion `criterion` of `got`, or for the requirement without one. It
 * names the requirement by its short ID, since the check of the workspace finds results that are not read in by short
 * IDs and UUIDs only (SR-093 AK8). A criterion ReqSeq gives no reference for has no key of its own.
 */
export function testReference(got: OutputOf<"element.get">, criterion?: number): string | undefined {
  const { shortId } = got.element;
  if (criterion === undefined) {
    return `[${shortId}]`;
  }
  const entry = got.criterionReferences?.criteria.find((c) => c.criterion === criterion);
  return entry?.key === undefined || entry.reference === undefined
    ? undefined
    : `[${shortId}/AK-${entry.key}]`;
}
