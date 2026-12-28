import { randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeAggregateVersion,
  decodeCheckoutSettings,
  type CheckoutSettings,
  type CustomCodeDebugAdapter,
  type CustomCodeLanguageServer,
} from "@octant/contracts";
import {
  decodeExtensionDebugAdapterDeclaration,
  decodeExtensionLanguageId,
} from "@octant/contracts/extensions";
import { CodeToolchainRegistry } from "./codeToolchainRegistry";

const now = "2026-12-25T12:00:00.000Z";
const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});

async function makeTempDir(): Promise<string> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), "octant-toolchain-registry-")));
  roots.push(dir);
  return dir;
}

function makeExecutable(dir: string, name: string, content = "#!/bin/sh\nexit 0\n"): string {
  const filePath = join(dir, name);
  writeFileSync(filePath, content, { mode: 0o755 });
  return filePath;
}

function baseSettings(overrides: Partial<CheckoutSettings> = {}): CheckoutSettings {
  return decodeCheckoutSettings({
    defaultExecutionPolicy: "approval-gated",
    defaultPermissionPersistence: "current-session",
    requireGitRepository: false,
    version: 1,
    updatedAt: now,
    ...overrides,
  });
}

describe("CodeToolchainRegistry", () => {
  it.skipIf(process.platform === "win32")(
    "binds the Mac Python preset approval to the adapter and its interpreter",
    async () => {
      const root = await makeTempDir();
      const python = join(root, "python3.14");
      const first = makeExecutable(root, "runtime");
      const second = makeExecutable(root, "replacement");
      symlinkSync(first, python);
      const adapter = makeExecutable(root, "debugpy-adapter", `#!${python}\n`);
      const registry = new CodeToolchainRegistry({
        platform: "darwin",
        settings: () => undefined,
        env: () => ({ PATH: root }),
      });
      const [before] = registry.debugAdapterComponents();
      expect(await before?.executable()).toBe(adapter);
      expect(before?.launchCommand?.(40123).executable).toBe(python);
      expect(before?.args).toEqual([]);

      // A new symlink target with identical bytes can select a different Python installation.
      unlinkSync(python);
      symlinkSync(second, python);
      expect(await before?.executable()).toBeUndefined();
      const [moved] = registry.debugAdapterComponents();
      expect(moved?.packageState.packageDigest).not.toBe(before?.packageState.packageDigest);
      writeFileSync(second, "#!/bin/sh\nexit 1\n");
      expect(await moved?.executable()).toBeUndefined();
      const [changed] = registry.debugAdapterComponents();
      expect(changed?.packageState.packageDigest).not.toBe(moved?.packageState.packageDigest);
      unlinkSync(python);
      expect(registry.debugAdapterComponents()).toEqual([]);
      expect(
        registry.inventory().debugAdapters.find((item) => item.id === "python-debugpy")?.available,
      ).toBe(false);
    },
  );

  it("leaves Linux presets, custom adapters, and non-Python launchers alone", async () => {
    const root = await makeTempDir();
    const python = makeExecutable(root, "python");
    const executablePath = makeExecutable(root, "debugpy-adapter", `#!${python}\n`);
    const registry = (platform: NodeJS.Platform, settings?: CheckoutSettings) =>
      new CodeToolchainRegistry({
        platform,
        settings: () => settings,
        env: () => ({ PATH: root }),
      });
    expect(registry("linux").debugAdapterComponents()[0]?.launchCommand).toBeUndefined();
    const [preset] = registry("darwin").debugAdapterComponents();
    if (preset === undefined) throw new Error("Missing Python preset");
    const settings = baseSettings({
      codeToolchains: {
        disabledPresetIds: ["python-debugpy"],
        customDebugAdapters: [
          {
            id: randomUUID(),
            displayName: "Custom",
            executablePath,
            args: ["--stdio"],
            declaration: preset.declaration,
            enabled: true,
          },
        ],
      },
    });
    const [custom] = registry("darwin", settings).debugAdapterComponents();
    expect(custom?.launchCommand).toBeUndefined();
    expect(custom?.args).toEqual(["--stdio"]);
    writeFileSync(executablePath, "#!/usr/bin/env python3\n");
    expect(registry("darwin").debugAdapterComponents()[0]?.launchCommand).toBeUndefined();
    expect(await preset.executable()).toBeUndefined();
  });

  it("detects built-in LSP and DAP presets on absolute host PATH only and ignores relative PATH entries or non-executable files", async () => {
    const root = await makeTempDir();
    const binDir = join(root, "bin");
    mkdirSync(binDir);
    const pyrightPath = makeExecutable(binDir, "pyright-langserver", "#!/bin/sh\necho pyright\n");
    const dlvPath = makeExecutable(binDir, "dlv", "#!/bin/sh\necho dlv\n");
    const nonExecGopls = join(binDir, "gopls");
    writeFileSync(nonExecGopls, "#!/bin/sh\necho gopls\n");
    chmodSync(nonExecGopls, 0o644);

    let settings = baseSettings();
    const registry = new CodeToolchainRegistry({
      settings: () => settings,
      env: () => ({ PATH: `relative-bin:${binDir}` }),
      platform: "linux",
    });

    const inventory = registry.inventory();
    expect(inventory.bundledTypeScript).toMatchObject({ enabled: true, available: true });

    const pyright = inventory.languageServers.find((entry) => entry.id === "pyright");
    expect(pyright).toMatchObject({
      source: "preset",
      available: true,
      enabled: true,
      executablePath: pyrightPath,
      launchClass: "static",
    });
    expect(pyright?.binaryDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const gopls = inventory.languageServers.find((entry) => entry.id === "gopls");
    expect(gopls).toMatchObject({ available: false, enabled: true });

    const delve = inventory.debugAdapters.find((entry) => entry.id === "go-delve");
    expect(delve).toMatchObject({
      source: "preset",
      available: true,
      enabled: true,
      executablePath: dlvPath,
      args: ["dap"],
    });

    expect(registry.languageServerComponents().map((c) => c.sourceLabel)).toEqual([
      "Pyright (Python)",
    ]);
    expect(registry.debugAdapterComponents().map((c) => c.displayName)).toEqual(["Go (Delve)"]);

    // Disabling presets removes them immediately from active components while keeping them visible in inventory.
    settings = baseSettings({
      version: decodeAggregateVersion(2),
      codeToolchains: { disabledPresetIds: ["pyright", "go-delve"] },
    });
    expect(registry.languageServerComponents()).toEqual([]);
    expect(registry.debugAdapterComponents()).toEqual([]);
    expect(registry.inventory().languageServers.find((e) => e.id === "pyright")?.enabled).toBe(
      false,
    );
    expect(registry.inventory().debugAdapters.find((e) => e.id === "go-delve")?.enabled).toBe(
      false,
    );
  });

  it("verifies executable SHA-256 on every start and refuses launch if the binary changed on disk", async () => {
    const root = await makeTempDir();
    const lspBin = makeExecutable(root, "custom-lsp", "#!/bin/sh\necho v1\n");
    const dapBin = makeExecutable(root, "custom-dap", "#!/bin/sh\necho v1\n");

    const customLsp: CustomCodeLanguageServer = {
      id: randomUUID(),
      displayName: "Custom LSP",
      executablePath: lspBin,
      args: ["--stdio"],
      languages: [decodeExtensionLanguageId("lua")],
      launchClass: "repo-tooling",
      enabled: true,
    };
    const customDap: CustomCodeDebugAdapter = {
      id: randomUUID(),
      displayName: "Custom DAP",
      executablePath: dapBin,
      args: ["--dap"],
      declaration: decodeExtensionDebugAdapterDeclaration({
        runtimes: ["node"],
        importTypes: ["custom"],
        debugPorts: 0,
        launchArguments: { type: "custom", program: "{{program}}" },
      }),
      enabled: true,
    };

    const settings = baseSettings({
      codeToolchains: {
        customLanguageServers: [customLsp],
        customDebugAdapters: [customDap],
      },
    });
    const registry = new CodeToolchainRegistry({
      settings: () => settings,
      env: () => ({ PATH: "" }),
      platform: "linux",
    });

    const [lspBefore] = registry.languageServerComponents();
    const [dapBefore] = registry.debugAdapterComponents();
    expect(lspBefore).toBeDefined();
    expect(dapBefore).toBeDefined();
    expect(await lspBefore!.executable("/checkout")).toBe(lspBin);
    expect(await dapBefore!.executable()).toBe(dapBin);

    // Mutate both binaries on disk after component resolution:
    // 1) previously resolved executable() callbacks refuse to launch (TOCTOU protection)
    // 2) newly resolved components get new SHA-256 digests & approvalKeys (invalidating approvals).
    writeFileSync(lspBin, "#!/bin/sh\necho v2-tampered\n");
    writeFileSync(dapBin, "#!/bin/sh\necho v2-tampered\n");

    expect(await lspBefore!.executable("/checkout")).toBeUndefined();
    expect(await dapBefore!.executable()).toBeUndefined();

    const [lspAfter] = registry.languageServerComponents();
    const [dapAfter] = registry.debugAdapterComponents();
    expect(lspAfter?.approvalKey).not.toBe(lspBefore?.approvalKey);
    expect(dapAfter?.packageState.packageDigest).not.toBe(dapBefore?.packageState.packageDigest);
    expect(await lspAfter!.executable("/checkout")).toBe(lspBin);
    expect(await dapAfter!.executable()).toBe(dapBin);
  });
});
