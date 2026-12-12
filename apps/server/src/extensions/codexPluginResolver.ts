import { readCanvasExportPackage, type CanvasExportPackageInput } from "./canvasExportPackage";
import { readCloudMachinePackage, type CloudMachinePackageInput } from "./cloudMachinePackage";
import { readMediaToolPackage, type MediaToolPackageInput } from "./mediaToolPackage";
import type { ExtensionCatalogEntry, ExtensionCommand } from "@octant/contracts/extension-rpc";
import type { ExtensionCatalogId, ExtensionSource } from "@octant/contracts/extensions";
import { isAgentPluginsManifest } from "@octant/plugin-host/agent-plugins";
import {
  agentPluginExtensionId,
  agentPluginPackageId,
  normalizeAgentPluginPackage,
  type AgentPluginPackageInput,
} from "./agentPluginIngestion";
import {
  codexPluginExtensionId,
  codexPluginPackageId,
  normalizeCodexPluginPackage,
  type CodexPluginPackageInput,
} from "./codexPluginIngestion";
import type { ExtensionPackageResolverPort } from "./extensionApiService";
import {
  inspectExtensionPackage,
  type ExtensionArchiveEntry,
  type ResolvedExtensionPackage,
} from "./packageInspector";
import {
  fetchPinnedUpstreamPackage,
  type PinnedUpstreamFetchInput,
} from "./pinnedUpstreamPackageFetcher";
import { createMarketplaceFetch } from "./marketplaceHttps";
import {
  DebugAdapterPackageRefusedError,
  readDebugAdapterPackage,
  type DebugAdapterPackageInput,
} from "./debugAdapterPackage";
import {
  LanguageServerPackageRefusedError,
  readLanguageServerPackage,
  type LanguageServerPackageInput,
} from "./languageServerPackage";
import {
  OutsideProviderDriverRefusedError,
  readOutsideProviderDriverPackage,
  type OutsideProviderDriverPackageInput,
} from "./outsideProviderDriverPackage";
import type { CuratedBuildIosAppsCatalogSource } from "./curatedBuildIosAppsCatalog";

export type PluginPackageInput =
  | CodexPluginPackageInput
  | AgentPluginPackageInput
  | LanguageServerPackageInput
  | OutsideProviderDriverPackageInput
  | DebugAdapterPackageInput
  | CanvasExportPackageInput
  | CloudMachinePackageInput
  | MediaToolPackageInput;

/**
 * A live Agent Plugins catalog source (today npm) that the resolver can search
 * and resolve alongside the static curated catalog. Listings carry the real
 * normalized identity and digest because the adapter validates before listing;
 * resolution still runs through inspection, trust, and enablement unchanged.
 */
export interface AgentPluginCatalogPort {
  readonly catalogId: ExtensionCatalogId;
  search(
    query: string,
    signal?: AbortSignal,
  ): Promise<{ readonly entries: ReadonlyArray<ExtensionCatalogEntry> }>;
  resolve(source: ExtensionSource, signal?: AbortSignal): Promise<ResolvedExtensionPackage>;
}

export interface CodexPluginLocalFolderSource {
  readonly source: Extract<ExtensionSource, { readonly kind: "local-folder" }>;
  readonly package: PluginPackageInput;
}

export interface CodexPluginPackageResolverOptions {
  readonly catalog?: ReadonlyArray<CuratedBuildIosAppsCatalogSource>;
  readonly localFolders?: ReadonlyMap<string, PluginPackageInput>;
  /** Resolves registered local Agent Plugins folders from disk-backed registry. */
  readonly localFolderRegistry?: {
    get(sourceRef: string): { readonly packageInput: PluginPackageInput } | undefined;
  };
  /** Resolves the packages the host wrote for MCP servers a person added by hand. */
  readonly userAddedRegistry?: {
    get(sourceRef: string): { readonly packageInput: PluginPackageInput } | undefined;
  };
  readonly fetch?: PinnedUpstreamFetchInput["fetch"];
  readonly appVersion?: string;
  readonly platform?: NodeJS.Platform;
  /** When false, GitHub catalog inspect/install fetches are not made. */
  readonly isMarketplaceFetchAllowed?: () => boolean;
  /** Live Agent Plugins catalog (for example npm) searched with the static catalog. */
  readonly agentPluginCatalog?: AgentPluginCatalogPort;
}

export class CodexPluginPackageResolver implements ExtensionPackageResolverPort {
  readonly #catalog: ReadonlyArray<CuratedBuildIosAppsCatalogSource>;
  readonly #localFolders: ReadonlyMap<string, PluginPackageInput>;
  readonly #localFolderRegistry:
    | { get(sourceRef: string): { readonly packageInput: PluginPackageInput } | undefined }
    | undefined;
  readonly #userAddedRegistry: CodexPluginPackageResolverOptions["userAddedRegistry"];
  readonly #fetch: PinnedUpstreamFetchInput["fetch"];
  readonly #appVersion: string;
  readonly #platform: NodeJS.Platform;
  readonly #agentPluginCatalog: AgentPluginCatalogPort | undefined;

  constructor(options: CodexPluginPackageResolverOptions = {}) {
    this.#catalog = options.catalog ?? [];
    this.#localFolders = options.localFolders ?? new Map();
    this.#localFolderRegistry = options.localFolderRegistry;
    this.#userAddedRegistry = options.userAddedRegistry;
    this.#fetch =
      options.isMarketplaceFetchAllowed === undefined && options.fetch === undefined
        ? undefined
        : createMarketplaceFetch({
            ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
            ...(options.isMarketplaceFetchAllowed === undefined
              ? {}
              : { isAllowed: options.isMarketplaceFetchAllowed }),
          });
    this.#appVersion = options.appVersion ?? "1.0.0";
    this.#platform = options.platform ?? process.platform;
    this.#agentPluginCatalog = options.agentPluginCatalog;
  }

  async resolve(
    command: Extract<ExtensionCommand, { readonly kind: "inspect-package" }>,
    signal?: AbortSignal,
  ): Promise<ResolvedExtensionPackage> {
    const liveCatalog = this.#agentPluginCatalog;
    if (
      command.source.kind === "catalog" &&
      liveCatalog !== undefined &&
      command.source.catalogId === liveCatalog.catalogId
    ) {
      const resolved = await liveCatalog.resolve(command.source, signal);
      if (command.expectedDigest !== undefined) {
        // The live catalog computed the digest from the exact bytes it
        // inspected; the caller's catalog digest must bind the same package.
        if (command.expectedDigest !== inspectExtensionPackage(resolved).manifest.digest) {
          throw new Error("Caller-supplied digest does not match the catalog-bound digest.");
        }
      }
      return resolved;
    }
    const input = await this.#resolveInput(command.source, signal);
    if (command.source.kind === "catalog") {
      if (command.expectedDigest !== undefined && command.expectedDigest !== input.expectedDigest) {
        throw new Error("Caller-supplied digest does not match the catalog-bound digest.");
      }
      return normalizePluginPackage(input);
    }
    return normalizePluginPackage({
      ...input,
      expectedDigest: command.expectedDigest ?? input.expectedDigest,
    });
  }

  async searchCatalog(
    command: Extract<ExtensionCommand, { readonly kind: "search-catalog" }>,
    signal?: AbortSignal,
  ): Promise<{
    readonly entries: ReadonlyArray<ExtensionCatalogEntry>;
    readonly nextCursor?: string;
  }> {
    const query = command.query.toLocaleLowerCase("en-US");
    const entries = this.#catalog.flatMap((record) => {
      if (command.catalogId !== undefined && command.catalogId !== record.source.catalogId) {
        return [];
      }
      const { name, version, displayName } = record.displayMetadata;
      const haystack = `${name} ${displayName}`.toLocaleLowerCase("en-US");
      if (!haystack.includes(query)) return [];
      // Catalog metadata historically used Codex identity seeds. Keep that for
      // existing curated entries; Agent Plugins packages still normalize through
      // inspect/install using content-detected format.
      return [
        {
          extensionId:
            record.packageFormat === "agent-plugin"
              ? agentPluginExtensionId(record.source, name)
              : codexPluginExtensionId(name),
          packageId:
            record.packageFormat === "agent-plugin"
              ? agentPluginPackageId(record.source, name)
              : codexPluginPackageId(record.source, name),
          slug: name,
          displayName,
          version,
          digest: record.expectedDigest,
          source: record.source,
        } as ExtensionCatalogEntry,
      ];
    });
    const liveCatalog = this.#agentPluginCatalog;
    if (
      liveCatalog !== undefined &&
      (command.catalogId === undefined || command.catalogId === liveCatalog.catalogId)
    ) {
      try {
        const live = await liveCatalog.search(command.query, signal);
        entries.push(...live.entries);
      } catch (error) {
        // The in-memory curated results are independent of any live source: a
        // network failure (or the marketplace-fetches preference being off)
        // must not erase them. Surface the failure only when the live source
        // was the only possible answer, or when the caller canceled.
        if (entries.length === 0 || signal?.aborted === true) throw error;
      }
    }
    const start = command.cursor === undefined ? 0 : Number(command.cursor);
    if (!Number.isSafeInteger(start) || start < 0) throw new Error("Invalid catalog cursor.");
    const page = entries.slice(start, start + 50);
    return {
      entries: page,
      ...(start + page.length < entries.length ? { nextCursor: String(start + page.length) } : {}),
    };
  }

  async #resolveInput(source: ExtensionSource, signal?: AbortSignal): Promise<PluginPackageInput> {
    if (source.kind === "catalog") {
      const record = this.#catalog.find(
        (candidate) =>
          candidate.source.catalogId === source.catalogId &&
          candidate.source.entryId === source.entryId,
      );
      if (record === undefined) throw new Error("Catalog package is unavailable.");
      if (!sameSource(record.source, source)) throw new Error("Catalog package source changed.");
      if (record.curationBinding.sourceCommit !== record.upstreamReference.commit) {
        throw new Error(
          "Catalog curation binding source commit does not match the upstream reference.",
        );
      }
      const fetched = await fetchPinnedUpstreamPackage({
        reference: record.upstreamReference,
        source: record.source,
        appVersion: this.#appVersion,
        platform: this.#platform,
        ...(this.#fetch === undefined ? {} : { fetch: this.#fetch }),
        ...(signal === undefined ? {} : { signal }),
      });
      return packageInputFromFetched(fetched, record, this.#appVersion, this.#platform);
    }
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
    if (input.layout === "canvas-export-package") {
      const reading = readCanvasExportPackage(input);
      if (reading.status === "refused")
        throw new Error(`Canvas export package refused: ${reading.reason}.`);
      return reading.resolved;
    }
    if (input.layout === "cloud-machine-package") {
      const reading = readCloudMachinePackage(input);
      if (reading.status === "refused")
        throw new Error(`Cloud machine package refused: ${reading.reason}.`);
      return reading.resolved;
    }
    if (input.layout === "media-tool-package") {
      const reading = readMediaToolPackage(input);
      if (reading.status === "refused")
        throw new Error(`Media tool package refused: ${reading.reason}.`);
      return reading.resolved;
    }
    if (input.layout === "debug-adapter-package") {
      const reading = readDebugAdapterPackage(input);
      if (reading.status === "refused") throw new DebugAdapterPackageRefusedError(reading.reason);
      return reading.resolved;
    }
    if (input.layout === "language-server-package") {
      const reading = readLanguageServerPackage(input);
      if (reading.status === "refused") throw new LanguageServerPackageRefusedError(reading.reason);
      return reading.resolved;
    }
    const reading = readOutsideProviderDriverPackage(input);
    if (reading.status === "refused") throw new OutsideProviderDriverRefusedError(reading.reason);
    return reading.resolved;
  }
  if (isAgentPluginPackageInput(input)) {
    return normalizeAgentPluginPackage(input);
  }
  return normalizeCodexPluginPackage(input);
}

function isAgentPluginPackageInput(input: PluginPackageInput): input is AgentPluginPackageInput {
  if ("manifest" in input && input.manifest !== undefined) {
    return isAgentPluginsManifest(input.manifest);
  }
  return input.entries.some((entry) => entry.path === "plugin.json");
}

function packageInputFromFetched(
  fetched: {
    readonly source: ExtensionSource;
    readonly format: ResolvedExtensionPackage["format"];
    readonly archiveBytes: number;
    readonly manifest: unknown;
    readonly entries: ReadonlyArray<ExtensionArchiveEntry>;
  },
  record: CuratedBuildIosAppsCatalogSource,
  appVersion: string,
  platform: NodeJS.Platform,
): PluginPackageInput {
  if (isAgentPluginsManifest(fetched.manifest) || hasAgentPluginsRoot(fetched.entries)) {
    return {
      source: fetched.source,
      format: fetched.format,
      archiveBytes: fetched.archiveBytes,
      entries: fetched.entries,
      expectedDigest: record.expectedDigest,
      curationBinding: record.curationBinding,
      appVersion,
      platform,
    };
  }
  return {
    source: fetched.source,
    format: fetched.format,
    archiveBytes: fetched.archiveBytes,
    manifest: fetched.manifest,
    entries: fetched.entries,
    expectedDigest: record.expectedDigest,
    curationBinding: record.curationBinding,
    appVersion,
    platform,
  };
}

function hasAgentPluginsRoot(entries: ReadonlyArray<ExtensionArchiveEntry>): boolean {
  const entry = entries.find((candidate) => candidate.path === "plugin.json");
  if (entry?.content === undefined) return false;
  try {
    return isAgentPluginsManifest(JSON.parse(new TextDecoder().decode(entry.content)));
  } catch {
    return false;
  }
}

function sameSource(left: ExtensionSource, right: ExtensionSource): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "catalog" && right.kind === "catalog") {
    return left.catalogId === right.catalogId && left.entryId === right.entryId;
  }
  return "sourceRef" in left && "sourceRef" in right && left.sourceRef === right.sourceRef;
}
