// What `workspace.check` finds, read once per load of the store and shared by the pages that show it.
import type { OutputOf } from "./api.js";
import { call } from "./api.js";
import { store } from "./store.js";

type Check = OutputOf<"workspace.check">;

let checked: { readonly epoch: number; readonly out: Check } | undefined;
let checking: { readonly epoch: number; readonly out: Promise<Check> } | undefined;

/** The check of the workspace as the store holds it now. */
export async function checkWorkspace(): Promise<Check> {
  if (checked?.epoch === store.epoch) {
    return checked.out;
  }
  const epoch = store.epoch;
  if (checking?.epoch !== epoch) {
    const out = call("workspace.check", { severity: "info" });
    checking = { epoch, out };
    // A failed check is asked again on the next page, not reused.
    out.catch(() => {
      if (checking?.out === out) {
        checking = undefined;
      }
    });
  }
  const out = await checking.out;
  if (epoch === store.epoch) {
    checked = { epoch, out };
  }
  return out;
}

/** The answer of the check, once it is there. */
export const checkedNow = (): Check | undefined => (checked?.epoch === store.epoch ? checked.out : undefined);
