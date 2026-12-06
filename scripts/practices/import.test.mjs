import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { SHIPPED_PACKAGES, shippedData } from "./import.mjs";

/** The element file of each shipped package. */
const packageFile = (name) => `packages/${name}/package/PKG-0123456789ab.md`;

/** One file in the metamodel and in each shipped package, plus `extra`. */
const blobsWith = (extra = {}) =>
  new Map(
    Object.entries({
      "metamodel/a.yaml": "a: 1\n",
      ...Object.fromEntries(SHIPPED_PACKAGES.map((name) => [packageFile(name), "---\n"])),
      ...extra,
    }).map(([file, text]) => [file, typeof text === "string" ? Buffer.from(text, "utf8") : text]),
  );

describe("scripts/practices/import.mjs", () => {
  it("takes every file as its text, sorted, with tag and commit in the description", () => {
    const data = shippedData(blobsWith({ "metamodel/b.yaml": "ü: 2\n" }), "v9.9.9", "abc123");
    expect(Object.keys(data.files)[0]).toBe("metamodel/a.yaml");
    expect(data.files["metamodel/b.yaml"]).toBe("ü: 2\n");
    expect(Object.keys(data.files)).toHaveLength(SHIPPED_PACKAGES.length + 2);
    expect(data.description).toContain("tag v9.9.9 (commit abc123)");
  });

  it("refuses bytes that are no UTF-8, a carriage return, another file and a package without files, naming each", () => {
    const blobs = blobsWith({
      "metamodel/bad.yaml": Buffer.from([0xff, 0x0a]),
      "metamodel/crlf.yaml": "a\r\n",
      "packages/moments/README.md": "# Moments\n",
    });
    blobs.delete(packageFile("requirement-changes"));
    expect(() => shippedData(blobs, "v1", "c")).toThrow(
      "not taken: metamodel/bad.yaml is no UTF-8 text; metamodel/crlf.yaml holds a carriage return; packages/moments/README.md is neither a metamodel file nor an element file; packages/requirement-changes/ holds no file at v1",
    );
  });
});
