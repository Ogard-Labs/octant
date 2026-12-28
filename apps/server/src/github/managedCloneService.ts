import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import {
  GITHUB_CLONE_AGGREGATE_TYPE,
  GITHUB_CLONE_REQUESTED,
  GITHUB_CLONE_TRANSITIONED,
  GithubCloneProgress,
  decodeGithubCloneCommandResponse,
  decodeGithubCloneOperationList,
  type BindingReceiptId,
  type CanonicalProjectBinding,
  type GithubAuthenticationSnapshot,
  type GithubCloneBatchItem,
  type GithubCloneBatchItemResult,
  type GithubCloneCommand,
  type GithubCloneCommandResponse,
  type GithubCloneDestinationSelection,
  type GithubCloneFailure,
  type GithubCloneFailureCode,
  type GithubCloneMode,
  type GithubCloneOperation,
  type GithubCloneOperationList,
  type GithubCloneRefusalReason,
  type GithubCloneRepositoryFacts,
  type GithubCloneState,
  type GithubProfileRef,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import type { EventActor } from "@octant/contracts/events";
import {
  classifyManagedDestination,
  decideGithubCloneAuthorization,
  decideGithubCloneConfirmation,
  decideGithubCloneRecovery,
  deriveManagedRepositorySegments,
  isGithubCloneTransitionAllowed,
  normalizeGithubOriginUrl,
  verifyClonedRepository,
  type ManagedDestinationObservation,
} from "@octant/domain";
import { Schema } from "effect";
import type { ResolvedGithubProfileTarget } from "./ghProfileEnvironment";
import type { GithubProfileResolution } from "./githubCapabilityService";
import type { ManagedCloneResult, ManagedGitResult } from "./managedCloneProcessPort";
import type {
  ManagedInventoryDerivation,
  ManagedInventoryRefusalCode,
  ManagedRepositoryInventory,
} from "./managedRepositoryInventory";

/** Narrow port for appending managed-clone events to the host event journal. */
export interface ManagedCloneJournalPort {
  append(input: never): unknown;
}

/** Narrow port for reading the rebuildable managed-clone projection. */
export interface ManagedCloneProjectionPort {
  getByRequestId(requestId: string): GithubCloneOperation | undefined;
  list(): ReadonlyArray<GithubCloneOperation>;
  findActiveConflict(input: {
    readonly host?: string;
    readonly nodeId: string;
    readonly digest: string;
    readonly destinationPath: string;
  }): GithubCloneOperation | undefined;
}

/** Narrow port for validating host checkout Project folder roots. */
export interface ManagedCloneRootValidatorPort {
  validate(
    projectType: typeof THREAD_ROUTE.checkout,
    path: string,
  ): Promise<CanonicalProjectBinding>;
}

/** Narrow port for issuing and consuming host folder-binding receipts. */
export interface ManagedCloneBindingReceiptPort {
  issue(input: {
    readonly windowId: WindowId;
    readonly projectType: typeof THREAD_ROUTE.checkout;
    readonly canonicalBinding: CanonicalProjectBinding;
    readonly now: number;
  }): {
    readonly receiptId: BindingReceiptId;
    readonly projectType: FolderBoundRoute;
    readonly expiresAt: number;
  };
  consume(input: {
    readonly receiptId: string;
    readonly authenticatedWindowId: WindowId;
    readonly projectType: typeof THREAD_ROUTE.checkout;
    readonly now: number;
  }): CanonicalProjectBinding;
}

type BindingReceipt = ReturnType<ManagedCloneBindingReceiptPort["issue"]>;

function isUnavailableBindingReceiptError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === "BindingReceiptError" &&
    "category" in error &&
    (error as { readonly category?: unknown }).category === "unavailable"
  );
}

const decodeProgress = Schema.decodeUnknownSync(GithubCloneProgress);

const BATCH_OBSERVE_CONCURRENCY = 4;

export interface ManagedCloneRepositoryFacts {
  readonly nodeId: string;
  readonly owner: string;
  readonly name: string;
  readonly visibility: "public" | "private" | "internal";
  readonly defaultBranch?: string;
  readonly host?: string;
  readonly accountLogin?: string;
}

/** One live normalized single-repository read; never served from a cache. */
export type ManagedCloneRepositoryObservation =
  | { readonly kind: "observed"; readonly repository: ManagedCloneRepositoryFacts }
  | { readonly kind: "not-found" }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "unavailable" };

export interface ManagedCloneObservationPort {
  observeRepository(
    identity: {
      readonly owner: string;
      readonly name: string;
      readonly profile?: ResolvedGithubProfileTarget | undefined;
    },
    signal: AbortSignal,
  ): Promise<ManagedCloneRepositoryObservation>;
}

export interface ManagedCloneProcessLike {
  clone(
    input: {
      readonly owner: string;
      readonly name: string;
      readonly stagingPath: string;
      readonly profile?: ResolvedGithubProfileTarget | undefined;
    },
    onProgress: (message: string) => void,
    signal: AbortSignal,
  ): Promise<ManagedCloneResult>;
  runGit(args: readonly string[], signal: AbortSignal): Promise<ManagedGitResult>;
  hooksDirectory(): string;
}

export interface ManagedCloneServiceOptions {
  readonly journal: ManagedCloneJournalPort;
  readonly projection: ManagedCloneProjectionPort;
  readonly inventory: ManagedRepositoryInventory;
  readonly process: ManagedCloneProcessLike;
  readonly observation: ManagedCloneObservationPort;
  readonly snapshot: (
    signal: AbortSignal,
  ) => Promise<Pick<GithubAuthenticationSnapshot, "state" | "account">>;
  readonly resolveProfile?: (
    ref: GithubProfileRef,
    signal: AbortSignal,
  ) => Promise<GithubProfileResolution>;
  readonly projectRootPort: ManagedCloneRootValidatorPort;
  readonly bindingReceiptStore: ManagedCloneBindingReceiptPort;
  readonly actor: EventActor;
  readonly uuid?: () => string;
  readonly clock?: () => string;
  readonly now?: () => number;
  /** Whether the bundled GitHub plugin is switched on; absent means on. */
  readonly isEffective?: () => boolean;
  /**
   * Makes a verified checkout a checkout Project for a batch the host runs on its
   * own. Absent, a batch that asks for Projects is refused.
   */
  readonly projects?: ManagedCloneProjectPort;
}

/**
 * Creates the checkout Project for a checkout the host cloned from a confirmed
 * batch, from a receipt the service has just issued to the confirming scope.
 * The window that confirmed may be closed by then, so the host binds it.
 */
export interface ManagedCloneProjectPort {
  createCheckoutProject(input: {
    readonly windowId: WindowId;
    readonly name: string;
    readonly receiptId: BindingReceiptId;
    readonly actor: EventActor;
  }): Promise<
    { readonly status: "created"; readonly projectId: ProjectId } | { readonly status: "failed" }
  >;
}

/**
 * How many confirmed clones the host runs at once. The renderer used to run
 * three workers itself, so a closed dialog or a phone sent to the background
 * cancelled every repository still waiting; the host now keeps the same pace.
 */
const HOST_CLONE_SLOTS = 3;

/**
 * What a finished clone becomes: a receipt the confirming window binds itself
 * (one repository confirmed at a time), a checkout on disk only, or a Code
 * Project the host makes (a batch the host runs).
 */
type CloneCompletion =
  | { readonly kind: "receipt" }
  | { readonly kind: "disk-only" }
  | { readonly kind: "project"; readonly name: string };

interface QueuedClone {
  readonly requestId: string;
  readonly mode: GithubCloneMode;
  readonly windowId: WindowId;
  readonly actor: EventActor;
  readonly completion: CloneCompletion;
}

interface ActiveRun {
  readonly controller: AbortController;
  readonly completion: Promise<void>;
}

type DerivedDestination = Extract<ManagedInventoryDerivation, { status: "derived" }>;

type DestinationDerivation =
  | { readonly kind: "derived"; readonly value: DerivedDestination }
  | {
      readonly kind: "refused";
      readonly reason: GithubCloneRefusalReason;
      readonly remediation?: string;
    };

type AuthorizeResult =
  | {
      readonly outcome: "allowed";
      readonly repository: ManagedCloneRepositoryFacts;
      readonly profileTarget?: ResolvedGithubProfileTarget;
    }
  | {
      readonly outcome: "refused";
      readonly reason: GithubCloneRefusalReason;
      readonly failureCode: GithubCloneFailureCode;
    };

interface AuthorizeResolvers {
  readonly snapshot: ManagedCloneServiceOptions["snapshot"];
  readonly resolveProfile: ManagedCloneServiceOptions["resolveProfile"];
}

/**
 * Server-authoritative managed-clone workflow: one explicitly confirmed
 * GitHub repository becomes one verified host-owned checkout plus one
 * ordinary checkout Project binding receipt. Every lifecycle step is journaled
 * before its side effect is reported, every failure is terminal and
 * non-destructive, and stale catalogue data never authorizes an effect.
 */
export class ManagedCloneService {
  readonly #journal: ManagedCloneJournalPort;
  readonly #projection: ManagedCloneProjectionPort;
  readonly #inventory: ManagedRepositoryInventory;
  readonly #process: ManagedCloneProcessLike;
  readonly #observation: ManagedCloneObservationPort;
  readonly #snapshot: ManagedCloneServiceOptions["snapshot"];
  readonly #resolveProfile: ManagedCloneServiceOptions["resolveProfile"];
  readonly #projectRootPort: ManagedCloneRootValidatorPort;
  readonly #bindingReceiptStore: ManagedCloneBindingReceiptPort;
  readonly #actor: EventActor;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #now: () => number;
  readonly #isEffective: (() => boolean) | undefined;
  readonly #projects: ManagedCloneProjectPort | undefined;
  readonly #activeRuns = new Map<string, ActiveRun>();
  readonly #queue: QueuedClone[] = [];
  #queueRunning = 0;
  readonly #progress = new Map<string, typeof GithubCloneProgress.Type>();

  constructor(options: ManagedCloneServiceOptions) {
    this.#journal = options.journal;
    this.#projection = options.projection;
    this.#inventory = options.inventory;
    this.#process = options.process;
    this.#observation = options.observation;
    this.#snapshot = options.snapshot;
    this.#resolveProfile = options.resolveProfile;
    this.#projectRootPort = options.projectRootPort;
    this.#bindingReceiptStore = options.bindingReceiptStore;
    this.#actor = options.actor;
    this.#uuid = options.uuid ?? randomUUID;
    this.#clock = options.clock ?? (() => new Date().toISOString());
    this.#now = options.now ?? Date.now;
    this.#isEffective = options.isEffective;
    this.#projects = options.projects;
  }

  async execute(
    command: GithubCloneCommand,
    context: { readonly windowId: WindowId; readonly actor?: EventActor },
    signal: AbortSignal,
  ): Promise<GithubCloneCommandResponse> {
    if (this.#isEffective?.() === false) {
      return this.#refuse("unavailable");
    }
    const actor = context.actor ?? this.#actor;
    try {
      switch (command.kind) {
        case "request-clone":
          return await this.#requestClone(command, context.windowId, actor, signal);
        case "request-clone-batch":
          return await this.#requestCloneBatch(command, context.windowId, actor, signal);
        case "confirm-clone":
          return await this.#confirmClone(command, context.windowId, actor);
        case "attach-existing":
          return await this.#attachExisting(command, context.windowId, actor);
        case "confirm-clone-batch":
          return this.#confirmCloneBatch(command, context.windowId, actor);
        case "cancel-clone":
          return await this.#cancelClone(command.requestId, actor);
      }
    } catch {
      return { kind: "refused", reason: "unavailable" };
    }
  }

  list(): GithubCloneOperationList {
    return decodeGithubCloneOperationList({
      operations: this.#projection
        .list()
        .slice(0, 100)
        .map((operation) => {
          const progress = this.#progress.get(operation.requestId);
          return { operation, ...(progress === undefined ? {} : { progress }) };
        }),
    });
  }

  /**
   * Restart reconciliation. Interrupted operations become terminal or demand
   * explicit user attention; nothing is re-run or reported successful
   * silently, and leftover staging is quarantined, never deleted.
   */
  async recover(): Promise<void> {
    for (const operation of this.#projection.list()) {
      if (isTerminal(operation.state)) continue;
      const inventory = this.#inventory.forRoot(operation.destination.inventoryPath);
      const stagingExists = await inventory.stagingExists(operation.requestId);
      const destination = await inventory.observeDestination(operation.destination.destinationPath);
      const action = decideGithubCloneRecovery({
        state: operation.state,
        mode: operation.mode,
        stagingExists,
        destinationExists: destination.exists,
      });
      if (action.action === "retain") continue;
      if (action.action === "recovery-required") {
        this.#transition(operation.requestId, "recovery-required", {});
        continue;
      }
      if (action.action === "quarantine-and-fail") {
        await inventory.quarantine(operation.requestId);
      }
      this.#transition(operation.requestId, "failed", {
        failure: { code: action.code },
      });
    }
  }

  /**
   * Server shutdown cancels every in-flight managed clone it owns. Queued
   * clones stay journaled as `queued`, and the next start fails them.
   */
  close(): void {
    this.#queue.length = 0;
    for (const run of this.#activeRuns.values()) {
      run.controller.abort(new Error("server-shutdown"));
    }
  }

  async #requestClone(
    command: Extract<GithubCloneCommand, { kind: "request-clone" }>,
    windowId: WindowId,
    actor: EventActor,
    signal: AbortSignal,
  ): Promise<GithubCloneCommandResponse> {
    const existing = this.#projection.getByRequestId(command.requestId);
    if (existing !== undefined) {
      if (
        existing.repository.nodeId !== command.nodeId ||
        (existing.repository.host ?? "github.com").toLowerCase() !==
          (command.profile?.host ?? "github.com").toLowerCase()
      ) {
        return this.#refuse("conflict");
      }
      return this.#respondOperation(existing);
    }
    const authorized = await this.#authorize(
      {
        nodeId: command.nodeId,
        owner: command.expectedOwner,
        name: command.expectedName,
        ...(command.profile === undefined ? {} : { profile: command.profile }),
      },
      signal,
    );
    if (authorized.outcome === "refused") return this.#refuse(authorized.reason);
    const repository = authorized.repository;
    const derivation =
      command.destination === undefined
        ? await this.#deriveInventoryDestination(repository)
        : await this.#deriveChosenDestination(command.destination, windowId);
    if (derivation.kind === "refused") {
      return this.#refuse(derivation.reason, derivation.remediation);
    }
    const destination = derivation.value;
    const destinationObservation = await this.#observeDestinationShape(
      destination.destinationPath,
      repository,
      signal,
    );
    const classification = classifyManagedDestination(destinationObservation);
    if (classification.kind === "collision") {
      return this.#refuse("collision", classification.code);
    }
    const conflict = this.#projection.findActiveConflict({
      ...(repository.host === undefined ? {} : { host: repository.host }),
      nodeId: repository.nodeId,
      digest: destination.digest,
      destinationPath: destination.destinationPath,
    });
    if (conflict !== undefined) return this.#refuse("conflict");
    const current = this.#journalRequestedOperation(
      command.requestId,
      classification.kind === "attachable" ? "attach-existing" : "clone",
      repository,
      destination,
      actor,
    );
    if (current === undefined) return this.#refuse("unavailable");
    return this.#respondOperation(current);
  }

  /**
   * Prepares a batch of repositories in one request so a single folder-picker
   * binding receipt can serve every repository headed into that parent folder
   * without widening receipt replayability across separate requests.
   */
  async #requestCloneBatch(
    command: Extract<GithubCloneCommand, { kind: "request-clone-batch" }>,
    windowId: WindowId,
    actor: EventActor,
    signal: AbortSignal,
  ): Promise<GithubCloneCommandResponse> {
    if (signal.aborted) return this.#refuse("unavailable");

    type ResolvedParent =
      | { readonly kind: "ready"; readonly canonicalRoot: string }
      | {
          readonly kind: "refused";
          readonly reason: GithubCloneRefusalReason;
          readonly remediation?: string;
        };

    // Memoize host auth/profile checks for the duration of this single batch
    // request while still performing a live per-repository observation for
    // every repository.
    let batchSnapshot: Promise<Pick<GithubAuthenticationSnapshot, "state" | "account">> | undefined;
    const batchProfiles = new Map<string, Promise<GithubProfileResolution>>();
    const resolveProfilePort = this.#resolveProfile;
    const batchResolvers: AuthorizeResolvers = {
      snapshot: (requestSignal) => {
        batchSnapshot ??= this.#snapshot(requestSignal);
        return batchSnapshot;
      },
      resolveProfile:
        resolveProfilePort === undefined
          ? undefined
          : (ref, requestSignal) => {
              const key = `${ref.host.toLowerCase()}|${ref.login.toLowerCase()}`;
              let pending = batchProfiles.get(key);
              if (pending === undefined) {
                pending = resolveProfilePort(ref, requestSignal);
                batchProfiles.set(key, pending);
              }
              return pending;
            },
    };

    const itemsToAuthorize: Array<{ readonly index: number; readonly item: GithubCloneBatchItem }> =
      [];
    const preSeenRequestIds = new Set<string>();
    for (let index = 0; index < command.items.length; index += 1) {
      const item = command.items[index];
      if (item === undefined) continue;
      if (preSeenRequestIds.has(item.requestId)) continue;
      preSeenRequestIds.add(item.requestId);
      if (this.#projection.getByRequestId(item.requestId) !== undefined) continue;
      itemsToAuthorize.push({ index, item });
    }

    const authorizationByIndex = new Map<number, AuthorizeResult>();
    await runWithConcurrency(
      itemsToAuthorize,
      BATCH_OBSERVE_CONCURRENCY,
      async ({ index, item }) => {
        if (signal.aborted) return;
        const result = await this.#authorize(
          {
            nodeId: item.nodeId,
            owner: item.expectedOwner,
            name: item.expectedName,
            ...(item.profile === undefined ? {} : { profile: item.profile }),
          },
          signal,
          batchResolvers,
        );
        authorizationByIndex.set(index, result);
      },
      signal,
    );

    if (signal.aborted) return this.#refuse("unavailable");

    // Consume and validate each distinct parent folder receipt at most once —
    // ONLY for deduplicated new items whose live authorization succeeded, so
    // auth/profile failures or caller disconnects never burn unspent receipts.
    const resolvedParents = new Map<string, ResolvedParent>();
    const neededReceiptIds = new Set<string>();
    for (const { index, item } of itemsToAuthorize) {
      if (item.destination === undefined) continue;
      const authorized = authorizationByIndex.get(index);
      if (authorized?.outcome !== "allowed") continue;
      neededReceiptIds.add(item.destination.parentReceiptId);
    }
    for (const receiptId of neededReceiptIds) {
      if (signal.aborted) return this.#refuse("unavailable");
      resolvedParents.set(receiptId, await this.#consumeAndValidateParent(receiptId, windowId));
    }

    const results: Array<GithubCloneBatchItemResult> = [];
    const seenRequestIds = new Set<string>();
    const batchRepoKeys = new Set<string>();
    const batchDestinationDigests = new Set<string>();
    const batchDestinationPaths = new Set<string>();

    const finishAbortedBatch = (startIndex: number): GithubCloneCommandResponse => {
      if (results.length === 0) return this.#refuse("unavailable");
      for (let rest = startIndex; rest < command.items.length; rest += 1) {
        const remaining = command.items[rest];
        if (remaining === undefined) continue;
        results.push({
          requestId: remaining.requestId,
          outcome: { kind: "refused", reason: "unavailable" },
        });
      }
      return decodeGithubCloneCommandResponse({ kind: "batch", results });
    };

    for (let index = 0; index < command.items.length; index += 1) {
      if (signal.aborted) return finishAbortedBatch(index);
      const item = command.items[index];
      if (item === undefined) continue;
      if (seenRequestIds.has(item.requestId)) {
        results.push({
          requestId: item.requestId,
          outcome: {
            kind: "refused",
            reason: "conflict",
            remediation: "duplicate-request-in-batch",
          },
        });
        continue;
      }
      seenRequestIds.add(item.requestId);

      const existing = this.#projection.getByRequestId(item.requestId);
      if (existing !== undefined) {
        if (
          existing.repository.nodeId !== item.nodeId ||
          (existing.repository.host ?? "github.com").toLowerCase() !==
            (item.profile?.host ?? "github.com").toLowerCase()
        ) {
          results.push({
            requestId: item.requestId,
            outcome: { kind: "refused", reason: "conflict" },
          });
        } else {
          batchRepoKeys.add(repositoryKey(existing.repository.host, existing.repository.nodeId));
          batchDestinationDigests.add(existing.destination.digest);
          batchDestinationPaths.add(existing.destination.destinationPath.toLowerCase());
          results.push({
            requestId: item.requestId,
            outcome: { kind: "operation", operation: existing },
          });
        }
        continue;
      }

      const authorized = authorizationByIndex.get(index);
      if (authorized === undefined || authorized.outcome === "refused") {
        results.push({
          requestId: item.requestId,
          outcome: {
            kind: "refused",
            reason: authorized?.outcome === "refused" ? authorized.reason : "unavailable",
          },
        });
        continue;
      }
      const repository = authorized.repository;
      const repoKey = repositoryKey(repository.host, repository.nodeId);
      if (batchRepoKeys.has(repoKey)) {
        results.push({
          requestId: item.requestId,
          outcome: {
            kind: "refused",
            reason: "conflict",
            remediation: "duplicate-repository-in-batch",
          },
        });
        continue;
      }

      let derivation: DestinationDerivation;
      if (item.destination === undefined) {
        derivation = await this.#deriveInventoryDestination(repository);
      } else {
        const parent = resolvedParents.get(item.destination.parentReceiptId);
        if (parent === undefined) {
          derivation = { kind: "refused", reason: "invalid" };
        } else if (parent.kind === "refused") {
          derivation = parent;
        } else {
          const derived = await this.#inventory
            .forRoot(parent.canonicalRoot)
            .deriveDestination([item.destination.folderName]);
          derivation = this.#derivationOutcome(derived, { chosen: true });
        }
      }
      if (derivation.kind === "refused") {
        results.push({
          requestId: item.requestId,
          outcome: {
            kind: "refused",
            reason: derivation.reason,
            ...(derivation.remediation === undefined
              ? {}
              : { remediation: derivation.remediation }),
          },
        });
        continue;
      }

      const destination = derivation.value;
      const normalizedPath = destination.destinationPath.toLowerCase();
      if (
        batchDestinationDigests.has(destination.digest) ||
        batchDestinationPaths.has(normalizedPath)
      ) {
        results.push({
          requestId: item.requestId,
          outcome: {
            kind: "refused",
            reason: "collision",
            remediation: "duplicate-destination-in-batch",
          },
        });
        continue;
      }

      const destinationObservation = await this.#observeDestinationShape(
        destination.destinationPath,
        repository,
        signal,
      );
      if (signal.aborted) return finishAbortedBatch(index);
      const classification = classifyManagedDestination(destinationObservation);
      if (classification.kind === "collision") {
        results.push({
          requestId: item.requestId,
          outcome: { kind: "refused", reason: "collision", remediation: classification.code },
        });
        continue;
      }

      // Re-check idempotency synchronously after awaits so a concurrent request
      // for the same requestId never causes a journal expectedVersion crash.
      const racedExisting = this.#projection.getByRequestId(item.requestId);
      if (racedExisting !== undefined) {
        results.push({
          requestId: item.requestId,
          outcome:
            racedExisting.repository.nodeId === item.nodeId &&
            (racedExisting.repository.host ?? "github.com").toLowerCase() ===
              (item.profile?.host ?? "github.com").toLowerCase()
              ? { kind: "operation", operation: racedExisting }
              : { kind: "refused", reason: "conflict" },
        });
        continue;
      }

      const conflict = this.#projection.findActiveConflict({
        ...(repository.host === undefined ? {} : { host: repository.host }),
        nodeId: repository.nodeId,
        digest: destination.digest,
        destinationPath: destination.destinationPath,
      });
      if (conflict !== undefined) {
        results.push({
          requestId: item.requestId,
          outcome: { kind: "refused", reason: "conflict" },
        });
        continue;
      }

      const current = this.#journalRequestedOperation(
        item.requestId,
        classification.kind === "attachable" ? "attach-existing" : "clone",
        repository,
        destination,
        actor,
      );
      if (current === undefined) {
        results.push({
          requestId: item.requestId,
          outcome: { kind: "refused", reason: "unavailable" },
        });
        continue;
      }
      batchRepoKeys.add(repoKey);
      batchDestinationDigests.add(destination.digest);
      batchDestinationPaths.add(normalizedPath);
      results.push({
        requestId: item.requestId,
        outcome: { kind: "operation", operation: current },
      });
    }

    return decodeGithubCloneCommandResponse({ kind: "batch", results });
  }

  #journalRequestedOperation(
    requestId: string,
    mode: "clone" | "attach-existing",
    repository: ManagedCloneRepositoryFacts,
    destination: DerivedDestination,
    actor: EventActor,
  ): GithubCloneOperation | undefined {
    const requestedAt = this.#clock();
    const operation: GithubCloneOperation = {
      requestId,
      state: "awaiting-confirmation",
      mode,
      repository: toRepositoryFacts(repository),
      destination: {
        inventoryPath: destination.inventoryPath,
        destinationPath: destination.destinationPath,
        digest: destination.digest,
      },
      version: 1,
      requestedAt,
      updatedAt: requestedAt,
    } as GithubCloneOperation;
    this.#journal.append({
      aggregate: {
        aggregateType: GITHUB_CLONE_AGGREGATE_TYPE,
        aggregateId: requestId,
      },
      expectedVersion: 0,
      events: [
        {
          eventId: this.#uuid(),
          eventName: GITHUB_CLONE_REQUESTED,
          eventVersion: 1,
          correlationId: this.#uuid(),
          actor,
          occurredAt: requestedAt,
          payload: { operation },
        },
      ],
    } as never);
    return this.#projection.getByRequestId(requestId);
  }

  /** Derive the destination Octant chooses inside its own repository inventory. */
  async #deriveInventoryDestination(
    repository: ManagedCloneRepositoryFacts,
  ): Promise<DestinationDerivation> {
    const segments = deriveManagedRepositorySegments({
      ...(repository.host === undefined ? {} : { host: repository.host }),
      owner: repository.owner,
      name: repository.name,
    });
    if (segments.kind !== "derived") return { kind: "refused", reason: "invalid" };
    const derivation = await this.#inventory.deriveDestination(segments.segments);
    return this.#derivationOutcome(derivation, { chosen: false });
  }

  /**
   * Derive the destination the person chose: the parent folder arrives as a
   * one-time host-issued binding receipt, the folder name is one strict
   * segment, and the final path is computed on the server. The receipt is
   * consumed here so the confirmed operation is durable even if the receipt
   * has expired by confirmation time.
   */
  async #deriveChosenDestination(
    selection: GithubCloneDestinationSelection,
    windowId: WindowId,
  ): Promise<DestinationDerivation> {
    const parent = await this.#consumeAndValidateParent(selection.parentReceiptId, windowId);
    if (parent.kind === "refused") return parent;
    const derivation = await this.#inventory
      .forRoot(parent.canonicalRoot)
      .deriveDestination([selection.folderName]);
    return this.#derivationOutcome(derivation, { chosen: true });
  }

  async #consumeAndValidateParent(
    receiptId: string,
    windowId: WindowId,
  ): Promise<
    | { readonly kind: "ready"; readonly canonicalRoot: string }
    | {
        readonly kind: "refused";
        readonly reason: GithubCloneRefusalReason;
        readonly remediation?: string;
      }
  > {
    let binding: CanonicalProjectBinding;
    try {
      binding = this.#bindingReceiptStore.consume({
        receiptId,
        authenticatedWindowId: windowId,
        projectType: THREAD_ROUTE.checkout,
        now: this.#now(),
      });
    } catch (error) {
      return {
        kind: "refused",
        reason: "invalid",
        remediation: isUnavailableBindingReceiptError(error)
          ? "The destination folder selection expired. Choose the folder again."
          : "The destination folder selection is no longer valid. Choose the folder again.",
      };
    }
    try {
      const parent = await this.#projectRootPort.validate(
        THREAD_ROUTE.checkout,
        binding.canonicalRoot,
      );
      return { kind: "ready", canonicalRoot: parent.canonicalRoot };
    } catch {
      return {
        kind: "refused",
        reason: "unavailable",
        remediation: "The destination folder is not available on the host.",
      };
    }
  }

  #derivationOutcome(
    derivation: ManagedInventoryDerivation,
    options: { readonly chosen: boolean },
  ): DestinationDerivation {
    if (derivation.status === "derived") return { kind: "derived", value: derivation };
    if (derivation.status === "unavailable" || derivation.code === "inventory-unavailable") {
      return {
        kind: "refused",
        reason: "unavailable",
        ...(options.chosen
          ? { remediation: "The destination folder is not available on the host." }
          : {}),
      };
    }
    if (options.chosen && derivation.code === "path-confinement") {
      return { kind: "refused", reason: "invalid", remediation: "destination-path-refused" };
    }
    return { kind: "refused", reason: "collision", remediation: derivation.code };
  }

  async #confirmClone(
    command: Extract<GithubCloneCommand, { kind: "confirm-clone" }>,
    windowId: WindowId,
    actor: EventActor,
  ): Promise<GithubCloneCommandResponse> {
    const operation = this.#projection.getByRequestId(command.requestId);
    if (operation === undefined) return this.#refuse("not-found");
    const confirmation = decideGithubCloneConfirmation({
      operation: {
        state: operation.state,
        nodeId: operation.repository.nodeId,
        destinationDigest: operation.destination.digest,
      },
      command: { nodeId: command.nodeId, destinationDigest: command.destinationDigest },
    });
    if (confirmation.decision === "deny") {
      return this.#refuse(confirmation.code === "state" ? "conflict" : "invalid");
    }
    if (operation.mode !== "clone") {
      return this.#refuse("conflict", "attach-existing-required");
    }
    if (this.#activeRuns.has(command.requestId)) return this.#refuse("conflict");
    const completion = windowCompletion(command.issueBinding);
    return this.#ownRun(command.requestId, (runSignal) =>
      this.#runClonePipeline(operation, windowId, actor, completion, runSignal),
    );
  }

  async #attachExisting(
    command: Extract<GithubCloneCommand, { kind: "attach-existing" }>,
    windowId: WindowId,
    actor: EventActor,
  ): Promise<GithubCloneCommandResponse> {
    const operation = this.#projection.getByRequestId(command.requestId);
    if (operation === undefined) return this.#refuse("not-found");
    const confirmation = decideGithubCloneConfirmation({
      operation: {
        state: operation.state,
        nodeId: operation.repository.nodeId,
        destinationDigest: operation.destination.digest,
      },
      command: { nodeId: command.nodeId, destinationDigest: command.destinationDigest },
    });
    if (confirmation.decision === "deny") {
      return this.#refuse(confirmation.code === "state" ? "conflict" : "invalid");
    }
    if (operation.mode !== "attach-existing") {
      return this.#refuse("conflict", "managed-clone-required");
    }
    if (this.#activeRuns.has(command.requestId)) return this.#refuse("conflict");
    const completion = windowCompletion(command.issueBinding);
    return this.#ownRun(command.requestId, (runSignal) =>
      this.#runAttachPipeline(operation, windowId, actor, completion, runSignal),
    );
  }

  /**
   * Accepts a whole confirmed batch and returns at once with every accepted
   * repository `queued`. Each item is held to the plan the person saw (node
   * identity, previewed destination digest, clone or attach), and a refused
   * item never stops the others.
   */
  #confirmCloneBatch(
    command: Extract<GithubCloneCommand, { kind: "confirm-clone-batch" }>,
    windowId: WindowId,
    actor: EventActor,
  ): GithubCloneCommandResponse {
    const addAsCodeProjects = command.addAsCodeProjects ?? true;
    if (addAsCodeProjects && this.#projects === undefined) return this.#refuse("unavailable");
    const seen = new Set<string>();
    const results: GithubCloneBatchItemResult[] = [];
    // Items queued before a failed journal append still start: an append that
    // throws partway must not strand the ones already accepted.
    try {
      for (const item of command.items) {
        const refuse = (reason: GithubCloneRefusalReason, remediation?: string) =>
          results.push({
            requestId: item.requestId,
            outcome: {
              kind: "refused",
              reason,
              ...(remediation === undefined ? {} : { remediation }),
            },
          });
        if (seen.has(item.requestId)) {
          refuse("invalid", "duplicate-request-in-batch");
          continue;
        }
        seen.add(item.requestId);
        const operation = this.#projection.getByRequestId(item.requestId);
        if (operation === undefined) {
          refuse("not-found");
          continue;
        }
        const confirmation = decideGithubCloneConfirmation({
          operation: {
            state: operation.state,
            nodeId: operation.repository.nodeId,
            destinationDigest: operation.destination.digest,
          },
          command: { nodeId: item.nodeId, destinationDigest: item.destinationDigest },
        });
        if (confirmation.decision === "deny") {
          refuse(confirmation.code === "state" ? "conflict" : "invalid");
          continue;
        }
        if (operation.mode !== item.mode) {
          refuse(
            "conflict",
            operation.mode === "clone" ? "managed-clone-required" : "attach-existing-required",
          );
          continue;
        }
        if (this.#activeRuns.has(item.requestId)) {
          refuse("conflict");
          continue;
        }
        const queued = this.#transition(item.requestId, "queued", {}, actor);
        this.#queue.push({
          requestId: item.requestId,
          mode: operation.mode,
          windowId,
          actor,
          completion: addAsCodeProjects
            ? { kind: "project", name: item.projectName ?? operation.repository.name }
            : { kind: "disk-only" },
        });
        results.push({
          requestId: item.requestId,
          outcome: { kind: "operation", operation: queued },
        });
      }
    } finally {
      this.#startQueuedClones();
    }
    return decodeGithubCloneCommandResponse({ kind: "batch", results });
  }

  /**
   * Starts queued clones while a host slot is free. A run that settles, in
   * any state, frees its slot and starts the next one. While GitHub is
   * switched off nothing new starts: what is still queued fails closed.
   */
  #startQueuedClones(): void {
    while (this.#queueRunning < HOST_CLONE_SLOTS) {
      const next = this.#queue.shift();
      if (next === undefined) return;
      const operation = this.#projection.getByRequestId(next.requestId);
      if (operation?.state !== "queued" || this.#activeRuns.has(next.requestId)) continue;
      if (this.#isEffective?.() === false) {
        void this.#fail(next.requestId, "capability-unavailable", {}, next.actor).catch(
          () => undefined,
        );
        continue;
      }
      this.#queueRunning += 1;
      void this.#ownRun(next.requestId, (runSignal) =>
        next.mode === "clone"
          ? this.#runClonePipeline(operation, next.windowId, next.actor, next.completion, runSignal)
          : this.#runAttachPipeline(
              operation,
              next.windowId,
              next.actor,
              next.completion,
              runSignal,
            ),
      )
        .catch(() => this.#failUnsettled(next.requestId, next.actor))
        .finally(() => {
          this.#queueRunning -= 1;
          this.#startQueuedClones();
        });
    }
  }

  /**
   * A queued run that threw (a refused transition, an unreadable inventory)
   * has no caller to report to, so it is failed here rather than left in a
   * state that reserves its repository and destination forever.
   */
  async #failUnsettled(requestId: string, actor: EventActor): Promise<void> {
    const operation = this.#projection.getByRequestId(requestId);
    if (operation === undefined || isTerminal(operation.state)) return;
    if (operation.state === "recovery-required") return;
    try {
      await this.#fail(requestId, "unavailable", {}, actor);
    } catch {
      // The journal refused the failure too; recovery on the next start settles it.
    }
  }

  async #cancelClone(requestId: string, actor: EventActor): Promise<GithubCloneCommandResponse> {
    const operation = this.#projection.getByRequestId(requestId);
    if (operation === undefined) return this.#refuse("not-found");
    const active = this.#activeRuns.get(requestId);
    if (active !== undefined) {
      active.controller.abort(new Error("managed-clone-cancelled"));
      await active.completion;
      const settled = this.#projection.getByRequestId(requestId);
      return settled === undefined ? this.#refuse("not-found") : this.#respondOperation(settled);
    }
    if (isTerminal(operation.state)) return this.#respondOperation(operation);
    if (operation.state === "queued") {
      const index = this.#queue.findIndex((queued) => queued.requestId === requestId);
      if (index !== -1) this.#queue.splice(index, 1);
    }
    if (
      operation.state !== "awaiting-confirmation" &&
      operation.state !== "queued" &&
      operation.state !== "recovery-required"
    ) {
      await this.#inventory.forRoot(operation.destination.inventoryPath).quarantine(requestId);
    }
    const cancelled = this.#transition(requestId, "cancelled", {}, actor);
    return this.#respondOperation(cancelled);
  }

  async #ownRun(
    requestId: string,
    pipeline: (signal: AbortSignal) => Promise<GithubCloneCommandResponse>,
  ): Promise<GithubCloneCommandResponse> {
    const controller = new AbortController();
    let settle!: () => void;
    const completion = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.#activeRuns.set(requestId, { controller, completion });
    try {
      return await pipeline(controller.signal);
    } finally {
      this.#activeRuns.delete(requestId);
      this.#progress.delete(requestId);
      settle();
    }
  }

  async #runClonePipeline(
    initial: GithubCloneOperation,
    windowId: WindowId,
    actor: EventActor,
    completion: CloneCompletion,
    signal: AbortSignal,
  ): Promise<GithubCloneCommandResponse> {
    const requestId = initial.requestId;
    const inventory = this.#inventory.forRoot(initial.destination.inventoryPath);
    if (
      initial.repository.host !== undefined &&
      initial.repository.host !== "github.com" &&
      initial.repository.accountLogin === undefined
    ) {
      return this.#fail(requestId, "invalid-repository-identity", {}, actor);
    }
    const profile: GithubProfileRef | undefined =
      initial.repository.host !== undefined && initial.repository.accountLogin !== undefined
        ? { host: initial.repository.host, login: initial.repository.accountLogin }
        : undefined;
    const expected = {
      nodeId: initial.repository.nodeId,
      owner: initial.repository.owner,
      name: initial.repository.name,
      ...(initial.repository.host === undefined ? {} : { host: initial.repository.host }),
    };
    // Stale or changed repository facts never authorize the clone effect.
    const authorized = await this.#authorize(
      { ...expected, ...(profile === undefined ? {} : { profile }) },
      signal,
    );
    if (authorized.outcome === "refused") {
      return this.#fail(requestId, authorized.failureCode, {}, actor);
    }
    this.#transition(requestId, "reserved", {}, actor);
    if (signal.aborted) return this.#cancelRun(requestId, { quarantine: false }, actor);
    const staging = await inventory.ensureStaging(requestId);
    if (staging.status !== "staged") {
      return this.#fail(
        requestId,
        staging.status === "unavailable"
          ? "inventory-unavailable"
          : stagingFailureCode(staging.code),
        {},
        actor,
      );
    }
    this.#transition(requestId, "cloning", {}, actor);
    this.#recordProgress(requestId, "cloning");
    const cloneResult = await this.#process.clone(
      {
        owner: expected.owner,
        name: expected.name,
        stagingPath: staging.stagingPath,
        ...(authorized.profileTarget === undefined ? {} : { profile: authorized.profileTarget }),
      },
      (message) => this.#recordProgress(requestId, "cloning", message),
      signal,
    );
    if (cloneResult.kind === "cancelled") {
      return this.#cancelRun(requestId, { quarantine: true }, actor);
    }
    if (cloneResult.kind === "timeout") {
      return this.#fail(requestId, "clone-timeout", { quarantine: true }, actor);
    }
    if (cloneResult.kind === "failed") {
      return this.#fail(
        requestId,
        "clone-failed",
        {
          quarantine: true,
          remediation: cloneResult.classification,
        },
        actor,
      );
    }
    if (signal.aborted) return this.#cancelRun(requestId, { quarantine: true }, actor);
    this.#transition(requestId, "verifying", {}, actor);
    this.#recordProgress(requestId, "verifying");
    const verification = await this.#verifyStaging(
      staging.stagingPath,
      expected,
      inventory,
      authorized.profileTarget,
      signal,
    );
    if (verification.decision === "failed") {
      return this.#fail(requestId, verification.code, { quarantine: true }, actor);
    }
    if (!verification.empty) {
      const checkedOut = await this.#checkoutVerifiedObject(
        staging.stagingPath,
        verification.defaultBranch,
        verification.oid,
        signal,
      );
      if (!checkedOut) return this.#fail(requestId, "checkout-failed", { quarantine: true }, actor);
    }
    if (signal.aborted) return this.#cancelRun(requestId, { quarantine: true }, actor);
    this.#transition(requestId, "attaching", {}, actor);
    this.#recordProgress(requestId, "attaching");
    const promotion = await inventory.promote(
      staging.stagingPath,
      initial.destination.destinationPath,
    );
    if (promotion.status !== "promoted") {
      return this.#fail(requestId, "promotion-failed", { quarantine: true }, actor);
    }
    // Post-promotion revalidation: the promoted checkout must still be the
    // confined, origin-verified repository before any authority is issued.
    const revalidated = await this.#revalidatePromoted(
      promotion.canonicalDestination,
      expected,
      inventory,
      signal,
    );
    if (!revalidated) return this.#fail(requestId, "revalidation-failed", {}, actor);
    const facts: GithubCloneRepositoryFacts = {
      ...initial.repository,
      ...(verification.defaultBranch === undefined
        ? {}
        : { defaultBranch: verification.defaultBranch }),
      empty: verification.empty,
    };
    if (completion.kind === "disk-only") {
      const completed = this.#transition(
        requestId,
        "completed",
        {
          repository: facts,
          bindingIssued: false,
        },
        actor,
      );
      return this.#respondOperation(completed);
    }
    return this.#issueBinding(
      requestId,
      promotion.canonicalDestination,
      windowId,
      facts,
      actor,
      completion,
    );
  }

  async #runAttachPipeline(
    initial: GithubCloneOperation,
    windowId: WindowId,
    actor: EventActor,
    completion: CloneCompletion,
    signal: AbortSignal,
  ): Promise<GithubCloneCommandResponse> {
    const requestId = initial.requestId;
    const inventory = this.#inventory.forRoot(initial.destination.inventoryPath);
    if (
      initial.repository.host !== undefined &&
      initial.repository.host !== "github.com" &&
      initial.repository.accountLogin === undefined
    ) {
      return this.#fail(requestId, "invalid-repository-identity", {}, actor);
    }
    const profile: GithubProfileRef | undefined =
      initial.repository.host !== undefined && initial.repository.accountLogin !== undefined
        ? { host: initial.repository.host, login: initial.repository.accountLogin }
        : undefined;
    const expected = {
      nodeId: initial.repository.nodeId,
      owner: initial.repository.owner,
      name: initial.repository.name,
      ...(initial.repository.host === undefined ? {} : { host: initial.repository.host }),
    };
    const authorized = await this.#authorize(
      { ...expected, ...(profile === undefined ? {} : { profile }) },
      signal,
    );
    if (authorized.outcome === "refused") {
      return this.#fail(requestId, authorized.failureCode, {}, actor);
    }
    this.#transition(requestId, "verifying", {}, actor);
    this.#recordProgress(requestId, "verifying");
    const destinationPath = initial.destination.destinationPath;
    const observation = await this.#observeDestinationShape(destinationPath, expected, signal);
    const classification = classifyManagedDestination(observation);
    if (classification.kind !== "attachable") {
      return this.#fail(
        requestId,
        classification.kind === "collision" ? classification.code : "destination-collision",
        {},
        actor,
      );
    }
    if (!(await inventory.isConfined(destinationPath))) {
      return this.#fail(requestId, "path-confinement", {}, actor);
    }
    if (signal.aborted) return this.#cancelRun(requestId, { quarantine: false }, actor);
    this.#transition(requestId, "attaching", {}, actor);
    this.#recordProgress(requestId, "attaching");
    const facts: GithubCloneRepositoryFacts = {
      ...initial.repository,
      ...(authorized.repository.defaultBranch === undefined
        ? {}
        : { defaultBranch: authorized.repository.defaultBranch }),
    };
    if (completion.kind === "disk-only") {
      const completed = this.#transition(
        requestId,
        "completed",
        {
          repository: facts,
          bindingIssued: false,
        },
        actor,
      );
      return this.#respondOperation(completed);
    }
    return this.#issueBinding(requestId, destinationPath, windowId, facts, actor, completion);
  }

  async #issueBinding(
    requestId: string,
    canonicalRootCandidate: string,
    windowId: WindowId,
    facts: GithubCloneRepositoryFacts,
    actor: EventActor,
    completion: Exclude<CloneCompletion, { kind: "disk-only" }>,
  ): Promise<GithubCloneCommandResponse> {
    let receipt: BindingReceipt;
    try {
      const canonicalBinding = await this.#projectRootPort.validate(
        THREAD_ROUTE.checkout,
        canonicalRootCandidate,
      );
      receipt = this.#bindingReceiptStore.issue({
        windowId,
        projectType: THREAD_ROUTE.checkout,
        canonicalBinding,
        now: this.#now(),
      });
    } catch {
      // The verified checkout remains attached to no Project; it is
      // recoverable through the explicit attach flow and never deleted.
      return this.#fail(requestId, "binding-unavailable", {}, actor);
    }
    if (completion.kind === "project") {
      // The receipt goes straight to the Project the host makes; it is never
      // sent anywhere. A Project the host could not make leaves the verified
      // checkout completed on disk, without a Project, and never deleted.
      const project = await this.#createProject(windowId, completion.name, receipt, actor);
      const completed = this.#transition(
        requestId,
        "completed",
        {
          repository: facts,
          bindingIssued: true,
          ...(project === undefined ? {} : { projectId: project }),
        },
        actor,
      );
      return this.#respondOperation(completed);
    }
    const completed = this.#transition(
      requestId,
      "completed",
      {
        repository: facts,
        bindingIssued: true,
      },
      actor,
    );
    return this.#respondOperation(completed, {
      receiptId: receipt.receiptId,
      projectType: THREAD_ROUTE.checkout,
      expiresAt: receipt.expiresAt,
    });
  }

  async #createProject(
    windowId: WindowId,
    name: string,
    receipt: BindingReceipt,
    actor: EventActor,
  ): Promise<ProjectId | undefined> {
    const projects = this.#projects;
    if (projects === undefined) return undefined;
    try {
      const created = await projects.createCheckoutProject({
        windowId,
        name,
        receiptId: receipt.receiptId,
        actor,
      });
      return created.status === "created" ? created.projectId : undefined;
    } catch {
      return undefined;
    }
  }

  async #authorize(
    expected: {
      readonly nodeId: string;
      readonly owner: string;
      readonly name: string;
      readonly profile?: GithubProfileRef;
    },
    signal: AbortSignal,
    resolvers?: AuthorizeResolvers,
  ): Promise<AuthorizeResult> {
    const readSnapshot = resolvers?.snapshot ?? this.#snapshot;
    const resolveProfile = resolvers?.resolveProfile ?? this.#resolveProfile;
    let snapshot: Pick<GithubAuthenticationSnapshot, "state" | "account">;
    let profileTarget: ResolvedGithubProfileTarget | undefined;
    if (expected.profile !== undefined) {
      if (resolveProfile === undefined) {
        return { outcome: "refused", reason: "unavailable", failureCode: "unavailable" };
      }
      const resolution = await resolveProfile(expected.profile, signal);
      if (resolution.status !== "ready") {
        if (resolution.reason === "non-https-git-protocol") {
          return {
            outcome: "refused",
            reason: "non-https-git-protocol",
            failureCode: "non-https-git-protocol",
          };
        }
        if (resolution.reason === "unavailable") {
          return { outcome: "refused", reason: "unavailable", failureCode: "unavailable" };
        }
        return { outcome: "refused", reason: "unauthorized", failureCode: "unauthorized" };
      }
      profileTarget = resolution.target;
      snapshot = {
        state: "ready",
        account: { login: profileTarget.login, scopes: [], gitProtocol: "https" },
      };
    } else {
      snapshot = await readSnapshot(signal);
    }
    const observation = await this.#observation.observeRepository(
      {
        owner: expected.owner,
        name: expected.name,
        ...(profileTarget === undefined ? {} : { profile: profileTarget }),
      },
      signal,
    );
    const observed = observation.kind === "observed" ? observation.repository : undefined;
    const decision = decideGithubCloneAuthorization({
      snapshot,
      freshness: observation.kind === "observed" ? "fresh" : "stale",
      observed,
      expected,
    });
    if (decision.decision === "allow" && observed !== undefined) {
      if (
        profileTarget !== undefined &&
        observed.host !== undefined &&
        observed.host !== profileTarget.host
      ) {
        return {
          outcome: "refused",
          reason: "conflict",
          failureCode: "node-identity-mismatch",
        };
      }
      const repository: ManagedCloneRepositoryFacts =
        profileTarget === undefined
          ? observed
          : {
              ...observed,
              host: profileTarget.host,
              accountLogin: profileTarget.login,
            };
      return {
        outcome: "allowed",
        repository,
        ...(profileTarget === undefined ? {} : { profileTarget }),
      };
    }
    if (decision.decision === "allow") {
      return { outcome: "refused", reason: "stale-read", failureCode: "stale-read" };
    }
    switch (decision.code) {
      case "unauthorized":
        return { outcome: "refused", reason: "unauthorized", failureCode: "unauthorized" };
      case "non-https-git-protocol":
        return {
          outcome: "refused",
          reason: "non-https-git-protocol",
          failureCode: "non-https-git-protocol",
        };
      case "stale-read":
        if (observation.kind === "not-found") {
          return { outcome: "refused", reason: "not-found", failureCode: "stale-read" };
        }
        if (observation.kind === "unauthorized") {
          return { outcome: "refused", reason: "unauthorized", failureCode: "unauthorized" };
        }
        return { outcome: "refused", reason: "stale-read", failureCode: "stale-read" };
      case "node-identity-mismatch":
        return {
          outcome: "refused",
          reason: "conflict",
          failureCode: "node-identity-mismatch",
        };
      case "invalid-repository-identity":
        return {
          outcome: "refused",
          reason: "invalid",
          failureCode: "invalid-repository-identity",
        };
    }
  }

  /**
   * Observes what currently occupies a derived destination. Only a real,
   * non-bare, non-submodule checkout whose origin normalizes to the selected
   * repository is attachable; everything else is a collision.
   */
  async #observeDestinationShape(
    destinationPath: string,
    expected: { readonly host?: string; readonly owner: string; readonly name: string },
    signal: AbortSignal,
  ): Promise<ManagedDestinationObservation> {
    const shape = await this.#inventory.observeDestination(destinationPath);
    if (!shape.exists) return { exists: false };
    if (shape.kind !== "directory") return { exists: true, kind: shape.kind };
    if (shape.empty) return { exists: true, kind: "directory", checkout: "unverifiable" };
    const checkout = await this.#classifyExistingCheckout(destinationPath, expected, signal);
    return { exists: true, kind: "directory", checkout };
  }

  async #classifyExistingCheckout(
    path: string,
    expected: { readonly host?: string; readonly owner: string; readonly name: string },
    signal: AbortSignal,
  ): Promise<Exclude<ManagedDestinationObservation["checkout"], undefined>> {
    const bare = await this.#gitStdout(["-C", path, "rev-parse", "--is-bare-repository"], signal);
    if (bare === undefined) return "unverifiable";
    if (bare.trim() === "true") return "bare";
    const superproject = await this.#gitStdout(
      ["-C", path, "rev-parse", "--show-superproject-working-tree"],
      signal,
    );
    if (superproject === undefined) return "unverifiable";
    if (superproject.trim() !== "") return "submodule";
    const origin = await this.#gitStdout(["-C", path, "remote", "get-url", "origin"], signal);
    if (origin === undefined) return "unverifiable";
    const normalized = normalizeGithubOriginUrl(origin.trim(), expected.host ?? "github.com");
    if (
      normalized === undefined ||
      normalized.owner !== expected.owner ||
      normalized.name !== expected.name
    ) {
      return "wrong-origin";
    }
    return "matching-verified";
  }

  async #verifyStaging(
    stagingPath: string,
    expected: {
      readonly host?: string;
      readonly nodeId: string;
      readonly owner: string;
      readonly name: string;
    },
    inventory: ManagedRepositoryInventory,
    profile: ResolvedGithubProfileTarget | undefined,
    signal: AbortSignal,
  ): Promise<ReturnType<typeof verifyClonedRepository>> {
    const stagingConfined = await inventory.isConfined(stagingPath);
    const bare = await this.#gitStdout(
      ["-C", stagingPath, "rev-parse", "--is-bare-repository"],
      signal,
    );
    const commonDirectory = await this.#gitStdout(
      ["-C", stagingPath, "rev-parse", "--path-format=absolute", "--git-common-dir"],
      signal,
    );
    const superproject = await this.#gitStdout(
      ["-C", stagingPath, "rev-parse", "--show-superproject-working-tree"],
      signal,
    );
    const worktrees = await this.#gitStdout(
      ["-C", stagingPath, "worktree", "list", "--porcelain"],
      signal,
    );
    const origin = await this.#gitStdout(
      ["-C", stagingPath, "remote", "get-url", "origin"],
      signal,
    );
    const remoteRefs = await this.#gitStdout(
      ["-C", stagingPath, "for-each-ref", "refs/remotes/origin"],
      signal,
    );
    if (
      bare === undefined ||
      commonDirectory === undefined ||
      superproject === undefined ||
      worktrees === undefined ||
      origin === undefined ||
      remoteRefs === undefined
    ) {
      return { decision: "failed", code: "verification-failed" };
    }
    const headRef = await this.#gitStdout(
      ["-C", stagingPath, "symbolic-ref", "refs/remotes/origin/HEAD"],
      signal,
    );
    const remoteHeadBranch = headRef?.trim().startsWith("refs/remotes/origin/")
      ? headRef.trim().slice("refs/remotes/origin/".length)
      : undefined;
    const resolvedHeadOid =
      remoteHeadBranch === undefined
        ? undefined
        : (
            await this.#gitStdout(
              ["-C", stagingPath, "rev-parse", `refs/remotes/origin/${remoteHeadBranch}`],
              signal,
            )
          )?.trim();
    const observation = await this.#observation.observeRepository(
      {
        owner: expected.owner,
        name: expected.name,
        ...(profile === undefined ? {} : { profile }),
      },
      signal,
    );
    return verifyClonedRepository({
      stagingConfined,
      bare: bare.trim() === "true",
      commonDirectoryConfined: commonDirectory.trim() === join(stagingPath, ".git"),
      submodule: superproject.trim() !== "",
      worktreeCount: worktrees.split(/\r?\n/).filter((line) => line.startsWith("worktree ")).length,
      originUrl: origin.trim(),
      expected,
      freshObservation: observation.kind === "observed" ? observation.repository : undefined,
      remoteRefsPresent: remoteRefs.trim() !== "",
      ...(remoteHeadBranch === undefined ? {} : { remoteHeadBranch }),
      ...(resolvedHeadOid === undefined ? {} : { resolvedHeadOid }),
    } as never);
  }

  /**
   * One hardened, non-interactive checkout of the verified object id: hooks
   * point at a server-owned empty directory, submodules never initialize,
   * and no filesystem monitor starts.
   */
  async #checkoutVerifiedObject(
    stagingPath: string,
    branch: string,
    oid: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    const result = await this.#process.runGit(
      [
        "-C",
        stagingPath,
        "-c",
        `core.hooksPath=${this.#process.hooksDirectory()}`,
        "-c",
        "core.fsmonitor=false",
        "-c",
        "submodule.recurse=false",
        "checkout",
        "--no-guess",
        "-B",
        branch,
        oid,
      ],
      signal,
    );
    return result.status === "completed" && result.exitCode === 0;
  }

  async #revalidatePromoted(
    canonicalDestination: string,
    expected: { readonly host?: string; readonly owner: string; readonly name: string },
    inventory: ManagedRepositoryInventory,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!(await inventory.isConfined(canonicalDestination))) return false;
    const bare = await this.#gitStdout(
      ["-C", canonicalDestination, "rev-parse", "--is-bare-repository"],
      signal,
    );
    if (bare === undefined || bare.trim() !== "false") return false;
    const origin = await this.#gitStdout(
      ["-C", canonicalDestination, "remote", "get-url", "origin"],
      signal,
    );
    if (origin === undefined) return false;
    const normalized = normalizeGithubOriginUrl(origin.trim(), expected.host ?? "github.com");
    return (
      normalized !== undefined &&
      normalized.owner === expected.owner &&
      normalized.name === expected.name
    );
  }

  async #gitStdout(args: readonly string[], signal: AbortSignal): Promise<string | undefined> {
    const result = await this.#process.runGit(args, signal);
    if (result.status !== "completed" || result.exitCode !== 0) return undefined;
    return result.stdout;
  }

  #inventoryForRequest(requestId: string): ManagedRepositoryInventory {
    const operation = this.#projection.getByRequestId(requestId);
    if (operation === undefined) return this.#inventory;
    return this.#inventory.forRoot(operation.destination.inventoryPath);
  }

  async #fail(
    requestId: string,
    code: GithubCloneFailureCode,
    options: { readonly quarantine?: boolean; readonly remediation?: string } = {},
    actor: EventActor = this.#actor,
  ): Promise<GithubCloneCommandResponse> {
    if (options.quarantine === true)
      await this.#inventoryForRequest(requestId).quarantine(requestId);
    const failure: GithubCloneFailure = {
      code,
      ...(options.remediation === undefined ? {} : { remediation: options.remediation }),
    } as GithubCloneFailure;
    const failed = this.#transition(requestId, "failed", { failure }, actor);
    return this.#respondOperation(failed);
  }

  async #cancelRun(
    requestId: string,
    options: { readonly quarantine: boolean },
    actor: EventActor = this.#actor,
  ): Promise<GithubCloneCommandResponse> {
    if (options.quarantine) await this.#inventoryForRequest(requestId).quarantine(requestId);
    const cancelled = this.#transition(requestId, "cancelled", {}, actor);
    return this.#respondOperation(cancelled);
  }

  #transition(
    requestId: string,
    toState: GithubCloneState,
    extras: {
      readonly failure?: GithubCloneFailure;
      readonly repository?: GithubCloneRepositoryFacts;
      readonly bindingIssued?: boolean;
      readonly projectId?: ProjectId;
    },
    actor: EventActor = this.#actor,
  ): GithubCloneOperation {
    const current = this.#projection.getByRequestId(requestId);
    if (current === undefined) throw new Error("managed-clone-operation-missing");
    if (!isGithubCloneTransitionAllowed(current.state, toState)) {
      throw new Error("managed-clone-transition-refused");
    }
    this.#journal.append({
      aggregate: { aggregateType: GITHUB_CLONE_AGGREGATE_TYPE, aggregateId: requestId },
      expectedVersion: current.version,
      events: [
        {
          eventId: this.#uuid(),
          eventName: GITHUB_CLONE_TRANSITIONED,
          eventVersion: 1,
          correlationId: this.#uuid(),
          actor,
          occurredAt: this.#clock(),
          payload: {
            requestId,
            fromState: current.state,
            toState,
            version: current.version + 1,
            ...(extras.failure === undefined ? {} : { failure: extras.failure }),
            ...(extras.repository === undefined ? {} : { repository: extras.repository }),
            ...(extras.bindingIssued === undefined ? {} : { bindingIssued: extras.bindingIssued }),
            ...(extras.projectId === undefined ? {} : { projectId: extras.projectId }),
          },
        },
      ],
    } as never);
    const updated = this.#projection.getByRequestId(requestId);
    if (updated === undefined) throw new Error("managed-clone-operation-missing");
    return updated;
  }

  #recordProgress(
    requestId: string,
    phase: "cloning" | "verifying" | "attaching",
    message?: string,
  ): void {
    try {
      this.#progress.set(
        requestId,
        decodeProgress({ phase, ...(message === undefined ? {} : { message }) }),
      );
    } catch {
      // A message that fails the strict redaction contract is dropped whole.
      this.#progress.set(requestId, decodeProgress({ phase }));
    }
  }

  #respondOperation(
    operation: GithubCloneOperation,
    binding?: {
      readonly receiptId: string;
      readonly projectType: typeof THREAD_ROUTE.checkout;
      readonly expiresAt: number;
    },
  ): GithubCloneCommandResponse {
    const progress = this.#progress.get(operation.requestId);
    return decodeGithubCloneCommandResponse({
      kind: "operation",
      operation,
      ...(progress === undefined ? {} : { progress }),
      ...(binding === undefined ? {} : { binding }),
    });
  }

  #refuse(reason: GithubCloneRefusalReason, remediation?: string): GithubCloneCommandResponse {
    return decodeGithubCloneCommandResponse({
      kind: "refused",
      reason,
      ...(remediation === undefined ? {} : { remediation }),
    });
  }
}

/** A confirmation from one window binds through the receipt it returns, unless disk-only. */
function windowCompletion(issueBinding: boolean | undefined): CloneCompletion {
  return issueBinding === false ? { kind: "disk-only" } : { kind: "receipt" };
}

function isTerminal(state: GithubCloneState): boolean {
  return state === "completed" || state === "failed" || state === "cancelled";
}

function stagingFailureCode(code: ManagedInventoryRefusalCode): GithubCloneFailureCode {
  switch (code) {
    case "destination-collision":
      return "reservation-conflict";
    case "case-fold-collision":
      return "case-fold-collision";
    case "path-confinement":
      return "path-confinement";
    case "inventory-unavailable":
      return "inventory-unavailable";
  }
}

function toRepositoryFacts(repository: ManagedCloneRepositoryFacts): GithubCloneRepositoryFacts {
  return {
    nodeId: repository.nodeId,
    owner: repository.owner,
    name: repository.name,
    visibility: repository.visibility,
    ...(repository.defaultBranch === undefined ? {} : { defaultBranch: repository.defaultBranch }),
    ...(repository.host === undefined ? {} : { host: repository.host }),
    ...(repository.accountLogin === undefined ? {} : { accountLogin: repository.accountLogin }),
  } as GithubCloneRepositoryFacts;
}

function repositoryKey(host: string | undefined, nodeId: string): string {
  return `${(host ?? "github.com").toLowerCase()}|${nodeId}`;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (items.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        if (signal?.aborted) return;
        const index = nextIndex;
        nextIndex += 1;
        const item = items[index];
        if (item === undefined) return;
        await work(item);
      }
    }),
  );
}
