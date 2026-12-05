// fixtures/SR-261/views with records that count for no criterion in their view (SR-031 AK14), for the
// filter without evidence (SR-069 AK6) and the no-evidence gap of the chain (SR-022 AK7). SR-0000d1 has AK1
// (kone), AK2 (ktwo) only in Coast, AK3 (kthr) not in Mountain, and a record for Mountain naming AK1;
// SR-0000d3 has AK1 (kfiv) not in Coast. SR-0000d3's record for Coast is replaced by one naming kfiv, and SR-0000d1 gets a record without
// variant naming ktwo. Both are failed, so a record that counted would make the status failed.
import type { FixtureOptions } from "@reqseq/testkit";

const D = (tail: string): string => `26126126-0000-4000-8000-0000000000${tail}`;

/** The requirements SR-0000d1 and SR-0000d3 and the variant Coast (VAR-0000a1). */
export const [OUT_D1, OUT_D3, OUT_COAST] = [D("d1"), D("d3"), D("a1")];

const recordFile = (element: string, version: string, more: readonly string[]): string =>
  [
    "---",
    "reqseq-record: 1",
    "kind: verification",
    `element: ${element}`,
    `version: ${version}`,
    "method: test",
    "item: build-261",
    "result: failed",
    "date: 2026-12-01T10:00:00Z",
    ...more,
    "---",
    "",
  ].join("\n");

/** The fixture with the two records (see the file comment). */
export const OUT_OF_VIEW: FixtureOptions = {
  fixture: "SR-261/views",
  files: {
    "evidence/2026-12-01-SR-0000d3-VAR-0000a1-test.md": recordFile(OUT_D3, "n2:8c368863281d1a2b", [
      `variant: ${OUT_COAST}`,
      "criteria: [kfiv]",
    ]),
    "evidence/2026-12-01-SR-0000d1-test.md": recordFile(OUT_D1, "n2:d34c9e129eb2c7e0", ["criteria: [ktwo]"]),
  },
};
