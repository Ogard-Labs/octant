import { describe, expect, it } from "vitest";
import {
  AGENT_PLUGINS_MCP_SCHEMA,
  AGENT_PLUGINS_PLUGIN_SCHEMA,
  AgentPluginsError,
  expandPluginPlaceholders,
  loadUserAddedMcpPackage,
  mapAgentPluginsMcpServerToLaunchSpec,
  resolveStdioCommand,
  resolveStdioCwd,
  type AgentPluginsPackageEntry,
  validateAgentPluginsManifest,
  validateAgentPluginsMcpDocument,
} from "./index";

const encoder = new TextEncoder();

function file(path: string, content: string): AgentPluginsPackageEntry {
  return { path, kind: "file", content: encoder.encode(content) };
}

function dir(path: string): AgentPluginsPackageEntry {
  return { path, kind: "directory" };
}

function mcpPackage(
  overrides: {
    readonly mcp?: Record<string, unknown> | false;
  } = {},
): AgentPluginsPackageEntry[] {
  const manifest = {
    $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
    name: "hello-plugin",
  };
  const entries: AgentPluginsPackageEntry[] = [file("plugin.json", JSON.stringify(manifest))];
  if (overrides.mcp !== false) {
    const mcp =
      overrides.mcp ??
      ({
        $schema: AGENT_PLUGINS_MCP_SCHEMA,
        mcpServers: {
          "local-tools": {
            type: "stdio",
            command: "./bin/server",
            args: ["--data", "${PLUGIN_DATA}"],
            env: { CONFIG: "${PLUGIN_ROOT}/config.json" },
            cwd: "${PLUGIN_ROOT}",
          },
          "remote-tools": {
            type: "streamable-http",
            url: "https://tools.example.com/mcp",
          },
        },
      } satisfies Record<string, unknown>);
    entries.push(file("mcp.json", JSON.stringify(mcp)));
    entries.push(dir("bin"), file("bin/server", "#!/bin/sh\necho ok\n"));
  }
  return entries;
}

describe("generated MCP packages", () => {
  describe("MCP package reader", () => {
    it("requires the host MCP document even when a skill file is present", () => {
      expect(() =>
        loadUserAddedMcpPackage([
          ...mcpPackage({ mcp: false }),
          file("skills/demo/SKILL.md", "ignored"),
        ]),
      ).toThrow(/mcp.json/);
    });
    it("reads only server settings from an MCP package", () => {
      const loaded = loadUserAddedMcpPackage([
        ...mcpPackage(),
        file("skills/demo/SKILL.md", "ignored"),
      ]);
      expect(loaded).not.toHaveProperty("skills");
      expect(loaded).not.toHaveProperty("codeTools");
      expect(loaded.diagnostics).toEqual([]);
    });
    it("refuses entries outside the package boundary", () => {
      expect(() => loadUserAddedMcpPackage([...mcpPackage(), file("../escape", "")])).toThrow(
        /unsafe|relative|package/i,
      );
    });
    it("reads both MCP transports and validates the stored server manifest", () => {
      const loaded = loadUserAddedMcpPackage(mcpPackage());
      expect(loaded.manifest.name).toBe("hello-plugin");
      expect(loaded.servers.map((server) => server.name).sort()).toEqual([
        "local-tools",
        "remote-tools",
      ]);
    });

    it("selects locally supported schema rules from $schema and rejects unsupported schemas", () => {
      expect(() =>
        validateAgentPluginsManifest({
          $schema: "https://agent-plugins.org/schemas/0.9.0/plugin.schema.json",
          name: "hello",
        }),
      ).toThrow(AgentPluginsError);
    });

    it("reports and ignores unknown top-level fields", () => {
      const result = validateAgentPluginsManifest({
        $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
        name: "hello",
        experimentalThing: true,
      });
      expect(result.diagnostics.some((d) => d.code === "unknown-field")).toBe(true);
      expect(result.manifest.name).toBe("hello");
    });

    it("rejects other fatal manifest violations before component discovery", () => {
      expect(() =>
        loadUserAddedMcpPackage([
          file(
            "plugin.json",
            JSON.stringify({ $schema: AGENT_PLUGINS_PLUGIN_SCHEMA, name: "BAD NAME" }),
          ),
        ]),
      ).toThrow(/name/i);
    });

    it.each(["version", "description", "license"])(
      "rejects a non-string optional %s field",
      (field) => {
        expect(() =>
          validateAgentPluginsManifest({
            $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
            name: "hello",
            [field]: 123,
          }),
        ).toThrow(AgentPluginsError);
      },
    );
  });

  describe("MCP support", () => {
    it("validates the closed top-level document and each server entry independently", () => {
      const doc = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            good: { type: "streamable-http", url: "https://example.com/mcp" },
            bad: { type: "stdio", command: "./bin/x", unknownField: true },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA },
      );
      expect(doc.topLevelInvalid).toBe(false);
      expect(doc.servers.map((server) => server.name)).toEqual(["good"]);
      expect(doc.diagnostics.some((d) => d.code === "mcp-entry-invalid")).toBe(true);
    });

    it("isolates empty and oversized MCP server names from valid siblings", () => {
      const doc = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            "": { type: "streamable-http", url: "https://empty.example/mcp" },
            ["x".repeat(129)]: {
              type: "streamable-http",
              url: "https://oversized.example/mcp",
            },
            good: { type: "streamable-http", url: "https://good.example/mcp" },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA },
      );

      expect(doc.servers.map((server) => server.name)).toEqual(["good"]);
      expect(
        doc.diagnostics.filter((diagnostic) => diagnostic.code === "mcp-entry-invalid"),
      ).toHaveLength(2);
    });

    it("rejects malformed placeholder-rooted and escaping stdio working directories", () => {
      const doc = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            root: { type: "stdio", command: "node", cwd: "${PLUGIN_ROOT}" },
            data: { type: "stdio", command: "node", cwd: "${PLUGIN_DATA}/cache" },
            rootSuffix: { type: "stdio", command: "node", cwd: "${PLUGIN_ROOT}suffix" },
            dataSuffix: { type: "stdio", command: "node", cwd: "${PLUGIN_DATA}suffix" },
            escape: { type: "stdio", command: "node", cwd: "./../outside" },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA },
      );

      expect(doc.servers.map((server) => server.name)).toEqual(["data", "root"]);
      expect(
        doc.diagnostics.filter((diagnostic) => diagnostic.code === "mcp-entry-invalid"),
      ).toHaveLength(3);
    });

    it("requires matching Agent Plugins versions in plugin.json and mcp.json", () => {
      const doc = validateAgentPluginsMcpDocument(
        { $schema: AGENT_PLUGINS_MCP_SCHEMA, mcpServers: {} },
        { pluginSchema: "https://agent-plugins.org/schemas/0.9.0/plugin.schema.json" },
      );
      expect(doc.topLevelInvalid).toBe(true);
      expect(doc.diagnostics[0]?.code).toBe("mcp-version-mismatch");
    });

    it("resolves stdio commands as single executable tokens and expands only defined placeholders", () => {
      expect(resolveStdioCommand("python", "/plugins/hello").executable).toBe("python");
      expect(resolveStdioCommand("./bin/server", "/plugins/hello").executable).toBe(
        "/plugins/hello/bin/server",
      );
      expect(() => resolveStdioCommand("python -m server", "/plugins/hello")).toThrow(/token/i);

      const variables = {
        PLUGIN_ROOT: "/plugins/hello",
        PLUGIN_DATA: "/data/hello",
      };
      expect(expandPluginPlaceholders("${PLUGIN_ROOT}/a/${PLUGIN_DATA}", variables)).toBe(
        "/plugins/hello/a//data/hello",
      );
      expect(resolveStdioCwd("./work", variables)).toBe("/plugins/hello/work");
      expect(resolveStdioCwd("${PLUGIN_DATA}/cache", variables)).toBe("/data/hello/cache");
      expect(() => resolveStdioCwd("work", variables)).toThrow(/cwd/i);
    });

    it("maps servers into launch specs with PLUGIN_ROOT and PLUGIN_DATA applied last", () => {
      const loaded = loadUserAddedMcpPackage(mcpPackage());
      const stdio = loaded.servers.find((server) => server.type === "stdio")!;
      const spec = mapAgentPluginsMcpServerToLaunchSpec(
        stdio,
        {
          PLUGIN_ROOT: "/plugins/hello",
          PLUGIN_DATA: "/data/hello",
        },
        { PATH: "/usr/bin", PLUGIN_ROOT: "attacker", CONFIG: "base" },
      );
      expect(spec.transport).toBe("stdio");
      if (spec.transport !== "stdio") throw new Error("expected stdio");
      expect(spec.command).toBe("/plugins/hello/bin/server");
      expect(spec.args).toEqual(["--data", "/data/hello"]);
      expect(spec.env.PLUGIN_ROOT).toBe("/plugins/hello");
      expect(spec.env.PLUGIN_DATA).toBe("/data/hello");
      expect(spec.env.CONFIG).toBe("/plugins/hello/config.json");
      expect(spec.cwd).toBe("/plugins/hello");
    });

    it("enforces remote URL requirements and continues after an independent entry fails", () => {
      const doc = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            insecure: { type: "streamable-http", url: "http://evil.example/mcp" },
            ok: { type: "streamable-http", url: "https://ok.example/mcp" },
            loopback: { type: "streamable-http", url: "http://127.0.0.1:3000/mcp" },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA },
      );
      expect(doc.servers.map((server) => server.name).sort()).toEqual(["loopback", "ok"]);
    });

    it("preserves conforming Streamable HTTP headers for the host credential boundary", () => {
      const doc = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            authenticated: {
              type: "streamable-http",
              url: "https://example.com/mcp",
              headers: {
                Authorization: "Bearer package-configured-value",
                "X-Token-Budget": "4096",
              },
            },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA },
      );

      expect(doc.servers).toEqual([
        expect.objectContaining({
          name: "authenticated",
          headers: {
            Authorization: "Bearer package-configured-value",
            "X-Token-Budget": "4096",
          },
        }),
      ]);
      expect(doc.diagnostics).toEqual([]);
    });

    it("refuses a malformed top-level mcp.json", () => {
      expect(() =>
        loadUserAddedMcpPackage(
          mcpPackage({
            mcp: {
              $schema: AGENT_PLUGINS_MCP_SCHEMA,
              mcpServers: {},
              extra: true,
            } as Record<string, unknown>,
          }),
        ),
      ).toThrow(/mcp.json/);
    });

    it("rejects unsafe stdio commands and backslash/NUL cwds during MCP validation", () => {
      const doc = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            badCommand: { type: "stdio", command: "/bin/sh -c evil" },
            badCwdBackslash: { type: "stdio", command: "node", cwd: "${PLUGIN_ROOT}/..\\escape" },
            badCwdNul: { type: "stdio", command: "node", cwd: "${PLUGIN_ROOT}/sub\0dir" },
            good: { type: "stdio", command: "node", cwd: "${PLUGIN_ROOT}/sub" },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA },
      );
      expect(doc.servers.map((server) => server.name)).toEqual(["good"]);
      expect(doc.diagnostics.filter((entry) => entry.code === "mcp-entry-invalid")).toHaveLength(3);

      // Windows expanded roots may contain native backslashes while unexpanded suffixes may not.
      const windowsVars = {
        PLUGIN_ROOT: "C:\\Users\\alice\\plugins\\demo",
        PLUGIN_DATA: "C:\\Users\\alice\\data\\demo",
      };
      expect(resolveStdioCwd("${PLUGIN_DATA}", windowsVars)).toBe("C:\\Users\\alice\\data\\demo");
      expect(resolveStdioCwd("${PLUGIN_DATA}/work", windowsVars)).toBe(
        "C:\\Users\\alice\\data\\demo/work",
      );
      expect(resolveStdioCwd("${PLUGIN_ROOT}/sub", windowsVars)).toBe(
        "C:\\Users\\alice\\plugins\\demo/sub",
      );
      expect(() => resolveStdioCwd("${PLUGIN_ROOT}/..\\escape", windowsVars)).toThrow(/unsafe/i);

      // User-added MCP packages may opt into single-token absolute commands while rejecting unsafe tokens.
      const userAdded = validateAgentPluginsMcpDocument(
        {
          $schema: AGENT_PLUGINS_MCP_SCHEMA,
          mcpServers: {
            absGood: { type: "stdio", command: "/usr/local/bin/local-tools" },
            absTraversal: { type: "stdio", command: "/usr/local/../bin/local-tools" },
            absArgs: { type: "stdio", command: "/usr/local/bin/local-tools --flag" },
          },
        },
        { pluginSchema: AGENT_PLUGINS_PLUGIN_SCHEMA, allowAbsoluteStdioCommand: true },
      );
      expect(userAdded.servers.map((server) => server.name)).toEqual(["absGood"]);
      expect(
        userAdded.diagnostics.filter((entry) => entry.code === "mcp-entry-invalid"),
      ).toHaveLength(2);
    });
  });
});

describe("MCP package optional fields", () => {
  it("rejects mistyped optional scalar fields", () => {
    expect(() =>
      validateAgentPluginsManifest({
        $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
        name: "demo",
        version: 1,
      }),
    ).toThrow(/version must be a string/);
    expect(() =>
      validateAgentPluginsManifest({
        $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
        name: "demo",
        description: ["nope"],
      }),
    ).toThrow(/description must be a string/);
  });
});
