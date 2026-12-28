import { THREAD_WORKSPACE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { BrowserDownloadPermissions } from "./browserDownloadPermissions";
import type { BrowserDownloadRecorder } from "./browserDownloadJournal";
import type { BrowserUploadPermissions } from "./browserUploadPermissions";
import {
  decodeBrowserThreadId,
  LOCAL_HOST_ID,
  type AgentRun,
  type BrowserThreadId,
  type ProjectId,
  type ToolActionAuthority,
  type ProviderInstanceId,
  type ProviderModelId,
  type WindowId,
  type ProviderExecutionPolicy,
  type StoredBrowserProfile,
  type ProviderToolDefinition,
} from "@octant/contracts";
import type { BrowserSessionTarget } from "@octant/contracts/browser-session-grants";
import {
  effectiveAgentRunExecutionTarget,
  browserProfileChoiceOf,
  browserProfileFromChoice,
  storedBrowserProfile,
  type AppToolThreadLevel,
} from "@octant/domain";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { withToolFamilyHelp } from "../providers/appManagedToolSet";
import type {
  RecordExternalContentIngestionInput,
  ExternalContentIngestionResult,
} from "../context/externalContentIngestionStore";
import { BrowserAutomationService } from "./browserAutomationService";
import { createBrowserAppManagedTools } from "./browserAppManagedTools";
import {
  BROWSER_TOOL_DEFINITION,
  browserToolDefinition,
  browserToolHelp,
  isBrowserPageTool,
} from "./browserToolDefinition";
import { browserSecretOrigin, parseBrowserToolInput } from "./browserToolOperations";
import type { BrowserToolApprovalOutcome } from "./browserToolApprovalService";
import type { BrowserRuntimePort } from "./browserRuntimePort";
import {
  decodePersistentBrowserLeaseBinding,
  type PersistentBrowserOwnerId,
} from "@octant/contracts/persistent-browser-owner";
import type { CurrentBrowserSessionTarget, BrowserSessionGrants } from "./browserSessionGrants";

interface ChildBrowserEntry {
  readonly service: BrowserAutomationService;
  readonly tools: AppManagedToolSet;
  readonly grantId: string;
  readonly callerIsCurrent: () => boolean;
  readonly windowId: WindowId;
  readonly executionOwnerId?: PersistentBrowserOwnerId;
}

interface BrowserDelegatedChildrenOptions {
  /** This host's data directory; see `BrowserAutomationServiceOptions`. */
  readonly dataDirectory?: string;
  readonly persistentOwnerEnabled?: () => boolean;
  readonly runtime: BrowserRuntimePort;
  readonly agentDownloadsEnabled?: () => boolean;
  readonly pageToolsEnabled?: () => boolean;
  readonly downloads?: BrowserDownloadRecorder;
  /** The longest one wait may last under Strict, in milliseconds, from Settings; absent is ten minutes. */
  readonly waitLimitMs?: () => number;
  /**
   * Whether Strict is on for a delegated execution now, resolved against its
   * owning/parent thread or Project rather than its synthetic execution id.
   * Absent reads as Strict.
   */
  readonly strict?: (input: {
    readonly threadId?: string;
    readonly projectId?: ProjectId;
  }) => boolean;
  readonly grants: Pick<
    BrowserSessionGrants,
    | "find"
    | "isCurrent"
    | "ownerWindowFor"
    | "forTarget"
    | "executionFor"
    | "invalidateExecutionOwners"
  >;
  readonly recordExternalContentIngestion: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly uuid: () => string;
  readonly now: () => number;
}

/** The Browser as a delegated caller gets it: its own context, by the profile the person granted. */
export function delegatedBrowserToolDefinition(offers: {
  readonly uploads: boolean;
  readonly downloads: boolean;
  readonly pageTools: boolean;
}): ProviderToolDefinition {
  const definition = browserToolDefinition(offers.pageTools);
  return {
    ...definition,
    description:
      "Use your own Browser with a granted profile and HTTPS site. If signed out, call sign-in to wait for the owner, then revisit a safe page and verify access. No file-transfer authority.",
    inputSchema: {
      ...definition.inputSchema,
      properties: {
        ...definition.inputSchema.properties,
        ...(offers.uploads
          ? {
              uploadPermissionId: {
                type: "string",
                description:
                  "The exact host-reviewed upload manifest id; grants no account access.",
              },
            }
          : {}),
        ...(offers.downloads
          ? {
              downloadPermissionId: {
                type: "string",
                description:
                  "For download-save, omit this to list this routine/profile's reviewed manifests without saving; retry with the exact matching permissionId as downloadPermissionId. Grants no account access.",
              },
            }
          : {}),
        profile: {
          type: "string",
          description:
            "The exact granted profile: project, personal, or account:<id>. A missing permission response lists only this caller's granted profiles.",
        },
      },
    },
  };
}

/** A child owns its page and clamped authority; it never borrows its parent's page. */
export class BrowserDelegatedChildren {
  readonly #options: BrowserDelegatedChildrenOptions;
  readonly #active = new Map<string, ChildBrowserEntry>();

  constructor(options: BrowserDelegatedChildrenOptions) {
    this.#options = options;
  }

  tools(input: {
    readonly target: BrowserSessionTarget;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly inPlan?: () => boolean;
    readonly current: () => BrowserSessionTarget | undefined;
    /** A host-proven run/session identity, independent of the reusable recipient. */
    readonly executionId?: string;
    readonly contentThreadId?: BrowserThreadId;
    /** The owning or parent thread whose Strict posture governs this delegated execution. */
    readonly strictThreadId?: string;
    readonly requestSignIn?: (
      origin: string,
      profile: StoredBrowserProfile,
      signal?: AbortSignal,
    ) => Promise<BrowserToolApprovalOutcome>;
    readonly executionAuthority?: () => ToolActionAuthority | undefined;
    readonly uploadPermissions?: Pick<BrowserUploadPermissions, "prepare" | "choices">;
    readonly downloadPermissions?: Pick<BrowserDownloadPermissions, "prepare" | "choices">;
  }): AppManagedToolSet {
    const id =
      input.target.grantee.kind === "child"
        ? String(input.target.grantee.runId)
        : input.executionId;
    if (id === undefined)
      throw new Error("A delegated Browser execution needs a host-owned identity.");
    const inPlan = () => input.executionPolicy === "plan" || input.inPlan?.() === true;
    const ownerKey = this.#options.uuid();
    const threadId = decodeBrowserThreadId(id);
    const strictThreadId =
      input.strictThreadId ??
      (input.contentThreadId === undefined ? undefined : String(input.contentThreadId));
    const ownerIsCurrent = async (entry: ChildBrowserEntry): Promise<boolean> => {
      if (entry.executionOwnerId === undefined)
        return (
          String(this.#options.grants.ownerWindowFor(entry.grantId)) === String(entry.windowId)
        );
      const current = await this.#options.runtime.persistentOwner?.status();
      if (current?.status === "ready")
        this.#options.grants.invalidateExecutionOwners(current.ownerId);
      return (
        this.#options.persistentOwnerEnabled?.() !== false &&
        current?.status === "ready" &&
        current.ownerId === entry.executionOwnerId
      );
    };
    const close = async (): Promise<void> => {
      const entry = this.#active.get(ownerKey);
      this.#active.delete(ownerKey);
      await entry?.service.close();
    };
    let closing: Promise<void> | undefined;
    let waitingForSignIn = false;
    let activeCalls = 0;
    const refusal = (error: string) => ({
      result: {
        error,
        ...(error === "browser-needs-login"
          ? {
              message:
                "A local person must sign in to the selected Browser profile on the execution host, then retry the task explicitly. This execution cannot enter credentials or take over a sign-in page.",
            }
          : {}),
        ...(error === "browser-needs-a-native-owner"
          ? {
              message:
                "The reviewed native Browser owner is unavailable. Open Octant on the execution host and review this session permission again; no headless profile is substituted.",
            }
          : {}),
        ...(error !== "browser-session-permission-required"
          ? {}
          : {
              message:
                "A local person reviews this caller's Browser session permission in Settings > Browser. Then retry with the exact granted profile. Granting does not start or resume the caller.",
              permissions:
                input.current() === undefined
                  ? []
                  : this.#options.grants.forTarget(input.target).map((grant) => ({
                      profile: browserProfileChoiceOf(grant.profile),
                      label: grant.profileLabel,
                      origins: grant.origins,
                      expiresAt: grant.expiresAt,
                    })),
            }),
      },
      isError: true as const,
    });
    const tools: AppManagedToolSet = {
      definitions: [
        delegatedBrowserToolDefinition({
          pageTools: this.#options.pageToolsEnabled?.() === true,
          uploads: input.uploadPermissions !== undefined,
          downloads: input.downloadPermissions !== undefined,
        }),
      ],
      close: () => {
        closing ??= close();
        return closing;
      },
      execute: async (call) => {
        if (call.name !== BROWSER_TOOL_DEFINITION.name) return refusal("tool-unavailable");
        if (closing !== undefined || call.signal?.aborted) return refusal("tool-interrupted");
        const operation = parseBrowserToolInput(call.inputJson, {
          allowProfile: true,
          allowUploadPermission: input.uploadPermissions !== undefined,
          allowDownloadPermission: input.downloadPermissions !== undefined,
        });
        if (operation === undefined) return refusal("invalid-browser-input");
        if (isBrowserPageTool(operation.operation) && this.#options.pageToolsEnabled?.() !== true)
          return refusal("browser-page-tools-disabled");
        const current = input.current();
        if (current === undefined) {
          await close();
          return refusal("browser-authority-stale");
        }
        if (
          (operation.operation === "upload" && input.uploadPermissions === undefined) ||
          (operation.operation === "download-save" && input.downloadPermissions === undefined)
        )
          return refusal("transfer-needs-separate-permission");
        if (waitingForSignIn && operation.operation !== "stop") return refusal("browser-busy");
        if (operation.operation === "type-secret")
          return refusal("browser-operation-needs-a-local-person");
        if (operation.operation === "run-script")
          return refusal("browser-operation-needs-a-local-person");
        let entry = this.#active.get(ownerKey);
        if (operation.operation === "stop") {
          await close();
          return { result: { status: "stopped" } };
        }
        const page = entry?.service.inspectThread(entry.windowId, threadId);
        const existing = page?.context;
        const profile =
          storedBrowserProfile(existing?.policy.profile) ??
          (operation.operation === "navigate" && operation.profile !== undefined
            ? storedBrowserProfile(
                browserProfileFromChoice(operation.profile, current.authority.projectId),
              )
            : undefined);
        const origins =
          existing?.state === "active"
            ? existing.policy.allowedOrigins
            : operation.operation === "navigate"
              ? originOf(operation.url)
              : [];
        if (profile === undefined || origins.length === 0)
          return refusal("browser-session-permission-required");
        if (operation.operation === "sign-in") {
          if (activeCalls > 1) return refusal("browser-busy");
          const request = input.requestSignIn;
          if (
            entry === undefined ||
            existing?.state !== "active" ||
            request === undefined ||
            inPlan() ||
            current.grantee.kind === "terminal"
          )
            return refusal("browser-needs-login");
          const original = entry;
          const origin = browserSecretOrigin(existing, page?.observation?.url);
          if (origin === undefined || !origins.includes(origin))
            return refusal("browser-needs-login");
          const stillGranted = async () => {
            if (!(await ownerIsCurrent(original))) return false;
            const live = input.current();
            const snapshot = original.service.inspectThread(original.windowId, threadId);
            return (
              live !== undefined &&
              !inPlan() &&
              this.#active.get(ownerKey) === original &&
              snapshot.context?.contextId === existing.contextId &&
              snapshot.context.state === "active" &&
              browserSecretOrigin(snapshot.context, snapshot.observation?.url) === origin &&
              this.#options.grants.isCurrent(original.grantId, live, profile, [origin]) &&
              (input.executionAuthority === undefined || input.executionAuthority() !== undefined)
            );
          };
          // The person signs in on a separate page. The execution view stays
          // hidden and Continue neither renews the grant nor repeats an effect.
          const held = original.service.holdForAsk(original.windowId, threadId);
          const ended = async () => {
            if (this.#active.get(ownerKey) === original) await close();
            return refusal("browser-session-ended");
          };
          waitingForSignIn = true;
          try {
            if (!held.signal || !(await stillGranted()) || held.signal.aborted)
              return await ended();
            const signal =
              call.signal === undefined ? held.signal : AbortSignal.any([call.signal, held.signal]);
            if (signal.aborted) return refusal("browser-sign-in-cancelled");
            const outcome = await request(origin, profile, signal);
            if (!(await stillGranted()) || held.signal.aborted) return await ended();
            if (signal.aborted) return refusal("browser-sign-in-cancelled");
            if (outcome !== "approved") return refusal(`browser-sign-in-${outcome}`);
            return {
              result: {
                status: "continued",
                verified: false,
                message:
                  "Revisit a safe page in the same profile and verify the signed-in state. Check the previous result before repeating any action.",
              },
            };
          } finally {
            held.release();
            waitingForSignIn = false;
          }
        }
        if (operation.operation === "download-save" && operation.downloadPermissionId === undefined)
          return {
            result: {
              error: "download-permission-required",
              message:
                "Choose a matching reviewed manifest from permissions and retry this download-save with its permissionId as downloadPermissionId. If none fits, ask a local person to review the sources, destination, types, limits and expiry in Settings > Browser. Account permission authorizes no file transfer.",
              permissions: input.downloadPermissions?.choices(current, profile) ?? [],
            },
            isError: true,
          };
        if (operation.operation === "upload" && operation.uploadPermissionId === undefined)
          return {
            result: {
              error: "upload-permission-required",
              message:
                "A local person reviews an exact file manifest in Settings > Browser. Retry with its uploadPermissionId; account permission alone authorizes no file transfer.",
              permissions:
                input.uploadPermissions?.choices(current, profile, origins[0] ?? "") ?? [],
            },
            isError: true,
          };
        if (
          entry !== undefined &&
          (!this.#options.grants.isCurrent(entry.grantId, current, profile, origins) ||
            !(await ownerIsCurrent(entry)))
        ) {
          await close();
          entry = undefined;
        }
        if (entry === undefined) {
          const grantId = this.#options.grants.find(current.grantee, profile, origins);
          if (
            grantId === undefined ||
            !this.#options.grants.isCurrent(grantId, current, profile, origins)
          )
            return refusal("browser-session-permission-required");
          const execution = this.#options.grants.executionFor(grantId);
          // This is the real review's provenance key, never a fabricated window
          // identity or a fallback native principal for an execution service.
          const windowId =
            execution?.reviewerWindowId ?? this.#options.grants.ownerWindowFor(grantId);
          if (windowId === undefined) return refusal("browser-needs-a-local-owner-window");
          const owner =
            execution === undefined
              ? undefined
              : await this.#options.runtime.persistentOwner?.status();
          if (owner?.status === "ready")
            this.#options.grants.invalidateExecutionOwners(owner.ownerId);
          if (
            execution !== undefined &&
            (this.#options.persistentOwnerEnabled?.() === false ||
              owner?.status !== "ready" ||
              owner.ownerId !== execution.ownerId)
          )
            return refusal("browser-needs-a-native-owner");
          const binding =
            execution === undefined
              ? undefined
              : decodePersistentBrowserLeaseBinding({
                  ownerId: execution.ownerId,
                  grantId,
                  executionId: id,
                  threadId: input.contentThreadId ?? threadId,
                  mode: current.authority.mode,
                  projectId: current.authority.projectId,
                  providerId: String(current.authority.providerInstanceId),
                  modelId: String(current.modelId),
                  authorityRevision: JSON.stringify({
                    authority: input.executionAuthority?.() ?? current.authority,
                    recipient: execution.grant.recipientRevisionDigest,
                  }),
                  profile,
                  origins,
                  expiresAt: execution.grant.expiresAt,
                });
          const permitted = (candidate: StoredBrowserProfile, sites: ReadonlyArray<string>) => {
            const live = input.current();
            return (
              live !== undefined &&
              this.#options.grants.isCurrent(grantId, live, candidate, sites) &&
              (execution !== undefined
                ? this.#options.persistentOwnerEnabled?.() !== false
                : String(this.#options.grants.ownerWindowFor(grantId)) === String(windowId))
            );
          };
          const strictOf = this.#options.strict;
          const readStrict =
            strictOf === undefined
              ? undefined
              : () => {
                  const live = input.current();
                  const projectId = live?.authority.projectId ?? current.authority.projectId;
                  return strictOf({
                    ...(strictThreadId === undefined ? {} : { threadId: strictThreadId }),
                    ...(projectId === undefined ? {} : { projectId }),
                  });
                };
          const service = new BrowserAutomationService({
            ...(this.#options.dataDirectory === undefined
              ? {}
              : { dataDirectory: this.#options.dataDirectory }),
            ...(binding === undefined
              ? {}
              : {
                  executionOwner: {
                    kind: "execution" as const,
                    binding,
                    isCurrent: () => permitted(profile, origins),
                  },
                }),
            runtime: this.#options.runtime,
            pageToolsEnabled: this.#options.pageToolsEnabled ?? (() => false),
            sharedRuntime: true,
            authority: {
              resolve: () =>
                input.executionAuthority === undefined
                  ? input.current()?.authority
                  : input.executionAuthority(),
              canAccessWindow: (window, thread) =>
                String(window) === String(windowId) &&
                String(thread) === id &&
                input.current() !== undefined,
            },
            ...(this.#options.agentDownloadsEnabled === undefined
              ? {}
              : { agentDownloadsEnabled: this.#options.agentDownloadsEnabled }),
            ...(this.#options.waitLimitMs === undefined
              ? {}
              : { waitLimitMs: this.#options.waitLimitMs }),
            ...(readStrict === undefined ? {} : { strict: readStrict }),
            ...(this.#options.downloads === undefined
              ? {}
              : {
                  downloads: {
                    saved: (context, file) =>
                      this.#options.downloads?.saved(
                        { ...context, threadId: input.contentThreadId ?? context.threadId },
                        file,
                      ),
                    refused: (context, file) =>
                      this.#options.downloads?.refused(
                        { ...context, threadId: input.contentThreadId ?? context.threadId },
                        file,
                      ),
                  },
                }),
            isUnattendedScope: () => true,
            delegatedProfileIsCurrent: ({ profile: candidate, origins: sites }) =>
              permitted(candidate, sites),
            recordExternalContentIngestion: (mark) =>
              this.#options.recordExternalContentIngestion({
                ...mark,
                ...(input.contentThreadId === undefined ? {} : { threadId: input.contentThreadId }),
              }),
            uuid: this.#options.uuid,
            now: this.#options.now,
            clock: () => new Date(this.#options.now()).toISOString(),
          });
          const managed = createBrowserAppManagedTools({
            windowId,
            threadId,
            // The owning or parent thread's Strict, so the run's page tools,
            // uploads and saves ask exactly where that thread's would.
            ...(readStrict === undefined ? {} : { strict: readStrict }),
            mode: current.authority.mode,
            modelId: current.modelId,
            executionPolicy: input.executionPolicy,
            inPlan,
            modelBindings: new Map(),
            resolveAuthority: () =>
              input.executionAuthority === undefined
                ? input.current()?.authority
                : input.executionAuthority(),
            resolveModelId: () => input.current()?.modelId,
            delegatedProfileIsCurrent: permitted,
            ...(input.downloadPermissions === undefined
              ? {}
              : {
                  downloadPermission: (request: {
                    readonly permissionId: string;
                    readonly profile: StoredBrowserProfile;
                  }) => {
                    const live = input.current();
                    return live === undefined
                      ? Promise.resolve(undefined)
                      : (input.downloadPermissions?.prepare({
                          ...request,
                          target: live,
                          callerIsCurrent: () =>
                            input.current() !== undefined &&
                            this.#options.agentDownloadsEnabled?.() === true &&
                            permitted(request.profile, origins),
                        }) ?? Promise.resolve(undefined));
                  },
                }),
            ...(input.uploadPermissions === undefined
              ? {}
              : {
                  uploadPermission: (request) => {
                    const live = input.current();
                    return live === undefined
                      ? undefined
                      : input.uploadPermissions?.prepare({
                          ...request,
                          target: live,
                          callerIsCurrent: () =>
                            input.current() !== undefined &&
                            permitted(request.profile, [request.origin]),
                        });
                  },
                }),
            browser: {
              pageToolsEnabled: service.pageToolsEnabled,
              inspectThread: (window, thread) => service.inspectThread(window, thread),
              create: (request) => service.create(request),
              act: (request) => service.act(request),
              saveDownload: (request) => service.saveDownload(request),
              releaseThread: (window, thread) => service.releaseThread(window, thread),
            },
            approvals: {
              request: async () => "denied",
              isRemembered: (origin, candidate) =>
                candidate !== undefined && permitted(candidate, [origin]),
              isUnattendedScope: () => true,
              isPairedDevice: () => false,
            },
            uuid: this.#options.uuid,
          });
          entry = {
            service,
            tools: managed,
            grantId,
            windowId,
            ...(execution === undefined ? {} : { executionOwnerId: execution.ownerId }),
            callerIsCurrent: () => input.current() !== undefined,
          };
          this.#active.set(ownerKey, entry);
        }
        const answer = await entry.tools.execute(call);
        const live = input.current();
        if (
          closing !== undefined ||
          live === undefined ||
          !this.#options.grants.isCurrent(entry.grantId, live, profile, origins) ||
          !(await ownerIsCurrent(entry))
        )
          return {
            result: {
              error: "browser-session-ended",
              effect: "unknown",
              message:
                "The permission, caller or native owner ended while the operation was running. No observation is returned. Check the site before retrying an action.",
            },
            isError: true,
          };
        return answer;
      },
    };
    return withToolFamilyHelp(
      {
        ...tools,
        execute: async (call) => {
          activeCalls++;
          try {
            return await tools.execute(call);
          } finally {
            activeCalls--;
          }
        },
      },
      browserToolHelp(this.#options.pageToolsEnabled),
    );
  }

  async settle(): Promise<void> {
    const ended = [...this.#active.entries()].filter(([, row]) => !row.callerIsCurrent());
    for (const [id] of ended) this.#active.delete(id);
    await Promise.all(ended.map(([, row]) => row.service.close()));
  }

  async revoke(grantId: string): Promise<void> {
    const entries = [...this.#active.entries()].filter(([, entry]) => entry.grantId === grantId);
    for (const [id] of entries) this.#active.delete(id);
    await Promise.all(entries.map(([, entry]) => entry.service.close()));
  }

  async closeWindow(windowId: WindowId): Promise<void> {
    const entries = [...this.#active.entries()].filter(
      ([, entry]) =>
        entry.executionOwnerId === undefined && String(entry.windowId) === String(windowId),
    );
    for (const [id] of entries) this.#active.delete(id);
    await Promise.all(entries.map(([, entry]) => entry.service.close()));
  }

  async close(): Promise<void> {
    const entries = [...this.#active.values()];
    this.#active.clear();
    await Promise.all(entries.map((entry) => entry.service.close()));
  }
}

function originOf(value: string): ReadonlyArray<string> {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? [url.origin] : [];
  } catch {
    return [];
  }
}

/** A site-limited native Browser grant never changes the caller's ambient network grant. */
export function currentManagedChildBrowserTarget(
  run: AgentRun,
  input: {
    readonly canReview: (run: AgentRun) => boolean;
    readonly resolveParent: (
      threadId: BrowserThreadId,
      mode: FolderBoundRoute,
    ) => ToolActionAuthority | undefined;
    /** Asked at the level the child's own session runs at. */
    readonly supportsTools: (
      providerInstanceId: ProviderInstanceId,
      modelId: ProviderModelId,
      level: AppToolThreadLevel,
    ) => boolean;
  },
): CurrentBrowserSessionTarget | undefined {
  if (
    run.executionKind !== "octant-managed" ||
    String(run.routingReceipt.executionResolution.hostId) !== String(LOCAL_HOST_ID) ||
    !run.authority.tools ||
    run.workspaceReceipt.kind === THREAD_WORKSPACE.text ||
    !input.canReview(run)
  )
    return undefined;
  if (run.workspaceReceipt.kind === THREAD_WORKSPACE.checkout && !run.workspaceReceipt.verified)
    return undefined;
  const parent = decodeBrowserThreadId(String(run.parentThreadId));
  const mode = run.workspaceReceipt.mode;
  const parentAuthority = input.resolveParent(parent, mode);
  if (
    parentAuthority === undefined ||
    String(parentAuthority.projectId) !== String(run.workspaceReceipt.projectId)
  )
    return undefined;
  const execution = effectiveAgentRunExecutionTarget(run.routingReceipt);
  if (
    !input.supportsTools(execution.providerInstanceId, execution.modelId, {
      executionPolicy: run.authority.executionPolicy,
    })
  )
    return undefined;
  const authority: ToolActionAuthority = {
    hostId: parentAuthority.hostId,
    mode,
    projectId: run.workspaceReceipt.projectId,
    providerInstanceId: execution.providerInstanceId,
    extension: { kind: "core" },
  };
  return {
    target: {
      grantee: { kind: "child", runId: run.id },
      label: run.task.slice(0, 256),
      authority,
      modelId: execution.modelId,
    },
    revision: JSON.stringify({
      requestId: run.requestId,
      generation: run.generation ?? 1,
      workspace: run.workspaceReceipt,
      authority: run.authority,
      parent: parentAuthority,
      digest: run.routingReceipt.effectiveAuthorityDigest,
    }),
  };
}
