import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import {
  sandboxToolPolicy,
  registerSandboxCleanup,
  activeSandboxPolicy,
} from "../process/sandboxRuntimePolicy";
import type { EventActor } from "@octant/contracts";
import {
  INTELLIGENCE_METHODS,
  INTELLIGENCE_CAPABILITIES,
  intelligenceItems,
} from "./languageIntelligence";
import type {
  CodeIntelligenceFeature,
  CodeIntelligenceAnswer,
} from "@octant/contracts/code-language";
import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { Schema } from "effect";
import type {
  CodeCheckoutId,
  CodeCheckoutIdentity,
  CodeFileChangeNotice,
  CodeFileId,
  CodeLanguageServerPresetId,
  CodeRelativePath,
  ThreadWithCheckout,
  ThreadId,
  DiagnosticLanguageServers,
  ProjectId,
  WindowId,
} from "@octant/contracts";
import { decodeCodeProjectFilePath } from "@octant/contracts";
import {
  CodeLanguageRefusalReason,
  MAX_CODE_LANGUAGE_DOCUMENT_TEXT_LENGTH,
  type CodeLanguageApprovalRequest,
  type CodeLanguageApprovalResult,
  type CodeLanguageDocumentRequest,
  type CodeLanguageDocumentResult,
  type CodeLanguagePosition,
  type CodeLanguageReadRequest,
  type CodeLanguageReadResult,
  type CodeLanguageRefusalReason as CodeLanguageRefusalReasonType,
  type CodeLanguageReferenceSupport,
  type CodeLanguageUnavailableReason,
} from "@octant/contracts/code-language";
import type { ExtensionLanguageServerClass } from "@octant/contracts/extensions";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import {
  actsAsHostPerson,
  decideAgentReadThroughRepositoryTooling,
  decideLanguageServerLaunch,
  type LanguageServerHostPlatform,
  type PrincipalKind,
} from "@octant/domain";
import { readConfinedCodeFile } from "./codeConfinedFileRead";
import { secretGuardRefusal } from "../process/secretGuard";
import { languageEditPreview } from "./languageEditPreview";
import { CodeFileListingService } from "./codeFileListingService";
import { boundedDiagnosticMessage } from "./languageServerResults";
import { foldersHoldCoveredFile } from "./codeLanguageCoverage";
import { liveCodeTestSourcePort, type CodeTestSourcePort } from "./codeDirectoryPort";
import { joinCodePath, resolveContainedPath } from "./codePathConfinement";
import { pathInResolvedRoot, type CodeFolderRootResolution } from "./codeProjectFolderRoot";
import {
  LANGUAGE_SERVER_FRAME_CAP_BYTES,
  LanguageServerConnection,
  type LanguageServerLogEntry,
  type LanguageServerLogLevel,
  type LanguageServerResponse,
} from "./languageServerConnection";
import type {
  LanguageServerLaunchInput,
  LanguageServerLaunchOutcome,
  LanguageServerProcess,
} from "./languageServerProcess";
import { toDefinitionTargets, toDiagnostics, toReferenceTargets } from "./languageServerResults";

/**
 * Language reads for checkout threads, answered by confined language servers the
 * host starts on demand. Canonical: docs/design/language-services.md.
 *
 * Every request is authorized when it runs, and every authority check runs
 * before the launch decision is consulted, so a refused request never starts
 * a server. One server serves one checkout for one component and class;
 * threads on that checkout share it and are each checked on their own. A
 * server starts when an authorized caller opens a document in a language an
 * effective component declares, and stops when nothing has used it for the
 * idle period, when its checkout or last active thread goes, when its
 * component stops being effective, or when the host stops.
 */

export const LANGUAGE_REQUEST_DEADLINE_MS = 10_000;
export const LANGUAGE_SERVER_IDLE_MS = 10 * 60 * 1_000;
/** The extension supervisor's crash budget: two restarts a minute. */
const MAX_CRASH_RESTARTS = 2;
const CRASH_WINDOW_MS = 60_000;
const STOP_GRACE_MS = 2_000;
const SWEEP_INTERVAL_MS = 60_000;
/** Room for the JSON-RPC envelope around a document's text. */
const FRAME_ENVELOPE_BYTES = 64 * 1024;
/** Bounded in-memory ring buffer for `window/logMessage` entries shown under Diagnostics. */
export const MAX_LANGUAGE_SERVER_LOG_ENTRIES = 200;
const CACHE_INDEX_FILENAME = "cache-index.json";
const CACHE_KEY_SHAPE = /^[a-f0-9]{32}$/;
const isCodeLanguageRefusalReason = Schema.is(CodeLanguageRefusalReason);

/** One redacted, bounded `window/logMessage` entry kept in memory for Diagnostics. */
export interface LanguageServerDiagnosticLogEntry {
  readonly timestamp: string;
  readonly level: LanguageServerLogLevel;
  readonly launchClass: ExtensionLanguageServerClass;
  readonly message: string;
}

/** Language-server lifecycle counts and bounded log entries for Diagnostics. */
export interface LanguageServerDiagnosticsSnapshot {
  readonly running: number;
  readonly starts: number;
  readonly crashes: number;
  readonly refusals: ReadonlyArray<{
    readonly reason: CodeLanguageRefusalReasonType;
    readonly count: number;
  }>;
  readonly logs: ReadonlyArray<LanguageServerDiagnosticLogEntry>;
}

interface CacheIndexEntry {
  readonly checkoutId: string;
  readonly componentKey: string;
}

/**
 * Octant's own table from file name to Language Server Protocol language.
 * Repository configuration never changes which language a file is, so it
 * never chooses which server reads it. The identifiers are the ones the
 * protocol's specification lists, so a server a person adds declares the same
 * names. A `.h` header reads as C.
 */
const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "typescriptreact",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascriptreact",
  ".c": "c",
  ".h": "c",
  ".cc": "cpp",
  ".cpp": "cpp",
  ".cxx": "cpp",
  ".hh": "cpp",
  ".hpp": "cpp",
  ".hxx": "cpp",
  ".cs": "csharp",
  ".css": "css",
  ".dart": "dart",
  ".ex": "elixir",
  ".exs": "elixir",
  ".erl": "erlang",
  ".go": "go",
  ".html": "html",
  ".java": "java",
  ".json": "json",
  ".lua": "lua",
  ".md": "markdown",
  ".m": "objective-c",
  ".mm": "objective-cpp",
  ".php": "php",
  ".py": "python",
  ".pyi": "python",
  ".rb": "ruby",
  ".rs": "rust",
  ".scala": "scala",
  ".scss": "scss",
  ".sh": "shellscript",
  ".bash": "shellscript",
  ".sql": "sql",
  ".swift": "swift",
  ".xml": "xml",
  ".yaml": "yaml",
  ".yml": "yaml",
};

/** An effective `language-server` component, resolved by the host. */
export interface CodeLanguageServerComponent {
  /** Only the host's built-in presets select tool-specific launch behavior. */
  readonly presetId?: CodeLanguageServerPresetId;
  /** Names the component across restarts: its extension and component ids. */
  readonly componentKey: string;
  /**
   * Names the reviewed package state a shell-command approval covers: the
   * component with its package digest and lifecycle version. Any later change
   * to the package gives it a new key, so an approval never carries over to
   * an update, a switch turned back on, or trust given again.
   */
  readonly approvalKey: string;
  readonly languages: ReadonlyArray<string>;
  readonly launchClass: ExtensionLanguageServerClass;
  /**
   * The absolute path of the binary to run, resolved at every start for the
   * folder the server reads. An installed server's resolves only once its
   * stored package still matches the digest the person reviewed; undefined
   * means it does not, and the start fails without running anything.
   */
  readonly executable: (serverRoot: string) => Promise<string | undefined>;
  readonly args: ReadonlyArray<string>;
  /**
   * The component's own install, readable to the server. Absent when the
   * binary is found inside the folder the server reads, which the launch
   * already binds.
   */
  readonly installRoot?: string;
  /** The diagnostic source label used when the server's own label is unusable. */
  readonly sourceLabel: string;
  /**
   * How the same server runs from the Project's own copy of its toolchain,
   * for a Project whose "Use the Project's own toolchain" setting is on.
   * That copy is a program the repository supplies, so the server it gives
   * is `repo-tooling` whatever this component's class: approved per checkout,
   * refused in Plan, started only by the person at the machine. Absent for a
   * component with no such copy, which the setting leaves as it is.
   */
  readonly projectToolchain?: {
    /**
     * The copy's binary inside the folder the server reads, resolved at every
     * start; undefined when the folder holds none, and the start then fails
     * without falling back to another copy.
     */
    readonly executable: (serverRoot: string) => Promise<string | undefined>;
  };
}

export interface CodeLanguageAuthority {
  readonly readThread: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  readonly readThreads: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readCheckout: (checkoutId: CodeCheckoutId) => CodeCheckoutIdentity | undefined;
  /**
   * The canonical real path of the folder a thread's checkout is, read on the
   * host with no window; undefined when it cannot be told.
   */
  readonly readThreadFolder: (thread: ThreadWithCheckout) => string | undefined;
  /** Reach: a local window's Project binding, or a paired device's Code reach. */
  readonly canAccessProject: (scopeId: WindowId, projectId: ProjectId) => boolean;
  /**
   * Whether a previously authorized scope is still live and reaches this
   * Project, judged independently of any active request's AsyncLocalStorage
   * context (for sweeps and crash restarts). Defaults to `canAccessProject`
   * when omitted.
   */
  readonly canAccessProjectLive?: (scopeId: WindowId, projectId: ProjectId) => boolean;
  readonly effectiveThread: (scopeId: WindowId, thread: ThreadWithCheckout) => ThreadWithCheckout;
  readonly resolveRoot: (
    scopeId: WindowId,
    thread: ThreadWithCheckout,
    checkout: CodeCheckoutIdentity,
    relativePath: CodeRelativePath,
  ) => Promise<CodeFolderRootResolution | undefined> | CodeFolderRootResolution | undefined;
}

export interface CodeLanguageCaller {
  readonly scopeId: WindowId;
  readonly principal: PrincipalKind;
  /** Who the journal names for what this caller approves; absent means the person at this host. */
  readonly actor?: EventActor | undefined;
  /** Host-owned original request proof; never decoded from a document or read body. */
  readonly isCurrent?: () => boolean;
}

/** The shell-command approvals `repo-tooling` servers need, journaled per Project. */
export interface CodeLanguageApprovals {
  readonly holds: (subject: {
    readonly projectId: ProjectId;
    readonly checkoutId: CodeCheckoutId;
    readonly component: string;
  }) => boolean;
  readonly record: (
    subject: {
      readonly projectId: ProjectId;
      readonly checkoutId: CodeCheckoutId;
      readonly component: string;
      readonly scope: CodeLanguageApprovalRequest["scope"];
    },
    actor?: EventActor,
  ) => "recorded" | "not-recorded";
}

/**
 * An agent's read, for a turn on a window. It names the file by its
 * checkout-relative path: an agent holds no editor document, so it has no file
 * reference to name.
 */
export type CodeLanguageAgentRead =
  | {
      readonly kind: "diagnostics";
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly path: CodeRelativePath;
    }
  | {
      readonly kind: "definition";
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly path: CodeRelativePath;
      readonly position: CodeLanguagePosition;
    }
  | {
      readonly kind: "references";
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly path: CodeRelativePath;
      readonly position: CodeLanguagePosition;
      readonly includeDeclaration: boolean;
    };

/**
 * What an agent's read answers: a language read, or one of two answers only
 * an agent gets. `too-large` is a saved file past the server's frame.
 * `unsaved-edits` is a file an editor holds with text other than the saved
 * file's, which the agent's read never replaces and never answers from.
 * `repositoryTooling` marks an answer a `repo-tooling` server computed: the
 * repository's own programs wrote it, so it is outside content to the thread.
 */
export type CodeLanguageAgentReadResult =
  | (CodeLanguageReadResult & { readonly repositoryTooling?: true })
  | { readonly status: "too-large" }
  | { readonly status: "unsaved-edits" };

/** Optional timing and cancellation bounds for an agent's language read. */
export interface CodeLanguageAgentReadOptions {
  /** Maximum time to wait for server startup and diagnostics, in milliseconds. */
  readonly deadlineMs?: number;
  /**
   * Wait for a push-only server to publish diagnostics for the updated document
   * instead of answering `starting` immediately.
   */
  readonly waitForPushed?: boolean;
  readonly signal?: AbortSignal;
}

/**
 * Marks a document hold as an agent's, beside the editor's file references
 * (which are UUIDs), so a hold can tell whether an editor still has the text.
 */
const AGENT_HOLDER_PREFIX = "agent:";

export interface CodeLanguageServiceOptions {
  readonly authority: CodeLanguageAuthority;
  /**
   * Absent on a host that records no approvals: every `repo-tooling` server
   * there is refused `approval-required`, and an approval is not recorded.
   */
  readonly approvals?: CodeLanguageApprovals;
  /**
   * Whether a thread has taken in outside content. A `repo-tooling` server's
   * Project rules are suspended while any active thread that can write its
   * folder has; absent, or a read that throws, counts as tainted.
   */
  readonly threadTainted?: (threadId: ThreadId) => boolean;
  /** The `language-server` components effective in Code right now. */
  readonly components: () => ReadonlyArray<CodeLanguageServerComponent>;
  /**
   * Components that would serve Code but that the person turned off in
   * Settings › Editor & terminal. They contribute nothing; a file only they would read is
   * answered `turned-off` so the editor can say where the switch is.
   */
  readonly turnedOffComponents?: () => ReadonlyArray<CodeLanguageServerComponent>;
  /**
   * Whether a checkout Project's "Use the Project's own toolchain" setting is on.
   * Absent, or a read that throws, counts as off: the bundled copy serves.
   */
  readonly usesProjectToolchain?: (projectId: ProjectId) => boolean;
  readonly processes: {
    readonly launch: (input: LanguageServerLaunchInput) => Promise<LanguageServerLaunchOutcome>;
  };
  readonly platform: LanguageServerHostPlatform;
  /**
   * A thread's resolved Strict value. On Windows a server runs unconfined for
   * a thread outside Strict and is refused under it. Absent, or a read that
   * throws, counts as Strict.
   */
  readonly threadStrict?: (threadId: ThreadId) => boolean;
  /** Parent directory of every server's private cache. */
  readonly cacheRoot: string;
  /** Confines every path, and reads the saved file an agent's read names. */
  readonly files?: CodeTestSourcePort;
  /** Feeds `workspace/didChangeWatchedFiles` to servers that register for it. */
  readonly watcher?: {
    readonly watch: (request: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly rootPath: string;
      readonly signal?: AbortSignal;
    }) => AsyncIterable<CodeFileChangeNotice>;
  };
  readonly now?: () => number;
  readonly limits?: Partial<{
    readonly requestDeadlineMs: number;
    readonly idleMs: number;
    readonly maxCrashRestarts: number;
    readonly crashWindowMs: number;
    readonly stopGraceMs: number;
  }>;
}

type ServerState = "stopped" | "starting" | "ready" | "crashed";
type StartOutcome = "ready" | "crashed" | "confinement-unavailable";

interface OpenDocument {
  readonly uri: string;
  /** The path as the request named it: absolute for a file in an extra folder. */
  readonly path: CodeRelativePath;
  /** The path inside the server's root, which `path` is unless the file is in an extra folder. */
  readonly local: CodeRelativePath;
  readonly languageId: string;
  text: string;
  version: number;
  /** Ephemeral acknowledgement for this document on this connection; never authority. */
  revision: string;
  /** The file references holding it open; threads on one checkout share it. */
  readonly holders: Set<string>;
  lastTouched: number;
}

interface ServerRecord {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly key: string;
  readonly checkoutId: CodeCheckoutId;
  readonly projectId: ProjectId;
  readonly component: CodeLanguageServerComponent;
  readonly rootPath: string;
  readonly rootIdentity: CodeFolderRootResolution["rootIdentity"];
  /** Whether the root is an extra folder: it has no checkout to watch, and its own server. */
  readonly extraFolder: boolean;
  /** A thread on the checkout, to label the file watch the server is fed from. */
  readonly watchThreadId: ThreadId;
  state: ServerState;
  generation: number;
  starting: Promise<StartOutcome> | undefined;
  retiring: Promise<void> | undefined;
  removeSandboxCleanup: (() => void) | undefined;
  process: LanguageServerProcess | undefined;
  connection: LanguageServerConnection | undefined;
  pullsDiagnostics: boolean;
  referencesSupport: CodeLanguageReferenceSupport;
  renameSupport: CodeLanguageReferenceSupport;
  quickFixesSupport: CodeLanguageReferenceSupport;
  intelligence: ReadonlyArray<CodeIntelligenceFeature>;
  watch: AbortController | undefined;
  readonly documents: Map<string, OpenDocument>;
  readonly pushed: Map<string, ReadonlyArray<unknown>>;
  readonly pushedWaiters: Map<string, Set<() => void>>;
  /**
   * Window/thread pairs that authorized this `repo-tooling` server at Full
   * access without a recorded approval. Re-checked against live effective
   * posture on crash restarts and sweeps so leaving Full access or revoking
   * the window stops an unapproved server.
   */
  readonly fullAccessScopes: Map<
    string,
    { readonly scopeId: WindowId; readonly threadId: ThreadId }
  >;
  crashTimes: number[];
  lastActivity: number;
}

interface DocumentReference {
  readonly serverKey: string;
  readonly uri: string;
  readonly threadId: ThreadId;
  readonly checkoutId: CodeCheckoutId;
}

type Authorized =
  | {
      readonly status: "authorized";
      readonly thread: ThreadWithCheckout;
      readonly checkout: CodeCheckoutIdentity;
    }
  | { readonly status: "refused"; readonly reason: CodeLanguageRefusalReason };

type Served =
  | { readonly status: "served"; readonly record: ServerRecord }
  | { readonly status: "refused"; readonly reason: CodeLanguageRefusalReason }
  | { readonly status: "unavailable"; readonly reason: CodeLanguageUnavailableReason };

export class CodeLanguageService {
  readonly #authority: CodeLanguageAuthority;
  readonly #approvals: CodeLanguageApprovals | undefined;
  readonly #threadTainted: (threadId: ThreadId) => boolean;
  readonly #components: () => ReadonlyArray<CodeLanguageServerComponent>;
  readonly #turnedOffComponents: () => ReadonlyArray<CodeLanguageServerComponent>;
  readonly #usesProjectToolchain: (projectId: ProjectId) => boolean;
  readonly #processes: CodeLanguageServiceOptions["processes"];
  readonly #platform: LanguageServerHostPlatform;
  readonly #threadStrict: (threadId: ThreadId) => boolean;
  readonly #cacheRoot: string;
  readonly #files: CodeTestSourcePort;
  readonly #watcher: CodeLanguageServiceOptions["watcher"];
  readonly #now: () => number;
  readonly #requestDeadlineMs: number;
  readonly #idleMs: number;
  readonly #maxCrashRestarts: number;
  readonly #crashWindowMs: number;
  readonly #stopGraceMs: number;
  readonly #servers = new Map<string, ServerRecord>();
  readonly #retiring = new Set<Promise<void>>();
  readonly #documents = new Map<string, DocumentReference>();
  readonly #logs: LanguageServerDiagnosticLogEntry[] = [];
  readonly #refusals = new Map<CodeLanguageRefusalReasonType, number>();
  #starts = 0;
  #crashes = 0;
  #cacheIndexOp: Promise<void> = Promise.resolve();
  #sweepTimer: ReturnType<typeof setInterval> | undefined;
  #closed = false;

  constructor(options: CodeLanguageServiceOptions) {
    this.#authority = options.authority;
    this.#approvals = options.approvals;
    this.#threadTainted = options.threadTainted ?? (() => true);
    this.#components = options.components;
    this.#turnedOffComponents = options.turnedOffComponents ?? (() => []);
    this.#usesProjectToolchain = options.usesProjectToolchain ?? (() => false);
    this.#processes = options.processes;
    this.#platform = options.platform;
    this.#threadStrict = options.threadStrict ?? (() => true);
    this.#cacheRoot = options.cacheRoot;
    this.#files = options.files ?? liveCodeTestSourcePort;
    this.#watcher = options.watcher;
    this.#now = options.now ?? Date.now;
    this.#requestDeadlineMs = options.limits?.requestDeadlineMs ?? LANGUAGE_REQUEST_DEADLINE_MS;
    this.#idleMs = options.limits?.idleMs ?? LANGUAGE_SERVER_IDLE_MS;
    this.#maxCrashRestarts = options.limits?.maxCrashRestarts ?? MAX_CRASH_RESTARTS;
    this.#crashWindowMs = options.limits?.crashWindowMs ?? CRASH_WINDOW_MS;
    this.#stopGraceMs = options.limits?.stopGraceMs ?? STOP_GRACE_MS;
  }

  /** Runs {@link sweep} on a timer until {@link close}. */
  startSweeping(intervalMs = SWEEP_INTERVAL_MS): void {
    if (this.#closed || this.#sweepTimer !== undefined) return;
    this.#sweepTimer = setInterval(() => void this.sweep().catch(() => undefined), intervalMs);
    this.#sweepTimer.unref?.();
  }

  /**
   * Lifecycle counts and bounded `window/logMessage` ring buffer for
   * Diagnostics. Carries no checkout paths, file content, or secrets.
   */
  diagnostics(): LanguageServerDiagnosticsSnapshot {
    let running = 0;
    for (const record of this.#servers.values()) {
      if (record.state === "ready" || record.state === "starting") running += 1;
    }
    const refusals = [...this.#refusals.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([reason, count]) => ({ reason, count }));
    return {
      running,
      starts: this.#starts,
      crashes: this.#crashes,
      refusals,
      logs: [...this.#logs],
    };
  }

  /**
   * Counts only, for redacted failure-anchored diagnostics packets; absent
   * until a server has started, crashed, or been refused.
   */
  diagnosticsCounts(): DiagnosticLanguageServers | undefined {
    const snapshot = this.diagnostics();
    if (snapshot.starts === 0 && snapshot.crashes === 0 && snapshot.refusals.length === 0) {
      return undefined;
    }
    return {
      starts: snapshot.starts,
      crashes: snapshot.crashes,
      refusals: snapshot.refusals,
    };
  }

  /**
   * Stops any running servers for `checkoutId` and removes their private cache
   * directories under `cacheRoot`. Returns how many cache directories were
   * removed.
   */
  async removeCheckoutCache(checkoutId: CodeCheckoutId | string): Promise<number> {
    const id = String(checkoutId);
    const matchingRecords = [...this.#servers.values()].filter(
      (record) => String(record.checkoutId) === id,
    );
    await Promise.all(matchingRecords.map((record) => this.#retire(record)));
    return this.#removeCachesWhere(
      (entry) => entry.checkoutId === id,
      matchingRecords.map((record) => record.key),
    );
  }

  /**
   * Stops any running servers belonging to an uninstalled language-server
   * component (or its package id prefix `<extensionId>:`) and removes their
   * private cache directories under `cacheRoot`.
   */
  async removeComponentCache(componentOrExtensionId: string): Promise<number> {
    const matches = (componentKey: string) =>
      componentKey === componentOrExtensionId ||
      componentKey.startsWith(`${componentOrExtensionId}:`);
    const matchingRecords = [...this.#servers.values()].filter((record) =>
      matches(record.component.componentKey),
    );
    await Promise.all(matchingRecords.map((record) => this.#retire(record)));
    return this.#removeCachesWhere(
      (entry) => matches(entry.componentKey),
      matchingRecords.map((record) => record.key),
    );
  }

  #observeRefusal<T extends { readonly status: string; readonly reason?: unknown }>(result: T): T {
    if (result.status === "refused" && isCodeLanguageRefusalReason(result.reason)) {
      this.#refusals.set(result.reason, (this.#refusals.get(result.reason) ?? 0) + 1);
    }
    return result;
  }

  #recordLogMessage(record: ServerRecord, entry: LanguageServerLogEntry): void {
    // Path and secret redaction already ran inside `LanguageServerConnection`
    // before length bounding so truncation cannot split a path or quoted secret.
    if (entry.message.trim().length === 0) return;
    if (this.#logs.length >= MAX_LANGUAGE_SERVER_LOG_ENTRIES) {
      this.#logs.shift();
    }
    this.#logs.push({
      timestamp: new Date(this.#now()).toISOString(),
      level: entry.level,
      launchClass: record.component.launchClass,
      message: entry.message,
    });
  }

  #enqueueCacheIndex<T>(work: () => Promise<T>): Promise<T> {
    const run = this.#cacheIndexOp.then(work, work);
    this.#cacheIndexOp = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #readCacheIndex(): Promise<Record<string, CacheIndexEntry>> {
    try {
      const raw = await readFile(join(this.#cacheRoot, CACHE_INDEX_FILENAME), "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      const entries: Record<string, CacheIndexEntry> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (
          CACHE_KEY_SHAPE.test(key) &&
          typeof value === "object" &&
          value !== null &&
          typeof (value as { checkoutId?: unknown }).checkoutId === "string" &&
          typeof (value as { componentKey?: unknown }).componentKey === "string"
        ) {
          entries[key] = {
            checkoutId: (value as { checkoutId: string }).checkoutId,
            componentKey: (value as { componentKey: string }).componentKey,
          };
        }
      }
      return entries;
    } catch {
      return {};
    }
  }

  async #writeCacheIndex(entries: Readonly<Record<string, CacheIndexEntry>>): Promise<void> {
    try {
      await mkdir(this.#cacheRoot, { recursive: true, mode: 0o700 });
      const indexPath = join(this.#cacheRoot, CACHE_INDEX_FILENAME);
      await writeFile(indexPath, JSON.stringify(entries), { encoding: "utf8", mode: 0o600 });
      await chmod(indexPath, 0o600).catch(() => undefined);
    } catch {
      // Cache index write failure never blocks serving or cleanup.
    }
  }

  #recordCacheEntry(key: string, checkoutId: string, componentKey: string): void {
    if (!CACHE_KEY_SHAPE.test(key)) return;
    void this.#enqueueCacheIndex(async () => {
      const index = await this.#readCacheIndex();
      if (index[key]?.checkoutId === checkoutId && index[key]?.componentKey === componentKey) {
        return;
      }
      index[key] = { checkoutId, componentKey };
      await this.#writeCacheIndex(index);
    });
  }

  #removeCachesWhere(
    predicate: (entry: CacheIndexEntry) => boolean,
    extraKeys: ReadonlyArray<string> = [],
  ): Promise<number> {
    return this.#enqueueCacheIndex(async () => {
      const index = await this.#readCacheIndex();
      const toRemove = new Set<string>();
      for (const key of extraKeys) {
        if (CACHE_KEY_SHAPE.test(key)) toRemove.add(key);
      }
      for (const [key, entry] of Object.entries(index)) {
        if (CACHE_KEY_SHAPE.test(key) && predicate(entry)) {
          toRemove.add(key);
        }
      }
      if (toRemove.size === 0) return 0;
      let removed = 0;
      for (const key of toRemove) {
        delete index[key];
        const directory = join(this.#cacheRoot, key);
        try {
          await rm(directory, { recursive: true, force: true });
          removed += 1;
        } catch {
          // Best-effort cleanup of one cache folder never blocks others.
        }
      }
      await this.#writeCacheIndex(index);
      return removed;
    });
  }

  async syncDocument(
    caller: CodeLanguageCaller,
    request: CodeLanguageDocumentRequest,
  ): Promise<CodeLanguageDocumentResult> {
    return this.#observeRefusal(await this.#syncDocumentInner(caller, request));
  }

  async #syncDocumentInner(
    caller: CodeLanguageCaller,
    request: CodeLanguageDocumentRequest,
  ): Promise<CodeLanguageDocumentResult> {
    const authorized = this.#authorize(caller, request.threadId, request.checkoutId);
    if (authorized.status === "refused") return authorized;
    if (request.kind === "open") return this.#open(caller, authorized, request);

    const reference = this.#documentReference(request);
    if (reference === undefined) return { status: "refused", reason: "file-outside-thread" };
    const scope = {
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      fileId: request.fileId,
    };
    const record = this.#servers.get(reference.serverKey);
    const document = record?.documents.get(reference.uri);
    if (record === undefined || document === undefined) {
      this.#documents.delete(String(request.fileId));
      return { status: "refused", reason: "file-outside-thread" };
    }
    if (request.kind === "close") {
      this.#release(record, document, String(request.fileId));
      return {
        status: "synced",
        ...scope,
        documentVersion: document.version,
        documentRevision: document.revision,
      };
    }
    if (request.expectedRevision !== undefined) {
      // Foreground reference preparation must not become an implicit restart.
      if (caller.isCurrent === undefined) return { status: "refused", reason: "no-reach" };
      if (document.revision !== request.expectedRevision) return { status: "stale" };
      if (!fitsFrame(request.text)) return { status: "too-large", ...scope };
      const connection = record.connection;
      const generation = record.generation;
      const admitted = await this.#readFeature(caller, { kind: "capabilities", ...scope });
      const fresh = this.#authorize(caller, request.threadId, request.checkoutId);
      if (fresh.status === "refused") return fresh;
      if (admitted.status === "refused" || admitted.status === "unavailable") return admitted;
      if (
        admitted.status !== "capabilities" ||
        (admitted.references !== "supported" &&
          admitted.rename !== "supported" &&
          admitted.quickFixes !== "supported") ||
        fresh.thread.projectId !== authorized.thread.projectId ||
        fresh.thread.bindingRevisionId !== authorized.thread.bindingRevisionId ||
        this.#documentReference(request) !== reference ||
        this.#servers.get(record.key) !== record ||
        record.documents.get(reference.uri) !== document ||
        record.state !== "ready" ||
        record.generation !== generation ||
        connection === undefined ||
        connection.closed ||
        record.connection !== connection ||
        document.revision !== request.expectedRevision
      )
        return { status: "stale" };
      const chosen = this.#componentFor(document.path, fresh.thread.projectId);
      if (chosen.status === "refused") return chosen;
      if (
        chosen.component.componentKey !== record.component.componentKey ||
        chosen.component.approvalKey !== record.component.approvalKey
      )
        return { status: "stale" };
      const decision = decideLanguageServerLaunch({
        launchClass: chosen.component.launchClass,
        posture: fresh.thread.executionPolicy,
        platform: this.#platform,
        strict: this.#strictOf(fresh.thread.id),
        startedBy: caller.principal,
        shellCommandApproval: this.#approvalHolds(
          fresh.thread.projectId,
          fresh.checkout.id,
          chosen.component,
        )
          ? "granted"
          : "absent",
      });
      if (decision.status === "refused") return decision;
      document.text = request.text;
      document.version += 1;
      document.revision = randomUUID();
      document.lastTouched = this.#now();
      connection.notify("textDocument/didChange", {
        textDocument: { uri: document.uri, version: document.version },
        contentChanges: [{ text: document.text }],
      });
      return {
        status: "synced",
        ...scope,
        documentVersion: document.version,
        documentRevision: document.revision,
      };
    }
    // The change goes to the server that owns the document: an extra folder's
    // document is served from its own folder, not from the checkout.
    const contained = await this.#containedRoot(caller, authorized, document.path);
    if (contained.status === "refused") return contained;
    const served = await this.#serve(caller, authorized, document.path, "existing", contained.root);
    if (served.status !== "served") return served;
    if (!fitsFrame(request.text)) return { status: "too-large", ...scope };
    document.text = request.text;
    document.version += 1;
    document.revision = randomUUID();
    document.lastTouched = this.#now();
    served.record.connection?.notify("textDocument/didChange", {
      textDocument: { uri: document.uri, version: document.version },
      contentChanges: [{ text: document.text }],
    });
    return {
      status: "synced",
      ...scope,
      documentVersion: document.version,
      documentRevision: document.revision,
    };
  }

  async read(
    caller: CodeLanguageCaller,
    request: CodeLanguageReadRequest,
  ): Promise<CodeLanguageReadResult> {
    return this.#observeRefusal(await this.#readInner(caller, request));
  }

  async #readInner(
    caller: CodeLanguageCaller,
    request: CodeLanguageReadRequest,
  ): Promise<CodeLanguageReadResult> {
    if (
      request.kind === "references" ||
      request.kind === "capabilities" ||
      request.kind === "rename" ||
      request.kind === "quick-fixes" ||
      request.kind === "intelligence"
    )
      return this.#readFeature(caller, request);
    const authorized = this.#authorize(caller, request.threadId, request.checkoutId);
    if (authorized.status === "refused") return authorized;
    const reference = this.#documentReference(request);
    const document =
      reference === undefined
        ? undefined
        : this.#servers.get(reference.serverKey)?.documents.get(reference.uri);
    if (document === undefined) return { status: "refused", reason: "file-outside-thread" };
    // Containment is judged again now: the file the document names may have
    // been replaced by a link out of the checkout since it was opened.
    const contained = await this.#containedRoot(caller, authorized, document.path);
    if (contained.status === "refused") return contained;
    const served = await this.#serve(caller, authorized, document.path, "existing", contained.root);
    if (served.status !== "served") return served;
    const { record } = served;
    // A server replaced while this read waited holds none of the old documents.
    if (record.documents.get(document.uri) !== document) {
      return { status: "refused", reason: "file-outside-thread" };
    }
    return this.#answer(record, document, request, {
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      fileId: request.fileId,
    });
  }

  #referencesSupport(record: ServerRecord, document: OpenDocument): CodeLanguageReferenceSupport {
    const registered =
      record.connection?.referencesRegistrationSupport(document.languageId) ?? "unsupported";
    if (registered === "supported" || record.referencesSupport === "supported") return "supported";
    return registered === "unknown" || record.referencesSupport === "unknown"
      ? "unknown"
      : "unsupported";
  }

  /** New companion features retain the acknowledged document and caller through every await. */
  async #readFeature(
    caller: CodeLanguageCaller,
    request: Extract<
      CodeLanguageReadRequest,
      { readonly kind: "references" | "capabilities" | "rename" | "quick-fixes" | "intelligence" }
    >,
  ): Promise<CodeLanguageReadResult> {
    const deadline = performance.now() + this.#requestDeadlineMs;
    const controller = new AbortController();
    const expired = () => controller.signal.aborted || performance.now() >= deadline;
    const timeout: CodeLanguageReadResult = { status: "unavailable", reason: "timed-out" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const operation = async (): Promise<CodeLanguageReadResult> => {
      const authorized = this.#authorize(caller, request.threadId, request.checkoutId);
      if (authorized.status === "refused") return authorized;
      const reference = this.#documentReference(request);
      const originalRecord =
        reference === undefined ? undefined : this.#servers.get(reference.serverKey);
      const document =
        reference === undefined ? undefined : originalRecord?.documents.get(reference.uri);
      if (document === undefined || originalRecord === undefined)
        return { status: "refused", reason: "file-outside-thread" };
      const version = document.version;
      const revision = document.revision;
      if (
        request.kind !== "capabilities" &&
        (version !== request.expectedVersion || revision !== request.expectedRevision)
      )
        return { status: "stale" };
      const contained = await this.#containedRoot(caller, authorized, document.path);
      if (expired()) return timeout;
      const fresh = this.#authorize(caller, request.threadId, request.checkoutId);
      if (fresh.status === "refused") return fresh;
      if (contained.status === "refused") return contained;
      if (
        fresh.thread.projectId !== authorized.thread.projectId ||
        fresh.thread.bindingRevisionId !== authorized.thread.bindingRevisionId
      )
        return { status: "stale" };
      // These reads consume the initialized document. Only open/sync may
      // start or retarget a server when its component or folder changes.
      const record = originalRecord;
      if (
        contained.root.rootPath !== record.rootPath ||
        contained.root.rootIdentity.device !== record.rootIdentity.device ||
        contained.root.rootIdentity.inode !== record.rootIdentity.inode
      )
        return { status: "stale" };
      const chosen = this.#componentFor(document.path, fresh.thread.projectId);
      if (chosen.status === "refused") return chosen;
      if (
        chosen.component.componentKey !== record.component.componentKey ||
        chosen.component.approvalKey !== record.component.approvalKey
      )
        return { status: "stale" };
      const admission = decideLanguageServerLaunch({
        launchClass: chosen.component.launchClass,
        posture: fresh.thread.executionPolicy,
        platform: this.#platform,
        strict: this.#strictOf(fresh.thread.id),
        startedBy: caller.principal,
        shellCommandApproval: this.#approvalHolds(
          fresh.thread.projectId,
          fresh.checkout.id,
          chosen.component,
        )
          ? "granted"
          : "absent",
      });
      if (admission.status === "refused") return admission;
      if (record.state !== "ready" || record.connection === undefined || record.connection.closed)
        return {
          status: "unavailable",
          reason: record.state === "crashed" ? "crashed" : "starting",
        };
      const generation = record.generation;
      const connection = record.connection;
      const current = (): boolean =>
        !expired() &&
        document.version === version &&
        document.revision === revision &&
        record === originalRecord &&
        this.#servers.get(record.key) === record &&
        record.generation === generation &&
        connection !== undefined &&
        !connection.closed &&
        record.connection === connection &&
        record.documents.get(document.uri) === document &&
        this.#documentReference(request) === reference;
      if (!current()) return { status: "stale" };
      const scope = {
        threadId: request.threadId,
        checkoutId: request.checkoutId,
        fileId: request.fileId,
      };
      const afterStart = this.#authorize(caller, request.threadId, request.checkoutId);
      if (afterStart.status === "refused") return afterStart;
      const support = this.#referencesSupport(record, document);
      let mapped: Awaited<ReturnType<typeof toReferenceTargets>> | undefined;
      let intelligence:
        | Omit<
            CodeIntelligenceAnswer,
            | "status"
            | "feature"
            | "threadId"
            | "checkoutId"
            | "fileId"
            | "documentVersion"
            | "documentRevision"
          >
        | undefined;
      let editPreviews:
        | Extract<CodeLanguageReadResult, { status: "edit-previews" }>["previews"]
        | undefined;
      if (request.kind === "intelligence") {
        if (!record.intelligence.includes(request.feature))
          return { status: "unsupported", capability: "intelligence", support: "unsupported" };
        const response = await connection.request(
          INTELLIGENCE_METHODS[request.feature],
          {
            textDocument: { uri: document.uri },
            ...(request.feature === "symbols" || request.feature === "formatting"
              ? {}
              : { position: request.position }),
            ...(request.feature === "formatting"
              ? { options: request.formatting ?? { tabSize: 2, insertSpaces: true } }
              : {}),
          },
          Math.max(1, deadline - performance.now()),
        );
        if (!current()) return { status: "stale" };
        if (response.status !== "answered") return unavailable(response);
        intelligence = intelligenceItems(request.feature, response.result, record.rootPath);
      }
      if (request.kind === "rename" || request.kind === "quick-fixes") {
        const editSupport =
          request.kind === "rename" ? record.renameSupport : record.quickFixesSupport;
        if (editSupport !== "supported")
          return { status: "unsupported", capability: request.kind, support: editSupport };
        // A language response can name a previously closed file. Retain bounded
        // metadata before asking; post-response contents cannot establish its baseline.
        const listing = await new CodeFileListingService().list({
          threadId: request.threadId,
          checkoutId: request.checkoutId,
          rootPath: record.rootPath,
          signal: controller.signal,
        });
        if (listing.status !== "listed")
          return { status: "edit-unavailable", reason: "unsafe-edit" };
        const originalFiles = new Map<string, string>();
        for (const entry of listing.listing.entries) {
          if (!current()) return { status: "stale" };
          if (entry.kind !== "file") continue;
          const path = join(record.rootPath, String(entry.path));
          const placed = await resolveContainedPath(this.#files, record.rootPath, path);
          const facts = placed?.canonical === path ? placed.stat : undefined;
          if (facts?.changeStamp !== undefined && !facts.isSymbolicLink)
            originalFiles.set(pathToFileURL(path).href, facts.changeStamp);
        }
        let diagnostics = record.pushed.get(document.uri) ?? [];
        if (request.kind === "quick-fixes" && record.pullsDiagnostics) {
          const pulled = await connection.request(
            "textDocument/diagnostic",
            { textDocument: { uri: document.uri } },
            Math.max(1, deadline - performance.now()),
          );
          if (!current()) return { status: "stale" };
          if (pulled.status !== "answered") return unavailable(pulled);
          diagnostics =
            isRecord(pulled.result) && Array.isArray(pulled.result.items)
              ? pulled.result.items
              : [];
        }
        const response = await connection.request(
          request.kind === "rename" ? "textDocument/rename" : "textDocument/codeAction",
          request.kind === "rename"
            ? {
                textDocument: { uri: document.uri },
                position: request.position,
                newName: request.newName,
              }
            : {
                textDocument: { uri: document.uri },
                range: { start: request.position, end: request.position },
                context: {
                  diagnostics: diagnostics.slice(0, 1000),
                  only: ["quickfix"],
                },
              },
          Math.max(1, deadline - performance.now()),
        );
        if (expired()) return timeout;
        if (!current()) return { status: "stale" };
        if (response.status !== "answered") return unavailable(response);
        const candidates =
          request.kind === "rename"
            ? [{ title: `Rename to ${request.newName}`, edit: response.result }]
            : Array.isArray(response.result)
              ? response.result
              : [];
        if (candidates.length > 16) return { status: "edit-unavailable", reason: "too-large" };
        const previews: Array<
          Extract<CodeLanguageReadResult, { status: "edit-previews" }>["previews"][number]
        > = [];
        for (const candidate of candidates) {
          if (
            !isRecord(candidate) ||
            typeof candidate.title !== "string" ||
            candidate.edit === undefined ||
            candidate.command !== undefined ||
            candidate.disabled !== undefined ||
            (candidate.kind !== undefined &&
              (typeof candidate.kind !== "string" ||
                (candidate.kind !== "quickfix" && !candidate.kind.startsWith("quickfix."))))
          )
            continue;
          const preview = await languageEditPreview({
            result: candidate.edit,
            root: record.rootPath,
            extraFolder: record.extraFolder,
            port: this.#files,
            threadId: request.threadId,
            checkoutId: request.checkoutId,
            current,
            openText: (uri) => record.documents.get(uri)?.text,
            openVersion: (uri) => record.documents.get(uri)?.version,
            originalFiles,
          });
          if (preview.status === "refused")
            return { status: "edit-unavailable", reason: preview.reason };
          if (
            previews
              .flatMap((item) => item.files)
              .reduce((sum, file) => sum + file.before.length + file.after.length, 0) +
              preview.files.reduce((sum, file) => sum + file.before.length + file.after.length, 0) >
            1024 * 1024
          )
            return { status: "edit-unavailable", reason: "too-large" };
          previews.push({
            title: boundedDiagnosticMessage(candidate.title, record.rootPath).slice(0, 256),
            files: preview.files,
          });
        }
        if (!current()) return { status: "stale" };
        editPreviews = previews;
      }
      if (request.kind === "references" && support === "supported") {
        if (connection === undefined) return { status: "unavailable", reason: "starting" };
        const response = await connection.request(
          "textDocument/references",
          {
            textDocument: { uri: document.uri },
            position: request.position,
            context: { includeDeclaration: request.includeDeclaration },
          },
          Math.max(1, deadline - performance.now()),
        );
        if (expired()) return timeout;
        const afterAnswer = this.#authorize(caller, request.threadId, request.checkoutId);
        if (afterAnswer.status === "refused") return afterAnswer;
        if (!current()) return { status: "stale" };
        if (response.status !== "answered") return unavailable(response);
        mapped = await toReferenceTargets({
          result: response.result,
          roots: { checkoutRoot: record.rootPath, installRoot: installRootOf(record) },
          realpath: (path) => realpath(path),
          current,
        });
        if (expired()) return timeout;
      }
      const afterMapping = this.#authorize(caller, request.threadId, request.checkoutId);
      if (afterMapping.status === "refused") return afterMapping;
      if (!current()) return { status: "stale" };
      const root = await this.#containedRoot(caller, afterMapping, document.path);
      if (expired()) return timeout;
      const afterRoot = this.#authorize(caller, request.threadId, request.checkoutId);
      if (afterRoot.status === "refused") return afterRoot;
      if (!current()) return { status: "stale" };
      if (root.status === "refused") return root;
      if (
        root.root.rootPath !== contained.root.rootPath ||
        root.root.rootIdentity.device !== contained.root.rootIdentity.device ||
        root.root.rootIdentity.inode !== contained.root.rootIdentity.inode
      )
        return { status: "stale" };
      const final = this.#authorize(caller, request.threadId, request.checkoutId);
      if (final.status === "refused") return final;
      if (
        final.thread.projectId !== authorized.thread.projectId ||
        final.thread.bindingRevisionId !== authorized.thread.bindingRevisionId
      )
        return { status: "stale" };
      const component = this.#componentFor(document.path, final.thread.projectId);
      if (component.status === "refused") return component;
      if (
        component.component.componentKey !== record.component.componentKey ||
        component.component.approvalKey !== record.component.approvalKey
      )
        return { status: "stale" };
      const launch = decideLanguageServerLaunch({
        launchClass: component.component.launchClass,
        posture: final.thread.executionPolicy,
        platform: this.#platform,
        strict: this.#strictOf(final.thread.id),
        startedBy: caller.principal,
        shellCommandApproval: this.#approvalHolds(
          final.thread.projectId,
          final.checkout.id,
          component.component,
        )
          ? "granted"
          : "absent",
      });
      if (launch.status === "refused") return launch;
      if (!current()) return { status: "stale" };
      const finalSupport = this.#referencesSupport(record, document);
      if (request.kind === "capabilities")
        return {
          status: "capabilities",
          ...scope,
          references: finalSupport,
          rename: record.renameSupport,
          quickFixes: record.quickFixesSupport,
          intelligence: record.intelligence,
        };
      if (request.kind === "intelligence")
        return {
          status: "intelligence",
          feature: request.feature,
          ...scope,
          documentVersion: version,
          documentRevision: revision,
          ...(intelligence ?? { items: [], truncated: false }),
        };
      if (request.kind === "rename" || request.kind === "quick-fixes")
        return {
          status: "edit-previews",
          ...scope,
          documentVersion: version,
          documentRevision: revision,
          previews: editPreviews ?? [],
        };
      if (finalSupport !== "supported")
        return { status: "unsupported", capability: "references", support: finalSupport };
      if (mapped === undefined) return { status: "stale" };
      const targets = record.extraFolder
        ? mapped.targets.map((target) =>
            target.kind === "checkout-location"
              ? { ...target, path: decodeCodeProjectFilePath(`${record.rootPath}/${target.path}`) }
              : target,
          )
        : mapped.targets;
      return {
        status: "references",
        ...scope,
        documentVersion: version,
        documentRevision: revision,
        targets,
        truncated: mapped.truncated,
      };
    };
    try {
      return await Promise.race([
        operation(),
        new Promise<CodeLanguageReadResult>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve(timeout);
          }, this.#requestDeadlineMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  /**
   * Whether an agent's language read could be answered for any file of these
   * folders, judged when a checkout turn's tools are composed. Either some server
   * effective now that an agent may start (`static`, or `repo-tooling` at Full
   * access) covers a file a bounded scan finds there, or an approved
   * `repo-tooling` server the person started is running on one of the folders
   * for a turn outside Plan. The Settings switch and the Project's toolchain
   * setting are read through the effective set, so a bundled server turned off
   * or replaced by the Project's own copy covers nothing as `static`. It
   * decides only whether the tool is offered; every read is still checked as
   * it runs.
   */
  servesAgentsIn(
    folders: ReadonlyArray<string>,
    turn?: {
      readonly projectId: ProjectId;
      readonly posture: ProviderExecutionPolicy;
      /** The turn's thread, whose Strict value decides on Windows. */
      readonly threadId?: ThreadId;
    },
  ): boolean {
    const windowsOutsideStrict =
      this.#platform === "windows" &&
      turn?.threadId !== undefined &&
      !this.#strictOf(turn.threadId);
    if (this.#platform !== "macos" && this.#platform !== "linux" && !windowsOutsideStrict)
      return false;
    if (turn !== undefined && turn.posture !== "plan") {
      for (const record of this.#servers.values()) {
        if (
          record.component.launchClass === "repo-tooling" &&
          record.state === "ready" &&
          String(record.projectId) === String(turn.projectId) &&
          folders.includes(record.rootPath) &&
          (turn.posture === "full-access" ||
            this.#approvalHolds(record.projectId, record.checkoutId, record.component))
        )
          return true;
      }
    }
    const components =
      turn === undefined ? this.#components() : this.#componentsFor(turn.projectId);
    const canStartRepositoryTooling = turn?.posture === "full-access";
    const languages = new Set(
      components
        .filter((component) => component.launchClass === "static" || canStartRepositoryTooling)
        .flatMap((component) => component.languages),
    );
    if (languages.size === 0) return false;
    return foldersHoldCoveredFile(folders, (fileName) => {
      const languageId = languageOf(fileName);
      return languageId !== undefined && languages.has(languageId);
    });
  }

  /**
   * A read for an agent's tool call, answered for the file as saved, so its
   * lines match what the agent's own file reads show. Every authority check
   * an editor's read passes runs first, and in the same order.
   *
   * It opens the saved text under the agent's own hold when no one holds the
   * file, and brings a file only agents hold up to the saved text. It never
   * changes the text an editor holds: when that differs from the saved file
   * it answers `unsaved-edits`, so the person's draft is neither replaced nor
   * read out to a provider.
   *
   * The launch decision is asked on every read as an agent request: an agent
   * can always start a `static` server, starts a `repo-tooling` server with no
   * approval at Full access (read from the thread's effective turn posture),
   * and below Full access reads through a `repo-tooling` server only while one
   * the person started is running under an approval that still covers it,
   * outside Plan. Any answer from a `repo-tooling` server is marked
   * `repositoryTooling`. It never resets the crash budget either; reopening in
   * the editor stays the person's retry.
   */
  async readForAgent(
    scopeId: WindowId,
    request: CodeLanguageAgentRead,
    options?: CodeLanguageAgentReadOptions,
  ): Promise<CodeLanguageAgentReadResult> {
    return this.#observeRefusal(await this.#readForAgentInner(scopeId, request, options));
  }

  async #readForAgentInner(
    scopeId: WindowId,
    request: CodeLanguageAgentRead,
    options?: CodeLanguageAgentReadOptions,
  ): Promise<CodeLanguageAgentReadResult> {
    if (options?.signal?.aborted === true) return { status: "unavailable", reason: "timed-out" };
    const deadline =
      options?.deadlineMs === undefined
        ? undefined
        : performance.now() + Math.max(0, options.deadlineMs);
    const wait =
      deadline === undefined && options?.waitForPushed !== true && options?.signal === undefined
        ? undefined
        : {
            ...(deadline === undefined ? {} : { deadline }),
            ...(options?.waitForPushed === true ? { waitForPushed: true as const } : {}),
            ...(options?.signal === undefined ? {} : { signal: options.signal }),
          };
    const caller: CodeLanguageCaller = { scopeId, principal: "remote-device" };
    const authorized = this.#authorize(caller, request.threadId, request.checkoutId);
    if (authorized.status === "refused") return authorized;
    const contained = await this.#containedRoot(caller, authorized, request.path);
    if (contained.status === "refused") return contained;
    const { root } = contained;
    const sandbox = sandboxToolPolicy() ?? activeSandboxPolicy(String(authorized.thread.id));
    const needsObjectMediation =
      sandbox?.policy.credentials === "isolated" ||
      sandbox?.policy.filesystem.protectedPaths.some((rule) => rule.mode === "deny") === true;
    const fullAccess = authorized.thread.executionPolicy === "full-access" && sandbox === undefined;
    if (needsObjectMediation) {
      return { status: "refused", reason: "sandbox-read-denied" };
    }
    const saved = await readConfinedCodeFile({
      port: this.#files,
      canonicalRoot: root.rootPath,
      relativePath: pathInResolvedRoot(root, request.path),
      maximumBytes: LANGUAGE_SERVER_FRAME_CAP_BYTES,
      allowResolved: (canonicalPath) =>
        secretGuardRefusal(canonicalPath, { fullAccess }) === undefined,
    });
    if (saved.status === "refused") {
      if (saved.reason === "too-large") return { status: "too-large" };
      return {
        status: "refused",
        reason: saved.reason === "access-denied" ? "sandbox-read-denied" : "path-outside-checkout",
      };
    }
    const text = Buffer.from(saved.bytes).toString("utf8");
    if (text.length > MAX_CODE_LANGUAGE_DOCUMENT_TEXT_LENGTH || !fitsFrame(text)) {
      return { status: "too-large" };
    }
    const local = pathInResolvedRoot(root, request.path);
    const served = await this.#serve(caller, authorized, request.path, "agent-read", root, wait);
    if (served.status !== "served") return served;
    if (
      wait?.signal?.aborted === true ||
      (wait?.deadline !== undefined && performance.now() >= wait.deadline)
    ) {
      return { status: "unavailable", reason: "timed-out" };
    }
    const { record } = served;
    const uri = pathToFileURL(join(record.rootPath, local)).href;
    const holder = `${AGENT_HOLDER_PREFIX}${String(request.threadId)}`;
    const now = this.#now();
    record.lastActivity = now;
    let document = record.documents.get(uri);
    if (document === undefined) {
      document = {
        uri,
        path: request.path,
        local,
        languageId: languageOf(request.path) ?? "plaintext",
        text,
        version: 1,
        revision: randomUUID(),
        holders: new Set([holder]),
        lastTouched: now,
      };
      record.documents.set(uri, document);
      record.pushed.delete(uri);
      record.connection?.notify("textDocument/didOpen", { textDocument: documentItem(document) });
    } else {
      if (document.text !== text) {
        if (editorHolds(document)) return { status: "unsaved-edits" };
        document.text = text;
        document.version += 1;
        document.revision = randomUUID();
        // What the server pushed was for the old text.
        record.pushed.delete(uri);
        record.connection?.notify("textDocument/didChange", {
          textDocument: { uri, version: document.version },
          contentChanges: [{ text }],
        });
      }
      document.holders.add(holder);
      document.lastTouched = now;
    }
    const version = document.version;
    const answer = await this.#answer(
      record,
      document,
      request,
      {
        threadId: request.threadId,
        checkoutId: request.checkoutId,
        fileId: root.fileId,
      },
      wait,
    );
    // An editor that changed the text while the server answered may have had
    // the answer computed from its draft; that answer never reaches the agent.
    if (document.version !== version && editorHolds(document)) {
      return { status: "unsaved-edits" };
    }
    const answered =
      answer.status === "diagnostics" ||
      answer.status === "definition" ||
      answer.status === "references";
    return answered && record.component.launchClass === "repo-tooling"
      ? { ...answer, repositoryTooling: true }
      : answer;
  }

  /** Asks a ready server one read about a document it holds. */
  async #answer(
    record: ServerRecord,
    document: OpenDocument,
    request:
      | { readonly kind: "diagnostics" }
      | { readonly kind: "definition"; readonly position: CodeLanguagePosition }
      | {
          readonly kind: "references";
          readonly position: CodeLanguagePosition;
          readonly includeDeclaration: boolean;
        },
    scope: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly fileId: CodeFileId;
    },
    wait?: {
      readonly deadline?: number;
      readonly waitForPushed?: true;
      readonly signal?: AbortSignal;
    },
  ): Promise<CodeLanguageReadResult> {
    const connection = record.connection;
    if (connection === undefined) return { status: "unavailable", reason: "starting" };
    document.lastTouched = this.#now();
    record.lastActivity = this.#now();

    if (request.kind === "diagnostics") {
      if (wait?.signal?.aborted === true) return { status: "unavailable", reason: "timed-out" };
      const remainingMs =
        wait?.deadline === undefined ? undefined : wait.deadline - performance.now();
      if (remainingMs !== undefined && remainingMs <= 0) {
        return { status: "unavailable", reason: "timed-out" };
      }
      let items: ReadonlyArray<unknown>;
      if (record.pullsDiagnostics) {
        const response = await raceWithAbort(
          connection.request(
            "textDocument/diagnostic",
            { textDocument: { uri: document.uri } },
            remainingMs === undefined ? undefined : Math.max(1, remainingMs),
          ),
          wait?.signal,
        );
        if (response === undefined) return { status: "unavailable", reason: "timed-out" };
        if (response.status !== "answered") return unavailable(response);
        items =
          isRecord(response.result) && Array.isArray(response.result.items)
            ? response.result.items
            : [];
      } else {
        let pushed = record.pushed.get(document.uri);
        if (pushed === undefined && wait?.waitForPushed === true) {
          pushed = await this.#waitForPushedDiagnostics(
            record,
            document.uri,
            remainingMs ?? this.#requestDeadlineMs,
            wait.signal,
          );
        }
        if (pushed === undefined) {
          return {
            status: "unavailable",
            reason: wait?.waitForPushed === true ? "timed-out" : "starting",
          };
        }
        items = pushed;
      }
      const mapped = toDiagnostics({
        items,
        path: document.path,
        checkoutRoot: record.rootPath,
        defaultSource: record.component.sourceLabel,
      });
      return { status: "diagnostics", ...scope, ...mapped };
    }

    if (request.kind === "references")
      return this.#answerReferences(record, document, request, scope);

    const response = await connection.request("textDocument/definition", {
      textDocument: { uri: document.uri },
      position: request.position,
    });
    if (response.status !== "answered") return unavailable(response);
    const targets = await toDefinitionTargets({
      result: response.result,
      roots: { checkoutRoot: record.rootPath, installRoot: installRootOf(record) },
      realpath: (path) => realpath(path),
    });
    // A server rooted in an extra folder places a target relative to that
    // folder; the agent is told its absolute path, as it is told every extra
    // folder file, so it cannot mistake the main checkout's file for it.
    const named = record.extraFolder
      ? targets.map((target) =>
          target.kind === "checkout-location"
            ? { ...target, path: decodeCodeProjectFilePath(`${record.rootPath}/${target.path}`) }
            : target,
        )
      : targets;
    return { status: "definition", ...scope, targets: named };
  }

  /**
   * Where the name at a position of a document the server holds is used, for
   * an agent's read of the saved file. The editor's references read is staged
   * against a document revision it acknowledged; an agent holds no revision,
   * so its read is answered here for the text it just brought up to the saved
   * file, under the same bounds, and refused as unsupported by a server that
   * does not report references.
   */
  async #answerReferences(
    record: ServerRecord,
    document: OpenDocument,
    request: { readonly position: CodeLanguagePosition; readonly includeDeclaration: boolean },
    scope: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly fileId: CodeFileId;
    },
  ): Promise<CodeLanguageReadResult> {
    const connection = record.connection;
    if (connection === undefined) return { status: "unavailable", reason: "starting" };
    const support = this.#referencesSupport(record, document);
    if (support !== "supported") {
      return { status: "unsupported", capability: "references", support };
    }
    const version = document.version;
    const current = () => record.connection === connection && document.version === version;
    const response = await connection.request("textDocument/references", {
      textDocument: { uri: document.uri },
      position: request.position,
      context: { includeDeclaration: request.includeDeclaration },
    });
    if (response.status !== "answered") return unavailable(response);
    const mapped = await toReferenceTargets({
      result: response.result,
      roots: { checkoutRoot: record.rootPath, installRoot: installRootOf(record) },
      realpath: (path) => realpath(path),
      current,
    });
    // Mapping stops early once the text or the server changed, and what it
    // kept places names in text the agent no longer reads.
    if (!current()) return { status: "stale" };
    const targets = record.extraFolder
      ? mapped.targets.map((target) =>
          target.kind === "checkout-location"
            ? { ...target, path: decodeCodeProjectFilePath(`${record.rootPath}/${target.path}`) }
            : target,
        )
      : mapped.targets;
    return {
      status: "references",
      ...scope,
      documentVersion: document.version,
      documentRevision: document.revision,
      targets,
      truncated: mapped.truncated,
    };
  }

  /**
   * Stops what should no longer run: documents and servers idle past the idle
   * period, servers whose checkout is unavailable or has no active thread
   * left, and servers whose component is no longer effective.
   */
  async sweep(): Promise<void> {
    const now = this.#now();
    const threads = this.#authority.readThreads();
    const stops: Promise<void>[] = [];
    for (const record of this.#servers.values()) {
      for (const document of record.documents.values()) {
        if (now - document.lastTouched < this.#idleMs) continue;
        for (const holder of document.holders) {
          this.#release(record, document, holder, document.lastTouched);
        }
      }
      const checkout = this.#authority.readCheckout(record.checkoutId);
      // Read per Project: the Project's toolchain setting decides which copy
      // of a server is the effective one there.
      const current = this.#componentsFor(record.projectId).find(
        (component) => component.componentKey === record.component.componentKey,
      );
      const live =
        checkout?.availability === "available" &&
        threads.some(
          (thread) =>
            String(thread.checkoutId) === String(record.checkoutId) && isActiveThread(thread),
        ) &&
        current !== undefined &&
        current.approvalKey === record.component.approvalKey &&
        // A `repo-tooling` server runs only while an approval covers its
        // package state or an active thread on its checkout still holds Full
        // access.
        (current.launchClass === "static" ||
          this.#approvalHolds(record.projectId, record.checkoutId, current) ||
          this.#fullAccessHolds(record));
      const idle = record.documents.size === 0 && now - record.lastActivity >= this.#idleMs;
      if (!live || idle) stops.push(this.#retire(record));
    }
    await Promise.all(stops);
    await this.#removeCachesWhere(
      (entry) => this.#authority.readCheckout(entry.checkoutId as CodeCheckoutId) === undefined,
    );
  }

  /**
   * The person at a local window approves the `repo-tooling` server that
   * would read this file, for its checkout or for every checkout of its Code
   * Project. Only the person at the machine may: a paired device is refused
   * before anything is read. Every other check a read makes runs first, and
   * Plan refuses, so an approval is never recorded for a server the thread
   * could not start.
   */
  async approve(
    caller: CodeLanguageCaller,
    request: CodeLanguageApprovalRequest,
  ): Promise<CodeLanguageApprovalResult> {
    return this.#observeRefusal(await this.#approveInner(caller, request));
  }

  async #approveInner(
    caller: CodeLanguageCaller,
    request: CodeLanguageApprovalRequest,
  ): Promise<CodeLanguageApprovalResult> {
    if (!actsAsHostPerson(caller.principal)) {
      return { status: "refused", reason: "local-host-required" };
    }
    const authorized = this.#authorize(caller, request.threadId, request.checkoutId);
    if (authorized.status === "refused") return authorized;
    const contained = await this.#containedRoot(caller, authorized, request.path);
    if (contained.status === "refused") return contained;
    const chosen = this.#componentFor(request.path, authorized.thread.projectId);
    if (chosen.status === "refused") return chosen;
    const { component } = chosen;
    if (component.launchClass === "static") return { status: "not-required" };
    const decision = decideLanguageServerLaunch({
      launchClass: component.launchClass,
      posture: authorized.thread.executionPolicy,
      platform: this.#platform,
      strict: this.#strictOf(authorized.thread.id),
      startedBy: caller.principal,
      shellCommandApproval: "granted",
    });
    if (decision.status === "refused") return decision;
    const recorded =
      this.#approvals?.record(
        {
          projectId: authorized.thread.projectId,
          checkoutId: authorized.checkout.id,
          component: component.approvalKey,
          scope: request.scope,
        },
        caller.actor,
      ) ?? "not-recorded";
    if (recorded !== "recorded") return { status: "not-recorded" };
    return {
      status: "approved",
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      scope: request.scope,
    };
  }

  /** Stops every server, for host shutdown. */
  async close(): Promise<void> {
    this.#closed = true;
    if (this.#sweepTimer !== undefined) clearInterval(this.#sweepTimer);
    this.#sweepTimer = undefined;
    for (;;) {
      const servers = [...this.#servers.values()];
      const retiring = [...this.#retiring];
      if (servers.length === 0 && retiring.length === 0) break;
      await Promise.all([
        ...servers.map((record) => this.#retire(record)),
        ...retiring.map((pending) => pending.catch(() => undefined)),
      ]);
    }
  }

  #authorize(
    caller: CodeLanguageCaller,
    threadId: ThreadId,
    checkoutId: CodeCheckoutId,
  ): Authorized {
    if (caller.isCurrent?.() === false) return { status: "refused", reason: "no-reach" };
    const thread = this.#authority.readThread(threadId);
    // A thread the caller cannot reach reads the same as one that does not
    // exist, so a refusal never says which threads are on this host.
    if (
      thread === undefined ||
      !this.#authority.canAccessProject(caller.scopeId, thread.projectId)
    ) {
      return { status: "refused", reason: "no-reach" };
    }
    if (!isActiveThread(thread)) {
      return { status: "refused", reason: "thread-inactive" };
    }
    const effective = this.#authority.effectiveThread(caller.scopeId, thread);
    if (String(effective.checkoutId) !== String(checkoutId)) {
      return { status: "refused", reason: "checkout-mismatch" };
    }
    const checkout = this.#authority.readCheckout(checkoutId);
    if (
      checkout === undefined ||
      String(checkout.repositoryId) !== String(thread.repositoryId) ||
      checkout.availability !== "available"
    ) {
      return { status: "refused", reason: "checkout-unavailable" };
    }
    return { status: "authorized", thread: effective, checkout };
  }

  async #containedRoot(
    caller: CodeLanguageCaller,
    authorized: Extract<Authorized, { status: "authorized" }>,
    path: CodeRelativePath,
  ): Promise<
    | { readonly status: "contained"; readonly root: CodeFolderRootResolution }
    | { readonly status: "refused"; readonly reason: CodeLanguageRefusalReason }
  > {
    let root: CodeFolderRootResolution | undefined;
    try {
      root = await this.#authority.resolveRoot(
        caller.scopeId,
        authorized.thread,
        authorized.checkout,
        path,
      );
    } catch {
      root = undefined;
    }
    if (root === undefined) return { status: "refused", reason: "checkout-unavailable" };
    const resolved = await resolveContainedPath(
      this.#files,
      root.rootPath,
      joinCodePath(root.rootPath, pathInResolvedRoot(root, path)),
    );
    if (resolved === undefined || !resolved.stat.isFile) {
      return { status: "refused", reason: "path-outside-checkout" };
    }
    return { status: "contained", root };
  }

  async #open(
    caller: CodeLanguageCaller,
    authorized: Extract<Authorized, { status: "authorized" }>,
    request: Extract<CodeLanguageDocumentRequest, { kind: "open" }>,
  ): Promise<CodeLanguageDocumentResult> {
    const contained = await this.#containedRoot(caller, authorized, request.path);
    if (contained.status === "refused") return contained;
    const { root } = contained;
    const scope = {
      threadId: request.threadId,
      checkoutId: request.checkoutId,
      fileId: root.fileId,
    };
    // Opening is how a person retries a server that used up its crash budget.
    const local = pathInResolvedRoot(root, request.path);
    const served = await this.#serve(caller, authorized, request.path, "open", root);
    if (served.status !== "served") return served;
    if (!fitsFrame(request.text)) return { status: "too-large", ...scope };
    const { record } = served;
    const uri = pathToFileURL(join(record.rootPath, local)).href;
    const fileKey = String(root.fileId);
    const existing = record.documents.get(uri);
    const now = this.#now();
    record.lastActivity = now;
    if (existing === undefined) {
      const document: OpenDocument = {
        uri,
        path: request.path,
        local,
        languageId: languageOf(request.path) ?? "plaintext",
        text: request.text,
        version: 1,
        revision: randomUUID(),
        holders: new Set([fileKey]),
        lastTouched: now,
      };
      record.documents.set(uri, document);
      record.pushed.delete(uri);
      record.connection?.notify("textDocument/didOpen", { textDocument: documentItem(document) });
    } else {
      existing.holders.add(fileKey);
      existing.lastTouched = now;
      if (existing.text !== request.text) {
        existing.text = request.text;
        existing.version += 1;
        existing.revision = randomUUID();
        record.connection?.notify("textDocument/didChange", {
          textDocument: { uri, version: existing.version },
          contentChanges: [{ text: existing.text }],
        });
      }
    }
    this.#documents.set(fileKey, {
      serverKey: record.key,
      uri,
      threadId: request.threadId,
      checkoutId: request.checkoutId,
    });
    const opened = record.documents.get(uri);
    return {
      status: "synced",
      ...scope,
      ...(opened === undefined
        ? {}
        : { documentVersion: opened.version, documentRevision: opened.revision }),
    };
  }

  /**
   * The component, launch decision, and running server for one file. The
   * caller's authority over the thread and checkout is already checked.
   */
  async #serve(
    caller: CodeLanguageCaller,
    authorized: Extract<Authorized, { status: "authorized" }>,
    path: CodeRelativePath,
    intent: "open" | "existing" | "agent-read",
    resolved?: CodeFolderRootResolution,
    wait?: { readonly deadline?: number; readonly signal?: AbortSignal },
  ): Promise<Served> {
    if (this.#closed) return { status: "unavailable", reason: "crashed" };
    const rootPath = resolved?.rootPath;
    const extraFolder = resolved?.relativePath !== undefined;
    const chosen = this.#componentFor(path, authorized.thread.projectId);
    if (chosen.status === "refused") return chosen;
    const { component } = chosen;
    const sandbox = sandboxToolPolicy() ?? activeSandboxPolicy(String(authorized.thread.id));
    const key = `${serverKey(authorized.checkout.id, component, extraFolder ? rootPath : undefined)}${sandbox === undefined ? "" : `:sandbox:${sandbox.context.sessionId}`}`;
    if (
      intent === "agent-read" &&
      component.launchClass === "repo-tooling" &&
      authorized.thread.executionPolicy !== "full-access"
    ) {
      // Below Full access an agent reads through this class only as it stands:
      // nothing here starts, restarts, or retargets a server, so one that is
      // stopped, crashed, mid-start, on another folder, or running a package
      // state other than the effective one is the same as none.
      const running = this.#servers.get(key);
      const usable =
        running !== undefined &&
        running.state === "ready" &&
        running.connection?.closed === false &&
        running.rootPath === rootPath &&
        running.component.approvalKey === component.approvalKey;
      const read = decideAgentReadThroughRepositoryTooling({
        posture: authorized.thread.executionPolicy,
        platform: this.#platform,
        strict: this.#strictOf(authorized.thread.id),
        server: usable ? "running" : "not-running",
        shellCommandApproval: this.#approvalHolds(
          authorized.thread.projectId,
          authorized.checkout.id,
          component,
        )
          ? "granted"
          : "absent",
      });
      if (read.status === "refused") return read;
      return running === undefined || !usable
        ? { status: "refused", reason: "local-host-required" }
        : { status: "served", record: running };
    }
    // Decided on every request, not only at the start: a remote device or a
    // Plan thread is refused a running `repo-tooling` server too, because
    // what it opens is what the server then runs the repository's tooling on.
    const decision = decideLanguageServerLaunch({
      launchClass: component.launchClass,
      posture: authorized.thread.executionPolicy,
      platform: this.#platform,
      strict: this.#strictOf(authorized.thread.id),
      startedBy: intent === "agent-read" ? "agent" : caller.principal,
      shellCommandApproval:
        component.launchClass === "repo-tooling" &&
        this.#approvalHolds(authorized.thread.projectId, authorized.checkout.id, component)
          ? "granted"
          : "absent",
    });
    if (decision.status === "refused") return decision;

    let record = this.#servers.get(key);
    if (
      record !== undefined &&
      ((rootPath !== undefined && record.rootPath !== rootPath) ||
        record.component.approvalKey !== component.approvalKey)
    ) {
      // The checkout moved or the package changed; the old server serves
      // neither the new place nor the new package state.
      await this.#retire(record);
      record = undefined;
    }
    if (this.#closed) return { status: "unavailable", reason: "crashed" };
    if (record === undefined) {
      if (rootPath === undefined || resolved === undefined)
        return { status: "refused", reason: "file-outside-thread" };
      record = {
        ...(sandbox === undefined ? {} : { sandboxPolicy: sandbox }),
        key,
        checkoutId: authorized.checkout.id,
        projectId: authorized.thread.projectId,
        component,
        rootPath,
        rootIdentity: resolved.rootIdentity,
        extraFolder,
        watchThreadId: authorized.thread.id,
        state: "stopped",
        generation: 0,
        starting: undefined,
        retiring: undefined,
        removeSandboxCleanup: undefined,
        process: undefined,
        connection: undefined,
        pullsDiagnostics: false,
        referencesSupport: "unknown",
        renameSupport: "unknown",
        quickFixesSupport: "unknown",
        intelligence: [],
        watch: undefined,
        documents: new Map(),
        pushed: new Map(),
        pushedWaiters: new Map(),
        fullAccessScopes: new Map(),
        crashTimes: [],
        lastActivity: this.#now(),
      };
      this.#servers.set(key, record);
      if (sandbox !== undefined) {
        const owned = record;
        owned.removeSandboxCleanup = registerSandboxCleanup(sandbox, () => this.#retire(owned));
      }
    }
    if (
      component.launchClass === "repo-tooling" &&
      authorized.thread.executionPolicy === "full-access"
    ) {
      record.fullAccessScopes.set(`${String(caller.scopeId)}:${String(authorized.thread.id)}`, {
        scopeId: caller.scopeId,
        threadId: authorized.thread.id,
      });
    }
    // A server whose output has ended is gone even before its exit is
    // reported; counting that now keeps a request from being served by the
    // dead connection (observed as an editor retry swallowed in that window).
    if (record.state === "ready" && record.connection?.closed !== false) {
      void this.#crash(record, record.generation);
    }
    if (record.state === "crashed") {
      if (intent !== "open") return { status: "unavailable", reason: "crashed" };
      record.crashTimes = [];
      record.state = "stopped";
    }
    if (record.state === "ready") return { status: "served", record };
    const started = this.#ensureStarted(record);
    const outcome =
      wait === undefined
        ? await started
        : await raceWithDeadlineAndAbort(started, wait.deadline, wait.signal);
    if (outcome === undefined) return { status: "unavailable", reason: "timed-out" };
    if (outcome === "confinement-unavailable") {
      return { status: "refused", reason: "confinement-unavailable" };
    }
    if (outcome === "crashed") return { status: "unavailable", reason: "crashed" };
    return { status: "served", record };
  }

  /** A thread's resolved Strict value; a read that throws counts as Strict. */
  #strictOf(threadId: ThreadId): boolean {
    try {
      return this.#threadStrict(threadId);
    } catch {
      return true;
    }
  }

  /**
   * The components effective for one checkout Project. A Project whose toolchain
   * setting is on gets, for each component that can run from the Project's
   * own copy, that copy as a `repo-tooling` server in place of the bundled
   * one, under a key of its own so the two never share a process, a cache, or
   * an approval.
   */
  #componentsFor(projectId: ProjectId): ReadonlyArray<CodeLanguageServerComponent> {
    const components = this.#components();
    let own: boolean;
    try {
      own = this.#usesProjectToolchain(projectId);
    } catch {
      own = false;
    }
    if (!own) return components;
    return components.map((component): CodeLanguageServerComponent => {
      const toolchain = component.projectToolchain;
      if (toolchain === undefined) return component;
      return {
        componentKey: `${component.componentKey}:project-toolchain`,
        approvalKey: `${component.approvalKey}:project-toolchain`,
        languages: component.languages,
        launchClass: "repo-tooling",
        executable: toolchain.executable,
        args: component.args,
        sourceLabel: component.sourceLabel,
      };
    });
  }

  /** The effective component that reads this file in this Project, or why none does. */
  #componentFor(
    path: CodeRelativePath,
    projectId: ProjectId,
  ):
    | { readonly status: "chosen"; readonly component: CodeLanguageServerComponent }
    | { readonly status: "refused"; readonly reason: CodeLanguageRefusalReason } {
    const languageId = languageOf(path);
    const component =
      languageId === undefined
        ? undefined
        : this.#componentsFor(projectId).find((candidate) =>
            candidate.languages.includes(languageId),
          );
    if (component !== undefined) return { status: "chosen", component };
    const turnedOff =
      languageId !== undefined &&
      this.#turnedOffComponents().some((candidate) => candidate.languages.includes(languageId));
    return { status: "refused", reason: turnedOff ? "turned-off" : "no-language-server" };
  }

  #approvalHolds(
    projectId: ProjectId,
    checkoutId: CodeCheckoutId,
    component: CodeLanguageServerComponent,
  ): boolean {
    try {
      return (
        this.#approvals?.holds({ projectId, checkoutId, component: component.approvalKey }) === true
      );
    } catch {
      return false;
    }
  }

  /**
   * Whether this server may start now: a `repo-tooling` one only while its
   * package state is still the effective one and either an approval covers it
   * or an active thread on its checkout still holds Full access.
   */
  #startCovered(record: ServerRecord): boolean {
    if (record.component.launchClass === "static") return true;
    const current = this.#componentsFor(record.projectId).find(
      (component) => component.componentKey === record.component.componentKey,
    );
    if (current === undefined || current.approvalKey !== record.component.approvalKey) {
      return false;
    }
    return (
      this.#approvalHolds(record.projectId, record.checkoutId, current) ||
      this.#fullAccessHolds(record)
    );
  }

  /**
   * Whether any window/thread pair that authorized this `repo-tooling` server
   * at Full access is still live and active on its checkout at Full access.
   */
  #fullAccessHolds(record: ServerRecord): boolean {
    const canAccessLive = this.#authority.canAccessProjectLive ?? this.#authority.canAccessProject;
    let active = false;
    for (const [entryKey, entry] of record.fullAccessScopes) {
      const stored = this.#authority.readThread(entry.threadId);
      if (
        stored === undefined ||
        !isActiveThread(stored) ||
        !canAccessLive(entry.scopeId, stored.projectId)
      ) {
        record.fullAccessScopes.delete(entryKey);
        continue;
      }
      const effective = this.#authority.effectiveThread(entry.scopeId, stored);
      if (
        String(effective.checkoutId) === String(record.checkoutId) &&
        effective.executionPolicy === "full-access"
      ) {
        active = true;
      } else {
        record.fullAccessScopes.delete(entryKey);
      }
    }
    return active;
  }

  /**
   * Whether any active thread that can write the server's folder has taken in
   * outside content. That is every thread on the checkout, and every thread
   * of any Project whose folder is the server's, holds it, or lies inside it:
   * two Projects bound to one folder have different checkout ids, and a
   * tainted thread in either may have written the tooling the server runs.
   */
  #checkoutTainted(record: ServerRecord): boolean {
    return this.#authority
      .readThreads()
      .some(
        (thread) =>
          isActiveThread(thread) &&
          this.#threadTaintedSafely(thread.id) &&
          this.#writesFolder(thread, record),
      );
  }

  /** A thread whose folder cannot be told counts as writing the server's. */
  #writesFolder(thread: ThreadWithCheckout, record: ServerRecord): boolean {
    if (String(thread.checkoutId) === String(record.checkoutId)) return true;
    let folder: string | undefined;
    try {
      folder = this.#authority.readThreadFolder(thread);
    } catch {
      return true;
    }
    return (
      folder === undefined ||
      folderHolds(record.rootPath, folder) ||
      folderHolds(folder, record.rootPath)
    );
  }

  #threadTaintedSafely(threadId: ThreadId): boolean {
    try {
      return this.#threadTainted(threadId);
    } catch {
      return true;
    }
  }

  #ensureStarted(record: ServerRecord): Promise<StartOutcome> {
    if (record.state === "ready") return Promise.resolve("ready");
    if (record.starting !== undefined) return record.starting;
    const starting = this.#start(record).finally(() => {
      if (record.starting === starting) record.starting = undefined;
    });
    record.starting = starting;
    return starting;
  }

  async #start(record: ServerRecord): Promise<StartOutcome> {
    if (this.#closed || record.retiring !== undefined) {
      record.state = "stopped";
      return "crashed";
    }
    const generation = ++record.generation;
    record.state = "starting";
    // A crash restart has no caller whose request was decided, and the
    // package may have changed since: without this, a server that ended
    // between such a change and the sweep came back with no approval.
    if (!this.#startCovered(record)) {
      record.state = "stopped";
      return "crashed";
    }
    // On Windows a server runs only unconfined, so a restart is held to the
    // Strict value of the thread it watches as it is now: Strict turned on
    // since the first start keeps it stopped.
    if (this.#platform === "windows" && this.#strictOf(record.watchThreadId)) {
      record.state = "stopped";
      return "confinement-unavailable";
    }
    const executable = await record.component.executable(record.rootPath).catch(() => undefined);
    if (this.#closed || record.generation !== generation) return "crashed";
    if (executable === undefined) return this.#crash(record, generation);
    if (
      record.sandboxPolicy !== undefined &&
      activeSandboxPolicy(String(record.watchThreadId)) !== record.sandboxPolicy
    )
      return "crashed";
    this.#recordCacheEntry(record.key, String(record.checkoutId), record.component.componentKey);
    const outcome = await this.#processes.launch({
      ...(record.sandboxPolicy === undefined ? {} : { sandboxPolicy: record.sandboxPolicy }),
      ownerId: record.key,
      ...(record.component.presetId === undefined ? {} : { presetId: record.component.presetId }),
      launchClass: record.component.launchClass,
      ...(this.#platform === "windows" ? { unconfined: true as const } : {}),
      ...(record.component.launchClass === "repo-tooling"
        ? {
            egress: {
              projectId: String(record.projectId),
              threadId: String(record.watchThreadId),
              checkoutTainted: () => this.#checkoutTainted(record),
            },
          }
        : {}),
      executable,
      args: record.component.args,
      installRoot: installRootOf(record),
      checkoutRoot: record.rootPath,
      cacheDirectory: join(this.#cacheRoot, record.key),
      cacheRoot: this.#cacheRoot,
    });
    if (this.#closed || record.generation !== generation) {
      if (outcome.status === "launched") await outcome.process.kill().catch(() => undefined);
      return "crashed";
    }
    if (outcome.status === "confinement-unavailable") {
      record.state = "stopped";
      return "confinement-unavailable";
    }
    if (outcome.status === "failed") return this.#crash(record, generation);

    const child = outcome.process;
    record.process = child;
    const connection = new LanguageServerConnection({
      input: child.stdout,
      output: child.stdin,
      requestDeadlineMs: this.#requestDeadlineMs,
      // A frame over the cap, or one that is not a frame, ends the server.
      onViolation: () => void this.#crash(record, generation),
      onPublishedDiagnostics: (uri, diagnostics, version) => {
        const document = [...record.documents.values()].find((entry) => sameUri(entry.uri, uri));
        if (document === undefined) return;
        // Ignore stale publications from an earlier document version so a slow
        // push-only server never caches old diagnostics or wakes a newer waiter.
        if (version !== undefined && version < document.version) return;
        record.pushed.set(document.uri, diagnostics);
        wakePushedWaiters(record, document.uri);
      },
      redactLogMessage: (message) => {
        const installRoot = installRootOf(record);
        return message
          .replaceAll(record.rootPath, "<checkout>")
          .replaceAll(installRoot, "<install>");
      },
      onLogMessage: (entry) => this.#recordLogMessage(record, entry),
    });
    record.connection = connection;
    void child.exited.then(() => {
      connection.close();
      void this.#crash(record, generation);
    });

    const initialized = await connection.request("initialize", initializeParams(record.rootPath));
    if (record.generation !== generation) return "crashed";
    if (initialized.status !== "answered") return this.#crash(record, generation);
    const capabilities =
      isRecord(initialized.result) && isRecord(initialized.result.capabilities)
        ? initialized.result.capabilities
        : {};
    record.referencesSupport =
      isRecord(initialized.result) && isRecord(initialized.result.capabilities)
        ? referenceSupport(capabilities.referencesProvider)
        : "unknown";
    record.renameSupport = referenceSupport(capabilities.renameProvider);
    record.quickFixesSupport = quickFixSupport(capabilities.codeActionProvider);
    record.intelligence = (
      Object.keys(INTELLIGENCE_CAPABILITIES) as CodeIntelligenceFeature[]
    ).filter(
      (feature) =>
        referenceSupport(capabilities[INTELLIGENCE_CAPABILITIES[feature]]) === "supported",
    );
    record.pullsDiagnostics =
      capabilities.diagnosticProvider !== undefined && capabilities.diagnosticProvider !== null;
    connection.notify("initialized", {});
    // A restart after a crash reopens what the editor still holds.
    for (const document of record.documents.values()) {
      document.revision = randomUUID();
      connection.notify("textDocument/didOpen", { textDocument: documentItem(document) });
    }
    record.state = "ready";
    this.#starts += 1;
    this.#watch(record, connection, generation);
    return "ready";
  }

  /**
   * Counts an unexpected end against the crash budget and restarts within it.
   * Idempotent per start: the first report of a start's end wins. The state
   * changes before anything is awaited, so a request arriving meanwhile waits
   * for the restart instead of finding a server with no connection.
   */
  #crash(record: ServerRecord, generation: number): Promise<StartOutcome> {
    if (
      this.#closed ||
      record.generation !== generation ||
      record.state === "stopped" ||
      this.#servers.get(record.key) !== record
    ) {
      return Promise.resolve("crashed");
    }
    this.#crashes += 1;
    record.generation += 1;
    record.connection?.close();
    record.connection = undefined;
    wakeAllPushedWaiters(record);
    record.watch?.abort();
    record.watch = undefined;
    const child = record.process;
    record.process = undefined;
    const now = this.#now();
    record.crashTimes = [
      ...record.crashTimes.filter((time) => now - time <= this.#crashWindowMs),
      now,
    ];
    const exhausted = record.crashTimes.length > this.#maxCrashRestarts;
    record.state = exhausted ? "crashed" : "starting";
    const restart = (async (): Promise<StartOutcome> => {
      await child?.kill().catch(() => undefined);
      if (exhausted || record.state !== "starting" || this.#servers.get(record.key) !== record) {
        return "crashed";
      }
      return this.#start(record).catch((): StartOutcome => "crashed");
    })();
    if (!exhausted) {
      record.starting = restart;
      void restart.finally(() => {
        if (record.starting === restart) record.starting = undefined;
      });
    }
    return restart;
  }

  /** Stops a server on purpose and forgets it and its documents. */
  #retire(record: ServerRecord): Promise<void> {
    if (record.retiring !== undefined) return record.retiring;
    const retiring = (async () => {
      if (this.#servers.get(record.key) === record) this.#servers.delete(record.key);
      for (const [fileKey, reference] of this.#documents) {
        if (reference.serverKey === record.key) this.#documents.delete(fileKey);
      }
      record.documents.clear();
      record.generation += 1;
      record.state = "stopped";
      wakeAllPushedWaiters(record);
      record.watch?.abort();
      record.watch = undefined;
      record.removeSandboxCleanup?.();
      record.removeSandboxCleanup = undefined;
      const starting = record.starting;
      const connection = record.connection;
      const child = record.process;
      record.connection = undefined;
      record.process = undefined;
      if (child !== undefined) {
        if (connection !== undefined && !connection.closed) {
          // Drain, then stop: a server that honours shutdown exits on its own.
          await connection.request("shutdown", undefined, this.#stopGraceMs);
          connection.notify("exit");
          await Promise.race([
            child.exited,
            new Promise((resolve) => setTimeout(resolve, this.#stopGraceMs).unref?.()),
          ]);
          connection.close();
        }
        await child.kill().catch(() => undefined);
      }
      if (starting !== undefined) {
        await starting.catch(() => undefined);
        const { connection: lateConnection, process: lateChild } = this.#takeRuntime(record);
        lateConnection?.close();
        await lateChild?.kill().catch(() => undefined);
      }
    })();
    record.retiring = retiring;
    this.#retiring.add(retiring);
    void retiring.finally(() => {
      this.#retiring.delete(retiring);
    });
    return retiring;
  }

  #takeRuntime(record: ServerRecord): {
    readonly connection: ServerRecord["connection"];
    readonly process: ServerRecord["process"];
  } {
    const taken = { connection: record.connection, process: record.process };
    record.connection = undefined;
    record.process = undefined;
    return taken;
  }

  /** `at` is when the server was last used for this document. */
  #release(record: ServerRecord, document: OpenDocument, fileKey: string, at = this.#now()): void {
    document.holders.delete(fileKey);
    this.#documents.delete(fileKey);
    // The text an editor leaves behind may be a draft the person is
    // discarding. Kept open for an agent's hold, the server would go on
    // reading it for the agent's reads of other files, so the document closes
    // and an agent's next read of it reopens the saved file.
    if (!isAgentHolder(fileKey) && [...document.holders].every(isAgentHolder)) {
      document.holders.clear();
    }
    if (document.holders.size > 0) return;
    record.documents.delete(document.uri);
    record.pushed.delete(document.uri);
    record.lastActivity = Math.max(record.lastActivity, at);
    // A server still starting never saw this document; a restart opens only
    // what is still held.
    if (record.state === "ready") {
      record.connection?.notify("textDocument/didClose", { textDocument: { uri: document.uri } });
    }
  }

  #documentReference(request: {
    readonly threadId: ThreadId;
    readonly checkoutId: CodeCheckoutId;
    readonly fileId: CodeFileId;
  }): DocumentReference | undefined {
    const reference = this.#documents.get(String(request.fileId));
    if (
      reference === undefined ||
      (sandboxToolPolicy() !== undefined &&
        !reference.serverKey.endsWith(`:sandbox:${sandboxToolPolicy()?.context.sessionId}`)) ||
      String(reference.threadId) !== String(request.threadId) ||
      String(reference.checkoutId) !== String(request.checkoutId)
    ) {
      return undefined;
    }
    return reference;
  }

  #watch(record: ServerRecord, connection: LanguageServerConnection, generation: number): void {
    const watcher = this.#watcher;
    if (watcher === undefined) return;
    const controller = new AbortController();
    record.watch = controller;
    const notify = (paths: ReadonlyArray<CodeRelativePath>) => {
      if (connection.registered("workspace/didChangeWatchedFiles"))
        connection.notify("workspace/didChangeWatchedFiles", {
          changes: paths.map((path) => ({
            uri: pathToFileURL(join(record.rootPath, path)).href,
            type: 2,
          })),
        });
    };
    void (async () => {
      while (record.generation === generation && !controller.signal.aborted) {
        try {
          for await (const notice of watcher.watch({
            threadId: record.watchThreadId,
            checkoutId: record.checkoutId,
            rootPath: record.rootPath,
            signal: controller.signal,
          })) {
            if (record.generation !== generation || controller.signal.aborted) return;
            notify(
              notice.truncated
                ? [
                    ...new Set([
                      ...notice.paths,
                      ...[...record.documents.values()].map((document) => document.path),
                    ]),
                  ]
                : notice.paths,
            );
          }
        } catch {
          // A dropped watcher reconciles open documents before reconnecting.
        }
        if (record.generation !== generation || controller.signal.aborted) return;
        notify([...record.documents.values()].map((document) => document.path));
        await new Promise<void>((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            controller.signal.removeEventListener("abort", finish);
            resolve();
          };
          const timer = setTimeout(finish, 2000);
          controller.signal.addEventListener("abort", finish, { once: true });
          if (controller.signal.aborted) finish();
        });
      }
    })();
  }

  /**
   * Waits for a push-only server to publish diagnostics for `uri` within the
   * caller's remaining budget, waking immediately on publish, abort, or stop.
   */
  #waitForPushedDiagnostics(
    record: ServerRecord,
    uri: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<unknown> | undefined> {
    const existing = record.pushed.get(uri);
    if (existing !== undefined) return Promise.resolve(existing);
    if (timeoutMs <= 0 || signal?.aborted === true || record.connection?.closed !== false) {
      return Promise.resolve(undefined);
    }
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        const set = record.pushedWaiters.get(uri);
        if (set !== undefined) {
          set.delete(finish);
          if (set.size === 0) record.pushedWaiters.delete(uri);
        }
        resolve(record.pushed.get(uri));
      };
      let waiters = record.pushedWaiters.get(uri);
      if (waiters === undefined) {
        waiters = new Set();
        record.pushedWaiters.set(uri, waiters);
      }
      waiters.add(finish);
      const timer = setTimeout(finish, timeoutMs);
      timer.unref?.();
      signal?.addEventListener("abort", finish, { once: true });
      if (signal?.aborted === true || record.pushed.has(uri)) finish();
    });
  }
}

function wakePushedWaiters(record: ServerRecord, uri: string): void {
  const waiters = record.pushedWaiters.get(uri);
  if (waiters === undefined) return;
  record.pushedWaiters.delete(uri);
  for (const wake of waiters) wake();
}

function wakeAllPushedWaiters(record: ServerRecord): void {
  const all = [...record.pushedWaiters.values()];
  record.pushedWaiters.clear();
  for (const waiters of all) {
    for (const wake of waiters) wake();
  }
}

function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T | undefined> {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      resolve(undefined);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function raceWithDeadlineAndAbort<T>(
  promise: Promise<T>,
  deadline: number | undefined,
  signal: AbortSignal | undefined,
): Promise<T | undefined> {
  if (signal?.aborted === true) return Promise.resolve(undefined);
  const remainingMs = deadline === undefined ? undefined : deadline - performance.now();
  if (remainingMs !== undefined && remainingMs <= 0) return Promise.resolve(undefined);
  if (remainingMs === undefined) return raceWithAbort(promise, signal);
  return new Promise((resolve, reject) => {
    let settled = false;
    const cancel = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(undefined);
    };
    const timer = setTimeout(cancel, remainingMs);
    timer.unref?.();
    signal?.addEventListener("abort", cancel, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        reject(error);
      },
    );
  });
}

function isAgentHolder(holder: string): boolean {
  return holder.startsWith(AGENT_HOLDER_PREFIX);
}

function editorHolds(document: OpenDocument): boolean {
  return [...document.holders].some((holder) => !isAgentHolder(holder));
}

function isActiveThread(thread: ThreadWithCheckout): boolean {
  return thread.lifecycle === "active" && thread.completedAt === undefined;
}

/** A binary found inside the folder its server reads is installed there. */
function installRootOf(record: ServerRecord): string {
  return record.component.installRoot ?? record.rootPath;
}

function languageOf(path: string): string | undefined {
  return LANGUAGE_BY_EXTENSION[extname(path).toLowerCase()];
}

function serverKey(
  checkoutId: CodeCheckoutId,
  component: CodeLanguageServerComponent,
  extraFolder?: string,
): string {
  return createHash("sha256")
    .update("octant.language-server.v1\0")
    .update(String(checkoutId))
    .update(extraFolder === undefined ? "" : `\0folder:${extraFolder}`)
    .update("\0")
    .update(component.componentKey)
    .update("\0")
    .update(component.launchClass)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Judged on the text as the frame carries it: JSON escaping can double a
 * quote-heavy file, and a frame past the cap is never written, so text that
 * fit only before escaping was reported synced while the server never saw it.
 */
function fitsFrame(text: string): boolean {
  return (
    Buffer.byteLength(JSON.stringify(text), "utf8") + FRAME_ENVELOPE_BYTES <=
    LANGUAGE_SERVER_FRAME_CAP_BYTES
  );
}

function documentItem(document: OpenDocument) {
  return {
    uri: document.uri,
    languageId: document.languageId,
    version: document.version,
    text: document.text,
  };
}

/**
 * Whether a folder is the directory or lies inside it. Only a `..` segment
 * leaves it: a child named `..cache` is inside, and a test on the `..` prefix
 * alone would let a tainted thread bound there keep the server's rules.
 */
function folderHolds(directory: string, folder: string): boolean {
  const path = relative(resolve(directory), resolve(folder));
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

function initializeParams(rootPath: string) {
  const rootUri = pathToFileURL(rootPath).href;
  return {
    processId: null,
    clientInfo: { name: "Octant" },
    rootUri,
    workspaceFolders: [{ uri: rootUri, name: "checkout" }],
    capabilities: {
      general: { positionEncodings: ["utf-16"] },
      textDocument: {
        synchronization: { dynamicRegistration: false, didSave: false },
        diagnostic: { dynamicRegistration: false },
        publishDiagnostics: { versionSupport: true },
        definition: { dynamicRegistration: false, linkSupport: true },
        references: { dynamicRegistration: true },
        rename: { dynamicRegistration: false },
        codeAction: {
          dynamicRegistration: false,
          codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix"] } },
        },
      },
      workspace: {
        configuration: true,
        workspaceEdit: { documentChanges: true, resourceOperations: [] },
        didChangeWatchedFiles: { dynamicRegistration: true },
      },
      window: { workDoneProgress: true },
    },
  };
}

function sameUri(left: string, right: string): boolean {
  if (left === right) return true;
  try {
    return new URL(left).pathname === new URL(right).pathname;
  } catch {
    return false;
  }
}

function unavailable(
  response: Exclude<LanguageServerResponse, { status: "answered" }>,
): CodeLanguageReadResult {
  // A server that answered with an error, or did not answer in time, produced
  // no result within the deadline; retrying is the remedy for both.
  return {
    status: "unavailable",
    reason: response.status === "closed" ? "crashed" : "timed-out",
  };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function quickFixSupport(value: unknown): CodeLanguageReferenceSupport {
  if (isRecord(value) && value.codeActionKinds !== undefined) {
    if (
      !Array.isArray(value.codeActionKinds) ||
      !value.codeActionKinds.every((kind) => typeof kind === "string")
    )
      return "unknown";
    if (
      !value.codeActionKinds.some(
        (kind) => kind === "" || kind === "quickfix" || kind.startsWith("quickfix."),
      )
    )
      return "unsupported";
  }
  return referenceSupport(value);
}

function referenceSupport(value: unknown): CodeLanguageReferenceSupport {
  if (value === undefined || value === false) return "unsupported";
  if (
    value === true ||
    (isRecord(value) &&
      (value.workDoneProgress === undefined || typeof value.workDoneProgress === "boolean"))
  )
    return "supported";
  return "unknown";
}
