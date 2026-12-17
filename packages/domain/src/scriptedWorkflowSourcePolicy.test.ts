import { describe, expect, it } from "vitest";
import {
  countScriptedWorkflowCallSites,
  lexScriptedWorkflowSource,
  sourceSecretFindings,
} from "./scriptedWorkflowSourcePolicy";

const KEY = `sk-${"AbCdEfGh12345678".repeat(2)}`;
const GITHUB = `ghp_${"AbCdEfGhIjKlMnOpQrSt0123456789"}`;

function kinds(text: string, hostSecrets: ReadonlyArray<string> = []): ReadonlyArray<string> {
  return sourceSecretFindings(text, hostSecrets).map((finding) => finding.kind);
}

function tokens(text: string): ReadonlyArray<readonly [string, string]> {
  return lexScriptedWorkflowSource(text)
    .filter((token) => token.kind !== "code")
    .map((token) => [token.kind, text.slice(token.start, token.end)] as const);
}

describe("the narrow secret rule for workflow source", () => {
  it("passes code that merely names a credential", () => {
    for (const source of [
      "type Input = { token: string };",
      'const token = await step("x");',
      "const limits = { maxToken: 5000 };",
      "function apiKey() {}",
      'const token = "";',
      "const token = `${read()}`;",
      'if (token === "abc") run();',
    ]) {
      expect(kinds(source), source).toEqual([]);
    }
  });

  it("finds a credential name given a quoted value", () => {
    expect(kinds('const c = { apiKey: "abc123" };')).toEqual(["quoted-credential"]);
    expect(kinds("token = 'abc'")).toEqual(["quoted-credential"]);
    expect(kinds('{ "authorization": "x" }')).toEqual(["quoted-credential"]);
    expect(kinds("const token = `plain`;")).toEqual(["quoted-credential"]);
  });

  it("finds a known key in code, in a template literal and in a string", () => {
    expect(kinds(`const k = ${KEY};`)).toEqual(["key-prefix"]);
    expect(kinds(`const k = \`use ${GITHUB} now\`;`)).toEqual(["key-prefix"]);
    expect(kinds(`const h = "Bearer ${"a".repeat(24)}";`)).toEqual(["bearer"]);
  });

  it("finds a private key block, closed or not", () => {
    const block = "-----BEGIN RSA PRIVATE KEY-----\nMIIB\n-----END RSA PRIVATE KEY-----";
    expect(kinds(`const k = \`${block}\`;`)).toEqual(["private-key"]);
    expect(kinds("-----BEGIN PRIVATE KEY-----\nMIIB")).toEqual(["private-key"]);
  });

  it("finds a host secret wherever it appears", () => {
    expect(kinds("const note = 'hunter2-value';", ["hunter2-value"])).toEqual(["host-secret"]);
    expect(kinds("// hunter2-value", ["hunter2-value"])).toEqual(["host-secret"]);
    expect(kinds("const x = 1;", ["hunter2-value", ""])).toEqual([]);
  });

  it("finds a secret-shaped assignment inside a line comment and a block comment", () => {
    expect(kinds("const a = 1; // token: abc123\nconst b = 2;")).toEqual(["comment-secret"]);
    expect(kinds("/* the token=abc123 was here */ const b = 2;")).toEqual(["comment-secret"]);
    expect(kinds("// plain words only")).toEqual([]);
  });

  it("reports spans that cover the secret", () => {
    const text = `const a = 1; // token: abc123\n`;
    const [finding] = sourceSecretFindings(text, []);
    expect(text.slice(finding?.start, finding?.end)).toBe("token: abc123");
  });
});

describe("the spans of findings", () => {
  it("stops a comment finding before the comment's closing marker", () => {
    const text = "/* authorization: Basic xyz */\nexport default 1;";
    const [finding] = sourceSecretFindings(text, []);
    expect(text.slice(finding?.start, finding?.end)).toBe("authorization: Basic xyz ");
  });

  it("keeps a finding in a line comment to that line", () => {
    const text = "const a = 1; // authorization: Basic xyz\nconst b = 2;";
    const [finding] = sourceSecretFindings(text, []);
    expect(text.slice(finding?.start, finding?.end)).toBe("authorization: Basic xyz");
  });

  it("redacts a private key block whole even when a slash pair in it reads as a comment", () => {
    const text = "-----BEGIN PRIVATE KEY-----\nab//cd\n-----END PRIVATE KEY-----";
    const [finding] = sourceSecretFindings(text, []);
    expect(text.slice(finding?.start, finding?.end)).toBe(text);
  });
});

describe("lexing workflow source", () => {
  it("reads a slash after a postfix increment as division", () => {
    const text = "let a = i++ / 2; // api_key=hunter2hunter2\n";
    expect(kinds(text)).toEqual(["comment-secret"]);
    expect(tokens("let b = i-- / 2 / 3; // end")).toEqual([["comment", "// end"]]);
    expect(tokens("let c = ++i / 2;")).toEqual([]);
  });

  it("reads a slash after an if, while, for or with condition as a regex", () => {
    expect(tokens("if (x) /['\"]/.test(s);")).toEqual([["regex", "/['\"]/"]]);
    expect(tokens("while (x) /a/.test(s);")).toEqual([["regex", "/a/"]]);
    expect(tokens("for (;;) /a/.test(s);")).toEqual([["regex", "/a/"]]);
    expect(tokens("with (o) /a/.test(s);")).toEqual([["regex", "/a/"]]);
    expect(tokens("f(g(1)) / 2 / 3")).toEqual([]);
    const text = "if (x) /['\"]/.test(s);\n// api_key=hunter2hunter2\n// '\n";
    expect(kinds(text)).toEqual(["comment-secret"]);
  });

  it("ends a quoted string at an unescaped line break", () => {
    expect(tokens("a = 'abc\nb = 1; // end")).toEqual([
      ["string", "'abc"],
      ["comment", "// end"],
    ]);
    expect(tokens("a = 'abc\\\nstill'; // end")).toEqual([
      ["string", "'abc\\\nstill'"],
      ["comment", "// end"],
    ]);
    expect(tokens('a = "abc\\\r\nstill"; // end')).toEqual([
      ["string", '"abc\\\r\nstill"'],
      ["comment", "// end"],
    ]);
  });

  it("still finds a secret in the next line's comment after a misread quote", () => {
    // `foo()` is a call, so the slash is division and the regex's quote opens a string.
    const text = 'x = foo() /["]/.test(s);\n// api_key=hunter2hunter2\n';
    expect(kinds(text)).toEqual(["comment-secret"]);
  });

  it("does not read a double slash inside a string as a comment", () => {
    expect(tokens('const url = "https://x.test//path"; // real')).toEqual([
      ["string", '"https://x.test//path"'],
      ["comment", "// real"],
    ]);
    expect(tokens('"// not a comment"')).toEqual([["string", '"// not a comment"']]);
  });

  it("does not open a block comment from a regex that contains one", () => {
    expect(tokens("const r = /\\/\\*/; const s = 1;")).toEqual([["regex", "/\\/\\*/"]]);
  });

  it("keeps a slash inside a regex character class in the regex", () => {
    expect(tokens("x = /[/]\\//g; y = 1")).toEqual([["regex", "/[/]\\//g"]]);
  });

  it("reads division after a value as division, not a regex", () => {
    expect(tokens("const q = a / b / c; // end")).toEqual([["comment", "// end"]]);
    expect(tokens("const q = (a) / 2 / f[0];")).toEqual([]);
  });

  it("reads a slash after an operator or keyword as a regex", () => {
    expect(tokens("return /ab+/.test(s)")).toEqual([["regex", "/ab+/"]]);
    expect(tokens("x = y || /a/")).toEqual([["regex", "/a/"]]);
  });

  it("nests template literals and braces in an expression", () => {
    const text = '`a ${ { a: "}" } } b ${ `c ${d}` } e` // done';
    const lexed = tokens(text);
    expect(lexed.at(-1)).toEqual(["comment", "// done"]);
    expect(lexed.filter(([kind]) => kind === "string")).toEqual([["string", '"}"']]);
    expect(lexed.filter(([kind]) => kind === "template").map(([, value]) => value)).toEqual([
      "`a ${",
      "} b ${",
      "`c ${",
      "}`",
      "} e`",
    ]);
  });

  it("runs an unterminated string or comment to the end and still scans it", () => {
    expect(tokens(`'abc ${KEY}`)).toEqual([["string", `'abc ${KEY}`]]);
    expect(kinds(`/* open ${KEY}`)).toContain("key-prefix");
    expect(kinds("/* open token: abc")).toEqual(["comment-secret"]);
  });
});

describe("the static call-site counts", () => {
  it("counts calls in code and ignores comments and strings", () => {
    const text = [
      'const a = await w.agent("x");',
      "const b = await w.wait.try(signal);",
      '// w.ask("not a call")',
      'const c = "w.start(1)"; const d = w.start(child);',
      "const e = { agent: 1 };",
      'await w.command("build", "bundle"); // w.command("fake", "ignored")',
      'await w.command.try("check", "tests");',
      'const f = "command()";',
    ].join("\n");
    expect(countScriptedWorkflowCallSites(text)).toEqual({
      agent: 1,
      command: 2,
      ask: 0,
      wait: 1,
      start: 1,
    });
  });
});
