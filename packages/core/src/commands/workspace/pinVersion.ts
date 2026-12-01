// workspace.pinVersion (SR-255 AK4): writes the running ReqSeq version as the pinned ReqSeq version into the
// workspace file. `invoke` refuses it while write commands are refused (`whileReadOnly: refuse`, SR-011 AK3, AK4).
// It reads the workspace file again, checks it as opening checks it, plans the new bytes line by line
// (`workspace/pin-version.ts`) and writes them only while the file is unchanged since the read (SR-166 AK3). It
// writes nothing else and nothing in Git (D-036).
import type { CommandOutput } from "../../catalog.js";
import { CommandError, defineCommand } from "../../catalog.js";
import { readYamlFile, writeFileAtomic } from "../../files/index.js";
import { PINNED_VERSION_PATTERN, PRODUCT_VERSION } from "../../product.js";
import { WORKSPACE_FILE, checkedWorkspaceFile, workspaceLayoutState } from "../../workspace/index.js";
import { PINNED_VERSION_KEY, pinnedText } from "../../workspace/pin-version.js";
import { sentence } from "../answer.js";

const TITLE = '"Pin ReqSeq version"';

export default defineCommand({
  name: "workspace.pinVersion",
  answer: ({ file, pinnedVersion, previous, written }) =>
    written
      ? sentence(
          `Pinned ReqSeq version ${pinnedVersion} in ${file}`,
          previous === null ? "" : `it pinned ${previous} before`,
        )
      : sentence(`${file} already pins ReqSeq version ${pinnedVersion}`, "nothing written"),
  run: async (ctx): Promise<CommandOutput<"workspace.pinVersion">> => {
    const version = PRODUCT_VERSION;
    if (!PINNED_VERSION_PATTERN.test(version)) {
      throw new CommandError(
        "input.invalid",
        `The ReqSeq version ${version} does not have the form x.y.z; ${TITLE} changes no file`,
        { reason: "version-form", version },
      );
    }
    const { root } = ctx.workspace;
    const read = await readYamlFile(root, WORKSPACE_FILE);
    if (read.kind === "problem" && read.missing === true) {
      throw new CommandError(
        "file.changed-on-disk",
        `Not written: ${WORKSPACE_FILE} was removed since the workspace was opened; ${TITLE} changes no file`,
        { file: WORKSPACE_FILE },
      );
    }
    const yaml = checkedWorkspaceFile(read);
    const before = (yaml.data as Readonly<Record<string, unknown>>)[PINNED_VERSION_KEY];
    // A workspace file that is not faulty holds text of the form x.y.z here, or nothing.
    const previous = typeof before === "string" ? before : null;
    const planned = pinnedText(yaml, version);
    if (planned.kind === "refused") {
      throw new CommandError(
        "file.faulty",
        `Not written: ${WORKSPACE_FILE} line ${String(planned.line)}: ${planned.reason}; ${TITLE} changes no file`,
        { file: WORKSPACE_FILE, line: planned.line },
      );
    }
    const output = { file: WORKSPACE_FILE, pinnedVersion: version, previous };
    if (planned.kind === "same") {
      return { ...output, written: false };
    }
    await writeFileAtomic(root, WORKSPACE_FILE, planned.bytes, yaml.snapshot, { kind: "yaml" });
    // The next command of this process reads the new pinned ReqSeq version; other processes through their watcher.
    await ctx.workspace.reset(workspaceLayoutState);
    return { ...output, written: true };
  },
});
