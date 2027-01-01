// What every page of the workspace reads, as ReqSeq returns it: the metamodel, the workspace's name, the variants
// and every element with its verification. Loaded once and again after a change; the store only looks things up,
// every number and status is ReqSeq's. An area keeps data of its own by `store.epoch`, which grows with each load.
import type { DataExportElementPart, DataExportRowVerification } from "@reqseq/core";
import type { InputOf, OutputOf } from "./api.js";
import { call } from "./api.js";
import { tellOtherTabs } from "./events.js";
import { PAGE, allPages } from "./pages.js";
import type { Metamodel } from "./meaning.js";
import { isInvalid, propKey, statusName, typesWith } from "./meaning.js";
import { preference, setPreference } from "./preferences.js";

export type ElementPart = DataExportElementPart;

export interface Store {
  mm: Metamodel;
  workspaceName: string;
  /** The metamodel is missing or faulty: nothing in the workspace can be written. */
  readOnly: boolean;
  /** The names of the repositories whose elements cannot be written. */
  readOnlyRepositories: ReadonlySet<string>;
  /** The repository that holds the workspace file, into which a new element is written. */
  mainRepository: string | undefined;
  /** The absolute path of each repository on this machine, by its name. */
  repositoryPaths: ReadonlyMap<string, string>;
  /** The evidence folders of the workspace file, relative to the workspace root. */
  evidenceFolders: readonly string[];
  /** `core` or the UUID of a variant: the view verification is shown for. */
  view: string;
  variants: readonly ElementPart[];
  byId: ReadonlyMap<string, ElementPart>;
  /** By identifier and by short ID, lower case. */
  byRef: ReadonlyMap<string, ElementPart>;
  /** The refs of `byRef` that name several elements, with each of them. */
  shared: ReadonlyMap<string, readonly ElementPart[]>;
  verification: ReadonlyMap<string, DataExportRowVerification>;
  /** Grows with each load. */
  epoch: number;
}

/** Every page of `element.list` with `input`. */
export const listAll = (input: InputOf<"element.list">): Promise<OutputOf<"element.list">[]> =>
  allPages(
    (offset) => call("element.list", { ...input, limit: PAGE, offset }),
    (page) => page.partial?.length ?? 0,
  );

export const store: Store = {
  mm: { types: [], properties: [], relations: [], statuses: [] },
  workspaceName: "",
  readOnly: false,
  readOnlyRepositories: new Set(),
  mainRepository: undefined,
  repositoryPaths: new Map(),
  evidenceFolders: [],
  view: preference("view", "core"),
  variants: [],
  byId: new Map(),
  byRef: new Map(),
  shared: new Map(),
  verification: new Map(),
  epoch: 0,
};

/** Whether the workspace can have variants at all (a property with the meaning validity). */
export const hasVariants = (): boolean => propKey(store.mm, "validity") !== undefined;
/** The view part of a selection: none where the workspace knows no variants, since ReqSeq refuses one there. */
export const viewSelection = (): { view?: string } => (hasVariants() ? { view: store.view } : {});

export function setView(view: string): void {
  store.view = view;
  setPreference("view", view);
}

export async function load(): Promise<Store> {
  const [mm, status] = await Promise.all([call("metamodel.get"), call("workspace.status")]);
  store.mm = mm;
  store.workspaceName = status.name;
  store.readOnly = status.readOnly;
  store.readOnlyRepositories = new Set(
    status.repositories.filter((r) => r.readOnly === true).map(({ name }) => name),
  );
  store.mainRepository = status.repositories.find((r) => r.path === ".")?.name;
  store.repositoryPaths = new Map(
    status.repositories.flatMap((r) => (r.absolutePath === undefined ? [] : [[r.name, r.absolutePath]])),
  );
  store.evidenceFolders = status.evidence.flatMap((e) => e.folder ?? []);
  const variantTypes = typesWith(mm, "variant");
  store.variants =
    variantTypes.length === 0
      ? []
      : await listAll({ fields: ["title", "identifier"], selection: { where: { type: variantTypes } } }).then(
          (pages) => pages.flatMap((p) => p.partial ?? []),
        );
  if (store.view !== "core" && !store.variants.some((v) => v.id === store.view)) {
    setView("core");
  }
  const pages = await listAll({ withVerification: true, fields: ["title", "status", "type", "identifier"] });
  const list = {
    partial: pages.flatMap((p) => p.partial ?? []),
    rowVerification: pages.flatMap((p) => p.rowVerification ?? []),
  };
  const byId = new Map<string, ElementPart>();
  const byRef = new Map<string, ElementPart>();
  const shared = new Map<string, ElementPart[]>();
  const addRef = (ref: string, e: ElementPart): void => {
    const key = ref.toLowerCase();
    const first = byRef.get(key);
    if (first !== undefined && first.id !== e.id) {
      shared.set(key, [...(shared.get(key) ?? [first]), e]);
    } else {
      byRef.set(key, e);
    }
  };
  for (const e of list.partial) {
    byId.set(e.id, e);
    addRef(e.shortId, e);
    if (e.identifier !== undefined) {
      addRef(e.identifier, e);
    }
  }
  store.byId = byId;
  store.byRef = byRef;
  store.shared = shared;
  store.verification = new Map(list.rowVerification.map((r) => [r.id, r]));
  store.epoch += 1;
  return store;
}

/** An element by UUID, identifier or short ID. */
export const el = (ref: string | undefined): ElementPart | undefined =>
  ref === undefined ? undefined : (store.byId.get(ref) ?? store.byRef.get(ref.toLowerCase()));
/** After a write of this page: reads again, and tells the other tabs of the browser to do the same. */
export function loadAfterWrite(): Promise<Store> {
  tellOtherTabs();
  return load();
}

/** Every element `ref` (an identifier or short ID, in any case) names. */
export function namedBy(ref: string): readonly ElementPart[] {
  const key = ref.toLowerCase();
  const one = store.byRef.get(key);
  return store.shared.get(key) ?? (one === undefined ? [] : [one]);
}
/** How a route names an element: its identifier, else its short ID, also where the identifier names another one too. */
export const refOf = (e: Pick<ElementPart, "identifier" | "shortId">): string =>
  e.identifier === undefined || namedBy(e.identifier).some((x) => x.shortId !== e.shortId)
    ? e.shortId
    : e.identifier;
/** The ID people read: the identifier; elements without one show none (the short ID is for links only). */
export const shownId = (e: Pick<ElementPart, "identifier"> | undefined): string => e?.identifier ?? "";
/** The verification of an element in the chosen view, as `element.list` gives it. */
export const verificationOf = (
  id: string,
): { status: string; verified?: number; total?: number } | undefined => {
  const row = store.verification.get(id);
  const entry = row?.verification?.find((v) => v.view === store.view);
  if (entry === undefined) {
    return undefined;
  }
  const criteria = entry.criteria ?? row?.criteria;
  return criteria === undefined
    ? { status: entry.status }
    : { status: entry.status, verified: criteria.verified, total: criteria.total };
};
export const variantName = (view: string): string =>
  view === "core" ? "Core" : (store.byId.get(view)?.title ?? view);
/**
 * A variant as people read it, by UUID: its title (else `title`, as a file stores it, else the UUID), with its
 * status where the metamodel marks that status invalid.
 */
export function variantLabel(id: string, title?: string): string {
  const variant = el(id);
  const name = variant?.title ?? title ?? id;
  return isInvalid(store.mm, variant?.status) ? `${name} (${statusName(store.mm, variant?.status)})` : name;
}
