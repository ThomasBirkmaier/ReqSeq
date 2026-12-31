// `runOn` shares a workspace between commands only while no file changed: every answer is the one a new workspace gives.
import { readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Workspace, invoke } from "@reqseq/core";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { expect, onTestFinished, test } from "vitest";
import { runOn } from "./run.js";

const REF = "SR-7b9d0f";

test("an answer follows every change of a file, and is no part of the next one", async () => {
  const workspace = await createFixtureWorkspace({ fixture: "SR-005/cross-repository" });
  onTestFinished(() => workspace.cleanup());
  const root = workspace.path("system");
  const run = runOn(root);
  /** The title `run` answers, after comparing the whole answer with a new workspace. */
  const title = async (): Promise<string | undefined> => {
    const answer = await run("element.get", { ref: REF });
    const fresh = new Workspace(root);
    expect(answer).toEqual(await invoke("element.get", { ref: REF }, { workspace: fresh }));
    await fresh.close();
    return answer.element.title;
  };
  const first = (await title()) ?? "";

  // What a test does with an answer stays its own.
  const before = structuredClone(await run("metamodel.get", {}));
  const { types } = await run("metamodel.get", {});
  expect(types.length).toBeGreaterThan(1);
  (types as unknown[]).reverse();
  expect(await run("metamodel.get", {})).toEqual(before);

  // The same size and the old modification time.
  const { element } = await run("element.get", { ref: REF });
  const file = path.join(root, element.file);
  const { atime, mtime, size } = statSync(file);
  const other = `${first.slice(0, -1)}#`;
  writeFileSync(file, readFileSync(file, "utf8").replace(first, other));
  utimesSync(file, atime, mtime);
  expect(statSync(file).size).toBe(size);
  expect(await title()).toBe(other);

  const { fileSha256 } = await run("element.get", { ref: REF });
  await run("element.update", { ref: REF, title: "Written by run", expectedFileSha256: fileSha256 });
  expect(await title()).toBe("Written by run");
});
