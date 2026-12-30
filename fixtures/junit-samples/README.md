# JUnit samples

JUnit XML files written by the real tools, unchanged, for the tests of the JUnit XML model (`packages/core/src/evidence/junit-model.test.ts`). Not a workspace.

- `pytest.xml`: pytest 9.1.1 (Python 3), `pytest --junitxml=pytest.xml -o junit_family=xunit1 -o junit_logging=all test_sample.py`. `xunit1` because pytest writes `record_property` only there.
- `vitest.xml`: Vitest 5.0.5, `vitest run --reporter=junit --outputFile=vitest.xml`. The property comes from `annotate("SR-46fb54", "reqseq:element")`.

- `ctest.xml`: CTest 3.28.3, `ctest --test-dir build --output-junit ctest.xml`. The disabled test has `status="disabled"` and no `<skipped>`.
- `googletest.xml`: GoogleTest 1.17.0, `./login_test --gtest_output=xml:googletest.xml`. The disabled test has `status="notrun" result="suppressed"` and no `<skipped>`.

`test_sample.py`:

```python
import pytest


def test_login_by_property(record_property):
    record_property("reqseq:element", "SR-46fb54")
    assert True


@pytest.mark.parametrize("a,b", [(1, 2), (3, 4)])
def test_add(a, b):
    assert a + b > 0


@pytest.mark.parametrize("ref", ["SR-46fb54", "SR-036"], ids=["SR-46fb54", "SR-036"])
def test_named(ref):
    assert ref


def test_fails():
    print("Prüfling läuft")
    assert 1 == 2


@pytest.mark.skip(reason="not on this platform")
def test_skipped():
    pass


@pytest.fixture
def broken():
    raise RuntimeError("setup <failed> & stopped")


def test_error(broken):
    pass
```

`sample.test.ts`:

```ts
import { describe, expect, it } from "vitest";

describe("login", () => {
  it("[SR-46fb54/AK1] accepts a valid password", async ({ annotate }) => {
    await annotate("SR-46fb54", "reqseq:element");
    expect(1 + 1).toBe(2);
  });

  it.each([
    [1, 2],
    [3, 4],
  ])("adds [%i, %i]", (a, b) => {
    expect(a + b).toBeGreaterThan(0);
  });

  it("[SR-036] reports a failure", () => {
    console.log("Prüfling läuft");
    expect(1).toBe(2);
  });

  it.skip("is skipped", () => {
    expect(true).toBe(true);
  });
});
```

`CMakeLists.txt`:

```cmake
cmake_minimum_required(VERSION 3.21)
project(login NONE)
enable_testing()
add_test(NAME "[SR-46fb54] accepts a valid password" COMMAND ${CMAKE_COMMAND} -E true)
add_test(NAME "[SR-0b0036] reports a failure" COMMAND ${CMAKE_COMMAND} -E false)
set_tests_properties("[SR-0b0036] reports a failure" PROPERTIES DISABLED TRUE)
add_test(NAME "[SR-0c0037] writes the log" COMMAND no-such-program)
```

`login_test.cc`:

```cpp
#include <gtest/gtest.h>

TEST(Login, sr_46fb54_accepts_a_valid_password) { SUCCEED(); }

TEST(Login, DISABLED_sr_0b0036_reports_a_failure) { FAIL(); }

TEST(Login, sr_0c0037_writes_the_log) { GTEST_SKIP() << "no log here"; }
```
