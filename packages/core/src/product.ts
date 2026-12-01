// Name and version of ReqSeq, embedded from the root package.json by `pnpm contracts:generate`
// (checked by contracts:check), so CLI, API, MCP and app report the same version.
import product from "./generated/product.json" with { type: "json" };

/** Product name, e.g. for the MCP server info. */
export const PRODUCT_NAME: string = product.name;

/** Product version (root package.json), e.g. `reqseq --version`. */
export const PRODUCT_VERSION: string = product.version;

/** The licence notice of ReqSeq (LICENSE), one item per line (`tool.info`, SR-161). */
export const PRODUCT_LICENSE: readonly string[] = product.license;

/** The address of the releases, as text only: ReqSeq never opens it (`tool.info`, SR-161 AK2). */
export const RELEASES = "https://github.com/ThomasBirkmaier/ReqSeq/releases";

/**
 * The form of a pinned ReqSeq version (SR-255 AK1): three numbers separated by dots and nothing else, each `0` or
 * up to five digits not starting with `0`. The same pattern as `reqseq-version` of workspace.schema.json.
 */
export const PINNED_VERSION_PATTERN = /^(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})$/;

/** Whether `value` is text of the form of a pinned ReqSeq version (SR-255 AK1). */
export const isPinnableVersion = (value: unknown): value is string =>
  typeof value === "string" && PINNED_VERSION_PATTERN.test(value);

/** The address of the release page of `version`, as text only (SR-255 AK2, AK5): the releases, `/tag/v` and the ReqSeq version. */
export const releasePage = (version: string): string => `${RELEASES}/tag/v${version}`;
