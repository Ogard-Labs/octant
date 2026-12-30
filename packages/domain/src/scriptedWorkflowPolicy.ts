import type { UtcTimestamp } from "@octant/contracts";
import {
  MAX_SCRIPTED_WORKFLOW_DURATION_MS,
  SCRIPTED_WORKFLOW_BUTTONS,
  SCRIPTED_WORKFLOW_FENCE_CAUSES,
  SCRIPTED_WORKFLOW_LEVELS,
  decodeScriptedWorkflowPullRequestWaitRequest,
  type ScriptedWorkflowApprovalSnapshot,
  type ScriptedWorkflowCall,
  type ScriptedWorkflowCancelRequested,
  type ScriptedWorkflowCommandProgress,
  type ScriptedWorkflowFenceCause,
  type ScriptedWorkflowLabelled,
  type ScriptedWorkflowLaunchIdentity,
  type ScriptedWorkflowLaunchReceipt,
  type ScriptedWorkflowLevel,
  type ScriptedWorkflowPauseReason,
  type ScriptedWorkflowPrincipal,
  type ScriptedWorkflowRefusalPhase,
  type ScriptedWorkflowRefusalReason,
  type ScriptedWorkflowRefusedCause,
  type ScriptedWorkflowRunEnded,
  type ScriptedWorkflowRunEvent,
  type ScriptedWorkflowRunFailureKind,
  type ScriptedWorkflowRunPaused,
  type ScriptedWorkflowRunStarted,
  type ScriptedWorkflowStepRequested,
  type ScriptedWorkflowStepSettled,
  type ScriptedWorkflowThreadRef,
  type ScriptedWorkflowTurnEnded,
  type ScriptedWorkflowPullRequestPin,
  type ScriptedWorkflowPullRequestWaitEvidence,
  type ScriptedWorkflowWaitBaseline,
} from "@octant/contracts/scripted-workflows";

/*
 * The workflow engine's pure rules: names and units, the one canonicalizer,
 * the folded run, launch evidence, the refusal map, the fence's order, the
 * settlement order and the time rule. The server's run driver acts on these;
 * nothing here reads a clock, the journal or a receiving service.
 * `docs/design/workflows.md` owns the rules.
 */

// ---------------------------------------------------------------------------
// Names, durations and levels

const WORKFLOW_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const STEP_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function isScriptedWorkflowName(name: string): boolean {
  return WORKFLOW_NAME.test(name);
}

export function isScriptedWorkflowStepName(name: string): boolean {
  return STEP_NAME.test(name);
}

const DURATION = /^(\d{1,12}(?:\.\d{1,6})?)\s*(second|seconds|minute|minutes|hour|hours|day|days)$/;
const UNIT_MS: Readonly<Record<string, number>> = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
};

export type ScriptedWorkflowDurationReading =
  | { readonly status: "read"; readonly ms: number }
  | { readonly status: "refused"; readonly reason: "format" | "not-positive" | "too-long" };

/**
 * A number and a unit, singular or plural: "1 minute", "90 seconds",
 * "2.5 hours". The ceiling is a hundred years, so every deadline stays a
 * valid four-digit-year timestamp.
 */
export function readScriptedWorkflowDuration(text: string): ScriptedWorkflowDurationReading {
  const match = DURATION.exec(text.trim());
  const amount = match?.[1];
  const unit = match?.[2];
  if (amount === undefined || unit === undefined) return { status: "refused", reason: "format" };
  const perUnit = UNIT_MS[unit.endsWith("s") ? unit.slice(0, -1) : unit];
  if (perUnit === undefined) return { status: "refused", reason: "format" };
  const ms = Math.round(Number(amount) * perUnit);
  if (!(ms > 0)) return { status: "refused", reason: "not-positive" };
  if (ms > MAX_SCRIPTED_WORKFLOW_DURATION_MS) return { status: "refused", reason: "too-long" };
  return { status: "read", ms };
}

/** Negative when `a` allows less than `b`; levels run from ask first to full access. */
export function compareScriptedWorkflowLevels(
  a: ScriptedWorkflowLevel,
  b: ScriptedWorkflowLevel,
): number {
  return SCRIPTED_WORKFLOW_LEVELS.indexOf(a) - SCRIPTED_WORKFLOW_LEVELS.indexOf(b);
}

/** A child runs at the lower of its own level and its parent's. */
export function lowerScriptedWorkflowLevel(
  a: ScriptedWorkflowLevel,
  b: ScriptedWorkflowLevel,
): ScriptedWorkflowLevel {
  return compareScriptedWorkflowLevels(a, b) <= 0 ? a : b;
}

// ---------------------------------------------------------------------------
// Canonical JSON: one canonicalizer for review, load, comparison and replay.

export {
  canonicalizeScriptedWorkflowJson,
  type ScriptedWorkflowCanonicalJson,
} from "./scriptedWorkflowCanonicalJson";

// ---------------------------------------------------------------------------
// Thread refs

/** The ref the script receives for an agent step's thread. */
export function scriptedWorkflowThreadRef(
  runId: string,
  seq: number,
  attempt: number,
): ScriptedWorkflowThreadRef {
  return { octantWorkflowThread: `${runId}:${seq}:${attempt}` };
}

export interface ScriptedWorkflowThreadRefParts {
  readonly runId: string;
  readonly seq: number;
  readonly attempt: number;
}

export function readScriptedWorkflowThreadRef(
  ref: ScriptedWorkflowThreadRef,
): ScriptedWorkflowThreadRefParts {
  // Only the exact form the host issues parses; anything else names step 0, which no run has.
  const match =
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([1-9][0-9]*):([1-9][0-9]*)$/.exec(
      ref.octantWorkflowThread,
    );
  if (match === null) return { runId: "", seq: 0, attempt: 0 };
  return { runId: match[1] ?? "", seq: Number(match[2]), attempt: Number(match[3]) };
}

/** Every thread ref anywhere inside a call's arguments, in document order. */
export function scriptedWorkflowThreadRefsIn(
  value: unknown,
): ReadonlyArray<ScriptedWorkflowThreadRef> {
  const found: ScriptedWorkflowThreadRef[] = [];
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    const record = node as Readonly<Record<string, unknown>>;
    const token = record["octantWorkflowThread"];
    if (typeof token === "string" && Object.keys(record).length === 1) {
      found.push({ octantWorkflowThread: token });
      return;
    }
    Object.values(record).forEach(visit);
  };
  visit(value);
  return found;
}

// ---------------------------------------------------------------------------
// The folded run

export interface ScriptedWorkflowFoldedClaim {
  readonly seq: number;
  readonly attempt: number;
  readonly slot: string;
  readonly claim: number;
  readonly identity: ScriptedWorkflowLaunchIdentity;
  readonly claimedVersion: number;
  /** When the claim was journaled; it comes before any send the claim makes. */
  readonly claimedAt: string;
  readonly refused?: {
    readonly cause: ScriptedWorkflowRefusedCause;
    readonly phase: ScriptedWorkflowRefusalPhase;
    readonly version: number;
  };
  readonly accepted?: {
    readonly receipt: ScriptedWorkflowLaunchReceipt;
    readonly acceptedAt: string;
    readonly version: number;
  };
  readonly unsent?: {
    readonly proof: "answer" | "absent";
    readonly reason: ScriptedWorkflowRefusalReason;
    readonly message?: string;
    readonly version: number;
    readonly occurredAt: string;
  };
  readonly uncertain?: { readonly message: string; readonly version: number };
  readonly output?: {
    readonly value: unknown;
    readonly outsideContent: boolean;
    readonly version: number;
    readonly occurredAt: string;
  };
  readonly ended?: { readonly payload: ScriptedWorkflowTurnEnded; readonly version: number };
  /** An impossible history for this claim. It reads as uncertain, never as any outcome. */
  readonly conflict?: string;
}

export interface ScriptedWorkflowFoldedAttempt {
  readonly command?: Pick<ScriptedWorkflowCommandProgress, "operationId" | "progress"> & {
    readonly bindingDigest: string;
  };
  readonly attempt: number;
  readonly kind: "first" | "retry" | "run-again";
  readonly authorizedVersion: number;
  readonly deadline?: string;
  /** A thread wait's baseline, read when this attempt was armed; every attempt keeps its own. */
  readonly baseline?: ScriptedWorkflowWaitBaseline;
  readonly pullRequestPin?: ScriptedWorkflowPullRequestPin;
  readonly pullRequestObservedAt?: string;
  readonly pullRequestEvidence?: ScriptedWorkflowPullRequestWaitEvidence;
  /** The slot claimed next when no live claim holds it. */
  readonly dueSlot: string;
  readonly claims: ReadonlyArray<ScriptedWorkflowFoldedClaim>;
  readonly settled?: {
    readonly payload: ScriptedWorkflowStepSettled;
    readonly version: number;
    readonly occurredAt: string;
  };
}

export interface ScriptedWorkflowFoldedStep {
  readonly seq: number;
  readonly kind: ScriptedWorkflowStepRequested["kind"];
  readonly form: ScriptedWorkflowStepRequested["form"];
  readonly name: string;
  readonly argsDigest: string;
  readonly request: unknown;
  readonly baseline?: ScriptedWorkflowWaitBaseline;
  readonly requestedVersion: number;
  readonly attempts: ReadonlyArray<ScriptedWorkflowFoldedAttempt>;
}

export interface ScriptedWorkflowFoldedPause {
  readonly payload: ScriptedWorkflowRunPaused;
  /** The version a command's `pausedAt` must name. */
  readonly version: number;
  readonly occurredAt: string;
  readonly scheduled?: {
    readonly at: string;
    readonly cause: "person" | "default";
    readonly version: number;
  };
}

export interface ScriptedWorkflowFoldedRun {
  readonly runId: string;
  readonly started: ScriptedWorkflowRunStarted;
  readonly startedVersion: number;
  readonly startedAt: string;
  readonly version: number;
  readonly admitted: boolean;
  readonly authorizationEpoch: number;
  readonly approvalDigest: string;
  /**
   * What the run is approved with: its own revision, and the snapshot and
   * principal of the latest reauthorization. `run-started` records neither,
   * so before a reauthorization the snapshot is the one its revision was
   * enabled with, which the host reads from that revision. A child run
   * started below its reviewed level carries its own attenuated snapshot.
   */
  readonly approved: {
    readonly revisionId: string;
    readonly snapshot?: ScriptedWorkflowApprovalSnapshot;
    readonly principal?: ScriptedWorkflowPrincipal;
  };
  readonly steps: ReadonlyArray<ScriptedWorkflowFoldedStep>;
  readonly pause?: ScriptedWorkflowFoldedPause;
  /** The latest version at which a pause was answered or authority renewed. */
  readonly lastResumeVersion: number;
  readonly cancel?: { readonly payload: ScriptedWorkflowCancelRequested; readonly version: number };
  readonly ended?: {
    readonly payload: ScriptedWorkflowRunEnded;
    readonly version: number;
    readonly occurredAt: string;
  };
  readonly outsideContent: boolean;
  /**
   * The version of the run's first outside-content mark. A brief is framed by
   * the marks committed before the claim that sent it, so a mark recorded after
   * a send never changes the prompt the host recomputes for that send.
   */
  readonly outsideContentVersion?: number;
  readonly label: Omit<ScriptedWorkflowLabelled, "runId">;
  /** Agent turns this run holds of the tree's count: claims, less those proven never to run. */
  readonly agentTurnsReserved: number;
  /**
   * An impossible history that names no claim of a known step: an event for a
   * step, attempt or claim that does not exist, a step out of order, or a
   * second settlement. The driver acts on such a run only to cancel it.
   */
  readonly conflict?: string;
}

export type ScriptedWorkflowRunStatus = "queued" | "running" | "paused" | "cancelling" | "ended";

export function scriptedWorkflowRunStatus(
  run: ScriptedWorkflowFoldedRun,
): ScriptedWorkflowRunStatus {
  if (run.ended !== undefined) return "ended";
  if (run.cancel !== undefined) return "cancelling";
  if (!run.admitted) return "queued";
  if (run.pause !== undefined) return "paused";
  return "running";
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const claimKey = (seq: number, attempt: number, slot: string, claim: number) =>
  `${seq}:${attempt}:${slot}:${claim}`;

/**
 * Folds a run's committed events, in version order, into its state. Labels
 * and outside-content marks change no state the driver acts on, so a run
 * whose last record is one of them folds to the same decisions as before it.
 * An event a correct writer never appends marks its claim, or the run when it
 * names no known claim, with a conflict rather than throwing: a damaged claim
 * pauses the run as uncertain, and a damaged run admits only Cancel.
 */
export function foldScriptedWorkflowRun(
  events: ReadonlyArray<ScriptedWorkflowRunEvent>,
): ScriptedWorkflowFoldedRun | undefined {
  const first = events[0];
  if (first === undefined || first.name !== "run-started") return undefined;
  const run: Mutable<ScriptedWorkflowFoldedRun> = {
    runId: String(first.payload.runId),
    started: first.payload,
    startedVersion: first.version,
    startedAt: first.occurredAt,
    version: first.version,
    admitted: false,
    authorizationEpoch: first.payload.authorizationEpoch,
    approvalDigest: first.payload.approvalDigest,
    approved: {
      revisionId: String(first.payload.revisionId),
      ...(first.payload.attenuated === undefined
        ? {}
        : { snapshot: first.payload.attenuated.snapshot }),
    },
    steps: [],
    lastResumeVersion: 0,
    outsideContent: first.payload.outsideContent !== undefined,
    ...(first.payload.outsideContent === undefined ? {} : { outsideContentVersion: first.version }),
    label: {},
    agentTurnsReserved: 0,
  };
  const steps: Mutable<ScriptedWorkflowFoldedStep>[] = [];
  const attempts = new Map<string, Mutable<ScriptedWorkflowFoldedAttempt>>();
  const claims = new Map<string, Mutable<ScriptedWorkflowFoldedClaim>>();
  const attemptOf = (seq: number, attempt: number) => attempts.get(`${seq}:${attempt}`);
  const runConflict = (why: string) => {
    run.conflict ??= why;
  };
  const claimOf = (p: { seq: number; attempt: number; slot: string; claim: number }) => {
    const claim = claims.get(claimKey(p.seq, p.attempt, p.slot, p.claim));
    if (claim === undefined) runConflict("an event for a claim that does not exist");
    return claim;
  };
  const conflict = (claim: Mutable<ScriptedWorkflowFoldedClaim>, why: string) => {
    claim.conflict ??= why;
  };
  const markOutsideContent = (version: number) => {
    run.outsideContent = true;
    run.outsideContentVersion ??= version;
  };
  const answerPause = (pausedAt: number | undefined, version: number) => {
    if (run.pause !== undefined && pausedAt === run.pause.version) delete run.pause;
    run.lastResumeVersion = version;
  };
  const openAttempt = (): Mutable<ScriptedWorkflowFoldedAttempt> | undefined => {
    const step = steps.at(-1);
    const attempt = step?.attempts.at(-1);
    return attempt?.settled === undefined
      ? (attempt as Mutable<ScriptedWorkflowFoldedAttempt> | undefined)
      : undefined;
  };

  for (const event of events.slice(1)) {
    run.version = event.version;
    switch (event.name) {
      case "run-started":
        break;
      case "run-admitted":
        run.admitted = true;
        break;
      case "step-requested": {
        const p = event.payload;
        if (p.seq !== steps.length + 1 || p.attempt !== 1) {
          runConflict("a step requested out of order");
          break;
        }
        const attempt: Mutable<ScriptedWorkflowFoldedAttempt> = {
          attempt: p.attempt,
          kind: "first",
          authorizedVersion: event.version,
          dueSlot: "first",
          claims: [],
          ...(p.deadline === undefined ? {} : { deadline: p.deadline }),
          ...(p.baseline === undefined ? {} : { baseline: p.baseline }),
        };
        attempts.set(`${p.seq}:${p.attempt}`, attempt);
        steps.push({
          seq: p.seq,
          kind: p.kind,
          form: p.form,
          name: p.name,
          argsDigest: p.argsDigest,
          request: p.request,
          requestedVersion: event.version,
          attempts: [attempt],
          ...(p.baseline === undefined ? {} : { baseline: p.baseline }),
        });
        break;
      }
      case "pull-request-wait-armed": {
        const { seq, attempt: number, pin } = event.payload;
        const attempt = attemptOf(seq, number);
        if (
          steps[seq - 1]?.kind !== "wait" ||
          attempt === undefined ||
          attempt !== openAttempt() ||
          attempt.settled !== undefined ||
          attempt.pullRequestPin !== undefined
        ) {
          runConflict("a pull request pinned outside an unarmed wait");
          break;
        }
        try {
          decodeScriptedWorkflowPullRequestWaitRequest(steps[seq - 1]?.request);
          attempt.pullRequestPin = pin;
        } catch {
          runConflict("a pull request pinned for another kind of wait");
        }
        break;
      }
      case "pull-request-wait-observed": {
        const { seq, attempt: number, observedAt, evidence, nodeId } = event.payload;
        const attempt = attemptOf(seq, number);
        const pin = attempt?.pullRequestPin;
        if (
          attempt === undefined ||
          attempt !== openAttempt() ||
          pin === undefined ||
          attempt.settled !== undefined ||
          (nodeId !== undefined && pin.nodeId !== undefined && nodeId !== pin.nodeId) ||
          (attempt.pullRequestObservedAt !== undefined &&
            observedAt < attempt.pullRequestObservedAt)
        ) {
          runConflict("an observation outside its pinned pull-request wait");
          break;
        }
        attempt.pullRequestObservedAt = observedAt;
        if (pin.nodeId === undefined && nodeId !== undefined)
          attempt.pullRequestPin = { ...pin, nodeId };
        if (evidence !== undefined) attempt.pullRequestEvidence = evidence;
        break;
      }
      case "attempt-authorized": {
        const p = event.payload;
        answerPause(p.pausedAt, event.version);
        const step = steps.find((candidate) => candidate.seq === p.seq);
        if (step === undefined || p.attempt !== step.attempts.length + 1) {
          runConflict("an attempt authorized out of order");
          break;
        }
        const attempt: Mutable<ScriptedWorkflowFoldedAttempt> = {
          attempt: p.attempt,
          kind: p.kind,
          authorizedVersion: event.version,
          dueSlot: "first",
          claims: [],
          ...(p.deadline === undefined ? {} : { deadline: p.deadline }),
          ...(p.baseline === undefined ? {} : { baseline: p.baseline }),
        };
        attempts.set(`${p.seq}:${p.attempt}`, attempt);
        step.attempts = [...step.attempts, attempt];
        break;
      }
      case "command-progress": {
        const { seq, attempt: number, operationId, progress } = event.payload;
        const attempt = attemptOf(seq, number);
        const prior = attempt?.command;
        const stage = prior?.progress.stage;
        if (
          attempt === undefined ||
          attempt !== openAttempt() ||
          steps.at(-1)?.kind !== "command" ||
          (prior !== undefined && prior.operationId !== operationId)
        ) {
          runConflict("a command record for a different attempt");
          break;
        }
        const allowed =
          prior === undefined
            ? progress.stage === "confirmation" ||
              (progress.stage === "claimed" &&
                (run.started.runLevel === "full-access" || !run.outsideContent))
            : stage === "confirmation"
              ? progress.stage === "answered"
              : prior.progress.stage === "answered"
                ? prior.progress.choice === "Run" &&
                  progress.stage === "claimed" &&
                  progress.bindingDigest === prior.bindingDigest
                : stage === "claimed"
                  ? ["spawned", "unsent", "uncertain"].includes(progress.stage)
                  : stage === "spawned" &&
                    (progress.stage === "ended" || progress.stage === "uncertain");
        const bindingDigest =
          "bindingDigest" in progress ? progress.bindingDigest : prior?.bindingDigest;
        if (!allowed || bindingDigest === undefined) {
          runConflict("a command launch out of order");
          break;
        }
        attempt.command = { operationId, bindingDigest, progress };
        if (progress.stage === "ended" && progress.outsideContent)
          markOutsideContent(event.version);
        break;
      }
      case "launch-claimed": {
        const p = event.payload;
        const attempt = attemptOf(p.seq, p.attempt);
        if (attempt === undefined) {
          runConflict("a claim for an attempt that does not exist");
          break;
        }
        const key = claimKey(p.seq, p.attempt, p.slot, p.claim);
        const existing = claims.get(key);
        if (existing !== undefined) {
          // Later events keep naming the first claim, so it is the one marked.
          conflict(existing, "a claim number used twice");
          break;
        }
        const claim: Mutable<ScriptedWorkflowFoldedClaim> = {
          seq: p.seq,
          attempt: p.attempt,
          slot: p.slot,
          claim: p.claim,
          identity: p.identity,
          claimedVersion: event.version,
          claimedAt: event.occurredAt,
        };
        claims.set(key, claim);
        attempt.claims = [...attempt.claims, claim];
        attempt.dueSlot = p.slot;
        break;
      }
      case "launch-refused": {
        const claim = claimOf(event.payload);
        if (claim === undefined) break;
        const p = event.payload;
        if (claim.refused !== undefined) conflict(claim, "two refusals");
        else if (p.phase !== "preparation" && (claim.accepted || claim.output)) {
          conflict(claim, `a refusal at ${p.phase} after acceptance`);
        } else if (p.phase === "preparation" && claim.unsent !== undefined) {
          conflict(claim, "a refusal in preparation of an unsent claim");
        }
        claim.refused ??= { cause: p.cause, phase: p.phase, version: event.version };
        break;
      }
      case "launch-accepted": {
        const claim = claimOf(event.payload);
        if (claim === undefined) break;
        if (claim.accepted !== undefined) conflict(claim, "two acceptances");
        if (claim.refused !== undefined && claim.refused.phase !== "preparation") {
          conflict(claim, `an acceptance after a refusal at ${claim.refused.phase}`);
        }
        if (claim.unsent !== undefined) conflict(claim, "an acceptance of an unsent claim");
        claim.accepted ??= {
          receipt: event.payload.receipt,
          acceptedAt: event.payload.acceptedAt,
          version: event.version,
        };
        break;
      }
      case "launch-unsent": {
        const claim = claimOf(event.payload);
        if (claim === undefined) break;
        const p = event.payload;
        if (claim.accepted || claim.output || claim.refused?.phase === "preparation") {
          conflict(claim, "an unsent record for an accepted claim");
        }
        if (claim.unsent !== undefined) conflict(claim, "two unsent records");
        claim.unsent ??= {
          proof: p.proof,
          reason: p.reason,
          version: event.version,
          occurredAt: event.occurredAt,
          ...(p.message === undefined ? {} : { message: p.message }),
        };
        break;
      }
      case "launch-uncertain": {
        const claim = claimOf(event.payload);
        if (claim === undefined) break;
        if (claim.unsent !== undefined) conflict(claim, "an uncertain record for an unsent claim");
        claim.uncertain ??= { message: event.payload.message, version: event.version };
        break;
      }
      case "output-accepted": {
        const claim = claimOf(event.payload);
        if (claim === undefined) break;
        if (
          claim.unsent !== undefined ||
          (claim.refused !== undefined && claim.refused.phase !== "preparation")
        ) {
          conflict(claim, "output from a claim that never ran");
        }
        claim.output ??= {
          value: event.payload.value,
          outsideContent: event.payload.outsideContent,
          version: event.version,
          occurredAt: event.occurredAt,
        };
        if (event.payload.outsideContent) markOutsideContent(event.version);
        break;
      }
      case "turn-ended": {
        const claim = claimOf(event.payload);
        if (claim === undefined) break;
        if (claim.ended !== undefined) conflict(claim, "two turn ends");
        if (!claim.accepted && !claim.output && claim.refused?.phase !== "preparation") {
          conflict(claim, "a turn end with no acceptance");
        }
        if (event.payload.outcome === "refused" && claim.output !== undefined) {
          conflict(claim, "a turn refused before its provider request that submitted output");
        }
        claim.ended ??= { payload: event.payload, version: event.version };
        break;
      }
      case "step-settled": {
        const attempt = attemptOf(event.payload.seq, event.payload.attempt);
        if (attempt === undefined || attempt.settled !== undefined) {
          runConflict(attempt === undefined ? "a settlement of no attempt" : "two settlements");
          break;
        }
        attempt.settled = {
          payload: event.payload,
          version: event.version,
          occurredAt: event.occurredAt,
        };
        break;
      }
      case "outside-content":
        markOutsideContent(event.version);
        break;
      case "labelled": {
        const { runId: _runId, ...label } = event.payload;
        run.label = { ...run.label, ...label };
        break;
      }
      case "paused": {
        run.pause = {
          payload: event.payload,
          version: event.version,
          occurredAt: event.occurredAt,
        };
        const p = event.payload;
        if (p.seq !== undefined && p.attempt !== undefined && p.slot !== undefined) {
          const attempt = attemptOf(p.seq, p.attempt);
          if (attempt !== undefined) attempt.dueSlot = p.slot;
        }
        break;
      }
      case "continue-scheduled":
        if (run.pause !== undefined && run.pause.version === event.payload.pausedAt) {
          run.pause = {
            ...run.pause,
            scheduled: { at: event.payload.at, cause: event.payload.cause, version: event.version },
          };
        }
        break;
      case "continued": {
        const p = event.payload;
        answerPause(p.pausedAt, event.version);
        const attempt =
          p.seq !== undefined && p.attempt !== undefined
            ? attemptOf(p.seq, p.attempt)
            : openAttempt();
        if (attempt !== undefined) {
          if (p.slot !== undefined) attempt.dueSlot = p.slot;
          if (p.deadline !== undefined) attempt.deadline = p.deadline;
        }
        break;
      }
      case "reauthorized": {
        const p = event.payload;
        answerPause("pausedAt" in p.answers ? p.answers.pausedAt : undefined, event.version);
        run.authorizationEpoch = p.authorizationEpoch;
        run.approvalDigest = p.approvalDigest;
        run.approved = {
          revisionId: String(p.revisionId),
          snapshot: p.snapshot,
          principal: p.principal,
        };
        const attempt = openAttempt();
        if (attempt !== undefined && p.deadline !== undefined) attempt.deadline = p.deadline;
        break;
      }
      case "cancel-requested":
        run.cancel ??= { payload: event.payload, version: event.version };
        break;
      case "run-ended":
        run.ended ??= {
          payload: event.payload,
          version: event.version,
          occurredAt: event.occurredAt,
        };
        delete run.pause;
        break;
    }
  }
  run.steps = steps;
  // A claim proven never to run gives its turn back; a damaged one keeps it, since it may have run.
  for (const claim of claims.values()) {
    if (claim.identity.mode === "child") continue;
    const neverRan =
      claim.conflict === undefined &&
      (claim.unsent !== undefined || claim.ended?.payload.outcome === "refused");
    if (!neverRan) run.agentTurnsReserved += 1;
  }
  return run;
}

/** The step whose current attempt has not settled, if any. Steps run one at a time. */
export function openScriptedWorkflowStep(
  run: ScriptedWorkflowFoldedRun,
):
  | { readonly step: ScriptedWorkflowFoldedStep; readonly attempt: ScriptedWorkflowFoldedAttempt }
  | undefined {
  const step = run.steps.at(-1);
  const attempt = step?.attempts.at(-1);
  if (step === undefined || attempt === undefined || attempt.settled !== undefined)
    return undefined;
  return { step, attempt };
}

// ---------------------------------------------------------------------------
// Launch evidence

export type ScriptedWorkflowClaimEvidence =
  /** Claimed; nothing recorded yet. A lookup decides, once no send is in flight. */
  | { readonly kind: "none" }
  /** The fence refused at admission; the receiver's record is not read yet. */
  | { readonly kind: "refused-at-admission"; readonly cause: ScriptedWorkflowRefusedCause }
  | {
      readonly kind: "unsent";
      readonly reason: ScriptedWorkflowRefusalReason;
      readonly version: number;
      readonly occurredAt: string;
    }
  | {
      readonly kind: "accepted";
      /** `launch-accepted` is on the journal; when false, recovery appends it now. */
      readonly acceptanceRecorded: boolean;
      /** The fence withdrew the accepted turn in preparation, before any provider request. */
      readonly withdrawnBecause?: ScriptedWorkflowRefusedCause;
      readonly ended?: ScriptedWorkflowTurnEnded;
    }
  | { readonly kind: "uncertain"; readonly recorded: boolean; readonly message: string };

/**
 * Classifies a claim. An identity conflict is found before any other match,
 * so an impossible history never reads as accepted or unsent.
 */
export function classifyScriptedWorkflowClaim(
  claim: ScriptedWorkflowFoldedClaim,
): ScriptedWorkflowClaimEvidence {
  if (claim.uncertain !== undefined) {
    return { kind: "uncertain", recorded: true, message: claim.uncertain.message };
  }
  if (claim.conflict !== undefined) {
    return {
      kind: "uncertain",
      recorded: false,
      message: `Impossible launch history: ${claim.conflict}.`,
    };
  }
  const withdrawn = claim.refused?.phase === "preparation" ? claim.refused.cause : undefined;
  if (claim.accepted !== undefined || claim.output !== undefined || withdrawn !== undefined) {
    return {
      kind: "accepted",
      acceptanceRecorded: claim.accepted !== undefined,
      ...(withdrawn === undefined ? {} : { withdrawnBecause: withdrawn }),
      ...(claim.ended === undefined ? {} : { ended: claim.ended.payload }),
    };
  }
  if (claim.unsent !== undefined) {
    return {
      kind: "unsent",
      reason: claim.unsent.reason,
      version: claim.unsent.version,
      occurredAt: claim.unsent.occurredAt,
    };
  }
  if (claim.refused !== undefined)
    return { kind: "refused-at-admission", cause: claim.refused.cause };
  return { kind: "none" };
}

/**
 * A drain obligation: a claim whose turn may still run. It keeps its output
 * hold and is observed until its end is recorded or it is proven unsent,
 * whichever attempt or step is current.
 */
export function isScriptedWorkflowDrainObligation(claim: ScriptedWorkflowFoldedClaim): boolean {
  const evidence = classifyScriptedWorkflowClaim(claim);
  switch (evidence.kind) {
    case "none":
    case "refused-at-admission":
      return true;
    case "accepted":
      return evidence.ended === undefined;
    case "uncertain":
    case "unsent":
      return false;
  }
}

/** The receiving service's own record of how a turn ended, as an adapter reads it. */
export type ScriptedWorkflowReceiverTurnEnd =
  | { readonly kind: "withdrawn"; readonly endedAt: UtcTimestamp }
  | { readonly kind: "stopped"; readonly endedAt: UtcTimestamp }
  | {
      readonly kind: "usage-limited";
      readonly endedAt: UtcTimestamp;
      readonly resetAt?: UtcTimestamp;
      readonly resetValid: boolean;
    }
  | { readonly kind: "completed"; readonly endedAt: UtcTimestamp }
  | { readonly kind: "failed"; readonly endedAt: UtcTimestamp }
  | { readonly kind: "restart-interrupted"; readonly endedAt: UtcTimestamp };

/**
 * The `turn-ended` outcome for a claim. A claim the fence withdrew in
 * preparation reads `refused` whatever the receiver recorded after it,
 * because no provider request follows that refusal: a crash before Work wrote
 * its failure, which Work's restart settlement records as interrupted, is
 * still `refused`. A withdrawal the fence could not record reads `refused`
 * with no cause, whose refusal-map row claims again.
 */
export function scriptedWorkflowTurnEndOutcome(
  claim: ScriptedWorkflowFoldedClaim,
  end: ScriptedWorkflowReceiverTurnEnd,
): Omit<ScriptedWorkflowTurnEnded, "runId" | "seq" | "attempt" | "slot" | "claim"> {
  if (claim.refused?.phase === "preparation") {
    return { outcome: "refused", refusedBecause: claim.refused.cause, endedAt: end.endedAt };
  }
  switch (end.kind) {
    case "withdrawn":
      return { outcome: "refused", endedAt: end.endedAt };
    case "stopped":
      return { outcome: "stopped", endedAt: end.endedAt };
    case "usage-limited":
      return {
        outcome: "usage-limited",
        endedAt: end.endedAt,
        resetValid: end.resetValid,
        ...(end.resetAt === undefined ? {} : { resetAt: end.resetAt }),
      };
    case "completed":
      return { outcome: "completed", endedAt: end.endedAt };
    case "failed":
      return { outcome: "failed", endedAt: end.endedAt };
    case "restart-interrupted":
      return { outcome: "cut-off", endedAt: end.endedAt };
  }
}

// ---------------------------------------------------------------------------
// The fence and the refusal map

/**
 * Revoked by age: the definition is gone, or the run's epoch is older than
 * the definition's. Disable raises the epoch and Enable keeps it, so a run
 * stays Revoked across a re-Enable until its Reauthorize takes the current
 * epoch, and a disabled definition's run that was reauthorized is not revoked.
 */
export function isScriptedWorkflowRevoked(
  runEpoch: number,
  definitionEpoch: number | undefined,
): boolean {
  return definitionEpoch === undefined || runEpoch < definitionEpoch;
}

export interface ScriptedWorkflowFenceFacts {
  /** The run or an ancestor has ended or has `cancel-requested`. */
  readonly cancelledOrEnded: boolean;
  readonly currentClaim: boolean;
  /** Only for a continuation claim. */
  readonly predecessorHolds?: boolean;
  readonly deadlinePassed: boolean;
  readonly epochCurrent: boolean;
  readonly switchedOn: boolean;
  readonly erasing: boolean;
  /** Only for a run marked as holding outside content. */
  readonly ingestionRecorded?: boolean;
  readonly planMode: boolean;
  readonly threadChanged: boolean;
  readonly authorityHolds: boolean;
}

/** The first condition that fails, in the fence's fixed order; undefined when the claim is current. */
export function firstScriptedWorkflowFenceCause(
  facts: ScriptedWorkflowFenceFacts,
): ScriptedWorkflowFenceCause | undefined {
  const failed: Readonly<Record<ScriptedWorkflowFenceCause, boolean>> = {
    cancelled: facts.cancelledOrEnded,
    superseded: !facts.currentClaim,
    "continuation-superseded": facts.predecessorHolds === false,
    expired: facts.deadlinePassed,
    revoked: !facts.epochCurrent,
    suspended: !facts.switchedOn,
    erasing: facts.erasing,
    ingestion: facts.ingestionRecorded === false,
    "plan-mode": facts.planMode,
    "thread-changed": facts.threadChanged,
    authority: !facts.authorityHolds,
  };
  return SCRIPTED_WORKFLOW_FENCE_CAUSES.find((cause) => failed[cause]);
}

/**
 * The continuation's predecessor rule. Call the stopped turn A and the
 * continuation's own turn B. Before the receiver accepts B, A must still be
 * the thread's latest turn; after it accepted B, the turns after A must be
 * exactly B. Throughout, the thread is not Done and keeps A's provider
 * instance and account.
 */
export function scriptedWorkflowPredecessorHolds(input: {
  readonly phase: "before-acceptance" | "after-acceptance";
  readonly turnsAfterStopped: ReadonlyArray<string>;
  readonly continuationTurnId: string;
  readonly threadDone: boolean;
  readonly sameProviderAndAccount: boolean;
}): boolean {
  if (input.threadDone || !input.sameProviderAndAccount) return false;
  if (input.phase === "before-acceptance") return input.turnsAfterStopped.length === 0;
  return (
    input.turnsAfterStopped.length === 1 && input.turnsAfterStopped[0] === input.continuationTurnId
  );
}

/** What a receiving service, the spend ceiling, the output hold or a lookup answered. */
export const SCRIPTED_WORKFLOW_RECEIVER_ANSWERS = [
  "draining",
  "unauthorized",
  "thread-done",
  "plan-mode",
  "thread-busy",
  "output-busy",
  "spend-refused",
  "harness-paused",
  "unattended-refused",
  "cannot-resume",
  "stopped",
  "ingestion-unrecorded",
  "predecessor-failed",
  "nothing-journaled",
  "other-refusal",
] as const;
export type ScriptedWorkflowReceiverAnswer = (typeof SCRIPTED_WORKFLOW_RECEIVER_ANSWERS)[number];

export type ScriptedWorkflowRefusalSource =
  | { readonly from: "fence"; readonly cause: ScriptedWorkflowRefusedCause }
  | { readonly from: "receiver"; readonly answer: ScriptedWorkflowReceiverAnswer };

/** Every refusal has exactly one reason. */
export function scriptedWorkflowRefusalReason(
  source: ScriptedWorkflowRefusalSource,
): ScriptedWorkflowRefusalReason {
  if (source.from === "fence") {
    switch (source.cause) {
      case "cancelled":
      case "erasing":
        return "cancelled";
      case "ingestion":
        return "ingestion-unrecorded";
      default:
        return source.cause;
    }
  }
  switch (source.answer) {
    case "draining":
      return "capacity";
    case "unauthorized":
      return "authority";
    case "thread-done":
      return "thread-changed";
    case "spend-refused":
      return "spend-ceiling";
    case "predecessor-failed":
      return "continuation-superseded";
    case "nothing-journaled":
      return "unknown";
    case "other-refusal":
      return "turn-refused";
    default:
      return source.answer;
  }
}

export const SCRIPTED_WORKFLOW_RETRY_DELAY_MS = 30_000;

export type ScriptedWorkflowRefusalAction =
  | { readonly action: "finish-cancel" }
  | { readonly action: "nothing" }
  | { readonly action: "settle-timed-out" }
  | { readonly action: "pause"; readonly reason: ScriptedWorkflowPauseReason }
  | { readonly action: "fail-step"; readonly failure: "unattended-refused" | "stopped" }
  | {
      readonly action: "claim-again";
      /**
       * `now`; `after-delay` (from the unsent record's time); `thread-idle`
       * (when that turn's end is recorded, re-checked every 30 seconds);
       * `authorized` (after Reauthorize); `switched-on`.
       */
      readonly when: "now" | "after-delay" | "thread-idle" | "authorized" | "switched-on";
      readonly delayMs?: number;
      /** An idle thread whose expectation another writer still holds fails the step `output-busy`. */
      readonly failsIfHeldElsewhere?: true;
    };

/** The next action for each refusal reason: one per reason. */
export const SCRIPTED_WORKFLOW_REFUSAL_ACTIONS: Readonly<
  Record<ScriptedWorkflowRefusalReason, ScriptedWorkflowRefusalAction>
> = {
  cancelled: { action: "finish-cancel" },
  superseded: { action: "nothing" },
  "continuation-superseded": { action: "pause", reason: "continuation-superseded" },
  expired: { action: "settle-timed-out" },
  revoked: { action: "claim-again", when: "authorized" },
  suspended: { action: "claim-again", when: "switched-on" },
  "ingestion-unrecorded": {
    action: "claim-again",
    when: "after-delay",
    delayMs: SCRIPTED_WORKFLOW_RETRY_DELAY_MS,
  },
  "plan-mode": { action: "pause", reason: "plan-mode" },
  "thread-changed": { action: "pause", reason: "thread-changed" },
  authority: { action: "pause", reason: "authority-changed" },
  capacity: {
    action: "claim-again",
    when: "after-delay",
    delayMs: SCRIPTED_WORKFLOW_RETRY_DELAY_MS,
  },
  "thread-busy": {
    action: "claim-again",
    when: "thread-idle",
    delayMs: SCRIPTED_WORKFLOW_RETRY_DELAY_MS,
  },
  "output-busy": {
    action: "claim-again",
    when: "thread-idle",
    delayMs: SCRIPTED_WORKFLOW_RETRY_DELAY_MS,
    failsIfHeldElsewhere: true,
  },
  "spend-ceiling": { action: "pause", reason: "spend-ceiling" },
  "harness-paused": { action: "pause", reason: "harness-paused" },
  "unattended-refused": { action: "fail-step", failure: "unattended-refused" },
  // A person's Stop before the turn ran: the step fails, and nothing claims it again.
  stopped: { action: "fail-step", failure: "stopped" },
  "cannot-resume": { action: "pause", reason: "cut-off" },
  unknown: { action: "claim-again", when: "now" },
  "turn-refused": { action: "pause", reason: "turn-refused" },
};

// ---------------------------------------------------------------------------
// Settlement and the time rule

/** A record at or before the deadline wins; one after it loses. No deadline never passes. */
export function isScriptedWorkflowAtOrBefore(
  recordedAt: string,
  deadline: string | undefined,
): boolean {
  return deadline === undefined || Date.parse(recordedAt) <= Date.parse(deadline);
}

export function hasScriptedWorkflowDeadlinePassed(
  now: string,
  deadline: string | undefined,
): boolean {
  return deadline !== undefined && Date.parse(now) > Date.parse(deadline);
}

export interface ScriptedWorkflowAgentSettlementInput {
  /** `cancel-requested` on the run or an ancestor. */
  readonly cancelRequested: boolean;
  readonly now: string;
  readonly deadline?: string;
  /** The attempt's accepted output, with its `occurredAt`. */
  readonly output?: { readonly occurredAt: string };
  /** The attempt's last accepted claim's recorded end; absent when no turn was accepted. */
  readonly lastTurn?: Pick<
    ScriptedWorkflowTurnEnded,
    "outcome" | "endedAt" | "refusedBecause" | "resetAt" | "resetValid"
  >;
  readonly hasSchema: boolean;
  readonly corrections: number;
  readonly correctionsUsed: number;
  readonly resumeAtResetByDefault: boolean;
}

export type ScriptedWorkflowAgentSettlement =
  | { readonly decision: "settle"; readonly outcome: "cancelled" }
  | { readonly decision: "settle"; readonly outcome: "done"; readonly from: "output" | "reply" }
  | { readonly decision: "settle"; readonly outcome: "timed-out" }
  | {
      readonly decision: "settle";
      readonly outcome: "failed";
      readonly failure: "no-output" | "failed" | "stopped";
    }
  | { readonly decision: "claim-correction"; readonly slot: string }
  | { readonly decision: "pause"; readonly reason: "cut-off" }
  | {
      readonly decision: "pause";
      readonly reason: "usage-limited";
      readonly scheduleContinueAt?: string;
    }
  /** The last accepted turn was withdrawn before its provider request: it reads as an unsent claim. */
  | { readonly decision: "refused"; readonly reason: ScriptedWorkflowRefusalReason }
  /** No turn was accepted and the deadline has not passed: the latest claim's refusal decides. */
  | { readonly decision: "no-turn" };

/**
 * Settles an agent step once every claim of its attempt has evidence and no
 * accepted turn of it runs. Cancel first, then accepted output, then the
 * deadline, then the last accepted turn's outcome, each by the time rule, so
 * a turn that ended before the deadline still decides after a later restart.
 */
export function settleScriptedWorkflowAgentStep(
  input: ScriptedWorkflowAgentSettlementInput,
): ScriptedWorkflowAgentSettlement {
  if (input.cancelRequested) return { decision: "settle", outcome: "cancelled" };
  if (
    input.output !== undefined &&
    isScriptedWorkflowAtOrBefore(input.output.occurredAt, input.deadline)
  ) {
    return { decision: "settle", outcome: "done", from: "output" };
  }
  const turn = input.lastTurn;
  const ranTurn = turn !== undefined && turn.outcome !== "refused";
  const passed = hasScriptedWorkflowDeadlinePassed(input.now, input.deadline);
  if (passed && !(ranTurn && isScriptedWorkflowAtOrBefore(turn.endedAt, input.deadline))) {
    return { decision: "settle", outcome: "timed-out" };
  }
  if (turn === undefined) return { decision: "no-turn" };
  switch (turn.outcome) {
    case "refused":
      return {
        decision: "refused",
        reason:
          turn.refusedBecause === undefined
            ? "unknown"
            : scriptedWorkflowRefusalReason({ from: "fence", cause: turn.refusedBecause }),
      };
    case "completed":
      if (!input.hasSchema) return { decision: "settle", outcome: "done", from: "reply" };
      if (input.correctionsUsed >= input.corrections) {
        return { decision: "settle", outcome: "failed", failure: "no-output" };
      }
      // The fence refuses a correction claimed after the deadline as `expired`.
      if (passed) return { decision: "settle", outcome: "timed-out" };
      return { decision: "claim-correction", slot: `correction-${input.correctionsUsed + 1}` };
    case "failed":
      return { decision: "settle", outcome: "failed", failure: "failed" };
    case "stopped":
      return { decision: "settle", outcome: "failed", failure: "stopped" };
    case "cut-off":
      return { decision: "pause", reason: "cut-off" };
    case "usage-limited":
      return turn.resetValid === true && turn.resetAt !== undefined && input.resumeAtResetByDefault
        ? { decision: "pause", reason: "usage-limited", scheduleContinueAt: turn.resetAt }
        : { decision: "pause", reason: "usage-limited" };
  }
}

/** Slots of one kind whose accepted turn ran: `n` of the next slot of that kind is this plus one. */
export function consumedScriptedWorkflowSlots(
  attempt: ScriptedWorkflowFoldedAttempt,
  kind: "correction" | "continuation",
): number {
  const consumed = new Set<string>();
  for (const claim of attempt.claims) {
    if (!claim.slot.startsWith(`${kind}-`)) continue;
    const evidence = classifyScriptedWorkflowClaim(claim);
    if (evidence.kind !== "accepted" || evidence.withdrawnBecause !== undefined) continue;
    if (evidence.ended?.outcome === "refused") continue;
    consumed.add(claim.slot);
  }
  return consumed.size;
}

/** The outcome a `turn-ended` reads as, for the last claim that ran a turn. */
export function lastScriptedWorkflowTurn(
  attempt: ScriptedWorkflowFoldedAttempt,
): ScriptedWorkflowTurnEnded | undefined {
  for (let index = attempt.claims.length - 1; index >= 0; index -= 1) {
    const claim = attempt.claims[index];
    if (claim === undefined) continue;
    const evidence = classifyScriptedWorkflowClaim(claim);
    if (evidence.kind === "accepted") return evidence.ended;
    if (evidence.kind === "uncertain") return undefined;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Pauses, buttons and commands

export type ScriptedWorkflowButton = (typeof SCRIPTED_WORKFLOW_BUTTONS)[number];

/**
 * A pause's buttons. Continue is `run-continued { continuation-turn }` for a
 * cut-off or usage-limited turn, and `run-continued { resume }` otherwise.
 */
export function scriptedWorkflowPauseButtons(
  reason: ScriptedWorkflowPauseReason,
  context: {
    readonly validReset?: boolean;
    readonly limitAtMaximum?: boolean;
    /** The step's ref names a thread that is permanently gone, so a retry could never succeed. */
    readonly refErased?: boolean;
    /** The run's own epoch is current; an ancestor's is not, and only the ancestor's Reauthorize lifts that. */
    readonly revokedThroughAncestorOnly?: boolean;
  } = {},
): ReadonlyArray<ScriptedWorkflowButton> {
  switch (reason) {
    case "step-failed":
      return context.refErased === true ? ["cancel"] : ["retry", "cancel"];
    case "continuation-superseded":
      return ["retry", "cancel"];
    case "unknown-outcome":
      return ["run-again", "cancel"];
    case "cut-off":
    case "turn-refused":
    case "checkout-pending":
      return ["continue", "retry", "cancel"];
    case "usage-limited":
      return context.validReset === true
        ? ["continue", "continue-at-reset", "retry", "cancel"]
        : ["continue", "retry", "cancel"];
    case "diverged":
      return ["cancel"];
    case "authority-changed":
      return ["continue", "reauthorize", "cancel"];
    case "limit":
      // Continue only helps once the setting is raised, which is impossible at its maximum.
      return context.limitAtMaximum === true ? ["cancel"] : ["continue", "cancel"];
    case "thread-changed":
    case "plan-mode":
    case "spend-ceiling":
    case "harness-paused":
    case "worker-failed":
      return ["continue", "cancel"];
  }
}

/**
 * Which limit a `limit` pause stopped at. The agent-turn limit pauses an
 * agent claim, so its pause names the claim's slot; the step limit pauses a
 * call before any step exists and names none.
 */
export function scriptedWorkflowLimitOfPause(
  pause: Pick<ScriptedWorkflowRunPaused, "slot">,
): "steps" | "agent-turns" {
  return pause.slot === undefined ? "steps" : "agent-turns";
}

export function isScriptedWorkflowContinuationPause(reason: ScriptedWorkflowPauseReason): boolean {
  return reason === "cut-off" || reason === "usage-limited";
}

export type ScriptedWorkflowOverlay = "none" | "revoked" | "suspended";

/**
 * The commands a run admits. Revoked and Suspended are states over the run,
 * not pauses: a pause underneath keeps its reason and its frozen time. A
 * Revoked run admits Reauthorize and Cancel. A Suspended run, with Workflows
 * off, admits Cancel and the commands that answer its pause: answering one
 * only journals, and the run starts nothing until the switch is on. Cancel is
 * admitted on every run that has not ended.
 */
export function scriptedWorkflowCommandsAdmitted(
  run: ScriptedWorkflowFoldedRun,
  overlay: ScriptedWorkflowOverlay,
  context: {
    readonly validReset?: boolean;
    readonly limitAtMaximum?: boolean;
    readonly refErased?: boolean;
    /** The run's own epoch is current; an ancestor's is not, and only reauthorizing the ancestor lifts that. */
    readonly revokedThroughAncestorOnly?: boolean;
  } = {},
): ReadonlyArray<ScriptedWorkflowButton> {
  if (run.ended !== undefined) return [];
  // A cancel in progress or a damaged history admits nothing that could start work again.
  if (run.cancel !== undefined || run.conflict !== undefined) return ["cancel"];
  if (overlay === "revoked") {
    return context.revokedThroughAncestorOnly === true ? ["cancel"] : ["reauthorize", "cancel"];
  }
  if (run.pause === undefined) return ["cancel"];
  const buttons = scriptedWorkflowPauseButtons(run.pause.payload.reason, context);
  return buttons.includes("cancel") ? buttons : [...buttons, "cancel"];
}

// ---------------------------------------------------------------------------
// Replay

export type ScriptedWorkflowDivergence =
  | "step-changed"
  | "form-changed"
  | "args-changed"
  | "finished-early"
  | "declaration-changed";

export type ScriptedWorkflowCallAnswer =
  | { readonly answer: "recorded"; readonly seq: number; readonly result: unknown }
  | { readonly answer: "run-callback"; readonly seq: number; readonly attempt: number }
  | { readonly answer: "open"; readonly seq: number }
  | { readonly answer: "new"; readonly seq: number }
  | {
      readonly answer: "diverged";
      readonly seq: number;
      readonly divergence: ScriptedWorkflowDivergence;
    }
  /** `seq` is not the next expected number: a protocol break. */
  | { readonly answer: "out-of-order"; readonly seq: number };

/**
 * Compares a call with the journaled step at its `seq`. A replayed call
 * always matches the latest attempt of its `seq`; any difference in kind,
 * name, form or arguments (a thread ref included) is a divergence.
 */
export function answerScriptedWorkflowCall(
  run: ScriptedWorkflowFoldedRun,
  call: ScriptedWorkflowCall,
  expectedSeq: number,
  /** A `start` step's child's own end, read by the caller from the child's journal. */
  childEnded?: ScriptedWorkflowRunEnded,
): ScriptedWorkflowCallAnswer {
  if (call.seq !== expectedSeq) return { answer: "out-of-order", seq: call.seq };
  const step = run.steps[call.seq - 1];
  if (step === undefined) return { answer: "new", seq: call.seq };
  if (step.kind !== call.kind || step.name !== call.name) {
    return { answer: "diverged", seq: call.seq, divergence: "step-changed" };
  }
  if (step.form !== call.form)
    return { answer: "diverged", seq: call.seq, divergence: "form-changed" };
  if (step.argsDigest !== call.argsDigest) {
    return { answer: "diverged", seq: call.seq, divergence: "args-changed" };
  }
  const attempt = step.attempts.at(-1);
  if (attempt?.settled !== undefined) {
    return {
      answer: "recorded",
      seq: call.seq,
      result: scriptedWorkflowRecordedResult(run, step, childEnded),
    };
  }
  if (step.kind === "step") {
    return { answer: "run-callback", seq: call.seq, attempt: attempt?.attempt ?? 1 };
  }
  return { answer: "open", seq: call.seq };
}

export type ScriptedWorkflowNewCallCheck =
  | { readonly status: "allowed" }
  | {
      readonly status: "refused";
      readonly failure: ScriptedWorkflowRunFailureKind;
      readonly message: string;
    }
  | { readonly status: "limit" };

/**
 * Checks a new call before its step is journaled: its name is valid and not
 * used by another step of this run, and the run is under its step limit.
 */
export function checkScriptedWorkflowNewCall(
  run: ScriptedWorkflowFoldedRun,
  call: ScriptedWorkflowCall,
  stepsPerRunLimit: number,
): ScriptedWorkflowNewCallCheck {
  if (!isScriptedWorkflowStepName(call.name)) {
    return {
      status: "refused",
      failure: "invalid-arguments",
      message: `Step name "${call.name.slice(0, 128)}" is not allowed. Use letters, numbers, dots, colons, dashes or underscores, no spaces, and start with a letter or a number. It may be at most 128 characters long.`,
    };
  }
  if (run.steps.some((step) => step.name === call.name)) {
    return {
      status: "refused",
      failure: "invalid-arguments",
      message: `Step name "${call.name}" is used twice in this run.`,
    };
  }
  if (run.steps.length >= stepsPerRunLimit) return { status: "limit" };
  return { status: "allowed" };
}

/** A worker's `finished`: an open host call is `unsettled-step`, an unreplayed step a divergence. */
export function judgeScriptedWorkflowFinish(input: {
  readonly journaledSteps: number;
  readonly replayedThrough: number;
  readonly openHostCall: boolean;
}):
  | { readonly status: "finished" }
  | { readonly status: "unsettled-step" }
  | { readonly status: "diverged" } {
  if (input.openHostCall) return { status: "unsettled-step" };
  if (input.replayedThrough < input.journaledSteps) return { status: "diverged" };
  return { status: "finished" };
}

export type ScriptedWorkflowIdleJudgement =
  | { readonly status: "ignored" }
  | { readonly status: "park" }
  | { readonly status: "stalled"; readonly seq?: number };

/**
 * The worker reports `idle` when its script still runs, nothing of its own
 * is in flight and its microtasks have drained. The host decides from its
 * own state: an open host call parks the activation; a pending callback, or
 * nothing open, can never settle. An idle older than the host's latest
 * answer is ignored, so it never overtakes a reply in transit.
 */
export function judgeScriptedWorkflowIdle(input: {
  readonly answered: number;
  readonly latestHostAnswer: number;
  readonly openHostCallSeq?: number;
  readonly pendingCallbackSeq?: number;
}): ScriptedWorkflowIdleJudgement {
  if (input.answered < input.latestHostAnswer) return { status: "ignored" };
  if (input.openHostCallSeq !== undefined) return { status: "park" };
  if (input.pendingCallbackSeq !== undefined)
    return { status: "stalled", seq: input.pendingCallbackSeq };
  return { status: "stalled" };
}

/**
 * Whether a ref names an agent step of this run whose attempt settled done.
 * A ref is issued from the committed step result, never from the link, so
 * it stays issued after the link is erased.
 */
export function isScriptedWorkflowRefIssued(
  run: ScriptedWorkflowFoldedRun,
  ref: ScriptedWorkflowThreadRef,
): boolean {
  const parts = readScriptedWorkflowThreadRef(ref);
  if (parts.runId !== run.runId) return false;
  const step = run.steps[parts.seq - 1];
  if (step === undefined || step.kind !== "agent") return false;
  const attempt = step.attempts.find((candidate) => candidate.attempt === parts.attempt);
  return attempt?.settled?.payload.outcome === "done";
}

/**
 * The value the script receives for a settled step, built from the journal
 * alone. A `start` step's result is the child's own end, which the caller
 * reads from the child's journal and passes in.
 */
export function scriptedWorkflowRecordedResult(
  run: ScriptedWorkflowFoldedRun,
  step: ScriptedWorkflowFoldedStep,
  childEnded?: ScriptedWorkflowRunEnded,
): unknown {
  const attempt = step.attempts.at(-1);
  const settled = attempt?.settled?.payload;
  if (attempt === undefined || settled === undefined) return null;
  if (settled.outcome === "timed-out" && (step.kind === "ask" || step.kind === "wait")) {
    // A question or wait that ran out of time is an ordinary answer, not a failure.
    return step.form === "try" ? { ok: true, value: null } : null;
  }
  if (settled.outcome !== "done") {
    return {
      ok: false,
      outcome: settled.failure ?? (settled.outcome === "timed-out" ? "timed-out" : "failed"),
      reason: settled.reason ?? "",
    };
  }
  const value = doneValue(run, step, attempt, settled, childEnded);
  return step.form === "try" ? { ok: true, value } : value;
}

function doneValue(
  run: ScriptedWorkflowFoldedRun,
  step: ScriptedWorkflowFoldedStep,
  attempt: ScriptedWorkflowFoldedAttempt,
  settled: ScriptedWorkflowStepSettled,
  childEnded: ScriptedWorkflowRunEnded | undefined,
): unknown {
  switch (step.kind) {
    case "command":
    case "step":
      return settled.value ?? null;
    case "sleep":
      return null;
    case "agent": {
      const output = attempt.claims.find((claim) => claim.output !== undefined)?.output;
      const reply = settled.reply ?? "";
      return {
        value: output !== undefined ? output.value : reply,
        reply,
        thread: scriptedWorkflowThreadRef(run.runId, step.seq, attempt.attempt),
        truncated: settled.truncated === true,
      };
    }
    case "ask":
      return settled.answer === undefined
        ? null
        : {
            choice: settled.answer.choice,
            answeredAt: settled.answer.answeredAt,
            ...(settled.answer.reason === undefined ? {} : { reason: settled.answer.reason }),
          };
    case "wait":
      if (attempt.pullRequestPin !== undefined) return settled.value ?? null;
      if (settled.signal !== undefined) return { value: settled.value ?? null };
      if (settled.finishedAt !== undefined) return { finishedAt: settled.finishedAt };
      return null;
    case "start":
      if (childEnded === undefined) return null;
      return childEnded.outcome === "completed"
        ? { outcome: "completed", value: childEnded.value ?? null }
        : { outcome: childEnded.outcome, reason: childEnded.reason ?? "" };
  }
}

// ---------------------------------------------------------------------------
// Waits

/** The id a signal names: a wait is open for one attempt of one step, never a later one. */
export function scriptedWorkflowWaitId(seq: number, attempt: number): string {
  return `${String(seq)}:${String(attempt)}`;
}

/** What the host reads of the thread a thread wait watches, now. */
export type ScriptedWorkflowThreadWaitFacts =
  | {
      readonly kind: "present";
      readonly done: boolean;
      /** When the thread was marked Done, when that time is known. */
      readonly doneAt?: UtcTimestamp | undefined;
      /** The newest turn whose outcome is `completed`; failed, stopped and interrupted turns never appear. */
      readonly latestCompletedTurn?:
        | { readonly turnId: string; readonly completedAt: UtcTimestamp }
        | undefined;
    }
  /** Archived, moved or deleted: gone from where the run can read it, but not erased. */
  | { readonly kind: "unavailable"; readonly reason: "archived" | "moved" | "deleted" }
  | { readonly kind: "purged" };

export type ScriptedWorkflowThreadWaitJudgement =
  | { readonly status: "waiting" }
  | { readonly status: "settled"; readonly at: UtcTimestamp }
  | { readonly status: "timed-out" }
  | {
      readonly status: "failed";
      readonly outcome: "failed" | "thread-purged";
      readonly message: string;
      /** True when no retry could succeed, so the pause offers Cancel only. */
      readonly refErased: boolean;
    };

/**
 * Whether a thread wait has settled, from the thread's current state. This
 * follows the thread-finish rule (`evaluateThreadFinishWait`) without its idle
 * gates: only a completed turn counts, a finish at or after the arming time
 * counts, and the baseline turn never does. A finish at or before the deadline
 * wins over a later read; a thread that is archived, moved or deleted fails the
 * wait with a retry offered, and a purged one offers Cancel alone, unless the
 * deadline has passed, which times the wait out.
 */
export function judgeScriptedWorkflowThreadWait(input: {
  readonly baseline: ScriptedWorkflowWaitBaseline;
  readonly until: "turn-finished" | "done";
  readonly facts: ScriptedWorkflowThreadWaitFacts;
  readonly deadline: string | undefined;
  readonly now: string;
}): ScriptedWorkflowThreadWaitJudgement {
  const { facts, baseline } = input;
  // No finish can be seen on a thread that is gone, so a passed deadline is the outcome there.
  const gone = facts.kind === "purged" || facts.kind === "unavailable";
  if (gone && hasScriptedWorkflowDeadlinePassed(input.now, input.deadline)) {
    return { status: "timed-out" };
  }
  if (facts.kind === "purged") {
    return {
      status: "failed",
      outcome: "thread-purged",
      message: "The thread was erased.",
      refErased: true,
    };
  }
  if (facts.kind === "unavailable") {
    return {
      status: "failed",
      outcome: "failed",
      message: `The thread was ${facts.reason}.`,
      refErased: false,
    };
  }
  const armedMs = Date.parse(baseline.armedAt);
  const latest = facts.latestCompletedTurn;
  let finishedAt: UtcTimestamp | undefined;
  if (input.until === "done") {
    if (facts.done) {
      finishedAt = facts.doneAt ?? latest?.completedAt;
      const isBaselineTurn =
        facts.doneAt === undefined &&
        baseline.latestFinishedTurnId !== undefined &&
        latest?.turnId === baseline.latestFinishedTurnId;
      if (finishedAt !== undefined && (Date.parse(finishedAt) < armedMs || isBaselineTurn)) {
        finishedAt = undefined;
      }
    }
  } else if (
    latest !== undefined &&
    latest.turnId !== baseline.latestFinishedTurnId &&
    Date.parse(latest.completedAt) >= armedMs
  ) {
    finishedAt = latest.completedAt;
  }
  if (finishedAt !== undefined && isScriptedWorkflowAtOrBefore(finishedAt, input.deadline)) {
    return { status: "settled", at: finishedAt };
  }
  return hasScriptedWorkflowDeadlinePassed(input.now, input.deadline)
    ? { status: "timed-out" }
    : { status: "waiting" };
}
