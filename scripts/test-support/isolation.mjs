// Test isolation that every Vitest config of the repository shares (#2707): a test passes on its own, not because of
// what an earlier test left behind, and it checks something.

/** `test` options that undo what a test changed and fail a test without an assertion. */
export const isolation = {
  // A test that ends without any `expect` fails: it checked nothing.
  expect: { requireAssertions: true },
  // Before each test, every mock loses its calls and the implementation a test gave it (`vi.fn(impl)` keeps `impl`),
  // so a mock set up in an earlier test answers no later one.
  mockReset: true,
  // Before each test, every `vi.spyOn` spy is restored to the original, so a replaced method does not outlive its test.
  restoreMocks: true,
  // Before each test, environment variables a test set with `vi.stubEnv` get their values back.
  unstubEnvs: true,
  // Before each test, globals a test set with `vi.stubGlobal` get their values back.
  unstubGlobals: true,
};

/** `test.sequence`: files and the tests in each file run in random order, so an order dependency shows up. */
export const shuffle = {
  // No fixed seed: every run takes another order. A run prints its seed, and `--sequence.seed=<n>` repeats it.
  shuffle: { files: true, tests: true },
};
