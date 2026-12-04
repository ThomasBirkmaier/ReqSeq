// The worst case of SR-175 AK4 for the performance suite: every generated element is approved, with a
// status version its content does not have, so `workspace check` and `hint list` give the hint
// `element.changed-since-status` at every element and date both versions of each (AK5).
import type { GeneratedWorkspace } from "./large-workspace.js";

/** The problem code of the hint. */
export const CHANGED_SINCE_STATUS_CODE = "element.changed-since-status";

/** `generated` with every element at `approved` and the status version `version`, and how many elements that is. */
export const withStatusVersions = (
  generated: GeneratedWorkspace,
  version: string,
): { readonly workspace: GeneratedWorkspace; readonly count: number } => {
  let count = 0;
  const files = new Map(
    [...generated.files].map(([file, content]): [string, string] => {
      const changed = content.replace(/^status: [a-z-]+$/m, () => {
        count += 1;
        return `status: approved\nstatus-version: ${version}`;
      });
      return [file, changed];
    }),
  );
  return { workspace: { ...generated, files }, count };
};
