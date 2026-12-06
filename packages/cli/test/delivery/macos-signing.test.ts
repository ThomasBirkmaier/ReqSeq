// SR-146: the macOS delivery is signed with a Developer ID, notarized and stapled (ADR-0021, Signing). The release
// workflow runs these tests on macOS 26 against the archive of its job `seal`, before anything is published. They skip
// only where the macOS archive is missing or the host is not macOS on Apple silicon; an unsigned or ad hoc signed
// archive fails them.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DeliveryNames } from "@reqseq/testkit";
import {
  DELIVERY_TARGET,
  generateLargeWorkspace,
  deliveryArtifactName,
  deliveryLayout,
  developerIdProblems,
  installDelivery,
  machOFiles,
  writeLargeWorkspace,
} from "@reqseq/testkit";
import { afterAll, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const names = JSON.parse(
  readFileSync(path.join(repo, "toolchain", "packaging", "names.json"), "utf8"),
) as DeliveryNames;
const { version } = JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8")) as { version: string };
const deliveryDir = process.env["REQSEQ_DELIVERY_DIR"] ?? path.join(repo, "delivery");
const artifact = path.join(deliveryDir, deliveryArtifactName(names, "mac", version));
const built = existsSync(artifact);
const target = DELIVERY_TARGET.mac;
const runnable = built && process.platform === target.platform && process.arch === target.cpu;
const notRunnable = built
  ? `needs ${target.platform} on ${target.cpu}`
  : `not built: ${path.basename(artifact)}`;
const layout = deliveryLayout(names, "mac");

/**
 * The extended attribute a browser writes on a download, which Archive Utility passes on to every unpacked file. Its
 * flags 0x0081 leave out 0x0040, which marks a file the user has already allowed to open.
 */
const QUARANTINE = "com.apple.quarantine";

const temps: string[] = [];
afterAll(async () => {
  await Promise.all(temps.splice(0).map((f) => fs.rm(f, { recursive: true, force: true, maxRetries: 3 })));
});

const run = (
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): { status: number | null; stdout: string; stderr: string } => {
  const { status, stdout, stderr } = spawnSync(command, args, { encoding: "utf8", env });
  return { status, stdout, stderr };
};

/** The launcher of `installed` with `args`, its home and cache folder in a temporary folder (as in delivery.test.ts). */
const launch = async (installed: string, args: readonly string[]): Promise<ReturnType<typeof run>> => {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "signing-home-")));
  temps.push(home);
  return run(path.join(installed, layout.launcher), args, {
    ...process.env,
    HOME: home,
    XDG_CACHE_HOME: home,
  });
};

/**
 * A fresh copy of the delivery, unpacked; with `downloaded`, every file carries the mark of a download, written on
 * each file as Archive Utility does, so the result does not depend on whether `ditto` passes it on.
 */
const unpack = async (downloaded: boolean): Promise<string> => {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "signing-")));
  temps.push(folder);
  const installed = await installDelivery(artifact, folder);
  if (downloaded) {
    // Gatekeeper assesses a marked file only when its assessments are on (the release workflow turns them on).
    expect(run("spctl", ["--status"]).stdout.trim()).toBe("assessments enabled");
    const mark = `0081;${Math.floor(Date.now() / 1000).toString(16)};Safari;`;
    const write = run("xattr", ["-w", "-r", QUARANTINE, mark, installed]);
    expect(write.status, write.stderr).toBe(0);
    for (const file of [layout.shell, layout.runtime]) {
      expect(run("xattr", ["-p", QUARANTINE, path.join(installed, file)]).stdout.trim(), file).toBe(mark);
    }
  }
  return installed;
};

it("[SR-146/AK-c8t9] macOS accepts the downloaded and unpacked desktop shell as a notarized app of a Developer ID", async (ctx) => {
  if (!runnable) {
    ctx.skip(notRunnable);
  }
  const app = path.join(await unpack(true), layout.shell);
  // Gatekeeper's own assessment of a downloaded app at its first start; that the shell starts is SR-252 AK1.
  const assessment = run("spctl", ["--assess", "--type", "execute", "-vv", app]);
  expect(assessment.stderr).toMatch(/: accepted$/m);
  expect(assessment.stderr).toMatch(/^source=Notarized Developer ID$/m);
  expect(assessment.status, assessment.stderr).toBe(0);
});

it("[SR-146/AK-t146] every Mach-O file of the macOS delivery has a valid Developer ID signature, and ReqSeq.app is notarized with its ticket stapled", async (ctx) => {
  if (!runnable) {
    ctx.skip(notRunnable);
  }
  const installed = await unpack(false);
  const files = await machOFiles(installed);
  // The delivery has no native modules: the shell and Node are its only programs (ADR-0020).
  expect(files).toEqual([layout.shellStart, layout.runtime].sort());
  for (const file of files) {
    const verify = run("codesign", ["--verify", "--strict", "--verbose=2", path.join(installed, file)]);
    expect(verify.status, `${file}: ${verify.stderr}`).toBe(0);
    const details = run("codesign", ["-dv", "--verbose=2", path.join(installed, file)]);
    expect(developerIdProblems(details.stderr), file).toEqual([]);
  }
  // Node runs under the hardened runtime with only what V8 needs (ADR-0021, Signing).
  const entitlements = run("codesign", [
    "-d",
    "--entitlements",
    "-",
    "--xml",
    path.join(installed, layout.runtime),
  ]);
  expect([...entitlements.stdout.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])).toEqual([
    "com.apple.security.cs.allow-jit",
    "com.apple.security.cs.allow-unsigned-executable-memory",
  ]);
  const app = path.join(installed, layout.shell);
  const seal = run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);
  expect(seal.status, seal.stderr).toBe(0);
  const notarized = run("codesign", ["--verify", "--check-notarization", "-R=notarized", app]);
  expect(notarized.status, notarized.stderr).toBe(0);
  const stapled = run("xcrun", ["stapler", "validate", app]);
  expect(stapled.status, stapled.stdout + stapled.stderr).toBe(0);
});

it("[SR-146/AK-fmtr] the launcher of the downloaded macOS delivery gives its version before the desktop shell was ever started", async (ctx) => {
  if (!runnable) {
    ctx.skip(notRunnable);
  }
  // A copy of its own: the desktop shell of this copy is never started.
  const installed = await unpack(true);
  // Gatekeeper's verdict on the marked copy: `spctl` assesses only app bundles, so it judges `ReqSeq.app`, whose seal
  // covers Node; Node itself must meet the requirement `notarized`. A copy whose Node is signed ad hoc fails both, so
  // the checks tell the two apart. Whether macOS also refuses such a file when a process starts it does not show on
  // the runner (a test process starting an ad hoc copy ran it); a Mac checks it (ADR-0021 A11).
  const verdict = (
    root: string,
  ): { readonly app: ReturnType<typeof run>; readonly node: ReturnType<typeof run> } => ({
    app: run("spctl", ["--assess", "--type", "execute", "-vv", path.join(root, layout.shell)]),
    node: run("codesign", ["--verify", "--strict", "-vv", "-R=notarized", path.join(root, layout.runtime)]),
  });
  const shipped = verdict(installed);
  expect(shipped.app.stderr).toMatch(/^source=Notarized Developer ID$/m);
  expect(shipped.app.status, shipped.app.stderr).toBe(0);
  expect(shipped.node.status, shipped.node.stderr).toBe(0);
  const control = await unpack(true);
  const adhoc = run("codesign", ["--force", "--sign", "-", path.join(control, layout.runtime)]);
  expect(adhoc.status, adhoc.stderr).toBe(0);
  const rejected = verdict(control);
  // Gatekeeper refuses the broken seal before it judges the source ("a sealed resource is missing or invalid").
  expect(rejected.app.status, rejected.app.stderr).not.toBe(0);
  expect(rejected.app.stderr).not.toMatch(/^source=Notarized Developer ID$/m);
  expect(rejected.node.status).not.toBe(0);
  // The start itself: the launcher runs the marked Node and gives the version.
  const launcher = await launch(installed, ["--version"]);
  expect(launcher.stderr).toBe("");
  expect(launcher.status).toBe(0);
  expect(launcher.stdout.trim()).toBe(version);
});

it("the re-signed Node of the macOS delivery loads a workspace large enough for the worker threads of a cold load", async (ctx) => {
  if (!runnable) {
    ctx.skip(notRunnable);
  }
  // 1,200 element files lie above the threshold from which a cold load reads in worker threads (core's store.ts),
  // so V8 runs in several threads under the entitlements of node.entitlements (ADR-0021, Signing).
  const installed = await unpack(false);
  const ws = await writeLargeWorkspace(
    generateLargeWorkspace({ version: () => "n1:0000000000000000", elements: 1_200, relations: 2_400 }),
  );
  try {
    const list = await launch(installed, ["element", "list", "--workspace", ws.path("system"), "--json"]);
    expect(list.stderr).toBe("");
    expect(list.status).toBe(0);
    expect((JSON.parse(list.stdout) as { answer: string }).answer).toMatch(/ of 1200 elements\.$/);
  } finally {
    await ws.cleanup();
  }
});
