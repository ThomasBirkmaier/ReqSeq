// An error of the image lookup that is not `file.faulty` is a bug, not an element without a version
// (SR-175 AK13): element.setStatus passes it on and writes nothing. The lookup is replaced by a
// stand-in that fails on request.
import fs from "node:fs/promises";
import { createFixtureWorkspace } from "@reqseq/testkit";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { Workspace } from "../runtime/workspace.js";
import type * as Images from "./images.js";
import { setElementStatus } from "./status.js";

const failure = vi.hoisted(() => ({ images: undefined as Error | undefined }));

vi.mock("./images.js", async (original) => {
  const real = await original<typeof Images>();
  return {
    ...real,
    embeddedImages: (...args: Parameters<typeof real.embeddedImages>) =>
      failure.images === undefined ? real.embeddedImages(...args) : Promise.reject(failure.images),
  };
});

afterEach(() => {
  failure.images = undefined;
});

describe("setElementStatus and errors that are bugs", () => {
  it("passes on an error of the image lookup that is not file.faulty and writes nothing", async () => {
    const fixture = await createFixtureWorkspace({ fixture: "SR-001/two-elements" });
    onTestFinished(() => fixture.cleanup());
    const workspace = new Workspace(fixture.root);
    onTestFinished(() => workspace.close());
    const file = "requirements/SR-6328cee88fb3.md";
    const before = await fs.readFile(fixture.path(file), "utf8");
    failure.images = new TypeError("a bug");
    await expect(
      setElementStatus(workspace, { refs: ["e8df96ea-a168-4d90-8d65-6328cee88fb3"], status: "approved" }),
    ).rejects.toBe(failure.images);
    expect(await fs.readFile(fixture.path(file), "utf8")).toBe(before);
  });
});
