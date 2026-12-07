// Cross-access scenarios of tool.info, in addition to the default one (cross-access.test.ts).
import { scenariosOf } from "../../scenario.js";

scenariosOf("tool.info", [
  {
    // The MCP server names the origin of its workspace, which the comparison leaves out (SR-161 AK4, AK5).
    name: "versions, build and the open workspace",
    tag: "[SR-161/AK-r14d] [SR-161/AK-hbxy] [SR-161/AK-gdzf] [SR-080/AK-bb1t]",
    input: {},
    expect: "output",
  },
  {
    // The pinned ReqSeq version of the workspace file, the same in every access (SR-255).
    name: "pinned ReqSeq version",
    tag: "[SR-161/AK-r14d] [SR-161/AK-hbxy]",
    fixture: {
      fixture: "SR-004/one-repository",
      files: {
        "reqseq-workspace.yaml":
          'reqseq-workspace: 1\nname: Weather station\nreqseq-version: 0.1.0\nrepositories:\n  - { name: system, url: "", main: true }\nmetamodel: { repository: system, path: metamodel }\n',
      },
      git: true,
    },
    input: {},
    expect: "output",
    check: (results) => {
      for (const [access, { outcome }] of Object.entries(results)) {
        const output =
          "output" in outcome ? (outcome.output as { workspace: { pinnedVersion: unknown } }) : undefined;
        if (output?.workspace.pinnedVersion !== "0.1.0") {
          throw new Error(`${access}: the pinned ReqSeq version is not shown`);
        }
      }
    },
  },
]);
