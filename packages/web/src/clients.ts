// The agent clients on this computer in the web UI (SR-267): how a page shows a client of `tool.clients` and the
// output of the commands that add, remove and decline ReqSeq's entry `reqseq` (SR-265 AK13, AK12), and what the
// page does on the first page of its server that the desktop shell loads after its start: it renews the entries the
// user agreed to and offers the clients to add, as `onStart` of `tool.clients` says for each (SR-265 AK4). The page
// decides nothing of its own (D-083): a write command runs only for the renewal `tool.clients` names, or on a
// person's input that names its clients.
import "./css/clients.css";
import type { OutputOf } from "./api.js";
import { ReqSeqError, call } from "./api.js";
import type { Child } from "./dom.js";
import { announce, h } from "./dom.js";
import { errorBox } from "./layout.js";

/** The route of the page with the clients on this computer, with or without a workspace (SR-267 AK5). */
export const CLIENTS = "/w/clients";

export type Survey = OutputOf<"tool.clients">;
export type Surveyed = Survey["clients"][number];
export type ClientName = Surveyed["client"];
/** The output of `tool.addToClients`, `tool.removeFromClients` and `tool.declineClients`: one shape. */
export type Outcomes = OutputOf<"tool.addToClients">;
type Outcome = Outcomes["clients"][number];
type WriteCommand = "tool.addToClients" | "tool.removeFromClients" | "tool.declineClients";

/** The names of the clients, as the catalog describes its values. */
export const CLIENT_NAMES: Readonly<Record<ClientName, string>> = {
  "claude-desktop": "Claude Desktop",
  "claude-code": "Claude Code",
  "codex-cli": "Codex CLI",
};

/** The program of an entry with its arguments, as `tool.clients` names them. */
const programOf = (entry: { readonly command?: string; readonly args?: readonly string[] }): string =>
  [entry.command ?? "", ...(entry.args ?? [])].filter((part) => part !== "").join(" ");

/** `text` as a sentence: with a full stop unless it ends with one. */
const stop = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

/** What `tool.clients` says of the entry `reqseq` of a client, and of its command, in words. */
export function entryWords(client: Surveyed): string {
  if (!client.found) {
    return client.reason === undefined ? "Not found." : stop(`Not found: ${client.reason}`);
  }
  const entry = client.entry;
  const words =
    entry === undefined || entry.kind === "none"
      ? "No entry for ReqSeq."
      : entry.kind === "this-installation"
        ? "Has the entry of this ReqSeq."
        : entry.kind === "program-missing"
          ? `Has an entry whose program does not exist: ${programOf(entry)}.`
          : entry.kind === "other"
            ? programOf(entry) === ""
              ? "Has another entry, without a program."
              : `Has another entry: ${programOf(entry)}.`
            : `Its configuration cannot be read: ${[
                client.file,
                entry.line === undefined ? undefined : `line ${String(entry.line)}`,
                entry.reason,
              ]
                .filter((part) => part !== undefined)
                .join(", ")}.`;
  const command = client.clientCommand;
  return command === undefined || command.found
    ? words
    : `${words} Its command ${command.name} was not found.`;
}

/** The decision remembered for a client, in words. */
export const decisionWords = (client: Surveyed): string =>
  client.decision === "agreed"
    ? "You agreed to the entry."
    : client.decision === "declined"
      ? "You declined the entry."
      : "No decision yet.";

/** Whether adding replaces an entry `reqseq` that is there (SR-267 AK1). */
const replaces = (client: Surveyed): boolean =>
  client.entry?.kind === "other" || client.entry?.kind === "program-missing";

/** The clients of a write command that failed for one of them (`clients.not-done`, SR-265 AK13), if it says so. */
const outcomesOf = (error: unknown): readonly Outcome[] | undefined => {
  if (!(error instanceof ReqSeqError) || error.code !== "clients.not-done") {
    return undefined;
  }
  const clients = (error.details as { readonly clients?: unknown } | null | undefined)?.clients;
  return Array.isArray(clients) ? (clients as Outcome[]) : undefined;
};

/** What a write command did for one client: done or not and why, and what its output adds (SR-265 AK13, AK12). */
const outcomeItem = (outcome: Outcome): HTMLElement =>
  h(
    "li",
    { "data-client": outcome.client, class: outcome.done ? "done" : "failed" },
    h("strong", null, CLIENT_NAMES[outcome.client]),
    " ",
    outcome.done
      ? outcome.changed === true
        ? "Done: its configuration changed."
        : "Done: nothing to change."
      : outcome.reason === undefined
        ? "Not done."
        : stop(`Not done: ${outcome.reason}`),
    outcome.previous === undefined
      ? null
      : h("span", { class: "cline" }, `The entry it replaced or removed: ${programOf(outcome.previous)}.`),
    outcome.backup === undefined
      ? null
      : h("span", { class: "cline" }, "Backup of the file as it was: ", h("code", null, outcome.backup)),
    outcome.next === undefined ? null : h("span", { class: "cline" }, stop(outcome.next)),
    outcome.warning === undefined
      ? null
      : h("span", { class: "cline cwarn", role: "note" }, stop(`Warning: ${outcome.warning}`)),
  );

/** The output of a write command, client by client (SR-267 AK2). */
export const outcomeList = (outcomes: readonly Outcome[]): HTMLElement =>
  h("ul", { class: "coutcomes" }, outcomes.map(outcomeItem));

/**
 * Runs the write command `name` for `clients` and resolves with what to show: its answer and its output for each
 * client, or, when it failed, the error and, where it names them, the clients with their outcome.
 */
export async function runAndShow(
  name: WriteCommand,
  clients: readonly ClientName[],
): Promise<{ readonly shown: HTMLElement; readonly ok: boolean }> {
  try {
    const output = await call(name, { clients: [...clients] });
    announce(output.answer);
    return {
      ok: true,
      shown: h(
        "div",
        { class: "notice wok", role: "status" },
        h("p", null, output.answer),
        outcomeList(output.clients),
      ),
    };
  } catch (error) {
    const outcomes = outcomesOf(error);
    return {
      ok: false,
      shown: h("div", null, errorBox(error), outcomes === undefined ? null : outcomeList(outcomes)),
    };
  }
}

/** A link to the page of the clients, where an entry is added and removed (SR-267 AK5). */
export const clientsLink = (text: string): HTMLAnchorElement =>
  h("a", { class: "link", href: `#${CLIENTS}` }, text);

// ---------------------------------------------------------------------------------------------------------------
// The start of the desktop shell (SR-267 AK1, AK3)

/**
 * The note of a start (SR-267 AK3): the clients whose entry ReqSeq renewed with what the command did for each, or the
 * reason it failed, and the clients the user agreed to that `tool.clients` explains, each with its reason. It points
 * to the page where an entry is removed. Outside the page's root, so a redraw keeps it.
 */
function startNote(renewed: Child, explained: readonly Surveyed[]): HTMLElement {
  const close = h("button", { type: "button", class: "btn sm" }, "Close");
  const note = h(
    "div",
    { id: "clients-note", class: "notice clients-note", role: "status" },
    renewed,
    explained.length === 0
      ? null
      : h(
          "div",
          null,
          h("p", null, "ReqSeq cannot add its entry again to every client you agreed to:"),
          h(
            "ul",
            { class: "coutcomes" },
            explained.map((client) =>
              h(
                "li",
                { "data-client": client.client },
                h("strong", null, CLIENT_NAMES[client.client]),
                " ",
                stop(client.onStart.reason ?? entryWords(client)),
              ),
            ),
          ),
        ),
    h(
      "p",
      { class: "cfoot" },
      "To remove ReqSeq's entry from a client, open ",
      clientsLink("Clients on this computer"),
      ". ",
      close,
    ),
  );
  close.addEventListener("click", () => {
    note.remove();
  });
  return note;
}

/** Renews the entries of `renew` without asking and shows what happened (SR-267 AK3). The page does not wait. */
async function renewAndNote(renew: readonly Surveyed[], explained: readonly Surveyed[]): Promise<void> {
  let renewed: Child = null;
  if (renew.length > 0) {
    const names = renew.map((client) => CLIENT_NAMES[client.client]).join(", ");
    const { shown, ok } = await runAndShow(
      "tool.addToClients",
      renew.map((client) => client.client),
    );
    renewed = h(
      "div",
      null,
      h(
        "p",
        null,
        h(
          "strong",
          null,
          ok
            ? `ReqSeq added its entry again to ${names}, as you agreed.`
            : `ReqSeq could not add its entry again to every client you agreed to (${names}).`,
        ),
      ),
      shown,
    );
  }
  document.getElementById("clients-note")?.remove();
  document.body.append(startNote(renewed, explained));
}

/** One client offered in the dialog of a start: a checkbox, chosen at first, and what `tool.clients` says of it. */
const offeredRow = (client: Surveyed): { readonly row: HTMLElement; readonly box: HTMLInputElement } => {
  const id = `offer-${client.client}`;
  const box = h("input", { type: "checkbox", id, checked: true, value: client.client });
  return {
    box,
    row: h(
      "li",
      { "data-client": client.client },
      box,
      h("label", { for: id }, CLIENT_NAMES[client.client]),
      h(
        "span",
        { class: "cwhat" },
        entryWords(client),
        replaces(client) ? " Adding replaces this entry." : null,
      ),
    ),
  };
};

/** A client the dialog of a start names with its reason, not to choose (SR-267 AK1). */
const explainedRow = (client: Surveyed): HTMLElement =>
  h(
    "li",
    { "data-client": client.client, class: "explained" },
    h("span", { class: "cnone" }, "–"),
    h("span", null, CLIENT_NAMES[client.client]),
    h("span", { class: "cwhat" }, stop(client.onStart.reason ?? entryWords(client))),
  );

/**
 * The offer of a start (SR-267 AK1): the clients `tool.clients` offers, each with what it says of its entry, and the
 * ones it explains with their reason. **Add** adds the chosen clients and declines the others; **Don't add** declines
 * all offered; **Close** or Escape remembers nothing. Then the dialog shows the output of each command (AK2).
 */
function offer(offered: readonly Surveyed[], explained: readonly Surveyed[]): void {
  const rows = offered.map(offeredRow);
  const body = h(
    "div",
    { class: "dlg-body" },
    h(
      "p",
      null,
      "ReqSeq found these clients of AI agents on this computer. With ReqSeq's entry in its configuration, a client starts ReqSeq's MCP server, so its AI agent can work on your requirements.",
    ),
    h(
      "ul",
      { class: "coffer" },
      rows.map((r) => r.row),
      explained.map(explainedRow),
    ),
    h(
      "p",
      { class: "note" },
      "ReqSeq remembers your choice for each client and asks again only for a client it finds later. Close remembers nothing. You can add or remove the entry at any time under ",
      clientsLink("Clients on this computer"),
      ".",
    ),
  );
  const close = h("button", { type: "button", class: "btn" }, "Close");
  const decline = h("button", { type: "button", class: "btn" }, "Don't add");
  const add = h("button", { type: "button", class: "btn primary" }, "Add");
  const actions = h("div", { class: "dlg-actions" }, close, decline, add);
  const dialog = h(
    "dialog",
    { class: "dlg cdlg", "aria-labelledby": "clients-offer-h", "data-clients-offer": true },
    h("h2", { id: "clients-offer-h" }, "Add ReqSeq to your AI agent clients"),
    body,
    actions,
  );
  close.addEventListener("click", () => {
    dialog.close();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
  });

  /** Runs the commands of the person's choice one after another and shows their output in place of the offer. */
  const decide = async (chosen: readonly ClientName[], others: readonly ClientName[]): Promise<void> => {
    for (const b of [close, decline, add]) {
      b.disabled = true;
    }
    // Escape would close the dialog while the commands run and lose their output (AK2): it waits for them.
    const busy = (event: Event): void => {
      event.preventDefault();
    };
    dialog.addEventListener("cancel", busy);
    const shown: HTMLElement[] = [];
    if (chosen.length > 0) {
      shown.push((await runAndShow("tool.addToClients", chosen)).shown);
    }
    if (others.length > 0) {
      shown.push((await runAndShow("tool.declineClients", others)).shown);
    }
    body.replaceChildren(...shown);
    dialog.removeEventListener("cancel", busy);
    const done = h("button", { type: "button", class: "btn primary" }, "Done");
    done.addEventListener("click", () => {
      dialog.close();
    });
    actions.replaceChildren(done);
    done.focus();
  };
  add.addEventListener("click", () => {
    const chosen = rows.filter((r) => r.box.checked).map((r) => r.box.value as ClientName);
    const others = rows.filter((r) => !r.box.checked).map((r) => r.box.value as ClientName);
    void decide(chosen, others);
  });
  decline.addEventListener("click", () => {
    void decide(
      [],
      rows.map((r) => r.box.value as ClientName),
    );
  });
  document.body.append(dialog);
  dialog.showModal();
}

/**
 * What the page does on the first page its server serves after the start of the desktop shell, with or without a
 * workspace (SR-267 AK1, AK3): it asks `tool.clients` what to do with each client; it renews without asking where it
 * says `renew` and shows a note, also when it explains a client the user agreed to; and it offers the clients where it
 * says `offer`. The page loads without waiting for it. When `tool.clients` fails, nothing is offered or renewed.
 */
export async function atShellStart(): Promise<void> {
  let survey: Survey;
  try {
    survey = await call("tool.clients");
  } catch {
    return;
  }
  const by = (action: Surveyed["onStart"]["action"]): Surveyed[] =>
    survey.clients.filter((client) => client.onStart.action === action);
  const explained = by("explain");
  const renew = by("renew");
  const agreedExplained = explained.filter((client) => client.decision === "agreed");
  if (renew.length > 0 || agreedExplained.length > 0) {
    void renewAndNote(renew, agreedExplained);
  }
  const offered = by("offer");
  if (offered.length > 0) {
    offer(offered, explained);
  }
}
