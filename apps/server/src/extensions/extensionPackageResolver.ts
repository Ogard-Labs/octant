import type { ExtensionCatalogEntry, ExtensionCommand } from "@octant/contracts/extension-rpc";
import type { ExtensionSource } from "@octant/contracts/extensions";
import { normalizeAgentPluginPackage, type AgentPluginPackageInput } from "./agentPluginIngestion";
import {
  DebugAdapterPackageRefusedError,
  readDebugAdapterPackage,
  type DebugAdapterPackageInput,
} from "./debugAdapterPackage";
import type { ExtensionPackageResolverPort } from "./extensionApiService";
import {
  LanguageServerPackageRefusedError,
  readLanguageServerPackage,
  type LanguageServerPackageInput,
} from "./languageServerPackage";
import type { ResolvedExtensionPackage } from "./packageInspector";

export type PluginPackageInput =
  | AgentPluginPackageInput
  | LanguageServerPackageInput
  | DebugAdapterPackageInput;

export interface ExtensionPackageResolverOptions {
  readonly localFolders?: ReadonlyMap<string, PluginPackageInput>;
  /** Resolves registered local folders (language server / debug adapter packages until migrated). */
  readonly localFolderRegistry?: {
    get(sourceRef: string): { readonly packageInput: PluginPackageInput } | undefined;
  };
  /** Resolves the packages the host wrote for MCP servers a person added by hand or from Connectors. */
  readonly userAddedRegistry?: {
    get(sourceRef: string): { readonly packageInput: PluginPackageInput } | undefined;
  };
}

export class ExtensionPackageResolver implements ExtensionPackageResolverPort {
  readonly #localFolders: ReadonlyMap<string, PluginPackageInput>;
  readonly #localFolderRegistry:
    | { get(sourceRef: string): { readonly packageInput: PluginPackageInput } | undefined }
    | undefined;
  readonly #userAddedRegistry: ExtensionPackageResolverOptions["userAddedRegistry"];

  constructor(options: ExtensionPackageResolverOptions = {}) {
    this.#localFolders = options.localFolders ?? new Map();
    this.#localFolderRegistry = options.localFolderRegistry;
    this.#userAddedRegistry = options.userAddedRegistry;
  }

  async resolve(
    command: Extract<ExtensionCommand, { readonly kind: "inspect-package" }>,
    _signal?: AbortSignal,
  ): Promise<ResolvedExtensionPackage> {
    const input = this.#resolveInput(command.source);
    return normalizePluginPackage({
      ...input,
      expectedDigest: command.expectedDigest ?? input.expectedDigest,
    });
  }

  searchCatalog(): {
    readonly entries: ReadonlyArray<ExtensionCatalogEntry>;
    readonly nextCursor?: string;
  } {
    return { entries: [] };
  }

  #resolveInput(source: ExtensionSource): PluginPackageInput {
    if (source.kind === "local-folder") {
      const input =
        this.#localFolders.get(source.sourceRef) ??
        this.#localFolderRegistry?.get(source.sourceRef)?.packageInput;
      if (input === undefined || !sameSource(input.source, source)) {
        throw new Error("Local plugin folder is unavailable.");
      }
      return input;
    }
    if (source.kind === "user-added") {
      const input = this.#userAddedRegistry?.get(source.sourceRef)?.packageInput;
      if (input === undefined || !sameSource(input.source, source)) {
        throw new Error("The added server's package is unavailable.");
      }
      return input;
    }
    throw new Error("Plugin source is unsupported.");
  }
}

function normalizePluginPackage(input: PluginPackageInput): ResolvedExtensionPackage {
  if ("layout" in input) {
    if (input.layout === "debug-adapter-package") {
      const reading = readDebugAdapterPackage(input);
      if (reading.status === "refused") throw new DebugAdapterPackageRefusedError(reading.reason);
      return reading.resolved;
    }
    const reading = readLanguageServerPackage(input);
    if (reading.status === "refused") throw new LanguageServerPackageRefusedError(reading.reason);
    return reading.resolved;
  }
  return normalizeAgentPluginPackage(input);
}

function sameSource(left: ExtensionSource, right: ExtensionSource): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "catalog" && right.kind === "catalog") {
    return left.catalogId === right.catalogId && left.entryId === right.entryId;
  }
  return "sourceRef" in left && "sourceRef" in right && left.sourceRef === right.sourceRef;
}
