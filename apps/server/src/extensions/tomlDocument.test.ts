import { describe, expect, it } from "vitest";
import { parseToml } from "./tomlDocument";

/** The shipped host runs under Node, so these run where Bun's own parser is not there. */
describe("reading a TOML document", () => {
  it("reads tables, dotted and quoted keys, lists of tables and comments", () => {
    expect(
      parseToml(`# the person's file
model = "gpt-5.4" # after a value
a.b = 1
a."c d" = 'raw \\n'

[projects."/Users/ada/src/my app"]
trust_level = "trusted"

[mcp_servers.search]
command = "npx"
args = [
  "-y", # a comment inside
  "search-mcp",
]
[mcp_servers.search.env]
TOKEN = "\${TOKEN}"

[[hooks]]
name = "one"
[[hooks]]
name = "two"
on = { start = true, stop = false }
`),
    ).toEqual({
      model: "gpt-5.4",
      a: { b: 1, "c d": "raw \\n" },
      projects: { "/Users/ada/src/my app": { trust_level: "trusted" } },
      mcp_servers: {
        search: { command: "npx", args: ["-y", "search-mcp"], env: { TOKEN: "${TOKEN}" } },
      },
      hooks: [{ name: "one" }, { name: "two", on: { start: true, stop: false } }],
    });
  });

  it("reads numbers, truth values, dates and strings of several lines", () => {
    expect(
      parseToml(`limit = 150_000
hex = 0xFF
share = -1.5e3
yes = true
day = 2026-12-29
at = 2026-12-29 21:05:00Z
long = """
first \\
    second "quoted" \\u00e6"""
raw = '''C:\\dir'''\r
`),
    ).toEqual({
      limit: 150_000,
      hex: 255,
      share: -1500,
      yes: true,
      day: "2026-12-29",
      at: "2026-12-29 21:05:00Z",
      long: 'first second "quoted" æ',
      raw: "C:\\dir",
    });
  });

  it.each([
    ["a value that is missing", "a = "],
    ["two pairs on one line", "a = 1 b = 2"],
    ["a table named twice", "[a]\n[a]"],
    ["a key set twice", "a = 1\na = 2"],
    ["an inline table added to later", "a = { b = 1 }\n[a]\nc = 1"],
    ["a string left open", 'a = "x\nb = 1'],
    ["a list left open", "a = [1"],
    ["a word that is no value", "a = maybe"],
    ["a list nested past any use", `a = ${"[".repeat(5000)}`],
  ])("refuses %s", (_what, text) => {
    expect(() => parseToml(text)).toThrow(/^TOML line \d+: /);
  });

  it("keeps a key that names an object's own workings a plain key", () => {
    const read = parseToml("[__proto__]\npolluted = true\n");
    expect(Object.keys(read)).toEqual(["__proto__"]);
    expect(Reflect.get({}, "polluted")).toBeUndefined();
  });
});
