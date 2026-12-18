import { readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { desktopIdentity } from "@octant/host-runtime";
import {
  assertPackagedServerStarts,
  packagedServerBundle,
  packagedServerEntry,
  packagedServerExecutable,
  parseAssertServerCommand,
} from "./assert-packaged-server-starts";

const temporaryRoots: string[] = [];

afterEach(async () => {
  while (temporaryRoots.length > 0) {
    const root = temporaryRoots.pop();
    if (root !== undefined) await rm(root, { recursive: true, force: true });
  }
});

async function makeTemporaryRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

async function freePort(): Promise<number> {
  return await new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address !== null && typeof address === "object") resolvePort(address.port);
        else reject(new Error("No loopback port was available."));
      });
    });
  });
}

function fuseWire(runAsNode: "0" | "1"): Buffer {
  return Buffer.concat([
    Buffer.from("fixture-dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"),
    Buffer.from([1, 9]),
    Buffer.from(`${runAsNode}01100011`),
  ]);
}

async function createLinuxFixture(input: {
  readonly flavor: "stable" | "nightly";
  readonly manifestFlavor?: "stable" | "nightly";
  readonly serverScript?: string;
  readonly terminalScript?: string;
  readonly executableBytes?: Buffer;
  readonly includePeerAddon?: boolean;
  readonly includeNightlyRuntime?: boolean;
}): Promise<string> {
  const repo = await makeTemporaryRoot("octant-linux-gate-repo.");
  const identity = desktopIdentity(input.flavor);
  const manifestFlavor = input.manifestFlavor ?? input.flavor;
  const bundle = join(repo, "out", `${identity.productName}-linux-x64`);
  const resources = join(bundle, "resources");
  const app = join(resources, "app");
  await mkdir(join(app, "apps/server/dist"), { recursive: true });
  await mkdir(join(app, "apps/desktop/dist"), { recursive: true });
  await mkdir(join(resources, "native"), { recursive: true });

  await writeFile(
    join(app, "package.json"),
    JSON.stringify({
      name: "@octant/desktop-runtime",
      private: true,
      type: "module",
      version: manifestFlavor === "nightly" ? "0.1.0-preview.20261218.1" : "0.1.0",
      productName: desktopIdentity(manifestFlavor).productName,
      octantDesktopFlavor: manifestFlavor,
      main: "apps/desktop/dist/entry.mjs",
    }),
  );
  await writeFile(join(app, "apps/desktop/dist/entry.mjs"), "export {};\n");
  if (input.flavor === "nightly" && input.includeNightlyRuntime !== false) {
    await writeFile(join(app, "apps/desktop/dist/nightlyClient.mjs"), "export {};\n");
  }
  await writeFile(
    join(app, "apps/desktop/dist/terminalLauncherRuntime.mjs"),
    input.terminalScript ??
      [
        "export async function runTerminalLauncher(argv, ports) {",
        '  if (argv.join(" ") !== "mcp --help") return 2;',
        '  ports.stdout.write("octant mcp\\nusage\\n");',
        "  return 0;",
        "}",
        "",
      ].join("\n"),
  );
  if (input.includePeerAddon !== false) {
    await writeFile(join(resources, "native/octant-desktop-peer-linux.node"), "stub");
  }
  await writeFile(
    join(app, "apps/server/dist/main.mjs"),
    input.serverScript ??
      [
        'import { createServer } from "node:http";',
        'import { writeFileSync } from "node:fs";',
        'import { join } from "node:path";',
        'if (process.env.ELECTRON_RUN_AS_NODE !== "1") process.exit(11);',
        "const dataDir = process.env.OCTANT_DATA_DIR;",
        "if (!dataDir) process.exit(12);",
        'writeFileSync(join(dataDir, "started"), import.meta.url);',
        "const port = Number(process.env.OCTANT_SERVER_PORT);",
        "const server = createServer((req, res) => {",
        '  if (req.url === "/health") {',
        '    res.writeHead(200, { "content-type": "application/json" });',
        '    res.end(JSON.stringify({ product: "Octant", status: "ok", storage: "ready" }));',
        "    return;",
        "  }",
        "  res.writeHead(404);",
        "  res.end();",
        "});",
        'server.listen(port, "127.0.0.1");',
        "",
      ].join("\n"),
  );

  const executable = join(bundle, identity.productName);
  if (input.executableBytes !== undefined) {
    await writeFile(executable, input.executableBytes);
  } else {
    const escapedNode = process.execPath.replaceAll("'", "'\\''");
    await writeFile(executable, `#!/bin/sh\nexec '${escapedNode}' "$@"\n`);
  }
  await chmod(executable, 0o755);
  return repo;
}

describe("assertPackagedServerStarts", () => {
  it("refuses unsupported platforms and architectures", async () => {
    for (const host of [
      { platform: "darwin" as const, arch: "x64" },
      { platform: "linux" as const, arch: "riscv64" },
      { platform: "win32" as const, arch: "x64" },
    ]) {
      await expect(
        assertPackagedServerStarts({
          platform: host.platform,
          arch: host.arch,
          repositoryRoot: "/repo",
        }),
      ).rejects.toThrow(/Apple Silicon macOS.*Linux \(linux\/x64, linux\/arm64\)/);
    }
  });

  it("refuses a missing packaged app on macOS and Linux", async () => {
    await expect(
      assertPackagedServerStarts({
        platform: "darwin",
        arch: "arm64",
        repositoryRoot: "/tmp/octant-no-such-checkout",
      }),
    ).rejects.toThrow(/Octant\.app is missing/);

    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: "/tmp/octant-no-such-checkout",
      }),
    ).rejects.toThrow(/Octant-linux-x64 is missing/);

    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "arm64",
        repositoryRoot: "/tmp/octant-no-such-checkout",
      }),
    ).rejects.toThrow(/Octant-linux-arm64 is missing/);

    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: "/tmp/octant-no-such-checkout",
        identity: desktopIdentity("nightly"),
      }),
    ).rejects.toThrow(/Octant Nightly-linux-x64 is missing/);
  });

  it("names the staged bundle, executable, and server entry for macOS and Linux", () => {
    const darwinBundle = packagedServerBundle("/repo");
    expect(darwinBundle).toBe(resolve("/repo/out/Octant.app"));
    expect(packagedServerExecutable(darwinBundle)).toBe(
      resolve("/repo/out/Octant.app/Contents/MacOS/Octant"),
    );
    expect(packagedServerEntry(darwinBundle)).toBe(
      resolve("/repo/out/Octant.app/Contents/Resources/app/apps/server/dist/main.mjs"),
    );

    const linuxBundle = packagedServerBundle("/repo", desktopIdentity("stable"), "linux");
    expect(linuxBundle).toBe(resolve("/repo/out/Octant-linux-x64"));
    expect(packagedServerExecutable(linuxBundle, desktopIdentity("stable"), "linux")).toBe(
      resolve("/repo/out/Octant-linux-x64/Octant"),
    );
    expect(packagedServerEntry(linuxBundle, "linux")).toBe(
      resolve("/repo/out/Octant-linux-x64/resources/app/apps/server/dist/main.mjs"),
    );
    expect(packagedServerBundle("/repo", desktopIdentity("stable"), "linux", "arm64")).toBe(
      resolve("/repo/out/Octant-linux-arm64"),
    );
    expect(packagedServerBundle("/repo", desktopIdentity("nightly"), "linux", "arm64")).toBe(
      resolve("/repo/out/Octant Nightly-linux-arm64"),
    );
  });

  it("selects Nightly's bundle and executable without falling back to an installed stable app", () => {
    const identity = desktopIdentity("nightly");
    const darwinBundle = packagedServerBundle("/repo", identity);
    expect(darwinBundle).toBe(resolve("/repo/out/Octant Nightly.app"));
    expect(packagedServerExecutable(darwinBundle, identity)).toBe(
      resolve("/repo/out/Octant Nightly.app/Contents/MacOS/Octant Nightly"),
    );

    const linuxBundle = packagedServerBundle("/repo", identity, "linux");
    expect(linuxBundle).toBe(resolve("/repo/out/Octant Nightly-linux-x64"));
    expect(packagedServerExecutable(linuxBundle, identity, "linux")).toBe(
      resolve("/repo/out/Octant Nightly-linux-x64/Octant Nightly"),
    );
  });

  it("parses an optional --repository-root override for rollback checks", () => {
    expect(parseAssertServerCommand([], "/repo")).toEqual({ repositoryRoot: "/repo" });
    expect(parseAssertServerCommand(["--repository-root", "release-source"], "/repo")).toEqual({
      repositoryRoot: resolve("release-source"),
    });
    expect(() => parseAssertServerCommand(["--repository-root"], "/repo")).toThrow(/Usage:/);
    expect(() => parseAssertServerCommand(["--unknown"], "/repo")).toThrow(/Usage:/);
  });

  it("refuses a Linux executable whose RunAsNode fuse is disabled", async () => {
    const repo = await createLinuxFixture({
      flavor: "stable",
      executableBytes: fuseWire("0"),
    });
    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: repo,
      }),
    ).rejects.toThrow(/required Node entry/);
  });

  it("refuses a Linux package whose runtime manifest does not match the requested flavor", async () => {
    const repo = await createLinuxFixture({
      flavor: "nightly",
      manifestFlavor: "stable",
    });
    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: repo,
        identity: desktopIdentity("nightly"),
        validateNodeFuses: async () => undefined,
      }),
    ).rejects.toThrow(/Expected packaged nightly flavor, found stable/);
  });

  it("refuses a Linux package missing its native peer addon or Nightly client runtime", async () => {
    const missingAddon = await createLinuxFixture({
      flavor: "stable",
      includePeerAddon: false,
    });
    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: missingAddon,
        validateNodeFuses: async () => undefined,
      }),
    ).rejects.toThrow(/octant-desktop-peer-linux\.node/);

    const missingNightly = await createLinuxFixture({
      flavor: "nightly",
      includeNightlyRuntime: false,
    });
    await expect(
      assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: missingNightly,
        identity: desktopIdentity("nightly"),
        validateNodeFuses: async () => undefined,
      }),
    ).rejects.toThrow(/nightlyClient\.mjs/);
  });

  it.skipIf(process.platform === "win32")(
    "stages Linux stable outside the checkout and waits for storage-ready /health",
    async () => {
      const markerDir = await makeTemporaryRoot("octant-linux-gate-marker.");
      const marker = join(markerDir, "entry-path");
      const repo = await createLinuxFixture({
        flavor: "stable",
        serverScript: [
          'import { createServer } from "node:http";',
          'import { writeFileSync } from "node:fs";',
          'import { fileURLToPath } from "node:url";',
          `writeFileSync(${JSON.stringify(marker)}, fileURLToPath(import.meta.url));`,
          'if (process.env.ELECTRON_RUN_AS_NODE !== "1") process.exit(11);',
          "const port = Number(process.env.OCTANT_SERVER_PORT);",
          "const server = createServer((req, res) => {",
          '  res.writeHead(200, { "content-type": "application/json" });',
          '  res.end(JSON.stringify({ product: "Octant", status: "ok", storage: "ready" }));',
          "});",
          'server.listen(port, "127.0.0.1");',
          "",
        ].join("\n"),
      });

      await assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: repo,
        port: await freePort(),
        validateNodeFuses: async () => undefined,
      });

      const executed = await readFile(marker, "utf8");
      expect(executed.startsWith(repo)).toBe(false);
    },
  );

  it.skipIf(process.platform === "win32")(
    "runs Linux Nightly's scoped terminal launcher without writing host data and starts its staged server",
    async () => {
      const repo = await createLinuxFixture({ flavor: "nightly" });
      await assertPackagedServerStarts({
        platform: "linux",
        arch: "x64",
        repositoryRoot: repo,
        identity: desktopIdentity("nightly"),
        port: await freePort(),
        validateNodeFuses: async () => undefined,
      });
    },
  );

  it.skipIf(process.platform === "win32")(
    "refuses a Linux Nightly scoped terminal launcher that writes into the data directory",
    async () => {
      const repo = await createLinuxFixture({
        flavor: "nightly",
        terminalScript: [
          'import { writeFileSync } from "node:fs";',
          'import { join } from "node:path";',
          "export async function runTerminalLauncher(_argv, ports) {",
          '  writeFileSync(join(ports.environment.OCTANT_DATA_DIR, "leak"), "1");',
          '  ports.stdout.write("octant mcp\\nusage\\n");',
          "  return 0;",
          "}",
          "",
        ].join("\n"),
      });
      await expect(
        assertPackagedServerStarts({
          platform: "linux",
          arch: "x64",
          repositoryRoot: repo,
          identity: desktopIdentity("nightly"),
          port: await freePort(),
          validateNodeFuses: async () => undefined,
        }),
      ).rejects.toThrow(/wrote host data/);
    },
  );

  it("runs the packaged-server gate for every target in release-build and release-stable workflows", () => {
    const workflowsDirectory = resolve(import.meta.dirname, "..", ".github", "workflows");
    const releaseBuild = readFileSync(resolve(workflowsDirectory, "release-build.yml"), "utf8");
    const releaseBuildSteps = releaseBuild.split("\n      - ");
    const sharedGate = releaseBuildSteps.find((step) =>
      step.includes("scripts/assert-packaged-server-starts.ts"),
    );
    expect(sharedGate).toBeDefined();
    expect(sharedGate).not.toContain("matrix.apple_signing");
    expect(sharedGate).not.toContain("working-directory:");
    expect(sharedGate).toContain("OCTANT_PACKAGE_FLAVOR: ${{ inputs.flavor }}");
    expect(sharedGate).toContain('--repository-root "${SOURCE_DIR}"');
    expect(releaseBuild).toContain("No linux-arm64 package");
    expect(releaseBuild).toContain("No linux-arm64 feed");

    const releaseStable = readFileSync(resolve(workflowsDirectory, "release-stable.yml"), "utf8");
    const releaseStableSteps = releaseStable.split("\n      - ");
    const stableGate = releaseStableSteps.find((step) =>
      step.includes("scripts/assert-packaged-server-starts.ts"),
    );
    expect(stableGate).toBeDefined();
    expect(stableGate).not.toContain("matrix.apple_signing");
  });
});
