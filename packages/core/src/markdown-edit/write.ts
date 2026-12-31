// Writes the blocks of an editor back (ADR-0022): what did not change is copied from the original, the rest is written
// new. It always gives a text; nothing somebody typed is refused.
import type { EditBlock, EditText, FormattedBlock, Item, List } from "./blocks.js";
import { apartFrom, withoutIndentation } from "./apart.js";
import { known } from "./known.js";
import { isNothing, joinedLists, keyOf, needsBlankLine, normalBlock } from "./normal.js";
import type { Unit } from "./read.js";
import { headWidth, read } from "./read.js";
import { blockAsMarkdown, readsAs } from "./serialize.js";
import type { Marker } from "./serialize.js";

export interface Written {
  /** The new text, read again. */
  readonly edit: EditText;
  /** For each of its blocks, the number of the given block it comes from. */
  readonly origins: readonly number[];
}

/** A block or item as it goes into the text; `copied` is its unit when it comes from the original as it was. */
interface Part {
  readonly text: string;
  readonly copied: Unit | undefined;
}

/** Where a block is written: the unit it lies in, and what the lines after its first begin with. */
interface Place {
  readonly parent: number | null;
  readonly prefix: string;
  /** In how many levels of changed blocks, counted from here, what did not change is copied. */
  readonly levels: number;
}

/** The indentation and the marker of the items of a list. */
interface Style {
  readonly indent: string;
  readonly marker: Marker;
}

const BLANK_LINE = /(?:\r\n|\r(?!\n)|\n)[ \t>]*[\r\n]/u;

/** Lists of one kind as one where a change brought them together, and without what holds nothing. */
const together = (
  blocks: readonly EditBlock[],
  units: readonly Unit[],
): { readonly block: EditBlock; readonly origin: number }[] => {
  const result: { block: EditBlock; origin: number }[] = [];
  blocks.forEach((block, origin) => {
    if (block.type === "source") {
      if (block.text.trim() !== "") {
        result.push({ block, origin });
      }
      return;
    }
    const last = result.at(-1);
    const normal = normalBlock(block);
    if (
      last?.block.type === "list" &&
      normal.type === "list" &&
      last.block.ordered === normal.ordered &&
      !wereNeighbours(units, last.block, normal)
    ) {
      last.block = normalBlock(joinedLists(last.block, normal));
    } else if (!isNothing(normal)) {
      result.push({ block: normal, origin });
    }
  });
  return result;
};

const unitOf = (units: readonly Unit[], from: number | null): Unit | undefined =>
  from === null ? undefined : units[from];

const follows = (before: Unit | undefined, unit: Unit | undefined): boolean =>
  before !== undefined && unit?.parent === before.parent && unit.place === before.place + 1;

const wereNeighbours = (units: readonly Unit[], a: EditBlock, b: EditBlock): boolean =>
  follows(unitOf(units, a.from), unitOf(units, b.from));

/** Whether two texts are read as the same blocks. */
const saysSame = (a: string, b: string): boolean => keysOf(a) === keysOf(b);
const keysOf = (text: string): string =>
  JSON.stringify(
    read(text).edit.blocks.map((block) => (block.type === "source" ? block.text : keyOf(block))),
  );

const itemKey = ({ blocks }: Item): string => keyOf({ from: null, type: "quote", blocks });

class Writer {
  private readonly source: string;
  private readonly units: readonly Unit[];
  private readonly eol: string;

  constructor(source: string) {
    this.source = source;
    this.units = read(source).units;
    this.eol = /\r\n|\r|\n/u.exec(source)?.[0] ?? "\n";
  }

  write(blocks: readonly EditBlock[]): Written {
    const given = together(blocks, this.units);
    const parts: Part[] = [];
    for (const { block } of given) {
      const part = this.topLevel(block);
      const before = parts.at(-1);
      const isKept = before === undefined || this.kept(before, part) !== undefined;
      parts.push(isKept ? part : this.apart(before.text, part, block));
    }
    const top = this.units.filter(({ parent }) => parent === null);
    const lead = parts.length === 0 ? "" : this.source.slice(0, top[0]?.start ?? 0);
    const tail = parts.length === 0 ? "" : this.source.slice(top.at(-1)?.end ?? this.source.length);
    let text = lead;
    const starts: number[] = [];
    parts.forEach((part, i) => {
      const before = parts[i - 1];
      text += before === undefined ? "" : (this.kept(before, part) ?? this.eol + this.eol);
      starts.push(text.length);
      text += part.text;
    });
    const { edit, units } = read(text + tail);
    const origins = units
      .filter(({ parent }) => parent === null)
      .map(
        ({ start }) =>
          known(
            given[
              Math.max(
                starts.findLastIndex((at) => at <= start),
                0,
              )
            ],
          ).origin,
      );
    return { edit, origins };
  }

  /** `part`, which holds `block`, as it does not become part of `before`. */
  private apart(before: string, part: Part, block: EditBlock): Part {
    const text = apartFrom(before, part.text, this.eol);
    if (text === part.text) {
      return part;
    }
    // A tab after a marker counts from the start of the line, so less indentation can change what follows.
    const isSame = block.type === "source" || saysSame(text, part.text);
    const markdown = isSame
      ? text
      : apartFrom(before, this.fresh(blockAsMarkdown(block), { prefix: "" }), this.eol);
    return { text: markdown, copied: undefined };
  }

  private topLevel(block: EditBlock): Part {
    if (block.type === "source") {
      const text = block.text.replace(/\r\n|\r/gu, "\n");
      const unit = this.unitAt(block.from, null);
      const was = unit?.content;
      return was !== undefined && "type" in was && was.type === "source" && was.text === text
        ? { text: this.slice(unit), copied: unit }
        : { text: text.replaceAll("\n", this.eol), copied: undefined };
    }
    const settled = this.settled(block, null);
    let part: Part = { text: "", copied: undefined };
    // Copying inside a changed block can read otherwise where a tab or a missing prefix of a quote counts on what
    // stood before it. Then less is copied, at last nothing.
    for (const levels of [Infinity, 1, 0]) {
      part = this.part(settled, { parent: null, prefix: "", levels });
      if (part.copied !== undefined || readsAs(part.text, settled)) {
        return part;
      }
    }
    return part;
  }

  private slice({ start, end }: Pick<Unit, "start" | "end"> = { start: 0, end: 0 }): string {
    return this.source.slice(start, end);
  }

  /** The unit `from`, when it lay in `parent`. */
  private unitAt(from: number | null, parent: number | null): Unit | undefined {
    const unit = unitOf(this.units, from);
    return unit?.parent === parent ? unit : undefined;
  }

  /** The unit of `block` when it lay in `parent` and has the same content. */
  private unchanged(block: FormattedBlock, parent: number | null): Unit | undefined {
    const unit = this.unitAt(block.from, parent);
    const was = unit?.content;
    return was !== undefined && "type" in was && was.type !== "source" && keyOf(was) === keyOf(block)
      ? unit
      : undefined;
  }

  /** The unit of `block` when it lay in `parent` and still is the same kind of block. */
  private stays(block: FormattedBlock, parent: number | null): Unit | undefined {
    const unit = this.unitAt(block.from, parent);
    return unit !== undefined && "type" in unit.content && unit.content.type === block.type
      ? unit
      : undefined;
  }

  /** The unit of an item when its list lay in `parent`. */
  private itemUnit(item: Item, parent: number | null): Unit | undefined {
    const unit = unitOf(this.units, item.from);
    const list = unitOf(this.units, unit?.parent ?? null);
    return list !== undefined &&
      "type" in list.content &&
      list.content.type === "list" &&
      list.parent === parent
      ? unit
      : undefined;
  }

  private unchangedItem(item: Item, parent: number | null): Unit | undefined {
    const unit = this.itemUnit(item, parent);
    return unit !== undefined && itemKey(unit.content as Item) === itemKey(item) ? unit : undefined;
  }

  /** The text of the original between two copied parts that were neighbours. */
  private kept(before: Part, part: Part): string | undefined {
    return this.keptBetween(before.copied, part.copied);
  }

  /** The text of the original between two units that were neighbours in this order. */
  private keptBetween(before: Unit | undefined, unit: Unit | undefined): string | undefined {
    return before !== undefined && unit !== undefined && follows(before, unit)
      ? this.slice({ start: before.end, end: unit.start })
      : undefined;
  }

  /** `block` with its lists loose or tight as they are written: what is kept between the items decides. */
  private settled(block: FormattedBlock, parent: number | null): FormattedBlock {
    if (this.unchanged(block, parent) !== undefined) {
      return block;
    }
    if (block.type === "quote") {
      return { ...block, blocks: this.settledAll(block.blocks, block.from) };
    }
    if (block.type !== "list") {
      return block;
    }
    const items = block.items.map((item) =>
      this.unchangedItem(item, parent) === undefined
        ? { ...item, blocks: this.settledAll(item.blocks, item.from) }
        : item,
    );
    const separators = this.keptIn(items, parent);
    const loose = separators.length === 0 ? block.loose : separators.some((kept) => BLANK_LINE.test(kept));
    return { ...block, items, loose };
  }

  private settledAll(blocks: readonly FormattedBlock[], parent: number | null): FormattedBlock[] {
    return together(blocks, this.units).map(({ block }) => this.settled(block as FormattedBlock, parent));
  }

  /** What stays between the items of a list that lies in `parent`, and between the blocks of each. */
  private keptIn(items: readonly Item[], parent: number | null): string[] {
    const between = (units: readonly (Unit | undefined)[]): string[] =>
      units.flatMap((unit, i) => this.keptBetween(units[i - 1], unit) ?? []);
    return [
      ...between(items.map((item) => this.itemUnit(item, parent))),
      ...items.flatMap((item) => between(item.blocks.map((block) => this.stays(block, item.from)))),
    ];
  }

  private part(block: FormattedBlock, place: Place): Part {
    const same = this.unchanged(block, place.parent);
    if (same !== undefined) {
      return { text: this.slice(same), copied: same };
    }
    const unit = this.unitAt(block.from, place.parent);
    const was = unit !== undefined && "type" in unit.content ? unit.content : undefined;
    if (
      place.levels > 0 &&
      block.type === "quote" &&
      was?.type === "quote" &&
      was.blocks.length > 0 &&
      block.blocks.length > 0
    ) {
      const inside = { parent: block.from, prefix: `${place.prefix}> `, levels: place.levels - 1 };
      return {
        text: this.head(known(unit)) + this.between(block.blocks, inside, true),
        copied: undefined,
      };
    }
    const text =
      place.levels > 0 && block.type === "list"
        ? this.list(block, place)
        : this.fresh(blockAsMarkdown(block), place);
    return { text, copied: undefined };
  }

  /** What stands before the content of a quote or item: its indentation and marker. */
  private head(unit: Unit): string {
    const first = this.units.find(({ parent, place }) => place === 0 && this.units[parent ?? -1] === unit);
    return this.slice({ start: unit.start, end: first?.start ?? unit.end });
  }

  /** New Markdown with the prefix and line ending of its place. */
  private fresh(markdown: string, { prefix }: Pick<Place, "prefix">): string {
    return markdown
      .split("\n")
      .map((line, i) => (i === 0 ? line : line === "" ? prefix.trimEnd() : prefix + line))
      .join(this.eol);
  }

  private separator(isBlank: boolean, prefix: string): string {
    return isBlank ? this.eol + prefix.trimEnd() + this.eol + prefix : this.eol + prefix;
  }

  /**
   * The blocks of a quote or item that stays in its place. What stood between two of them stays also beside one that
   * changed; otherwise they stand one below the other or with a blank line between.
   */
  private between(blocks: readonly FormattedBlock[], place: Place, isBlank: boolean): string {
    return blocks
      .map((block, i) => {
        const { text } = this.part(block, place);
        const last = blocks[i - 1];
        if (last === undefined) {
          return text;
        }
        const needsBlank = needsBlankLine(last, block);
        const kept = this.keptBetween(this.stays(last, place.parent), this.stays(block, place.parent));
        if (kept !== undefined && (!needsBlank || BLANK_LINE.test(kept))) {
          return kept + text;
        }
        // With an indentation it could become part of the last item before it.
        const isIndented = last.type === "list" && text.startsWith(" ");
        return (
          this.separator(isBlank || needsBlank, place.prefix) +
          (isIndented ? this.shifted(text, block, place) : text)
        );
      })
      .join("");
  }

  /** The `text` of `block` in a quote or item without its indentation. */
  private shifted(text: string, block: FormattedBlock, { prefix }: Place): string {
    const lines = text.split(this.eol);
    const isPrefixed = lines.every(
      (line, i) => i === 0 || line.startsWith(prefix) || line === prefix.trimEnd(),
    );
    const markdown = isPrefixed
      ? withoutIndentation(lines.map((line, i) => (i === 0 ? line : line.slice(prefix.length))).join("\n"))
      : blockAsMarkdown(block);
    return this.fresh(markdown, { prefix });
  }

  /**
   * A changed list: its items copied where they stayed, new ones with its marker and indentation. What stood between
   * two items stays also beside one that changed.
   */
  private list(list: List, place: Place): string {
    const style = this.styleOf(list, place.parent);
    let text = "";
    let before: Unit | undefined;
    list.items.forEach((item, i) => {
      const unit = this.itemUnit(item, place.parent);
      if (i > 0) {
        text += this.keptBetween(before, unit) ?? this.separator(list.loose, place.prefix);
      }
      text += this.item(list, item, i, style, place);
      before = unit;
    });
    return text;
  }

  /** The indentation and marker of a list: those of its first item in the original, else the ones of new lists. */
  private styleOf(list: List, parent: number | null): Style {
    const unit = this.unitAt(list.from, parent);
    const written = unit === undefined ? "" : this.slice(unit);
    const [, indent = "", bullet, ordered] = /^( *)(?:([-*+])|\d+([.)]))/u.exec(written) ?? [];
    const marker = list.ordered ? ordered : bullet;
    return marker === undefined
      ? { indent: "", marker: list.ordered ? "." : "-" }
      : { indent, marker: marker as Marker };
  }

  private item(list: List, item: Item, index: number, style: Style, place: Place): string {
    const inPlace = this.itemInPlace(list, item, index, style, place);
    if (inPlace !== undefined) {
      return inPlace;
    }
    const alone = blockAsMarkdown({ ...list, items: [item] }, style.marker, index + 1);
    return style.indent + this.fresh(alone, { prefix: place.prefix + style.indent });
  }

  /** An item that has its place in the original, copied or with its marker; undefined when it is written as a whole. */
  private itemInPlace(
    list: List,
    item: Item,
    index: number,
    { indent, marker }: Style,
    place: Place,
  ): string | undefined {
    const unit = this.itemUnit(item, place.parent);
    if (unit === undefined) {
      return undefined;
    }
    const head = this.head(unit);
    const [, space, number = "", own] = known(/^( *)(\d*)([-*+.)])/u.exec(head));
    // In its own place it keeps its own indentation, which can differ from that of the first item.
    const isInPlace = unit.parent === list.from && unit.place === index;
    if (!isInPlace && `${String(space)}${String(own)}` !== indent + marker) {
      return undefined;
    }
    const isPlaced = !list.ordered || unit.place === index;
    if (isPlaced && this.unchangedItem(item, place.parent) !== undefined) {
      return this.slice(unit);
    }
    const counted = isPlaced ? number : String(index + 1);
    const isEmpty = item.blocks.length === 0 || (unit.content as Item).blocks.length === 0;
    const isMovable = counted.length === number.length && !head.includes("\t");
    if (place.levels <= 1 || isEmpty || !isMovable) {
      return undefined;
    }
    const inside = {
      parent: item.from,
      prefix: place.prefix + " ".repeat(headWidth(this.slice(unit))),
      levels: place.levels - 1,
    };
    return head.replace(number, counted) + this.between(item.blocks, inside, list.loose);
  }
}

/** The text of `blocks`, which an editor got from `readForEdit(source)` and somebody may have changed. */
export const writeFromEdit = (source: string, blocks: readonly EditBlock[]): Written =>
  new Writer(source).write(blocks);
