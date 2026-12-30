/**
 * What a test run printed, read for its counts and its failures.
 *
 * The host's verdict is what decides a run; this only finds the words in the
 * output a person would look for first. It knows the summaries of the common
 * JavaScript runners, Node's own among them, and pytest, and answers nothing for output it does not
 * recognise, which is then shown as it was printed.
 */
export interface TestFailureReading {
  readonly name: string;
  /** The file the failure names, with its line where the output gives one. */
  readonly file?: string;
  readonly line?: number;
  readonly expected?: string;
  readonly received?: string;
  /** The assertion's own sentence, for a failure that compares no two values. */
  readonly message?: string;
}

export interface TestFileReading {
  readonly file: string;
  readonly tests?: number;
  readonly duration?: string;
}

export interface PassedTestReading {
  readonly name: string;
  readonly duration?: string;
}

export interface TestOutputReading {
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly duration?: string;
  readonly failures: ReadonlyArray<TestFailureReading>;
  readonly passedFiles: ReadonlyArray<TestFileReading>;
  /** The tests that passed by name, from a runner that names those. */
  readonly passedTests: ReadonlyArray<PassedTestReading>;
}

/** Failures past this are counted and left in the output. */
const FAILURE_LIMIT = 50;
const PASSED_LIMIT = 200;

// The escape character starts every colour code a runner prints.
const COLOUR_CODES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "gu");
const TEST_FILE = String.raw`[^\s()]+\.(?:test|spec)\.[cm]?[jt]sx?|[^\s()]+(?:_test|test_[^\s()/]*)\.py`;

const PASSED_FILE = new RegExp(
  String.raw`^\s*(?:✓|√|PASS)\s+(?:\|[^|]+\|\s+)?(${TEST_FILE})(?:\s+\((\d+)(?:\s+tests?)?[^)]*\))?(?:\s+([\d.]+\s*m?s))?`,
  "u",
);

function countBefore(line: string, word: string): number {
  const found = new RegExp(String.raw`(\d+)\s+${word}\b`, "u").exec(line);
  return found?.[1] === undefined ? 0 : Number(found[1]);
}

/** The line that counts the tests: Vitest's and Jest's "Tests", or pytest's last one. */
function countLine(lines: ReadonlyArray<string>): string | undefined {
  return (
    lines.findLast((line) => /^\s*Tests:?\s+.*\d+\s+(?:passed|failed)/u.test(line)) ??
    lines.findLast((line) => /^=*\s*(?:\d+ \w+, )*\d+ (?:passed|failed).* in [\d.]+s/u.test(line))
  );
}

/** Bun prints one count to a line: " 19 pass", " 1 fail". */
function countLines(lines: ReadonlyArray<string>, word: string): number | undefined {
  const line = lines.findLast((candidate) =>
    new RegExp(String.raw`^\s*\d+ ${word}\s*$`, "u").test(candidate),
  );
  return line === undefined ? undefined : Number.parseInt(line, 10);
}

/**
 * Node's own runner ends with one count to a line, as "ℹ pass 5" or, when its
 * output goes to a pipe, "# pass 5".
 */
function nodeCount(lines: ReadonlyArray<string>, word: string): number | undefined {
  const found = lines.findLast((line) =>
    new RegExp(String.raw`^(?:ℹ|#) ${word} \d+`, "u").test(line),
  );
  return found === undefined ? undefined : Number.parseInt(found.split(" ")[2] ?? "", 10);
}

function readDuration(lines: ReadonlyArray<string>): string | undefined {
  const node = nodeCount(lines, "duration_ms");
  if (node !== undefined) return node < 1000 ? `${node}ms` : `${(node / 1000).toFixed(2)}s`;
  for (const line of lines.toReversed()) {
    const found =
      /^\s*Duration\s+([\d.]+\s*m?s)/u.exec(line) ??
      /^\s*Time:\s+([\d.]+\s*m?s)/u.exec(line) ??
      /^Ran \d+ tests? .*\[([\d.]+\s*m?s)\]/u.exec(line) ??
      /\bin ([\d.]+s)\b.*=*$/u.exec(line);
    if (found?.[1] !== undefined) return found[1].replace(/\s+/u, " ");
  }
  return undefined;
}

interface Heading {
  readonly index: number;
  readonly name: string;
  readonly file?: string;
}

/** Where each failure's own text starts, and what it is called. */
function failureHeadings(lines: ReadonlyArray<string>): ReadonlyArray<Heading> {
  const headings: Heading[] = [];
  // Node names a failure where it happens and again, with its place and its
  // error, in the recap at the end. Where there is a recap, only it is read.
  const recap = lines.findIndex((line) => line.trim() === "✖ failing tests:");
  for (const [index, line] of lines.entries()) {
    // Vitest: " FAIL  src/total.test.ts > total > rounds seven lines once".
    const vitest = new RegExp(
      String.raw`^\s*FAIL\s+(?:\|[^|]+\|\s+)?(${TEST_FILE})\s+>\s+(.+)$`,
      "u",
    ).exec(line);
    // Jest: "  ● total › rounds seven lines once".
    const jest = /^\s*●\s+(.+)$/u.exec(line);
    // Bun: "(fail) total > rounds seven lines once [8.00ms]".
    const bun = /^\s*(?:\(fail\)|✗)\s+(.+?)(?:\s+\[[\d.]+m?s\])?$/u.exec(line);
    // Node: "✖ rounds seven lines once (1.2ms)", or "not ok 2 - rounds …" to a
    // pipe. The line above may name its place: "test at src/total.test.js:4:1".
    const node =
      index < recap
        ? null
        : (/^\s*✖\s+(.+?)\s+\([\d.]+ms\)$/u.exec(line) ??
          /^not ok \d+ - (.+?)(?:\s+#.*)?$/u.exec(line));
    const nodePlace = /^test at (.+?):\d+:\d+$/u.exec(lines[index - 1] ?? "");
    // pytest: "FAILED tests/test_total.py::test_rounds - AssertionError: …".
    const pytest = /^FAILED\s+([^\s:]+)::(\S+)(?:\s+-\s+(.+))?$/u.exec(line);
    if (vitest?.[1] !== undefined && vitest[2] !== undefined) {
      headings.push({ index, name: lastPart(vitest[2], ">"), file: vitest[1] });
    } else if (jest?.[1] !== undefined && !/^(?:Console|Test suite failed)/u.test(jest[1])) {
      headings.push({ index, name: lastPart(jest[1], "›") });
    } else if (node?.[1] !== undefined) {
      headings.push({
        index,
        name: node[1],
        ...(nodePlace?.[1] === undefined ? {} : { file: nodePlace[1] }),
      });
    } else if (bun?.[1] !== undefined) {
      headings.push({ index, name: lastPart(bun[1], ">") });
    } else if (pytest?.[1] !== undefined && pytest[2] !== undefined) {
      headings.push({ index, name: pytest[2], file: pytest[1] });
    }
  }
  return headings;
}

function lastPart(path: string, separator: string): string {
  return (
    path
      .split(separator)
      .map((part) => part.trim())
      .findLast((part) => part !== "") ?? path.trim()
  );
}

/** The two values a failure compared, as its runner wrote them. */
function comparedValues(lines: ReadonlyArray<string>): {
  readonly expected?: string;
  readonly received?: string;
} {
  const labelled = (word: string) =>
    lines
      .map((line) => new RegExp(String.raw`^\s*${word}:\s+(.+)$`, "u").exec(line)?.[1]?.trim())
      .find((value) => value !== undefined);
  const expected = labelled("Expected");
  const received = labelled("Received");
  if (expected !== undefined && received !== undefined) return { expected, received };
  // Vitest prints a small difference: "- Expected", "+ Received", then the two
  // lines that differ under the same signs.
  const from = lines.findIndex((line) => /^\s*\+ Received\s*$/u.test(line));
  if (from === -1) return {};
  const values = (sign: string) =>
    lines
      .slice(from + 1)
      .filter((line) => line.trimStart().startsWith(`${sign} `))
      .map((line) => line.trimStart().slice(2).trim());
  const [left, ...moreLeft] = values("-");
  const [right, ...moreRight] = values("+");
  return left === undefined || right === undefined || moreLeft.length > 0 || moreRight.length > 0
    ? {}
    : { expected: left, received: right };
}

function readFailure(heading: Heading, body: ReadonlyArray<string>): TestFailureReading {
  const place = body
    .map((line) => new RegExp(String.raw`(${TEST_FILE}):(\d+)(?::\d+)?`, "u").exec(line))
    .find((found) => found !== null);
  const file = heading.file ?? place?.[1];
  const compared = comparedValues(body);
  const message = body
    .map((line) => line.trim())
    .find((line) => /^\w*(?:Error|error)(?: \[\w+\])?:/u.test(line));
  return {
    name: heading.name,
    ...(file === undefined ? {} : { file }),
    ...(place?.[2] === undefined ? {} : { line: Number(place[2]) }),
    ...compared,
    ...(compared.expected !== undefined || message === undefined ? {} : { message }),
  };
}

/**
 * The passed tests Node's and Bun's runners name, one to a line. Node writes a
 * group's own line like a test's, so a name that opened a group is left out.
 */
function passedTests(lines: ReadonlyArray<string>): ReadonlyArray<PassedTestReading> {
  const groups = new Map<string, number>();
  const found: PassedTestReading[] = [];
  for (const [index, line] of lines.entries()) {
    const group = /^(\s*)▶\s+(.+?)(?:\s+\([\d.]+ms\))?$/u.exec(line);
    if (group?.[2] !== undefined) {
      const key = `${group[1] ?? ""}${group[2]}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
      continue;
    }
    const node = /^(\s*)✔\s+(.+?)\s+\(([\d.]+ms)\)$/u.exec(line);
    if (node?.[2] !== undefined && node[3] !== undefined) {
      const key = `${node[1] ?? ""}${node[2]}`;
      const open = groups.get(key) ?? 0;
      if (open > 0) groups.set(key, open - 1);
      else found.push({ name: node[2], duration: roundedMilliseconds(node[3]) });
      continue;
    }
    // To a pipe an older Node writes "ok 1 - name", then what it was.
    const tap = /^\s*ok \d+ - (.+?)(?:\s+#.*)?$/u.exec(line);
    if (tap?.[1] !== undefined) {
      const details = lines.slice(index + 1, index + 6);
      if (/#\s*(?:SKIP|TODO)\b/iu.test(line)) continue;
      if (details.some((detail) => /^\s*type: 'suite'/u.test(detail))) continue;
      const took = details
        .map((detail) => /^\s*duration_ms: ([\d.]+)/u.exec(detail)?.[1])
        .find((value) => value !== undefined);
      found.push({
        name: tap[1],
        ...(took === undefined ? {} : { duration: roundedMilliseconds(`${took}ms`) }),
      });
      continue;
    }
    const bun = /^\s*\(pass\)\s+(.+?)(?:\s+\[([\d.]+m?s)\])?$/u.exec(line);
    if (bun?.[1] !== undefined) {
      found.push({ name: bun[1], ...(bun[2] === undefined ? {} : { duration: bun[2] }) });
    }
  }
  return found;
}

/** Node times a test to the nanosecond, which no reader needs. */
function roundedMilliseconds(duration: string): string {
  const value = Number.parseFloat(duration);
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  return value < 1 ? "<1ms" : `${String(Math.round(value))}ms`;
}

/** The run in numbers and names, or nothing where the output is not a summary this knows. */
export function readTestOutput(output: string): TestOutputReading | undefined {
  const lines = output.replace(COLOUR_CODES, "").split(/\r?\n/u);
  const summary = countLine(lines);
  const counted = (word: string) => countLines(lines, word) ?? nodeCount(lines, word);
  const passed = summary === undefined ? counted("pass") : countBefore(summary, "passed");
  const failed = summary === undefined ? (counted("fail") ?? 0) : countBefore(summary, "failed");
  if (passed === undefined) return undefined;
  if (passed + failed === 0) return undefined;
  const headings = failureHeadings(lines);
  const failures = new Map<string, TestFailureReading>();
  for (const [index, heading] of headings.entries()) {
    const next = headings[index + 1]?.index ?? lines.length;
    // Bun and Jest name a failure after its text as well as before it.
    const read = readFailure(heading, lines.slice(heading.index, next));
    const key = `${heading.file ?? ""}:${heading.name}`;
    const known = failures.get(key);
    if (known === undefined || (known.expected === undefined && read.expected !== undefined)) {
      failures.set(key, read);
    }
  }
  const files = lines.flatMap((line): TestFileReading[] => {
    const found = PASSED_FILE.exec(line);
    return found?.[1] === undefined
      ? []
      : [
          {
            file: found[1],
            ...(found[2] === undefined ? {} : { tests: Number(found[2]) }),
            ...(found[3] === undefined ? {} : { duration: found[3] }),
          },
        ];
  });
  const duration = readDuration(lines);
  return {
    passed,
    failed,
    skipped:
      summary === undefined
        ? (countLines(lines, "skip") ?? nodeCount(lines, "skipped") ?? 0)
        : countBefore(summary, "skipped"),
    ...(duration === undefined ? {} : { duration }),
    failures: failed === 0 ? [] : [...failures.values()].slice(0, FAILURE_LIMIT),
    passedFiles: files.slice(0, PASSED_LIMIT),
    passedTests: passedTests(lines).slice(0, PASSED_LIMIT),
  };
}
