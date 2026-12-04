import { describe, expect, it } from "vitest";
import { generateLargeWorkspace, withStatusVersions } from "./index.js";

describe("status versions of the generated workspace (SR-175 AK4 worst case)", () => {
  it("approves every element with the given status version and leaves the other files", () => {
    const generated = generateLargeWorkspace({
      version: () => "n1:0000000000000000",
      elements: 500,
      relations: 2000,
    });
    const { workspace, count } = withStatusVersions(generated, "n1:0123456789abcdef");
    expect(count).toBe(generated.elements.length);
    for (const element of generated.elements) {
      const file = [...workspace.files.keys()].find((f) => f.endsWith(element.file)) ?? "";
      const content = workspace.files.get(file) ?? "";
      expect(content).toMatch(/^status: approved\nstatus-version: n1:0123456789abcdef$/m);
      expect(content.match(/^status:/gm)).toHaveLength(1);
    }
    const others = [...generated.files].filter(([, content]) => !/^status:/m.test(content));
    expect(others.length).toBeGreaterThan(0);
    expect(others.every(([file, content]) => workspace.files.get(file) === content)).toBe(true);
  });
});
