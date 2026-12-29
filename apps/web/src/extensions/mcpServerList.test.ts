import type {
  DiscoveredMcpServer,
  ExtensionSnapshot,
  McpServerConnection,
} from "@octant/contracts/extension-rpc";
import { describe, expect, it } from "vitest";
import {
  mcpServerList,
  problemSentences,
  providersRunningAsThemselves,
  serverSummary,
} from "./mcpServerList";

type Package = ExtensionSnapshot["packages"][number];

let next = 0;
const id = () => `15000000-0000-4000-8000-${String((next += 1)).padStart(12, "0")}`;

function pkg(
  name: string,
  options: {
    readonly trusted?: boolean;
    readonly plugin?: boolean;
    readonly bundled?: boolean;
    readonly kind?: string;
    readonly servers?: ReadonlyArray<{ readonly name: string; readonly desired: boolean }>;
    readonly blocked?: string;
    readonly failedStart?: string;
  } = {},
): Package {
  const activation = {
    installed: true,
    trusted: options.trusted ?? true,
    pluginDesired: options.plugin ?? true,
  };
  return {
    extensionId: id(),
    packageId: id(),
    slug: name.toLowerCase(),
    displayName: name,
    version: "1.0.0",
    addedInSettings: true,
    source: { kind: options.bundled === true ? "bundled" : "user-added", sourceRef: "x" },
    activation,
    components: (options.servers ?? [{ name, desired: true }]).map((server) => ({
      component: {
        id: server.name.toLowerCase(),
        kind: options.kind ?? "mcp-server",
        displayName: server.name,
        declaredCapabilities: [],
      },
      activation: { ...activation, componentDesired: server.desired },
      effectiveState:
        options.blocked === undefined
          ? { kind: "effective" }
          : { kind: "blocked", reason: options.blocked },
    })),
    ...(options.failedStart === undefined ? {} : { failedStart: options.failedStart }),
    diagnostics: [],
  } as never;
}

function connection(
  from: Package,
  state: McpServerConnection["state"],
  extra: Partial<McpServerConnection> = {},
): McpServerConnection {
  return {
    extensionId: from.extensionId,
    packageId: from.packageId,
    componentId: from.components[0]?.component.id,
    packageName: from.displayName,
    serverName: from.displayName,
    transport: "stdio",
    state,
    ...extra,
  } as never;
}

function found(name: string, extra: Partial<DiscoveredMcpServer> = {}): DiscoveredMcpServer {
  return {
    id: `claude-${name}`,
    origin: "claude-code",
    scope: "user",
    name,
    transport: "stdio",
    summary: `run-${name}`,
    needsValues: [],
    unsupportedPlaceholders: [],
    secretNames: [],
    alsoFound: [],
    ...extra,
  } as never;
}

const empty = {
  packages: [],
  connections: [],
  found: [],
  ownProviders: [],
  scanned: true,
} as const;

describe("the list of MCP servers", () => {
  it("puts what needs a person first, then what is on, then what is off, and counts them", () => {
    const docs = pkg("Docs");
    const mail = pkg("Mail");
    const notes = pkg("Notes");
    const old = pkg("Old", { plugin: false });
    const list = mcpServerList({
      ...empty,
      packages: [notes, old, docs, mail, pkg("Browser", { bundled: true })],
      connections: [
        connection(docs, "connected"),
        connection(mail, "needs-sign-in", { reason: "The sign-in expired." }),
        connection(notes, "connected"),
        connection(old, "off"),
      ],
    });
    expect(list.on.map((server) => [server.name, server.state, server.reason])).toEqual([
      ["Mail", "needs-sign-in", "The sign-in expired."],
      ["Docs", "connected", undefined],
      ["Notes", "connected", undefined],
    ]);
    expect(list.off.map((server) => server.name)).toEqual(["Old"]);
    expect(serverSummary(list)).toBe("2 connected, 1 needs sign-in, 1 off");
  });

  it("shows an untrusted server as off, whatever was asked for it", () => {
    const list = mcpServerList({ ...empty, packages: [pkg("Docs", { trusted: false })] });
    expect(list.on).toEqual([]);
    expect(list.off[0]).toMatchObject({
      on: false,
      reason: "Not trusted yet. Turning it on asks you first.",
    });
    expect(list.off[0]?.held).toBeUndefined();
  });

  it("holds the switch of an off server that could not run, and says why", () => {
    const list = mcpServerList({
      ...empty,
      packages: [pkg("Docs", { plugin: false, blocked: "quarantined" })],
    });
    expect(list.off[0]?.held).toBe(
      "Octant is holding it back after a problem. Remove it and add it again.",
    );
  });

  it("lets a server that only failed to start be switched on again", () => {
    const list = mcpServerList({
      ...empty,
      packages: [
        pkg("Docs", { plugin: false, blocked: "broken", failedStart: "ended" }),
        pkg("Mail", { blocked: "quarantined", failedStart: "timed-out" }),
      ],
    });
    expect(list.off[0]?.held).toBeUndefined();
    expect(list.on[0]).toMatchObject({ state: "failed", reason: "It took too long to start." });
  });

  it("gives each server of a package its own row and its own state", () => {
    const list = mcpServerList({
      ...empty,
      packages: [
        pkg("Office", {
          servers: [
            { name: "Files", desired: true },
            { name: "Print", desired: false },
          ],
        }),
      ],
    });
    expect(list.on.map((server) => server.name)).toEqual(["Files"]);
    expect(list.off.map((server) => server.name)).toEqual(["Print"]);
  });

  it("lists a package of a retired kind only so it can be removed", () => {
    const list = mcpServerList({
      ...empty,
      packages: [pkg("Driver", { kind: "provider-driver" })],
    });
    expect(list.off[0]).toMatchObject({ reason: "No longer supported. You can remove it." });
    expect(list.off[0]?.held).toBeDefined();
  });

  it("offers a found server once, and not when the same one is installed", () => {
    const docs = pkg("docs");
    const list = mcpServerList({
      ...empty,
      packages: [docs],
      connections: [connection(docs, "ready", { summary: "run-docs" })],
      found: [found("docs"), found("search")],
    });
    expect(list.found.map((server) => server.name)).toEqual(["search"]);
  });

  it("lists a program's own servers apart, on unless the person turned them off for Octant", () => {
    const list = mcpServerList({
      ...empty,
      found: [
        found("shared", { alsoFound: [{ origin: "codex", scope: "user" }] as never }),
        found("tests"),
        found("web", { origin: "gemini" as never }),
      ],
      ownProviders: ["claude", "codex"],
      serversOff: [
        { provider: "claude", serverName: "shared" },
        { provider: "claude", serverName: "tests" },
        { provider: "codex", serverName: "gone" },
      ] as never,
    });
    expect(list.own.map((server) => [server.name, server.providers, server.on])).toEqual([
      ["gone", ["codex"], false],
      // Codex still starts it, so it is not off everywhere.
      ["shared", ["claude", "codex"], true],
      ["tests", ["claude"], false],
    ]);
    expect(list.found.map((server) => server.name)).toEqual(["web"]);
  });

  it("lists a Project's .mcp.json server under Claude Code, which starts it in that Project", () => {
    const own = (servers: ReadonlyArray<DiscoveredMcpServer>) =>
      mcpServerList({ ...empty, found: servers, ownProviders: ["claude"], serversOff: [] }).own.map(
        (server) => [server.name, server.project, server.switchable],
      );
    const inProject = {
      origin: "project-mcp-json" as const,
      scope: "project" as const,
      projectName: "harbor",
    };
    expect(own([found("db", inProject)])).toEqual([["db", { name: "harbor" }, ["claude"]]]);
    // The same server in the person's own file starts in every thread.
    expect(
      own([found("db", { ...inProject, alsoFound: [{ origin: "claude-code", scope: "user" }] })]),
    ).toEqual([["db", undefined, ["claude"]]]);
    // Where Claude Code does not run as itself nothing starts it, so it is only found.
    const list = mcpServerList({ ...empty, found: [found("db", inProject)] });
    expect([list.own.length, list.found.length]).toEqual([0, 1]);
  });

  it("knows when Octant has a program's own server too", () => {
    const docs = pkg("docs");
    const list = mcpServerList({
      ...empty,
      packages: [docs],
      connections: [connection(docs, "ready", { summary: "run-docs" })],
      found: [found("docs"), found("tests")],
      ownProviders: ["claude"],
    });
    expect(list.own.map((server) => [server.name, server.inOctant])).toEqual([
      ["docs", true],
      ["tests", false],
    ]);
  });

  it("says a server is gone from a program's files only when those files were read", () => {
    const gone = (extra: Partial<Parameters<typeof mcpServerList>[0]>) =>
      mcpServerList({
        ...empty,
        ownProviders: ["claude"],
        serversOff: [{ provider: "claude", serverName: "docs" }] as never,
        ...extra,
      }).own.map((server) => server.gone);
    expect(gone({})).toEqual([true]);
    expect(gone({ scanned: false })).toEqual([false]);
    expect(gone({ unread: [{ origin: "claude-code", file: "~/.claude.json" }] })).toEqual([false]);
    expect(gone({ unread: [{ origin: "codex", file: "~/.codex/config.toml" }] })).toEqual([true]);
    // The program does not run as itself, so there is nothing to keep off.
    expect(gone({ ownProviders: [] })).toEqual([]);
  });

  it("offers no switch for a program's server that the host cannot leave out", () => {
    const own = (extra: Parameters<typeof mcpServerList>[0]) =>
      mcpServerList(extra).own.map((server) => [server.on, server.switchable]);
    const input = { ...empty, found: [found("tests")], ownProviders: ["claude"] as const };
    expect(own(input)).toEqual([[true, []]]);
    expect(own({ ...input, found: [found("a server__x")], serversOff: [] })).toEqual([[true, []]]);
    expect(
      own({
        ...input,
        found: [found("tests", { origin: "opencode" as never })],
        ownProviders: ["opencode"],
        serversOff: [],
      }),
    ).toEqual([[true, []]]);
  });

  it("counts a program only where an enabled account runs as itself", () => {
    expect(
      providersRunningAsThemselves([
        { driverKind: "claude", enabled: true, nativeSetup: false },
        { driverKind: "claude", enabled: false },
        { driverKind: "codex", enabled: true },
        { driverKind: "gemini", enabled: true },
      ]),
    ).toEqual(["codex"]);
  });

  it("says a recorded problem in plain words and leaves out one that asks nothing", () => {
    const recorded = "Extension runtime lifecycle evidence was recorded.";
    expect(
      problemSentences([
        { code: "runtime-startup-failed", message: recorded },
        { code: "runtime-restart-reconciled", message: recorded },
        { code: "something-new", message: "A newer host said this." },
      ] as never),
    ).toEqual(["It could not start.", "A newer host said this."]);
  });
});
