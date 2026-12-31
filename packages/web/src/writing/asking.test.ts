import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Asking } from "./asking.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A question whose answers the test gives by hand. */
function asked(): {
  asking: Asking<string, string>;
  open: { input: string; answer: (out: string) => void; fail: (error: unknown) => void }[];
  onAnswer: ReturnType<typeof vi.fn>;
} {
  const open: ReturnType<typeof asked>["open"] = [];
  const onAnswer = vi.fn();
  const ask = (input: string): Promise<string> =>
    new Promise((answer, fail) => {
      open.push({ input, answer, fail });
    });
  return { asking: new Asking(ask, onAnswer, 400), open, onAnswer };
}

describe("asking while a person types", () => {
  it("asks once after a pause, and not again for the same text", async () => {
    const { asking, open, onAnswer } = asked();
    for (const text of ["a", "ab", "abc"]) {
      asking.want(text);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(open).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(400);
    expect(open.map(({ input }) => input)).toEqual(["abc"]);
    open[0]?.answer("ABC");
    await vi.advanceTimersByTimeAsync(0);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(asking).toMatchObject({ isCurrent: true, last: { out: "ABC" } });
    asking.want("abc");
    await vi.advanceTimersByTimeAsync(1000);
    expect(open).toHaveLength(1);
  });

  it("asks one question at a time and drops the answer to an older text", async () => {
    const { asking, open, onAnswer } = asked();
    asking.want("a");
    await vi.advanceTimersByTimeAsync(400);
    asking.want("ab");
    await vi.advanceTimersByTimeAsync(1000);
    expect(open).toHaveLength(1);
    open[0]?.answer("A");
    await vi.advanceTimersByTimeAsync(0);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(asking.last).toBeUndefined();
    expect(open.map(({ input }) => input)).toEqual(["a", "ab"]);
    open[1]?.answer("AB");
    await vi.advanceTimersByTimeAsync(0);
    // The last answer stays for the page while the next one is awaited.
    asking.want("abc");
    expect(asking).toMatchObject({ isCurrent: false, last: { out: "AB" } });
    // Back at the text it was for, it counts again without a question.
    asking.want("ab");
    await vi.advanceTimersByTimeAsync(1000);
    expect(asking.isCurrent).toBe(true);
    expect(open).toHaveLength(2);
  });

  it("asks once for a text that was typed back while its question was open", async () => {
    const { asking, open } = asked();
    asking.want("a");
    await vi.advanceTimersByTimeAsync(400);
    asking.want("ab");
    asking.want("a");
    open[0]?.answer("A");
    await vi.advanceTimersByTimeAsync(1000);
    expect(open).toHaveLength(1);
    expect(asking.isCurrent).toBe(true);
  });

  it("keeps an error like an answer, and asks again for the next text", async () => {
    const { asking, open, onAnswer } = asked();
    asking.want("a");
    await vi.advanceTimersByTimeAsync(400);
    open[0]?.fail("no");
    await vi.advanceTimersByTimeAsync(0);
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(asking.last).toMatchObject({ error: "no" });
    asking.want("ab");
    await vi.advanceTimersByTimeAsync(400);
    expect(open).toHaveLength(2);
  });

  it("asks again for the same text after something else changed", async () => {
    const { asking, open } = asked();
    asking.want("a");
    await vi.advanceTimersByTimeAsync(400);
    // The open question is from before the change.
    asking.again();
    asking.want("a");
    open[0]?.answer("old");
    await vi.advanceTimersByTimeAsync(400);
    expect(asking.last).toBeUndefined();
    expect(open).toHaveLength(2);
    open[1]?.answer("new");
    await vi.advanceTimersByTimeAsync(0);
    asking.again();
    expect(asking).toMatchObject({ isCurrent: false, last: { out: "new" } });
    await vi.advanceTimersByTimeAsync(400);
    expect(open).toHaveLength(3);
  });

  it("asks a question that failed again, each time after a longer wait", async () => {
    const { asking, open } = asked();
    asking.want("a");
    await vi.advanceTimersByTimeAsync(400);
    open[0]?.fail("no");
    await vi.advanceTimersByTimeAsync(5000);
    expect(open).toHaveLength(2);
    open[1]?.fail("no");
    await vi.advanceTimersByTimeAsync(5000);
    expect(open).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5000);
    open[2]?.answer("A");
    await vi.advanceTimersByTimeAsync(100_000);
    expect(open).toHaveLength(3);
    expect(asking.last).toMatchObject({ out: "A" });
  });

  it("asks nothing and takes no answer once it is stopped", async () => {
    const { asking, open, onAnswer } = asked();
    asking.want("a");
    await vi.advanceTimersByTimeAsync(400);
    asking.want("ab");
    asking.stop();
    open[0]?.answer("A");
    await vi.advanceTimersByTimeAsync(1000);
    expect(onAnswer).not.toHaveBeenCalled();
    expect(open).toHaveLength(1);
  });
});
