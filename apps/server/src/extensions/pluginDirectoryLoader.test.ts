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

describe("local Code packages", () => {
  it.each([
    ".codex-plugin/plugin.json",
    ".claude-plugin/plugin.json",
    ".mcp.json",
    "plugin.json",
    "skills/example/SKILL.md",
    "octant-provider-driver.json",
    "octant-media-tool.json",
    "octant-cloud-machine.json",
    "octant-canvas-export.json",
  ])("rejects %s as a local package", async (file) => {
    const root = await folder({ [file]: "{}" });
    await expect(loadPluginDirectory(root)).rejects.toThrow(/language server or debug adapter/i);
  });

  it("rejects a folder containing both Code package documents", async () => {
    const root = await folder({
      "octant-language-server.json": "{}",
      "octant-debug-adapter.json": "{}",
    });
    await expect(loadPluginDirectory(root)).rejects.toThrow(/one package document/i);
  });

  it.each(["language-server", "debug-adapter"])(
    "refuses a %s folder that also holds a retired package document",
    async (kind) => {
      for (const retired of ["provider-driver", "media-tool", "cloud-machine", "canvas-export"]) {
        const root = await folder({
          [`octant-${kind}.json`]: "{}",
          [`octant-${retired}.json`]: "unused",
        });
        await expect(loadPluginDirectory(root)).rejects.toThrow(/one package document/i);
      }
    },
  );

  it.each(["language-server", "debug-adapter"])(
    "loads only the %s document and ignores git history",
    async (kind) => {
      const root = await folder({
        [`octant-${kind}.json`]: "{}",
        ".git/large": "a".repeat(2048),
      });
      const loaded = await loadPluginDirectory(root, { maximumFileBytes: 1024 });
      expect(loaded.format).toBe(`${kind}-package`);
      expect(loaded.entries.map((entry) => entry.path)).toEqual([`octant-${kind}.json`]);
    },
  );
});
