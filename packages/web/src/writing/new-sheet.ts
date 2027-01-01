// The page of an element that is not created yet: the page people read and write (`sheet.ts`), empty and with a type.
// It starts with the title, the text and what the type requires; "Create" makes the element (`element.create`).
import type { DataExportElement } from "@reqseq/core";
import { relationsFrom } from "@reqseq/core/displays";
import { call, explain } from "../api.js";
import { askSameIdentifier, sameIdentifier } from "../identifier.js";
import { askFirst } from "../leaving.js";
import type { MarkdownEditor, MarkdownEditorOptions } from "../markdown-editor.js";
import { allowedTypes, isInvalid, propDef, propKey, propLabel, propOfType, typeName } from "../meaning.js";
import type { Route } from "../router.js";
import { hashOf, parseHash } from "../router.js";
import { backOf } from "../element-tabs.js";
import { el, loadAfterWrite, refOf, shownId, store } from "../store.js";
import type { Cell } from "./cell.js";
import type { Draft, LeftOut } from "./draft.js";
import { IDENTIFIER, NOTHING_LEFT, createInput, emptyElement, isSameChoice, refusalOf } from "./draft.js";
import { fieldsOf } from "./fields.js";
import type { Row } from "./list.js";
import { NewHead } from "./new-head.js";
import { Planned } from "./planned.js";
import type { Previewed } from "./preview.js";
import type { Properties } from "./properties.js";
import { isSame, propertiesOf, relationId, targetText } from "./properties.js";
import type { Kind } from "./relation-view.js";
import { writtenKinds } from "./relation-view.js";
import type { SheetWords, State, Written } from "./sheet.js";
import { Sheet } from "./sheet.js";
import type { Change } from "./values.js";
import { TEXT, TITLE, propertyOf } from "./values.js";
import { isRequired } from "./value-view.js";
import { and } from "./words.js";
import { leadingBack, wayBack } from "../way-back.js";

/** The empty page of an element of `type`, with `kick` as the line above its title. */
export type DrawNew = (kick: HTMLElement, hasRelations: boolean) => HTMLElement;

const EMPTY: Draft = { type: "", identifier: {}, left: NOTHING_LEFT };

/** The relation kinds an element of `type` can get: the rule of `relation.options`, which takes an element. */
const kindsOf = (type: string): Kind[] =>
  writtenKinds(
    relationsFrom(store.mm, type).map(({ kind: { key, name }, targetTypes }) => ({
      kind: key,
      name,
      targetTypes: [...targetTypes],
    })),
  );

/** What a page is drawn from; how often each part is used changes with every element. */
const metamodelNow = (): string => {
  const { types, properties, relations, statuses } = store.mm;
  return JSON.stringify([types, properties, relations, statuses]);
};

/** The relation a page starts with: from an element, the one that is written for it. */
interface Given {
  readonly kind: string;
  readonly target: string;
}

/** The packages a page starts with: those of the element or of the list it was opened from. */
interface GivenPackages {
  readonly key: string;
  readonly values: readonly string[];
}

/** The relation the address names, where `type` can have it. */
function givenBy({ params }: Route, type: string): Given | undefined {
  const target = el(params.get("target") ?? undefined);
  const kind = kindsOf(type).find((k) => k.kind === params.get("relation"));
  return target === undefined || kind?.targetTypes.includes(target.type ?? "") !== true
    ? undefined
    : { kind: kind.kind, target: target.id };
}

/** The packages the address names, whatever type is chosen; one that is retired takes nothing new. */
function packagesBy({ params }: Route): GivenPackages | undefined {
  const key = propKey(store.mm, "packages");
  if (key === undefined) {
    return undefined;
  }
  const types = allowedTypes(store.mm, propDef(store.mm, key)?.["target-types"]);
  const packages = params
    .getAll("package")
    .flatMap((ref) => el(ref) ?? [])
    .filter((p) => types.includes(p.type ?? "") && !isInvalid(store.mm, p.status));
  return packages.length === 0
    ? undefined
    : {
        key,
        values: packages.map(({ id, repository }) =>
          targetText(id, repository === store.mainRepository ? undefined : repository),
        ),
      };
}

const isWritten = (rows: readonly Row[]): boolean =>
  rows.some(({ cell, gone }) => gone === undefined && !cell.isEmpty);

export class NewSheet extends Sheet {
  declare private planned: Planned;
  private kick: NewHead | undefined;
  private readonly draw: DrawNew;
  /** The relation kinds shown as missing: one stays in its place while the page is written. */
  private readonly missing = new Set<string>();
  /** The metamodel the page was drawn for. */
  private metamodel = metamodelNow();
  /** Between "Create" and the answer to what is asked before it. */
  private isAsking = false;
  /** After a call without an answer: what it was to create, and the elements there were before it. */
  private sent:
    { readonly type: string; readonly title: string; readonly known: ReadonlySet<string> } | undefined;
  /** The metamodel was faulty: the page goes on as it was once it can be read again. */
  private isPaused = false;
  /** The relation the page starts with. */
  private readonly given: Given | undefined;
  private readonly packages: GivenPackages | undefined;

  constructor(
    type: string,
    route: Route,
    make: (options: MarkdownEditorOptions) => MarkdownEditor,
    draw: DrawNew,
    onLeft: () => void,
  ) {
    super(emptyElement(type, store.mainRepository ?? ""), route, make, kindsOf(type), onLeft);
    this.draw = draw;
    this.given = givenBy(route, type);
    this.packages = packagesBy(route);
    this.state = this.unchanged();
  }

  // ---------- What differs from an element that is there ----------

  protected override get words(): SheetWords {
    const back = backOf(wayBack(parseHash(this.hash))).title;
    return { back: `Back to ${back}`, crumb: "New element", save: "Create", done: "Cancel" };
  }

  protected override previewed(_redraw: () => void, _onBack: () => void, onAnswer: () => void): Previewed {
    this.planned = new Planned(onAnswer);
    return this.planned;
  }

  protected override get elsewhere(): readonly string[] {
    return this.identifier === undefined ? [] : [this.identifier];
  }

  protected override isNeeded(kind: string): boolean {
    return this.missing.has(kind);
  }

  private get draft(): Draft {
    return this.state.draft ?? EMPTY;
  }

  /** The property of the identifier, where the type has one. */
  private get identifier(): string | undefined {
    return propOfType(store.mm, this.got.element.type, "identifier");
  }

  // ---------- The type ----------

  /**
   * The page for `type`: title, text and what the type requires, each with what `was` has for it. What has no place in
   * the type is kept beside it. Every cell is made here, so that undo and redo find it again.
   */
  private stateFor(type: string, was?: State): State {
    const got = emptyElement(type, this.got.element.repository);
    const kinds = kindsOf(type);
    this.fields = fieldsOf(got);
    const { values } = this.fields;
    const own = this.held(was);
    const texts = new Map<string, Cell>();
    for (const field of Object.keys(values.texts)) {
      const cell = own.texts.get(field);
      if (cell?.isEmpty === false || [TITLE, TEXT].includes(field) || isRequired(type, propertyOf(field))) {
        texts.set(field, cell ?? this.textCell(field));
      }
    }
    const lists = new Map<string, readonly Row[]>();
    for (const field of Object.keys(values.lists)) {
      const rows = own.lists.get(field) ?? [];
      if (isWritten(rows) || isRequired(type, field)) {
        lists.set(field, rows.length > 0 ? rows : [this.row(field, { at: undefined }, undefined)]);
      }
    }
    const empty = propertiesOf(
      store.mm,
      got,
      kinds.map(({ kind }) => kind),
    );
    const isTarget = (kind: string, id: string): boolean =>
      kinds.find((k) => k.kind === kind)?.targetTypes.includes(el(id)?.type ?? "") === true;
    const { values: chosen, relations } = own.properties;
    const properties: Properties = {
      values: Object.fromEntries(Object.keys(empty.values).map((key) => [key, chosen[key] ?? []])),
      relations: Object.fromEntries(
        Object.keys(empty.relations).map((kind) => [
          kind,
          (relations[kind] ?? []).filter((id) => isTarget(kind, id)),
        ]),
      ),
    };
    const isLeft = ([, all]: readonly [string, readonly string[]]): boolean => all.length > 0;
    const left: LeftOut = {
      texts: new Map([...own.texts].filter(([field, cell]) => !texts.has(field) && !cell.isEmpty)),
      lists: new Map([...own.lists].filter(([field, rows]) => !lists.has(field) && isWritten(rows))),
      properties: {
        values: Object.fromEntries(
          Object.entries(chosen)
            .filter(([key]) => !(key in empty.values))
            .filter(isLeft),
        ),
        relations: Object.fromEntries(
          Object.entries(relations)
            .map(([kind, ids]) => [kind, ids.filter((id) => !isTarget(kind, id))] as const)
            .filter(isLeft),
        ),
      },
    };
    const identifier = was?.draft?.identifier ?? {};
    return { texts, lists, properties, contested: new Set(), draft: { type, identifier, left } };
  }

  /** All that was written, with what the type before had no place for. */
  private held(was: State | undefined): LeftOut {
    if (was === undefined) {
      return NOTHING_LEFT;
    }
    const { left } = was.draft ?? EMPTY;
    const both = (
      a: Readonly<Record<string, readonly string[]>>,
      b: Readonly<Record<string, readonly string[]>>,
    ): Record<string, readonly string[]> =>
      Object.fromEntries(
        [...new Set([...Object.keys(a), ...Object.keys(b)])].map((key) => [
          key,
          [...new Set([...(a[key] ?? []), ...(b[key] ?? [])])],
        ]),
      );
    return {
      texts: new Map([...left.texts, ...was.texts]),
      lists: new Map([...left.lists, ...was.lists]),
      properties: {
        values: both(was.properties.values, left.properties.values),
        relations: both(was.properties.relations, left.properties.relations),
      },
    };
  }

  private setType(type: string): void {
    if (type !== this.got.element.type) {
      this.act(() => this.stateFor(type, this.state));
      // The type is chosen first, and nothing can be created without a title.
      if (this.written.title === undefined) {
        this.focus({ field: TITLE });
      } else {
        this.page?.querySelector<HTMLElement>('[data-ctl="new-type"]')?.focus();
      }
    }
  }

  /** Begins to write on a page drawn for the type of the state. */
  begin(): HTMLElement {
    const { type } = this.draft;
    this.got = emptyElement(type, this.got.element.repository);
    this.fields = fieldsOf(this.got);
    this.kinds = kindsOf(type);
    this.inFile = this.read();
    this.missing.clear();
    const head = new NewHead({
      type,
      choice: () => this.draft.identifier,
      planning: () => this.planned.planning,
      setType: (next) => {
        this.setType(next);
      },
      setChoice: (identifier, part) => {
        if (!isSameChoice(identifier, this.draft.identifier)) {
          this.act(() => ({ ...this.state, draft: { ...this.draft, identifier } }), [], part);
        }
      },
    });
    this.kick = head;
    const page = this.draw(head.element, this.kinds.length > 0);
    this.mount(page);
    return page;
  }

  /** The page for another type takes the place of the one before. */
  private drawAgain(): void {
    const { page: before, giveFocus } = this;
    const { scrollY } = window;
    const page = this.begin();
    before?.replaceWith(page);
    window.scrollTo({ top: scrollY, behavior: "instant" });
    giveFocus?.();
  }

  protected override show(): void {
    if (this.draft.type === this.got.element.type) {
      super.show();
    } else {
      this.drawAgain();
    }
  }

  // ---------- Changes ----------

  protected override get changes(): Change[] {
    const isChosen = !this.isSaved && !isSameChoice(this.draft.identifier, {});
    const all = [...super.changes, ...(isChosen ? [{ field: IDENTIFIER }] : [])];
    // What the page came with is nothing a person wrote.
    const { values, relations } = this.state.properties;
    const kind = this.given?.kind ?? "";
    const isAsGiven = (field: string): boolean =>
      field === relationId(kind)
        ? this.isGiven(kind, relations[kind] ?? [])
        : this.isGivenPackages(field, values[field]);
    return all.every(({ field }) => isAsGiven(field)) ? [] : all;
  }

  /** What was written for another type and is not created with this one. */
  private get leftOut(): string[] {
    const { texts, lists, properties } = this.draft.left;
    const { values, relations } = properties;
    const nameOf = (kind: string): string => store.mm.relations.find(({ key }) => key === kind)?.name ?? kind;
    const { own, prefix } = this.draft.identifier;
    const hasLostId = this.identifier === undefined && (own ?? prefix ?? "") !== "";
    return [
      ...(hasLostId ? ["ID"] : []),
      ...[
        ...texts.keys(),
        ...lists.keys(),
        ...Object.keys(values).filter((key) => !this.isGivenPackages(key, values[key])),
      ].map((field) => propLabel(store.mm, propertyOf(field))),
      ...Object.entries(relations)
        .filter(([kind, targets]) => !this.isGiven(kind, targets))
        .map(([kind]) => nameOf(kind)),
    ];
  }

  override get isUnsaved(): boolean {
    return super.isUnsaved || (!this.isSaved && this.leftOut.length > 0);
  }

  protected override unchanged(): State {
    const state = this.stateFor(this.draft.type === "" ? this.got.element.type : this.draft.type);
    const { given, packages } = this;
    const { values, relations } = state.properties;
    const { draft = EMPTY } = state;
    // A type without packages keeps them beside the page, for the type a person chooses after it.
    const isKept = packages !== undefined && !(packages.key in values);
    const kept = { ...draft.left.properties, values: { [packages?.key ?? ""]: packages?.values ?? [] } };
    return {
      ...state,
      ...(isKept ? { draft: { ...draft, left: { ...draft.left, properties: kept } } } : {}),
      properties: {
        values: packages === undefined || isKept ? values : { ...values, [packages.key]: packages.values },
        relations:
          given === undefined || !(given.kind in relations)
            ? relations
            : { ...relations, [given.kind]: [given.target] },
      },
    };
  }

  /** Whether `values` of the property `key` are the packages the page came with. */
  private isGivenPackages(key: string, values: readonly string[] = []): boolean {
    return key === this.packages?.key && isSame(values, this.packages.values);
  }

  /** Whether `targets` of `kind` are what the page came with. */
  private isGiven(kind: string, targets: readonly string[]): boolean {
    return kind === this.given?.kind && targets.length === 1 && targets[0] === this.given.target;
  }

  protected override update(): void {
    this.planned.choice = this.draft.identifier;
    super.update();
    this.kick?.show();
    // A panel that is open stays; the place of a relation comes once it closed.
    const more = (this.planned.needed ?? []).filter((kind) => !this.missing.has(kind));
    if (more.length > 0 && !this.isBusyIn()) {
      const { giveFocus } = this;
      more.forEach((kind) => this.missing.add(kind));
      this.relations?.show();
      if (document.activeElement === document.body) {
        giveFocus?.();
      }
    }
  }

  protected override barWords(effect: string): string {
    // While the metamodel is faulty, no type has a place for anything.
    const left = store.readOnly ? [] : this.leftOut;
    const lost = left.length === 0 ? "" : `Not part of this type, so not created: ${and(left)}.`;
    return [this.note, effect, lost].filter((each) => each !== "").join(" ");
  }

  /** An image is stored for an element that is there. */
  protected override addImages(): Promise<void> {
    this.note = "An image can be added once the element is created.";
    this.update();
    return Promise.resolve();
  }

  // ---------- Creating ----------

  protected override write(): Promise<Written> {
    const { type, identifier } = this.draft;
    const { written } = this;
    this.sent = { type, title: written.title ?? "", known: new Set(store.byId.keys()) };
    return call("element.create", createInput({ type, identifier }, written, this.identifier));
  }

  protected override failure(error: unknown): string {
    if ((error as { readonly code?: unknown }).code !== "ui.offline") {
      this.sent = undefined;
    }
    return refusalOf(error, typeName(store.mm, this.draft.type))?.words ?? explain(error).todo;
  }

  override async save(): Promise<void> {
    if (this.isAsking) {
      return;
    }
    this.isAsking = true;
    try {
      await super.save();
    } finally {
      this.isAsking = false;
    }
  }

  protected override async isMeant(): Promise<boolean> {
    return (await this.isNotThereYet()) && (await this.isIdentifierMeant()) && this.canSave();
  }

  /** After a call without an answer the element can be there: then the person says whether to create another one. */
  private async isNotThereYet(): Promise<boolean> {
    const { sent } = this;
    if (sent === undefined) {
      return true;
    }
    try {
      await loadAfterWrite();
    } catch (error) {
      this.error = explain(error).todo;
      this.update();
      return false;
    }
    // What was sent, not what the page has now: it can be corrected meanwhile.
    const { type, title, known } = sent;
    const made = [...store.byId.values()].find(
      (e) => !known.has(e.id) && e.type === type && (e.title ?? "").trim() === title.trim(),
    );
    if (made === undefined) {
      return true;
    }
    return askFirst({
      title: "Create it a second time?",
      text: `ReqSeq did not answer before, but ${`${shownId(made)} “${title}”`.trim()} is there now.`,
      stay: "Keep editing",
      go: "Create another one",
    });
  }

  protected override async isIdentifierMeant(): Promise<boolean> {
    const { type, identifier } = this.draft;
    const { own = "" } = identifier;
    const isRefused = this.identifier !== undefined && this.planned.planning.refusal !== undefined;
    const other = own === "" ? undefined : sameIdentifier(undefined, type, own);
    if (!isRefused && (other === undefined || (await askSameIdentifier(other, "Create anyway")))) {
      return true;
    }
    // A click on "Create" would close at once what it opens.
    setTimeout(() => {
      this.kick?.open();
    });
    return false;
  }

  protected override leadsOn(): boolean {
    return true;
  }

  /** The page of the new element takes the place of this one, so that Back leads to where the person came from. */
  protected override async follow(saved: Pick<DataExportElement, "identifier" | "shortId">): Promise<void> {
    await loadAfterWrite().catch(() => undefined);
    const route = parseHash(location.hash);
    // The person can be on another page meanwhile.
    if (route.hash === this.hash) {
      location.replace(leadingBack(hashOf("e", refOf(saved)), wayBack(route)));
    }
  }

  override close(): void {
    // Until the page of the element is there, this one goes on showing what was created.
    const still = this.isSaved ? this.page?.cloneNode(true) : undefined;
    super.close();
    if (still !== undefined) {
      this.page?.replaceWith(still);
    }
  }

  /** Escape gives up nothing that is written, and an empty page has "Cancel". */
  override escape(): void {
    // Nothing to leave.
  }

  /** Nor does a click beside the fields. */
  override clickAway(): void {
    // Nothing to leave.
  }

  // ---------- A page drawn again ----------

  /** The workspace changed: the page stays, and what ReqSeq says of it is asked for again. */
  renewed(): void {
    if (this.isSaving || this.isSaved) {
      this.isBehind = true;
      return;
    }
    this.other =
      store.workspaceName === this.workspace
        ? undefined
        : "Another workspace is open now. What you wrote belongs to the one before and cannot be created here. Copy it before you leave.";
    if (store.readOnly) {
      // Without a metamodel nothing on the page has a name or a place: it stays, and the bar says why.
      this.isPaused = true;
      this.planned.askAgain();
      this.update();
      return;
    }
    const metamodel = metamodelNow();
    if (this.other === undefined && metamodel !== this.metamodel) {
      if (this.isBusyIn()) {
        return;
      }
      this.metamodel = metamodel;
      this.state = this.stateFor(this.draft.type, this.state);
      this.drawAgain();
      // Undo would bring back a page for the metamodel before.
      this.history.rebase([]);
      this.isPaused = false;
    } else if (this.isPaused && !this.isBusyIn()) {
      this.isPaused = false;
      this.drawAgain();
    }
    this.planned.askAgain();
    this.linking.again();
    this.update();
  }
}
