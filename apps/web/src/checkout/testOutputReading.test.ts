import { describe, expect, it } from "vitest";
import { readTestOutput, shownFailure } from "./testOutputReading";

describe("reading a test run's output", () => {
  it("reads Vitest's counts, passed files and the two values a failure compared", () => {
    const output = [
      " ✓ src/cart/round.test.ts (6 tests) 14ms",
      " ❯ src/cart/total.test.ts (14 tests | 1 failed) 31ms",
      "",
      "⎯⎯⎯ Failed Tests 1 ⎯⎯⎯",
      "",
      " FAIL  src/cart/total.test.ts > total > rounds seven lines once",
      "AssertionError: expected '100.03' to be '100.00' // Object.is equality",
      "",
      "- Expected",
      "+ Received",
      "",
      "- 100.00",
      "+ 100.03",
      "",
      " ❯ src/cart/total.test.ts:31:24",
      "",
      " Test Files  1 failed | 1 passed (2)",
      "      Tests  1 failed | 19 passed (20)",
      "   Duration  1.42s (transform 50ms)",
    ].join("\n");
    expect(readTestOutput(output)).toEqual({
      passed: 19,
      failed: 1,
      skipped: 0,
      duration: "1.42s",
      failures: [
        {
          name: "rounds seven lines once",
          file: "src/cart/total.test.ts",
          line: 31,
          expected: "100.00",
          received: "100.03",
        },
      ],
      passedFiles: [{ file: "src/cart/round.test.ts", tests: 6, duration: "14ms" }],
      passedTests: [],
    });
  });

  it("reads Jest's labelled values and names a failure once", () => {
    const output = [
      "PASS src/round.test.ts",
      "FAIL src/total.test.ts",
      "  ● total › rounds once",
      "    Expected: 100",
      "    Received: 100.03",
      "      at Object.<anonymous> (src/total.test.ts:12:9)",
      "Summary of all failing tests",
      "  ● total › rounds once",
      "Tests:       1 failed, 1 skipped, 4 passed, 6 total",
      "Time:        1.402 s",
    ].join("\n");
    const read = readTestOutput(output);
    expect(read).toMatchObject({ passed: 4, failed: 1, skipped: 1, duration: "1.402 s" });
    expect(read?.failures).toEqual([
      {
        name: "rounds once",
        file: "src/total.test.ts",
        line: 12,
        expected: "100",
        received: "100.03",
      },
    ]);
    expect(read?.passedFiles).toEqual([{ file: "src/round.test.ts" }]);
  });

  it("reads Bun's counts through its colours", () => {
    const green = `${String.fromCharCode(27)}[32m`;
    const output = `${green} 3 pass\n 0 fail\nRan 3 tests across 1 file. [12.00ms]`;
    expect(readTestOutput(output)).toMatchObject({ passed: 3, failed: 0, duration: "12.00ms" });
  });

  it("reads pytest's last line and keeps a failure's sentence", () => {
    const output = [
      "FAILED tests/test_total.py::test_rounds - AssertionError: assert 3 == 4",
      "=== 1 failed, 2 passed in 0.12s ===",
    ].join("\n");
    expect(readTestOutput(output)).toMatchObject({
      passed: 2,
      failed: 1,
      duration: "0.12s",
      failures: [
        {
          name: "test_rounds",
          file: "tests/test_total.py",
          message: "AssertionError: assert 3 == 4",
        },
      ],
    });
  });

  it("answers nothing for output it does not know", () => {
    expect(
      readTestOutput("Compiling octant v0.1.0\nerror[E0308]: mismatched types"),
    ).toBeUndefined();
    expect(readTestOutput("")).toBeUndefined();
  });

  it("reads Node's own runner, to a terminal and to a pipe", () => {
    const spec = [
      "",
      "> harbor@2.3.0 test",
      "✔ ranks by words (0.5ms)",
      "✖ rounds once (1.2ms)",
      "ℹ tests 6",
      "ℹ suites 0",
      "ℹ pass 5",
      "ℹ fail 1",
      "ℹ skipped 0",
      "ℹ duration_ms 1245.9",
      "",
      "✖ failing tests:",
      "",
      "test at test/total.test.js:4:1",
      "✖ rounds once (1.2ms)",
      "  AssertionError [ERR_ASSERTION]: 41 is not 42",
    ].join("\n");
    expect(readTestOutput(spec)).toMatchObject({
      passed: 5,
      failed: 1,
      skipped: 0,
      duration: "1.25s",
      failures: [
        {
          name: "rounds once",
          file: "test/total.test.js",
          message: "AssertionError [ERR_ASSERTION]: 41 is not 42",
        },
      ],
    });
    const piped = ["ok 1 - ranks by words", "# pass 5", "# fail 0", "# duration_ms 45.2"];
    expect(readTestOutput(piped.join("\n"))).toMatchObject({
      passed: 5,
      failed: 0,
      duration: "45ms",
    });
  });

  it("names the tests that passed for a runner that prints no files", () => {
    const node = [
      "▶ ranking",
      "  ✔ ranks by words (0.75ms)",
      "  ✖ puts the fresher first (2.5ms)",
      "▶ ranking (4.1ms)",
      "▶ tags",
      "  ✔ adds a tag once (12.6ms)",
      "✔ tags (13.1ms)",
      "✔ trims a title (1250.4ms)",
      "ℹ pass 3",
      "ℹ fail 1",
    ];
    expect(readTestOutput(node.join("\n"))?.passedTests).toEqual([
      { name: "ranks by words", duration: "<1ms" },
      { name: "adds a tag once", duration: "13ms" },
      { name: "trims a title", duration: "1.25s" },
    ]);
    const piped = [
      "# Subtest: tags",
      "    ok 1 - adds a tag once",
      "      ---",
      "      duration_ms: 3.2",
      "      ...",
      "ok 1 - tags",
      "  ---",
      "  duration_ms: 4.2",
      "  type: 'suite'",
      "  ...",
      "ok 2 - later # SKIP",
      "# pass 1",
      "# fail 0",
    ];
    expect(readTestOutput(piped.join("\n"))?.passedTests).toEqual([
      { name: "adds a tag once", duration: "3ms" },
    ]);
    const bun = ["src/total.test.ts:", "(pass) total > adds [0.20ms]", " 1 pass", " 0 fail"];
    expect(readTestOutput(bun.join("\n"))?.passedTests).toEqual([
      { name: "total > adds", duration: "0.20ms" },
    ]);
  });

  const nodeFailure = (name: string, ...error: ReadonlyArray<string>) => [
    "",
    "test at test/notes.test.js:4:1",
    `✖ ${name} (1.2ms)`,
    ...error.map((line) => `  ${line}`),
  ];
  const nodeFields = (values: ReadonlyArray<string>, operator: string, generated = true) => [
    "    at TestContext.<anonymous> (file:///work/test/notes.test.js:5:30)",
    "    at Test.run (node:internal/test_runner/test:1402:25) {",
    `  generatedMessage: ${String(generated)},`,
    "  code: 'ERR_ASSERTION',",
    ...values.map((value) => `  ${value}`),
    `  operator: '${operator}',`,
    "  diff: 'simple'",
    "}",
  ];
  const node = (...failures: ReadonlyArray<ReadonlyArray<string>>) =>
    readTestOutput(
      ["ℹ pass 1", `ℹ fail ${String(failures.length)}`, "", "✖ failing tests:"]
        .concat(...failures)
        .join("\n"),
    )?.failures;

  it("reads the two values Node's own assert compared", () => {
    const equal = "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:";
    expect(
      node(
        nodeFailure(
          "numbers",
          equal,
          "",
          "1 !== 2",
          "",
          ...nodeFields(["actual: 1,", "expected: 2,"], "strictEqual"),
        ),
        nodeFailure(
          "strings",
          equal,
          "+ actual - expected",
          "",
          "+ 'Newest note'",
          "- 'Oldest note'",
          "",
          ...nodeFields(["actual: 'Newest note',", "expected: 'Oldest note',"], "strictEqual"),
        ),
        nodeFailure(
          "its own words",
          "AssertionError [ERR_ASSERTION]: the newest note comes first",
          "",
          "1 !== 2",
          "",
          ...nodeFields(["actual: 1,", "expected: 2,"], "strictEqual", false),
        ),
      ),
    ).toMatchObject([
      { name: "numbers", expected: "2", received: "1" },
      { name: "strings", expected: "'Oldest note'", received: "'Newest note'" },
      { expected: "2", received: "1", message: "the newest note comes first" },
    ]);
  });

  it("reads Node's values from a report written to a pipe", () => {
    const output = [
      "not ok 1 - numbers",
      "  ---",
      "  location: '/work/test/notes.test.js:2:1'",
      "  error: |-",
      "    Expected values to be strictly equal:",
      "    ",
      "    1 !== 2",
      "    ",
      "  code: 'ERR_ASSERTION'",
      "  name: 'AssertionError'",
      "  expected: 2",
      "  actual: 1",
      "  operator: 'strictEqual'",
      "  ...",
      "not ok 2 - throws",
      "  ---",
      "  error: |-",
      "    Missing expected exception.",
      "  code: 'ERR_ASSERTION'",
      "  ...",
      "# pass 1",
      "# fail 2",
    ];
    expect(readTestOutput(output.join("\n"))?.failures).toMatchObject([
      { name: "numbers", line: 2, expected: "2", received: "1" },
      { name: "throws", message: "Missing expected exception." },
    ]);
  });

  it("shows the lines that differ in a large value, and says it is not all", () => {
    const [failure] =
      node(
        nodeFailure(
          "large",
          "AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:",
          "+ actual - expected",
          "",
          "  [",
          "    39,",
          "+   40,",
          "-   0,",
          "  ]",
          "",
          ...nodeFields(
            ["actual: [", "  39, 40", "],", "expected: [", "  39, 0", "],"],
            "deepStrictEqual",
          ),
        ),
      ) ?? [];
    expect(failure).toMatchObject({ expected: "0", received: "40" });
    expect(failure === undefined ? undefined : shownFailure(failure).cut).toBe(true);
  });

  it("keeps the whole message where a failure holds no two values", () => {
    expect(
      node(
        nodeFailure(
          "is true",
          "AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:",
          "",
          "  assert.ok(notes.length > 0)",
          "",
          ...nodeFields(["actual: false,", "expected: true,"], "=="),
        ),
        nodeFailure(
          "differs",
          'AssertionError [ERR_ASSERTION]: Expected "actual" to be strictly unequal to: 1',
          ...nodeFields(["actual: 1,", "expected: 1,"], "notStrictEqual"),
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        message:
          "AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:\n\n  assert.ok(notes.length > 0)",
      }),
      expect.objectContaining({
        message: 'AssertionError [ERR_ASSERTION]: Expected "actual" to be strictly unequal to: 1',
      }),
    ]);
  });

  it("cuts two long values around the place where they part", () => {
    const start = "a".repeat(600);
    const shown = shownFailure({
      name: "long",
      expected: `${start}x${start}`,
      received: `${start}y`,
    });
    expect(shown.expected).toMatch(/^…a{40}xa+…$/u);
    expect(shown.received).toMatch(/^…a{40}y$/u);
    expect(shown.cut).toBe(true);
    expect(shownFailure({ name: "short", expected: "1", received: "2" })).toEqual({
      expected: "1",
      received: "2",
      cut: false,
    });
  });
});
