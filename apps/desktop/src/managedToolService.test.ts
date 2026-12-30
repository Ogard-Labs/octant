import { execFile as execFileCallback, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as updateModule from "./managedToolUpdates";
import { createManagedToolService } from "./managedToolService";
import {
  BUNDLED_MANAGED_TOOL_RELEASES,
  MANAGED_TOOLS,
  platformPackageName,
  type ManagedToolDescriptor,
} from "./managedToolRelease";

const execFile = promisify(execFileCallback);

async function makePackageTarball(
  name: string,
  version: string,
  files: Record<string, string>,
): Promise<Uint8Array> {
  const root = await mkdtemp(join(tmpdir(), `octant-tool-pkg-${name}-`));
  try {
    const packageDirectory = join(root, "package");
    for (const [relative, contents] of Object.entries(files)) {
      const target = join(packageDirectory, relative);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, contents);
    }
    const tarball = join(root, `${name}.tgz`);
    await execFile("tar", ["-czf", tarball, "-C", packageDirectory, "."]);
    const { stdout } = await execFile("base64", ["-i", tarball]);
    return new Uint8Array(Buffer.from(stdout.toString(), "base64"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function sha512Integrity(bytes: Uint8Array): string {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

function latestDocument(
  name: string,
  version: string,
  tarballBytes: Uint8Array,
  url: string,
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      name,
      "dist-tags": { latest: version },
      versions: {
        [version]: {
          name,
          version,
          dist: { tarball: url, integrity: sha512Integrity(tarballBytes) },
        },
      },
    }),
  );
}

const platformTools = MANAGED_TOOLS.filter((descriptor) =>
  descriptor.platforms.includes(process.platform),
);

/** serve-sim is judged by its help text, and a busy computer may take seconds to start a process. */
const HELP_ANSWER_MS = platformTools[0]?.tool === "serve-sim" ? 20_000 : 250;

describe("managed tool service", () => {
  let directory: string;
  let bundledDirectory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "octant-managed-tools-data-"));
    bundledDirectory = await mkdtemp(join(tmpdir(), "octant-managed-tools-bundled-"));
    for (const descriptor of platformTools) {
      if (descriptor.shipInApp === false) continue;
      const tool = join(bundledDirectory, descriptor.tool);
      await mkdir(dirname(join(tool, descriptor.entrypoint)), { recursive: true });
      await writeFile(join(tool, descriptor.entrypoint), "process.exit(0);\n");
    }
  });

  async function seedInstalledRelease(descriptor: ManagedToolDescriptor, version: string) {
    const toolRoot = join(directory, "managed-tools", descriptor.tool);
    const releaseDirectory = join(toolRoot, version);
    const entrypoint = join(releaseDirectory, descriptor.entrypoint);
    const name =
      platformPackageName(descriptor, process.platform, process.arch) ?? descriptor.packageName;
    await mkdir(dirname(entrypoint), { recursive: true });
    await writeFile(join(releaseDirectory, "package.json"), JSON.stringify({ name, version }));
    await writeFile(entrypoint, "process.exit(0);\n");
    await chmod(entrypoint, 0o755);
    await writeFile(join(toolRoot, "current.json"), JSON.stringify({ version }));
    return entrypoint;
  }

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
    await rm(bundledDirectory, { recursive: true, force: true });
  });

  function makeService(
    fetchBytes?: (url: string, signal: AbortSignal) => Promise<Uint8Array>,
    smokeTimeoutMs = 250,
  ) {
    return createManagedToolService({
      bundledToolsDirectory: bundledDirectory,
      dataDirectory: directory,
      execPath: process.execPath,
      smokeTimeoutMs,
      confineDeviceTool: (input) => ({
        command: input.runtime,
        args: [input.entrypoint, ...input.args],
        env: input.environment,
      }),
      ...(fetchBytes === undefined ? {} : { fetchBytes }),
    });
  }

  it("closes every updater once when one updater rejects", async () => {
    const create = updateModule.createManagedToolUpdates;
    const closes: Array<ReturnType<typeof vi.fn>> = [];
    const spy = vi.spyOn(updateModule, "createManagedToolUpdates").mockImplementation((options) => {
      const updates = create(options);
      const actualClose = updates.close;
      const first = closes.length === 0;
      const close = vi.fn(async () => {
        await actualClose();
        if (first) throw new Error("private updater failure");
      });
      closes.push(close);
      return { ...updates, close };
    });
    try {
      const service = makeService();
      const completion = service.close();
      await expect(completion).rejects.toThrow();
      expect(closes.length).toBeGreaterThan(1);
      for (const close of closes) expect(close).toHaveBeenCalledOnce();
      expect(service.close()).toBe(completion);
    } finally {
      spy.mockRestore();
    }
  });

  it("reports bundled tools as available and leaves OpenCode for an explicit download", async () => {
    const service = makeService();
    try {
      const status = await service.status();
      expect(status.supported).toBe(true);
      // npm verifies integrity, not a publisher, so a new release waits for a person.
      expect(status.automaticUpdates).toBe(false);
      expect(status.tools.map((tool) => tool.tool)).toEqual(
        platformTools.map((descriptor) => descriptor.tool),
      );
      for (const tool of status.tools) {
        const bundled = tool.tool !== "opencode";
        expect(tool.available).toBe(bundled);
        expect(tool.installed).toBe(false);
        expect(tool.channel).toBe("npm");
        expect(tool.version).toBe(
          bundled
            ? BUNDLED_MANAGED_TOOL_RELEASES.find(
                (release) => release.packageName === tool.packageName,
              )?.version
            : "0.0.0",
        );
      }
    } finally {
      await service.close();
    }
  });

  it("kills a tool process that is still launching when the app has to end", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const service = makeService();
    // A launch that has not yet printed its endpoint, as a serve-avd start waiting out its readiness window.
    const launching = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      stdio: "ignore",
    });
    const finished = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    try {
      service.trackProcess(descriptor.tool, launching);
      service.trackProcess(descriptor.tool, finished);
      await new Promise((resolve) => finished.once("exit", resolve));
      const exited = new Promise<NodeJS.Signals | null>((resolve) =>
        launching.once("exit", (_code, signal) => resolve(signal)),
      );

      service.terminateTrackedProcesses();

      await expect(exited).resolves.toBe("SIGKILL");
    } finally {
      launching.kill("SIGKILL");
      await service.close();
    }
  });

  it("launches a tool under the desktop runtime, never a system node", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const service = makeService();
    try {
      const spec = await service.launchSpec(descriptor.tool, ["--help"]);
      expect(spec).toBeDefined();
      expect(spec?.command).toBe(process.execPath);
      expect(spec?.args[0]).toBe(join(bundledDirectory, descriptor.tool, descriptor.entrypoint));
      expect(spec?.args[1]).toBe("--help");
      expect(spec?.env.ELECTRON_RUN_AS_NODE).toBe("1");
      expect(await service.launchSpec("not-a-managed-tool", [])).toBeUndefined();
    } finally {
      await service.close();
    }
  });

  it("launches a tool without the desktop's provider keys or tokens", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const previous = process.env.OCTANT_TEST_PROVIDER_API_KEY;
    process.env.OCTANT_TEST_PROVIDER_API_KEY = "sk-test-not-for-tools";
    const service = makeService();
    try {
      const spec = await service.launchSpec(descriptor.tool, []);
      expect(spec?.env.OCTANT_TEST_PROVIDER_API_KEY).toBeUndefined();
      expect(spec?.env.PATH).toBe(process.env.PATH);
      expect(spec?.env.HOME).toBe(process.env.HOME);
    } finally {
      await service.close();
      if (previous === undefined) delete process.env.OCTANT_TEST_PROVIDER_API_KEY;
      else process.env.OCTANT_TEST_PROVIDER_API_KEY = previous;
    }
  });

  it("prepares the selected Android SDK before confinement and refuses an unsafe installed stream", async () => {
    const prepare = vi.fn<
      NonNullable<Parameters<typeof createManagedToolService>[0]["confineDeviceTool"]>
    >(() => undefined);
    const service = createManagedToolService({
      bundledToolsDirectory: bundledDirectory,
      dataDirectory: directory,
      execPath: process.execPath,
      confineDeviceTool: prepare,
    });
    let stateDirectory: string | undefined;
    try {
      expect(
        await service.launchSpec("serve-avd", ["emulator-5554"], "/selected/android-sdk"),
      ).toBeUndefined();
      expect(prepare).toHaveBeenCalledWith(
        expect.objectContaining({
          tool: "serve-avd",
          environment: expect.objectContaining({
            ANDROID_HOME: "/selected/android-sdk",
            ANDROID_SDK_ROOT: "/selected/android-sdk",
          }),
        }),
      );
      stateDirectory = prepare.mock.calls[0]?.[0].stateDirectory;
      expect(existsSync(stateDirectory ?? "")).toBe(true);
      expect(
        (await service.status()).tools.find((tool) => tool.tool === "serve-avd")?.message,
      ).toMatch(/Cannot start.*safely/);
    } finally {
      await service.close();
    }
    expect(existsSync(stateDirectory ?? "")).toBe(false);
  });

  it("remembers the update preference across restarts", async () => {
    let service = makeService();
    try {
      await service.configure({ automaticUpdates: true });
    } finally {
      await service.close();
    }
    service = makeService();
    try {
      const status = await service.status();
      expect(status.automaticUpdates).toBe(true);
    } finally {
      await service.close();
    }
  });

  it("stages and installs a verified registry update", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const nextVersion = "99.0.1";
    const files: Record<string, string> = {
      "package.json": JSON.stringify({
        name: descriptor.packageName,
        version: nextVersion,
        bin: { [descriptor.tool]: descriptor.entrypoint },
      }),
      [descriptor.entrypoint]:
        descriptor.tool === "serve-sim"
          ? 'process.exit(process.argv[2] === "--help" ? 0 : 1);\n'
          : "setInterval(() => {}, 1000);\n",
    };
    const tarball = await makePackageTarball(descriptor.packageName, nextVersion, files);
    const tarballUrl = `https://registry.npmjs.org/${descriptor.packageName}/-/${descriptor.packageName}-${nextVersion}.tgz`;
    const document = latestDocument(descriptor.packageName, nextVersion, tarball, tarballUrl);
    const service = makeService(async (url: string) => {
      if (url === `https://registry.npmjs.org/${descriptor.packageName}`) return document;
      if (url === tarballUrl) return tarball;
      throw new Error(`unexpected fetch ${url}`);
    }, HELP_ANSWER_MS);
    try {
      const status = await service.checkUpdates();
      const tool = status.tools.find((entry) => entry.tool === descriptor.tool);
      expect(tool?.installed).toBe(true);
      expect(tool?.version).toBe(nextVersion);
      expect(tool?.update).toBe("current");
      const spec = await service.launchSpec(descriptor.tool, []);
      expect(spec?.args[0]).toBe(
        join(directory, "managed-tools", descriptor.tool, nextVersion, descriptor.entrypoint),
      );
      expect(existsSync(spec?.args[0] ?? "")).toBe(true);
    } finally {
      await service.close();
    }
  });

  it("keeps the bundled release when the registry cannot be reached", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const service = makeService(async () => {
      throw new Error("registry offline");
    });
    try {
      const status = await service.checkUpdates();
      const tool = status.tools.find((entry) => entry.tool === descriptor.tool);
      expect(tool?.installed).toBe(false);
      expect(tool?.update).toBe("failed");
      const spec = await service.launchSpec(descriptor.tool, []);
      expect(spec?.args[0]).toBe(join(bundledDirectory, descriptor.tool, descriptor.entrypoint));
    } finally {
      await service.close();
    }
  });

  it("prefers a newer bundled tool to an older installed update after an app upgrade", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const bundled = BUNDLED_MANAGED_TOOL_RELEASES.find(
      (release) => release.packageName === descriptor.packageName,
    );
    if (bundled === undefined) throw new Error("expected a bundled tool");
    const previous = await seedInstalledRelease(descriptor, "0.1.1");
    const service = makeService();
    try {
      const status = await service.status();
      const tool = status.tools.find((entry) => entry.tool === descriptor.tool);
      expect(tool?.installed).toBe(false);
      expect(tool?.version).toBe(bundled.version);
      const spec = await service.launchSpec(descriptor.tool, []);
      expect(spec?.args[0]).toBe(join(bundledDirectory, descriptor.tool, descriptor.entrypoint));
      expect(existsSync(previous)).toBe(true);
    } finally {
      await service.close();
    }
  });

  it("restores an installed release newer than the bundled one", async () => {
    const descriptor = platformTools[0];
    if (descriptor === undefined) throw new Error("expected a platform tool");
    const version = "98.0.1";
    const entrypoint = await seedInstalledRelease(descriptor, version);

    const service = makeService();
    try {
      const status = await service.status();
      const tool = status.tools.find((entry) => entry.tool === descriptor.tool);
      expect(tool?.installed).toBe(true);
      expect(tool?.version).toBe(version);
      const spec = await service.launchSpec(descriptor.tool, []);
      expect(spec?.args[0]).toBe(entrypoint);
    } finally {
      await service.close();
    }
  });

  it("keeps the previous OpenCode release when the new one does not start", async () => {
    const descriptor = MANAGED_TOOLS.find((entry) => entry.tool === "opencode");
    if (descriptor === undefined) throw new Error("OpenCode descriptor missing");
    const platformPackage = platformPackageName(descriptor, process.platform, process.arch);
    if (platformPackage === undefined) throw new Error("OpenCode has no build for this host");
    const previous = await seedInstalledRelease(descriptor, "2.0.22");
    const nextVersion = "2.6.7";
    const fileBase = platformPackage.slice(platformPackage.lastIndexOf("/") + 1);
    const tarball = await makePackageTarball(fileBase, nextVersion, {
      "package.json": JSON.stringify({ name: platformPackage, version: nextVersion }),
      "bin/opencode": "#!/bin/sh\nexit 1\n",
    });
    const tarballUrl = `https://registry.npmjs.org/${platformPackage}/-/${fileBase}-${nextVersion}.tgz`;
    const metaUrl = `https://registry.npmjs.org/@opencode/cli/-/cli-${nextVersion}.tgz`;
    const outside = join(directory, "user-opencode");
    await writeFile(outside, "user-installed\n");
    const versionDocument = () => {
      const encoded = latestDocument(platformPackage, nextVersion, tarball, tarballUrl);
      const parsed = JSON.parse(new TextDecoder().decode(encoded)) as {
        versions: Record<string, unknown>;
      };
      const version = parsed.versions[nextVersion];
      if (version === undefined) throw new Error("fixture version missing");
      return new TextEncoder().encode(JSON.stringify(version));
    };
    const service = makeService(async (url: string) => {
      if (url === "https://registry.npmjs.org/@opencode/cli")
        return latestDocument("@opencode/cli", nextVersion, tarball, metaUrl);
      if (url === `https://registry.npmjs.org/${platformPackage}/${nextVersion}`)
        return versionDocument();
      if (url === tarballUrl) return tarball;
      throw new Error(`unexpected fetch ${url}`);
    });
    try {
      await service.configure({ automaticUpdates: false });
      const status = await service.checkUpdates("opencode");
      const tool = status.tools.find((entry) => entry.tool === "opencode");
      expect(tool?.update).toBe("failed");
      expect(tool?.message).toBe(
        "The new tool did not start. The previous verified tool is retained.",
      );
      expect(tool?.version).toBe("2.0.22");
      expect(tool?.installed).toBe(true);
      const spec = await service.launchSpec("opencode", ["--version"]);
      expect(spec?.command).toBe(previous);
      expect(spec?.env.ELECTRON_RUN_AS_NODE).toBeUndefined();
      expect(await readFile(outside, "utf8")).toBe("user-installed\n");
    } finally {
      await service.close();
      await rm(outside, { force: true });
    }
  });

  it("keeps the previous OpenCode release when verification fails and says why", async () => {
    const descriptor = MANAGED_TOOLS.find((entry) => entry.tool === "opencode");
    if (descriptor === undefined) throw new Error("OpenCode descriptor missing");
    const platformPackage = platformPackageName(descriptor, process.platform, process.arch);
    if (platformPackage === undefined) throw new Error("OpenCode has no build for this host");
    await seedInstalledRelease(descriptor, "2.0.22");
    const nextVersion = "2.6.7";
    const fileBase = platformPackage.slice(platformPackage.lastIndexOf("/") + 1);
    const tarball = await makePackageTarball(fileBase, nextVersion, {
      "package.json": JSON.stringify({ name: platformPackage, version: nextVersion }),
      "bin/opencode": "#!/bin/sh\nexit 0\n",
    });
    const tarballUrl = `https://registry.npmjs.org/${platformPackage}/-/${fileBase}-${nextVersion}.tgz`;
    const metaUrl = `https://registry.npmjs.org/@opencode/cli/-/cli-${nextVersion}.tgz`;
    const lying = latestDocument(platformPackage, nextVersion, tarball, tarballUrl);
    const document = JSON.parse(new TextDecoder().decode(lying)) as {
      versions: Record<string, { dist: { integrity: string } }>;
    };
    const versionDoc = document.versions[nextVersion];
    if (versionDoc === undefined) throw new Error("fixture version missing");
    versionDoc.dist.integrity = "sha512-AAAA";
    const outside = join(directory, "user-opencode");
    await writeFile(outside, "user-installed\n");
    const service = makeService(async (url: string) => {
      if (url === "https://registry.npmjs.org/@opencode/cli")
        return latestDocument("@opencode/cli", nextVersion, tarball, metaUrl);
      if (url === `https://registry.npmjs.org/${platformPackage}/${nextVersion}`)
        return new TextEncoder().encode(JSON.stringify(versionDoc));
      if (url === tarballUrl) return tarball;
      throw new Error(`unexpected fetch ${url}`);
    });
    try {
      await service.configure({ automaticUpdates: false });
      const status = await service.checkUpdates("opencode");
      const tool = status.tools.find((entry) => entry.tool === "opencode");
      expect(tool?.update).toBe("failed");
      expect(tool?.message).toBe("Tool archive hash does not match.");
      expect(tool?.version).toBe("2.0.22");
      expect(tool?.installed).toBe(true);
      expect(await readFile(outside, "utf8")).toBe("user-installed\n");
    } finally {
      await service.close();
      await rm(outside, { force: true });
    }
  });
});
