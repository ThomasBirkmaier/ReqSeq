import { describe, expect, it } from "vitest";
import { History } from "./history.js";

/** A field with steps of its own. */
class Field {
  private readonly done: string[] = [];
  private readonly undone: string[] = [];
  text = "";
  private readonly history: History<string>;
  constructor(history: History<string>) {
    this.history = history;
  }
  get undoSteps(): number {
    return this.done.length;
  }
  write(text: string, isNewStep = true): void {
    if (isNewStep) {
      this.done.push(this.text);
    }
    this.text = text;
    this.history.changed(this);
  }
  undo(): void {
    this.undone.push(this.text);
    this.text = this.done.pop() ?? "";
    this.history.changed(this);
  }
  redo(): void {
    this.done.push(this.text);
    this.text = this.undone.pop() ?? "";
    this.history.changed(this);
  }
}

const made = (): { history: History<string>; page: () => string; a: Field; b: Field } => {
  let page = "";
  const history = new History<string>((state) => {
    page = state;
  });
  return { history, page: () => page, a: new Field(history), b: new Field(history) };
};

describe("one undo over all fields", () => {
  it("goes back in the order things were done, whichever field they were in", () => {
    const { history, a, b } = made();
    a.write("1");
    a.write("12", false);
    b.write("x");
    a.write("123");
    expect(history.undo()).toEqual([a]);
    expect([a.text, b.text]).toEqual(["12", "x"]);
    expect(history.undo()).toEqual([b]);
    history.undo();
    expect([a.text, b.text, history.canUndo]).toEqual(["", "", false]);
    expect(history.undo()).toBeUndefined();
    history.redo();
    history.redo();
    expect([a.text, b.text]).toEqual(["12", "x"]);
    b.write("y");
    expect(history.redo()).toBeUndefined();
  });

  it("takes back what the page did together with the text it changed", () => {
    const { history, page, a, b } = made();
    history.act("before", [a, b], () => {
      a.write("cut");
      return "after";
    });
    history.act("after", [a], () => undefined);
    expect(history.undo()).toEqual([a]);
    expect([a.text, page()]).toEqual(["", "before"]);
    history.redo();
    expect([a.text, page()]).toEqual(["cut", "after"]);
  });

  it("takes one visit to a panel back as one step, until something else was done", () => {
    const { history, page } = made();
    const part = {};
    history.act("0", [], () => "1", part);
    history.act("1", [], () => "2", part);
    history.undo();
    expect([page(), history.canUndo]).toEqual(["0", false]);
    history.redo();
    expect(page()).toBe("2");
    history.act("2", [], () => "3", {});
    history.act("3", [], () => "4", part);
    history.undo();
    expect(page()).toBe("3");
  });

  it("keeps no step of a visit to a panel that ends where it began", () => {
    const { history, page } = made();
    const part = {};
    history.act("0", [], () => "1", {});
    history.act("1", [], () => "2", part);
    history.act("2", [], () => "1", part);
    history.undo();
    expect([page(), history.canUndo]).toEqual(["0", false]);
  });

  it("does not go back to steps a field came with", () => {
    const { history } = made();
    const other = new Field(made().history);
    history.adopt(other, () => {
      other.write("shown");
    });
    history.changed(other);
    expect([history.canUndo, history.canRedo]).toEqual([false, false]);
  });

  it("keeps after a change of the file only the texts written since the page did something", () => {
    const { history, a, b } = made();
    a.write("1");
    history.act("", [], () => "moved");
    a.write("2");
    b.write("x");
    history.rebase([b]);
    history.undo();
    expect([a.text, b.text, history.canUndo]).toEqual(["1", "x", false]);
  });
});
