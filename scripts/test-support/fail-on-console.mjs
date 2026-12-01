// Test setup: a test that writes to the console or makes Node emit a warning fails (#2609), so new noise in the
// test output is seen at once instead of hiding a real problem. A test that expects output replaces the method
// with vi.spyOn(console, "...").mockImplementation(...); the spy takes over until it is restored.
import { format } from "node:util";
import { afterEach } from "vitest";

const unexpected = [];
for (const method of ["log", "info", "warn", "error", "debug", "trace"]) {
  console[method] = (...args) => {
    unexpected.push(`console.${method}: ${format(...args)}`);
  };
}
process.on("warning", (warning) => {
  unexpected.push(`Node warning: ${warning.name}: ${warning.message}`);
});

/** Takes the collected lines; the guard's own test uses it to check them without failing. */
export const takeUnexpected = () => unexpected.splice(0);

afterEach(() => {
  if (unexpected.length > 0) {
    const lines = unexpected.splice(0);
    throw new Error(`unexpected output in the test:\n${lines.join("\n")}`);
  }
});
