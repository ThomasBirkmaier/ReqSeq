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
}

export class History<S> {
  private done: Step<S>[] = [];
  private undone: Step<S>[] = [];
  /** How many steps each field had when it was last looked at. */
  private readonly seen = new Map<Undoable, number>();
  private isActing = false;
  private readonly show: (state: S) => void;

  /** `show` puts a state on the page. */
  constructor(show: (state: S) => void) {
    this.show = show;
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
   * undefined where there was nothing to do.
   */
  act(before: S, fields: readonly Undoable[], act: () => S | undefined): void {
    const after = this.quietly(act);
    if (after === undefined) {
      return;
    }
    this.undone = [];
    const changed = fields.filter((field) => field.undoSteps > (this.seen.get(field) ?? 0));
    this.look(fields);
    this.done.push({ fields: changed, page: { before, after } });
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
