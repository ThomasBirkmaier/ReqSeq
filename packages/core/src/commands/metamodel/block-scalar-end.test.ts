// The metamodel commands on a metamodel file that ends without a line ending in a block scalar
// (SR-236 AK3, AK5, #2786): one test per row of the edge-case table of the approved wording. A
// refusal names the file and the line where the block scalar starts and leaves every file as it was.
import fs from "node:fs/promises";
import path from "node:path";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import type { CommandName } from "../../catalog.js";
import { Workspace } from "../../runtime/workspace.js";
import { MODEL, SMALL_MODEL, failure, openSmall, run } from "../metamodel-commands.test-helper.js";

const REASON = "ends without a line ending in a block scalar that starts on this line";

/** The top-level lists of the small model, each with the lines up to the next one. */
const [HEAD, TYPES, PROPERTIES, RELATIONS, STATUSES] = SMALL_MODEL.split(/^(?=[a-z])/m) as [
  string,
  string,
  string,
  string,
  string,
];

/** The small model with `TYPES` last, and `tail` after the last line of the type note. */
const typesLast = (tail: string): string => `${HEAD}${PROPERTIES}${RELATIONS}${STATUSES}${TYPES}${tail}`;

/** The small model with `PROPERTIES` last, and `tail` after it. */
const propertiesLast = (tail: string): string => `${HEAD}${TYPES}${RELATIONS}${STATUSES}${PROPERTIES}${tail}`;

/** The small model with `RELATIONS` last, and `tail` after the last line of the relation kind about. */
const relationsLast = (tail: string): string => `${HEAD}${TYPES}${PROPERTIES}${STATUSES}${RELATIONS}${tail}`;

/** A type note that ends the file with its description as a block scalar. */
const NOTE_DESCRIBED = typesLast("    description: |\n      A note.");

/** The line (from 1) of the first line of `text` that holds `marker`. */
const lineOf = (text: string, marker: string): number =>
  text.slice(0, text.indexOf(marker)).split("\n").length;

/** Runs `command` on the small model `model`, expects the refusal of AK5 at `line`, and no file written. */
const refused = async (
  model: string,
  command: CommandName,
  input: Readonly<Record<string, unknown>>,
  line: number,
): Promise<void> => {
  const { workspace, read } = await openSmall({}, model);
  const error = await failure(workspace, command, input);
  expect([error.code, error.details]).toEqual(["file.faulty", { file: MODEL, line, repository: "system" }]);
  expect(error.message).toBe(
    `Not written: ${MODEL}:${String(line)} ${REASON}, whose value a line ending can change; ReqSeq writes no line after it`,
  );
  expect(await read(MODEL)).toBe(model);
};

/** Runs `command` on the small model `model` and gives the file afterwards. */
const written = async (
  model: string,
  command: CommandName,
  input: Readonly<Record<string, unknown>>,
): Promise<string> => {
  const { workspace, read } = await openSmall({}, model);
  const output = await run<{ readonly files: readonly string[] }>(workspace, command, input);
  expect(output.files).toEqual([MODEL]);
  return read(MODEL);
};

describe("a metamodel file that ends without a line ending in a block scalar (SR-236 AK5)", () => {
  it("[SR-236/AK-cv7t] refuses a new definition at the end of a list that ends the file, with the line of the block scalar", async () => {
    await refused(
      NOTE_DESCRIBED,
      "metamodel.addType",
      { name: "Risk two", prefix: "RT" },
      lineOf(NOTE_DESCRIBED, "description: |"),
    );

    const rating = propertiesLast(
      "  - key: rating\n    name: Rating\n    kind: text\n    description: |-\n      How good.",
    );
    await refused(
      rating,
      "metamodel.addProperty",
      { type: "hazard", required: false, name: "Cost", kind: "text" },
      lineOf(rating, "description: |-"),
    );

    const about = relationsLast("    description: >-\n      Points at a hazard.");
    await refused(
      about,
      "metamodel.addRelationKind",
      { name: "Causes", targetTypes: ["hazard"] },
      lineOf(about, "description: >-"),
    );

    const closed = `${SMALL_MODEL}  - key: closed\n    name: Closed\n    description: >+\n      Done.`;
    await refused(
      closed,
      "metamodel.addStatus",
      { type: "note", name: "Review" },
      lineOf(closed, "description: >+"),
    );
  });

  it("[SR-236/AK-cv7t] refuses a new entry at the end of a list in the last definition: a fixed value, a status value, a property", async () => {
    const grade = propertiesLast(
      "  - key: grade\n    name: Grade\n    kind: choice\n    choices:\n      - key: a\n        name: A\n        description: |\n          Best.",
    );
    await refused(
      grade,
      "metamodel.changeProperty",
      { property: "grade", addChoices: [{ name: "B" }] },
      lineOf(grade, "description: |"),
    );

    // The last status value and the last property of the type note are block scalars themselves.
    const statusValue = typesLast("").replace(
      "    statuses: [draft, noted]\n",
      "    statuses:\n      - draft\n      - |-\n        noted",
    );
    await refused(
      statusValue,
      "metamodel.addStatus",
      { type: "note", status: "open" },
      lineOf(statusValue, "- |-"),
    );
    const property = typesLast("").replace(
      "    properties: [title, remark]\n    required: [title]\n    statuses: [draft, noted]\n",
      "    required: [title]\n    statuses: [draft, noted]\n    properties:\n      - title\n      - >-\n        remark",
    );
    await refused(
      property,
      "metamodel.addProperty",
      { type: "note", required: false, property: "severity" },
      lineOf(property, "- >-"),
    );
  });

  it("[SR-236/AK-cv7t] refuses a new list at the end of the file (AK4) or in the last definition, also for removeStatus", async () => {
    // No file has the list relations: it would start at the end of the file.
    const noRelations = `${HEAD}${TYPES}${PROPERTIES}${STATUSES}  - key: closed\n    name: Closed\n    description: |\n      Done.`;
    await refused(
      noRelations,
      "metamodel.addRelationKind",
      { name: "Causes", targetTypes: ["hazard"] },
      lineOf(noRelations, "description: |"),
    );

    // Note without a status list has every status: adding or removing one gives it a list (SR-240 AK1, AK3).
    const everyStatus = NOTE_DESCRIBED.replace("    statuses: [draft, noted]\n", "");
    const line = lineOf(everyStatus, "description: |");
    await refused(everyStatus, "metamodel.addStatus", { type: "note", name: "Review" }, line);
    await refused(everyStatus, "metamodel.removeStatus", { type: "note", status: "open" }, line);
  });

  it("[SR-236/AK-cv7t] refuses a field the last definition or its last fixed value did not have yet", async () => {
    const line = lineOf(NOTE_DESCRIBED, "description: |");
    await refused(NOTE_DESCRIBED, "metamodel.changeType", { type: "note", meaning: "need" }, line);

    const closed = `${SMALL_MODEL}  - key: closed\n    name: Closed\n    description: |\n      Done.`;
    await refused(
      closed,
      "metamodel.changeStatus",
      { status: "closed", invalid: true },
      lineOf(closed, "description: |"),
    );

    const grade = propertiesLast(
      "  - key: grade\n    name: Grade\n    kind: choice\n    choices:\n      - key: a\n        name: |-\n          A",
    );
    await refused(
      grade,
      "metamodel.changeProperty",
      { property: "grade", changeChoices: [{ choice: "a", description: "Best" }] },
      lineOf(grade, "name: |-"),
    );
  });

  it("[SR-236/AK-cv7t] refuses when only comment lines or the marker ... follow the block scalar, in any order", async () => {
    const line = lineOf(NOTE_DESCRIBED, "description: |");
    for (const tail of [
      "\n# The end.",
      "\n    # Indented like the keys of the type.",
      "\n  # Indented like the list.\n...",
      "\n...\n# After the marker.",
      "\n...",
    ]) {
      await refused(
        `${NOTE_DESCRIBED}${tail}`,
        "metamodel.addType",
        { name: "Risk two", prefix: "RT" },
        line,
      );
    }
  });

  it("[SR-236/AK-cv7t] refuses when the last line of the block scalar holds only spaces", async () => {
    const closed = `${SMALL_MODEL}  - key: closed\n    name: Closed\n    description: |+\n      Done.\n        `;
    const line = lineOf(closed, "description: |+");
    await refused(closed, "metamodel.addStatus", { type: "note", name: "Review" }, line);
    await refused(closed, "metamodel.changeStatus", { status: "closed", invalid: true }, line);
    const about = relationsLast("    description: |+\n      Points at a hazard.\n      ");
    await refused(
      about,
      "metamodel.addRelationKind",
      { name: "Causes", targetTypes: ["hazard"] },
      lineOf(about, "description: |+"),
    );
  });

  it("[SR-236/AK-cv7t] refuses for every kind of block scalar, an empty one too", async () => {
    for (const header of ["|", ">", "|-", ">+", "|2+", "&text |", "!!str >-", "| # a comment"]) {
      const model = typesLast(`    description: ${header}\n      A note.`);
      await refused(
        model,
        "metamodel.addType",
        { name: "Risk two", prefix: "RT" },
        lineOf(model, "description:"),
      );
    }
    const empty = typesLast("    description: |");
    await refused(
      empty,
      "metamodel.addType",
      { name: "Risk two", prefix: "RT" },
      lineOf(empty, "description: |"),
    );
  });

  it("[SR-236/AK-cv7t] refuses a command that writes two files when only one ends in a block scalar, and writes neither", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-018/own-repository" });
    onTestFinished(() => fixture.cleanup());
    const statuses = fixture.path("models/model/statuses.yaml");
    const types = fixture.path("models/model/types.yaml");
    const ending = `${await fs.readFile(statuses, "utf8")}    description: |\n      Agreed.`;
    await fs.writeFile(statuses, ending);
    const typesBefore = await fs.readFile(types, "utf8");
    const workspace = new Workspace(path.join(fixture.root, "system"));
    onTestFinished(() => workspace.close());
    // The new status goes into statuses.yaml, the type need gets a status list in types.yaml.
    const error = await failure(workspace, "metamodel.addStatus", { type: "need", name: "Review" });
    expect([error.code, error.details]).toEqual([
      "file.faulty",
      { file: "model/statuses.yaml", line: lineOf(ending, "description: |"), repository: "models" },
    ]);
    expect(error.message).toContain(REASON);
    expect(await fs.readFile(statuses, "utf8")).toBe(ending);
    expect(await fs.readFile(types, "utf8")).toBe(typesBefore);
    const left = await fs.readdir(fixture.path("models/model"));
    expect(left.sort()).toEqual(["properties.yaml", "statuses.yaml", "types.yaml"]);
  });
  it("[SR-236/AK-cv7t] names the line of the file as read when an earlier edit of the same command moved the block scalar", async () => {
    // changeProperty first adds the fixed value (two lines above the block scalar), then the
    // missing list required to hazard, the last type, whose description ends the file.
    const model =
      "reqseq-metamodel: 1\nproperties:\n  - { key: title, name: Title, kind: text, meaning: title }\n  - key: severity\n    name: Severity\n    kind: choice\n    choices:\n      - { key: low, name: Low }\n      - { key: high, name: High }\n  - { key: remark, name: Remark, kind: text }\nrelations:\n  - key: about\n    name: About\n    target-types: [hazard]\nstatuses:\n  - { key: draft, name: Draft, initial: true }\n  - { key: open, name: Open }\n  - { key: noted, name: Noted }\ntypes:\n  - key: note\n    name: Note\n    prefix: NO\n    properties: [title, remark]\n    required: [title]\n    statuses: [draft, noted]\n  - key: hazard\n    name: Hazard\n    prefix: HZ\n    properties: [title, severity]\n    statuses: [draft, open]\n    description: |\n      A hazard.";
    const line = lineOf(model, "description: |");
    await refused(
      model,
      "metamodel.changeProperty",
      { property: "severity", addChoices: [{ name: "Mid" }], type: "hazard", required: true },
      line,
    );
  });

  it("keeps the error of a file that is no block mapping, with its own file name", async () => {
    const flow =
      "{ reqseq-metamodel: 1, properties: [{ key: title, name: Title, kind: text, meaning: title }], " +
      "types: [{ key: note, name: Note, prefix: NO, properties: [title], required: [title] }], " +
      "statuses: [{ key: draft, name: Draft, initial: true }] }\n";
    const { workspace, read } = await openSmall({}, flow);
    const error = await failure(workspace, "metamodel.changeType", { type: "note", name: "Remark" });
    expect([error.code, error.details]).toEqual(["file.faulty", { file: MODEL, repository: "system" }]);
    expect(error.message).toBe(`Not written: ${MODEL} is not a block mapping of \`key: value\` lines`);
    expect(await read(MODEL)).toBe(flow);
  });
});

describe("where the metamodel commands still write (SR-236 AK3)", () => {
  it("[SR-236/AK-k2s3] replaces or removes lines, those of the block scalar too", async () => {
    expect(
      await written(NOTE_DESCRIBED, "metamodel.changeType", { type: "note", description: "Other" }),
    ).toBe(typesLast("    description: Other"));
    expect(await written(NOTE_DESCRIBED, "metamodel.changeType", { type: "note", description: null })).toBe(
      typesLast(""),
    );
    expect(await written(NOTE_DESCRIBED, "metamodel.changeType", { type: "note", name: "Remark" })).toBe(
      NOTE_DESCRIBED.replace("    name: Note\n", "    name: Remark\n"),
    );
    // With note go the property and the status only it had (SR-237 AK5).
    expect(await written(NOTE_DESCRIBED, "metamodel.removeType", { type: "note" })).toBe(
      typesLast("")
        .replace(/ {2}- key: note\n[\s\S]*$/, "")
        .replace("  # Only notes have a remark.\n  - { key: remark, name: Remark, kind: text }\n", "")
        .replace("  - { key: noted, name: Noted }\n", ""),
    );
  });

  it("[SR-236/AK-k2s3] writes within a line of a list or definition in flow style", async () => {
    expect(await written(NOTE_DESCRIBED, "metamodel.addStatus", { type: "note", status: "open" })).toBe(
      NOTE_DESCRIBED.replace("    statuses: [draft, noted]\n", "    statuses: [draft, noted, open]\n"),
    );
    const flow = `${SMALL_MODEL}  - { key: closed, name: Closed, description: "Done" }\n  # Closed.\n  - key: shut\n    name: Shut\n    description: |\n      Done.`;
    expect(await written(flow, "metamodel.changeStatus", { status: "closed", invalid: true })).toBe(
      flow.replace(', description: "Done" }', ', description: "Done", invalid: true }'),
    );
  });

  it("[SR-236/AK-k2s3] writes at another place of the file", async () => {
    const at = NOTE_DESCRIBED.indexOf("relations:");
    expect(
      await written(NOTE_DESCRIBED, "metamodel.addRelationKind", { name: "Causes", targetTypes: ["hazard"] }),
    ).toBe(
      `${NOTE_DESCRIBED.slice(0, at)}${RELATIONS}  - key: causes\n    name: Causes\n    target-types: [hazard]\n${NOTE_DESCRIBED.slice(at + RELATIONS.length)}`,
    );
  });

  it("[SR-236/AK-k2s3] writes after the block scalar when the file ends with a line ending", async () => {
    expect(
      await written(`${NOTE_DESCRIBED}\n`, "metamodel.addType", { name: "Risk two", prefix: "RT" }),
    ).toBe(
      `${NOTE_DESCRIBED}\n  - key: risk-two\n    name: Risk two\n    prefix: RT\n    required: [title]\n`,
    );
  });

  it("[SR-236/AK-k2s3] adds the line ending of the file before new lines when the last value is no block scalar", async () => {
    const plain = typesLast("    description: A note.");
    expect(await written(plain, "metamodel.addType", { name: "Risk two", prefix: "RT" })).toBe(
      `${plain}\n  - key: risk-two\n    name: Risk two\n    prefix: RT\n    required: [title]\n`,
    );
    const crlf = plain.replace("reqseq-metamodel: 1\n", "reqseq-metamodel: 1\r\n");
    expect(await written(crlf, "metamodel.addType", { name: "Risk two", prefix: "RT" })).toBe(
      `${crlf}\r\n  - key: risk-two\r\n    name: Risk two\r\n    prefix: RT\r\n    required: [title]\r\n`,
    );
  });
});
