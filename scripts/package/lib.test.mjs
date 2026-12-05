import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DELIVERY_SYSTEMS,
  buildInfoOf,
  deliveryArtifactName,
  deliveryFolderName,
  hardLinkEntries,
  infoPlist,
  isBuildLeftover,
  nodeArchiveMembers,
  nodeArchiveUrl,
  nodeNotice,
  nodePinProblems,
  noticesText,
  offlineSiteProblems,
  packageFolders,
  releaseBody,
  releaseNotes,
  removeBuildLeftovers,
  renderLauncher,
  sha256Of,
  shellLayout,
  stagedManifest,
  tagReleasesVersion,
  versionOfTag,
  whatsNewPage,
  writeBuildInfo,
} from "./lib.mjs";

const folders = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((f) => fs.rm(f, { recursive: true, force: true })));
});

const tempFolder = async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "stage-test-"));
  folders.push(folder);
  return folder;
};

/** Writes a package folder with its package.json and other files. */
const writePackage = async (folder, manifest, files = {}) => {
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, "package.json"), JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(folder, name), content);
  }
};

describe("stagedManifest", () => {
  it("pins the workspace packages to the version and drops development fields", () => {
    const manifest = {
      name: "@w/cli",
      version: "0.0.0",
      scripts: { build: "tsc -b" },
      dependencies: { "@w/core": "workspace:*", yaml: "2.9.1" },
      peerDependencies: { "@w/api": "workspace:^" },
      devDependencies: { "@w/testkit": "workspace:*" },
    };
    expect(
      stagedManifest(manifest, { version: "0.3.0", scope: "@w/", extra: { bundleDependencies: true } }),
    ).toEqual({
      name: "@w/cli",
      version: "0.3.0",
      dependencies: { "@w/core": "0.3.0", yaml: "2.9.1" },
      peerDependencies: { "@w/api": "0.3.0" },
      bundleDependencies: true,
    });
  });

  it("refuses a local spec that npm cannot install", () => {
    const manifest = { name: "@w/app", optionalDependencies: { other: "link:../other" } };
    expect(() => stagedManifest(manifest, { version: "1.0.0", scope: "@w/" })).toThrow(
      '@w/app: optionalDependencies.other is still "link:../other"',
    );
  });
});

describe("tagReleasesVersion", () => {
  it.each([
    ["v0.3", "0.3.0", true],
    ["v0.3.0", "0.3.0", true],
    ["v1.2.3", "1.2.3", true],
    ["v1.2", "1.2.3", false],
    ["v0.4", "0.3.0", false],
    ["v0.0.0-rc.324", "0.0.0", false],
    ["0.3.0", "0.3.0", false],
    ["v0.3", "0.3.0-beta", false],
  ])("%s releases %s: %s", (tag, version, expected) => {
    expect(tagReleasesVersion(tag, version)).toBe(expected);
  });
});

describe("releaseNotes", () => {
  it("groups the subjects into new, fixes, specification and other changes, folded, with the compare link", () => {
    const notes = releaseNotes(
      [
        "feat(cli,api): data export as JSON Lines (#319)",
        "SR-062: data store writes JSON Lines (#327)",
        "fix(core): count the activity hold (#342)",
        "spec: SR-061 and SR-062 export as JSON Lines (#322)",
        "docs(spec): SR-063 imports JSON Lines (#330)",
        "feat(spec): approve SR-064 (#331)",
        "fix(spec): SR-065 names its view (#332)",
        "enabler: warn on large pull requests (#315)",
        "test(app): pass the app folder (#314)",
        "",
      ],
      { previous: "v0.4", compareUrl: "https://example.test/compare/v0.4...v0.5" },
    );
    expect(notes).toBe(
      [
        "<details><summary>Technical changes since v0.4</summary>",
        "",
        "### New",
        "",
        "- feat(cli,api): data export as JSON Lines (#319)",
        "- SR-062: data store writes JSON Lines (#327)",
        "",
        "### Fixes",
        "",
        "- fix(core): count the activity hold (#342)",
        "",
        "### Specification",
        "",
        "- spec: SR-061 and SR-062 export as JSON Lines (#322)",
        "- docs(spec): SR-063 imports JSON Lines (#330)",
        "- feat(spec): approve SR-064 (#331)",
        "- fix(spec): SR-065 names its view (#332)",
        "",
        "### Other changes",
        "",
        "- enabler: warn on large pull requests (#315)",
        "- test(app): pass the app folder (#314)",
        "",
        "Full list: https://example.test/compare/v0.4...v0.5",
        "",
        "</details>",
        "",
      ].join("\n"),
    );
  });

  it("mentions nobody and opens no HTML tag", () => {
    expect(
      releaseNotes(["fix: bump @types/node and <details> handling"], { previous: "v1", compareUrl: "u" }),
    ).toContain("- fix: bump `@types/node` and &lt;details> handling");
  });

  it("says so when nothing changed and leaves the link out for the first release", () => {
    expect(releaseNotes([""], { previous: undefined, compareUrl: "unused" })).toBe(
      "<details><summary>Technical changes</summary>\n\nNo changes.\n\n</details>\n",
    );
  });
});

describe("releaseBody", () => {
  const notes = "<details><summary>Technical changes since v1</summary>\n\n</details>\n";

  it("puts the summary first, then the delivery part between markers, then the notes", () => {
    expect(
      releaseBody({ summary: "**New.**\n\n- A point.\n", body: "Download it.\n\n- `a.zip`\n", notes }),
    ).toBe(
      [
        "**New.**",
        "",
        "- A point.",
        "",
        "<!-- delivery -->",
        "Download it.",
        "",
        "- `a.zip`",
        "<!-- /delivery -->",
        "",
        notes,
      ].join("\n"),
    );
  });

  it("keeps the delivery part of an older text and of its own text", () => {
    const older = "Download it.\r\n\r\n## Changes since v0\r\n\r\n### New\r\n\r\n- feat: x (#1)\r\n";
    const first = releaseBody({ summary: "**One.**", body: older, notes });
    expect(first).toContain("<!-- delivery -->\nDownload it.\n<!-- /delivery -->");
    expect(first).not.toContain("feat: x");
    const again = releaseBody({ summary: "**Two.**", body: first, notes });
    expect(again).toBe(first.replace("**One.**", "**Two.**"));
  });
});

describe("versionOfTag", () => {
  it.each([
    ["v0.6", "0.6.0"],
    ["v0.8.5", "0.8.5"],
    ["v0.0.0-rc.1", undefined],
    ["0123abc", undefined],
  ])("%s releases %s", (tag, version) => {
    expect(versionOfTag(tag)).toBe(version);
  });
});

describe("whatsNewPage", () => {
  it("lists new functions, fixes and specification per version, and says when a version has none", () => {
    const page = whatsNewPage([
      { version: "0.2", date: "2026-11-09", subjects: ["feat(app): a key for @types/x <b>", "ci: faster"] },
      { version: "0.1", date: "2026-11-01", subjects: ["test: only tests", ""] },
    ]);
    expect(page).toMatch(/^---\ntitle: What's new\n/);
    expect(page.slice(page.indexOf("## "))).toBe(
      [
        "## 0.2",
        "",
        "Released 2026-11-09.",
        "",
        "### New",
        "",
        "- feat(app): a key for `@types/x` &lt;b>",
        "",
        "## 0.1",
        "",
        "Released 2026-11-01.",
        "",
        "No new functions, fixes or changes to the specification.",
        "",
      ].join("\n"),
    );
  });

  it("shows the summary of a version in place of its subjects", () => {
    const page = whatsNewPage([
      {
        version: "0.2",
        date: "2026-11-09",
        subjects: ["feat(app): a key"],
        summary: "**A key.**\n\n- Press it.\n",
      },
    ]);
    expect(page.slice(page.indexOf("## "))).toBe(
      "## 0.2\n\nReleased 2026-11-09.\n\n**A key.**\n\n- Press it.\n",
    );
  });

  it("says when the history holds no release", () => {
    expect(whatsNewPage([])).toContain("The history this documentation was built from holds no release.");
  });
});

describe("renderLauncher", () => {
  it("fills in the product name and keeps LF", () => {
    expect(renderLauncher("run @PRODUCT@\r\nand @PRODUCT@.exe\n", { productName: "Tool" })).toBe(
      "run Tool\nand Tool.exe\n",
    );
  });

  it("writes CRLF for Windows", () => {
    expect(renderLauncher("a @PRODUCT@\nb\n", { productName: "Tool" }, { crlf: true })).toBe(
      "a Tool\r\nb\r\n",
    );
  });
});

describe("packageFolders and noticesText", () => {
  it("lists flat, scoped and nested packages and skips hidden folders, files and a missing folder", async () => {
    const nm = path.join(await tempFolder(), "node_modules");
    await writePackage(path.join(nm, "a"), { name: "a", version: "1.0.0" });
    await writePackage(path.join(nm, "@s", "b"), { name: "@s/b", version: "2.0.0" });
    await writePackage(path.join(nm, "a", "node_modules", "c"), { name: "c", version: "3.0.0" });
    await fs.mkdir(path.join(nm, ".bin"));
    await fs.writeFile(path.join(nm, ".modules.yaml"), "");
    await fs.writeFile(path.join(nm, "@s", "README"), "");
    const found = (await packageFolders(nm)).map((p) => path.relative(nm, p)).sort();
    expect(found).toEqual([path.join("@s", "b"), "a", path.join("a", "node_modules", "c")].sort());
    expect(await packageFolders(path.join(nm, "missing"))).toEqual([]);
  });

  it("refuses a symbolic link, flat or scoped", async () => {
    const nm = path.join(await tempFolder(), "node_modules");
    await writePackage(path.join(nm, "a"), { name: "a", version: "1.0.0" });
    await fs.mkdir(path.join(nm, "@s"));
    await fs.symlink(path.join(nm, "a"), path.join(nm, "@s", "b"), "junction");
    await expect(packageFolders(nm)).rejects.toThrow(
      `symbolic link in a staged node_modules: ${path.join(nm, "@s", "b")}`,
    );
    await fs.rm(path.join(nm, "@s"), { recursive: true });
    await fs.symlink(path.join(nm, "a"), path.join(nm, "c"), "junction");
    await expect(packageFolders(nm)).rejects.toThrow(
      `symbolic link in a staged node_modules: ${path.join(nm, "c")}`,
    );
  });

  it("names every third-party package once with its licence texts, sorted, without the workspace's own", async () => {
    const one = path.join(await tempFolder(), "node_modules");
    const two = path.join(await tempFolder(), "node_modules");
    await writePackage(
      path.join(one, "@dagrejs", "dagre"),
      { name: "@dagrejs/dagre", version: "3.1.1", license: "MIT" },
      {
        LICENSE: "MIT text of dagre\n",
        "index.js": "",
      },
    );
    await writePackage(path.join(one, "@dagrejs", "graphlib"), {
      name: "@dagrejs/graphlib",
      version: "4.0.5",
      license: "MIT",
    });
    await writePackage(path.join(one, "@w", "core"), { name: "@w/core", version: "0.3.0" });
    await writePackage(path.join(two, "@dagrejs", "graphlib"), {
      name: "@dagrejs/graphlib",
      version: "4.0.5",
      license: "MIT",
    });
    await writePackage(
      path.join(two, "zz"),
      { name: "zz", version: "1.0.0" },
      { "NOTICE.md": "notice\n", COPYING: "copying\n" },
    );
    await writePackage(
      path.join(two, "old"),
      { name: "old", version: "0.1.0", license: { type: "BSD-3-Clause", url: "https://example.org" } },
      { LICENSE: "BSD text\n" },
    );
    const text = await noticesText({
      nodeModules: [one, two],
      scope: "@w/",
      required: ["@dagrejs/dagre", "@dagrejs/graphlib"],
      title: "Third-party software",
    });
    const separator = `\n\n${"-".repeat(72)}\n\n`;
    expect(text).toBe(
      [
        "Third-party software\n\n@dagrejs/dagre 3.1.1\nLicense: MIT\n\nMIT text of dagre",
        "@dagrejs/graphlib 4.0.5\nLicense: MIT\n\n(the package has no licence file)",
        "old 0.1.0\nLicense: BSD-3-Clause\n\nBSD text",
        "zz 1.0.0\nLicense: see below\n\ncopying\nnotice",
      ].join(separator) + "\n",
    );
  });

  it("fails when a required package is missing", async () => {
    const nm = path.join(await tempFolder(), "node_modules");
    await writePackage(path.join(nm, "a"), { name: "a", version: "1.0.0", license: "MIT" });
    await expect(
      noticesText({ nodeModules: [nm], scope: "@w/", required: ["@dagrejs/dagre", "a"], title: "T" }),
    ).rejects.toThrow("third-party notices: @dagrejs/dagre not found");
  });
});

describe("notices of the documentation site and its offline build (SR-141)", () => {
  it("adds the site's entries to the notices, once per name and version", async () => {
    const nm = path.join(await tempFolder(), "node_modules");
    await writePackage(path.join(nm, "svelte"), { name: "svelte", version: "4.2.20", license: "MIT" });
    const text = await noticesText({
      nodeModules: [nm],
      scope: "@w/",
      required: ["svelte", "minicbor"],
      title: "T",
      extra: [
        { name: "minicbor", version: "2.2.1", license: "BlueOak-1.0.0", texts: ["Blue Oak\n"] },
        { name: "svelte", version: "4.2.20", license: "MIT", texts: ["MIT text of svelte"] },
      ],
    });
    expect(text).toBe(
      [
        "T\n\nminicbor 2.2.1\nLicense: BlueOak-1.0.0\n\nBlue Oak",
        "svelte 4.2.20\nLicense: MIT\n\nMIT text of svelte",
      ].join(`\n\n${"-".repeat(72)}\n\n`) + "\n",
    );
  });

  it("accepts the offline build of the version and refuses the Pages build, another version and no site", async () => {
    const site = await tempFolder();
    const index = path.join(site, "index.html");
    const page = (title, href, social = "") =>
      `<html><head><title>${title}</title><link href="${href}">` +
      `<script type="module" src="${href.replace("a.css", "Search.a1.js")}"></script></head>` +
      `<body><div class="sl-flex social-icons astro-1">${social}</div></body></html>`;
    const searchIndex = path.join(site, "search-index.json");
    const options = { product: "Tool", version: "1.2.3" };
    expect(await offlineSiteProblems(site, options)).toEqual([
      `no index.html in ${site}: build the site with REQSEQ_DOCS_OFFLINE=1`,
    ]);
    await fs.writeFile(index, page("Tool | Tool 1.2.3", "/_astro/a.css"));
    expect(await offlineSiteProblems(site, options)).toEqual([
      `no search index with pages in ${searchIndex}`,
      `${index} loads no script with MiniSearch: the search is missing`,
    ]);
    await fs.writeFile(searchIndex, JSON.stringify({ index: { documentCount: 0 } }));
    await fs.mkdir(path.join(site, "_astro"));
    await fs.writeFile(path.join(site, "_astro", "Search.a1.js"), "export {};");
    expect(await offlineSiteProblems(site, options)).toEqual([
      `no search index with pages in ${searchIndex}`,
      `${index} loads no script with MiniSearch: the search is missing`,
    ]);
    await fs.writeFile(searchIndex, JSON.stringify({ index: { documentCount: 2 } }));
    await fs.writeFile(
      path.join(site, "_astro", "Search.a1.js"),
      'throw new Error("MiniSearch: duplicate ID");',
    );
    expect(await offlineSiteProblems(site, options)).toEqual([]);
    await fs.writeFile(
      index,
      page("Tool | Tool 1.2.2", "/Tool/_astro/a.css", '<a href="https://example.org/repo">GitHub</a>'),
    );
    expect(await offlineSiteProblems(site, options)).toEqual([
      `the title of ${index} does not end with "| Tool 1.2.3"`,
      `${index} loads no asset from base /: not the offline build`,
      `${index} links to a social account: not the offline build`,
      `${index} loads no script with MiniSearch: the search is missing`,
    ]);
    await fs.writeFile(index, page("Tool | Tool 1.2.3", "/_astro/a.css"));
    await fs.writeFile(path.join(site, "a.js.map"), "{}");
    // A junction on Windows, which needs no privilege; a plain link elsewhere.
    await fs.symlink(os.tmpdir(), path.join(site, "out"), "junction");
    expect((await offlineSiteProblems(site, options)).sort()).toEqual([
      `build leftover in the site: ${path.join(site, "a.js.map")}`,
      `symbolic link in the site: ${path.join(site, "out")}`,
    ]);
  });
});

describe("build leftovers and hard links", () => {
  it("removes source maps, type declarations and build info and keeps the rest", async () => {
    const root = await tempFolder();
    const files = ["a.js", "a.js.map", "a.d.ts", "b.d.mts", "c.d.cts", "test.tsbuildinfo", "map.js", "a.ts"];
    await fs.mkdir(path.join(root, "dist", "deep"), { recursive: true });
    for (const file of files) {
      await fs.writeFile(path.join(root, "dist", "deep", file), "");
    }
    expect(await removeBuildLeftovers(root)).toBe(5);
    expect((await fs.readdir(path.join(root, "dist", "deep"))).sort()).toEqual(["a.js", "a.ts", "map.js"]);
    expect(isBuildLeftover("x.d.ts")).toBe(true);
  });

  it("finds the hard-link entries of a tar listing", () => {
    const listing = [
      "-rw-r--r-- 0/0 1 1985-10-26 08:15 package/a.js",
      "hrw-r--r-- 0/0 0 1985-10-26 08:15 package/b.js link to package/a.js",
      "drwxr-xr-x 0/0 0 1985-10-26 08:15 package/dir/",
      "",
    ].join("\r\n");
    expect(hardLinkEntries(listing)).toEqual([
      "hrw-r--r-- 0/0 0 1985-10-26 08:15 package/b.js link to package/a.js",
    ]);
  });
});

describe("build info (SR-161)", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";

  it("takes the commit and its date from git log", () => {
    expect(buildInfoOf(`${COMMIT}\r\n2026-11-06T10:00:00+01:00\n`)).toEqual({
      commit: COMMIT,
      date: "2026-11-06T09:00:00.000Z",
    });
  });

  it("refuses a build without a commit", () => {
    expect(() => buildInfoOf("")).toThrow(/no commit/);
    expect(() => buildInfoOf(`${COMMIT}\nnot a date`)).toThrow(/no commit/);
  });

  it("writes it into the staged core, and never through a link out of the staged folder", async () => {
    const top = await fs.mkdtemp(path.join(os.tmpdir(), "reqseq-build-info-"));
    folders.push(top);
    const staged = path.join(top, "cli");
    const dist = path.join(staged, "node_modules", "@reqseq", "core", "dist");
    await fs.mkdir(dist, { recursive: true });
    await fs.writeFile(path.join(dist, "build-info.json"), "old");
    const info = { commit: COMMIT, date: "2026-11-06T09:00:00.000Z" };
    const file = await writeBuildInfo(staged, info);
    expect(JSON.parse(await fs.readFile(file, "utf8"))).toEqual(info);

    const linked = path.join(top, "app");
    const outside = path.join(top, "packages", "core", "dist");
    await fs.mkdir(outside, { recursive: true });
    await fs.mkdir(path.join(linked, "node_modules", "@reqseq"), { recursive: true });
    await fs.symlink(
      path.join(top, "packages", "core"),
      path.join(linked, "node_modules", "@reqseq", "core"),
      "junction",
    );
    await expect(writeBuildInfo(linked, info)).rejects.toThrow(/outside/);
  });
});

describe("archives and the Node runtime (ADR-0020)", () => {
  const names = {
    productName: "Tool",
    folder: "${productName}-${version}-${os}-${arch}",
    artifact: "${productName}-${version}-${os}-${arch}.${ext}",
  };
  const pin = {
    version: "22.1.2",
    url: "https://nodejs.org/dist/v${version}/${file}",
    archives: {
      mac: { file: "node-v22.1.2-darwin-arm64.tar.gz", sha256: "a".repeat(64) },
      linux: { file: "node-v22.1.2-linux-x64.tar.gz", sha256: "b".repeat(64) },
      win: { file: "node-v22.1.2-win-x64.zip", sha256: "c".repeat(64) },
    },
  };

  it("names the folder and the archive of each system, and its launcher and runtime", () => {
    expect(deliveryFolderName(names, "mac", "0.3.0")).toBe("Tool-0.3.0-mac-arm64");
    expect(deliveryArtifactName(names, "linux", "0.3.0")).toBe("Tool-0.3.0-linux-x64.tar.gz");
    expect(deliveryArtifactName(names, "win", "0.3.0")).toBe("Tool-0.3.0-win-x64.zip");
    expect(DELIVERY_SYSTEMS.win.launcher("tool")).toBe("tool.cmd");
    expect(DELIVERY_SYSTEMS.mac.launcher("tool")).toBe("tool");
    expect([DELIVERY_SYSTEMS.linux.node, DELIVERY_SYSTEMS.win.node]).toEqual(["node", "node.exe"]);
  });

  it("puts the desktop shell at its place and the rest beside it, inside the bundle on macOS (SR-249 AK3)", () => {
    const shellNames = { productName: "Tool", appId: "org.example.tool", shellProgram: "tool-shell" };
    const contents = path.join("Tool.app", "Contents");
    expect(shellLayout(shellNames, "mac")).toEqual({
      root: path.join(contents, "Resources"),
      shell: [{ from: "tool-shell", to: path.join(contents, "MacOS", "Tool") }],
      infoPlist: path.join(contents, "Info.plist"),
      icon: path.join(contents, "Resources", "icon.icns"),
    });
    expect(shellLayout(shellNames, "win")).toEqual({
      root: "",
      shell: [{ from: "tool-shell.exe", to: "Tool.exe" }],
    });
    expect(shellLayout(shellNames, "linux")).toEqual({
      root: "",
      shell: [
        { from: "Tool", to: "Tool" },
        { from: "tool-shell", to: "tool-shell" },
      ],
    });
    const plist = infoPlist(shellNames, "0.3.0");
    expect(plist).toContain("<key>CFBundleExecutable</key>\n\t<string>Tool</string>");
    expect(plist).toContain("<key>CFBundleIdentifier</key>\n\t<string>org.example.tool</string>");
    expect(plist).toContain("<key>CFBundleIconName</key>\n\t<string>AppIcon</string>");
    expect(plist).toContain("<key>CFBundleShortVersionString</key>\n\t<string>0.3.0</string>");
    expect(plist.endsWith("</plist>\n")).toBe(true);
  });

  it("accepts an exact pin of the major version of .nvmrc with an archive and a SHA-256 per system", () => {
    expect(nodePinProblems(pin, "22.9.0\n")).toEqual([]);
    expect(nodePinProblems(pin, "22\n")).toEqual(['.nvmrc: "22" is not an exact version']);
    expect(nodePinProblems({ ...pin, version: "22" }, "22")).toEqual([
      '.nvmrc: "22" is not an exact version',
      'node.json: version "22" is not an exact version',
    ]);
    expect(nodePinProblems({ version: undefined }, "22.9.0")).toEqual([
      "node.json: version undefined is not an exact version",
    ]);
    const wrong = {
      ...pin,
      archives: { ...pin.archives, mac: { file: "node-v22.1.2-darwin-x64.tar.gz", sha256: "x" } },
    };
    expect(nodePinProblems(wrong, "24.0.0")).toEqual([
      "node.json: Node 22.1.2 is not of the major version 24 of .nvmrc",
      "node.json: the mac archive is not node-v22.1.2-darwin-arm64.tar.gz",
      "node.json: the mac archive has no SHA-256",
    ]);
    expect(nodePinProblems({ version: "22.1.2" }, "22.9.0")).toHaveLength(6);
  });

  it("gives the download address and the members it takes, without npm", () => {
    expect(nodeArchiveUrl(pin, "win")).toBe("https://nodejs.org/dist/v22.1.2/node-v22.1.2-win-x64.zip");
    expect(nodeArchiveMembers(pin, "win")).toEqual({
      binary: "node-v22.1.2-win-x64/node.exe",
      license: "node-v22.1.2-win-x64/LICENSE",
    });
    expect(nodeArchiveMembers(pin, "linux")).toEqual({
      binary: "node-v22.1.2-linux-x64/bin/node",
      license: "node-v22.1.2-linux-x64/LICENSE",
    });
  });

  it("hashes a file and makes the notice of Node with its full licence", async () => {
    const file = path.join(await tempFolder(), "a");
    await fs.writeFile(file, "abc");
    expect(await sha256Of(file)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    const notice = nodeNotice("22.1.2", "Node.js is licensed ...");
    expect(notice).toMatchObject({ name: "Node.js", version: "22.1.2", texts: ["Node.js is licensed ..."] });
    expect(
      await noticesText({
        nodeModules: [],
        scope: "@t/",
        required: ["Node.js"],
        title: "T",
        extra: [notice],
      }),
    ).toContain(
      "Node.js 22.1.2\nLicense: MIT, and the licences of its parts in its LICENSE below\n\nNode.js is licensed ...",
    );
  });
});
