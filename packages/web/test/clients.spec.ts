// The clients of AI agents in the web UI (SR-267): on the first page of the desktop shell after its start the page
// renews the entries the user agreed to and offers the others, as `onStart` of `tool.clients` says; in a browser it
// does neither; the page of the clients adds and removes the entry of each. Most tests run the UI server with the
// product's runtime except the four client commands, whose outputs they give and whose calls they record; the tests
// of the page of the clients run all of it, with every user place in a temporary folder (`withUserPlaces`), where
// only Claude Desktop is found. The desktop shell is its marker on the page (`isTauri`, as Tauri sets it).
import fs from "node:fs/promises";
import path from "node:path";
import type { Page } from "@playwright/test";
import type { CommandRunner, UiServer } from "@reqseq/api";
import { createUiServer } from "@reqseq/api";
import type { CommandTypes, InvokeContext } from "@reqseq/core";
import { CommandError, Workspace, getCommandRuntime } from "@reqseq/core";
import { drawn, expect, test } from "./fixtures.js";
import { PAGES, runner, withUserPlaces } from "./start-ui.js";

type Survey = CommandTypes["tool.clients"]["output"];
type Surveyed = Survey["clients"][number];
type Outcomes = CommandTypes["tool.addToClients"]["output"];

const WRITES = ["tool.addToClients", "tool.removeFromClients", "tool.declineClients"] as const;
type Write = (typeof WRITES)[number];

interface Call {
  readonly name: Write;
  readonly clients: readonly string[];
}

/** A client of the survey with its start action. */
const surveyed = (
  client: Surveyed["client"],
  onStart: Surveyed["onStart"],
  more: Partial<Surveyed> = {},
): Surveyed => ({
  client,
  found: true,
  folder: `/home/u/${client}`,
  file: `/home/u/${client}/config`,
  entry: { kind: "none" },
  decision: "none",
  onStart,
  ...more,
});

const survey = (...clients: Surveyed[]): Survey => ({ answer: "Found 3 clients.", clients });

/** Every client done, with `more` for each. */
const doneFor = (clients: readonly string[], more: Partial<Outcomes["clients"][number]> = {}): Outcomes => ({
  answer: `Done for ${String(clients.length)} clients.`,
  clients: clients.map((client) => ({
    client: client as Surveyed["client"],
    done: true,
    changed: true,
    ...more,
  })),
});

interface Fake {
  readonly runner: CommandRunner;
  readonly calls: Call[];
}

/**
 * The product's runtime with `tool.clients` answering `answer` and the write commands recorded and answered by
 * `write` (default: done for every client).
 */
const fake = (
  answer: Survey,
  write: (call: Call) => Promise<Outcomes> = (call) => Promise.resolve(doneFor(call.clients)),
): Fake => {
  const calls: Call[] = [];
  return {
    calls,
    runner: {
      contracts: runner.contracts,
      invoke: (name: string, input: unknown, ctx: InvokeContext): Promise<unknown> => {
        if (name === "tool.clients") {
          return Promise.resolve(answer);
        }
        if ((WRITES as readonly string[]).includes(name)) {
          const call = { name: name as Write, clients: (input as { clients: string[] }).clients };
          calls.push(call);
          return write(call);
        }
        return runner.invoke(name, input, ctx);
      },
    },
  };
};

/** The page in the window of the desktop shell: Tauri's marker before any script of the page runs. */
const asShell = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    Object.assign(globalThis, { isTauri: true });
  });
};

/** A UI server with `run`, on `workspace` or without one, closed after `use`. */
async function serving(
  run: CommandRunner,
  workspace: string | undefined,
  use: (server: UiServer) => Promise<void>,
): Promise<void> {
  const server = await createUiServer({
    pages: PAGES,
    runner: run,
    ...(workspace === undefined ? {} : { workspace }),
  });
  try {
    await use(server);
  } finally {
    await server.close();
  }
}

const offerOf = (page: Page) => page.getByRole("dialog", { name: "Add ReqSeq to your AI agent clients" });

const OFFER = survey(
  surveyed(
    "claude-desktop",
    { action: "offer" },
    { entry: { kind: "other", command: "/opt/old/reqseq", args: ["mcp"] } },
  ),
  surveyed("claude-code", { action: "offer" }),
  surveyed(
    "codex-cli",
    { action: "explain", reason: "The command codex of Codex CLI was not found" },
    { clientCommand: { name: "codex", found: false } },
  ),
);

test("[SR-267/AK-r571] the first page of the desktop shell offers the clients to add, with or without a workspace; adding declines the others", async ({
  page,
  ui,
}) => {
  const { runner: run, calls } = fake(OFFER);
  await serving(run, ui.root, async (server) => {
    await asShell(page);
    await page.goto(server.url);
    const offer = offerOf(page);
    await expect(offer).toBeVisible();
    // The page loads behind the offer.
    await drawn(page, "/q/overview");
    // Each offered client with its entry, the one that replaces an entry says so; the explained one has no choice.
    const desktop = offer.locator('li[data-client="claude-desktop"]');
    await expect(desktop).toContainText("Has another entry: /opt/old/reqseq mcp.");
    await expect(desktop).toContainText("Adding replaces this entry.");
    await expect(offer.locator('li[data-client="claude-code"]')).toContainText("No entry for ReqSeq.");
    const codex = offer.locator('li[data-client="codex-cli"]');
    await expect(codex).toContainText("Codex CLI");
    await expect(codex).toContainText("The command codex of Codex CLI was not found.");
    await expect(codex.getByRole("checkbox")).toHaveCount(0);
    await expect(offer.getByRole("checkbox", { name: "Claude Desktop" })).toBeChecked();
    expect(calls).toEqual([]);

    await offer.getByRole("checkbox", { name: "Claude Code" }).uncheck();
    await offer.getByRole("button", { name: "Add", exact: true }).click();
    await expect(offer.getByRole("button", { name: "Done" })).toBeVisible();
    expect(calls).toEqual([
      { name: "tool.addToClients", clients: ["claude-desktop"] },
      { name: "tool.declineClients", clients: ["claude-code"] },
    ]);
    await offer.getByRole("button", { name: "Done" }).click();
    await expect(offer).toHaveCount(0);

    // A reload offers nothing again.
    await page.reload();
    await drawn(page, "/q/overview");
    await expect(offerOf(page)).toHaveCount(0);
    expect(calls).toHaveLength(2);
  });

  // Without a workspace: declining declines all offered clients.
  const declining = fake(OFFER);
  await serving(declining.runner, undefined, async (server) => {
    const other = await page.context().newPage();
    await asShell(other);
    await other.goto(server.url);
    await drawn(other, "/w/open");
    const offer = offerOf(other);
    await offer.getByRole("button", { name: "Don't add" }).click();
    await expect(offer.getByRole("button", { name: "Done" })).toBeVisible();
    expect(declining.calls).toEqual([
      { name: "tool.declineClients", clients: ["claude-desktop", "claude-code"] },
    ]);
    await other.close();
  });

  // Closed without a choice: nothing is remembered.
  const closing = fake(OFFER);
  await serving(closing.runner, ui.root, async (server) => {
    const other = await page.context().newPage();
    await asShell(other);
    await other.goto(server.url);
    await offerOf(other).getByRole("button", { name: "Close" }).click();
    await expect(offerOf(other)).toHaveCount(0);
    await other.goto("about:blank");
    await other.goto(server.url);
    await offerOf(other).press("Escape");
    await expect(offerOf(other)).toHaveCount(0);
    await drawn(other, "/q/overview");
    expect(closing.calls).toEqual([]);
    await other.close();
  });
});

test("[SR-267/AK-jdmc] after adding, the page shows the output of the command for each client, a warning too", async ({
  page,
  ui,
}) => {
  const { runner: run } = fake(OFFER, (call) =>
    Promise.resolve(
      call.name === "tool.addToClients"
        ? {
            answer: "Added ReqSeq to 1 client.",
            clients: [
              {
                client: "claude-desktop",
                done: true,
                changed: true,
                backup: "/home/u/claude-desktop/config.reqseq-backup",
                next: "Quit Claude Desktop and open it again",
                previous: { command: "/opt/old/reqseq", args: ["mcp"] },
                warning: "The decision could not be recorded: the file of decisions is locked",
              },
            ],
          }
        : doneFor(call.clients, { changed: false }),
    ),
  );
  await serving(run, ui.root, async (server) => {
    await asShell(page);
    await page.goto(server.url);
    const offer = offerOf(page);
    await offer.getByRole("checkbox", { name: "Claude Code" }).uncheck();
    await offer.getByRole("button", { name: "Add", exact: true }).click();
    const added = offer.locator('li[data-client="claude-desktop"]');
    await expect(added).toContainText("Done: its configuration changed.");
    await expect(added).toContainText("The entry it replaced or removed: /opt/old/reqseq mcp.");
    await expect(added).toContainText("/home/u/claude-desktop/config.reqseq-backup");
    await expect(added).toContainText("Quit Claude Desktop and open it again.");
    await expect(added).toContainText(
      "Warning: The decision could not be recorded: the file of decisions is locked.",
    );
    await expect(offer).toContainText("Added ReqSeq to 1 client.");
  });
});

test("[SR-267/AK-zmcx] the entries the user agreed to are renewed without asking, with a note on every start; a failure names its reason", async ({
  page,
  ui,
}) => {
  const agreed = survey(
    surveyed("claude-desktop", { action: "renew" }, { decision: "agreed", entry: { kind: "none" } }),
    surveyed(
      "claude-code",
      { action: "nothing" },
      { decision: "agreed", entry: { kind: "this-installation" } },
    ),
    surveyed(
      "codex-cli",
      { action: "explain", reason: "The command codex of Codex CLI was not found" },
      { decision: "agreed" },
    ),
  );
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { runner: run, calls } = fake(agreed, async (call) => {
    await held;
    return doneFor(call.clients, { next: "Quit Claude Desktop and open it again" });
  });
  await serving(run, ui.root, async (server) => {
    await asShell(page);
    await page.goto(server.url);
    // The page loads while the entry is being added; nothing is asked.
    await drawn(page, "/q/overview");
    await expect.poll(() => calls).toEqual([{ name: "tool.addToClients", clients: ["claude-desktop"] }]);
    await expect(offerOf(page)).toHaveCount(0);
    release();
    const note = page.locator("#clients-note");
    await expect(note).toContainText("ReqSeq added its entry again to Claude Desktop, as you agreed.");
    await expect(note).toContainText("Quit Claude Desktop and open it again.");
    // The client the user agreed to that cannot get its entry, with the reason.
    await expect(note.locator('li[data-client="codex-cli"]')).toContainText(
      "The command codex of Codex CLI was not found.",
    );
    // It points to the page where the entry is removed.
    await note.getByRole("link", { name: "Clients on this computer" }).click();
    await expect(page).toHaveURL(/#\/w\/clients$/);
  });

  // A failed renewal names the reason, on every start.
  const failing = fake(agreed, (call) =>
    Promise.reject(
      new CommandError("clients.not-done", "Not done for 1 client.", {
        command: call.name,
        clients: [{ client: "claude-desktop", done: false, reason: "The file is a link" }],
      }),
    ),
  );
  await serving(failing.runner, ui.root, async (server) => {
    for (let start = 0; start < 2; start += 1) {
      const other = await page.context().newPage();
      await asShell(other);
      await other.goto(server.url);
      const note = other.locator("#clients-note");
      await expect(note).toContainText("ReqSeq could not add its entry again");
      await expect(note.locator('li[data-client="claude-desktop"]')).toContainText(
        "Not done: The file is a link.",
      );
      await other.close();
    }
    expect(failing.calls).toHaveLength(2);
  });

  // Nothing to renew and no client agreed to explained: no note.
  const quiet = fake(
    survey(
      surveyed(
        "claude-desktop",
        { action: "nothing" },
        { decision: "agreed", entry: { kind: "this-installation" } },
      ),
      surveyed("claude-code", {
        action: "explain",
        reason: "The command claude of Claude Code was not found",
      }),
      surveyed("codex-cli", { action: "nothing" }, { found: false, reason: "its folder does not exist" }),
    ),
  );
  await serving(quiet.runner, ui.root, async (server) => {
    const other = await page.context().newPage();
    await asShell(other);
    await other.goto(server.url);
    await drawn(other, "/q/overview");
    // Give a start that would note something the time to do it.
    await other.waitForTimeout(500);
    await expect(other.locator("#clients-note")).toHaveCount(0);
    await expect(offerOf(other)).toHaveCount(0);
    expect(quiet.calls).toEqual([]);
    await other.close();
  });
});

test("[SR-267/AK-hwns] in a browser the page offers nothing and adds nothing of its own; the page of the clients stays", async ({
  page,
  ui,
}) => {
  const both = survey(
    surveyed("claude-desktop", { action: "renew" }, { decision: "agreed" }),
    surveyed("claude-code", { action: "offer" }),
    surveyed("codex-cli", { action: "nothing" }, { found: false, reason: "its folder does not exist" }),
  );
  const { runner: run, calls } = fake(both);
  const surveys: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/tool.clients") {
      surveys.push(r.url());
    }
  });
  await serving(run, ui.root, async (server) => {
    await page.goto(server.url);
    await drawn(page, "/q/overview");
    await page.waitForTimeout(500);
    await expect(offerOf(page)).toHaveCount(0);
    await expect(page.locator("#clients-note")).toHaveCount(0);
    expect(surveys).toEqual([]);
    await page.evaluate(() => {
      location.hash = "/w/clients";
    });
    await drawn(page, "/w/clients");
    await expect(page.locator('tr[data-client="claude-code"]')).toContainText("No entry for ReqSeq.");
    expect(calls).toEqual([]);
  });
});

test("[SR-267/AK-tr1z] the page of the clients shows each client and adds and removes its entry, with and without a workspace", async ({
  page,
  ui,
}) => {
  await withUserPlaces(async () => {
    // Claude Desktop is found: the folder of its file exists.
    const desktop = await clientsFolder();
    await fs.mkdir(desktop, { recursive: true });
    const file = path.join(desktop, "claude_desktop_config.json");
    for (const workspace of [undefined, ui.root]) {
      await serving(runner, workspace, async (server) => {
        const other = await page.context().newPage();
        await other.goto(server.url);
        await drawn(other, workspace === undefined ? "/w/open" : "/q/overview");
        if (workspace !== undefined) {
          await other.evaluate(() => {
            location.hash = "/w/settings";
          });
          await drawn(other, "/w/settings");
        }
        await other.getByRole("link", { name: "Clients on this computer" }).first().click();
        await drawn(other, "/w/clients");
        const rows = other.locator("tbody tr");
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(0)).toContainText("Claude Desktop");
        await expect(rows.nth(1)).toContainText("Claude Code");
        await expect(rows.nth(2)).toContainText("Codex CLI");
        await expect(rows.nth(1)).toContainText("Not found");
        const row = other.locator('tr[data-client="claude-desktop"]');
        await expect(row).toContainText("No entry for ReqSeq.");

        await row.getByRole("button", { name: "Add Claude Desktop" }).click();
        await expect(other.locator('.coutcomes li[data-client="claude-desktop"]')).toContainText(
          "Done: its configuration changed.",
        );
        await expect(row).toContainText("Has the entry of this ReqSeq.");
        await expect(row).toContainText("You agreed to the entry.");
        expect(JSON.parse(await fs.readFile(file, "utf8"))).toHaveProperty(["mcpServers", "reqseq"]);

        await other
          .locator('tr[data-client="claude-desktop"]')
          .getByRole("button", { name: "Remove Claude Desktop" })
          .click();
        await expect(other.locator('tr[data-client="claude-desktop"]')).toContainText("No entry for ReqSeq.");
        await expect(other.locator('tr[data-client="claude-desktop"]')).toContainText(
          "You declined the entry.",
        );
        expect(JSON.parse(await fs.readFile(file, "utf8"))).not.toHaveProperty(["mcpServers", "reqseq"]);

        if (workspace !== undefined) {
          // The setup of Connect AI agent stays where it was, in the settings.
          await other.getByRole("link", { name: "Settings" }).last().click();
          await drawn(other, "/w/settings");
          await other.getByRole("button", { name: "Show setup" }).click();
          await expect(other.locator("[data-setup]")).not.toBeEmpty();
        }
        await other.close();
      });
      await fs.rm(file, { force: true });
      await fs.rm(`${file}.reqseq-backup`, { force: true });
    }
  });
});

test("[SR-267/AK-bppf] while pages load and show elements, no client command runs but the renewal; a person's choice names exactly its clients", async ({
  page,
  ui,
}) => {
  const both = survey(
    surveyed("claude-desktop", { action: "renew" }, { decision: "agreed" }),
    surveyed("claude-code", { action: "offer" }),
    surveyed("codex-cli", { action: "offer" }),
  );
  const { runner: run } = fake(both);
  const recorded: { name: string; body: string }[] = [];
  page.on("request", (r) => {
    const name = new URL(r.url()).pathname.replace(/^\/api\//, "");
    if ((WRITES as readonly string[]).includes(name)) {
      recorded.push({ name, body: r.postData() ?? "" });
    }
  });
  await serving(run, ui.root, async (server) => {
    await asShell(page);
    await page.goto(server.url);
    await drawn(page, "/q/overview");
    await expect(offerOf(page)).toBeVisible();
    await expect(page.locator("#clients-note")).toBeVisible();
    // Pages and elements, without an input that names a client: the offer waits, the page goes on behind it.
    const { partial = [] } = await ui.run("element.list", { limit: 2, fields: ["identifier"] });
    for (const route of [
      "/l/all",
      ...partial.map((e) => `/e/${encodeURIComponent(e.identifier ?? e.shortId)}`),
    ]) {
      await page.evaluate((hash) => {
        location.hash = hash;
      }, route);
      await drawn(page, route);
    }
    // A reload, which is no start of the desktop shell.
    await page.reload();
    await drawn(page, parseHashOf(page.url()));
    expect(recorded).toEqual([
      { name: "tool.addToClients", body: JSON.stringify({ clients: ["claude-desktop"] }) },
    ]);

    // A person's choice on the page of the clients: the call names exactly that client.
    await page.evaluate(() => {
      location.hash = "/w/clients";
    });
    await drawn(page, "/w/clients");
    await page.getByRole("button", { name: "Remove Codex CLI" }).click();
    await expect.poll(() => recorded.length).toBe(2);
    expect(recorded[1]).toEqual({
      name: "tool.removeFromClients",
      body: JSON.stringify({ clients: ["codex-cli"] }),
    });
  });
});

/** The folder of Claude Desktop's file in the user places of this process, as `tool.clients` names it. */
async function clientsFolder(): Promise<string> {
  const runtime = getCommandRuntime();
  const workspace = new Workspace(process.cwd());
  try {
    const out = (await runtime.invoke("tool.clients", {}, { workspace })) as Survey;
    const desktop = out.clients.find((c) => c.client === "claude-desktop");
    return String(desktop?.folder);
  } finally {
    await workspace.close();
  }
}

/** The route the page at `url` shows. */
const parseHashOf = (url: string): string => new URL(url).hash.replace(/^#/, "");
