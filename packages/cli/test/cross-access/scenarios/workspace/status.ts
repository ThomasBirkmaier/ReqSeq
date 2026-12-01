// Cross-access scenarios of workspace.status, in addition to the default one (cross-access.test.ts).
import { expect } from "vitest";
import { scenariosOf } from "../../scenario.js";

/** The workspace file of the fixture SR-004/one-repository. */
const ONE_REPOSITORY =
  'reqseq-workspace: 1\nname: Weather station\nrepositories:\n  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\nmetamodel: { repository: system, path: metamodel }\n';

scenariosOf("workspace.status", [
  { name: "one repository", input: {}, expect: "output" },
  {
    // A folder without a workspace: the error names creating one there, the same in every access (SR-226 AK1, AK4).
    name: "folder without a workspace",
    tag: "[SR-226/AK-whxq]",
    fixture: { files: { ".keep": "" } },
    input: {},
    expect: "error",
  },
  {
    name: "three repositories, one missing",
    fixture: { fixture: "SR-004/three-repositories", git: ["system", "product"], files: {} },
    root: "system",
    input: {},
    expect: "output",
  },
  {
    // The folder of each location as evidence.record takes it, none for an unlisted repository.
    name: "evidence locations in the main repository, its root, another repository and an unlisted one",
    fixture: {
      fixture: "SR-004/three-repositories",
      git: ["system", "product"],
      files: {
        "system/reqseq-workspace.yaml":
          "reqseq-workspace: 1\nname: Weather station\nrepositories:\n" +
          '  - { name: system, url: "git@git.example.com:ws/system.git", main: true }\n' +
          '  - { name: product, url: "git@git.example.com:ws/product.git" }\n' +
          "metamodel: { repository: system, path: metamodel }\n" +
          "evidence:\n  - { repository: system, path: evidence }\n  - { repository: system, path: . }\n" +
          "  - { repository: product, path: tests/results }\n  - { repository: elsewhere, path: tests }\n",
      },
    },
    root: "system",
    input: {},
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const { evidence } = (outcome as { output: { evidence: { folder?: string }[] } }).output;
        expect(
          evidence.map((location) => location.folder),
          access,
        ).toEqual(["evidence", ".", "../product/tests/results", undefined]);
      }
    },
  },
  {
    name: "metamodel missing (read-only)",
    fixture: {
      files: {
        "reqseq-workspace.yaml":
          "reqseq-workspace: 1\nname: No model\nrepositories:\n" +
          '  - { name: main, url: "git@example.com:main.git", main: true }\n' +
          "metamodel: { repository: main, path: model }\n",
      },
      git: true,
    },
    input: {},
    expect: "output",
  },
  {
    // The mark only; the status AK1 asks for is the evidence.status scenario of SR-173 AK1.
    name: "a repository marked variant-independent (SR-173)",
    fixture: { fixture: "SR-173/independent", git: true },
    input: {},
    expect: "output",
  },
  {
    // Committed with the fixture: every access ignores it with the same warning (#1456).
    name: "a local file tracked by Git",
    tag: "[SR-004/AK-m7c2]",
    fixture: {
      fixture: "SR-004/one-repository",
      git: true,
      files: { ".reqseq/local.yaml": "reqseq-local: 1\n" },
    },
    input: {},
    expect: "output",
    check: (results) => {
      const problems =
        (results["core"]?.outcome as { output?: { problems?: { file?: string; message: string }[] } }).output
          ?.problems ?? [];
      expect(problems.filter((p) => p.file === ".reqseq/local.yaml").map((p) => p.message)).toEqual([
        expect.stringContaining("is tracked by Git"),
      ]);
    },
  },
  {
    // A key reqseq-version of another form than x.y.z: the workspace file is faulty and nothing is read (SR-255 AK1).
    name: "workspace file with a pinned ReqSeq version of another form",
    tag: "[SR-255/AK-q6f0] [SR-004/AK-gm6w]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: { "reqseq-workspace.yaml": `${ONE_REPOSITORY}reqseq-version: 1.2\n` },
      git: true,
    },
    input: {},
    expect: "error",
    check: (results) => {
      const { error } = results["core"]?.outcome as { error: { code: string; message: string } };
      expect(error.code).toBe("file.faulty");
      expect(error.message).toContain("reqseq-version");
    },
  },
  {
    // A faulty workspace file that pins another ReqSeq version: the message names it, to install it, and its
    // release page, the same in every access (SR-255 AK5, AK6).
    name: "faulty workspace file that names a pinned ReqSeq version",
    tag: "[SR-255/AK-fg1s] [SR-008/AK-pm64] [SR-255/AK-bsww]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: {
        "reqseq-workspace.yaml": `${ONE_REPOSITORY.replace("reqseq-workspace: 1", "reqseq-workspace: 2")}reqseq-version: 0.1.0\n`,
      },
      git: true,
    },
    input: {},
    expect: "error",
    check: (results) => {
      const { error } = results["core"]?.outcome as {
        error: { code: string; message: string; details: { pinnedVersion?: string } };
      };
      expect(error.code).toBe("file.faulty");
      expect(error.message).toMatch(
        /; its pinned ReqSeq version is 0\.1\.0: install that ReqSeq version \(release page: https:\/\/github\.com\/ThomasBirkmaier\/ReqSeq\/releases\/tag\/v0\.1\.0\)$/,
      );
      expect(error.details.pinnedVersion).toBe("0.1.0");
    },
  },
  {
    // A pinned ReqSeq version older than the running one: the warning and "Pin ReqSeq version", the same in every
    // access (SR-255 AK2, AK6).
    name: "a pinned ReqSeq version older than the running one",
    tag: "[SR-255/AK-dt1j] [SR-255/AK-bsww]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: { "reqseq-workspace.yaml": `${ONE_REPOSITORY}reqseq-version: 0.1.0\n` },
      git: true,
    },
    input: {},
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: { problems: { code: string; severity: string; message: string }[]; next?: unknown[] };
      };
      expect(output.problems.map((p) => [p.code, p.severity])).toEqual([
        ["workspace.pinned-version-mismatch", "warning"],
      ]);
      expect(output.problems[0]?.message).toContain(
        "install ReqSeq 0.1.0 (release page: https://github.com/ThomasBirkmaier/ReqSeq/releases/tag/v0.1.0)",
      );
      expect(output.next).toEqual([{ command: "workspace.pinVersion", input: {}, open: [] }]);
    },
  },
  {
    // No pinned ReqSeq version: the info and "Pin ReqSeq version", the same in every access (SR-255 AK3, AK6).
    name: "no pinned ReqSeq version",
    tag: "[SR-255/AK-g2kw] [SR-255/AK-bsww]",
    fixture: { fixture: "SR-004/one-repository", git: true },
    input: {},
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: { problems: { code: string; severity: string }[]; next?: unknown[] };
      };
      expect(output.problems.map((p) => [p.code, p.severity])).toEqual([
        ["workspace.pinned-version-missing", "info"],
      ]);
      expect(output.next).toEqual([{ command: "workspace.pinVersion", input: {}, open: [] }]);
    },
  },
  {
    // Read-only (SR-011 AK3): the info without the step, in every access (SR-255 AK3, SR-226 AK5).
    name: "no pinned ReqSeq version while the workspace is read-only",
    tag: "[SR-255/AK-g2kw] [SR-255/AK-bsww]",
    fixture: {
      files: {
        "reqseq-workspace.yaml":
          "reqseq-workspace: 1\nname: No model\nrepositories:\n" +
          '  - { name: main, url: "git@example.com:main.git", main: true }\n' +
          "metamodel: { repository: main, path: model }\n",
      },
      git: true,
    },
    input: {},
    expect: "output",
    check: (results) => {
      const { output } = results["core"]?.outcome as {
        output: { readOnly: boolean; problems: { code: string }[]; next?: unknown[] };
      };
      expect(output.readOnly).toBe(true);
      expect(output.problems.map((p) => p.code)).toContain("workspace.pinned-version-missing");
      expect(output.next).toBeUndefined();
    },
  },
  { name: "unknown input field", input: { extra: 1 }, expect: "error" },
]);
