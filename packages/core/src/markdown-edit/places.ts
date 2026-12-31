// From an offset in the source to the place in the blocks and back (ADR-0022), in UTF-16 units as `element.mentions`
// gives them.
import type { EditText, Place, Run } from "./blocks.js";

const isOneToOne = ({ start, end, from, to }: Run): boolean => end - start === to - from;

/**
 * The place of `offset`; undefined between the blocks and within marks, link destinations and the like. The end of a
 * piece of text is a place too, so the end of a mention is found.
 */
export const placeAt = ({ runs }: EditText, offset: number): Place | undefined => {
  const run =
    runs.find(({ start, end }) => start <= offset && offset < end) ?? runs.find(({ end }) => end === offset);
  if (run === undefined) {
    return undefined;
  }
  const { block, path, from, to } = run;
  const inside = offset === run.end ? to : from + (isOneToOne(run) ? offset - run.start : 0);
  return { block, path, character: inside };
};

const isIn = (run: Run, { block, path }: Place): boolean =>
  run.block === block && run.path.length === path.length && run.path.every((step, i) => step === path[i]);

/** The offset of the character at `place`, or the end of the text before it; undefined where there is no text. */
export const offsetAt = ({ runs }: EditText, place: Place): number | undefined => {
  const own = runs.filter((run) => isIn(run, place));
  const run =
    own.find(({ from, to }) => from <= place.character && place.character < to) ??
    own.find(({ to }) => to === place.character);
  if (run === undefined) {
    return undefined;
  }
  return place.character === run.to
    ? run.end
    : run.start + (isOneToOne(run) ? place.character - run.from : 0);
};
