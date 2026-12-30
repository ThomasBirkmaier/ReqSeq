---
title: Record test results in CI
description: Add the one pipeline step that ties the JUnit file of a test run to the requirements, in GitHub Actions, GitLab CI or any other CI service.
---

After the tests, the pipeline runs one line per JUnit file, `reqseq evidence enrich-junit results.xml "$BUILD" --date "$DATE" --workspace "$REQSEQ_WORKSPACE" --output "$REQSEQ_WORKSPACE/evidence/ci/results-$BUILD.xml"`, as in the snippets below. In PowerShell, write `$env:BUILD` for `$BUILD`, and so on. The machine needs the `reqseq` command line on its path ([Install ReqSeq](/how-to/install-reqseq/)) and a checkout of the workspace at the state the tests test against.

- `results.xml` is the JUnit file of the test tool, and `$BUILD` what was tested (the item under test), such as the build number.
- `--date` is the start of the test run, the same for all its files. The newest result decides, and at the same date a failed one; without `--date`, a passed test can hide one that failed earlier in the run.
- `--workspace` is the folder with `reqseq-workspace.yaml`.
- `--output` is where the enriched file goes: a folder below an evidence folder of the workspace, one file per run, so `$BUILD` is part of the name. Without it the file is enriched in place. The folder must exist; Git keeps no empty folders, so commit it with an empty `.gitkeep`, or run `mkdir -p` before the line.

The line exits with 1 when a test names an ID the workspace does not have, or acceptance criteria none of which holds in its view (the core without `--variant`), and lists those test cases, so the step fails; the others are enriched. A high `withoutReference` count may mean tests name their requirement in a form ReqSeq does not read ([Name the requirement in a test](/how-to/name-the-requirement-in-a-test/)).

Run the line once per JUnit file, each with the same `--date` and its own `--output` name, for example `results-$BUILD-unit.xml` and `results-$BUILD-api.xml`: the same `--output` twice silently keeps only the last file. Maven Surefire and Gradle write a folder of files: use one line per file or their single-file option.

On a runner whose system is a variant, add `--variant core --variant <variant> --skip-not-in-view`: a result counts where its requirement applies, there for the named criteria that hold; a requirement that applies, or whose named criteria hold, in neither view is left out ([Record evidence for a variant](/how-to/record-evidence-for-a-variant/)). Its mark `reqseq:not-in-view` is no criterion's `not-in`.

The enriched file counts only once committed in the evidence folder: let the pipeline commit it where it may push to the requirements repository (`git add evidence/ci && git commit -m "Test results of $BUILD"`). ReqSeq never commits. A file kept only as a pipeline artifact counts once copied there.

**GitHub Actions** (both snippets run the step when a test failed too, so a failure is recorded):

<!-- tested: ci-github -->
```yaml
jobs:
  test:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v4
      # The requirements, at the state the tests test against (pin it with `ref:`).
      - uses: actions/checkout@v4
        with:
          repository: your-org/requirements
          path: requirements
      - name: Note the start of the test run
        run: echo "DATE=$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$GITHUB_ENV"
      - run: npm ci
      - run: npx vitest run
      - name: Make the evidence folder (Git keeps no empty folders)
        if: always()
        run: mkdir -p "$REQSEQ_WORKSPACE/evidence/ci"
        env:
          REQSEQ_WORKSPACE: requirements
      - name: Connect the test results to the requirements
        if: always()
        env:
          BUILD: build-${{ github.run_number }}
          REQSEQ_WORKSPACE: requirements
        run: reqseq evidence enrich-junit results.xml "$BUILD" --date "$DATE" --workspace "$REQSEQ_WORKSPACE" --output "$REQSEQ_WORKSPACE/evidence/ci/results-$BUILD.xml"
      - name: Keep the file as an artifact
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: evidence
          path: requirements/evidence/ci/
```

**GitLab CI**:

<!-- tested: ci-gitlab -->
```yaml
test:
  stage: test
  script:
    - npm ci
    - npx vitest run
  artifacts:
    when: always
    paths:
      - results.xml

evidence:
  stage: .post
  when: always
  variables:
    BUILD: build-$CI_PIPELINE_IID
    DATE: $CI_PIPELINE_CREATED_AT
    REQSEQ_WORKSPACE: requirements
  script:
    # The requirements, at the state the tests test against: pin it with --branch <branch or tag>.
    - git clone --depth 1 --branch main https://git.example.com/your-org/requirements.git requirements
    - mkdir -p "$REQSEQ_WORKSPACE/evidence/ci"
    - reqseq evidence enrich-junit results.xml "$BUILD" --date "$DATE" --workspace "$REQSEQ_WORKSPACE" --output "$REQSEQ_WORKSPACE/evidence/ci/results-$BUILD.xml"
  artifacts:
    paths:
      - requirements/evidence/ci/
```

Only the `reqseq` line of the snippets is tested, with the JUnit files of real Vitest and pytest runs. Both examples come with the release, in `examples/junit/`.

**When something goes wrong:**

- `evidence.unknown-element`, exit 1: check the spelling with `reqseq element list`, and that `--workspace` is the right checkout.
- `evidence.not-enriched` in `workspace check` or `evidence status`: a JUnit file in the evidence folder the line did not enrich. Run it, or move the file out.
- A requirement stays `open` although its test ran: the test case does not name it, the test was skipped, or the file is not in the evidence folder.
- A requirement is `outdated`: it changed after its last test run; the next run records the new version.
- Files with several hundred thousand test cases can run out of memory: set `NODE_OPTIONS=--max-old-space-size=8192`.

## Web UI

A requirement's **Evidence** tab shows its verification per acceptance criterion, also for a file a pipeline writes while the page is open.

## CLI

The same step on a new workspace:

```sh
reqseq workspace init . "Weather station"
reqseq element create system-requirement "Show the wind speed"
```

```text title="Output"
Created System Requirement SR-c67baa; 1 file written; 3 problems.
SR-c67baa  draft  Show the wind speed  [verification: core open]
...
```

```yaml title="reqseq-workspace.yaml"
reqseq-workspace: 1
name: Weather station
repositories:
  - name: system
    url: ""
    main: true
metamodel:
  repository: system
  path: metamodel
evidence:
  - { repository: system, path: evidence }
```

```xml title="results.xml"
<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="wind" tests="1" failures="0">
    <testcase classname="wind" name="[SR-c67baa] shows the wind speed in knots" time="0.01"/>
  </testsuite>
</testsuites>
```

```text title="evidence/ci/.gitkeep"
```

```sh
reqseq evidence enrich-junit results.xml build-1 --date 2026-03-02T08:15:00Z --workspace . --output evidence/ci/results-build-1.xml
```

```text title="Output"
Enriched 1 test case; 1 file written.
testCases: 1
withoutReference: 0
notInView: 0
unknown: none
files:
  evidence/ci/results-build-1.xml
No problems.
```

## API

```http
POST /v1/commands/evidence.enrichJunit

{ "file": "results.xml", "item": "build-1", "date": "2026-03-02T08:15:00Z", "output": "evidence/ci/results-build-1.xml" }
```

## MCP

```json
{ "name": "evidence_enrichJunit", "arguments": { "file": "results.xml", "item": "build-1", "date": "2026-03-02T08:15:00Z", "output": "evidence/ci/results-build-1.xml" } }
```
