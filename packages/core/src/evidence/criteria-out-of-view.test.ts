// `criteriaOutOfView` reads the validity entries with the reader of its context (`criterionTargetOf`), the
// one the status counts with, on fixtures/SR-261/views: AK2 (ktwo) of SR-0000d1 holds only in Coast.
import { createFixtureWorkspace } from "@reqseq/testkit";
import { describe, expect, it, onTestFinished } from "vitest";
import { metamodelState } from "../metamodel/index.js";
import {
  acceptanceCriteriaKeyOf,
  criteriaItemsOf,
  criterionEntryTargetFor,
  elementStoreState,
  shortIdState,
} from "../model/index.js";
import { workspaceLayoutState } from "../workspace/index.js";
import { Workspace } from "../runtime/workspace.js";
import { criteriaOutOfView } from "./criteria-out-of-view.js";
import { recordViewContext } from "./in-variant.js";

describe("criteriaOutOfView", () => {
  it("reads the validity entries with the reader of its context", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-261/views" });
    const workspace = new Workspace(fixture.root);
    onTestFinished(async () => {
      await workspace.close();
      await fixture.cleanup();
    });
    const metamodel = await workspace.get(metamodelState);
    const store = await workspace.get(elementStoreState);
    const base = { workspace, metamodel, store, shortIds: await workspace.get(shortIdState) };
    const [element] = store.byId.get("26126126-0000-4000-8000-0000000000d1") ?? [];
    if (element === undefined) {
      throw new Error("fixture without SR-0000d1");
    }
    const reader = criterionEntryTargetFor({
      layout: await workspace.get(workspaceLayoutState),
      store,
      metamodel,
    });
    const items = criteriaItemsOf(element.data, acceptanceCriteriaKeyOf(metamodel));
    const core = { kind: "core" } as const;
    // As the status reads it: AK2 does not hold in the core.
    expect(
      criteriaOutOfView(recordViewContext(base, new Set(), reader), element, core, items, [2])?.criteria,
    ).toEqual([expect.objectContaining({ criterion: 2, key: "ktwo" })]);
    // A reader that names no variant for the entry makes the validity one of another form, which holds
    // wherever the requirement does (SR-261 AK4).
    const none = recordViewContext(base, new Set(), () => () => undefined);
    expect(criteriaOutOfView(none, element, core, items, [2])).toBeUndefined();
  });
});
