import { Schema } from "effect";
import {
  decodePersistentBrowserOwnerStatus,
  decodePersistentBrowserContextCreated,
  type PersistentBrowserLeaseId,
} from "@octant/contracts/persistent-browser-owner";
import {
  decodePairedBrowserNativeResult,
  type PairedBrowserNativeCommand,
} from "@octant/contracts/paired-browser-control";
import {
  decodeBrowserPageScriptPreparation,
  type BrowserPageScriptNativeCommand,
} from "@octant/contracts/browser-page-script";
import {
  decodeBrowserCredentialNativeResult,
  type BrowserCredentialFillPreparation,
} from "@octant/contracts/browser-credential-use";
import {
  decodeHumanBrowserResult,
  type HumanBrowserRequest,
} from "@octant/contracts/browser-presentation";
import { storedBrowserProfile } from "@octant/domain";
import type { StoredBrowserProfile } from "@octant/contracts/browser-profiles";
import {
  BrowserRecordingTruncation,
  type BrowserContextId,
  type BrowserContextPolicy,
  type BrowserThreadId,
} from "@octant/contracts/browser-automation";
import type { WindowId } from "@octant/contracts/shell";
import {
  decodeBrowserAccountProfileCreateResult,
  decodeStoredBrowserProfile,
} from "@octant/contracts/browser-profiles";
import { decodeProductFeedbackPointObservation } from "@octant/contracts/product-feedback";
import {
  BrowserNavigationBlockedError,
  BrowserRecordingUnavailableError,
  BrowserTargetStaleError,
  BrowserWaitTimedOutError,
  type BrowserProfileStorePort,
  type BrowserRuntimeObservation,
  type BrowserRuntimePort,
  type PersistentBrowserOwnerPort,
  type BrowserRuntimeAction,
  type BrowserSecretTargetCheckRequest,
  type BrowserSecretTargetCheckResult,
  type BrowserSecretTypeRequest,
  type BrowserSecretTypeResult,
  type BrowserTargetInspection,
  type BrowserPickRead,
  type BrowserRecordingEndedListener,
} from "./browserRuntimePort";

const TOKEN_HEADER = "x-octant-browser-broker-token";
const CONTEXT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The desktop app's report of recordings that stopped taking frames on their own. */
const RecordingEndedList = Schema.Struct({ ended: Schema.Array(Schema.Unknown) });
const RecordingEndedEntry = Schema.Struct({
  contextId: Schema.String.check(Schema.isPattern(CONTEXT_ID_PATTERN)),
  reason: BrowserRecordingTruncation,
  recordingId: Schema.optional(Schema.String),
});

export interface DesktopBrowserRuntimeOptions {
  readonly brokerUrl: string;
  readonly token: string;
  readonly fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly eventPollIntervalMs?: number;
  /**
   * The extensions enabled in a stored profile. Electron keeps a loaded extension
   * for the life of the app only, so a page opening in a profile first makes the
   * session's extensions match this list.
   */
  readonly extensionsFor?: (profile: StoredBrowserProfile) => ReadonlyArray<{
    readonly id: string;
    readonly path: string;
    readonly contentHash: string;
  }>;
}

export class DesktopBrowserOwnerUnavailable extends Error {
  constructor() {
    super("Octant desktop Browser owner is unavailable.");
    this.name = "DesktopBrowserOwnerUnavailable";
  }
}

export class DesktopBrowserRuntime implements BrowserRuntimePort {
  readonly #url: string;
  readonly #token: string;
  readonly #fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly #eventPollIntervalMs: number;
  readonly #extensionsFor: DesktopBrowserRuntimeOptions["extensionsFor"];
  readonly #executionLeases = new Map<
    PersistentBrowserLeaseId,
    {
      readonly contextId: BrowserContextId;
      readonly signal: AbortSignal;
      readonly abort: () => void;
    }
  >();
  readonly persistentOwner: PersistentBrowserOwnerPort = {
    status: async (signal) => {
      try {
        return decodePersistentBrowserOwnerStatus(
          await this.#request(
            "/v1/persistent-owner/status",
            {},
            signal ?? AbortSignal.timeout(2000),
          ),
        );
      } catch {
        return { status: "unavailable" };
      }
    },
    configure: async (enabled, signal) => {
      try {
        return decodePersistentBrowserOwnerStatus(
          await this.#request(
            "/v1/persistent-owner/configure",
            { enabled },
            signal ?? AbortSignal.timeout(3000),
          ),
        );
      } catch {
        return { status: "unavailable" };
      }
    },
    createContext: async (contextId, policy, signal, binding) => {
      if (signal.aborted) return { status: "unavailable" };
      const stored = storedBrowserProfile(policy.profile);
      if (stored !== undefined && this.#extensionsFor !== undefined)
        await this.profiles
          .syncExtensions(stored, this.#extensionsFor(stored))
          .catch(() => undefined);
      try {
        const result = decodePersistentBrowserContextCreated(
          await this.#request(
            "/v1/persistent-owner/create",
            { contextId, policy, binding },
            AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          ),
        );
        if (result.status !== "created") return result;
        const abort = () => {
          void this.persistentOwner.release(result.leaseId);
        };
        this.#executionLeases.set(result.leaseId, { contextId, signal, abort });
        this.#openContexts.add(contextId);
        this.#wakeEventPoll();
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) {
          await this.persistentOwner.release(result.leaseId);
          return { status: "unavailable" };
        }
        return result;
      } catch {
        // A response lost after native creation is still our exact pending
        // execution, never a window context to close by guessed identity.
        await this.#request(
          "/v1/persistent-owner/release-context",
          { contextId, binding },
          AbortSignal.timeout(3000),
        ).catch(() => undefined);
        return { status: "unavailable" };
      }
    },
    release: async (leaseId) => {
      try {
        const answer = await this.#request<{ readonly status?: unknown }>(
          "/v1/persistent-owner/release",
          { leaseId },
          AbortSignal.timeout(3000),
        );
        if (answer.status !== "closed") return "unconfirmed";
        const owned = this.#executionLeases.get(leaseId);
        owned?.signal.removeEventListener("abort", owned.abort);
        this.#executionLeases.delete(leaseId);
        if (owned !== undefined) this.#openContexts.delete(owned.contextId);
        return "closed";
      } catch {
        return "unconfirmed";
      }
    },
  };
  readonly #openContexts = new Set<BrowserContextId>();
  readonly #exitListeners = new Set<(contextIds?: ReadonlyArray<BrowserContextId>) => void>();
  readonly #personInputListeners = new Set<(contextId: BrowserContextId) => void>();
  readonly #pairedReclaimedListeners = new Set<(contextId: BrowserContextId) => void>();
  readonly #recordingEndedListeners = new Set<BrowserRecordingEndedListener>();
  #pollTimer: ReturnType<typeof setTimeout> | undefined;
  #pollInFlight = false;
  #idlePolls = 0;

  constructor(options: DesktopBrowserRuntimeOptions) {
    const url = new URL(options.brokerUrl);
    if (
      url.protocol !== "http:" ||
      (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
    ) {
      throw new Error("Octant desktop Browser broker must use loopback HTTP.");
    }
    this.#url = url.toString();
    this.#token = options.token;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#eventPollIntervalMs = options.eventPollIntervalMs ?? 250;
    this.#extensionsFor = options.extensionsFor;
  }

  async humanPresentation(request: HumanBrowserRequest, windowId: WindowId, signal: AbortSignal) {
    return decodeHumanBrowserResult(
      await this.#request("/v1/contexts/human-presentation", { request, windowId }, signal),
    );
  }

  async available(): Promise<boolean> {
    try {
      await this.#request("/v1/available", {});
      return true;
    } catch {
      return false;
    }
  }

  nativeAvailable(): Promise<boolean> {
    return this.available();
  }

  readonly profiles: BrowserProfileStorePort = {
    createAccount: async (label) =>
      decodeBrowserAccountProfileCreateResult(
        await this.#request("/v1/profiles/create-account", { label }),
      ),
    list: async (includeSizes) => {
      const payload = await this.#request<unknown>(
        "/v1/profiles/list",
        includeSizes === undefined ? {} : { includeSizes },
      );
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("profiles" in payload) ||
        !Array.isArray(payload.profiles)
      ) {
        throw new Error("Octant desktop Browser broker rejected the request.");
      }
      return payload.profiles.flatMap((entry: unknown) => {
        try {
          const row = entry as { profile: unknown; sizeBytes: unknown; label?: unknown };
          const profile = decodeStoredBrowserProfile(row.profile);
          return typeof row.sizeBytes === "number" && Number.isInteger(row.sizeBytes)
            ? [
                {
                  profile,
                  sizeBytes: Math.max(0, row.sizeBytes),
                  ...(typeof row.label === "string" &&
                  row.label.length <= 80 &&
                  row.label.trim().length > 0
                    ? { label: row.label }
                    : {}),
                },
              ]
            : [];
        } catch {
          return [];
        }
      });
    },
    clear: async (profile, scope) => {
      await this.#request("/v1/profiles/clear", { profile, scope });
    },
    clearPasskeys: async (profile) => {
      try {
        const response = await this.#fetch(
          new URL("/v1/profiles/clear-passkeys", this.#url).toString(),
          {
            method: "POST",
            headers: { "content-type": "application/json", [TOKEN_HEADER]: this.#token },
            body: JSON.stringify({ profile }),
          },
        );
        if (response.status === 404 || response.status === 409) {
          return { status: "unavailable" };
        }
        if (!response.ok) return { status: "partial-failure" };
        const payload: unknown = await response.json();
        const status =
          typeof payload === "object" && payload !== null && "status" in payload
            ? (payload as { readonly status?: unknown }).status
            : undefined;
        return status === "cleared" ||
          status === "not-applicable" ||
          status === "unavailable" ||
          status === "partial-failure"
          ? { status }
          : { status: "partial-failure" };
      } catch {
        return { status: "partial-failure" };
      }
    },
    syncExtensions: async (profile, extensions) => {
      await this.#request("/v1/extensions/sync", { profile, extensions });
    },
    importCookies: async (profile, cookies) => {
      const answer = await this.#request<unknown>("/v1/profiles/import-cookies", {
        profile,
        cookies,
      });
      const row = answer as { imported?: unknown; skipped?: unknown };
      if (
        typeof row.imported !== "number" ||
        typeof row.skipped !== "number" ||
        !Number.isInteger(row.imported) ||
        !Number.isInteger(row.skipped)
      ) {
        throw new Error("Octant desktop Browser broker rejected the request.");
      }
      return { imported: Math.max(0, row.imported), skipped: Math.max(0, row.skipped) };
    },
    safariCookieAccess: async () => {
      try {
        const answer = await this.#request<unknown>("/v1/profiles/safari-access", {});
        const status =
          typeof answer === "object" && answer !== null && "status" in answer
            ? (answer as { status?: unknown }).status
            : undefined;
        return status === "available" || status === "full-disk-access-required"
          ? status
          : "unavailable";
      } catch {
        return "unavailable";
      }
    },
    importSafariCookies: async (profile, site) => {
      const answer = await this.#request<unknown>("/v1/profiles/import-safari-cookies", {
        profile,
        ...(site === undefined ? {} : { site }),
      });
      if (typeof answer !== "object" || answer === null || !("status" in answer)) {
        throw new Error("Octant desktop Browser broker rejected the request.");
      }
      const row = answer as {
        status?: unknown;
        imported?: unknown;
        skipped?: unknown;
        reason?: unknown;
      };
      if (
        row.status === "imported" &&
        typeof row.imported === "number" &&
        typeof row.skipped === "number" &&
        Number.isInteger(row.imported) &&
        Number.isInteger(row.skipped)
      ) {
        return {
          status: "imported",
          imported: Math.max(0, row.imported),
          skipped: Math.max(0, row.skipped),
        };
      }
      if (
        row.status === "refused" &&
        (row.reason === "full-disk-access-required" ||
          row.reason === "source-not-found" ||
          row.reason === "source-unreadable")
      ) {
        return { status: "refused", reason: row.reason };
      }
      throw new Error("Octant desktop Browser broker rejected the request.");
    },
  };

  async createContext(
    contextId: BrowserContextId,
    policy: BrowserContextPolicy,
    signal: AbortSignal,
    owner: { readonly windowId: WindowId; readonly threadId: BrowserThreadId },
  ): Promise<"native-live"> {
    const stored = storedBrowserProfile(policy.profile);
    if (stored !== undefined && this.#extensionsFor !== undefined) {
      // A page that cannot get its extensions still opens: the journal says what
      // is enabled, and the next sync makes the session match.
      await this.profiles
        .syncExtensions(stored, this.#extensionsFor(stored))
        .catch(() => undefined);
    }
    await this.#request("/v1/contexts/create", { contextId, policy, owner }, signal);
    this.#openContexts.add(contextId);
    this.#wakeEventPoll();
    return "native-live";
  }

  async prepareCredentialFill(
    contextId: BrowserContextId,
    owner: { readonly windowId: WindowId; readonly threadId: BrowserThreadId },
    origin: string,
  ): Promise<BrowserCredentialFillPreparation> {
    const result = decodeBrowserCredentialNativeResult(
      await this.#request("/v1/contexts/credential-fill", {
        kind: "prepare",
        contextId,
        owner,
        origin,
      }),
    );
    return result.status === "prepared" || result.status === "refused"
      ? result
      : { status: "refused", reason: "unavailable" };
  }
  async validateCredentialFill(
    contextId: BrowserContextId,
    owner: { readonly windowId: WindowId; readonly threadId: BrowserThreadId },
    planId: string,
  ): Promise<boolean> {
    const result = decodeBrowserCredentialNativeResult(
      await this.#request("/v1/contexts/credential-fill", {
        kind: "validate",
        contextId,
        owner,
        planId,
      }),
    );
    return result.status === "validated" && result.valid;
  }
  async cancelCredentialFill(
    contextId: BrowserContextId,
    owner: { readonly windowId: WindowId; readonly threadId: BrowserThreadId },
    planId: string,
  ): Promise<import("@octant/contracts/browser-credential-use").BrowserCredentialNativeResult> {
    return decodeBrowserCredentialNativeResult(
      await this.#request("/v1/contexts/credential-fill", {
        kind: "cancel",
        contextId,
        owner,
        planId,
      }),
    );
  }
  async submitCredentialFill(
    contextId: BrowserContextId,
    owner: { readonly windowId: WindowId; readonly threadId: BrowserThreadId },
    planId: string,
    expiresAt: string,
  ) {
    return decodeBrowserCredentialNativeResult(
      await this.#request("/v1/contexts/credential-fill", {
        kind: "submit",
        contextId,
        owner,
        planId,
        expiresAt,
      }),
    );
  }

  async pairedControl(command: PairedBrowserNativeCommand, signal: AbortSignal) {
    return decodePairedBrowserNativeResult(
      await this.#request<unknown>(
        "/v1/contexts/paired-control",
        command,
        AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
      ),
    );
  }

  async runPageScript(command: BrowserPageScriptNativeCommand, signal: AbortSignal) {
    const reply = await this.#request<unknown>("/v1/contexts/page-script", command, signal);
    try {
      return decodeBrowserPageScriptPreparation(reply);
    } catch {
      throw new Error("Octant desktop Browser rejected the page script reply.");
    }
  }

  inspectTarget(
    contextId: BrowserContextId,
    selector: string,
    signal: AbortSignal,
  ): Promise<BrowserTargetInspection> {
    return this.#request("/v1/contexts/inspect-target", { contextId, selector }, signal);
  }

  async describePoint(
    contextId: BrowserContextId,
    point: { readonly x: number; readonly y: number },
    signal: AbortSignal,
    selectionId?: string,
    withMarkup?: boolean,
    pick?: BrowserPickRead,
  ) {
    if (selectionId === undefined)
      return { status: "unavailable" as const, reason: "page-changed" as const };
    return decodeProductFeedbackPointObservation(
      await this.#request(
        "/v1/contexts/describe-point",
        {
          contextId,
          point,
          selectionId,
          ...(withMarkup === true ? { markup: true } : {}),
          ...(withMarkup === true && pick?.componentRead !== undefined
            ? { componentRead: pick.componentRead }
            : {}),
          ...(withMarkup === true && pick?.readsSignInPages === true
            ? { readsSignInPages: true }
            : {}),
        },
        signal,
      ),
    );
  }

  peek(contextId: BrowserContextId, signal: AbortSignal): Promise<BrowserRuntimeObservation> {
    return this.#request("/v1/contexts/peek", { contextId }, signal);
  }

  act(
    contextId: BrowserContextId,
    request: BrowserRuntimeAction,
    signal: AbortSignal,
  ): Promise<BrowserRuntimeObservation> {
    return this.#request(
      "/v1/contexts/act",
      {
        contextId,
        request: {
          kind: request.kind,
          ...(request.target === undefined ? {} : { target: request.target }),
          ...(request.value === undefined ? {} : { value: request.value }),
          ...(request.point === undefined ? {} : { point: request.point }),
          ...(request.deltaX === undefined ? {} : { deltaX: request.deltaX }),
          ...(request.deltaY === undefined ? {} : { deltaY: request.deltaY }),
          ...(request.expected === undefined ? {} : { expected: request.expected }),
          ...(request.include === undefined ? {} : { include: request.include }),
          ...(request.destination === undefined ? {} : { destination: request.destination }),
          ...(request.destinationExpected === undefined
            ? {}
            : { destinationExpected: request.destinationExpected }),
          ...(request.files === undefined ? {} : { files: request.files }),
          ...(request.startedBy === undefined ? {} : { startedBy: request.startedBy }),
          ...(request.recording === undefined ? {} : { recording: request.recording }),
          ...(request.tabId === undefined ? {} : { tabId: request.tabId }),
          ...(request.waitFor === undefined ? {} : { waitFor: request.waitFor }),
          ...(request.viewport === undefined ? {} : { viewport: request.viewport }),
          ...(request.deviceScaleFactor === undefined
            ? {}
            : { deviceScaleFactor: request.deviceScaleFactor }),
          ...(request.mobile === undefined ? {} : { mobile: request.mobile }),
          ...(request.touch === undefined ? {} : { touch: request.touch }),
          ...(request.colorScheme === undefined ? {} : { colorScheme: request.colorScheme }),
          ...(request.diagnosticsSince === undefined
            ? {}
            : { diagnosticsSince: request.diagnosticsSince }),
          ...(request.diagnosticsWarnings === undefined
            ? {}
            : { diagnosticsWarnings: request.diagnosticsWarnings }),
          ...(request.auditKind === undefined ? {} : { auditKind: request.auditKind }),
          ...(request.downloads === undefined ? {} : { downloads: request.downloads }),
          ...(request.downloadLimits === undefined
            ? {}
            : { downloadLimits: request.downloadLimits }),
          ...(request.dialog === undefined ? {} : { dialog: request.dialog }),
          ...(request.pageTool === undefined ? {} : { pageTool: request.pageTool }),
          ...(request.button === undefined ? {} : { button: request.button }),
          ...(request.clickCount === undefined ? {} : { clickCount: request.clickCount }),
          ...(request.pixelPoint === undefined ? {} : { pixelPoint: request.pixelPoint }),
          ...(request.clear === undefined ? {} : { clear: request.clear }),
          ...(request.values === undefined ? {} : { values: request.values }),
        },
      },
      signal,
    );
  }

  async inspectSecretTarget(
    contextId: BrowserContextId,
    request: BrowserSecretTargetCheckRequest,
    signal: AbortSignal,
  ): Promise<BrowserSecretTargetCheckResult> {
    const answer = await this.#request<unknown>(
      "/v1/contexts/inspect-secret-target",
      {
        contextId,
        request: {
          target: request.target,
          ...(request.expected === undefined ? {} : { expected: request.expected }),
          ...(request.expectedOrigin === undefined
            ? {}
            : { expectedOrigin: request.expectedOrigin }),
          ...(request.requireCredentialField === undefined
            ? {}
            : { requireCredentialField: request.requireCredentialField }),
        },
      },
      signal,
    );
    if (typeof answer !== "object" || answer === null || !("status" in answer)) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Octant desktop Browser broker returned an invalid response.",
      };
    }
    const row = answer as {
      readonly status?: unknown;
      readonly reason?: unknown;
      readonly message?: unknown;
    };
    if (row.status === "ready") return { status: "ready" };
    const reason =
      row.reason === "not-editable" ||
      row.reason === "not-found" ||
      row.reason === "stale-target" ||
      row.reason === "unapproved-page" ||
      row.reason === "unavailable"
        ? row.reason
        : "unavailable";
    return {
      status: "refused",
      reason,
      message:
        typeof row.message === "string" && row.message.length > 0
          ? row.message
          : "The target element could not be verified.",
    };
  }

  async typeSecret(
    contextId: BrowserContextId,
    request: BrowserSecretTypeRequest,
    signal: AbortSignal,
  ): Promise<BrowserSecretTypeResult> {
    const answer = await this.#request<unknown>(
      "/v1/contexts/type-secret",
      {
        contextId,
        request: {
          target: request.target,
          value: request.value,
          ...(request.clear === undefined ? {} : { clear: request.clear }),
          ...(request.expected === undefined ? {} : { expected: request.expected }),
          ...(request.expectedOrigin === undefined
            ? {}
            : { expectedOrigin: request.expectedOrigin }),
          ...(request.requireCredentialField === undefined
            ? {}
            : { requireCredentialField: request.requireCredentialField }),
        },
      },
      signal,
    );
    if (typeof answer !== "object" || answer === null || !("status" in answer)) {
      return {
        status: "refused",
        reason: "unavailable",
        message: "Octant desktop Browser broker returned an invalid response.",
      };
    }
    const row = answer as {
      readonly status?: unknown;
      readonly url?: unknown;
      readonly title?: unknown;
      readonly reason?: unknown;
      readonly message?: unknown;
    };
    if (row.status === "typed") {
      return {
        status: "typed",
        ...(typeof row.url === "string" ? { url: row.url } : {}),
        ...(typeof row.title === "string" ? { title: row.title } : {}),
      };
    }
    const reason =
      row.reason === "not-editable" ||
      row.reason === "not-found" ||
      row.reason === "stale-target" ||
      row.reason === "unapproved-page" ||
      row.reason === "unavailable"
        ? row.reason
        : "unavailable";
    return {
      status: "refused",
      reason,
      message:
        typeof row.message === "string" && row.message.length > 0
          ? row.message
          : "Could not type the secret into that field.",
    };
  }

  async claimDownload(
    contextId: BrowserContextId,
    downloadId: string,
  ): Promise<string | undefined> {
    const answer = await this.#request<unknown>("/v1/contexts/download-claim", {
      contextId,
      downloadId,
    });
    const path = (answer as { path?: unknown }).path;
    return typeof path === "string" && path.startsWith("/") ? path : undefined;
  }

  async discardDownload(contextId: BrowserContextId, downloadId: string): Promise<void> {
    await this.#request("/v1/contexts/download-discard", { contextId, downloadId });
  }

  async closeContext(contextId: BrowserContextId): Promise<void> {
    const lease = [...this.#executionLeases].find(
      ([, owned]) => String(owned.contextId) === String(contextId),
    );
    if (lease !== undefined) {
      if ((await this.persistentOwner.release(lease[0])) !== "closed")
        throw new DesktopBrowserOwnerUnavailable();
      return;
    }
    this.#openContexts.delete(contextId);
    await this.#request("/v1/contexts/close", { contextId });
  }

  async closeAll(): Promise<void> {
    await this.#request("/v1/contexts/close-all", {});
    for (const owned of this.#executionLeases.values())
      owned.signal.removeEventListener("abort", owned.abort);
    this.#executionLeases.clear();
    this.#openContexts.clear();
  }

  onProcessExit(listener: (contextIds?: ReadonlyArray<BrowserContextId>) => void): () => void {
    this.#exitListeners.add(listener);
    this.#ensureEventPoll();
    return () => {
      this.#exitListeners.delete(listener);
      this.#stopEventPollIfUnused();
    };
  }

  onPersonInput(listener: (contextId: BrowserContextId) => void): () => void {
    this.#personInputListeners.add(listener);
    this.#ensureEventPoll();
    return () => {
      this.#personInputListeners.delete(listener);
      this.#stopEventPollIfUnused();
    };
  }

  onPairedControlReclaimed(listener: (contextId: BrowserContextId) => void): () => void {
    this.#pairedReclaimedListeners.add(listener);
    this.#ensureEventPoll();
    return () => {
      this.#pairedReclaimedListeners.delete(listener);
      this.#stopEventPollIfUnused();
    };
  }

  onRecordingEnded(listener: BrowserRecordingEndedListener): () => void {
    this.#recordingEndedListeners.add(listener);
    this.#ensureEventPoll();
    return () => {
      this.#recordingEndedListeners.delete(listener);
      this.#stopEventPollIfUnused();
    };
  }

  #hasListeners(): boolean {
    return (
      this.#exitListeners.size > 0 ||
      this.#personInputListeners.size > 0 ||
      this.#pairedReclaimedListeners.size > 0 ||
      this.#recordingEndedListeners.size > 0
    );
  }

  #ensureEventPoll(): void {
    if (!this.#hasListeners() || this.#pollTimer !== undefined || this.#pollInFlight) return;
    this.#scheduleNextPoll();
  }

  #wakeEventPoll(): void {
    this.#idlePolls = 0;
    if (!this.#hasListeners() || this.#pollInFlight) return;
    if (this.#pollTimer !== undefined) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = undefined;
    }
    this.#scheduleNextPoll();
  }

  #stopEventPollIfUnused(): void {
    if (this.#hasListeners()) return;
    if (this.#pollTimer !== undefined) {
      clearTimeout(this.#pollTimer);
      this.#pollTimer = undefined;
    }
    this.#idlePolls = 0;
  }

  #scheduleNextPoll(): void {
    if (!this.#hasListeners() || this.#pollTimer !== undefined) return;
    // When no browser context is open and the last poll returned nothing, back
    // off from 250 ms to 30 s so idle hosts do not emit 16 loopback POSTs/sec.
    const delayMs =
      this.#openContexts.size > 0 || this.#idlePolls === 0
        ? this.#eventPollIntervalMs
        : Math.max(this.#eventPollIntervalMs * 120, 30_000);
    this.#pollTimer = setTimeout(() => {
      this.#pollTimer = undefined;
      void this.#runPollCycle();
    }, delayMs);
    this.#pollTimer.unref?.();
  }

  async #runPollCycle(): Promise<void> {
    if (this.#pollInFlight || !this.#hasListeners()) return;
    this.#pollInFlight = true;
    try {
      const tasks: Promise<boolean>[] = [];
      if (this.#exitListeners.size > 0) tasks.push(this.#pollGoneContexts());
      if (this.#personInputListeners.size > 0) tasks.push(this.#pollPersonInput());
      if (this.#pairedReclaimedListeners.size > 0) tasks.push(this.#pollPairedReclaimed());
      if (this.#recordingEndedListeners.size > 0) tasks.push(this.#pollRecordingEnded());
      const results = await Promise.all(tasks);
      if (this.#openContexts.size > 0 || results.some(Boolean)) {
        this.#idlePolls = 0;
      } else {
        this.#idlePolls += 1;
      }
    } finally {
      this.#pollInFlight = false;
      this.#scheduleNextPoll();
    }
  }

  async #pollRecordingEnded(): Promise<boolean> {
    try {
      const payload = await this.#request<unknown>("/v1/contexts/recording-ended", {});
      // Each entry is read on its own, so one malformed entry drops only itself.
      const list = Schema.decodeUnknownOption(RecordingEndedList)(payload);
      if (list._tag === "None" || list.value.ended.length === 0) return false;
      let delivered = false;
      for (const entry of list.value.ended) {
        const decoded = Schema.decodeUnknownOption(RecordingEndedEntry)(entry);
        if (decoded._tag === "None") continue;
        delivered = true;
        const { contextId, reason, recordingId } = decoded.value;
        for (const listener of this.#recordingEndedListeners)
          listener(contextId as BrowserContextId, reason, recordingId);
      }
      return delivered;
    } catch {
      // The broker may be stopping. Ordinary availability checks own recovery.
      return false;
    }
  }

  async #pollPairedReclaimed(): Promise<boolean> {
    try {
      const payload = await this.#request<unknown>("/v1/contexts/paired-control-reclaimed", {});
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("contextIds" in payload) ||
        !Array.isArray(payload.contextIds)
      ) {
        return false;
      }
      let delivered = false;
      for (const contextId of payload.contextIds) {
        if (typeof contextId !== "string" || !CONTEXT_ID_PATTERN.test(contextId)) continue;
        delivered = true;
        for (const listener of this.#pairedReclaimedListeners)
          listener(contextId as BrowserContextId);
      }
      return delivered;
    } catch {
      // The broker may be stopping. Ordinary availability checks own recovery.
      return false;
    }
  }

  async #pollPersonInput(): Promise<boolean> {
    try {
      const payload = await this.#request<unknown>("/v1/contexts/person-input", {});
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("contextIds" in payload) ||
        !Array.isArray(payload.contextIds)
      ) {
        return false;
      }
      let delivered = false;
      for (const contextId of payload.contextIds) {
        if (typeof contextId !== "string" || !CONTEXT_ID_PATTERN.test(contextId)) continue;
        delivered = true;
        for (const listener of this.#personInputListeners) listener(contextId as BrowserContextId);
      }
      return delivered;
    } catch {
      // The broker may be stopping. Ordinary availability checks own recovery.
      return false;
    }
  }

  async #pollGoneContexts(): Promise<boolean> {
    try {
      const payload = await this.#request<unknown>("/v1/contexts/gone", {});
      if (
        typeof payload !== "object" ||
        payload === null ||
        !("contextIds" in payload) ||
        !Array.isArray(payload.contextIds)
      ) {
        return false;
      }
      const contextIds = payload.contextIds.filter(
        (value): value is BrowserContextId =>
          typeof value === "string" &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value),
      );
      if (contextIds.length === 0) return false;
      for (const contextId of contextIds) this.#openContexts.delete(contextId);
      for (const [leaseId, held] of this.#executionLeases)
        if (contextIds.includes(held.contextId)) {
          held.signal.removeEventListener("abort", held.abort);
          this.#executionLeases.delete(leaseId);
        }
      for (const listener of this.#exitListeners) listener(contextIds);
      return true;
    } catch {
      // The broker may be stopping. Ordinary availability checks own recovery.
      return false;
    }
  }

  async #request<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    const response = await this.#fetch(new URL(path, this.#url).toString(), {
      method: "POST",
      headers: { "content-type": "application/json", [TOKEN_HEADER]: this.#token },
      body: JSON.stringify(body),
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 409) throw new DesktopBrowserOwnerUnavailable();
    if (response.status === 422) {
      const refused = await structuredRefusal(response);
      if (refused?.error === "target-stale") throw new BrowserTargetStaleError();
      if (refused?.error === "wait-timed-out") {
        throw new BrowserWaitTimedOutError(refused.message ?? "The wait timed out.");
      }
      if (refused?.error === "navigation-blocked" && refused.url !== undefined) {
        throw new BrowserNavigationBlockedError(refused.url);
      }
      if (refused?.error === "recording-unavailable") throw new BrowserRecordingUnavailableError();
    }
    if (!response.ok) throw new Error("Octant desktop Browser broker rejected the request.");
    return (await response.json()) as T;
  }
}

export function createDesktopBrowserRuntimeFromEnvironment(
  env: NodeJS.ProcessEnv,
  extra: Pick<DesktopBrowserRuntimeOptions, "extensionsFor"> = {},
): DesktopBrowserRuntime | undefined {
  const brokerUrl = env.OCTANT_BROWSER_BROKER_URL;
  const token = env.OCTANT_BROWSER_BROKER_TOKEN;
  if (brokerUrl === undefined || token === undefined) return undefined;
  return new DesktopBrowserRuntime({ brokerUrl, token, ...extra });
}

async function structuredRefusal(
  response: Response,
): Promise<
  { readonly error: string; readonly url?: string; readonly message?: string } | undefined
> {
  try {
    const payload: unknown = await response.json();
    if (typeof payload !== "object" || payload === null || !("error" in payload)) return undefined;
    if (typeof payload.error !== "string") return undefined;
    const url = "url" in payload && typeof payload.url === "string" ? payload.url : undefined;
    const message =
      "message" in payload && typeof payload.message === "string"
        ? payload.message.slice(0, 1024)
        : undefined;
    return {
      error: payload.error,
      ...(url === undefined ? {} : { url }),
      ...(message === undefined ? {} : { message }),
    };
  } catch {
    // Not a structured refusal; fall through to the generic broker error.
  }
  return undefined;
}
