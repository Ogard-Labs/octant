import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectExtensionPackage } from "./packageInspector";
import { afterEach, describe, expect, it } from "vitest";
import { normalizeAgentPluginPackage } from "./agentPluginIngestion";
import { LocalPluginFolderRegistry } from "./localPluginFolderRegistry";
import { trustedHostStdioLaunchAllowed } from "./trustedHostStdioLaunch";
import { UserAddedMcpServerStore } from "./userAddedMcpServers";

type Launch = Parameters<typeof trustedHostStdioLaunchAllowed>[0]["launch"];

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function installedServer(options: { readonly allowNetwork?: true } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "octant-stdio-launch-"));
  directories.push(directory);
  const registry = new LocalPluginFolderRegistry({ sourceKind: "user-added" });
  const servers = new UserAddedMcpServerStore({
    directory: join(directory, "user-added"),
    registry,
    uuid: () => "00000000-0000-4000-8000-000000000001",
  });
  const { source } = await servers.add({
    name: "Local tools",
    server: { type: "stdio", command: "npx", args: ["local-tools"], env: [], ...options },
  });
  const registered = registry.get(source.sourceRef);
  if (registered === undefined) throw new Error("Expected the registered folder.");
  const { manifest } = inspectExtensionPackage(
    normalizeAgentPluginPackage(registered.packageInput),
  );
  const pkg = {
    extensionId: "extension-1",
    packageId: "package-1",
    version: "1.0.0",
    digest: "digest-1",
    source: manifest.source,
  } as never as Parameters<typeof trustedHostStdioLaunchAllowed>[0]["packages"][number];
  const launch = (sandbox: {
    readonly threadId?: string | null;
    readonly allowNetwork?: boolean;
  }): Launch => ({
    extensionId: "extension-1",
    packageId: "package-1",
    componentId: "server",
    version: "1.0.0",
    digest: "digest-1",
    entryPoint: "mcp.json",
    command: "npx",
    cwd: directory,
    sandbox: {
      kind: "trusted-host-stdio",
      scope: { threadId: sandbox.threadId ?? null },
      allowNetwork: sandbox.allowNetwork ?? false,
      hostPath: "/usr/bin",
    } as never,
  });
  return { servers, pkg, launch };
}

describe("trustedHostStdioLaunchAllowed", () => {
  it("starts a command the person added, though its installed source reads plugin-package", async () => {
    const { servers, pkg, launch } = await installedServer();
    expect(pkg.source.kind).toBe("plugin-package");
    expect(
      trustedHostStdioLaunchAllowed({
        launch: launch({ threadId: "thread-1" }),
        packages: [pkg],
        strict: () => false,
        servers,
      }),
    ).toBe(true);
  });

  it("refuses under Strict, asked for the thread the server starts in", async () => {
    const { servers, pkg, launch } = await installedServer();
    const asked: Array<string | null> = [];
    const strict = (threadId: string | null) => {
      asked.push(threadId);
      return true;
    };
    for (const threadId of ["thread-1", null])
      expect(
        trustedHostStdioLaunchAllowed({
          launch: launch({ threadId }),
          packages: [pkg],
          strict,
          servers,
        }),
      ).toBe(false);
    expect(asked).toEqual(["thread-1", null]);
  });

  it("refuses a package this host did not write, whatever source it names", async () => {
    const { servers, pkg, launch } = await installedServer();
    for (const kind of ["plugin-package", "user-added"])
      expect(
        trustedHostStdioLaunchAllowed({
          launch: launch({}),
          packages: [{ ...pkg, source: { kind, sourceRef: "someone-elses-server" } as never }],
          strict: () => false,
          servers,
        }),
      ).toBe(false);
  });

  it("refuses another digest than the installed one", async () => {
    const { servers, pkg, launch } = await installedServer();
    expect(
      trustedHostStdioLaunchAllowed({
        launch: { ...launch({}), digest: "digest-2" },
        packages: [pkg],
        strict: () => false,
        servers,
      }),
    ).toBe(false);
  });

  it("gives the network only to a server the person opened it for", async () => {
    const closed = await installedServer();
    const open = await installedServer({ allowNetwork: true });
    for (const [server, allowed] of [
      [closed, false],
      [open, true],
    ] as const)
      expect(
        trustedHostStdioLaunchAllowed({
          launch: server.launch({ allowNetwork: true }),
          packages: [server.pkg],
          strict: () => false,
          servers: server.servers,
        }),
      ).toBe(allowed);
  });
});
