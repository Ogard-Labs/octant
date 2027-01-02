import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { automationDispatchPromptText } from "./automationFileContext";
import {
  automationIsFollowUp,
  automationRunsInThread,
  decodeAutomationCancelRunRequestId,
  decodeThreadId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  personalSignInRefusals,
  type AutomationBlockReason,
  type AutomationRun,
  type AutomationWorkflowDefinition,
  type AutomationThreadDefinition,
  type AutomationDispatchIntent,
  type AutomationId,
  type AutomationThreadRun,
  type AutomationRunFailureReason,
  type AutomationRuntimeFailureReason,
  type AutomationRuntimeLaunchClaim,
  type AutomationThreadId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import { decideAutomationFollowUp, type AutomationFollowUpThreadFacts } from "@octant/domain";
import { isOctantHarnessOffRefusal } from "@octant/domain/octant-harness-policy";
import {
  automationPromptDigest,
  revalidateAutomationAuthority,
  type AutomationAuthorityLiveFacts,
} from "./automationAuthorityRevalidation";
export { buildAutomationAuthorityFactsFromHost } from "./automationAuthorityRevalidation";
import type { AutomationDispatchOffer, AutomationDispatchPort } from "./automationDispatchPort";
import type { AutomationEventStore } from "./automationEventStore";
import { AutomationEventStoreError } from "./automationEventStore";
import type { AutomationProjection } from "./automationProjection";
import { deterministicAutomationUuid } from "./automationRunIdentity";
import type {
  AutomationCapacityAdmissionPort,
  AutomationFolderlessDispatchPort,
  AutomationCheckoutDispatchPort,
  AutomationFolderDispatchPort,
} from "./automationModeDispatchPorts";
import { isRoutineHostScope, ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";

export type AutomationWorkflowHandoffPreparation =
  | {
      readonly kind: "refused";
      readonly reason: AutomationRunFailureReason;
      readonly message: string;
    }
  | {
      readonly kind: "ready";
      readonly commit: (
        complete: (handoff: NonNullable<AutomationRun["workflowHandoff"]>) => void,
      ) => "started" | AutomationRuntimeFailureReason | AutomationBlockReason;
    };

export interface AutomationDispatchServiceOptions {
  readonly store: Pick<
    AutomationEventStore,
    | "appendRunStatusChanged"
    | "appendOccurrenceLedger"
    | "appendDispatchIntentRecorded"
    | "appendFirstTurnRuntimeClaimed"
    | "appendFirstTurnAccepted"
    | "appendRunCancellation"
  >;
  readonly projection: AutomationProjection;
  readonly prepareWorkflow?: (
    definition: AutomationWorkflowDefinition,
    run: AutomationRun,
  ) => Promise<AutomationWorkflowHandoffPreparation>;
  readonly [THREAD_ROUTE.checkout]: AutomationCheckoutDispatchPort;
  readonly [THREAD_ROUTE.folder]: AutomationFolderDispatchPort;
  /** Absent, a Chat routine is refused as `unsupported-mode`. */
  readonly [THREAD_ROUTE.text]?: AutomationFolderlessDispatchPort;
  readonly capacity: AutomationCapacityAdmissionPort;
  /**
   * True while the host drains before an update. A run then waits without a
   * thread, and the scheduler's lease recovery offers it again once the drain
   * lifts or the updated host starts.
   */
  readonly refusesNewRuns?: () => boolean;
  readonly resolveFacts: (input: {
    readonly definition: AutomationThreadDefinition;
    readonly run: AutomationThreadRun;
    /** A launch of the run was just kept back because Octant Harness is off. */
    readonly accountsAsked?: boolean;
  }) => AutomationAuthorityLiveFacts;
  /**
   * What the host knows now of a follow-up's own thread. Absent, every
   * follow-up is refused as `thread-unavailable`: a dispatcher that cannot
   * see the thread never sends a turn into it.
   */
  readonly readFollowUpThread?: (input: {
    readonly mode: AutomationThreadRun["definitionSnapshot"]["mode"];
    readonly threadId: AutomationThreadId;
  }) => AutomationFollowUpThreadFacts;
  /** Looks now at a thread's unreachable folder, so one put back counts before a pause. */
  readonly recheckThreadFolder?: (
    input: Parameters<NonNullable<AutomationDispatchServiceOptions["readFollowUpThread"]>>[0],
  ) => Promise<void>;
  /** Looks now at the checkout a Code run is bound to when it is not known to be there. */
  readonly recheckBoundFolder?: (
    binding: AutomationThreadRun["definitionSnapshot"]["binding"],
  ) => Promise<void>;
  /** Settings' `followUpLatenessLimitHours`, read at each offer; absent is one day. */
  readonly followUpLatenessLimitHours?: () => number;
  readonly now: () => UtcTimestamp;
  readonly launchClaimLeaseMs?: number;
  /**
   * Optional async runner. Defaults to fire-and-forget Promise resolution so
   * the scheduler `offer` seam stays synchronous while dispatch continues.
   */
  readonly schedule?: (work: () => Promise<void>) => void;
  /**
   * Optional notification observer. Called after successful status journal
   * appends. Failures here must never change run lifecycle.
   */
  readonly onRunStatusChanged?: (input: {
    readonly run: AutomationThreadRun;
    readonly previousLifecycle: AutomationThreadRun["lifecycle"];
  }) => void;
  /**
   * Checks whether a window or paired-device scope that confirmed a run is
   * still active before launching on a same-process re-offer.
   */
  readonly isConfirmedScopeCurrent?: (windowId: WindowId) => boolean;
  /**
   * Whether the confirming window shows the run's Project, and so may drive a
   * turn in it. A run whose window does not is launched as the host, as a
   * scheduled run is. Absent, every confirming window is taken to show it.
   */
  readonly confirmedScopeShowsProject?: (
    windowId: WindowId,
    definition: AutomationThreadRun["definitionSnapshot"],
  ) => boolean;
  /**
   * When a `thread-finished` follow-up resumes a coordinator thread (Action 1),
   * counts the turn in the coordinator's hourly wake bound and refuses if the
   * bound is exceeded. Starts no worker.
   */
  readonly admitCoordinatorWake?: (
    threadId: string,
    nowMs: number,
  ) => { readonly allowed: true } | { readonly allowed: false; readonly message: string };
  readonly personalSignInRefusals?: typeof personalSignInRefusals;
}

export const DEFAULT_LAUNCH_CLAIM_LEASE_MS = 300_000;

/** How long a follow-up that waits goes by its launch before it asks the accounts again. */
const ACCOUNTS_ASKED_MS = 15 * 60_000;

/** A dispatch that threw after its launch returned, so the launch may have reached the provider. */
class DispatchThrewAfterLaunch extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : "Automation dispatch failed.", { cause });
    this.name = "DispatchThrewAfterLaunch";
  }
}

/** Consecutive offers of one run that threw before its launch returned, before the run fails. */
const DISPATCH_THROWS_BEFORE_FAILING = 3;

/**
 * A4 ordinary-thread dispatcher. Consumes durable scheduler offers, revalidates
 * authority, creates at most one ordinary thread per occurrence,
 * journals the immutable creation receipt as a dispatch intent, serializes
 * first-turn launch with a lease-backed claim, and links acceptance to the run.
 * Approval/wait/failure/cancellation/completion after acceptance remain
 * ordinary thread truth.
 */
export class AutomationDispatchService implements AutomationDispatchPort {
  readonly #store: AutomationDispatchServiceOptions["store"];
  readonly #projection: AutomationProjection;
  readonly #prepareWorkflow: AutomationDispatchServiceOptions["prepareWorkflow"];
  readonly #checkoutPort: AutomationCheckoutDispatchPort;
  readonly #folderPort: AutomationFolderDispatchPort;
  readonly #textPort: AutomationFolderlessDispatchPort | undefined;
  readonly #capacity: AutomationCapacityAdmissionPort;
  readonly #refusesNewRuns: (() => boolean) | undefined;
  readonly #resolveFacts: AutomationDispatchServiceOptions["resolveFacts"];
  readonly #readFollowUpThread: AutomationDispatchServiceOptions["readFollowUpThread"];
  readonly #recheckThreadFolder: AutomationDispatchServiceOptions["recheckThreadFolder"];
  readonly #recheckBoundFolder: AutomationDispatchServiceOptions["recheckBoundFolder"];
  readonly #followUpLatenessLimitHours: AutomationDispatchServiceOptions["followUpLatenessLimitHours"];
  readonly #now: () => UtcTimestamp;
  readonly #launchClaimLeaseMs: number;
  readonly #schedule: (work: () => Promise<void>) => void;
  readonly #onRunStatusChanged: AutomationDispatchServiceOptions["onRunStatusChanged"];
  readonly #isConfirmedScopeCurrent:
    | AutomationDispatchServiceOptions["isConfirmedScopeCurrent"]
    | undefined;
  readonly #confirmedScopeShowsProject: AutomationDispatchServiceOptions["confirmedScopeShowsProject"];
  readonly #admitCoordinatorWake:
    | AutomationDispatchServiceOptions["admitCoordinatorWake"]
    | undefined;
  readonly #personalSignInRefusals: typeof personalSignInRefusals;
  readonly #inflight = new Set<string>();
  /**
   * In-memory only: remembers the person's confirming window across
   * same-process re-offers (busy follow-up or provider capacity waits),
   * revalidated before launch and cleared on acceptance or terminal states.
   * Restart recovery starts empty and fails closed.
   */
  readonly #confirmedScopes = new Map<string, WindowId>();
  /**
   * In-memory only: offers of each run that threw in a row. A dispatch that
   * did not throw, or a restart, starts the count again.
   */
  readonly #consecutiveThrows = new Map<string, number>();
  /**
   * In-memory only: when a launch of each follow-up was last kept back because
   * Octant Harness is off. A restart asks the accounts again.
   */
  readonly #accountsAskedAt = new Map<string, number>();

  constructor(options: AutomationDispatchServiceOptions) {
    this.#store = options.store;
    this.#projection = options.projection;
    this.#prepareWorkflow = options.prepareWorkflow;
    this.#checkoutPort = options[THREAD_ROUTE.checkout];
    this.#folderPort = options[THREAD_ROUTE.folder];
    this.#textPort = options[THREAD_ROUTE.text];
    this.#capacity = options.capacity;
    this.#refusesNewRuns = options.refusesNewRuns;
    this.#resolveFacts = options.resolveFacts;
    this.#readFollowUpThread = options.readFollowUpThread;
    this.#recheckThreadFolder = options.recheckThreadFolder;
    this.#recheckBoundFolder = options.recheckBoundFolder;
    this.#followUpLatenessLimitHours = options.followUpLatenessLimitHours;
    this.#now = options.now;
    this.#launchClaimLeaseMs = options.launchClaimLeaseMs ?? DEFAULT_LAUNCH_CLAIM_LEASE_MS;
    this.#schedule =
      options.schedule ??
      ((work) => {
        void work();
      });
    this.#onRunStatusChanged = options.onRunStatusChanged;
    this.#isConfirmedScopeCurrent = options.isConfirmedScopeCurrent;
    this.#confirmedScopeShowsProject = options.confirmedScopeShowsProject;
    this.#admitCoordinatorWake = options.admitCoordinatorWake;
    this.#personalSignInRefusals = options.personalSignInRefusals ?? personalSignInRefusals;
  }

  offer(offer: AutomationDispatchOffer): void {
    if (offer.confirmedByWindowId !== undefined && !isRoutineHostScope(offer.confirmedByWindowId)) {
      this.#confirmedScopes.set(String(offer.run.id), offer.confirmedByWindowId);
    }
    const key = `${String(offer.run.id)}:${offer.run.lifecycle}:${offer.run.version}:${String(offer.confirmedByWindowId ?? "")}`;
    if (this.#inflight.has(key)) return;
    this.#inflight.add(key);
    this.#schedule(async () => {
      try {
        await this.#dispatch(offer.definition.id, offer.run.id, offer.confirmedByWindowId);
        this.#consecutiveThrows.delete(String(offer.run.id));
      } catch (error) {
        this.#recordDispatchThrew(offer.run.id, error);
        offer.dispatchThrew?.();
      } finally {
        this.#inflight.delete(key);
      }
    });
  }

  /**
   * An offer runs detached, so a dispatch that throws (a journal write refused
   * for a reason other than a version conflict, or authority facts that could
   * not be read) would be an unhandled rejection. It is caught here instead,
   * and the run stays to be offered again, since one failed write or read may
   * clear on the next pass and failing the run would end the occurrence, for
   * example with its thread created but not yet adopted. Only when the same
   * run throws on several offers in a row does it fail as `dispatch-failed`
   * with the cause, so it does not retry for ever without saying why it does
   * not start. A throw after its launch returned never fails the run here:
   * that launch may have reached the provider, and lease recovery recovers it.
   */
  #recordDispatchThrew(runId: AutomationThreadRun["id"], error: unknown): void {
    if (error instanceof DispatchThrewAfterLaunch) return;
    const key = String(runId);
    const throws = (this.#consecutiveThrows.get(key) ?? 0) + 1;
    if (throws < DISPATCH_THROWS_BEFORE_FAILING) {
      this.#consecutiveThrows.set(key, throws);
      return;
    }
    this.#consecutiveThrows.delete(key);
    const run = this.#projection.getRun(runId);
    if (run === undefined || run.firstTurnAcceptance !== undefined) return;
    const cause = error instanceof Error && error.message !== "" ? error.message : "unknown error";
    try {
      this.#failRun(run, "dispatch-failed", `Octant could not start this run: ${cause}`);
    } catch {
      // The journal refuses writes, so nothing about the run can be recorded.
    }
  }

  /** Test/helper entry: process one run to completion of the dispatch attempt. */
  async dispatchNow(
    definitionId: AutomationId,
    runId: AutomationThreadRun["id"],
    confirmedByWindowId?: WindowId,
  ): Promise<void> {
    if (confirmedByWindowId !== undefined && !isRoutineHostScope(confirmedByWindowId)) {
      this.#confirmedScopes.set(String(runId), confirmedByWindowId);
    }
    await this.#dispatch(definitionId, runId, confirmedByWindowId);
  }

  async #dispatch(
    definitionId: AutomationId,
    runId: AutomationThreadRun["id"],
    confirmedByWindowId?: WindowId,
  ): Promise<void> {
    const currentRun = this.#projection.getRun(runId);
    if (currentRun?.definitionSnapshot.targetPolicy === "workflow-run") {
      await this.#dispatchWorkflow(definitionId, currentRun);
      return;
    }
    const runKey = String(runId);
    await this.#recheckUnreachableFolder(definitionId, runId);
    const definition = this.#projection.getThreadDefinition(definitionId);
    let run = this.#projection.getThreadRun(runId);
    if (definition === undefined || run === undefined) {
      this.#confirmedScopes.delete(runKey);
      return;
    }
    // A run can be offered twice at once: by the person's Run now and by the
    // scheduler's next pass. The offer that went on with it while this one
    // looked at the folder has it, with the person's confirmation if any.
    if (run.version !== currentRun?.version) return;
    if (run.cancellationTombstone !== undefined || run.firstTurnAcceptance !== undefined) {
      this.#confirmedScopes.delete(runKey);
      return;
    }
    if (run.lifecycle === "awaiting-confirmation") {
      if (
        definition.lifecycle === "archived" &&
        run.definitionSnapshot.targetPolicy === "same-thread"
      ) {
        this.#cancelArchivedFollowUp(run);
      }
      return;
    }

    const candidateScope = confirmedByWindowId ?? this.#confirmedScopes.get(runKey);
    const scopeValid =
      candidateScope !== undefined &&
      !isRoutineHostScope(candidateScope) &&
      (this.#isConfirmedScopeCurrent === undefined ||
        this.#isConfirmedScopeCurrent(candidateScope));
    if (candidateScope !== undefined && !scopeValid) {
      this.#confirmedScopes.delete(runKey);
    }
    const humanConfirmed = scopeValid;

    if (run.lifecycle === "queued" || run.lifecycle === "recovering-dispatch") {
      const moved = this.#moveToDispatching(definition, run);
      if (!moved) return;
      run = this.#projection.getThreadRun(runId);
      if (run === undefined) return;
    }

    // Moved to dispatching first, so the lease recovery offers it again:
    // left queued, the scheduler would not offer it until a restart. A run
    // that already holds its thread but waited for provider capacity is held
    // here too: turn admission would refuse its first turn during a drain, and
    // that refusal fails the run for good.
    if (this.#refusesNewRuns?.() === true) return;
    // A person may move a routine in a thread while a run claimed before the
    // move waits. That run belongs to where the routine was, so it fails on
    // its own and the routine stays on for its next run where it is now.
    // Judged against the routine as it is now, its old Project would read as
    // a thread gone elsewhere and pause the routine the person just moved. A
    // run that already began its launch is recovered by its operation id.
    if (
      run.definitionSnapshot.targetPolicy === "same-thread" &&
      run.runtimeLaunchClaim === undefined &&
      routineMovedSince(definition, run)
    ) {
      this.#failRun(
        run,
        "project-mismatch",
        "The automation was moved after this run was due, so this run did not start. Its next run goes where it runs now.",
      );
      return;
    }
    if (run.dispatchIntent === undefined) {
      const judged = this.#asLaunched(run, definition.originThreadId);
      const facts = this.#resolveFacts({ definition, run: judged });
      const revalidation = revalidateAutomationAuthority({ definition, run: judged, facts });
      if (revalidation.kind === "blocked") {
        this.#refuse(definition, run, revalidation.reason, revalidation.message);
        return;
      }
      // While Octant Harness is off this run fails and the automation stays on,
      // so there is nothing to resume once the harness is on again. A follow-up
      // has only this run and no Retry, so it waits as it does for a busy
      // thread, until its thread is gone or its time is too long past.
      if (facts.providerRefusal !== undefined) {
        if (automationIsFollowUp(run.definitionSnapshot))
          this.#originThreadReady(definition, run, definition.originThreadId);
        else this.#failRun(run, "provider-capability-mismatch", facts.providerRefusal);
        return;
      }
      // Checked here, not in the revalidation source polling and file arming
      // share, so a routine on a personal sign-in that does not permit
      // unattended runs keeps observing and holds each due run for explicit
      // human confirmation (or refuses it when the profile sets "refuse"),
      // before any thread exists. Read from the live instance, so a routine
      // saved earlier is handled too.
      const personal = this.#personalSignInRefusals(facts.providerInstance);
      if (personal?.refusesUnattendedRuns !== undefined && !humanConfirmed) {
        if (personal.routineConfirmation === "prompt-human") {
          this.#markAwaitingConfirmation(definition, run);
          return;
        }
        this.#refuse(
          definition,
          run,
          "provider-capability-mismatch",
          personal.refusesUnattendedRuns,
        );
        return;
      }
      // Only the person's own window can start this sign-in's turn, and it
      // drives only the Projects it shows. Said before a thread exists; Retry
      // starts the run again once the Project is open.
      if (
        personal?.refusesUnattendedRuns !== undefined &&
        candidateScope !== undefined &&
        this.#hiddenFromScope(run, candidateScope)
      ) {
        this.#failRun(
          run,
          "provider-capability-mismatch",
          "This sign-in runs only while you have the Project open. Open the Project in this window, then run the automation again.",
        );
        return;
      }
      if (run.definitionSnapshot.mode === THREAD_ROUTE.folder && !this.#folderPort.available) {
        this.#refuse(
          definition,
          run,
          "unsupported-mode",
          this.#folderPort.unavailableReason ??
            "This host cannot start the automation’s first turn.",
        );
        return;
      }
      if (run.definitionSnapshot.mode === THREAD_ROUTE.text && this.#textPort === undefined) {
        this.#refuse(
          definition,
          run,
          "unsupported-mode",
          "This host cannot start the automation’s first turn.",
        );
        return;
      }
      const created =
        run.definitionSnapshot.targetPolicy === "same-thread"
          ? this.#targetOriginThread(definition, run)
          : await this.#createThread(definition, run);
      if (created === undefined) return;
      run = this.#projection.getThreadRun(runId);
      if (run === undefined || run.dispatchIntent === undefined) return;
    } else {
      const facts = this.#launchFacts(definition, run);
      if (!humanConfirmed) {
        // A run that already recorded its thread before a restart is never
        // recovered unattended on a personal sign-in that refuses unattended runs.
        const unattended = this.#personalSignInRefusals(
          facts.providerInstance,
        )?.refusesUnattendedRuns;
        if (unattended !== undefined) {
          this.#failRun(run, "provider-capability-mismatch", unattended);
          return;
        }
      }
      // A run that recorded its thread and then waited (for provider
      // capacity, or across a restart) checks the thread again before it
      // sends anything: the person may have archived it, moved it to another
      // Project, or started a turn in it meanwhile. A run that already began
      // its launch is not checked again; its launch is recovered by its
      // operation id, and its own turn would read as a busy thread.
      if (
        run.definitionSnapshot.targetPolicy === "same-thread" &&
        run.runtimeLaunchClaim === undefined &&
        this.#originThreadReady(definition, run, run.dispatchIntent.threadId) === undefined
      ) {
        return;
      }
      // Octant Harness went off after this follow-up recorded its thread. One
      // that began its launch goes on: only launching it again tells whether
      // its turn was sent, and where it was not, the follow-up is taken back
      // and waits with the checks above.
      if (
        facts.providerRefusal !== undefined &&
        run.runtimeLaunchClaim === undefined &&
        automationIsFollowUp(run.definitionSnapshot)
      ) {
        return;
      }
    }

    run = this.#projection.getThreadRun(runId);
    if (run === undefined || run.dispatchIntent === undefined) return;
    if (run.cancellationTombstone !== undefined) return;

    // An in-thread run goes on the thread's current provider and model, which
    // the person may have changed since the routine was saved.
    const threadProfile = this.#inThreadProfile(run, run.dispatchIntent.threadId);
    // Check capacity before writing a launch claim so a run waiting on capacity
    // does not hold a 5-minute lease while doing no launch work.
    // The ordinary folderless turn path admits its own provider capacity, so a Chat
    // run reserving here too would take a second slot for one turn.
    const capacity =
      run.definitionSnapshot.mode === THREAD_ROUTE.text
        ? ({ kind: "admitted", release: (_launch: unknown) => undefined } as const)
        : this.#capacity.admit({
            reservationId: String(run.firstTurnRequestId),
            providerInstanceId:
              threadProfile?.providerInstanceId ??
              String(run.definitionSnapshot.executionProfile.providerInstanceId),
            modelId:
              threadProfile?.modelId ?? String(run.definitionSnapshot.executionProfile.modelId),
            subjectThreadId: String(run.dispatchIntent.threadId),
          });
    if (capacity.kind === "waiting") {
      // Leave the expired/absent claim path free for a later recovery offer.
      return;
    }

    // Only a launch that may have sent something counts against the
    // provider's request window when its admission is returned.
    let reachedProvider = false;
    let launchReturned = false;
    try {
      const claim = this.#acquireLaunchClaim(run);
      if (claim === undefined) return;
      run = this.#projection.getThreadRun(runId);
      if (run === undefined || run.runtimeLaunchClaim === undefined) return;

      const turnScopeId = humanConfirmed
        ? this.#launchScope(definition, run, candidateScope)
        : undefined;
      const launch = await this.#launchFirstTurn(run, turnScopeId, threadProfile);
      const followUp = automationIsFollowUp(run.definitionSnapshot);
      // In these words Octant Harness being off kept the launch back, and it
      // sent nothing. It has just tried the conversation, so the offers after
      // it go by its word for a while.
      const harnessOff = launch.kind !== "accepted" && isOctantHarnessOffRefusal(launch.message);
      if (harnessOff && followUp) this.#accountsAskedAt.set(runKey, Date.parse(this.#now()));
      if (launch.kind === "waiting-capacity") {
        // A conversation whose models all wait for Octant Harness says it
        // waits, as it does when they are only busy. The harness may stay off
        // for good, and a kept launch would be tried again without end.
        if (followUp) this.#takeBackLaunch(definition, run);
        else if (harnessOff) this.#failRun(run, "provider-capability-mismatch", launch.message);
        return;
      }
      launchReturned = true;
      // A port answers every failure after it starts sending as a value (it
      // throws only from local preparation), so a launch that threw, a run
      // cancelled before its launch, a port's own refusal before sending, and
      // the full provider above sent nothing.
      reachedProvider = !(
        launch.kind === "failed" &&
        (launch.reason === "cancelled" || launch.sentNothing === true)
      );
      if (launch.kind === "failed") {
        if (launch.reason === "cancelled") return;
        // Octant Harness went off while the launch was prepared. The turn is
        // still owed, so the run waits as it does when the harness was off
        // before its launch.
        if (harnessOff && followUp && this.#takeBackLaunch(definition, run)) return;
        this.#failRun(run, launch.reason, launch.message);
        return;
      }
      run = this.#projection.getThreadRun(runId);
      if (run === undefined) return;
      this.#recordAcceptance(run, launch.runtimeReceipt, launch.acceptedAt);
      run = this.#projection.getThreadRun(runId);
      if (run === undefined || run.firstTurnAcceptance === undefined) return;
      this.#markRunning(run);
    } catch (error) {
      throw launchReturned ? new DispatchThrewAfterLaunch(error) : error;
    } finally {
      capacity.release({ reachedProvider });
    }
  }

  async #dispatchWorkflow(definitionId: AutomationId, offered: AutomationRun): Promise<void> {
    let definition = this.#projection.getDefinition(definitionId);
    if (definition === undefined) return;
    if (!["queued", "recovering-dispatch", "dispatching"].includes(offered.lifecycle)) return;
    const binding = offered.definitionSnapshot.workflow;
    if (
      definition.targetPolicy !== "workflow-run" ||
      binding === undefined ||
      definition.workflow.generation !== binding.generation
    ) {
      this.#failRun(
        offered,
        "stale-generation",
        "This occurrence belongs to an older trigger generation.",
      );
      return;
    }
    if (!this.#moveToDispatching(definition, offered)) return;
    const run = this.#projection.getRun(offered.id);
    if (run?.lifecycle !== "dispatching" || this.#refusesNewRuns?.() === true) return;
    const prepared = await this.#prepareWorkflow?.(definition, run);
    const current = this.#projection.getRun(run.id);
    if (current?.version !== run.version || current.lifecycle !== "dispatching") return;
    definition = this.#projection.getDefinition(definitionId);
    if (
      definition?.targetPolicy !== "workflow-run" ||
      definition.workflow.generation !== binding.generation
    ) {
      this.#failRun(
        run,
        "stale-generation",
        "This occurrence belongs to an older trigger generation.",
      );
      return;
    }
    if (prepared?.kind !== "ready" || definition.lifecycle === "archived") {
      const refusal = prepared?.kind === "refused" ? prepared : undefined;
      this.#failRun(
        run,
        refusal?.reason ?? "workflow-not-enabled",
        refusal?.message ?? "The workflow trigger is unavailable.",
      );
      return;
    }
    try {
      const result = prepared.commit((workflowHandoff) =>
        this.#store.appendRunStatusChanged({
          automationId: run.automationId,
          runId: run.id,
          previousLifecycle: "dispatching",
          lifecycle: "completed",
          version: run.version + 1,
          expectedVersion: run.version,
          updatedAt: workflowHandoff.startedAt,
          workflowHandoff,
        }),
      );
      if (result !== "started")
        this.#failRun(run, result, "The workflow trigger changed or became unavailable.");
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  #moveToDispatching(
    definition: Pick<AutomationThreadDefinition, "id">,
    run: AutomationRun,
  ): boolean {
    if (run.lifecycle !== "queued" && run.lifecycle !== "recovering-dispatch") return true;
    const now = this.#now();
    try {
      this.#store.appendRunStatusChanged({
        automationId: definition.id,
        runId: run.id,
        previousLifecycle: run.lifecycle,
        lifecycle: "dispatching",
        version: run.version + 1,
        expectedVersion: run.version,
        updatedAt: now,
      });
      return true;
    } catch (error) {
      if (isConflict(error)) return false;
      throw error;
    }
  }

  /**
   * The run as its launch will send it. An in-thread run goes on its thread's
   * current provider and model, so every check before the launch (authority
   * revalidation, the personal sign-in check, capacity) judges those, not the
   * ones saved with the routine: a thread the person switched to a personal
   * sign-in that refuses unattended runs is refused, and a saved provider
   * since removed does not pause a routine whose thread runs on another.
   */
  #asLaunched(
    run: AutomationThreadRun,
    threadId: AutomationThreadId | undefined,
  ): AutomationThreadRun {
    const profile = threadId === undefined ? undefined : this.#inThreadProfile(run, threadId);
    if (profile === undefined) return run;
    let providerInstanceId;
    let modelId;
    try {
      providerInstanceId = decodeProviderInstanceId(profile.providerInstanceId);
      modelId = decodeProviderModelId(profile.modelId);
    } catch {
      // Thread facts carry ids this host recorded, so this is not expected;
      // were it to happen, the saved provider is judged as before.
      return run;
    }
    const snapshot = run.definitionSnapshot;
    return {
      ...run,
      definitionSnapshot: {
        ...snapshot,
        executionProfile: { ...snapshot.executionProfile, providerInstanceId, modelId },
      },
    };
  }

  /** The facts of a run that has recorded its thread, with what its launch lately found there. */
  #launchFacts(definition: AutomationThreadDefinition, run: AutomationThreadRun) {
    const askedAt = this.#accountsAskedAt.get(String(run.id));
    return this.#resolveFacts({
      definition,
      run: this.#asLaunched(run, run.dispatchIntent?.threadId),
      accountsAsked: askedAt !== undefined && Date.parse(this.#now()) - askedAt < ACCOUNTS_ASKED_MS,
    });
  }

  /**
   * Looks once more at a folder the host is not sure of before the run is
   * judged: the one the automation is bound to, and the thread's own for a run
   * in a thread.
   */
  async #recheckUnreachableFolder(definitionId: AutomationId, runId: AutomationThreadRun["id"]) {
    const run = this.#projection.getThreadRun(runId);
    if (run === undefined || run.runtimeLaunchClaim) return;
    if (this.#recheckBoundFolder !== undefined && run.dispatchIntent === undefined)
      await this.#recheckBoundFolder(run.definitionSnapshot.binding).catch(() => undefined);
    if (run.definitionSnapshot.targetPolicy !== "same-thread") return;
    const threadId =
      run.dispatchIntent?.threadId ??
      this.#projection.getThreadDefinition(definitionId)?.originThreadId;
    if (threadId === undefined || this.#readFollowUpThread === undefined) return;
    const target = { mode: run.definitionSnapshot.mode, threadId };
    const thread = this.#readFollowUpThread(target);
    // Only the routine's own Project's folder is looked at. A failed look
    // leaves the folder as recorded, and the checks after it pause.
    if (
      thread.kind === "present" &&
      thread.projectId === String(run.definitionSnapshot.projectId) &&
      thread.checkoutUnavailable === true
    )
      await this.#recheckThreadFolder?.(target).catch(() => undefined);
  }

  /** The provider and model an in-thread run's thread has now; undefined for any other run. */
  #inThreadProfile(
    run: AutomationThreadRun,
    threadId: AutomationThreadId,
  ): { readonly providerInstanceId: string; readonly modelId: string } | undefined {
    const snapshot = run.definitionSnapshot;
    if (!automationRunsInThread(snapshot) || this.#readFollowUpThread === undefined)
      return undefined;
    const thread = this.#readFollowUpThread({ mode: snapshot.mode, threadId });
    return thread.kind === "present"
      ? { providerInstanceId: thread.providerInstanceId, modelId: thread.modelId }
      : undefined;
  }

  /**
   * A follow-up creates no thread: it goes back to the one it came from,
   * after that thread passes the follow-up's fire-time checks. A refusal
   * fails the run with its typed reason and the once trigger then ends the
   * routine, so a follow-up never runs twice and never waits paused.
   *
   * An in-thread routine goes back to its thread on every run. A run that
   * waited past the lateness limit fails alone and the routine stays
   * enabled for its next run; a thread that is gone, archived, or done
   * pauses the routine with the reason, as any refusal pauses a routine.
   *
   * A busy thread is waited on: the run stays `dispatching` with no intent,
   * which is journaled, and the scheduler offers it again on every pass and
   * after a restart. Every check here runs again on each offer, so a thread
   * archived, or a follow-up cancelled or paused, during the wait is seen
   * before anything is sent. A thread another routine run has recorded and
   * not yet started its turn in counts as busy too: the thread facts see a
   * turn only once it starts, and two runs must not both record one thread.
   */
  #targetOriginThread(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
  ): AutomationThreadId | undefined {
    const threadId = this.#originThreadReady(definition, run, definition.originThreadId);
    if (threadId === undefined) return undefined;
    if (run.occurrence.kind === "thread-finished" && this.#admitCoordinatorWake !== undefined) {
      const wake = this.#admitCoordinatorWake(String(threadId), Date.parse(this.#now()));
      if (!wake.allowed) {
        this.#failRun(run, "authority-mismatch", wake.message);
        return undefined;
      }
    }
    return this.#recordIntent(definition, run, threadId);
  }

  /**
   * The fire-time checks of a run going back to its thread: the routine's
   * lifecycle, the thread's state, Project and lateness, and whether another
   * routine run holds the thread. Returns the thread when the run may go now;
   * undefined when it waits or was refused, the refusal already recorded.
   */
  #originThreadReady(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
    threadId: AutomationThreadId | undefined,
  ): AutomationThreadId | undefined {
    if (definition.lifecycle === "archived") {
      this.#cancelArchivedFollowUp(run);
      return undefined;
    }
    if (definition.lifecycle === "paused") return undefined;
    const snapshot = run.definitionSnapshot;
    const latenessLimitHours = this.#followUpLatenessLimitHours?.();
    const inThread = automationRunsInThread(snapshot);
    const decision = decideAutomationFollowUp({
      ...(latenessLimitHours === undefined ? {} : { latenessLimitHours }),
      ...(inThread ? { inThread } : {}),
      projectId: String(snapshot.projectId),
      providerInstanceId: String(snapshot.executionProfile.providerInstanceId),
      modelId: String(snapshot.executionProfile.modelId),
      // An in-thread run counts from its claim, so a run claimed late under
      // `run-once` still runs; the limit bounds only its wait for the thread.
      scheduledAt: inThread ? run.claimedAt : (run.scheduledAt ?? run.claimedAt),
      now: this.#now(),
      thread:
        threadId === undefined || this.#readFollowUpThread === undefined
          ? { kind: "missing" }
          : this.#readFollowUpThread({ mode: snapshot.mode, threadId }),
    });
    if (threadId === undefined || decision.kind === "blocked") {
      const blocked =
        decision.kind === "blocked"
          ? decision
          : { reason: "thread-unavailable" as const, message: "The follow-up has no thread." };
      if (inThread && blocked.reason !== "follow-up-missed")
        this.#failAndBlock(definition, run, blocked.reason, blocked.message);
      else this.#failRun(run, blocked.reason, blocked.message);
      return undefined;
    }
    if (decision.kind === "waiting") return undefined;
    if (this.#heldByAnotherRun(run, threadId)) return undefined;
    return threadId;
  }

  /**
   * True when another routine run has recorded this thread and not yet
   * started its turn there. A run whose launch is under way always holds it,
   * since its turn may be reaching the thread now. A run that has not begun
   * its launch holds it only while its routine is enabled: a paused routine's
   * run sends nothing until the person resumes it, and holding the thread
   * meanwhile would leave every other routine there waiting until each of its
   * runs is missed. Among runs that have not begun their launch, one that
   * recorded the thread itself yields only to one that recorded it earlier,
   * so two that both hold it never wait on each other.
   */
  #heldByAnotherRun(run: AutomationThreadRun, threadId: AutomationThreadId): boolean {
    const mine = run.dispatchIntent;
    for (const definition of this.#projection.listDefinitions()) {
      const other = this.#projection.activeRun(definition.id);
      if (other === undefined || String(other.id) === String(run.id)) continue;
      const intent = other.dispatchIntent;
      if (intent === undefined || String(intent.threadId) !== String(threadId)) continue;
      if (other.firstTurnAcceptance !== undefined || other.cancellationTombstone !== undefined)
        continue;
      if (other.runtimeLaunchClaim !== undefined) return true;
      if (definition.lifecycle !== "enabled") continue;
      if (
        mine !== undefined &&
        (intent.recordedAt > mine.recordedAt ||
          (intent.recordedAt === mine.recordedAt && String(other.id) > String(run.id)))
      )
        continue;
      return true;
    }
    return false;
  }

  /**
   * Archiving a follow-up is how a person cancels it. Its claimed run has
   * sent nothing yet, so it ends cancelled, as a run a person cancelled does.
   * The request id is derived from the run so a repeated offer is one receipt.
   */
  #cancelArchivedFollowUp(run: AutomationThreadRun): void {
    this.#confirmedScopes.delete(String(run.id));
    this.#accountsAskedAt.delete(String(run.id));
    const current = this.#projection.getThreadRun(run.id);
    if (current === undefined || current.cancellationTombstone !== undefined) return;
    const now = this.#now();
    try {
      this.#store.appendRunCancellation({
        automationId: current.automationId,
        runId: current.id,
        previousLifecycle: current.lifecycle,
        tombstone: {
          requestId: decodeAutomationCancelRunRequestId(
            deterministicAutomationUuid(`automation-follow-up-archived:${String(current.id)}`),
          ),
          cancelledAt: now,
        },
        expectedVersion: current.version,
        updatedAt: now,
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  async #createThread(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
  ): Promise<AutomationThreadId | undefined> {
    const threadId = decodeThreadId(automationThreadIdForOccurrence(String(run.occurrenceKey)));
    const title = automationThreadTitle(definition.displayName);
    const mode = run.definitionSnapshot.mode;
    const outcome =
      mode === THREAD_ROUTE.checkout
        ? await this.#checkoutPort.createApprovalGatedThread({
            run,
            threadId,
            title,
            scopeId: ROUTINE_HOST_SCOPE_ID,
          })
        : mode === THREAD_ROUTE.text && this.#textPort !== undefined
          ? await this.#textPort.createThread({
              run,
              threadId,
              title,
            })
          : await this.#folderPort.createThread({
              run,
              threadId,
              title,
              scopeId: ROUTINE_HOST_SCOPE_ID,
            });
    if (outcome.kind === "failed") {
      this.#failRun(run, "thread-creation-failed", outcome.message);
      return undefined;
    }
    return this.#recordIntent(definition, run, outcome.threadId);
  }

  #recordIntent(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
    threadId: AutomationThreadId,
  ): AutomationThreadId | undefined {
    const now = this.#now();
    const intent: AutomationDispatchIntent = {
      firstTurnRequestId: run.firstTurnRequestId,
      threadId,
      authoritySnapshot: run.authoritySnapshot,
      promptDigest: automationPromptDigest(automationDispatchPromptText(run)),
      recordedAt: now,
    };
    const current = this.#projection.getThreadRun(run.id);
    if (current === undefined) return undefined;
    try {
      this.#store.appendDispatchIntentRecorded({
        automationId: definition.id,
        runId: current.id,
        intent,
        expectedVersion: current.version,
      });
    } catch (error) {
      if (isConflict(error)) {
        const after = this.#projection.getThreadRun(run.id);
        return after?.dispatchIntent?.threadId;
      }
      throw error;
    }
    return threadId;
  }

  #acquireLaunchClaim(run: AutomationThreadRun): AutomationRuntimeLaunchClaim | undefined {
    if (run.cancellationTombstone !== undefined) return undefined;
    const existing = run.runtimeLaunchClaim;
    const now = this.#now();
    const nowMs = Date.parse(now);
    if (existing !== undefined && nowMs < Date.parse(existing.leaseExpiresAt)) {
      return existing;
    }
    const generation = (existing === undefined ? 1 : existing.generation + 1) as never;
    const claim: AutomationRuntimeLaunchClaim = {
      firstTurnRequestId: run.firstTurnRequestId,
      generation,
      claimedAt: now,
      leaseExpiresAt: new Date(nowMs + this.#launchClaimLeaseMs).toISOString() as UtcTimestamp,
    };
    try {
      this.#store.appendFirstTurnRuntimeClaimed({
        automationId: run.automationId,
        runId: run.id,
        claim,
        expectedVersion: run.version,
      });
      return claim;
    } catch (error) {
      if (isConflict(error)) return undefined;
      throw error;
    }
  }

  /**
   * Puts a follow-up whose launch sent nothing back to before the launch where
   * Octant Harness keeps its conversation from answering, and says whether it
   * does. A kept claim reads as a launch that may have reached the thread: no
   * later offer would check the thread or the lateness again, and every other
   * routine run there would wait for this one. Once back it is offered every
   * few seconds, so only where those offers see the same and launch nothing.
   */
  #takeBackLaunch(definition: AutomationThreadDefinition, run: AutomationThreadRun): boolean {
    if (this.#launchFacts(definition, run).providerRefusal === undefined) return false;
    const current = this.#projection.getThreadRun(run.id);
    if (current === undefined || current.lifecycle !== "dispatching") return true;
    try {
      this.#store.appendRunStatusChanged({
        automationId: current.automationId,
        runId: current.id,
        previousLifecycle: current.lifecycle,
        lifecycle: "recovering-dispatch",
        version: current.version + 1,
        expectedVersion: current.version,
        updatedAt: this.#now(),
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
    return true;
  }

  /** True when the window does not show the run's Project, and so cannot drive it. */
  #hiddenFromScope(run: AutomationThreadRun, scope: WindowId): boolean {
    return (
      run.definitionSnapshot.mode !== THREAD_ROUTE.text &&
      this.#confirmedScopeShowsProject?.(scope, run.definitionSnapshot) === false
    );
  }

  /**
   * The window a confirmed run's turn acts for. A window drives only the
   * Projects it shows, and Run now stands on a page that shows every
   * Project's routines, so a window that does not show this one hands the run
   * to the host. A sign-in that refuses unattended runs keeps the window: the
   * host's own turn would be the unattended one it refuses.
   */
  #launchScope(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
    confirmedScope: WindowId,
  ): WindowId | undefined {
    if (!this.#hiddenFromScope(run, confirmedScope)) return confirmedScope;
    const { providerInstance } = this.#resolveFacts({
      definition,
      run: this.#asLaunched(run, run.dispatchIntent?.threadId),
    });
    return this.#personalSignInRefusals(providerInstance)?.refusesUnattendedRuns === undefined
      ? undefined
      : confirmedScope;
  }

  async #launchFirstTurn(
    run: AutomationThreadRun,
    turnScopeId: WindowId | undefined,
    threadProfile: { readonly providerInstanceId: string; readonly modelId: string } | undefined,
  ): Promise<
    | {
        readonly kind: "accepted";
        readonly runtimeReceipt: string;
        readonly acceptedAt: UtcTimestamp;
      }
    | { readonly kind: "waiting-capacity"; readonly message: string }
    | {
        readonly kind: "failed";
        readonly reason:
          | "provider-launch-failed"
          | "recovery-failed"
          | "playbook-not-started"
          | "cancelled";
        readonly message: string;
        readonly sentNothing?: true;
      }
  > {
    const intent = run.dispatchIntent;
    if (intent === undefined) {
      return {
        kind: "failed",
        reason: "recovery-failed",
        message: "Automation dispatch intent is missing.",
      };
    }
    const latest = this.#projection.getThreadRun(run.id);
    if (latest?.cancellationTombstone !== undefined) {
      return { kind: "failed", reason: "cancelled", message: "Automation run was cancelled." };
    }
    const threadId = decodeThreadId(intent.threadId);
    if (run.definitionSnapshot.mode === THREAD_ROUTE.checkout) {
      return this.#checkoutPort.startOrRecoverFirstTurn({
        run,
        threadId,
        firstTurnRequestId: run.firstTurnRequestId,
        promptDigest: intent.promptDigest,
        scopeId: turnScopeId ?? ROUTINE_HOST_SCOPE_ID,
      });
    }
    if (run.definitionSnapshot.mode === THREAD_ROUTE.text && this.#textPort !== undefined) {
      return this.#textPort.startOrRecoverFirstTurn({
        run,
        threadId,
        firstTurnRequestId: run.firstTurnRequestId,
        promptDigest: intent.promptDigest,
        ...(turnScopeId === undefined ? {} : { windowId: turnScopeId }),
      });
    }
    return this.#folderPort.startOrRecoverFirstTurn({
      run,
      threadId,
      firstTurnRequestId: run.firstTurnRequestId,
      promptDigest: intent.promptDigest,
      scopeId: turnScopeId ?? ROUTINE_HOST_SCOPE_ID,
      ...(threadProfile === undefined ? {} : { threadProfile }),
    });
  }

  #recordAcceptance(
    run: AutomationThreadRun,
    runtimeReceipt: string,
    acceptedAt: UtcTimestamp,
  ): void {
    this.#confirmedScopes.delete(String(run.id));
    this.#accountsAskedAt.delete(String(run.id));
    try {
      this.#store.appendFirstTurnAccepted({
        automationId: run.automationId,
        runId: run.id,
        receipt: {
          firstTurnRequestId: run.firstTurnRequestId,
          runtimeReceipt: runtimeReceipt as never,
          acceptedAt,
        },
        expectedVersion: run.version,
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  #markRunning(run: AutomationThreadRun): void {
    const current = this.#projection.getThreadRun(run.id);
    if (current === undefined || current.lifecycle !== "dispatching") return;
    if (current.firstTurnAcceptance === undefined) return;
    try {
      this.#store.appendRunStatusChanged({
        automationId: current.automationId,
        runId: current.id,
        previousLifecycle: current.lifecycle,
        lifecycle: "running",
        version: current.version + 1,
        expectedVersion: current.version,
        updatedAt: this.#now(),
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  #markAwaitingConfirmation(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
  ): void {
    const current = this.#projection.getThreadRun(run.id);
    if (current === undefined || current.lifecycle === "awaiting-confirmation") return;
    if (
      current.dispatchIntent !== undefined ||
      current.firstTurnAcceptance !== undefined ||
      current.cancellationTombstone !== undefined
    ) {
      return;
    }
    const previousLifecycle = current.lifecycle;
    try {
      this.#store.appendRunStatusChanged({
        automationId: definition.id,
        runId: current.id,
        previousLifecycle,
        lifecycle: "awaiting-confirmation",
        version: current.version + 1,
        expectedVersion: current.version,
        updatedAt: this.#now(),
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
      return;
    }
    const updated = this.#projection.getThreadRun(run.id);
    if (updated !== undefined) {
      try {
        this.#onRunStatusChanged?.({ run: updated, previousLifecycle });
      } catch {
        // Notification failure never changes run lifecycle truth.
      }
    }
  }

  /** A follow-up ends on a refusal; any other routine is paused with the reason. */
  #refuse(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
    reason: AutomationBlockReason,
    message: string,
  ): void {
    if (automationIsFollowUp(run.definitionSnapshot)) this.#failRun(run, reason, message);
    else this.#failAndBlock(definition, run, reason, message);
  }

  #failAndBlock(
    definition: AutomationThreadDefinition,
    run: AutomationThreadRun,
    reason: AutomationBlockReason,
    message: string,
  ): void {
    this.#failRun(run, reason, message);
    const currentDefinition = this.#projection.getThreadDefinition(definition.id);
    if (currentDefinition === undefined) return;
    if (currentDefinition.lifecycle !== "enabled") return;
    try {
      this.#store.appendOccurrenceLedger({
        automationId: currentDefinition.id,
        expectedVersion: currentDefinition.version,
        events: [
          {
            kind: "blocked",
            reason,
            runId: run.id,
            at: this.#now(),
          },
        ],
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
    }
  }

  #failRun(run: AutomationRun, reason: AutomationRunFailureReason, message: string): void {
    this.#confirmedScopes.delete(String(run.id));
    this.#accountsAskedAt.delete(String(run.id));
    const current = this.#projection.getRun(run.id);
    if (current === undefined) return;
    if (
      current.lifecycle === "failed" ||
      current.lifecycle === "cancelled" ||
      current.lifecycle === "completed" ||
      current.lifecycle === "interrupted" ||
      current.lifecycle === "skipped"
    ) {
      return;
    }
    const previousLifecycle = current.lifecycle;
    try {
      this.#store.appendRunStatusChanged({
        automationId: current.automationId,
        runId: current.id,
        previousLifecycle,
        lifecycle: "failed",
        version: current.version + 1,
        expectedVersion: current.version,
        failure: { reason, message: sanitizeFailureMessage(message) },
        updatedAt: this.#now(),
      });
    } catch (error) {
      if (!isConflict(error)) throw error;
      return;
    }
    const updated = this.#projection.getThreadRun(run.id);
    if (updated !== undefined) {
      try {
        this.#onRunStatusChanged?.({ run: updated, previousLifecycle });
      } catch {
        // Notification failure never changes run lifecycle truth.
      }
    }
  }
}

export function automationThreadIdForOccurrence(occurrenceKey: string): AutomationThreadId {
  return deterministicAutomationUuid(`automation-thread:${occurrenceKey}`) as AutomationThreadId;
}

export function automationThreadTitle(displayName: string): string {
  const trimmed = displayName.trim();
  return trimmed.length === 0 ? "Automation" : `Automation: ${trimmed}`;
}

function isConflict(error: unknown): boolean {
  return error instanceof AutomationEventStoreError && error.category === "conflict";
}

function sanitizeFailureMessage(message: string): string {
  const trimmed = message.replace(/\s+/g, " ").trim();
  if (trimmed.length === 0) return "Automation dispatch failed.";
  return trimmed.length <= 512 ? trimmed : `${trimmed.slice(0, 509)}...`;
}

/** Whether an in-thread routine now runs somewhere other than where this run was claimed for. */
function routineMovedSince(
  definition: AutomationThreadDefinition,
  run: AutomationThreadRun,
): boolean {
  const snapshot = run.definitionSnapshot;
  const recorded = run.dispatchIntent?.threadId;
  return (
    String(snapshot.projectId) !== String(definition.projectId) ||
    snapshot.mode !== definition.mode ||
    definition.targetPolicy !== "same-thread" ||
    (recorded !== undefined &&
      definition.originThreadId !== undefined &&
      String(recorded) !== String(definition.originThreadId))
  );
}
