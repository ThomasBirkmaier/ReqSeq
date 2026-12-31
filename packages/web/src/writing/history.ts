// One undo over all fields of the page. Each field keeps the steps of its own text (the editor's undo); here is only
// their order, and what the page did around them: `S` is the state of the page, such as which entries a list has.

/** A field with an undo of its own. */
export interface Undoable {
  readonly undoSteps: number;
  undo(): void;
  redo(): void;
}

interface Step<S> {
  /** The fields whose last own step belongs to this one. */
  readonly fields: readonly Undoable[];
  /** The state before and after, where the page did something. */
  readonly page?: { readonly before: S; readonly after: S };
  /** What the step belongs to, such as one visit to a value: more of it is no new step. */
  readonly part?: object | undefined;
}

export class History<S> {
  private done: Step<S>[] = [];
  private undone: Step<S>[] = [];
  /** How many steps each field had when it was last looked at. */
  private readonly seen = new Map<Undoable, number>();
  private isActing = false;
  private readonly show: (state: S) => void;
  private readonly isSame: (a: S, b: S) => boolean;

  /** `show` puts a state on the page, `isSame` says whether two of them have the same on it. */
  constructor(show: (state: S) => void, isSame: (a: S, b: S) => boolean = Object.is) {
    this.show = show;
    this.isSame = isSame;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }

  get canRedo(): boolean {
    return this.undone.length > 0;
  }

  /** A field changed its text: a new step, or more of its last one. */
  changed(field: Undoable): void {
    if (this.isActing) {
      return;
    }
    const before = this.seen.get(field) ?? 0;
    this.seen.set(field, field.undoSteps);
    this.undone = [];
    if (field.undoSteps === before) {
      return;
    }
    this.done.push({ fields: [field] });
  }

  /** A new field; what `prepare` does to it is no step to go back to. */
  adopt(field: Undoable, prepare: () => void): void {
    this.quietly(prepare);
    this.look([field]);
  }

  /**
   * Does `act` as one step, together with what it changes in `fields`. It gives the state of the page after it, or
   * undefined where there was nothing to do. With the same `part` as the last step it is more of that one, and a part
   * that ends where it began is no step.
   */
  act(before: S, fields: readonly Undoable[], act: () => S | undefined, part?: object): void {
    const after = this.quietly(act);
    if (after === undefined) {
      return;
    }
    const last = this.done.at(-1);
    if (part !== undefined && last?.part === part && last.page !== undefined && this.undone.length === 0) {
      const { before: first } = last.page;
      this.done.splice(
        -1,
        1,
        ...(this.isSame(first, after) ? [] : [{ ...last, page: { before: first, after } }]),
      );
      return;
    }
    this.undone = [];
    const changed = fields.filter((field) => field.undoSteps > (this.seen.get(field) ?? 0));
    this.look(fields);
    this.done.push({ fields: changed, page: { before, after }, part });
  }

  /** Takes the last step back and gives the fields it was in; undefined when there is none. */
  undo(): readonly Undoable[] | undefined {
    const step = this.done.pop();
    if (step === undefined) {
      return undefined;
    }
    this.quietly(() => {
      step.fields.forEach((field) => {
        field.undo();
      });
      if (step.page !== undefined) {
        this.show(step.page.before);
      }
    });
    this.look(step.fields);
    this.undone.push(step);
    return step.fields;
  }

  /** Does the last step taken back again, as `undo` does. */
  redo(): readonly Undoable[] | undefined {
    const step = this.undone.pop();
    if (step === undefined) {
      return undefined;
    }
    this.quietly(() => {
      step.fields.forEach((field) => {
        field.redo();
      });
      if (step.page !== undefined) {
        this.show(step.page.after);
      }
    });
    this.look(step.fields);
    this.done.push(step);
    return step.fields;
  }

  /**
   * The file changed under the page: what the page did before cannot be taken back any more, since its states hold the
   * old entries. The steps of `replaced` fields are gone with their text.
   */
  rebase(replaced: readonly Undoable[]): void {
    this.undone = [];
    this.done = this.done
      .slice(this.done.findLastIndex((step) => step.page !== undefined) + 1)
      .filter((step) => !step.fields.some((field) => replaced.includes(field)));
    this.look(replaced);
  }

  private look(fields: readonly Undoable[]): void {
    for (const field of fields) {
      this.seen.set(field, field.undoSteps);
    }
  }

  private quietly<T>(act: () => T): T {
    this.isActing = true;
    try {
      return act();
    } finally {
      this.isActing = false;
    }
  }
}
