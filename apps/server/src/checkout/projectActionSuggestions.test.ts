import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { suggestProjectActions, suggestRepositoryConfig } from "./projectActionSuggestions";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "octant-action-suggestions-"));
  directories.push(root);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  return root;
}

describe("Project action suggestions", () => {
  it("offers a package's scripts with the manager its lockfile names, leaving out install hooks", async () => {
    const root = folder({
      "package.json": JSON.stringify({
        scripts: { dev: "vite", test: "vitest", postinstall: "node x.js", prebuild: "x" },
      }),
      "bun.lock": "",
    });

    expect(await suggestProjectActions(root)).toEqual([
      { name: "Dev", command: "bun run dev", directory: ".", source: "package.json" },
      { name: "Test", command: "bun run test", directory: ".", source: "package.json" },
    ]);
  });

  it("offers Makefile targets, skipping variables, pattern rules and special targets", async () => {
    const root = folder({
      Makefile: [
        ".PHONY: build test",
        "CC := gcc",
        "build: main.o",
        "\tcc -o app main.o",
        "%.o: %.c",
        "test:",
      ].join("\n"),
    });

    expect(await suggestProjectActions(root)).toEqual([
      { name: "Build", command: "make build", directory: ".", source: "Makefile" },
      { name: "Test", command: "make test", directory: ".", source: "Makefile" },
    ]);
  });

  it("offers nothing from a malformed, symlinked, or missing file", async () => {
    const root = folder({ "package.json": "{ not json" });
    const outside = folder({ Makefile: "evil:\n" });
    symlinkSync(join(outside, "Makefile"), join(root, "Makefile"));
    mkdirSync(join(root, "nested"));

    expect(await suggestProjectActions(root)).toEqual([]);
    expect(await suggestProjectActions(join(root, "nested"))).toEqual([]);
  });

  describe("from the repository's .octant/project.json", () => {
    const config = {
      version: 1,
      actions: [{ name: "Check", command: "bun run check", directory: "." }],
      hooks: [
        {
          name: "Tests",
          event: "after-turn",
          action: { kind: "command", command: "bun run test", timeoutSeconds: 60 },
          onFailure: "report",
        },
      ],
      setupAction: "Check",
    };
    function repository(text: string): string {
      const root = folder({});
      mkdirSync(join(root, ".octant"));
      writeFileSync(join(root, ".octant", "project.json"), text);
      return root;
    }

    it("offers the file's actions and hooks as suggestions that are neither saved nor run", async () => {
      const root = repository(JSON.stringify(config));

      expect(await suggestRepositoryConfig(root)).toMatchObject({
        status: "found",
        actions: config.actions,
        hooks: config.hooks,
        setupAction: "Check",
      });
      expect(await suggestProjectActions(root)).toEqual([]);
    });

    it("gives an edited file a different digest so the difference can be offered", async () => {
      const before = await suggestRepositoryConfig(repository(JSON.stringify(config)));
      const after = await suggestRepositoryConfig(
        repository(
          JSON.stringify({
            ...config,
            actions: [{ name: "Check", command: "bun run lint", directory: "." }],
          }),
        ),
      );

      expect(before?.status === "found" && after?.status === "found").toBe(true);
      expect(before?.status === "found" ? before.digest : "").not.toBe(
        after?.status === "found" ? after.digest : "",
      );
    });

    it("offers nothing and says why for a malformed, oversized or unsupported file", async () => {
      const reasons = await Promise.all(
        [
          "{ not json",
          JSON.stringify({ ...config, extra: true }),
          JSON.stringify({ ...config, version: 2 }),
          JSON.stringify({ ...config, setupAction: "Missing" }),
          JSON.stringify({ version: 1, actions: [], pad: "x".repeat(70_000) }),
        ].map(async (text) => suggestRepositoryConfig(repository(text))),
      );

      expect(
        reasons.map((answer) => (answer?.status === "refused" ? answer.reason : "found")),
      ).toEqual(["invalid", "invalid", "unsupported-version", "invalid", "too-large"]);
      for (const answer of reasons)
        expect(answer?.status === "refused" ? answer.message.length : 0).toBeGreaterThan(0);
    });

    it("says nothing when the repository has no such file", async () => {
      expect(await suggestRepositoryConfig(folder({}))).toBeUndefined();
    });
  });
});
