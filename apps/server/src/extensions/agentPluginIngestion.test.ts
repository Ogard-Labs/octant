import { mkdir, mkdtemp, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_PLUGINS_MCP_SCHEMA,
  AGENT_PLUGINS_PLUGIN_SCHEMA,
} from "@octant/plugin-host/agent-plugins";
import { normalizeAgentPluginPackage, type AgentPluginPackageInput } from "./agentPluginIngestion";
import { prepareAgentPluginMcpRuntime } from "./agentPluginMcpRuntime";
import { inspectExtensionPackage } from "./packageInspector";

const source = {
  kind: "user-added",
  sourceRef: "agent-plugins-fixture",
} as AgentPluginPackageInput["source"];

const encoder = new TextEncoder();

function fixture(overrides: Partial<AgentPluginPackageInput> = {}): AgentPluginPackageInput {
  const entries = [
    {
      path: "plugin.json",
      kind: "file" as const,
      content: encoder.encode(
        JSON.stringify({
          $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
          name: "review-tools",
          version: "1.2.3",
          description: "Review helpers",
          license: "MIT",
        }),
      ),
    },
    {
      path: "skills/review/SKILL.md",
      kind: "file" as const,
      content: encoder.encode(`---
name: review
description: Review a change set carefully.
---

Review carefully.
`),
    },
    {
      path: "mcp.json",
      kind: "file" as const,
      content: encoder.encode(
        JSON.stringify({
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            docs: { type: "streamable-http", url: "https://example.test/mcp" },
            local: {
              type: "stdio",
              command: "./bin/server",
              args: ["--data", "${PLUGIN_DATA}"],
              cwd: "${PLUGIN_ROOT}",
            },
          },
        }),
      ),
    },
    {
      path: "bin/server",
      kind: "file" as const,
      content: encoder.encode("#!/bin/sh\necho ready\n"),
    },
  ];
  return {
    source,
    format: "directory",
    archiveBytes: 1024,
    entries,
    appVersion: "1.0.0",
    platform: "darwin",
    ...overrides,
  };
}

describe("host-generated MCP package", () => {
  it("refuses external package sources and does not contribute bundled skills", () => {
    const input = fixture();
    expect(() =>
      normalizeAgentPluginPackage({
        ...input,
        source: { ...source, kind: "local-folder" } as never,
      }),
    ).toThrow(/user-added/);
    const inspected = inspectExtensionPackage(normalizeAgentPluginPackage(input));
    expect(inspected.manifest.components.map((component) => component.kind)).toEqual([
      "mcp-server",
      "mcp-server",
    ]);
  });
  it("skips a missing stdio entry point without dropping valid sibling components", () => {
    const input = fixture();
    const resolved = inspectExtensionPackage(
      normalizeAgentPluginPackage({
        ...input,
        entries: input.entries.filter((entry) => entry.path !== "bin/server"),
      }),
    );

    expect(resolved.manifest.components).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "mcp-docs", kind: "mcp-server" })]),
    );
    expect(resolved.manifest.components).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "mcp-local" })]),
    );
    expect(resolved.diagnostics).toContainEqual(
      expect.objectContaining({ code: "mcp-entry-point-missing" }),
    );
  });

  it("keeps normalized MCP server component identities bounded and collision-resistant", () => {
    const input = fixture();
    const entries = input.entries.map((entry) =>
      entry.path !== "mcp.json"
        ? entry
        : {
            ...entry,
            content: encoder.encode(
              JSON.stringify({
                $schema: AGENT_PLUGINS_MCP_SCHEMA,
                mcpServers: {
                  "foo.bar": { type: "streamable-http", url: "https://example.test/a" },
                  "foo-bar": { type: "streamable-http", url: "https://example.test/b" },
                  ["long-".repeat(20) + "server"]: {
                    type: "streamable-http",
                    url: "https://example.test/long",
                  },
                },
              }),
            ),
          },
    );

    const normalized = inspectExtensionPackage(normalizeAgentPluginPackage({ ...input, entries }));
    const ids = normalized.manifest.components
      .filter((component) => component.kind === "mcp-server")
      .map((component) => component.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids.every((id) => id.length <= 64)).toBe(true);
  });
});

describe("MCP runtime", () => {
  it("creates PLUGIN_DATA and expands launch specs for stdio and remote servers", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-agent-plugins-"));
    try {
      const pluginRoot = join(root, "plugin");
      const dataRoot = join(root, "data");
      const plan = await prepareAgentPluginMcpRuntime(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            local: {
              type: "stdio",
              command: "./bin/server",
              cwd: "${PLUGIN_DATA}/state/cache",
              args: ["--data", "${PLUGIN_DATA}"],
              env: { CONFIG: "${PLUGIN_ROOT}/config.json" },
            },
            remote: {
              type: "streamable-http",
              url: "https://example.test/mcp",
              headers: { "X-Tenant": "public" },
            },
          },
        },
        {
          pluginRoot,
          pluginDataRoot: dataRoot,
          pluginIdentity: "review-tools",
          baseEnv: { PATH: "/usr/bin" },
        },
      );
      expect(plan.PLUGIN_ROOT).toBe(pluginRoot);
      expect(plan.PLUGIN_DATA).toBe(join(dataRoot, "review-tools"));
      expect(plan.launches).toHaveLength(2);
      const stdio = plan.launches.find((launch) => launch.transport === "stdio");
      expect(stdio).toMatchObject({
        command: join(pluginRoot, "bin/server"),
        cwd: join(plan.PLUGIN_DATA, "state", "cache"),
        args: ["--data", plan.PLUGIN_DATA],
        env: expect.objectContaining({
          PLUGIN_ROOT: pluginRoot,
          PLUGIN_DATA: plan.PLUGIN_DATA,
          CONFIG: `${pluginRoot}/config.json`,
          PATH: "/usr/bin",
        }),
      });
      await expect(stat(join(plan.PLUGIN_DATA, "state", "cache"))).resolves.toMatchObject({});
      const remote = plan.launches.find((launch) => launch.transport === "streamable-http");
      expect(remote).toMatchObject({
        url: "https://example.test/mcp",
        headers: { "X-Tenant": "public" },
      });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not follow existing symlinks while creating nested PLUGIN_DATA cwd", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-agent-plugins-cwd-"));
    try {
      const pluginRoot = join(root, "plugin");
      const dataRoot = join(root, "data");
      const pluginData = join(dataRoot, "review-tools");
      const outside = join(root, "outside");
      await mkdir(pluginData, { recursive: true });
      await mkdir(outside, { recursive: true });
      await symlink(outside, join(pluginData, "state"));

      const plan = await prepareAgentPluginMcpRuntime(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            local: {
              type: "stdio",
              command: "./bin/server",
              cwd: "${PLUGIN_DATA}/state/cache",
            },
          },
        },
        {
          pluginRoot,
          pluginDataRoot: dataRoot,
          pluginIdentity: "review-tools",
        },
      );

      expect(plan.launches).toEqual([]);
      expect(plan.skipped).toEqual([
        expect.objectContaining({ name: "local", reason: expect.stringMatching(/symlink/i) }),
      ]);
      await expect(stat(join(outside, "cache"))).rejects.toThrow();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("MCP server identity", () => {
  it("source-qualifies extension identities so same-name packages can coexist", () => {
    const left = normalizeAgentPluginPackage(
      fixture({ source: { kind: "user-added", sourceRef: "folder-a" } as never }),
    ) as { manifest: { extensionId: string; packageId: string } };
    const right = normalizeAgentPluginPackage(
      fixture({ source: { kind: "user-added", sourceRef: "folder-b" } as never }),
    ) as { manifest: { extensionId: string; packageId: string } };
    expect(left.manifest.extensionId).not.toBe(right.manifest.extensionId);
    expect(left.manifest.packageId).not.toBe(right.manifest.packageId);
  });
});
