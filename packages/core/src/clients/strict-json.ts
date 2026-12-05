// A strict check of the JSON text of Claude Desktop's file before ReqSeq changes it (SR-265 AK5): the text is JSON
// (RFC 8259, as `JSON.parse` reads it), no object has a key twice at any depth, and every number reads without
// loss. It scans without recursion, so any depth is checked, and gives the line and column of the first fault. It
// never shows any of the text: a reason is a fixed text with a place (AK2).

/** What is wrong with a text, at its line and column (both counted from 1). */
export interface JsonFault {
  readonly fault: "syntax" | "duplicate-key" | "lossy-number";
  readonly line: number;
  readonly column: number;
}

/** The fixed text of each fault, which never quotes the file. */
export const JSON_FAULT_TEXTS: Readonly<Record<JsonFault["fault"], string>> = {
  syntax: "is no JSON",
  "duplicate-key": "has a key twice in one object",
  "lossy-number": "has a number that cannot be read without loss",
};

const WHITESPACE = new Set([" ", "\t", "\n", "\r"]);
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
// Any character but a quote, a backslash and a control character (below U+0020), or an escape.
const STRING = /"(?:[\u0020\u0021\u0023-\u005b\u005d-\uffff]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

/** A decimal number as its digits without leading or trailing zeros and the power of ten of its last digit. */
const decimalOf = (text: string): string => {
  const [mantissa = "", exponent = "0"] = text.toLowerCase().split("e");
  const sign = mantissa.startsWith("-") ? "-" : "";
  const [whole = "", fraction = ""] = mantissa.replace("-", "").split(".");
  let digits = `${whole}${fraction}`.replace(/^0+/, "");
  if (digits === "") {
    return "0";
  }
  let power = Number(exponent) - fraction.length;
  while (digits.endsWith("0")) {
    digits = digits.slice(0, -1);
    power += 1;
  }
  return `${sign}${digits}e${String(power)}`;
};

/**
 * Whether the number `text` reads without loss: its decimal value is that of the double it reads as, written
 * back in the shortest form (`String`), so `1.0`, `1e3` and `0.10` read without loss and `1e400` or a whole number
 * beyond 2^53 that the double rounds does not.
 */
export const losslessNumber = (text: string): boolean => {
  const value = Number(text);
  return Number.isFinite(value) && decimalOf(text) === decimalOf(String(value));
};

/** A frame of the scan: an object with the keys it has, or an array. */
interface Frame {
  readonly keys: Set<string> | undefined;
  /** What the scan expects next in this frame. */
  expect: "first" | "key" | "colon" | "value" | "comma";
}

/** The line and column of `offset` in `text`. */
const placeOf = (text: string, offset: number): { line: number; column: number } => {
  let line = 1;
  let start = 0;
  for (let at = text.indexOf("\n"); at !== -1 && at < offset; at = text.indexOf("\n", at + 1)) {
    line += 1;
    start = at + 1;
  }
  return { line, column: offset - start + 1 };
};

/** The first fault of `text`, or undefined when it is strict JSON. */
export const strictJsonFault = (text: string): JsonFault | undefined => {
  const stack: Frame[] = [];
  let at = 0;
  let done = false;
  const fault = (kind: JsonFault["fault"], offset = at): JsonFault => ({
    fault: kind,
    ...placeOf(text, offset),
  });
  const skip = (): void => {
    while (at < text.length && WHITESPACE.has(text.charAt(at))) {
      at += 1;
    }
  };
  /** A scalar at `at`, or a fault; undefined after a value that opened a frame. */
  const value = (): JsonFault | undefined => {
    const char = text.charAt(at);
    if (char === "{" || char === "[") {
      stack.push({ keys: char === "{" ? new Set() : undefined, expect: "first" });
      at += 1;
      return undefined;
    }
    if (char === '"') {
      STRING.lastIndex = at;
      if (!STRING.test(text)) {
        return fault("syntax");
      }
      at = STRING.lastIndex;
      return undefined;
    }
    for (const word of ["true", "false", "null"]) {
      if (text.startsWith(word, at)) {
        at += word.length;
        return undefined;
      }
    }
    NUMBER.lastIndex = at;
    const number = NUMBER.exec(text);
    if (number === null) {
      return fault("syntax");
    }
    if (!losslessNumber(number[0])) {
      return fault("lossy-number");
    }
    at += number[0].length;
    return undefined;
  };
  /** After a value: the frame it ended in expects a comma or its end, or the text its end. */
  const ended = (): void => {
    const top = stack.at(-1);
    if (top === undefined) {
      done = true;
    } else {
      top.expect = "comma";
    }
  };
  /** A key of an object, where its first key or the key after a comma is expected. */
  const key = (top: Frame, keys: Set<string>, char: string): JsonFault | undefined => {
    STRING.lastIndex = at;
    if (char !== '"' || !STRING.test(text)) {
      return fault("syntax");
    }
    const name = JSON.parse(text.slice(at, STRING.lastIndex)) as string;
    if (keys.has(name)) {
      return fault("duplicate-key");
    }
    keys.add(name);
    at = STRING.lastIndex;
    top.expect = "colon";
    return undefined;
  };
  /** The punctuation `char` that must come next in `top`: a comma or a colon. */
  const punctuation = (top: Frame, char: string, wanted: "," | ":"): JsonFault | undefined => {
    if (char !== wanted) {
      return fault("syntax");
    }
    at += 1;
    top.expect = wanted === ":" || top.keys === undefined ? "value" : "key";
    return undefined;
  };
  /** One step inside the open array or object `top`. */
  const inFrame = (top: Frame, char: string): JsonFault | undefined => {
    const closing = top.keys === undefined ? "]" : "}";
    if ((top.expect === "first" || top.expect === "comma") && char === closing) {
      stack.pop();
      at += 1;
      ended();
      return undefined;
    }
    if (top.expect === "comma" || top.expect === "colon") {
      return punctuation(top, char, top.expect === "comma" ? "," : ":");
    }
    if (top.keys !== undefined && top.expect !== "value") {
      return key(top, top.keys, char);
    }
    // An array's first value, or the value after a colon or an array's comma.
    const wrong = value();
    if (wrong === undefined && stack.at(-1) === top) {
      ended();
    }
    return wrong;
  };
  for (;;) {
    skip();
    if (done) {
      return at === text.length ? undefined : fault("syntax");
    }
    if (at >= text.length) {
      return fault("syntax");
    }
    const top = stack.at(-1);
    const wrong = top === undefined ? value() : inFrame(top, text.charAt(at));
    if (wrong !== undefined) {
      return wrong;
    }
    if (stack.length === 0) {
      done = true;
    }
  }
};

/** The line and column of the fault `JSON.parse` found in `text`, by the strict scan; undefined when it finds none. */
export const syntaxPlaceOf = (text: string): { line: number; column: number } | undefined => {
  const found = strictJsonFault(text);
  return found?.fault === "syntax" ? { line: found.line, column: found.column } : undefined;
};
