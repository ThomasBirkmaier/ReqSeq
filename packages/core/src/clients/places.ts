// The environment variables that name the user's own places outside every workspace, which ReqSeq reads and writes
// (SR-265, ADR-0022): the home folder, the configuration and cache folders of the OS, and the folders of the clients.
// One list for every test that runs ReqSeq, so no test reads or writes the places of the person or the runner
// (`scripts/test-support/user-places.mjs`, the CLI's `cliEnv`, the command examples of the docs). Only `node:path`
// is imported, so a setup file of the test run can load it.
import path from "node:path";

/** The variables, each set by `userPlacesIn`. `CLAUDE_CONFIG_DIR` is not read yet: it may move Claude Code's file. */
export const USER_PLACE_VARIABLES = [
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "CODEX_HOME",
  "CLAUDE_CONFIG_DIR",
] as const;

export type UserPlaceVariable = (typeof USER_PLACE_VARIABLES)[number];

/**
 * The values of the variables for a home folder `home` (absolute), every place below it, as each OS lays them out,
 * with the paths of the system the places are for (default this one).
 */
export const userPlacesIn = (
  home: string,
  paths: Pick<path.PlatformPath, "join"> = path,
): Readonly<Record<UserPlaceVariable, string>> => ({
  HOME: home,
  USERPROFILE: home,
  APPDATA: paths.join(home, "AppData", "Roaming"),
  LOCALAPPDATA: paths.join(home, "AppData", "Local"),
  XDG_CONFIG_HOME: paths.join(home, ".config"),
  XDG_CACHE_HOME: paths.join(home, ".cache"),
  CODEX_HOME: paths.join(home, ".codex"),
  CLAUDE_CONFIG_DIR: paths.join(home, ".claude"),
});
