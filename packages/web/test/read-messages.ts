// The messages of ReqSeq as the pages show them (`readable` in src/areas/problems.ts), for the tests that compare them.
import { dateTimeText } from "../src/dates.js";
import type { Run } from "./start-ui.js";

/** `text` with identifiers for short IDs and dates for time stamps, as a person reads a message. */
export async function withIdentifiers(run: Run): Promise<(text: string) => string> {
  const parts: { readonly shortId: string; readonly identifier?: string | undefined }[] = [];
  for (let offset = 0; ; offset += 500) {
    const { partial = [] } = await run("element.list", { fields: ["identifier"], limit: 500, offset });
    parts.push(...partial);
    if (partial.length < 500) {
      break;
    }
  }
  const named = parts.flatMap(({ shortId, identifier }) =>
    identifier === undefined || parts.filter((x) => x.identifier === identifier).length > 1
      ? []
      : [{ shortId, identifier }],
  );
  return (text) =>
    named.reduce(
      (out, { shortId, identifier }) =>
        out.replaceAll(`${shortId} (${identifier})`, identifier).replaceAll(shortId, identifier),
      text.replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, (at) => dateTimeText(at)),
    );
}
