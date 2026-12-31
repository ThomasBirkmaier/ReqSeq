// The subpath `@reqseq/core/markdown-edit` runs in a browser (ADR-0022): a bundle of it holds no Node module and only
// the modules of core named here, and gives there what it gives in Node.
import { builtinModules } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { Window } from "happy-dom";
import { rolldown } from "rolldown";
import { expect, it } from "vitest";
import type { Written } from "./index.js";
import { MARKS, readForEdit, writeFromEdit } from "./index.js";

const isNodeOnly = (specifier: string): boolean =>
  specifier.startsWith("node:") || builtinModules.includes(specifier.split("/")[0] ?? "");

const TEXT = "# Titel\n\n- a &ouml; `b`\n- [x](reqseq:N-1?version=n2:1&repository=lib)\n\n$$\nx\n$$\n";

it("bundles for the browser without a Node module, and reads and writes there as in Node", async () => {
  const nodeOnly = new Set<string>();
  const bundle = await rolldown({
    input: path.join(import.meta.dirname, "index.ts"),
    platform: "browser",
    logLevel: "silent",
    resolve: { extensionAlias: { ".js": [".ts", ".js"] } },
    plugins: [
      {
        name: "node-only",
        resolveId: (specifier) => {
          if (isNodeOnly(specifier)) {
            nodeOnly.add(specifier);
          }
          return null;
        },
      },
    ],
  });
  const { output } = await bundle.generate({ format: "iife", name: "edit", codeSplitting: false });
  await bundle.close();
  expect([...nodeOnly]).toEqual([]);
  const [chunk] = output.filter((each) => each.type === "chunk");
  const src = path.join(import.meta.dirname, "..");
  const own = (chunk?.moduleIds ?? [])
    .map((id) => path.relative(src, id).split(path.sep).join("/"))
    .filter((id) => !id.startsWith("..") && !id.startsWith("markdown-edit/") && !id.includes("\0"));
  expect(own.sort()).toEqual([
    "model/link-destination.ts",
    "model/math-syntax.ts",
    "model/reference-query.ts",
  ]);

  const window = new Window();
  const sandbox = vm.createContext({ document: window.document });
  vm.runInContext(String(chunk?.code), sandbox);
  const inBrowser = (sandbox as { edit: { MARKS: unknown; writeFromEdit: typeof writeFromEdit } }).edit;
  const { blocks } = readForEdit(TEXT);
  const written: Written = inBrowser.writeFromEdit(TEXT, blocks.slice(1));
  expect(JSON.parse(JSON.stringify(written))).toEqual(writeFromEdit(TEXT, blocks.slice(1)));
  expect(JSON.stringify(inBrowser.MARKS)).toBe(JSON.stringify(MARKS));
  await window.happyDOM.close();
});
