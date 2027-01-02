import { createHash } from "node:crypto";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeUtcTimestamp,
  type EventActor,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type {
  ConnectorOfferProposal,
  ConnectorOfferProposalChange,
  ConnectorOfferProposalDecisionResult,
  ExtensionSnapshot,
  McpServerSignInView,
} from "@octant/contracts/extension-rpc";

type ExtensionPackageState = ExtensionSnapshot["packages"][number];
import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type { ExtensionInstallInfo } from "../persistence/extensionProjection";
import type { WaitingAskListener } from "../waitingAsk";
import type { ExtensionProjectPinStore } from "./extensionProjectPinStore";

const DEFAULT_PROPOSAL_TTL_MS = 15 * 60_000;
const MAX_PENDING_PROPOSALS_PER_WINDOW = 16;

interface ExtensionSnapshotBinding {
  readonly extensionId: string;
  readonly label: string;
  readonly fromMode: ExtensionProjectOfferMode;
  readonly toMode: ExtensionProjectOfferMode;
  readonly direction: "add" | "remove" | "neutral";
  readonly packageId: string;
  readonly version: string;
  readonly digest: string;
  readonly installGeneration: number;
  readonly accountBindingDigest: string;
}

interface StoredProposal {
  readonly proposal: ConnectorOfferProposal;
  readonly mode: FolderBoundRoute;
  readonly authorityScopeId: WindowId;
  readonly expectedAggregateVersion: number;
  readonly expiresAtMs: number;
  readonly bindings: ReadonlyArray<ExtensionSnapshotBinding>;
}

export interface ConnectorOfferProposalCaller {
  readonly scopeId: WindowId;
  readonly actsAsHostPerson: boolean;
  readonly actor: EventActor;
}

export interface ConnectorOfferProposalServiceOptions {
  readonly projectPins: Pick<
    ExtensionProjectPinStore,
    "modeFor" | "aggregateVersion" | "applyReviewedBatch"
  >;
  readonly readSnapshot: () => ExtensionSnapshot;
  readonly readProject: (projectId: string) =>
    | {
        readonly id: ProjectId;
        readonly name: string;
        readonly type: string;
        readonly lifecycle: string;
      }
    | undefined;
  /** Live check that the thread is still active, not Done, and bound to the given Project. */
  readonly threadActiveInProject: (
    mode: FolderBoundRoute,
    threadId: string,
    projectId: string,
  ) => boolean;
  /**
   * Live check that an extension is currently inherited on this thread
   * (captured in `offeredExtensionIds` and not invalidated by reinstall), used
   * to judge strict 1-for-1 substitution direction.
   */
  readonly isInheritedInThread?: (
    mode: FolderBoundRoute,
    threadId: string,
    extensionId: string,
  ) => boolean;
  /** Live check that the originating window or person-paired device scope has not been revoked. */
  readonly isScopeCurrent: (scopeId: WindowId) => boolean;
  readonly extensionInstallInfo: (extensionId: string) => ExtensionInstallInfo | undefined;
  /** Passive sign-in status reader used to bind the currently signed-in account digest. */
  readonly readSignInStatus: (
    extensionId: string,
    componentId: string,
  ) => Promise<McpServerSignInView>;
  /**
   * Passive retained-consent identity reader (incorporates grant/credential
   * identity when optional display account fields are absent).
   */
  readonly readStandingAccessIdentity?: (
    extensionId: string,
    componentId: string,
  ) => Promise<string | undefined>;
  /**
   * Synchronous monotonic revision of standing sign-in/auth state, captured
   * before async account-binding reads and asserted unchanged synchronously
   * right before committing so interleaved auth mutations fail closed as `"stale"`.
   */
  readonly readAccountAuthRevision?: () => number;
  /** Passive Agent access Off reader so hidden Off connectors cannot be probed or suggested. */
  readonly connectorOff?: (target: {
    readonly extensionId: string;
    readonly componentId: string;
  }) => Promise<boolean>;
  readonly uuid: () => string;
  readonly now?: () => number;
  readonly ttlMs?: number;
  readonly onChanged?: () => void;
  readonly onAsked?: WaitingAskListener;
}

function packageLabel(pkg: ExtensionPackageState): string {
  const mcp = pkg.components.find((entry) => entry.component.kind === "mcp-server");
  return (
    (pkg.addedInSettings === true ? mcp?.component.displayName : undefined) ??
    pkg.displayName ??
    pkg.slug ??
    String(pkg.packageId)
  );
}

function modeActionPhrase(mode: ExtensionProjectOfferMode, label: string): string {
  switch (mode) {
    case "pin":
      return `Always offer ${label}`;
    case "suppress":
      return `Use ${label} only with @`;
    case "inherit":
      return `Reset ${label} to Default`;
  }
}

/**
 * Whether a connector is effectively automatically offered on a thread given
 * its Project override mode and whether it is currently inherited on the thread.
 */
function effectivelyOffered(mode: ExtensionProjectOfferMode, inheritedInThread: boolean): boolean {
  if (mode === "pin") return true;
  if (mode === "suppress") return false;
  return inheritedInThread;
}

/**
 * Classifies whether a Project override transition turns an automatically
 * offered connector OFF (`"remove"`), turns a non-offered connector ON
 * (`"add"`), or does neither (`"neutral"`), against live `(fromMode, inheritedInThread)`.
 */
function effectiveOfferDirection(
  fromMode: ExtensionProjectOfferMode,
  toMode: ExtensionProjectOfferMode,
  inheritedInThread: boolean,
): "add" | "remove" | "neutral" {
  const before = effectivelyOffered(fromMode, inheritedInThread);
  const after = effectivelyOffered(toMode, inheritedInThread);
  if (!before && after) return "add";
  if (before && !after) return "remove";
  return "neutral";
}

function buildSummary(
  projectName: string,
  bindings: ReadonlyArray<ExtensionSnapshotBinding>,
): string {
  const firstBinding = bindings[0];
  const raw =
    bindings.length === 1 && firstBinding !== undefined
      ? `${modeActionPhrase(firstBinding.toMode, firstBinding.label)} in ${projectName}?`
      : (() => {
          const added = bindings.find((b) => b.direction === "add");
          const removed = bindings.find((b) => b.direction === "remove");
          if (added !== undefined && removed !== undefined) {
            return `Use ${added.label} instead of ${removed.label} in ${projectName}?`;
          }
          return `Update connector settings in ${projectName}?`;
        })();
  return raw.length > 300 ? `${raw.slice(0, 297)}...` : raw;
}

async function computeAccountBindingDigest(
  pkg: ExtensionPackageState,
  readSignInStatus: (extensionId: string, componentId: string) => Promise<McpServerSignInView>,
  readStandingAccessIdentity?: (
    extensionId: string,
    componentId: string,
  ) => Promise<string | undefined>,
): Promise<{ readonly ok: true; readonly digest: string } | { readonly ok: false }> {
  const entries: Array<Readonly<Record<string, unknown>>> = [];
  for (const entry of pkg.components) {
    if (entry.component.kind !== "mcp-server") continue;
    const extId = String(pkg.extensionId);
    const compId = String(entry.component.id);
    let signIn: McpServerSignInView;
    try {
      signIn = await readSignInStatus(extId, compId);
    } catch {
      return { ok: false };
    }
    if (signIn.kind === "status-unavailable") {
      return { ok: false };
    }
    let standingIdentity: string | undefined;
    if (readStandingAccessIdentity !== undefined) {
      try {
        standingIdentity = await readStandingAccessIdentity(extId, compId);
      } catch {
        return { ok: false };
      }
    }
    if (signIn.kind === "signed-in") {
      if (readStandingAccessIdentity !== undefined && standingIdentity === undefined) {
        return { ok: false };
      }
      entries.push({
        componentId: compId,
        kind: signIn.kind,
        issuer: signIn.issuer,
        standingAccessIdentity: standingIdentity ?? null,
        workspaceId: signIn.account?.workspaceId ?? null,
        userId: signIn.account?.userId ?? null,
        grantedScopes: signIn.account?.grantedScopes ?? [],
        googleAccess: signIn.googleAccess ?? null,
      });
    } else {
      entries.push({
        componentId: compId,
        kind: signIn.kind,
        standingAccessIdentity: standingIdentity ?? null,
      });
    }
  }
  entries.sort((a, b) => String(a.componentId).localeCompare(String(b.componentId)));
  return {
    ok: true,
    digest: createHash("sha256").update(JSON.stringify(entries)).digest("hex"),
  };
}

const GENERIC_REFUSAL = "That connector change cannot be suggested for this Project.";

/**
 * Ephemeral, window-scoped store for agent-suggested Project connector
 * overrides (`octant_connectors` `suggest`).
 *
 * Security invariants:
 * - Zero journal or connector config mutations on `propose`.
 * - Enforces 1 change or strict 1-for-1 substitution (1 effective removal + 1 effective addition).
 * - Cleared on expiry, window revocation, Project archive, thread archive/Done, or host restart.
 * - Checks caller authorization and scope revocation BEFORE consuming a proposal.
 * - Serializes confirmation per proposal ID while letting `decline` win immediately.
 * - Revalidates proposal presence, expiry, live scope, active Project/thread binding,
 *   extension existence, installation generation, package identity, signed-in account
 *   binding, and exact aggregate revision after all awaits and right before committing.
 */
export class ConnectorOfferProposalService {
  readonly #options: ConnectorOfferProposalServiceOptions;
  readonly #proposals = new Map<string, StoredProposal>();
  readonly #confirmQueues = new Map<string, Promise<void>>();
  readonly #ttlMs: number;

  constructor(options: ConnectorOfferProposalServiceOptions) {
    this.#options = options;
    this.#ttlMs = options.ttlMs ?? DEFAULT_PROPOSAL_TTL_MS;
  }

  #now(): number {
    return this.#options.now?.() ?? Date.now();
  }

  #pruneExpired(): void {
    const nowMs = this.#now();
    let changed = false;
    for (const [id, stored] of this.#proposals) {
      if (nowMs >= stored.expiresAtMs) {
        this.#proposals.delete(id);
        changed = true;
      }
    }
    if (changed) this.#options.onChanged?.();
  }

  async propose(input: {
    readonly scopeId: WindowId;
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
    readonly projectId: string;
    readonly changes: ReadonlyArray<{
      readonly extensionId: string;
      readonly mode: ExtensionProjectOfferMode;
    }>;
    readonly reason: string;
  }): Promise<
    | { readonly status: "proposed"; readonly proposal: ConnectorOfferProposal }
    | { readonly status: "refused"; readonly error: string; readonly message: string }
  > {
    this.#pruneExpired();
    if (!this.#options.isScopeCurrent(input.scopeId)) {
      return {
        status: "refused",
        error: "unauthorized",
        message: "Window authority is no longer valid.",
      };
    }
    if (input.changes.length < 1 || input.changes.length > 2) {
      return {
        status: "refused",
        error: "invalid",
        message: "Provide 1 change or a strict 1-for-1 swap (1 removal and 1 addition).",
      };
    }
    if (input.changes.length === 2) {
      const [first, second] = input.changes;
      if (first === undefined || second === undefined || first.extensionId === second.extensionId) {
        return {
          status: "refused",
          error: "invalid",
          message: "Each change must name a distinct connector.",
        };
      }
    }
    const project = this.#options.readProject(input.projectId);
    if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type === THREAD_ROUTE.text
    ) {
      return {
        status: "refused",
        error: "invalid",
        message:
          "Project connector overrides are only available in active Projects with a folder or checkout.",
      };
    }
    if (!this.#options.threadActiveInProject(input.mode, input.threadId, input.projectId)) {
      return {
        status: "refused",
        error: "invalid",
        message: "This thread is no longer active in that Project.",
      };
    }
    const reason = input.reason.trim();
    if (reason.length === 0 || reason.length > 500) {
      return {
        status: "refused",
        error: "invalid",
        message: "Provide a brief reason for this change.",
      };
    }

    const snapshot = this.#options.readSnapshot();
    const expectedAggregateVersion = this.#options.projectPins.aggregateVersion(input.projectId);
    const authRevisionBefore = this.#options.readAccountAuthRevision?.();
    const bindings: ExtensionSnapshotBinding[] = [];

    for (const change of input.changes) {
      const pkg = snapshot.packages.find(
        (candidate) =>
          String(candidate.extensionId) === change.extensionId &&
          candidate.activation.installed &&
          candidate.source.kind !== "bundled",
      );
      if (pkg === undefined) {
        return { status: "refused", error: "invalid", message: GENERIC_REFUSAL };
      }
      const mcpComponents = pkg.components.filter((entry) => entry.component.kind === "mcp-server");
      if (mcpComponents.length === 0) {
        return { status: "refused", error: "invalid", message: GENERIC_REFUSAL };
      }
      // Do not act as an existence oracle for disabled, untrusted, or Agent-access-Off installations.
      if (!pkg.activation.trusted || !pkg.activation.pluginDesired) {
        return { status: "refused", error: "invalid", message: GENERIC_REFUSAL };
      }
      if (this.#options.connectorOff !== undefined) {
        for (const comp of mcpComponents) {
          const isOff = await this.#options
            .connectorOff({
              extensionId: change.extensionId,
              componentId: String(comp.component.id),
            })
            .catch(() => true);
          if (isOff) {
            return { status: "refused", error: "invalid", message: GENERIC_REFUSAL };
          }
        }
      }
      const fromMode = this.#options.projectPins.modeFor(input.projectId, change.extensionId);
      if (fromMode === change.mode) {
        return {
          status: "refused",
          error: "invalid",
          message: "That connector already uses the requested setting in this Project.",
        };
      }
      const inheritedInThread =
        this.#options.isInheritedInThread?.(input.mode, input.threadId, change.extensionId) ??
        false;
      const direction = effectiveOfferDirection(fromMode, change.mode, inheritedInThread);
      const installInfo = this.#options.extensionInstallInfo(change.extensionId);
      const accountDigest = await computeAccountBindingDigest(
        pkg,
        this.#options.readSignInStatus,
        this.#options.readStandingAccessIdentity,
      );
      if (!accountDigest.ok) {
        return {
          status: "refused",
          error: "unavailable",
          message: "Could not verify the connector's signed-in account right now.",
        };
      }
      bindings.push({
        extensionId: change.extensionId,
        label: packageLabel(pkg),
        fromMode,
        toMode: change.mode,
        direction,
        packageId: String(pkg.packageId),
        version: pkg.version,
        digest: pkg.digest,
        installGeneration: installInfo?.installGeneration ?? 1,
        accountBindingDigest: accountDigest.digest,
      });
    }

    if (bindings.length === 2) {
      const additions = bindings.filter((binding) => binding.direction === "add").length;
      const removals = bindings.filter((binding) => binding.direction === "remove").length;
      if (additions !== 1 || removals !== 1) {
        return {
          status: "refused",
          error: "invalid",
          message:
            "A two-change suggestion must pair one effective removal with one effective addition.",
        };
      }
    }

    // Revalidate live scope, Project, active thread, and standing auth revision
    // after async account/access reads.
    if (!this.#options.isScopeCurrent(input.scopeId)) {
      return {
        status: "refused",
        error: "unauthorized",
        message: "Window authority is no longer valid.",
      };
    }
    if (
      authRevisionBefore !== undefined &&
      this.#options.readAccountAuthRevision?.() !== authRevisionBefore
    ) {
      return {
        status: "refused",
        error: "unavailable",
        message: "A connector's signed-in account changed while preparing this suggestion.",
      };
    }
    const freshProject = this.#options.readProject(input.projectId);
    if (
      freshProject === undefined ||
      freshProject.lifecycle !== "active" ||
      freshProject.type === THREAD_ROUTE.text ||
      !this.#options.threadActiveInProject(input.mode, input.threadId, input.projectId)
    ) {
      return {
        status: "refused",
        error: "invalid",
        message: "This thread is no longer active in that Project.",
      };
    }

    const nowMs = this.#now();
    const expiresAtMs = nowMs + this.#ttlMs;
    const proposalId = this.#options.uuid();
    const changes: ConnectorOfferProposalChange[] = bindings.map((binding) => ({
      extensionId: binding.extensionId as never,
      label: binding.label,
      fromMode: binding.fromMode,
      toMode: binding.toMode,
    }));
    const proposal: ConnectorOfferProposal = {
      proposalId,
      threadId: input.threadId,
      projectId: freshProject.id,
      projectName: freshProject.name,
      summary: buildSummary(freshProject.name, bindings),
      reason,
      changes,
      requestedAt: decodeUtcTimestamp(new Date(nowMs).toISOString()),
      expiresAt: decodeUtcTimestamp(new Date(expiresAtMs).toISOString()),
    };

    // Enforce bounded proposals per window (evict oldest for this window if over cap).
    const forWindow = [...this.#proposals.values()].filter(
      (entry) => String(entry.authorityScopeId) === String(input.scopeId),
    );
    if (forWindow.length >= MAX_PENDING_PROPOSALS_PER_WINDOW) {
      forWindow.sort((a, b) => a.expiresAtMs - b.expiresAtMs);
      const oldest = forWindow[0];
      if (oldest !== undefined) this.#proposals.delete(oldest.proposal.proposalId);
    }

    this.#proposals.set(proposalId, {
      proposal,
      mode: input.mode,
      authorityScopeId: input.scopeId,
      expectedAggregateVersion,
      expiresAtMs,
      bindings,
    });
    this.#options.onChanged?.();
    this.#options.onAsked?.({ threadId: input.threadId, askId: proposalId }, () =>
      this.#proposals.has(proposalId),
    );
    return { status: "proposed", proposal };
  }

  list(
    scopeId: WindowId,
    options: { readonly actsAsHostPerson: boolean; readonly threadId?: string },
  ): ReadonlyArray<ConnectorOfferProposal> {
    this.#pruneExpired();
    if (!options.actsAsHostPerson || !this.#options.isScopeCurrent(scopeId)) return [];
    const results: ConnectorOfferProposal[] = [];
    for (const stored of this.#proposals.values()) {
      if (String(stored.authorityScopeId) !== String(scopeId)) continue;
      if (options.threadId !== undefined && stored.proposal.threadId !== options.threadId) continue;
      const project = this.#options.readProject(String(stored.proposal.projectId));
      if (
        project === undefined ||
        project.lifecycle !== "active" ||
        !this.#options.threadActiveInProject(
          stored.mode,
          stored.proposal.threadId,
          String(stored.proposal.projectId),
        )
      ) {
        this.#proposals.delete(stored.proposal.proposalId);
        this.#options.onChanged?.();
        continue;
      }
      results.push(stored.proposal);
    }
    return results.sort(
      (a, b) =>
        a.requestedAt.localeCompare(b.requestedAt) || a.proposalId.localeCompare(b.proposalId),
    );
  }

  async decide(
    caller: ConnectorOfferProposalCaller,
    input: { readonly proposalId: string; readonly decision: "confirm" | "decline" },
  ): Promise<ConnectorOfferProposalDecisionResult> {
    // 1. Check caller authorization and scope revocation BEFORE looking up or consuming!
    if (!caller.actsAsHostPerson || !this.#options.isScopeCurrent(caller.scopeId)) {
      return {
        kind: "unauthorized",
        message:
          "Only this computer's window or a paired person device may decide connector suggestions.",
      };
    }

    // Decline runs synchronously without waiting on any in-flight confirmation,
    // so an explicit decline wins immediately and prevents any paused confirm
    // from appending to the journal.
    if (input.decision === "decline") {
      const stored = this.#proposals.get(input.proposalId);
      if (stored === undefined) {
        return {
          kind: "not-found",
          proposalId: input.proposalId,
          message: "That connector suggestion is no longer waiting.",
        };
      }
      if (
        String(stored.authorityScopeId) !== String(caller.scopeId) ||
        !this.#options.isScopeCurrent(stored.authorityScopeId)
      ) {
        return {
          kind: "unauthorized",
          message: "This window is not authorized to decide that connector suggestion.",
        };
      }
      if (this.#now() >= stored.expiresAtMs) {
        this.#proposals.delete(input.proposalId);
        this.#options.onChanged?.();
        return {
          kind: "stale",
          proposalId: input.proposalId,
          message: "That connector suggestion expired. Ask again if you still want to change it.",
        };
      }
      this.#proposals.delete(input.proposalId);
      this.#options.onChanged?.();
      return { kind: "declined", proposalId: input.proposalId };
    }

    // Serialize confirmations per proposal ID so two concurrent confirm calls
    // never race past validation into duplicate batch appends.
    const previous = this.#confirmQueues.get(input.proposalId) ?? Promise.resolve();
    let release!: () => void;
    const currentLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => currentLock);
    this.#confirmQueues.set(input.proposalId, chained);
    try {
      await previous;
      return await this.#confirmStored(caller, input.proposalId);
    } finally {
      release();
      if (this.#confirmQueues.get(input.proposalId) === chained) {
        this.#confirmQueues.delete(input.proposalId);
      }
    }
  }

  async #confirmStored(
    caller: ConnectorOfferProposalCaller,
    proposalId: string,
  ): Promise<ConnectorOfferProposalDecisionResult> {
    if (!caller.actsAsHostPerson || !this.#options.isScopeCurrent(caller.scopeId)) {
      return {
        kind: "unauthorized",
        message:
          "Only this computer's window or a paired person device may decide connector suggestions.",
      };
    }

    const stored = this.#proposals.get(proposalId);
    if (stored === undefined) {
      return {
        kind: "not-found",
        proposalId,
        message: "That connector suggestion is no longer waiting.",
      };
    }

    // Check originating scope binding and revocation BEFORE consuming the proposal.
    if (
      String(stored.authorityScopeId) !== String(caller.scopeId) ||
      !this.#options.isScopeCurrent(stored.authorityScopeId)
    ) {
      return {
        kind: "unauthorized",
        message: "This window is not authorized to decide that connector suggestion.",
      };
    }

    const stale = (message: string): ConnectorOfferProposalDecisionResult => {
      if (this.#proposals.get(proposalId) === stored) {
        this.#proposals.delete(proposalId);
        this.#options.onChanged?.();
      }
      return { kind: "stale", proposalId, message };
    };

    const validateLiveSync = (
      expectedAuthRevision?: number,
    ):
      | { readonly ok: true; readonly packages: ReadonlyMap<string, ExtensionPackageState> }
      | { readonly ok: false; readonly result: ConnectorOfferProposalDecisionResult } => {
      if (
        !caller.actsAsHostPerson ||
        !this.#options.isScopeCurrent(caller.scopeId) ||
        !this.#options.isScopeCurrent(stored.authorityScopeId)
      ) {
        return {
          ok: false,
          result: {
            kind: "unauthorized",
            message: "Window authority was revoked before applying this suggestion.",
          },
        };
      }
      if (
        expectedAuthRevision !== undefined &&
        this.#options.readAccountAuthRevision !== undefined &&
        this.#options.readAccountAuthRevision() !== expectedAuthRevision
      ) {
        return {
          ok: false,
          result: stale(
            "The connector's signed-in account changed while confirming this suggestion. Nothing was changed.",
          ),
        };
      }
      if (this.#proposals.get(proposalId) !== stored) {
        return {
          ok: false,
          result: {
            kind: "not-found",
            proposalId,
            message: "That connector suggestion is no longer waiting.",
          },
        };
      }
      if (this.#now() >= stored.expiresAtMs) {
        return {
          ok: false,
          result: stale(
            "That connector suggestion expired. Ask again if you still want to change it.",
          ),
        };
      }
      const project = this.#options.readProject(String(stored.proposal.projectId));
      if (
        project === undefined ||
        project.lifecycle !== "active" ||
        project.type === THREAD_ROUTE.text
      ) {
        return {
          ok: false,
          result: stale("The Project is no longer active. Nothing was changed."),
        };
      }
      if (
        !this.#options.threadActiveInProject(
          stored.mode,
          stored.proposal.threadId,
          String(stored.proposal.projectId),
        )
      ) {
        return {
          ok: false,
          result: stale("This thread is no longer active in that Project. Nothing was changed."),
        };
      }
      const snapshot = this.#options.readSnapshot();
      const packages = new Map<string, ExtensionPackageState>();
      for (const binding of stored.bindings) {
        const pkg = snapshot.packages.find(
          (candidate) =>
            String(candidate.extensionId) === binding.extensionId &&
            candidate.activation.installed &&
            candidate.source.kind !== "bundled",
        );
        if (
          pkg === undefined ||
          !pkg.activation.trusted ||
          !pkg.activation.pluginDesired ||
          String(pkg.packageId) !== binding.packageId ||
          pkg.version !== binding.version ||
          pkg.digest !== binding.digest
        ) {
          return {
            ok: false,
            result: stale(
              "The connector changed since this suggestion was made. Nothing was changed.",
            ),
          };
        }
        const installInfo = this.#options.extensionInstallInfo(binding.extensionId);
        if ((installInfo?.installGeneration ?? 1) !== binding.installGeneration) {
          return {
            ok: false,
            result: stale(
              "The connector was reinstalled since this suggestion was made. Nothing was changed.",
            ),
          };
        }
        packages.set(binding.extensionId, pkg);
      }
      return { ok: true, packages };
    };

    // 2. Capture standing auth revision and run initial synchronous checks
    //    BEFORE starting any async account-binding reads.
    const authRevisionBefore = this.#options.readAccountAuthRevision?.();
    const initialCheck = validateLiveSync();
    if (!initialCheck.ok) return initialCheck.result;

    // 3. Revalidate signed-in account binding asynchronously (fail closed on read errors).
    for (const binding of stored.bindings) {
      const pkg = initialCheck.packages.get(binding.extensionId);
      if (pkg === undefined) {
        return stale("The connector changed since this suggestion was made. Nothing was changed.");
      }
      const currentAccountDigest = await computeAccountBindingDigest(
        pkg,
        this.#options.readSignInStatus,
        this.#options.readStandingAccessIdentity,
      );
      if (!currentAccountDigest.ok) {
        return stale("Could not verify the connector's signed-in account. Nothing was changed.");
      }
      if (currentAccountDigest.digest !== binding.accountBindingDigest) {
        return stale(
          "The connector's signed-in account changed since this suggestion was made. Nothing was changed.",
        );
      }
    }

    // 4. Immediately before committing (with zero awaits between here and
    //    `applyReviewedBatch`), revalidate EVERY invariant again — including
    //    standing auth revision — so no concurrent decline, expiry, revocation,
    //    archive/Done transition, reinstall, or interleaved sign-in/sign-out on
    //    either connector in a swap can slip through.
    const finalCheck = validateLiveSync(authRevisionBefore);
    if (!finalCheck.ok) return finalCheck.result;

    const outcome = this.#options.projectPins.applyReviewedBatch({
      projectId: String(stored.proposal.projectId),
      expectedAggregateVersion: stored.expectedAggregateVersion,
      changes: stored.bindings.map((binding) => ({
        extensionId: binding.extensionId,
        mode: binding.toMode,
      })),
      actor: caller.actor,
    });
    if (outcome !== "recorded") {
      return stale(
        "Project connector settings changed while this suggestion was waiting. Nothing was changed.",
      );
    }

    this.#proposals.delete(proposalId);
    this.#options.onChanged?.();
    return { kind: "applied", proposalId };
  }

  /** Clears all pending proposals belonging to a revoked window/device scope. */
  revokeWindow(scopeId: WindowId): void {
    let changed = false;
    for (const [id, stored] of this.#proposals) {
      if (String(stored.authorityScopeId) === String(scopeId)) {
        this.#proposals.delete(id);
        changed = true;
      }
    }
    if (changed) this.#options.onChanged?.();
  }

  /** Clears all pending proposals for a Project (e.g. when archived or purged). */
  forgetProject(projectId: string): void {
    let changed = false;
    for (const [id, stored] of this.#proposals) {
      if (String(stored.proposal.projectId) === projectId) {
        this.#proposals.delete(id);
        changed = true;
      }
    }
    if (changed) this.#options.onChanged?.();
  }

  /** Clears all pending proposals for a thread (e.g. when archived, deleted, or marked Done). */
  forgetThread(threadId: string): void {
    let changed = false;
    for (const [id, stored] of this.#proposals) {
      if (stored.proposal.threadId === threadId) {
        this.#proposals.delete(id);
        changed = true;
      }
    }
    if (changed) this.#options.onChanged?.();
  }

  /** Clears all pending proposals referencing an extension (e.g. on uninstall or sign-in change). */
  forgetExtension(extensionId: string): void {
    let changed = false;
    for (const [id, stored] of this.#proposals) {
      if (stored.bindings.some((binding) => binding.extensionId === extensionId)) {
        this.#proposals.delete(id);
        changed = true;
      }
    }
    if (changed) this.#options.onChanged?.();
  }
}
