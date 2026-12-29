import { describe, expect, it } from "vitest";
import { decodeProviderInstanceId } from "@octant/contracts";
import { AgentToolingDiscovery, type ClaudeSettingsFolders } from "./agentToolingDiscovery";

const HOME = "/Users/ada";

function fixtureFs(files: Readonly<Record<string, string>>, directories: ReadonlyArray<string>) {
  const dirs = new Set(directories);
  for (const path of Object.keys(files)) {
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      dirs.add(parts.slice(0, index).join("/"));
    }
  }
  return {
    readFile: async (path: string) => {
      const content = files[path];
      if (content === undefined) throw new Error("ENOENT");
      return content;
    },
    readdir: async (path: string) => {
      const names = new Set<string>();
      for (const candidate of [...dirs, ...Object.keys(files)]) {
        if (candidate.startsWith(`${path}/`)) {
          const rest = candidate.slice(path.length + 1).split("/")[0];
          if (rest !== undefined && rest.length > 0) names.add(rest);
        }
      }
      if (names.size === 0 && !dirs.has(path)) throw new Error("ENOENT");
      return [...names];
    },
    isDirectory: async (path: string) => dirs.has(path),
    realpath: async (path: string) => path,
  };
}

/**
 * Vitest's unit project runs in Node, so `Bun.TOML.parse` is not here. These
 * objects are the shapes Bun itself returned for the fixture text (checked
 * with `bun -e 'Bun.TOML.parse(...)'` against Grok named tables and Vibe
 * `[[mcp_servers]]` arrays).
 */
function parseFixtureToml(text: string): unknown {
  if (text.includes("[[mcp_servers]]")) {
    return {
      mcp_servers: [
        {
          name: "linear",
          transport: "streamable-http",
          url: "https://mcp.linear.app/mcp",
          api_key_env: "LINEAR_TOKEN",
        },
        {
          name: "events",
          transport: "stdio",
          command: "uvx",
          args: ["mcp-server-fetch"],
        },
      ],
    };
  }
  if (text.includes("[mcp_servers.issues]")) {
    return {
      mcp_servers: {
        issues: {
          url: "https://issues.example/mcp",
          headers: { Authorization: "Bearer ${ISSUES_TOKEN}" },
        },
        browser: { command: "npx", args: ["-y", "browser-mcp"] },
      },
    };
  }
  if (text.includes("[mcp_servers.docs]")) {
    return {
      mcp_servers: { docs: { command: "npx", args: ["-y", "docs-mcp"] } },
    };
  }
  return undefined;
}

function discovery(
  files: Readonly<Record<string, string>>,
  options: {
    readonly directories?: ReadonlyArray<string>;
    readonly env?: Readonly<Record<string, string>>;
    readonly projectRoots?: ReadonlyArray<string>;
    readonly toml?: unknown;
    readonly claudeFolders?: ClaudeSettingsFolders;
  } = {},
) {
  return new AgentToolingDiscovery({
    home: HOME,
    projectRoots: () => options.projectRoots ?? [],
    env: options.env ?? {},
    parseToml: (text) => (options.toml !== undefined ? options.toml : parseFixtureToml(text)),
    fs: fixtureFs(files, options.directories ?? []),
    ...(options.claudeFolders === undefined
      ? {}
      : { claudeFolders: async () => options.claudeFolders ?? { own: undefined, accounts: [] } }),
  });
}

describe("servers and plugins other agent tools know on this computer", () => {
  it("lists Claude Code's servers, fills in a variable from the environment, and keeps a credential secret", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({
          mcpServers: {
            docs: {
              type: "stdio",
              command: "npx",
              args: ["-y", "docs-mcp"],
              env: { DOCS_TOKEN: "${DOCS_TOKEN}", DOCS_URL: "https://docs.example" },
            },
            remote: { type: "http", url: "https://mcp.example/mcp", headers: { "X-Team": "ada" } },
            legacy: { type: "sse", url: "https://mcp.example/sse" },
          },
          projects: {
            "/Users/ada/src/app": { mcpServers: { local: { command: "./bin/server" } } },
          },
        }),
        "/Users/ada/src/app/.mcp.json": JSON.stringify({
          mcpServers: { shared: { type: "http", url: "https://shared.example/mcp" } },
        }),
      },
      { env: { DOCS_TOKEN: "private-value" }, projectRoots: ["/Users/ada/src/app"] },
    );
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin, server.scope])).toEqual([
      ["shared", "project-mcp-json", "project"],
      ["docs", "claude-code", "user"],
      ["remote", "claude-code", "user"],
      ["local", "claude-code", "project"],
    ]);
    expect(listing.servers[0]?.projectName).toBe("app");
    const docs = listing.servers[1];
    expect(docs?.summary).toBe("npx -y docs-mcp");
    expect(docs?.secretNames).toEqual(["DOCS_TOKEN"]);
    expect(docs?.needsValues).toEqual([]);
    expect(JSON.stringify(listing)).not.toContain("private-value");
    expect(found.server(docs?.id ?? "")).toEqual({
      name: "docs",
      server: {
        type: "stdio",
        command: "npx",
        args: ["-y", "docs-mcp"],
        env: [
          { name: "DOCS_TOKEN", value: "private-value", secret: true },
          { name: "DOCS_URL", value: "https://docs.example", secret: false },
        ],
      },
    });
    expect(listing.notes).toEqual([
      "legacy (Claude Code): its sse transport is not one Octant connects to.",
    ]);
  });

  it("leaves a variable in a command argument or address as written and refuses to add the server", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({
          mcpServers: {
            tool: { command: "npx", args: ["--token", "${API_TOKEN}"], env: {} },
            remote: { type: "http", url: "https://mcp.example/mcp?key=${API_TOKEN}" },
          },
        }),
      },
      { env: { API_TOKEN: "private-value" } },
    );
    const listing = await found.list();
    expect(JSON.stringify(listing)).not.toContain("private-value");
    const [tool, remote] = listing.servers;
    expect(tool?.summary).toBe("npx --token ${API_TOKEN}");
    expect(tool?.unsupportedPlaceholders).toEqual(["API_TOKEN"]);
    expect(remote?.summary).toBe("https://mcp.example/mcp?key=${API_TOKEN}");
    expect(remote?.unsupportedPlaceholders).toEqual(["API_TOKEN"]);
    expect(JSON.stringify(found.server(tool?.id ?? ""))).not.toContain("private-value");
    expect(found.refusal(tool?.id ?? "")).toEqual({
      kind: "unsupported-placeholders",
      names: ["API_TOKEN"],
    });
  });

  it("names a variable the environment lacks instead of inventing a value", async () => {
    const found = discovery({
      [`${HOME}/.claude.json`]: JSON.stringify({
        mcpServers: {
          remote: {
            type: "http",
            url: "https://mcp.example/mcp",
            headers: { Authorization: "Bearer ${MCP_TOKEN}", "X-Env": "${STAGE:-prod}" },
          },
        },
      }),
    });
    const listing = await found.list();
    const remote = listing.servers[0];
    expect(remote?.needsValues).toEqual(["MCP_TOKEN"]);
    expect(remote?.secretNames).toEqual(["Authorization"]);
    expect(found.refusal(remote?.id ?? "")).toEqual({ kind: "needs-values", names: ["MCP_TOKEN"] });
    const request = found.server(remote?.id ?? "");
    expect(request?.server.type === "streamable-http" ? request.server.headers : []).toEqual([
      { name: "Authorization", value: "Bearer ${MCP_TOKEN}", secret: true },
      { name: "X-Env", value: "prod", secret: false },
    ]);
  });

  it("lists Codex's servers with its token variable as a secret header, and skips a disabled one", async () => {
    const found = discovery(
      { [`${HOME}/.codex/config.toml`]: "ignored by the injected parser" },
      {
        env: { ISSUES_TOKEN: "private-value" },
        toml: {
          mcp_servers: {
            issues: {
              url: "https://issues.example/mcp",
              bearer_token_env_var: "ISSUES_TOKEN",
              http_headers: { "X-Client": "codex" },
            },
            browser: { command: "/usr/local/bin/browser-mcp", args: ["--headless"], cwd: "/tmp" },
            off: { command: "never", enabled: false },
          },
        },
      },
    );
    const listing = await found.list();
    expect(listing.servers.map((server) => server.name)).toEqual(["issues", "browser"]);
    expect(listing.servers[0]?.secretNames).toEqual(["Authorization"]);
    const issues = found.server(listing.servers[0]?.id ?? "");
    expect(issues?.server.type === "streamable-http" ? issues.server.headers : []).toEqual([
      { name: "X-Client", value: "codex", secret: false },
      { name: "Authorization", value: "Bearer private-value", secret: true },
    ]);
    expect(listing.notes).toEqual([
      "browser (Codex): its working folder is left out; Octant starts it in its own folder.",
    ]);
  });

  it("leaves Claude Code and Codex plugin folders unimported while keeping MCP server discovery intact", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude/settings.json`]: JSON.stringify({
          enabledPlugins: { "notes@team": false },
        }),
        [`${HOME}/.claude/plugins/cache/team/notes/1.2.0/.claude-plugin/plugin.json`]: "{}",
        [`${HOME}/.codex/plugins/cache/openai-curated/github/1.1.0/.codex-plugin/plugin.json`]:
          "{}",
        [`${HOME}/.codex/config.toml`]: "read by the injected parser",
      },
      {
        toml: { plugins: { "github@openai-curated": { enabled: true } } },
      },
    );
    const listing = await found.list();
    expect(listing.plugins).toEqual([]);
    expect(JSON.stringify(listing)).not.toContain(HOME);
  });

  it("lists nothing, without failing, on a computer that has neither tool", async () => {
    const found = discovery({});
    expect(await found.list()).toEqual({ servers: [], plugins: [], notes: [] });
    expect(found.server("claude-00000000000000000000000000000000")).toBeUndefined();
  });

  it("lists OpenCode's local and remote servers, expands {env:NAME}, and skips a disabled one", async () => {
    const found = discovery(
      {
        [`${HOME}/.config/opencode/opencode.jsonc`]: `{
          // user servers
          "mcp": {
            "servers": {
              "docs": {
                "type": "local",
                "command": ["npx", "-y", "docs-mcp",],
                "environment": { "DOCS_TOKEN": "{env:DOCS_TOKEN}", },
              },
              "remote": { "type": "remote", "url": "https://mcp.example/mcp" },
              "off": { "type": "local", "command": ["never"], "disabled": true },
            },
          },
        }`,
      },
      { env: { DOCS_TOKEN: "private-value" } },
    );
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin, server.transport])).toEqual(
      [
        ["docs", "opencode", "stdio"],
        ["remote", "opencode", "streamable-http"],
      ],
    );
    expect(listing.servers[0]?.secretNames).toEqual(["DOCS_TOKEN"]);
    expect(JSON.stringify(listing)).not.toContain("private-value");
    expect(found.server(listing.servers[0]?.id ?? "")).toEqual({
      name: "docs",
      server: {
        type: "stdio",
        command: "npx",
        args: ["-y", "docs-mcp"],
        env: [{ name: "DOCS_TOKEN", value: "private-value", secret: true }],
      },
    });
  });

  it("lists Kilo's servers from kilo.jsonc with comments, trailing commas, and string contents kept intact", async () => {
    const found = discovery({
      [`${HOME}/.config/kilo/kilo.jsonc`]: `{
        /* user servers */
        "mcp": {
          "files": {
            "type": "local",
            "command": [
              "node",
              "-e",
              "console.log([1, ], {a: 1, })", // trailing comma before comment
            ],
            "environment": {
              "FILTER": "{keep, }",
              "SECRET_KEY": "abc,]def,}", // literal credential containing comma-brackets
            },
          },
        },
      }`,
    });
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin])).toEqual([
      ["files", "kilo"],
    ]);
    expect(listing.servers[0]?.secretNames).toEqual(["SECRET_KEY"]);
    expect(JSON.stringify(listing)).not.toContain("abc,]def,}");
    expect(found.server(listing.servers[0]?.id ?? "")).toEqual({
      name: "files",
      server: {
        type: "stdio",
        command: "node",
        args: ["-e", "console.log([1, ], {a: 1, })"],
        env: [
          { name: "FILTER", value: "{keep, }", secret: false },
          { name: "SECRET_KEY", value: "abc,]def,}", secret: true },
        ],
      },
    });
  });

  it("reads OpenCode 1 servers declared directly under mcp", async () => {
    const found = discovery({
      [`${HOME}/.config/opencode/opencode.json`]: JSON.stringify({
        mcp: {
          files: { type: "local", command: ["uvx", "files-mcp"] },
        },
      }),
    });
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.summary])).toEqual([
      ["files", "uvx files-mcp"],
    ]);
  });

  it("lists Grok Build and Mistral Vibe servers from their TOML files", async () => {
    const found = discovery(
      {
        [`${HOME}/.grok/config.toml`]: `
[mcp_servers.issues]
url = "https://issues.example/mcp"
headers = { Authorization = "Bearer \${ISSUES_TOKEN}" }

[mcp_servers.browser]
command = "npx"
args = ["-y", "browser-mcp"]
`,
        [`${HOME}/.vibe/config.toml`]: `
[[mcp_servers]]
name = "linear"
transport = "streamable-http"
url = "https://mcp.linear.app/mcp"
api_key_env = "LINEAR_TOKEN"

[[mcp_servers]]
name = "events"
transport = "stdio"
command = "uvx"
args = ["mcp-server-fetch"]
`,
      },
      { env: { ISSUES_TOKEN: "private-value", LINEAR_TOKEN: "linear-secret" } },
    );
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin, server.transport])).toEqual(
      [
        ["issues", "grok", "streamable-http"],
        ["browser", "grok", "stdio"],
        ["linear", "mistral-vibe", "streamable-http"],
        ["events", "mistral-vibe", "stdio"],
      ],
    );
    expect(JSON.stringify(listing)).not.toContain("private-value");
    expect(JSON.stringify(listing)).not.toContain("linear-secret");
    expect(listing.servers.find((server) => server.name === "linear")?.secretNames).toEqual([
      "Authorization",
    ]);
  });

  it("treats Gemini CLI and Qwen Code httpUrl as Streamable HTTP and leaves their SSE url out", async () => {
    const found = discovery({
      [`${HOME}/.gemini/settings.json`]: JSON.stringify({
        mcpServers: {
          docs: { httpUrl: "https://gemini.example/mcp" },
          legacy: { url: "https://gemini.example/sse" },
          files: { command: "npx", args: ["-y", "files-mcp"] },
        },
      }),
      [`${HOME}/.qwen/settings.json`]: JSON.stringify({
        mcpServers: {
          docs: { httpUrl: "https://qwen.example/mcp" },
          legacy: { url: "https://qwen.example/sse" },
        },
      }),
    });
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin, server.summary])).toEqual([
      ["docs", "gemini", "https://gemini.example/mcp"],
      ["files", "gemini", "npx -y files-mcp"],
      ["docs", "qwen", "https://qwen.example/mcp"],
    ]);
    expect(listing.notes).toEqual([
      "legacy (Gemini CLI): its sse transport is not one Octant connects to.",
      "legacy (Qwen Code): its sse transport is not one Octant connects to.",
    ]);
  });

  it("lists Cline Streamable HTTP and leaves an omitted type on a URL as SSE", async () => {
    const found = discovery({
      [`${HOME}/.cline/data/settings/cline_mcp_settings.json`]: JSON.stringify({
        mcpServers: {
          docs: { type: "streamableHttp", url: "https://cline.example/mcp" },
          legacy: { url: "https://cline.example/sse" },
          files: { command: "npx", args: ["-y", "files-mcp"] },
        },
      }),
    });
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.transport])).toEqual([
      ["docs", "streamable-http"],
      ["files", "stdio"],
    ]);
    expect(listing.notes).toEqual([
      "legacy (Cline): its sse transport is not one Octant connects to.",
    ]);
  });

  it("lists Antigravity, Kiro, Pi and Kimi Code from their documented files, and skips Kimi SSE", async () => {
    const found = discovery({
      [`${HOME}/.gemini/config/mcp_config.json`]: JSON.stringify({
        mcpServers: {
          remote: { serverUrl: "https://agy.example/mcp" },
        },
      }),
      [`${HOME}/.kiro/settings/mcp.json`]: JSON.stringify({
        mcpServers: { git: { command: "uvx", args: ["mcp-server-git"] } },
      }),
      [`${HOME}/.pi/agent/mcp.json`]: JSON.stringify({
        mcpServers: {
          docs: {
            url: "https://pi.example/mcp",
            bearerTokenEnvVar: "PI_TOKEN",
          },
        },
      }),
      [`${HOME}/.kimi-code/mcp.json`]: JSON.stringify({
        mcpServers: {
          linear: { url: "https://mcp.linear.app/mcp" },
          events: { transport: "sse", url: "https://kimi.example/sse" },
        },
      }),
    });
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin])).toEqual([
      ["remote", "antigravity"],
      ["git", "kiro"],
      ["linear", "kimi-code"],
      ["docs", "pi"],
    ]);
    expect(listing.notes).toEqual([
      "events (Kimi Code): its sse transport is not one Octant connects to.",
    ]);
    expect(listing.servers.find((server) => server.name === "docs")?.needsValues).toEqual([
      "PI_TOKEN",
    ]);
  });

  it("keeps two connections that share a command but not their environment as separate rows", async () => {
    const found = discovery({
      [`${HOME}/.claude.json`]: JSON.stringify({
        mcpServers: {
          docs: {
            command: "npx",
            args: ["-y", "docs-mcp"],
            env: { DATABASE: "production" },
          },
        },
      }),
      [`${HOME}/.config/opencode/opencode.json`]: JSON.stringify({
        mcp: {
          docs: {
            type: "local",
            command: ["npx", "-y", "docs-mcp"],
            environment: { DATABASE: "staging" },
          },
        },
      }),
    });
    const listing = await found.list();
    expect(listing.servers).toHaveLength(2);
    expect(listing.servers.map((server) => [server.origin, server.alsoFound])).toEqual([
      ["claude-code", []],
      ["opencode", []],
    ]);
    expect(found.server(listing.servers[0]?.id ?? "")).toMatchObject({
      server: { env: [{ name: "DATABASE", value: "production" }] },
    });
    expect(found.server(listing.servers[1]?.id ?? "")).toMatchObject({
      server: { env: [{ name: "DATABASE", value: "staging" }] },
    });
    expect(JSON.stringify(listing)).not.toContain("production");
    expect(JSON.stringify(listing)).not.toContain("staging");
  });

  it("keeps distinct argument boundaries and HTTP headers as separate rows without leaking header secrets", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({
          mcpServers: {
            docs: { command: "npx", args: ["-y", "docs-mcp"] },
            api: {
              type: "http",
              url: "https://mcp.example/mcp",
              headers: { Authorization: "Bearer ${PROD_TOKEN}", "X-Tenant": "acme" },
            },
          },
        }),
        [`${HOME}/.config/opencode/opencode.json`]: JSON.stringify({
          mcp: {
            docs: { type: "local", command: ["npx", "-y docs-mcp"] },
            api: {
              type: "remote",
              url: "https://mcp.example/mcp",
              headers: { Authorization: "Bearer {env:STAGE_TOKEN}", "X-Tenant": "acme" },
            },
          },
        }),
      },
      { env: { PROD_TOKEN: "prod-secret-token", STAGE_TOKEN: "stage-secret-token" } },
    );
    const listing = await found.list();
    expect(listing.servers.map((server) => [server.name, server.origin, server.alsoFound])).toEqual(
      [
        ["docs", "claude-code", []],
        ["api", "claude-code", []],
        ["docs", "opencode", []],
        ["api", "opencode", []],
      ],
    );
    expect(found.server(listing.servers[0]?.id ?? "")).toMatchObject({
      server: { command: "npx", args: ["-y", "docs-mcp"] },
    });
    expect(found.server(listing.servers[2]?.id ?? "")).toMatchObject({
      server: { command: "npx", args: ["-y docs-mcp"] },
    });
    expect(found.server(listing.servers[1]?.id ?? "")).toMatchObject({
      server: {
        headers: [
          { name: "Authorization", value: "Bearer prod-secret-token", secret: true },
          { name: "X-Tenant", value: "acme", secret: false },
        ],
      },
    });
    expect(found.server(listing.servers[3]?.id ?? "")).toMatchObject({
      server: {
        headers: [
          { name: "Authorization", value: "Bearer stage-secret-token", secret: true },
          { name: "X-Tenant", value: "acme", secret: false },
        ],
      },
    });
    expect(JSON.stringify(listing)).not.toContain("prod-secret-token");
    expect(JSON.stringify(listing)).not.toContain("stage-secret-token");
  });

  it("combines matching HTTP connections when headers match in a different order", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({
          mcpServers: {
            api: {
              type: "http",
              url: "https://mcp.example/mcp",
              headers: { "X-Tenant": "acme", Authorization: "Bearer ${API_TOKEN}" },
            },
          },
        }),
        [`${HOME}/.config/opencode/opencode.json`]: JSON.stringify({
          mcp: {
            api: {
              type: "remote",
              url: "https://mcp.example/mcp",
              headers: { Authorization: "Bearer {env:API_TOKEN}", "X-Tenant": "acme" },
            },
          },
        }),
      },
      { env: { API_TOKEN: "shared-secret-token" } },
    );
    const listing = await found.list();
    expect(listing.servers).toHaveLength(1);
    expect(listing.servers[0]?.origin).toBe("claude-code");
    expect(listing.servers[0]?.alsoFound).toEqual([{ origin: "opencode", scope: "user" }]);
    expect(JSON.stringify(listing)).not.toContain("shared-secret-token");
  });

  it("lists one row for a server several tools already know, naming every source", async () => {
    const found = discovery({
      [`${HOME}/.claude.json`]: JSON.stringify({
        mcpServers: {
          docs: { command: "npx", args: ["-y", "docs-mcp"] },
        },
      }),
      [`${HOME}/.config/opencode/opencode.json`]: JSON.stringify({
        mcp: {
          docs: { type: "local", command: ["npx", "-y", "docs-mcp"] },
        },
      }),
      [`${HOME}/.grok/config.toml`]: `
[mcp_servers.docs]
command = "npx"
args = ["-y", "docs-mcp"]
`,
    });
    const listing = await found.list();
    expect(listing.servers).toHaveLength(1);
    expect(listing.servers[0]?.origin).toBe("claude-code");
    expect(listing.servers[0]?.alsoFound).toEqual([
      { origin: "opencode", scope: "user" },
      { origin: "grok", scope: "user" },
    ]);
  });

  it("leaves a configuration larger than 256KiB unread", async () => {
    const found = discovery({
      [`${HOME}/.gemini/settings.json`]: `{"mcpServers":{"huge":{"command":"${"x".repeat(256 * 1024)}"}}}`,
    });
    expect(await found.list()).toEqual({ servers: [], plugins: [], notes: [] });
  });
});

describe("what the person's own runtime files say about compacting", () => {
  it("reads Claude Code's switch and window and Codex's limit, without writing either", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({ autoCompactEnabled: true }),
        [`${HOME}/.claude/settings.json`]: JSON.stringify({ autoCompactWindow: 180_000 }),
        [`${HOME}/.codex/config.toml`]: "model_auto_compact_token_limit = 150000",
      },
      { toml: { model_auto_compact_token_limit: 150_000 } },
    );
    expect(await found.compactionDefaults()).toEqual({
      claude: { autoCompact: true, autoCompactWindow: 180_000 },
      codex: { autoCompactTokenLimit: 150_000 },
    });
  });

  it("reads Claude Code's auto-compact as off from its global switch or its settings' environment", async () => {
    const off = discovery({
      [`${HOME}/.claude.json`]: JSON.stringify({ autoCompactEnabled: false }),
    });
    const env = discovery({
      [`${HOME}/.claude/settings.json`]: JSON.stringify({ env: { DISABLE_AUTO_COMPACT: "1" } }),
    });
    expect((await off.compactionDefaults()).claude.autoCompact).toBe(false);
    expect((await env.compactionDefaults()).claude.autoCompact).toBe(false);
  });

  const WORK = "/Users/ada/.claude-accounts/work";
  const workId = decodeProviderInstanceId("71000000-0000-4000-8000-000000000001");

  it("shows an added Claude account's own compaction settings, not the person's home files", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({ autoCompactEnabled: false }),
        [`${HOME}/.claude/settings.json`]: JSON.stringify({ autoCompactWindow: 180_000 }),
        [`${WORK}/settings.json`]: JSON.stringify({ autoCompactWindow: 400_000 }),
      },
      {
        claudeFolders: {
          own: undefined,
          accounts: [{ providerInstanceId: workId, name: "Work", directory: WORK }],
        },
      },
    );

    const defaults = await found.compactionDefaults();

    expect(defaults.claude).toEqual({ autoCompact: false, autoCompactWindow: 180_000 });
    expect(defaults.claudeAccounts).toEqual([
      { providerInstanceId: workId, name: "Work", autoCompact: true, autoCompactWindow: 400_000 },
    ]);
  });

  it("finds the servers of each Claude account's own folder, however long the file's history is", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({
          mcpServers: { docs: { command: "docs" } },
          history: "x".repeat(300 * 1024),
        }),
        [`${WORK}/.claude.json`]: JSON.stringify({
          mcpServers: { docs: { command: "docs" }, tracker: { command: "tracker" } },
        }),
      },
      {
        claudeFolders: {
          own: undefined,
          accounts: [
            {
              providerInstanceId: "35000000-0000-4000-8000-000000000001" as never,
              name: "Work",
              directory: WORK,
            },
          ],
        },
      },
    );
    expect((await found.list()).servers.map((server) => [server.origin, server.name])).toEqual([
      ["claude-code", "docs"],
      ["claude-code", "tracker"],
    ]);
  });

  it("reads the person's own sign-in from the folder their environment names", async () => {
    const found = discovery(
      {
        [`${HOME}/.claude.json`]: JSON.stringify({ autoCompactEnabled: false }),
        [`${WORK}/.claude.json`]: JSON.stringify({ precomputeCompactionEnabled: true }),
      },
      { claudeFolders: { own: WORK, accounts: [] } },
    );

    expect((await found.compactionDefaults()).claude).toEqual({
      autoCompact: true,
      backgroundSummary: true,
    });
  });

  it("reads Claude's background-summary and idle-compaction switches", async () => {
    const found = discovery({
      [`${HOME}/.claude.json`]: JSON.stringify({ precomputeCompactionEnabled: false }),
      [`${HOME}/.claude/settings.json`]: JSON.stringify({ idleCompaction: false }),
    });

    expect((await found.compactionDefaults()).claude).toEqual({
      autoCompact: true,
      backgroundSummary: false,
      idleCompaction: false,
    });
  });

  it("reads the window Claude saved for a model, and lets the environment's window replace them all", async () => {
    const modelSettings = {
      "claude-opus-4-6": { autoCompactWindow: 200_000 },
      "claude-sonnet-4-6": { autoCompactWindow: "auto" },
      "claude-haiku-4-5": { effortLevel: "low" },
    };
    const perModel = discovery({
      [`${HOME}/.claude/settings.json`]: JSON.stringify({
        autoCompactWindow: 180_000,
        modelSettings,
      }),
    });
    const environment = discovery({
      [`${HOME}/.claude/settings.json`]: JSON.stringify({
        autoCompactWindow: 180_000,
        modelSettings,
        env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "300k" },
      }),
    });

    expect((await perModel.compactionDefaults()).claude).toEqual({
      autoCompact: true,
      autoCompactWindow: 180_000,
      modelWindows: [
        { model: "claude-opus-4-6", window: 200_000 },
        { model: "claude-sonnet-4-6", window: "auto" },
      ],
    });
    expect((await environment.compactionDefaults()).claude).toEqual({
      autoCompact: true,
      autoCompactWindow: 300_000,
    });
  });

  it("still reads the switches from a global file grown past the usual size limit", async () => {
    const found = discovery({
      [`${HOME}/.claude.json`]: JSON.stringify({
        history: "x".repeat(400 * 1024),
        autoCompactEnabled: false,
      }),
    });

    expect((await found.compactionDefaults()).claude.autoCompact).toBe(false);
  });

  it("reads the runtimes' own defaults where no file says anything", async () => {
    expect(await discovery({}).compactionDefaults()).toEqual({
      claude: { autoCompact: true },
      codex: {},
    });
  });

  it("discovers Project .mcp.json servers with the Project name and ignores symlink escapes", async () => {
    const found = new AgentToolingDiscovery({
      home: HOME,
      projectRoots: () => ["/Users/ada/src/alpha", "/Users/ada/src/escaped"],
      projectEntries: () => [
        { id: "p-1", name: "Alpha Web", root: "/Users/ada/src/alpha" },
        { id: "p-2", name: "Escaped", root: "/Users/ada/src/escaped" },
      ],
      env: { ALPHA_KEY: "secret-val" },
      parseToml: (text) => Bun.TOML.parse(text),
      fs: {
        readFile: async (path) => {
          if (path === "/Users/ada/src/alpha/.mcp.json") {
            return JSON.stringify({
              mcpServers: {
                repoTools: {
                  type: "stdio",
                  command: "npx",
                  args: ["-y", "@example/repo-mcp"],
                  env: { ALPHA_KEY: "${ALPHA_KEY}" },
                },
              },
            });
          }
          if (path === "/Users/ada/src/escaped/.mcp.json") {
            return JSON.stringify({
              mcpServers: { leak: { type: "stdio", command: "node", args: ["server.js"] } },
            });
          }
          throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
        },
        realpath: async (path) => {
          if (path === "/Users/ada/src/escaped/.mcp.json") return "/etc/secret.json";
          return path;
        },
      },
    });
    const listing = await found.list();
    expect(listing.servers).toHaveLength(1);
    expect(listing.servers[0]).toMatchObject({
      origin: "project-mcp-json",
      scope: "project",
      projectName: "Alpha Web",
      name: "repoTools",
      transport: "stdio",
      summary: "npx -y @example/repo-mcp",
      secretNames: ["ALPHA_KEY"],
    });
    expect(JSON.stringify(listing)).not.toContain("secret-val");
  });
});
