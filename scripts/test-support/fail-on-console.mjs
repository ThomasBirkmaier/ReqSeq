// Test setup: a test that writes to the console or makes Node emit a warning fails (#2609), so new noise in the
// test output is seen at once instead of hiding a real problem. A test that expects output replaces the method
// with vi.spyOn(console, "...").mockImplementation(...); the spy takes over until it is restored.
// Limits: output from beforeAll or module code fails the file's first test, and late async output fails the test
// that runs when it arrives; output from afterAll fails the file. Output after the file has ended, direct writes to
// process.stdout or process.stderr, and output of worker threads are not caught. Node still prints a warning; the
// guard only adds the failure.
import { format } from "node:util";
import { afterAll, afterEach } from "vitest";

const unexpected = [];
const methods = ["log", "info", "warn", "error", "debug", "trace", "dir", "table"];
const labelled = ["count", "countReset", "time", "timeLog", "timeEnd"];
for (const method of [...methods, ...labelled]) {
  console[method] = (...args) => {
    unexpected.push(`console.${method}: ${format(...args)}`);
  };
}
process.on("warning", (warning) => {
  unexpected.push(`Node warning: ${warning.name}: ${warning.message}`);
});

/** Takes the collected lines; the guard's own test uses it to check them without failing. */
export const takeUnexpected = () => unexpected.splice(0);

const failOnOutput = (where) => {
  if (unexpected.length > 0) {
    const lines = unexpected.splice(0);
    throw new Error(`unexpected output in the ${where}:\n${lines.join("\n")}`);
  }
};

afterEach(() => failOnOutput("test"));
afterAll(() => failOnOutput("test file"));
