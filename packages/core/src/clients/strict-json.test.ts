import { describe, expect, it } from "vitest";
import { losslessNumber, strictJsonFault, syntaxPlaceOf } from "./strict-json.js";

/** A small seeded generator, so the random texts are the same on every run. */
const random = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
};

/** A random JSON value as text, with keys that never repeat in one object and lossless numbers. */
const jsonText = (next: () => number, depth = 0): string => {
  const pick = Math.floor(next() * (depth > 3 ? 4 : 6));
  if (pick === 0) {
    return ["true", "false", "null"][Math.floor(next() * 3)] ?? "null";
  }
  if (pick === 1) {
    return ["0", "-1", "1.5", "1e3", "0.10", "-2.5E-3", "12345"][Math.floor(next() * 7)] ?? "0";
  }
  if (pick === 2 || pick === 3) {
    return JSON.stringify(["", "a", 'q"b', "é\n", "\\u"][Math.floor(next() * 5)]);
  }
  const count = Math.floor(next() * 4);
  const items = Array.from({ length: count }, (_, index) =>
    pick === 4
      ? jsonText(next, depth + 1)
      : `${JSON.stringify(`k${String(index)}`)} : ${jsonText(next, depth + 1)}`,
  );
  return pick === 4 ? `[ ${items.join(",\n")} ]` : `{${items.join(", ")}}`;
};

/** Breaks a text at one random place: a character dropped, doubled or replaced. */
const broken = (text: string, next: () => number): string => {
  const at = Math.floor(next() * text.length);
  const how = Math.floor(next() * 3);
  const char = [",", "]", "}", ":", '"', "x", " "][Math.floor(next() * 7)] ?? ",";
  return how === 0
    ? text.slice(0, at) + text.slice(at + 1)
    : how === 1
      ? text.slice(0, at) + char + text.slice(at)
      : text.slice(0, at) + char + text.slice(at + 1);
};

const parses = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

describe("strict JSON", () => {
  it("[SR-265/AK-dr9f] accepts what JSON.parse accepts and refuses what it refuses, on random texts", () => {
    const next = random(2820);
    for (let round = 0; round < 2_000; round += 1) {
      const text = jsonText(next);
      expect([text, strictJsonFault(text)]).toEqual([text, undefined]);
      const bad = broken(text, next);
      const fault = strictJsonFault(bad);
      // A break can make another valid text; then only a key twice or a lossy number may be refused.
      expect([bad, fault?.fault !== "syntax"]).toEqual([bad, parses(bad)]);
    }
  });

  it("[SR-265/AK-dr9f] refuses a key twice at any depth, also written with an escape, with its line and column", () => {
    expect(strictJsonFault('{"a": 1, "b": {"c": [{"d": 1,\n "d": 2}]}}')).toEqual({
      fault: "duplicate-key",
      line: 2,
      column: 2,
    });
    expect(strictJsonFault('{"a": 1, "\\u0061": 2}')?.fault).toBe("duplicate-key");
    expect(strictJsonFault('[{"a": 1}, {"a": 1}]')).toBeUndefined();
  });

  it("[SR-265/AK-dr9f] reads a number without loss by its decimal value", () => {
    for (const text of ["1.0", "1e3", "0.10", "-0", "0.1", "1E+2", "9007199254740991", "1.5e-7"]) {
      expect([text, losslessNumber(text)]).toEqual([text, true]);
    }
    for (const text of ["1e400", "1e-400", "12345678901234567890", "0.12345678901234567890123"]) {
      expect([text, losslessNumber(text)]).toEqual([text, false]);
    }
    expect(strictJsonFault('{"n": 12345678901234567890}')).toEqual({
      fault: "lossy-number",
      line: 1,
      column: 7,
    });
  });

  it("[SR-265/AK-dr9f] checks any depth without running out of stack", () => {
    const deep = `${"[".repeat(200_000)}${"]".repeat(200_000)}`;
    expect(strictJsonFault(deep)).toBeUndefined();
    expect(strictJsonFault("[".repeat(1_048_576))?.fault).toBe("syntax");
  });

  it("gives the place of a syntax fault only", () => {
    expect(syntaxPlaceOf('{\n  "a": 1,\n}')).toEqual({ line: 3, column: 1 });
    expect(syntaxPlaceOf('{"a": 1, "a": 2}')).toBeUndefined();
    expect(strictJsonFault("")).toEqual({ fault: "syntax", line: 1, column: 1 });
    expect(strictJsonFault("1 2")?.fault).toBe("syntax");
    expect(strictJsonFault('{"a" 1}')?.fault).toBe("syntax");
    expect(strictJsonFault("[1 2]")?.fault).toBe("syntax");
    expect(strictJsonFault('"\u0001"')?.fault).toBe("syntax");
    expect(strictJsonFault("{1: 2}")?.fault).toBe("syntax");
    expect(strictJsonFault("[-]")?.fault).toBe("syntax");
  });
});
