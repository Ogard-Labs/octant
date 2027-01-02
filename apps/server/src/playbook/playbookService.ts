import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { EventActor, UtcTimestamp } from "@octant/contracts";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
import {
  decodeAgentRunId,
  decodeThreadId,
  decodeProjectId,
  MAX_PROVIDER_TOOL_RESULT_BYTES,
} from "@octant/contracts";
import {
  decodePlaybookStep,
  MAX_PLAYBOOK_FAILURE_DETAIL_LENGTH,
  MAX_PLAYBOOK_NAME_LENGTH,
  type Playbook,
  type PlaybookLimits,
  type PlaybookId,
  type PlaybookRevisionId,
  type PlaybookRun,
  type PlaybookRunId,
  type PlaybookRunStepState,
  type PlaybookStep,
} from "@octant/contracts/playbook";
import {
  applyPlaybookCommand,
  applyPlaybookRunCommand,
  isPlaybookRunLive,
  type PlaybookRunCommand,
} from "@octant/domain/playbook-policy";
import type {
  PlatformPlaybookOutcome,
  PlatformPlaybooksHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import type { CoordinatorScopeOrigins } from "../coordinator/coordinatorScopeOrigins";
import { sharedScopeOrigin } from "../turnScope";
import type { JournalPlaybookStore, PlaybookLimitsState } from "./journalPlaybookStore";

/** How often waiting questions are checked against their journaled deadlines. */
const DEADLINE_CHECK_MS = 5_000;

export interface PlaybookServiceOptions {
  readonly store: JournalPlaybookStore;
  /** The person's limits as they are now, read on every save and result. */
  readonly limits: () => PlaybookLimits;
  /** Whether `helperRunId` is a helper run this thread started. */
  readonly isOwnHelper: (helperRunId: string, threadId: string) => boolean;
  /**
   * The helper's current delegation or follow-up, and the output the host
   * accepted for it, if any. Absent when nothing is expected of the helper.
   */
  readonly helperOutput?: (helperRunId: string) =>
    | {
        readonly delegation: number;
        readonly accepted?: { readonly output: unknown };
      }
    | undefined;
  /** Removes secrets and private keys from text before it is journaled. */
  readonly redact: (text: string) => string;
  /** Keeps where each run came from, for the turn a change of it wakes. */
  readonly scopeOrigins?: CoordinatorScopeOrigins;
  /** The origin a helper's output carries. */
  readonly helperOrigin?: (helperRunId: string) => CoordinatorScopeOrigin | undefined;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly onError?: (message: string, error: unknown) => void;
}

/** Who is acting on a run: the coordinator's own turn, or the person outside one. */
export type PlaybookActor = "agent" | "person";

/**
 * Coordinator playbooks: saves and deletes per Project, and runs a coordinator
 * drives step by step. The service starts no helper, worker or turn. A
 * helper's accepted output becomes its bound step's result at once, and a
 * change the coordinator did not make itself (a helper's output, the person's
 * answer or stop, a passed deadline, a restart) is queued for the coordinator
 * wake.
 */
export class PlaybookService {
  readonly #options: PlaybookServiceOptions;
  /** Each coordinator's runs with a change it did not make, waiting for the wake sweep. */
  readonly #changed = new Map<string, Set<string>>();
  /**
   * The delegation each helper was last bound to a step under. Process-local,
   * as the outputs it guards are: a restart loses both together.
   */
  readonly #boundDelegations = new Map<string, number>();
  #deadlineTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: PlaybookServiceOptions) {
    this.#options = options;
    // After a restart every coordinator with a live run is woken once, so a
    // run nobody is driving continues from its recorded steps.
    for (const run of options.store.liveRuns()) this.#noteChanged(run.threadId, run.playbookRunId);
  }

  /** Starts the deadline check: once now, for deadlines that passed while the host was down, then on a timer. */
  start(): void {
    this.checkDeadlines();
    if (this.#deadlineTimer !== undefined) return;
    this.#deadlineTimer = setInterval(() => this.checkDeadlines(), DEADLINE_CHECK_MS);
    this.#deadlineTimer.unref?.();
  }

  stop(): void {
    if (this.#deadlineTimer !== undefined) clearInterval(this.#deadlineTimer);
    this.#deadlineTimer = undefined;
  }

  /** A thread purge erased its runs from the journal; drop them from the served view too. */
  forgetThread(threadId: string): void {
    this.#options.store.forgetThread(threadId);
    this.#changed.delete(threadId);
  }

  /** A Project erase took its playbooks from the journal. */
  forgetProject(projectId: string): void {
    this.#options.store.forgetProject(projectId);
  }

  /** The person's limits as stored, with the version a change must name. */
  limits(): PlaybookLimitsState {
    return this.#options.store.limits();
  }

  /** Only the person's route calls this; the server reads the stored value on every save and result. */
  setLimits(
    limits: PlaybookLimits,
    expectedVersion: number,
    actor: EventActor,
  ): PlatformPlaybookOutcome {
    const written = this.#options.store.writeLimits(limits, this.#at(), expectedVersion, actor);
    if (written.status !== "stored") return refused(written.status, written.message);
    return { status: "ok", result: { limits, version: expectedVersion + 1 } };
  }

  playbooksOf(projectId: string): ReadonlyArray<Playbook> {
    return this.#options.store.playbooks(projectId);
  }

  runsOf(threadId: string): ReadonlyArray<PlaybookRun> {
    return this.#options.store.runsOfThread(threadId);
  }

  liveRunsOf(threadId: string): ReadonlyArray<PlaybookRun> {
    return this.runsOf(threadId).filter(isPlaybookRunLive);
  }

  /** Coordinators waiting for a wake because one of their runs changed. */
  changedThreads(): ReadonlyArray<string> {
    return [...this.#changed.keys()];
  }

  settleChanged(threadId: string): void {
    this.#changed.delete(threadId);
  }

  /**
   * Where the wake for this coordinator's changed runs comes from: the least of
   * the turns that started and drove them and the helpers that answered them.
   */
  changeOrigin(threadId: string): CoordinatorScopeOrigin | undefined {
    return sharedScopeOrigin(
      [...(this.#changed.get(threadId) ?? [])].map((runId) =>
        this.#options.scopeOrigins?.read(threadId, playbookRunWork(runId)),
      ),
    );
  }

  #noteChanged(threadId: string, playbookRunId: string): void {
    const runs = this.#changed.get(threadId) ?? new Set<string>();
    this.#changed.set(threadId, runs.add(String(playbookRunId)));
  }

  #lowerOrigin(
    threadId: string,
    playbookRunId: string,
    origin: CoordinatorScopeOrigin | undefined,
  ): void {
    this.#options.scopeOrigins?.lower(threadId, playbookRunWork(playbookRunId), origin);
  }

  /**
   * The playbook port a turn gets: only a checkout thread in a Project that
   * coordinates now. Helpers and workers never coordinate, so they never get
   * it; the role is read again on every call.
   */
  portForTurn(input: {
    readonly mode: typeof THREAD_ROUTE.checkout | typeof THREAD_ROUTE.text;
    readonly threadId: string;
    readonly projectId: string | null;
    readonly isCoordinator: (threadId: string) => boolean;
    /** Where the turn came from; nothing when it holds no coordinator's scope. */
    readonly scopeOrigin?: () => CoordinatorScopeOrigin | undefined;
  }): PlatformPlaybooksHostPort | undefined {
    const { projectId, threadId } = input;
    if (
      input.mode !== THREAD_ROUTE.checkout ||
      projectId === null ||
      !input.isCoordinator(threadId)
    ) {
      return undefined;
    }
    return this.portFor({
      threadId,
      projectId,
      stillCoordinator: () => input.isCoordinator(threadId),
      ...(input.scopeOrigin === undefined ? {} : { scopeOrigin: input.scopeOrigin }),
    });
  }

  /**
   * The playbook port of one coordinator turn. `stillCoordinator` is read on
   * every call, so a thread that stops coordinating mid-turn is refused.
   */
  portFor(input: {
    readonly threadId: string;
    readonly projectId: string;
    readonly stillCoordinator: () => boolean;
    readonly scopeOrigin?: () => CoordinatorScopeOrigin | undefined;
  }): PlatformPlaybooksHostPort {
    const guard = async (act: () => PlatformPlaybookOutcome): Promise<PlatformPlaybookOutcome> =>
      input.stillCoordinator()
        ? act()
        : refused("not-a-coordinator", "This thread is no longer a coordinator.");
    const { threadId, projectId } = input;
    // What this turn does to a run is behind the wakes that follow from it.
    const applyAsTurn = (
      playbookRunId: string,
      command: PlaybookRunCommand,
    ): PlatformPlaybookOutcome => {
      const outcome = this.#apply(threadId, playbookRunId, command);
      if (outcome.status === "ok")
        this.#lowerOrigin(threadId, playbookRunId, input.scopeOrigin?.());
      return outcome;
    };
    return {
      list: () =>
        guard(() => ({
          status: "ok",
          result: {
            playbooks: this.playbooksOf(projectId).map(playbookSummary),
            // A settled run is one line; read it by id for its steps and results.
            runs: this.runsOf(threadId).map((run) =>
              run.settled === undefined ? runView(run) : settledRunLine(run),
            ),
          },
        })),
      read: (request) =>
        guard(() => {
          if (request.playbookRunId !== undefined) {
            const run = this.#ownRun(threadId, request.playbookRunId);
            if (run === undefined) return unknownRun();
            if (request.step === undefined) return { status: "ok", result: { run: runRead(run) } };
            const step = runStepRead(run, request.step);
            return step === undefined
              ? refused("unknown-step", `This run has no step ${String(request.step)}.`)
              : { status: "ok", result: { playbookRunId: run.playbookRunId, step } };
          }
          const playbook = this.playbooksOf(projectId).find((entry) => entry.name === request.name);
          return playbook === undefined
            ? refused("unknown-playbook", `No playbook is named "${request.name ?? ""}".`)
            : { status: "ok", result: { playbook } };
        }),
      save: (request) => guard(() => this.save({ projectId, ...request, savedBy: "agent" })),
      delete: (request) => guard(() => this.deletePlaybook(projectId, request.name)),
      run: (request) =>
        guard(() => {
          const started = this.#startRun(threadId, projectId, request.name);
          if (started.status === "ok")
            this.#options.scopeOrigins?.record(
              threadId,
              playbookRunWork(String(started.result.playbookRunId)),
              input.scopeOrigin?.(),
            );
          return started;
        }),
      begin: (request) =>
        guard(() => {
          if (
            request.helperRunId !== undefined &&
            !this.#options.isOwnHelper(request.helperRunId, threadId)
          ) {
            return refused(
              "not-own-helper",
              "That helper run was not started by this thread, so it cannot do a step here.",
            );
          }
          if (request.helperRunId !== undefined && this.#helperIsBusy(request.helperRunId)) {
            // One output completes every step its helper is bound to, so a
            // helper does one step at a time.
            return refused(
              "helper-busy",
              "That helper run is already doing a step. Give this step another helper, or begin it once that step is settled.",
            );
          }
          const begun = applyAsTurn(request.playbookRunId, {
            kind: "begin",
            step: request.step,
            // A helper this thread started is an agent run, so its id is one.
            ...(request.helperRunId === undefined
              ? {}
              : { helperRunId: decodeAgentRunId(request.helperRunId) }),
            at: this.#at(),
          });
          if (begun.status === "ok" && request.helperRunId !== undefined) {
            // A helper that answered before it was bound keeps its answer, but
            // one delegation's answer fills one step: once a step was bound to
            // it, only the helper's next delegation or follow-up counts.
            const current = this.#options.helperOutput?.(request.helperRunId);
            const firstBind =
              current !== undefined &&
              this.#boundDelegations.get(request.helperRunId) !== current.delegation;
            if (current !== undefined) {
              this.#boundDelegations.set(request.helperRunId, current.delegation);
            }
            if (firstBind && current?.accepted !== undefined) {
              this.#lowerOrigin(
                threadId,
                request.playbookRunId,
                this.#options.helperOrigin?.(request.helperRunId),
              );
              this.#recordHelperOutput(
                threadId,
                request.playbookRunId,
                request.step,
                current.accepted.output,
              );
              const run = this.#ownRun(threadId, request.playbookRunId);
              return {
                status: "ok",
                result: { run: run === undefined ? undefined : runReceipt(run) },
              };
            }
          }
          return begun;
        }),
      complete: (request) =>
        guard(() => {
          let result: unknown;
          try {
            result = JSON.parse(request.json);
          } catch {
            return refused("invalid-json", "json is not valid JSON text.");
          }
          return applyAsTurn(request.playbookRunId, {
            kind: "complete",
            step: request.step,
            result: this.#redactValue(result),
            source: "coordinator",
            at: this.#at(),
          });
        }),
      fail: (request) =>
        guard(() =>
          applyAsTurn(request.playbookRunId, {
            kind: "fail",
            step: request.step,
            failure: {
              reason: "reported",
              detail: this.#options
                .redact(request.reason)
                .slice(0, MAX_PLAYBOOK_FAILURE_DETAIL_LENGTH)
                .trim(),
            },
            at: this.#at(),
          }),
        ),
      stop: (request) =>
        guard(() =>
          applyAsTurn(request.playbookRunId, {
            kind: "stop",
            by: "agent",
            at: this.#at(),
          }),
        ),
      ask: (request) =>
        guard(() =>
          applyAsTurn(request.playbookRunId, {
            kind: "ask",
            step: request.step,
            at: this.#at(),
          }),
        ),
      answer: (request) =>
        guard(() =>
          applyAsTurn(request.playbookRunId, {
            kind: "answer",
            step: request.step,
            choice: request.choice,
            ...(request.reason === undefined
              ? {}
              : { reason: this.#options.redact(request.reason) }),
            source: "agent",
            at: this.#at(),
          }),
        ),
      withdraw: (request) =>
        guard(() =>
          applyAsTurn(request.playbookRunId, {
            kind: "withdraw",
            step: request.step,
            source: "agent",
            at: this.#at(),
          }),
        ),
    };
  }

  /** Saves a playbook for the Project, checked against the person's limits as they are now. */
  save(input: {
    readonly projectId: string;
    readonly name: string;
    readonly steps: ReadonlyArray<unknown>;
    readonly replace: boolean;
    readonly savedBy: "agent" | "person";
  }): PlatformPlaybookOutcome {
    const trimmedName = input.name.trim();
    if (trimmedName.length === 0 || trimmedName.length > MAX_PLAYBOOK_NAME_LENGTH) {
      return refused(
        "invalid-name",
        `A playbook name is 1 to ${MAX_PLAYBOOK_NAME_LENGTH} characters.`,
      );
    }
    if (input.steps.length === 0) {
      return refused("no-steps", "A playbook needs at least one step.");
    }
    const steps: Array<PlaybookStep> = [];
    for (const [index, raw] of input.steps.entries()) {
      let step: PlaybookStep;
      try {
        step = decodePlaybookStep(raw);
      } catch {
        return refused(
          "invalid-step",
          `Step ${index + 1} is not a playbook step: it needs title (1-60), instructions (1-4,000) and kind work or ask.`,
        );
      }
      steps.push(this.#redactStep(step));
    }
    // Redaction may lengthen text, so the sizes are checked on what is stored.
    const name = this.#options.redact(input.name).trim();
    if (name.length === 0 || name.length > MAX_PLAYBOOK_NAME_LENGTH) {
      return refused(
        "invalid-name",
        `A playbook name is 1 to ${MAX_PLAYBOOK_NAME_LENGTH} characters once secrets are removed.`,
      );
    }
    const overlong = steps.findIndex((step) => !fitsPlaybookStep(step));
    if (overlong !== -1) {
      return refused(
        "invalid-step",
        `Step ${overlong + 1} is over a size limit once secrets are removed from it.`,
      );
    }
    const outcome = applyPlaybookCommand(
      this.#options.store.playbooks(input.projectId),
      {
        kind: "save",
        projectId: decodeProjectId(input.projectId),
        newPlaybookId: this.#options.uuid() as PlaybookId,
        revisionId: this.#options.uuid() as PlaybookRevisionId,
        name,
        steps,
        savedBy: input.savedBy,
        replace: input.replace,
        at: this.#at(),
      },
      this.#options.limits(),
    );
    if (outcome.status === "refused") {
      return refused(outcome.reason, outcome.message, outcome.keywords);
    }
    if (outcome.status !== "saved") return refused("failed", "The playbook could not be saved.");
    const written = this.#options.store.writePlaybook(
      input.projectId,
      { kind: "saved", playbook: outcome.playbook },
      this.#at(),
    );
    if (written.status !== "stored") return refused(written.status, written.message);
    return {
      status: "ok",
      result: { saved: playbookSummary(outcome.playbook), replaced: outcome.replaced },
    };
  }

  /** Deletes a playbook; `actor` names the person or device, and is the service itself for the tool. */
  deletePlaybook(projectId: string, name: string, actor?: EventActor): PlatformPlaybookOutcome {
    const outcome = applyPlaybookCommand(
      this.#options.store.playbooks(projectId),
      { kind: "delete", name },
      this.#options.limits(),
    );
    if (outcome.status === "refused") return refused(outcome.reason, outcome.message);
    if (outcome.status !== "deleted")
      return refused("failed", "The playbook could not be deleted.");
    const written = this.#options.store.writePlaybook(
      projectId,
      { kind: "deleted", playbookId: outcome.playbookId },
      this.#at(),
      ...(actor === undefined ? [] : [actor]),
    );
    if (written.status !== "stored") return refused(written.status, written.message);
    return { status: "ok", result: { deleted: name } };
  }

  /** The person's own action on a coordinator's run, from a window or a paired device. */
  actAsPerson(
    threadId: string,
    playbookRunId: string,
    action:
      | { readonly kind: "stop" }
      | {
          readonly kind: "answer";
          readonly step: number;
          readonly choice: string;
          readonly reason?: string;
        }
      | { readonly kind: "withdraw"; readonly step: number }
      | { readonly kind: "retry"; readonly step: number },
    actor: EventActor,
  ): PlatformPlaybookOutcome {
    const at = this.#at();
    const command: PlaybookRunCommand =
      action.kind === "stop"
        ? { kind: "stop", by: "person", at }
        : action.kind === "retry"
          ? { kind: "retry", step: action.step, at }
          : action.kind === "withdraw"
            ? { kind: "withdraw", step: action.step, source: "person", at }
            : {
                kind: "answer",
                step: action.step,
                choice: action.choice,
                ...(action.reason === undefined
                  ? {}
                  : { reason: this.#options.redact(action.reason) }),
                source: "person",
                at,
              };
    const outcome = this.#apply(threadId, playbookRunId, command, actor);
    if (outcome.status === "ok") this.#noteChanged(threadId, playbookRunId);
    return outcome;
  }

  /**
   * Called for every output the host accepts from a helper. Output of a helper
   * bound to a running step becomes that step's result at once, so a restart
   * loses no accepted output; output of any other target is not playbook work.
   */
  onHelperOutputAccepted(helperRunId: string, output: unknown): void {
    const bound = this.#stepTakingOutputOf(helperRunId);
    if (bound === undefined) return;
    const { threadId, playbookRunId } = bound.run;
    this.#lowerOrigin(threadId, playbookRunId, this.#options.helperOrigin?.(helperRunId));
    this.#recordHelperOutput(threadId, playbookRunId, bound.step, output);
    this.#noteChanged(threadId, playbookRunId);
  }

  /**
   * The step a helper's output belongs to: the step it runs now, or else the
   * step its output last failed to fit, while the helper has been bound to no
   * step since. A helper bound to another step after a misfit answers that one.
   */
  #stepTakingOutputOf(
    helperRunId: string,
  ): { readonly run: PlaybookRun; readonly step: number } | undefined {
    let latest: { run: PlaybookRun; state: PlaybookRunStepState; at: number } | undefined;
    for (const run of this.#options.store.liveRuns()) {
      for (const state of run.stepStates) {
        if (state.helperRunId !== helperRunId) continue;
        if (state.status === "running") return { run, step: state.step };
        const at = Date.parse(state.at ?? run.startedAt);
        // On a tie the step that no longer takes output wins, so a misfit
        // never takes an output meant for a later binding.
        if (
          latest === undefined ||
          at > latest.at ||
          (at === latest.at && !takesHelperOutput(state))
        ) {
          latest = { run, state, at };
        }
      }
    }
    return latest !== undefined && takesHelperOutput(latest.state)
      ? { run: latest.run, step: latest.state.step }
      : undefined;
  }

  /**
   * Records every waiting question whose journaled deadline has passed as
   * unanswered, and every running step past its timeout as failed. A timed-out
   * step no longer binds its helper; the coordinator, woken by the change,
   * decides whether to cancel it and begin the step again. The host cancels
   * no helper itself.
   */
  checkDeadlines(): void {
    const at = this.#at();
    const now = this.#options.now();
    for (const run of this.#options.store.liveRuns()) {
      for (const state of run.stepStates) {
        if (state.status !== "waiting-for-person" && state.status !== "running") continue;
        if (state.deadline === undefined) continue;
        if (Date.parse(state.deadline) > now) continue;
        const outcome = this.#apply(run.threadId, run.playbookRunId, {
          kind: "time-out",
          step: state.step,
          at,
        });
        if (outcome.status === "ok") this.#noteChanged(run.threadId, run.playbookRunId);
      }
    }
  }

  #recordHelperOutput(
    threadId: string,
    playbookRunId: string,
    step: number,
    output: unknown,
  ): void {
    const result = this.#redactValue(output);
    // The field errors go into the run's record, which only a read returns.
    const completed = this.#applyWithErrors(threadId, playbookRunId, {
      kind: "complete",
      step,
      result,
      source: "helper",
      at: this.#at(),
    });
    if (completed.status === "ok") return;
    if (completed.error !== "result-mismatch" && completed.error !== "result-too-large") {
      // Not the output's fault (a journal conflict, a run that settled): the
      // step stays as it is rather than blaming the helper.
      this.#options.onError?.(
        `A helper's output for playbook run ${playbookRunId} step ${step} was not recorded: ${completed.error}.`,
        completed.message,
      );
      return;
    }
    // A misfit is recorded, a second one replacing the first one's errors, so
    // the coordinator sees why the step did not finish.
    const failed = this.#apply(threadId, playbookRunId, {
      kind: "fail",
      step,
      failure: {
        reason: "result-mismatch",
        detail: completed.message.slice(0, MAX_PLAYBOOK_FAILURE_DETAIL_LENGTH),
        ...(completed.details === undefined || completed.details.length === 0
          ? {}
          : { errors: completed.details }),
      },
      at: this.#at(),
    });
    if (failed.status !== "ok") {
      this.#options.onError?.(
        `A helper's misfit output for playbook run ${playbookRunId} step ${step} was not recorded: ${failed.error}.`,
        failed.message,
      );
    }
  }

  /** Whether the Project keeps a playbook with this name. */
  hasPlaybook(projectId: string, name: string): boolean {
    return this.playbooksOf(projectId).some((entry) => entry.name === name);
  }

  /**
   * Starts a run for an automation's turn into its coordinator thread. The
   * caller has checked the thread is a coordinator. A run already started for
   * this automation run is answered again, so a dispatch that is recovered
   * starts no second run.
   */
  startForAutomation(
    threadId: string,
    projectId: string,
    name: string,
    startedBy: { readonly automationId: string; readonly automationRunId: string },
  ):
    | { readonly status: "started"; readonly playbookRunId: string; readonly steps: number }
    | { readonly status: "refused"; readonly message: string } {
    const earlier = this.startedForAutomation(threadId, startedBy.automationRunId);
    if (earlier !== undefined) return { status: "started", ...earlier };
    const outcome = this.#startRun(threadId, projectId, name, startedBy);
    if (outcome.status === "refused") return { status: "refused", message: outcome.message };
    // Not queued for a wake: the automation's own turn is what tells the coordinator.
    return {
      status: "started",
      playbookRunId: String(outcome.result.playbookRunId),
      steps: Number(outcome.result.steps),
    };
  }

  /**
   * The run this automation run already started, for a recovered dispatch: a
   * launch under way is recovered, not checked again.
   */
  startedForAutomation(
    threadId: string,
    automationRunId: string,
  ): { readonly playbookRunId: string; readonly steps: number } | undefined {
    const run = this.#automationRun(threadId, automationRunId);
    return run === undefined
      ? undefined
      : { playbookRunId: String(run.playbookRunId), steps: run.steps.length };
  }

  /**
   * Stops the run an automation run started, when the provider did not accept
   * the automation's turn: no turn reached the coordinator, so nothing would
   * drive the run; the automation's next run starts a fresh one. Journaled as the
   * host's, with a reason that says so. A run already settled stays as it is.
   */
  stopForAutomation(threadId: string, automationRunId: string): void {
    const run = this.#automationRun(threadId, automationRunId);
    if (run === undefined || run.settled !== undefined) return;
    this.#apply(threadId, String(run.playbookRunId), {
      kind: "stop",
      by: "automation-turn-not-accepted",
      at: this.#at(),
    });
  }

  /**
   * The run this automation run started, unless the host stopped it because
   * the turn was not accepted, so that run is never handed back as one to
   * drive.
   */
  #automationRun(threadId: string, automationRunId: string): PlaybookRun | undefined {
    return this.#options.store
      .runsOfThread(threadId)
      .find(
        (run) =>
          run.startedBy?.automationRunId === automationRunId &&
          run.settled?.reason !== "stopped-automation-turn-not-accepted",
      );
  }

  #startRun(
    threadId: string,
    projectId: string,
    name: string,
    startedBy?: { readonly automationId: string; readonly automationRunId: string },
  ): PlatformPlaybookOutcome {
    const playbook = this.playbooksOf(projectId).find((entry) => entry.name === name);
    if (playbook === undefined)
      return refused("unknown-playbook", `No playbook is named "${name}".`);
    const playbookRunId = this.#options.uuid() as PlaybookRunId;
    const outcome = applyPlaybookRunCommand(
      undefined,
      {
        kind: "start",
        playbookRunId,
        threadId: decodeThreadId(threadId),
        playbook,
        at: this.#at(),
        ...(startedBy === undefined ? {} : { startedBy }),
      },
      this.#options.limits(),
    );
    if (outcome.status === "refused") return refused(outcome.reason, outcome.message);
    const written = this.#options.store.writeRun(playbookRunId, outcome.events);
    if (written.status !== "stored") return refused(written.status, written.message);
    return {
      status: "ok",
      result: {
        playbookRunId,
        steps: playbook.steps.length,
        note: "Nothing started. Delegate each step to a helper with octant_agents, then begin it.",
      },
    };
  }

  /**
   * Applies a command and answers with host facts only. A misfit's field
   * errors quote the step's saved schema (a `const` value, property names),
   * and a refusal is not a read that marks the thread, so the answer counts
   * them and points to the run read, which marks it, for the schema.
   */
  #apply(
    threadId: string,
    playbookRunId: string,
    command: PlaybookRunCommand,
    actor?: EventActor,
  ): PlatformPlaybookOutcome {
    const outcome = this.#applyWithErrors(threadId, playbookRunId, command, actor);
    if (outcome.status !== "refused" || outcome.error !== "result-mismatch") return outcome;
    const count = outcome.details?.length ?? 0;
    return refused(
      "result-mismatch",
      `${outcome.message} The schema check found ${count === 1 ? "1 error" : `${String(count)} errors`}. Read { playbookRunId, step } for the schema the result must fit.`,
    );
  }

  /** As `#apply`, keeping a misfit's field errors for the run's own record. */
  #applyWithErrors(
    threadId: string,
    playbookRunId: string,
    command: PlaybookRunCommand,
    actor?: EventActor,
  ): PlatformPlaybookOutcome {
    const run = this.#ownRun(threadId, playbookRunId);
    if (run === undefined) return unknownRun();
    const outcome = applyPlaybookRunCommand(run, command, this.#options.limits());
    if (outcome.status === "refused") {
      return refused(outcome.reason, outcome.message, outcome.errors);
    }
    const written = this.#options.store.writeRun(
      playbookRunId,
      outcome.events,
      ...(actor === undefined ? [] : [actor]),
    );
    if (written.status !== "stored") return refused(written.status, written.message);
    const after = this.#options.store.run(playbookRunId);
    return { status: "ok", result: { run: after === undefined ? undefined : runReceipt(after) } };
  }

  /** A helper running a step is busy; one whose output misfit a step may be bound again. */
  #helperIsBusy(helperRunId: string): boolean {
    return this.#options.store
      .liveRuns()
      .some((run) =>
        run.stepStates.some(
          (state) => state.helperRunId === helperRunId && state.status === "running",
        ),
      );
  }

  /** A run of this thread only, so one coordinator never acts on another's run. */
  #ownRun(threadId: string, playbookRunId: string): PlaybookRun | undefined {
    const run = this.#options.store.run(playbookRunId);
    return run !== undefined && run.threadId === threadId ? run : undefined;
  }

  #redactStep(step: PlaybookStep): PlaybookStep {
    const redact = this.#options.redact;
    return {
      ...step,
      title: redact(step.title),
      instructions: redact(step.instructions),
      ...(step.resultSchema === undefined
        ? {}
        : { resultSchema: this.#redactValue(step.resultSchema) as typeof step.resultSchema }),
      ...(step.question === undefined
        ? {}
        : { question: { ...step.question, choices: step.question.choices.map(redact) } }),
    };
  }

  #redactValue(value: unknown): unknown {
    if (typeof value === "string") return this.#options.redact(value);
    if (Array.isArray(value)) return value.map((entry) => this.#redactValue(entry));
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          this.#options.redact(key),
          this.#redactValue(entry),
        ]),
      );
    }
    return value;
  }

  #at(): UtcTimestamp {
    return new Date(this.#options.now()).toISOString() as UtcTimestamp;
  }
}

const playbookRunWork = (runId: string) =>
  ({ subject: "playbook-run", id: String(runId) }) as const;

function refused(
  error: string,
  message: string,
  details?: ReadonlyArray<string>,
): PlatformPlaybookOutcome {
  return {
    status: "refused",
    error,
    message,
    ...(details === undefined || details.length === 0 ? {} : { details }),
  };
}

function unknownRun(): PlatformPlaybookOutcome {
  return refused("unknown-run", "This thread has no run with that id.");
}

function playbookSummary(playbook: Playbook): Readonly<Record<string, unknown>> {
  return {
    name: playbook.name,
    revisionId: playbook.revisionId,
    savedBy: playbook.savedBy,
    savedAt: playbook.savedAt,
    steps: playbook.steps.map((step, index) => ({
      step: index + 1,
      title: step.title,
      kind: step.kind,
    })),
  };
}

/**
 * What a write answers with: host facts only. A step's result, failure text
 * and title are agent-written, so only a read, which marks the thread,
 * returns them.
 */
function runReceipt(run: PlaybookRun): Readonly<Record<string, unknown>> {
  return {
    playbookRunId: run.playbookRunId,
    ...(run.settled === undefined
      ? { live: true }
      : { live: false, settled: { status: run.settled.status, reason: run.settled.reason } }),
    steps: run.stepStates.map((state) => ({
      step: state.step,
      status: state.status,
      attempt: state.attempt,
      ...(state.helperRunId === undefined ? {} : { helperRunId: state.helperRunId }),
      ...(state.failure === undefined ? {} : { failure: state.failure.reason }),
      ...(state.unanswered === undefined ? {} : { unanswered: state.unanswered }),
      ...(state.deadline === undefined ? {} : { deadline: state.deadline }),
    })),
  };
}

function runView(run: PlaybookRun): Readonly<Record<string, unknown>> {
  return {
    playbookRunId: run.playbookRunId,
    name: run.name,
    revisionId: run.revisionId,
    startedAt: run.startedAt,
    ...(run.settled === undefined ? { live: true } : { live: false, settled: run.settled }),
    steps: run.stepStates.map((state) => ({
      ...state,
      title: run.steps[state.step - 1]?.title,
      kind: run.steps[state.step - 1]?.kind,
    })),
  };
}

/**
 * A run read by its id: each step with the definition the run started with,
 * so a coordinator that lost its context can carry on after the playbook was
 * replaced or deleted. Too large for one tool result (16 steps of 4,000
 * characters and an 8 KiB schema each, plus their results), it gives the
 * states alone and says to read each step.
 */
function runRead(run: PlaybookRun): Readonly<Record<string, unknown>> {
  const whole = {
    ...runView(run),
    steps: run.steps.map((_, index) => runStepRead(run, index + 1)),
  };
  if (fitsOneRunRead(whole)) return whole;
  return {
    ...runView(run),
    steps: run.stepStates.map((state) => ({
      step: state.step,
      status: state.status,
      attempt: state.attempt,
      title: run.steps[state.step - 1]?.title,
      kind: run.steps[state.step - 1]?.kind,
    })),
    note: "Too large to show whole: read { playbookRunId, step } for each step's definition and result.",
  };
}

function runStepRead(
  run: PlaybookRun,
  step: number,
): Readonly<Record<string, unknown>> | undefined {
  const definition = run.steps[step - 1];
  if (definition === undefined) return undefined;
  const state = run.stepStates.find((entry) => entry.step === step) ?? {
    step,
    status: "pending",
    attempt: 0,
  };
  // The definition goes first, and a result too large to fit beside it is left
  // out: the result setting has no ceiling, and a cut-off answer must not lose
  // the step the run started with.
  const whole = { definition, ...state };
  if (fitsOneRunRead(whole)) return whole;
  const { result: _result, ...withoutResult } = state;
  return {
    definition,
    ...withoutResult,
    note: "The step's result is too large to show beside its definition.",
  };
}

/** Room left in one tool result for a run read, below the provider's limit. */
const MAX_RUN_READ_BYTES = MAX_PROVIDER_TOOL_RESULT_BYTES - 4_096;

/**
 * Counted in UTF-8 bytes, as the tool result's limit is: a step written in a
 * language outside ASCII takes two or three bytes a character.
 */
function fitsOneRunRead(read: unknown): boolean {
  return Buffer.byteLength(JSON.stringify(read), "utf8") <= MAX_RUN_READ_BYTES;
}

function settledRunLine(run: PlaybookRun): Readonly<Record<string, unknown>> {
  return {
    playbookRunId: run.playbookRunId,
    name: run.name,
    live: false,
    status: run.settled?.status,
    reason: run.settled?.reason,
    settledAt: run.settled?.at,
  };
}

/**
 * A running step takes its helper's output, and so does one failed only
 * because the helper's last output did not fit: the helper's corrected output
 * settles it. A step the coordinator failed takes no more output from its helper.
 */
function takesHelperOutput(state: PlaybookRunStepState): boolean {
  return (
    state.status === "running" ||
    (state.status === "failed" && state.failure?.reason === "result-mismatch")
  );
}

/** Whether a step, as it will be stored, still fits every size the contract sets. */
function fitsPlaybookStep(step: PlaybookStep): boolean {
  try {
    decodePlaybookStep(step);
    return true;
  } catch {
    return false;
  }
}
