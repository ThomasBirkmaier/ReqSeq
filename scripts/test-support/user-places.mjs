// Test setup: every user place ReqSeq reads or writes outside a workspace (the home folder, the OS configuration and
// cache folders, the folders of the agent clients, `USER_PLACE_VARIABLES` of core, SR-265) lies in a temporary folder
// of this test file, so no test reads or writes the places of the person or the runner, such as the real
// configuration of Claude Desktop (ADR-0022). Set directly, not with `vi.stubEnv`, so `unstubEnvs` keeps them; a test
// that stubs one of them gets this value back afterwards. The search path is prepended to, never replaced: first an
// empty folder for the fake client commands of a test (`TEST_BIN`), then guards named `claude` and `codex`, so no test
// that runs the client commands with the environment of the process starts a real client's command from the search
// path or the fixed folders after it (SR-265 AK3). A guard that was started fails the test file.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import { userPlacesIn } from "../../packages/core/src/clients/places.ts";
import { TEST_BIN, guardClientCommands, startedGuards } from "../../packages/testkit/src/client-commands.ts";

const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "reqseq-user-places-")));
for (const [name, value] of Object.entries(userPlacesIn(home))) {
  process.env[name] = value;
}
const testBin = path.join(home, TEST_BIN);
const guards = path.join(home, "guard-bin");
mkdirSync(testBin);
guardClientCommands(guards);
const searchPath = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
// No empty entry: on POSIX it would stand for the working folder.
process.env[searchPath] = [testBin, guards, process.env[searchPath] ?? ""]
  .filter((folder) => folder !== "")
  .join(path.delimiter);

afterAll(() => {
  const started = startedGuards(guards);
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  if (started.length > 0) {
    throw new Error(
      `A test started the command ${started.join(" and ")} from the search path; give it a fake in TEST_BIN instead`,
    );
  }
});
