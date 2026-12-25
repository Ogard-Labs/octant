import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadPluginDirectory } from "./pluginDirectoryLoader";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true });
  }
});

async function folder(files: Readonly<Record<string, string>>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "octant-plugin-dir-"));
  directories.push(root);
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }
  return root;
}

function text(entries: ReadonlyArray<{ path: string; content?: Uint8Array }>, path: string) {
  const entry = entries.find((candidate) => candidate.path === path);
  return entry?.content === undefined ? undefined : new TextDecoder().decode(entry.content);
}

describe("loading a package folder", () => {
  it("passes an internal Agent Plugins package through untouched", async () => {
    const root = await folder({
      "plugin.json": JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "tools",
      }),
    });
    const loaded = await loadPluginDirectory(root);
    expect(loaded.format).toBe("agent-plugins");
    expect(loaded.entries.map((entry) => entry.path)).toEqual(["plugin.json"]);
  });

  it("ignores .git directories when loading a package folder", async () => {
    const root = await folder({
      "plugin.json": JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        name: "cloned",
        version: "1.0.0",
      }),
      "skills/greet/SKILL.md": "---\nname: greet\ndescription: Greets\n---\nSay hi.",
      ".git/HEAD": "ref: refs/heads/main",
      ".git/objects/pack/pack-1.pack": "x".repeat(4_096),
    });
    const loaded = await loadPluginDirectory(root, { maximumFileBytes: 1_024 });
    expect(loaded.entries.some((entry) => entry.path.startsWith(".git"))).toBe(false);
    expect(text(loaded.entries, "skills/greet/SKILL.md")).toContain("Say hi.");
  });

  it("reads language-server and debug-adapter package folders and refuses mixing them", async () => {
    const lsp = await folder({
      "octant-language-server.json": "{}",
      "plugin.json": JSON.stringify({ name: "lsp", version: "1.0.0" }),
    });
    expect((await loadPluginDirectory(lsp)).format).toBe("language-server-package");

    const dap = await folder({
      "octant-debug-adapter.json": "{}",
      "plugin.json": JSON.stringify({ name: "debugger", version: "1.0.0" }),
      ".mcp.json": JSON.stringify({ mcpServers: {} }),
    });
    const loaded = await loadPluginDirectory(dap);
    expect(loaded.format).toBe("debug-adapter-package");
    expect(loaded.notes).toEqual([]);

    const both = await folder({
      "octant-language-server.json": "{}",
      "octant-debug-adapter.json": "{}",
    });
    await expect(loadPluginDirectory(both)).rejects.toThrow(/one package document/);
  });

  it.each([
    ["plain folder", { "README.md": "nothing here" }],
    [
      "Claude Code plugin folder",
      { ".claude-plugin/plugin.json": JSON.stringify({ name: "deploy", version: "1.0.0" }) },
    ],
    [
      "Codex plugin folder",
      { ".codex-plugin/plugin.json": JSON.stringify({ name: "github", version: "1.0.0" }) },
    ],
    ["outside provider driver folder", { "octant-provider-driver.json": "{}" }],
    ["media tool package folder", { "octant-media-tool.json": "{}" }],
    ["Canvas export package folder", { "octant-canvas-export.json": "{}" }],
    ["cloud machine package folder", { "octant-cloud-machine.json": "{}" }],
  ])("refuses a retired or unsupported layout (%s)", async (_label, files) => {
    const root = await folder(files);
    await expect(loadPluginDirectory(root)).rejects.toThrow(/supported package document/);
  });
});
