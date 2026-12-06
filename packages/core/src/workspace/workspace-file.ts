// The name of the workspace file, apart from `config.ts`, so that a module that only looks for the file
// (`recent.ts`, which the app's main process loads on its own) loads no schema validator.

/** In the root of the main repository; the folder that holds it is `Workspace.root`. */
export const WORKSPACE_FILE = "reqseq-workspace.yaml";

/**
 * The practices workspace of a Git repository (D-079), in its root: never the workspace a search finds below its
 * start (SR-266 AK1) nor one the message for a folder without a workspace names (SR-226 AK1, AK6); `workspace.init`
 * writes it on request (SR-270).
 */
export const PRACTICES_FOLDER = "reqseq-practices";
