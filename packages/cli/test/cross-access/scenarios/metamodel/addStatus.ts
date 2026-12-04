// Cross-access scenarios of metamodel.addStatus, in addition to the default one (cross-access.test.ts).
// On the default fixture, SR-004/one-repository with the standard model in one file (no type has a
// status list) and one system requirement.
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";

const MODEL = "metamodel/standard-model.yaml";

/** The standard model of the fixture with a last status whose description, a block scalar, ends the file without a line ending. */
const ENDING_IN_BLOCK = `${readFileSync(
  path.join(import.meta.dirname, "../../../../../../fixtures/SR-004/one-repository", MODEL),
  "utf8",
)}  - key: in-review\n    name: In review\n    description: |\n      Waiting for a review.`;

scenariosOf("metamodel.addStatus", [
  {
    name: "adds a new status to a type without a list and writes the same bytes and output through every access (SR-240 AK1, SR-236)",
    tag: "[SR-240/AK-s2fx]",
    input: { type: "need", name: "In review", invalid: false },
    expect: "output",
    check: (results) => {
      for (const { changed } of Object.values(results)) {
        expect(changed).toEqual(["metamodel/standard-model.yaml"]);
      }
    },
  },
  {
    name: "a status the type has already is refused the same way through every access (SR-236)",
    tag: "[SR-236/AK-rtcn]",
    input: { type: "need", status: "draft" },
    expect: "error",
  },
  {
    name: "a new status after a block scalar that ends the file without a line ending is refused the same way through every access, and no file is written (SR-236 AK5)",
    tag: "[SR-236/AK-cv7t] [SR-236/AK-rtcn]",
    fixture: { fixture: "SR-004/one-repository", git: true, files: { [MODEL]: ENDING_IN_BLOCK } },
    input: { type: "need", name: "Retired" },
    expect: "error",
    check: (results) => {
      for (const { outcome, changed } of Object.values(results)) {
        expect(changed).toEqual([]);
        expect(outcome).toMatchObject({ error: { code: "file.faulty" } });
      }
    },
  },
]);
