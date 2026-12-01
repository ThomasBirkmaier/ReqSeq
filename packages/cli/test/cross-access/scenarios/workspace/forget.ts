// Cross-access scenarios of workspace.forget, in addition to the default one (cross-access.test.ts), which
// names nothing and is refused (SR-256 AK5). The list of recent workspaces lies in the OS cache folder of
// the test process, outside the copy, so each scenario prepares it before every access and checks it
// after (`after`). Its entries lie outside the copy, at the same paths for every access, so the outputs
// compare equal; none of them exists, and only the root of the copy holds a workspace.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { RecentWorkspace } from "@reqseq/core";
import {
  RECENT_WORKSPACES_FILE,
  readRecentWorkspaces,
  recentWorkspacesFolder,
  rememberWorkspace,
} from "@reqseq/core";
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";

const at = (minute: number): Date => new Date(Date.UTC(2026, 9, 27, 10, minute));

const listFile = (): string => path.join(recentWorkspacesFolder(), RECENT_WORKSPACES_FILE);

/** A folder outside every copy, which does not exist: an entry outside the repositories of the workspace. */
const outside = (name: string): string => path.join(os.tmpdir(), "reqseq-forget-outside", name);

/** A fresh list with `roots`, the first one opened last. */
const listOf = async (roots: readonly string[]): Promise<void> => {
  await fs.rm(listFile(), { force: true });
  for (const [index, root] of [...roots].reverse().entries()) {
    await rememberWorkspace(root, { now: at(index) });
  }
};

const roots = (list: readonly RecentWorkspace[]): string[] => list.map((entry) => entry.root);

scenariosOf("workspace.forget", [
  {
    name: "takes a named workspace outside the repositories off the list and keeps the others",
    tag: "[SR-256/AK-mh43]",
    input: { roots: [outside("a")] },
    expect: "output",
    prepare: async () => {
      await listOf([outside("a"), outside("b"), outside("c")]);
    },
    after: async (_copy, access) => {
      expect([access, roots(await readRecentWorkspaces())]).toEqual([access, [outside("b"), outside("c")]]);
    },
  },
  {
    name: "takes off the workspaces whose reqseq-workspace.yaml is missing",
    tag: "[SR-256/AK-t34c]",
    input: { missing: true },
    expect: "output",
    prepare: async ({ root }) => {
      await listOf([outside("a"), root, outside("b")]);
    },
    after: async ({ root }, access) => {
      expect([access, roots(await readRecentWorkspaces())]).toEqual([access, [root]]);
    },
  },
  {
    name: "names a path that is not in the list and creates no list",
    tag: "[SR-256/AK-ckgw]",
    input: { roots: [outside("a")] },
    expect: "output",
    prepare: async () => {
      await fs.rm(listFile(), { force: true });
    },
    after: async (_copy, access) => {
      expect([access, await fs.stat(listFile()).catch(() => "none")]).toEqual([access, "none"]);
    },
  },
  {
    name: "refuses a list it cannot read and leaves it as it is",
    tag: "[SR-256/AK-g0jv]",
    input: { roots: [outside("a")] },
    expect: "error",
    prepare: async () => {
      await fs.mkdir(path.dirname(listFile()), { recursive: true });
      await fs.writeFile(listFile(), "not a list\n");
    },
    after: async (_copy, access) => {
      expect([access, await fs.readFile(listFile(), "utf8")]).toEqual([access, "not a list\n"]);
    },
  },
  {
    name: "refuses a relative path before it reads the list",
    tag: "[SR-256/AK-qcbh]",
    input: { roots: ["relative/folder"] },
    expect: "error",
    prepare: async () => {
      await fs.mkdir(path.dirname(listFile()), { recursive: true });
      await fs.writeFile(listFile(), "not a list\n");
    },
    after: async (_copy, access) => {
      expect([access, await fs.readFile(listFile(), "utf8")]).toEqual([access, "not a list\n"]);
    },
    check: (results) => {
      expect(results["core"]?.outcome).toMatchObject({ error: { code: "input.invalid" } });
    },
  },
  {
    name: "refuses more than 20 paths",
    tag: "[SR-256/AK-qcbh]",
    input: { roots: Array.from({ length: 21 }, (_, n) => outside(String(n))) },
    expect: "error",
    check: (results) => {
      expect(results["core"]?.outcome).toMatchObject({ error: { code: "input.invalid" } });
    },
  },
]);
