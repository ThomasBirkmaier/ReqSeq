// Reads a Markdown text into the blocks of an editor (ADR-0022). The full syntax tree decides whether a block is
// formatted: a node or a set field that the blocks have no place for makes it source, so nothing gets lost unseen.
import type { Blockquote, List, ListItem, Nodes, Parents, PhrasingContent } from "mdast";
import { align } from "./align.js";
import type { EditBlock, EditText, FormattedBlock, Item, Mark, Piece, Run } from "./blocks.js";
import { known } from "./known.js";
import { parse } from "./parse.js";
import { inOrder, joined, linked } from "./pieces.js";

/** The fields of the nodes the blocks can hold, besides `type` and `position`. */
const FIELDS: Readonly<Record<string, readonly string[]>> = {
  paragraph: ["children"],
  heading: ["children", "depth"],
  blockquote: ["children"],
  list: ["children", "ordered", "spread", "start"],
  listItem: ["children", "spread"],
  text: ["value"],
  inlineCode: ["value"],
  strong: ["children"],
  emphasis: ["children"],
  delete: ["children"],
  break: [],
  link: ["children", "url"],
  image: ["alt", "url"],
};

/** How deep blocks may lie in each other; deeper ones stay source, since what works on them recurses. */
const MAX_DEPTH = 50;

export const startOf = (node: Nodes): number => known(node.position?.start.offset);
export const endOf = (node: Nodes): number => known(node.position?.end.offset);

const childrenOf = (node: Nodes): readonly Nodes[] => ("children" in node ? node.children : []);

/** The mark that makes a quote an alert of GitHub (D-074), alone on its first line. */
export const ALERT = /^\[!(?:note|tip|important|warning|caution)\][ \t]*(?:[\r\n]|$)/iu;

const isAlert = ({ children: [first] }: Blockquote): boolean => {
  const [mark, next] = first?.type === "paragraph" ? first.children : [];
  const found = mark?.type === "text" ? ALERT.exec(mark.value) : null;
  return found !== null && (/[\r\n]$/u.test(found[0]) || next === undefined || next.type === "break");
};

/** Where a node lies, as far as it decides whether the blocks can hold it. */
interface Around {
  readonly alerts: boolean;
  readonly depth: number;
  readonly inLink: boolean;
}

/** What makes a node source although the blocks have its fields. */
const isBeyond = (node: Nodes, { alerts, inLink }: Around): boolean =>
  (node.type === "blockquote" && alerts && isAlert(node)) ||
  (node.type === "list" && (node.start ?? 1) !== 1) ||
  (node.type === "link" && node.children.length === 0) ||
  (node.type === "image" && inLink);

/** Whether the blocks can hold `node` with everything it says. */
const isFormatted = (node: Nodes, around: Around): boolean => {
  const fields = Object.hasOwn(FIELDS, node.type) ? FIELDS[node.type] : undefined;
  if (fields === undefined || around.depth > MAX_DEPTH || isBeyond(node, around)) {
    return false;
  }
  const held = Object.entries(node).every(
    ([name, value]) =>
      name === "type" ||
      name === "position" ||
      fields.includes(name) ||
      value === null ||
      value === undefined,
  );
  const inside = { ...around, depth: around.depth + 1, inLink: around.inLink || node.type === "link" };
  return held && childrenOf(node).every((child) => isFormatted(child, inside));
};

/** The nodes inside a line that a formatted block can hold. */
type Inline = Extract<
  PhrasingContent,
  { type: "text" | "inlineCode" | "break" | "image" | "link" | "strong" | "emphasis" | "delete" }
>;

/** Where the code of a code span starts: after its backticks, and the space that keeps a backtick apart. */
const codeStart = (node: Nodes, source: string): number => {
  const written = source.slice(startOf(node), endOf(node));
  const ticks = known(/^`+/u.exec(written))[0].length;
  const inside = written.slice(ticks, -ticks);
  const padded = /^[ \r\n].*[ \r\n]$/su.test(inside) && /[^ \r\n]/u.test(inside);
  return startOf(node) + ticks + (padded ? 1 : 0);
};

/** The end of a formatted block or item: in a quote, the parser counts empty lines after a list to it. */
const endOfText = (node: Nodes, source: string): number => {
  let end = endOf(node);
  while (end > startOf(node) && " \t>\r\n".includes(source.charAt(end - 1))) {
    end -= 1;
  }
  const lineEnd = source.slice(end, endOf(node)).search(/[\r\n]/u);
  return lineEnd === -1 ? endOf(node) : end + lineEnd;
};

/** A block or item of a text, by its number: what is copied when it stays. */
export interface Unit {
  /** Where its line starts after what belongs to the block or item it lies in, so its indentation is part of it. */
  readonly start: number;
  readonly end: number;
  /** The number of the quote, list or item it lies in; null on the top level. */
  readonly parent: number | null;
  /** Its place there. */
  readonly place: number;
  readonly content: EditBlock | Item;
}

/** Where a block lies: its unit, its path, and the columns its lines leave to the lists around it. */
interface Within {
  readonly parent: number | null;
  readonly path: readonly number[];
  readonly columns: number;
}

/**
 * Whether a blank line stands between two items or between two blocks of an item. `spread` of the list is not used: in
 * a quote it is also set by a blank line between the list and what follows it.
 */
const isLoose = ({ children }: List): boolean =>
  children.some((item, i) => {
    const next = children[i + 1];
    return (
      item.spread === true ||
      (next !== undefined && known(next.position?.start.line) - known(item.position?.end.line) > 1)
    );
  });

const MARKER = /^ *(?:[-*+]|\d+[.)])/u;

/**
 * How many characters stand before the content of `item`, a list item with its indentation: the lines after its first
 * begin with as many spaces.
 */
export const headWidth = (item: string): number => {
  const marker = known(MARKER.exec(item))[0].length;
  return marker + (/^ {1,4}(?=[^ \r\n])/u.exec(item.slice(marker))?.[0].length ?? 1);
};

/** What reading one text collects. */
class Reader {
  readonly runs: Run[] = [];
  readonly units: Unit[] = [];
  private readonly source: string;
  private readonly alerts: boolean;
  /** The block and place the next character goes to. */
  private block = 0;
  private path: readonly number[] = [];
  private character = 0;

  constructor(source: string, alerts: boolean) {
    this.source = source;
    this.alerts = alerts;
  }

  /** The blocks of the text. */
  readAll(): EditBlock[] {
    return parse(this.source).children.map((node, i) => {
      this.block = i;
      return isFormatted(node, { alerts: this.alerts, depth: 0, inLink: false })
        ? this.formatted(node, i, { parent: null, path: [], columns: 0 })
        : this.verbatim(this.lineStart(startOf(node), 0), endOf(node), i);
    });
  }

  /**
   * Where the source of a block starts whose first character is at `start`: before its indentation, but after the
   * `columns` its line leaves to the lists around it and after the mark of a quote.
   */
  private lineStart(start: number, columns: number): number {
    let spaces = start;
    while (this.source.charAt(spaces - 1) === " ") {
      spaces--;
    }
    const before = this.source.charAt(spaces - 1);
    if (before === ">") {
      return Math.min(spaces + 1 + columns, start);
    }
    return before === "" || /[\r\n]/u.test(before) ? Math.min(spaces + columns, start) : start;
  }

  /** Numbers a unit before what lies in it, and fills in its content once that is read. */
  private unit<Content extends EditBlock | Item>(
    range: Pick<Unit, "start" | "end" | "parent" | "place">,
    content: (number: number) => Content,
  ): Content {
    const number = this.units.length;
    this.units.push(undefined as never);
    const read = content(number);
    this.units[number] = { ...range, content: read };
    return read;
  }

  private at(path: readonly number[]): void {
    this.path = path;
    this.character = 0;
  }

  /** The next `characters` stand at `start` to `end`; joined to the run before when both go on one to one. */
  private readonly take = (characters: number, start: number, end: number): void => {
    const from = this.character;
    this.character += characters;
    const last = this.runs.at(-1);
    if (
      characters === end - start &&
      last?.block === this.block &&
      last.path === this.path &&
      last.end === start &&
      last.to - last.from === last.end - last.start
    ) {
      this.runs[this.runs.length - 1] = { ...last, end, to: this.character };
      return;
    }
    this.runs.push({ start, end, block: this.block, path: this.path, from, to: this.character });
  };

  private verbatim(start: number, end: number, place: number): EditBlock {
    const written = this.source.slice(start, end);
    this.at([]);
    let at = start;
    for (const part of written.split(/(\r\n|\r|\n)/u)) {
      if (part !== "") {
        this.take(/^[\r\n]/u.test(part) ? 1 : part.length, at, at + part.length);
      }
      at += part.length;
    }
    return this.unit({ start, end, parent: null, place }, (from) => ({
      from,
      type: "source",
      text: written.replace(/\r\n|\r/gu, "\n"),
    }));
  }

  /** The formatted block at `place` of what it lies in. */
  private formatted(node: Nodes, place: number, { parent, path, columns }: Within): FormattedBlock {
    const start = this.lineStart(startOf(node), columns);
    return this.unit({ start, end: endOfText(node, this.source), parent, place }, (from): FormattedBlock => {
      if (node.type === "list") {
        return {
          from,
          type: "list",
          ordered: node.ordered === true,
          // One blank line between two blocks of any item sets all of them apart when shown.
          loose: isLoose(node),
          items: node.children.map((item, i) =>
            this.item(item, i, { parent: from, path: [...path, i], columns }),
          ),
        };
      }
      if (node.type === "blockquote") {
        return { from, type: "quote", blocks: this.blocksOf(node, { parent: from, path, columns: 0 }) };
      }
      this.at(path);
      const pieces = joined(linked(joined(this.pieces(node as Parents, [], null))));
      return node.type === "heading"
        ? { from, type: "heading", level: node.depth, pieces }
        : { from, type: "paragraph", pieces };
    });
  }

  private item(node: ListItem, place: number, { parent, path, columns }: Within): Item {
    const start = this.lineStart(startOf(node), columns);
    return this.unit({ start, end: endOfText(node, this.source), parent, place }, (from) => ({
      from,
      blocks: this.blocksOf(node, {
        parent: from,
        path,
        columns: columns + headWidth(this.source.slice(start, endOf(node))),
      }),
    }));
  }

  private blocksOf(node: Parents, { path, ...within }: Within): FormattedBlock[] {
    return node.children.map((child, i) => this.formatted(child, i, { ...within, path: [...path, i] }));
  }

  private pieces(parent: Parents, marks: readonly Mark[], link: string | null, address = false): Piece[] {
    return parent.children.flatMap((node) => this.piecesOf(node as Inline, marks, link, address));
  }

  private piecesOf(node: Inline, marks: readonly Mark[], link: string | null, address: boolean): Piece[] {
    switch (node.type) {
      case "text":
        align(node.value, this.source, startOf(node), address, this.take);
        return node.value
          .split(/(\r\n|\r|\n)/u)
          .map((part) =>
            /^[\r\n]/u.test(part)
              ? { kind: "break", hard: false, marks, link }
              : { kind: "text", text: part, marks, link },
          );
      case "inlineCode":
        align(node.value, this.source, codeStart(node, this.source), true, this.take);
        return [
          { kind: "text", text: node.value.replace(/\r\n|\r|\n/gu, " "), marks: [...marks, "code"], link },
        ];
      case "break":
        this.take(1, startOf(node), endOf(node));
        return [{ kind: "break", hard: true, marks, link }];
      case "image":
        this.take(1, startOf(node), endOf(node));
        return [{ kind: "image", address: node.url, alt: known(node.alt), marks, link: null }];
      case "link":
        return this.pieces(node, marks, node.url, !this.source.startsWith("[", startOf(node)));
      case "strong":
        return this.pieces(node, inOrder([...marks, "strong"]), link);
      case "emphasis":
        return this.pieces(node, inOrder([...marks, "emphasis"]), link);
      case "delete":
        return this.pieces(node, inOrder([...marks, "strikethrough"]), link);
    }
  }
}

export interface Read {
  readonly edit: EditText;
  /** The blocks and items by their number. */
  readonly units: readonly Unit[];
}

/** Reads `source`; without `alerts`, a quote that is an alert is a quote. */
export const read = (source: string, alerts = true): Read => {
  const reader = new Reader(source, alerts);
  const blocks = reader.readAll();
  return { edit: { source, blocks, runs: reader.runs }, units: reader.units };
};

/** The blocks an editor shows of a Markdown text. */
export const readForEdit = (source: string): EditText => read(source).edit;
