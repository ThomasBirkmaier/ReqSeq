// The quick finder: ⌘K (Ctrl+K) on every workspace page, or the search field of the rail, opens a box that finds a
// list (a queue, a type, a package, a saved filter, a perspective) or a page of the workspace menu by its name, and an
// element by `element.search`; Enter opens it, and the last entry opens the whole search.
import "../css/palette.css";
import { call } from "../api.js";
import { h } from "../dom.js";
import { rememberOpener } from "../focus.js";
import { typeDef, typeName, typePlural } from "../meaning.js";
import { allQueues } from "../queues.js";
import { hashOf } from "../router.js";
import { refOf, shownId, store, viewSelection } from "../store.js";
import { savedData } from "./lists.js";
import { MENU_PAGES } from "./workspace-menu.js";

interface Entry {
  readonly label: string;
  readonly hint: string;
  readonly href: string;
}

/** How many entries of each kind show. */
const MOST = 8;

async function listEntries(): Promise<Entry[]> {
  const data = await savedData();
  const packageFacet = data.facets.properties.find(
    (p) => store.mm.properties.find((d) => d.key === p.key)?.meaning === "packages",
  );
  return [
    { label: "Overview", hint: "Inbox", href: hashOf("q", "overview") },
    ...allQueues().map((q) => ({ label: q.title(), hint: "Inbox", href: hashOf("q", q.key) })),
    { label: "All elements", hint: "List", href: hashOf("l", "all") },
    ...data.facets.types.map((t) => ({
      label: typeDef(store.mm, t.key) === undefined ? t.name : typePlural(store.mm, t.key),
      hint: "List",
      href: hashOf("l", "type", t.key),
    })),
    ...(packageFacet?.values ?? []).map((v) => ({
      label: v.title ?? String(v.value),
      // Not the name of the type: the package itself can be among the elements found.
      hint: "Elements in it",
      href: hashOf("l", "package", String(v.value)),
    })),
    ...data.filters.map((f) => ({
      label: f.name,
      hint: "Saved filter",
      href: hashOf("l", "filter", f.name),
    })),
    ...data.perspectives.map((p) => ({
      label: p.name,
      hint: "Perspective",
      href: hashOf("l", "perspective", p.name),
    })),
    ...MENU_PAGES.map(({ name, href }) => ({ label: name, hint: "Page", href })),
  ];
}

let openNow: HTMLDialogElement | undefined;

function openFinder(): void {
  if (openNow !== undefined) {
    return;
  }
  const backToOpener = rememberOpener();
  const input = h("input", {
    type: "search",
    role: "combobox",
    "aria-label": "Find a list, a page or an element",
    "aria-controls": "finder-list",
    "aria-expanded": "true",
    "aria-autocomplete": "list",
    autocomplete: "off",
    placeholder: "Find a list, a page or an element",
  });
  const listbox = h("ul", { id: "finder-list", role: "listbox", "aria-label": "Found" });
  const status = h("p", { class: "fhint", "aria-live": "polite" });
  const dialog = h("dialog", { class: "finder", "aria-label": "Find" }, input, listbox, status);
  let lists: Entry[] = [];
  let entries: Entry[] = [];
  let active = 0;
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let leaving = false;

  const goTo = (entry: Entry | undefined): void => {
    if (entry === undefined) {
      return;
    }
    leaving = true;
    dialog.close();
    location.hash = entry.href;
  };

  const draw = (): void => {
    listbox.replaceChildren(
      ...entries.map((entry, at) => {
        const li = h(
          "li",
          {
            id: `finder-${String(at)}`,
            role: "option",
            "aria-selected": at === active ? "true" : "false",
            class: at === active ? "on" : null,
          },
          h("span", { class: "fl" }, entry.label),
          h("span", { class: "fk" }, entry.hint),
        );
        li.addEventListener("mousedown", (event) => {
          event.preventDefault();
          goTo(entry);
        });
        return li;
      }),
    );
    input.setAttribute("aria-activedescendant", entries.length === 0 ? "" : `finder-${String(active)}`);
    listbox.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };

  const search = (query: string): Entry => ({
    label: `Search for “${query}”`,
    hint: "Search",
    href: `${hashOf("l", "search")}?${new URLSearchParams({ q: query }).toString()}`,
  });

  const update = (): void => {
    const query = input.value.trim();
    const words = query.toLowerCase();
    const named = (words === "" ? lists : lists.filter((e) => e.label.toLowerCase().includes(words))).slice(
      0,
      MOST,
    );
    entries = query === "" ? named : [...named, search(query)];
    active = 0;
    draw();
    clearTimeout(timer);
    // A search still on its way no longer counts.
    const mine = ++asked;
    if (query.length < 2) {
      status.textContent = "";
      return;
    }
    timer = setTimeout(() => {
      void call("element.search", { query, limit: MOST, selection: viewSelection() }).then(
        (out) => {
          if (mine !== asked) {
            return;
          }
          const found = out.hits.map((hit) => ({
            label: `${shownId(hit) === "" ? "" : `${shownId(hit)} `}${hit.title}`,
            hint: typeName(store.mm, hit.type),
            href: hashOf("e", refOf(hit)),
          }));
          entries = [...named, ...found, search(query)];
          draw();
          status.textContent = `${String(out.total)} ${out.total === 1 ? "element" : "elements"} found${found.length < out.total ? `, the best ${String(found.length)} shown` : ""}.`;
        },
        () => {
          if (mine === asked) {
            status.textContent = "The search did not answer.";
          }
        },
      );
    }, 150);
  };

  input.addEventListener("input", update);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (entries.length > 0) {
        active = (active + (event.key === "ArrowDown" ? 1 : entries.length - 1)) % entries.length;
        draw();
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      goTo(entries[active]);
    }
  });
  dialog.addEventListener("click", (event) => {
    // A click on the backdrop closes the finder.
    if (event.target === dialog) {
      dialog.close();
    }
  });
  // Another page, by the browser's way back or forward: the finder goes with the page it was opened on. A redraw of
  // the same page raises the event too and leaves it open.
  const page = location.hash;
  const moved = (): void => {
    if (location.hash !== page) {
      leaving = true;
      dialog.close();
    }
  };
  window.addEventListener("hashchange", moved);
  dialog.addEventListener("close", () => {
    window.removeEventListener("hashchange", moved);
    clearTimeout(timer);
    asked += 1;
    dialog.remove();
    openNow = undefined;
    // Going somewhere moves the focus to the new page; closing returns it.
    if (!leaving) {
      backToOpener();
    }
  });
  openNow = dialog;
  document.body.append(dialog);
  dialog.showModal();
  void listEntries().then(
    (got) => {
      lists = got;
      // Typed already: the lists count from the next key, so the entries and the choice stay.
      if (input.value.trim() === "") {
        update();
      }
    },
    () => undefined,
  );
}

// The search field of the rail.
document.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("button[data-find]") !== null) {
    openFinder();
  }
});

document.addEventListener("keydown", (event) => {
  // In a Markdown editor the key sets a link.
  if (event.defaultPrevented) {
    return;
  }
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
    // Only on a workspace page: a page of its own (no token, no workspace) calls nothing.
    if (document.querySelector(".app, .page-bg") === null) {
      return;
    }
    event.preventDefault();
    openFinder();
  }
});
