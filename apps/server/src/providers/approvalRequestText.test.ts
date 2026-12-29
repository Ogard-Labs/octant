import { describe, expect, it } from "vitest";
import { approvalRequestText } from "./approvalRequestText";
import { providerApprovalCall } from "./providerApprovalCall";

const root = "/Users/dev/app";
const ask = (
  text: string,
  tool: string,
  args: Readonly<Record<string, unknown>>,
  files: "paths" | "names" = "paths",
) =>
  approvalRequestText({ text, call: providerApprovalCall({ tool, arguments: args }), root, files });

describe("approvalRequestText", () => {
  it("shows the whole command where the adapter's own line was cut", () => {
    const command = `git status\n  --short && ${"bun test && ".repeat(30)}bun run build`;
    expect(ask("Bash · git status --short && bun test && bun t…", "Bash", { command })).toBe(
      `Bash · ${command}`,
    );
  });

  it("keeps what the adapter says about the call in front of it", () => {
    expect(ask("Bash outside the sandbox · git pu…", "Bash", { command: "git push" })).toBe(
      "Bash outside the sandbox · git push",
    );
  });

  it("names the file a write is for, inside the Project and outside it", () => {
    const text = "Claude requests permission to use Write.";
    expect(ask(text, "Write", { file_path: `${root}/src/app.ts`, content: "x" })).toBe(
      "Write · src/app.ts",
    );
    expect(ask(text, "Write", { file_path: "/Users/dev/notes/gen.py", content: "x" })).toBe(
      "Write · ~/notes/gen.py",
    );
    expect(ask(text, "Write", { file_path: "/tmp/gen.py", content: "x" })).toBe(
      "Write · /tmp/gen.py",
    );
  });

  it("names the call for a provider whose own sentence names nothing", () => {
    const text = (action: string) => `${action}: Approval is required for this action.`;
    expect(ask(text("command"), "command", { command: "/bin/zsh -lc 'npm test'" })).toBe(
      "Command · npm test",
    );
    expect(ask(text("edit"), "edit", { paths: [`${root}/a.ts`, "b.ts"] })).toBe(
      "Edit · a.ts, b.ts",
    );
    expect(ask(text("webfetch"), "webfetch", { url: "https://example.com/a" })).toBe(
      "Webfetch · https://example.com/a",
    );
  });

  it("keeps what the adapter says before a sentence that names nothing", () => {
    const outside =
      "Claude is working in /elsewhere/a.b, outside the Project's folders. Allowing once covers this call only.";
    expect(
      ask(`${outside} Claude requests permission to use Write.`, "Write", {
        file_path: "/elsewhere/a.b/gen.py",
      }),
    ).toBe(`${outside} Write · /elsewhere/a.b/gen.py`);
  });

  it("adds the call to a sentence of the agent's own, once", () => {
    expect(ask("execute: Run the tests", "execute", { command: "npm test" })).toBe(
      "execute: Run the tests · npm test",
    );
    expect(ask("execute: npm  test", "execute", { command: "npm test" })).toBe(
      "execute: npm  test",
    );
  });

  it("leaves the sentence alone when the call names nothing it can show", () => {
    expect(ask("permissions: Approval is required for this action.", "permissions", {})).toBe(
      "permissions: Approval is required for this action.",
    );
    expect(approvalRequestText({ text: "Allow it?", call: undefined, root, files: "paths" })).toBe(
      "Allow it?",
    );
  });

  it("gives only a file's name where no path may be shown", () => {
    expect(
      ask("Edit · docs/report.md", "Edit", { file_path: `${root}/docs/report.md` }, "names"),
    ).toBe("Edit · report.md");
  });

  it("keeps a secret out of the command it shows", () => {
    const shown = ask("Bash · x", "Bash", {
      command: "API_TOKEN=fixture-must-not-cross mysql -pfixture-must-not-cross -e 'select 1'",
    });
    expect(shown).toContain("select 1");
    expect(shown).not.toContain("fixture-must-not-cross");
  });

  it("writes out a mark that would draw another command than the one that runs", () => {
    expect(ask("Bash · x", "Bash", { command: "echo safe\u202e fdsa" })).toBe(
      "Bash · echo safe\\u202e fdsa",
    );
  });

  it("shows the start of a command too long for the call to hold", () => {
    const command = `echo "${"é\n".repeat(9_000)}"`;
    const shown = ask("Bash · echo", "Bash", { command });
    expect(shown.startsWith('Bash · echo "é\né')).toBe(true);
    expect(shown.endsWith("…")).toBe(true);
  });
});
