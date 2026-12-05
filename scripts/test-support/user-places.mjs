// Test setup: every user place ReqSeq reads or writes outside a workspace (the home folder, the OS configuration and
// cache folders, the folders of the agent clients, `USER_PLACE_VARIABLES` of core, SR-265) lies in a temporary folder
// of this test file, so no test reads or writes the places of the person or the runner, such as the real
// configuration of Claude Desktop (ADR-0022). Set directly, not with `vi.stubEnv`, so `unstubEnvs` keeps them; a test
// that stubs one of them gets this value back afterwards. PATH stays as it is: no test starts a client's command.
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";
import { userPlacesIn } from "../../packages/core/src/clients/places.ts";

const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "reqseq-user-places-")));
for (const [name, value] of Object.entries(userPlacesIn(home))) {
  process.env[name] = value;
}

afterAll(() => {
  rmSync(home, { recursive: true, force: true, maxRetries: 3 });
});
