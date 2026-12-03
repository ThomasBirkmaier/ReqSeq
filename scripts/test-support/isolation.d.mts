/** `test` options that undo what a test changed and fail a test without an assertion (#2707). */
export declare const isolation: {
  readonly expect: { readonly requireAssertions: true };
  readonly mockReset: true;
  readonly restoreMocks: true;
  readonly unstubEnvs: true;
  readonly unstubGlobals: true;
};
/** `test.sequence`: files and the tests in each file run in random order. */
export declare const shuffle: { readonly shuffle: { readonly files: true; readonly tests: true } };
