import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import {
  decodeAggregateVersion,
  decodeCodeToolchainInventory,
  decodeToolExtensionId,
  type CodeDebugAdapterPresetId,
  type CodeLanguageServerPresetId,
  type CheckoutSettings,
  type CodeToolchainDebugAdapterEntry,
  type CodeToolchainInventory,
  type CodeToolchainLanguageServerEntry,
  type CustomCodeDebugAdapter,
  type CustomCodeLanguageServer,
} from "@octant/contracts";
import {
  decodeExtensionComponentId,
  decodeExtensionComponentQualifiedId,
  decodeExtensionContentDigest,
  decodeExtensionDebugAdapterDeclaration,
  decodeExtensionLanguageId,
  decodeExtensionPackageVersion,
  type ExtensionComponentQualifiedId,
  type ExtensionContentDigest,
  type ExtensionDebugAdapterDeclaration,
  type ExtensionLanguageId,
  type ExtensionLanguageServerClass,
  type ExtensionPackageVersion,
} from "@octant/contracts/extensions";
import type { DebugAdapterPackageState } from "@octant/domain";
import type { CodeLanguageServerComponent } from "./codeLanguageService";
import { debugpyInterpreter, macOSDebugpyCommand } from "./macOSDebugpy";

/**
 * Resolves Code language servers and debug adapters directly from host PATH
 * presets and host-owner custom binary entries in `CheckoutSettings.codeToolchains`.
 * Canonical: docs/design/language-services.md.
 *
 * Nothing is auto-installed and nothing is executed during discovery. Every
 * resolved binary is canonicalized via `realpath` and hashed with SHA-256; its
 * digest is embedded in `approvalKey` / `packageState.packageDigest` so any
 * binary change invalidates prior checkout or debug-configuration approvals,
 * and `executable()` re-verifies the SHA-256 right before launch.
 */

export interface CodeDebugAdapterComponent {
  /** What a configuration names: the deterministic adapter id. */
  readonly adapter: ExtensionComponentQualifiedId;
  readonly displayName: string;
  /** The adapter's label as Settings and Run & Debug show it, and its version. */
  readonly packageName: string;
  readonly packageVersion: ExtensionPackageVersion;
  readonly declaration: ExtensionDebugAdapterDeclaration;
  /**
   * The digest covers the adapter and any host-selected interpreter.
   * The lifecycle version covers CheckoutSettings. Changes to either
   * invalidate prior approvals.
   */
  readonly packageState: DebugAdapterPackageState;
  /** The verified binary's absolute path, or undefined when the file changed. */
  readonly executable: () => Promise<string | undefined>;
  /** Host-only command for a confined launch. Attach always uses the verified adapter directly. */
  readonly launchCommand?: (debugPort: number) => {
    readonly executable: string;
    readonly args: ReadonlyArray<string>;
  };
  /** Fixed arguments passed when launching the adapter binary. */
  readonly args?: ReadonlyArray<string>;
  /** The adapter binary's directory, readable inside the confined capsule. */
  readonly installRoot: string;
}

interface BuiltInLanguageServerPreset {
  readonly id: CodeLanguageServerPresetId;
  readonly displayName: string;
  readonly candidates: ReadonlyArray<string>;
  readonly args: ReadonlyArray<string>;
  readonly languages: ReadonlyArray<ExtensionLanguageId>;
  readonly launchClass: ExtensionLanguageServerClass;
}

interface BuiltInDebugAdapterPreset {
  readonly id: CodeDebugAdapterPresetId;
  readonly extensionId: string;
  readonly displayName: string;
  readonly candidates: ReadonlyArray<string>;
  readonly args: ReadonlyArray<string>;
  readonly declaration: ExtensionDebugAdapterDeclaration;
}

const lang = (id: string) => decodeExtensionLanguageId(id);
const PRESET_VERSION = decodeExtensionPackageVersion("1.0.0");
const BUNDLED_TYPESCRIPT_LANGUAGES: ReadonlyArray<ExtensionLanguageId> = [
  lang("typescript"),
  lang("typescriptreact"),
  lang("javascript"),
  lang("javascriptreact"),
];

const LANGUAGE_SERVER_PRESETS: ReadonlyArray<BuiltInLanguageServerPreset> = [
  {
    id: "pyright",
    displayName: "Pyright (Python)",
    candidates: ["pyright-langserver"],
    args: ["--stdio"],
    languages: [lang("python")],
    launchClass: "static",
  },
  {
    id: "rust-analyzer",
    displayName: "rust-analyzer (Rust)",
    candidates: ["rust-analyzer"],
    args: [],
    languages: [lang("rust")],
    launchClass: "repo-tooling",
  },
  {
    id: "gopls",
    displayName: "gopls (Go)",
    candidates: ["gopls"],
    args: ["serve"],
    languages: [lang("go")],
    launchClass: "repo-tooling",
  },
  {
    id: "sourcekit-lsp",
    displayName: "sourcekit-lsp (Swift)",
    candidates: ["sourcekit-lsp"],
    args: [],
    languages: [lang("swift")],
    launchClass: "repo-tooling",
  },
];

const DEBUG_ADAPTER_PRESETS: ReadonlyArray<BuiltInDebugAdapterPreset> = [
  {
    id: "python-debugpy",
    extensionId: "10000000-0000-4000-8000-00000000d001",
    displayName: "Python (debugpy)",
    candidates: ["debugpy-adapter"],
    args: [],
    declaration: decodeExtensionDebugAdapterDeclaration({
      runtimes: ["python"],
      importTypes: ["debugpy", "python"],
      debugPorts: 1,
      childSessions: 1,
      childAnnouncement: { kind: "event", event: "debugpyAttach" },
      launchArguments: {
        type: "debugpy",
        request: "launch",
        program: "{{program}}",
        args: "{{args}}",
        cwd: "{{cwd}}",
        env: "{{env}}",
        stopOnEntry: "{{stopOnEntry}}",
        debugServer: "{{debugPort}}",
      },
      attach: {
        processArguments: {
          type: "debugpy",
          request: "attach",
          processId: "{{processId}}",
        },
        portArguments: {
          type: "debugpy",
          request: "attach",
          connect: { host: "{{host}}", port: "{{port}}" },
        },
      },
    }),
  },
  {
    id: "node-js-debug",
    extensionId: "10000000-0000-4000-8000-00000000d002",
    displayName: "Node.js (js-debug)",
    candidates: ["js-debug-adapter", "vscode-js-debug"],
    args: [],
    declaration: decodeExtensionDebugAdapterDeclaration({
      runtimes: ["node"],
      importTypes: ["node", "pwa-node"],
      debugPorts: 1,
      launchArguments: {
        type: "pwa-node",
        request: "launch",
        program: "{{program}}",
        args: "{{args}}",
        cwd: "{{cwd}}",
        env: "{{env}}",
        stopOnEntry: "{{stopOnEntry}}",
        port: "{{debugPort}}",
      },
      attach: {
        portArguments: {
          type: "pwa-node",
          request: "attach",
          address: "{{host}}",
          port: "{{port}}",
          cwd: "{{cwd}}",
        },
      },
    }),
  },
  {
    id: "go-delve",
    extensionId: "10000000-0000-4000-8000-00000000d003",
    displayName: "Go (Delve)",
    candidates: ["dlv"],
    args: ["dap"],
    declaration: decodeExtensionDebugAdapterDeclaration({
      runtimes: ["go"],
      importTypes: ["go"],
      debugPorts: 0,
      launchArguments: {
        type: "go",
        request: "launch",
        mode: "debug",
        program: "{{program}}",
        args: "{{args}}",
        cwd: "{{cwd}}",
        env: "{{env}}",
        stopOnEntry: "{{stopOnEntry}}",
      },
      attach: {
        processArguments: {
          type: "go",
          request: "attach",
          mode: "local",
          processId: "{{processId}}",
        },
        portArguments: {
          type: "go",
          request: "attach",
          mode: "remote",
          host: "{{host}}",
          port: "{{port}}",
        },
      },
    }),
  },
  {
    id: "lldb-dap",
    extensionId: "10000000-0000-4000-8000-00000000d004",
    displayName: "LLDB (lldb-dap)",
    candidates: ["lldb-dap", "lldb-vscode", "codelldb"],
    args: [],
    declaration: decodeExtensionDebugAdapterDeclaration({
      runtimes: ["native"],
      importTypes: ["lldb", "codelldb", "cppdbg"],
      debugPorts: 0,
      launchArguments: {
        type: "lldb",
        request: "launch",
        program: "{{program}}",
        args: "{{args}}",
        cwd: "{{cwd}}",
        env: "{{env}}",
        stopOnEntry: "{{stopOnEntry}}",
      },
      attach: {
        processArguments: {
          type: "lldb",
          request: "attach",
          pid: "{{processId}}",
        },
      },
    }),
  },
];

interface VerifiedBinaryInfo {
  readonly resolvedPath: string;
  readonly digest: ExtensionContentDigest;
  readonly shebang?: string;
}

interface DebugAdapterBinary extends VerifiedBinaryInfo {
  readonly python?: { readonly path: string; readonly binary: VerifiedBinaryInfo };
}

interface DigestCacheEntry {
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly size: number;
  readonly ino: number;
  readonly binary: VerifiedBinaryInfo;
}

/** Files below 2 MiB are hashed directly so fast edits are always seen immediately. */
const DIRECT_HASH_THRESHOLD_BYTES = 2 * 1024 * 1024;
const MAX_DIGEST_CACHE_ENTRIES = 64;

export interface CodeToolchainRegistryOptions {
  readonly settings: () => CheckoutSettings | undefined;
  readonly bundledTypeScriptAvailable?: () => boolean;
  readonly env?: () => Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
}

export class CodeToolchainRegistry {
  readonly #settings: () => CheckoutSettings | undefined;
  readonly #bundledTypeScriptAvailable: () => boolean;
  readonly #env: () => Readonly<Record<string, string | undefined>>;
  readonly #platform: NodeJS.Platform;
  readonly #digestCache = new Map<string, DigestCacheEntry>();

  constructor(options: CodeToolchainRegistryOptions) {
    this.#settings = options.settings;
    this.#bundledTypeScriptAvailable = options.bundledTypeScriptAvailable ?? (() => true);
    this.#env = options.env ?? (() => process.env);
    this.#platform = options.platform ?? process.platform;
  }

  languageServerComponents(): ReadonlyArray<CodeLanguageServerComponent> {
    const settings = this.#settings();
    const version = settings?.version ?? 0;
    const disabled = new Set<string>(settings?.codeToolchains?.disabledPresetIds ?? []);
    const custom = settings?.codeToolchains?.customLanguageServers ?? [];
    const components: Array<CodeLanguageServerComponent & { readonly order: string }> = [];

    for (const preset of LANGUAGE_SERVER_PRESETS) {
      if (disabled.has(preset.id)) continue;
      const binary = this.#resolvePresetBinary(preset.candidates);
      if (binary === undefined) continue;
      components.push({
        presetId: preset.id,
        ...this.#toLanguageServerComponent({
          order: `0\0${preset.id}`,
          id: preset.id,
          displayName: preset.displayName,
          languages: preset.languages,
          launchClass: preset.launchClass,
          args: preset.args,
          binary,
          settingsVersion: version,
        }),
      });
    }

    for (const entry of custom) {
      if (!entry.enabled) continue;
      const binary = this.#inspectExecutablePath(entry.executablePath);
      if (binary === undefined) continue;
      components.push(
        this.#toLanguageServerComponent({
          order: `1\0${entry.displayName.toLowerCase()}\0${entry.id}`,
          id: entry.id,
          displayName: entry.displayName,
          languages: entry.languages,
          launchClass: entry.launchClass,
          args: entry.args,
          binary,
          settingsVersion: version,
        }),
      );
    }

    return components
      .sort((left, right) => (left.order < right.order ? -1 : left.order > right.order ? 1 : 0))
      .map(({ order: _order, ...component }) => component);
  }

  debugAdapterComponents(): ReadonlyArray<CodeDebugAdapterComponent> {
    const settings = this.#settings();
    const version = settings?.version ?? 0;
    const disabled = new Set<string>(settings?.codeToolchains?.disabledPresetIds ?? []);
    const custom = settings?.codeToolchains?.customDebugAdapters ?? [];
    const components: Array<CodeDebugAdapterComponent & { readonly order: string }> = [];

    for (const preset of DEBUG_ADAPTER_PRESETS) {
      if (disabled.has(preset.id)) continue;
      const binary = this.#resolveDebugPreset(preset);
      if (binary === undefined) continue;
      components.push(
        this.#toDebugAdapterComponent({
          order: `0\0${preset.id}`,
          extensionId: preset.extensionId,
          componentId: preset.id,
          displayName: preset.displayName,
          args: preset.args,
          declaration: preset.declaration,
          binary,
          settingsVersion: version,
        }),
      );
    }

    for (const entry of custom) {
      if (!entry.enabled) continue;
      const binary = this.#inspectExecutablePath(entry.executablePath);
      if (binary === undefined) continue;
      components.push(
        this.#toDebugAdapterComponent({
          order: `1\0${entry.displayName.toLowerCase()}\0${entry.id}`,
          extensionId: entry.id,
          componentId: "custom-debug-adapter",
          displayName: entry.displayName,
          args: entry.args,
          declaration: entry.declaration,
          binary,
          settingsVersion: version,
        }),
      );
    }

    return components
      .sort((left, right) => (left.order < right.order ? -1 : left.order > right.order ? 1 : 0))
      .map(({ order: _order, ...component }) => component);
  }

  inventory(): CodeToolchainInventory {
    const settings = this.#settings();
    const disabled = new Set<string>(settings?.codeToolchains?.disabledPresetIds ?? []);
    const customLanguageServers: ReadonlyArray<CustomCodeLanguageServer> =
      settings?.codeToolchains?.customLanguageServers ?? [];
    const customDebugAdapters: ReadonlyArray<CustomCodeDebugAdapter> =
      settings?.codeToolchains?.customDebugAdapters ?? [];

    const languageServers: CodeToolchainLanguageServerEntry[] = [
      ...LANGUAGE_SERVER_PRESETS.map((preset) => {
        const binary = this.#resolvePresetBinary(preset.candidates);
        return {
          id: preset.id,
          source: "preset" as const,
          displayName: preset.displayName,
          languages: preset.languages,
          launchClass: preset.launchClass,
          ...(binary === undefined ? {} : { executablePath: binary.resolvedPath }),
          args: preset.args,
          available: binary !== undefined,
          enabled: !disabled.has(preset.id),
          ...(binary === undefined ? {} : { binaryDigest: binary.digest }),
        };
      }),
      ...customLanguageServers.map((entry) => {
        const binary = this.#inspectExecutablePath(entry.executablePath);
        return {
          id: entry.id,
          source: "custom" as const,
          displayName: entry.displayName,
          languages: entry.languages,
          launchClass: entry.launchClass,
          executablePath: binary?.resolvedPath ?? entry.executablePath,
          args: entry.args,
          available: binary !== undefined,
          enabled: entry.enabled,
          ...(binary === undefined ? {} : { binaryDigest: binary.digest }),
        };
      }),
    ];

    const debugAdapters: CodeToolchainDebugAdapterEntry[] = [
      ...DEBUG_ADAPTER_PRESETS.map((preset) => {
        const binary = this.#resolveDebugPreset(preset);
        return {
          id: preset.id,
          adapterId: decodeExtensionComponentQualifiedId(`${preset.extensionId}/${preset.id}`),
          source: "preset" as const,
          displayName: preset.displayName,
          runtimes: preset.declaration.runtimes,
          importTypes: preset.declaration.importTypes,
          ...(binary === undefined ? {} : { executablePath: binary.resolvedPath }),
          args: preset.args,
          available: binary !== undefined,
          enabled: !disabled.has(preset.id),
          ...(binary === undefined ? {} : { binaryDigest: binary.digest }),
          declaration: preset.declaration,
        };
      }),
      ...customDebugAdapters.map((entry) => {
        const binary = this.#inspectExecutablePath(entry.executablePath);
        return {
          id: entry.id,
          adapterId: decodeExtensionComponentQualifiedId(`${entry.id}/custom-debug-adapter`),
          source: "custom" as const,
          displayName: entry.displayName,
          runtimes: entry.declaration.runtimes,
          importTypes: entry.declaration.importTypes,
          executablePath: binary?.resolvedPath ?? entry.executablePath,
          args: entry.args,
          available: binary !== undefined,
          enabled: entry.enabled,
          ...(binary === undefined ? {} : { binaryDigest: binary.digest }),
          declaration: entry.declaration,
        };
      }),
    ];

    return decodeCodeToolchainInventory({
      bundledTypeScript: {
        enabled: settings?.bundledLanguageServer !== false,
        available: this.#bundledTypeScriptAvailable(),
        languages: BUNDLED_TYPESCRIPT_LANGUAGES,
      },
      languageServers,
      debugAdapters,
    });
  }

  #toLanguageServerComponent(input: {
    readonly order: string;
    readonly id: string;
    readonly displayName: string;
    readonly languages: ReadonlyArray<ExtensionLanguageId>;
    readonly launchClass: ExtensionLanguageServerClass;
    readonly args: ReadonlyArray<string>;
    readonly binary: VerifiedBinaryInfo;
    readonly settingsVersion: number;
  }): CodeLanguageServerComponent & { readonly order: string } {
    const componentKey = `toolchain:lsp:${input.id}:${input.binary.digest}`;
    const expectedPath = input.binary.resolvedPath;
    const expectedDigest = input.binary.digest;
    return {
      order: input.order,
      componentKey,
      approvalKey: `${componentKey}@${String(input.settingsVersion)}`,
      languages: input.languages,
      launchClass: input.launchClass,
      executable: async () =>
        (await this.#verifyExecutableDigest(expectedPath, expectedDigest))
          ? expectedPath
          : undefined,
      args: input.args,
      installRoot: dirname(expectedPath),
      sourceLabel: input.displayName,
    };
  }

  #toDebugAdapterComponent(input: {
    readonly order: string;
    readonly extensionId: string;
    readonly componentId: string;
    readonly displayName: string;
    readonly args: ReadonlyArray<string>;
    readonly declaration: ExtensionDebugAdapterDeclaration;
    readonly binary: DebugAdapterBinary;
    readonly settingsVersion: number;
  }): CodeDebugAdapterComponent & { readonly order: string } {
    const expectedPath = input.binary.resolvedPath;
    const expectedDigest = input.binary.digest;
    const python = input.binary.python;
    const packageDigest =
      python === undefined
        ? expectedDigest
        : decodeExtensionContentDigest(
            `sha256:${createHash("sha256")
              .update(
                JSON.stringify([
                  expectedPath,
                  expectedDigest,
                  python.path,
                  python.binary.resolvedPath,
                  python.binary.digest,
                ]),
              )
              .digest("hex")}`,
          );
    return {
      order: input.order,
      adapter: decodeExtensionComponentQualifiedId(`${input.extensionId}/${input.componentId}`),
      displayName: input.displayName,
      packageName: input.displayName,
      packageVersion: PRESET_VERSION,
      declaration: input.declaration,
      packageState: {
        extensionId: decodeToolExtensionId(input.extensionId),
        componentId: decodeExtensionComponentId(input.componentId),
        packageDigest,
        lifecycleVersion: decodeAggregateVersion(input.settingsVersion),
      },
      executable: async () => {
        if (!(await this.#verifyExecutableDigest(expectedPath, expectedDigest))) return undefined;
        if (
          python !== undefined &&
          !(await this.#verifyExecutableDigest(
            python.binary.resolvedPath,
            python.binary.digest,
            python.path,
          ))
        ) {
          return undefined;
        }
        return expectedPath;
      },
      ...(python === undefined
        ? {}
        : {
            launchCommand: (debugPort: number) =>
              macOSDebugpyCommand(python.path, expectedPath, debugPort),
          }),
      args: input.args,
      installRoot: dirname(expectedPath),
    };
  }

  #resolveDebugPreset(preset: BuiltInDebugAdapterPreset): DebugAdapterBinary | undefined {
    const adapter = this.#resolvePresetBinary(preset.candidates);
    if (
      this.#platform !== "darwin" ||
      preset.id !== "python-debugpy" ||
      adapter?.shebang === undefined
    ) {
      return adapter;
    }
    const path = debugpyInterpreter(adapter.shebang);
    if (path === undefined) return adapter;
    const binary = this.#inspectExecutablePath(path);
    return binary === undefined ? undefined : { ...adapter, python: { path, binary } };
  }

  #resolvePresetBinary(candidates: ReadonlyArray<string>): VerifiedBinaryInfo | undefined {
    const env = this.#env();
    const rawPath = this.#platform === "win32" ? (env.PATH ?? env.Path ?? "") : (env.PATH ?? "");
    if (rawPath.trim().length === 0) return undefined;
    const separator = this.#platform === "win32" ? ";" : ":";
    const directories = rawPath
      .split(separator)
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0 && isAbsolute(entry));

    for (const directory of directories) {
      for (const candidate of candidates) {
        const names =
          this.#platform === "win32" && !/\.(?:exe|cmd|bat)$/iu.test(candidate)
            ? [`${candidate}.exe`, `${candidate}.cmd`, `${candidate}.bat`, candidate]
            : [candidate];
        for (const name of names) {
          const binary = this.#inspectExecutablePath(join(directory, name));
          if (binary !== undefined) return binary;
        }
      }
    }
    return undefined;
  }

  #inspectExecutablePath(candidatePath: string): VerifiedBinaryInfo | undefined {
    if (!isAbsolute(candidatePath)) return undefined;
    let resolvedPath: string;
    try {
      resolvedPath = realpathSync(candidatePath);
    } catch {
      return undefined;
    }
    if (!isAbsolute(resolvedPath)) return undefined;
    let metadata;
    try {
      metadata = statSync(resolvedPath);
    } catch {
      return undefined;
    }
    if (!metadata.isFile()) return undefined;
    if (!isExecutableFile(resolvedPath, metadata.mode, this.#platform)) return undefined;

    if (metadata.size >= DIRECT_HASH_THRESHOLD_BYTES) {
      const cached = this.#digestCache.get(resolvedPath);
      if (
        cached !== undefined &&
        cached.size === metadata.size &&
        cached.mtimeMs === metadata.mtimeMs &&
        cached.ctimeMs === metadata.ctimeMs &&
        cached.ino === metadata.ino
      ) {
        return cached.binary;
      }
    }

    let digest: ExtensionContentDigest;
    let shebang: string | undefined;
    try {
      const bytes = readFileSync(resolvedPath);
      if (this.#platform === "darwin" && bytes.toString("utf8", 0, 2) === "#!") {
        const end = bytes.subarray(0, 512).indexOf("\n");
        if (end > 0) shebang = bytes.toString("utf8", 0, end);
      }
      digest = decodeExtensionContentDigest(
        `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
      );
    } catch {
      return undefined;
    }

    const binary = { resolvedPath, digest, ...(shebang === undefined ? {} : { shebang }) };
    if (metadata.size >= DIRECT_HASH_THRESHOLD_BYTES) {
      if (this.#digestCache.size >= MAX_DIGEST_CACHE_ENTRIES) {
        const oldest = this.#digestCache.keys().next().value;
        if (oldest !== undefined) this.#digestCache.delete(oldest);
      }
      this.#digestCache.set(resolvedPath, {
        mtimeMs: metadata.mtimeMs,
        ctimeMs: metadata.ctimeMs,
        size: metadata.size,
        ino: metadata.ino,
        binary,
      });
    }
    return binary;
  }

  async #verifyExecutableDigest(
    expectedPath: string,
    expectedDigest: ExtensionContentDigest,
    launchPath = expectedPath,
  ): Promise<boolean> {
    try {
      const resolvedPath = await realpath(launchPath);
      if (resolvedPath !== expectedPath) return false;
      const metadata = await stat(resolvedPath);
      if (!metadata.isFile() || !isExecutableFile(resolvedPath, metadata.mode, this.#platform)) {
        return false;
      }
      const bytes = await readFile(resolvedPath);
      const actual = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
      return actual === String(expectedDigest);
    } catch {
      return false;
    }
  }
}

function isExecutableFile(path: string, mode: number, platform: NodeJS.Platform): boolean {
  if (platform === "win32") {
    return /\.(?:exe|cmd|bat)$/iu.test(path);
  }
  return (mode & 0o111) !== 0;
}
