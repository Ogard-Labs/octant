import {
  decodeShieldDecision,
  MAX_SHIELD_REASON_LENGTH,
  SHIELD_WATCHER_LABELS,
  type GuardrailLevel,
  type ProviderInstanceId,
  type ProviderModelId,
  type SafeNetworkPlace,
  type ShieldDecision,
  type ShieldModelChoice,
  type ShieldStage,
  type ShieldVerdict,
  type ShieldWatcherLabel,
  type TurnUsage,
} from "@octant/contracts";
import {
  judgeShieldCallByRules,
  nextShieldBrakeState,
  parseShieldModelAnswer,
  SHIELD_BRAKE_RELEASED,
  SHIELD_JUDGE_INSTRUCTIONS,
  shieldBrakeEngaged,
  shieldJudgePrompt,
  type ShieldBrakeLimits,
  type ShieldBrakeState,
  type ShieldCall,
  type ShieldJudgeInput,
} from "@octant/domain/shield-judge-policy";
import type { ShieldServerRule } from "@octant/domain/shield-server-policy";

/** How long the model may take before Shield hands the call to the person. */
export const SHIELD_MODEL_TIMEOUT_MS = 20_000;

export type ShieldModelOutcome =
  | {
      readonly status: "answered";
      readonly text: string;
      /** What the provider reported the call used; absent when it reported nothing. */
      readonly usage?: TurnUsage;
    }
  | { readonly status: "unreached" | "timed-out" | "failed" };

/** One configured model the Judge asks, by one prompt and one reply, with no tools. */
export interface ShieldModelPort {
  readonly model: ShieldModelChoice;
  /**
   * Why the account the person chose cannot be asked right now (off, not
   * ready, at its limit). The Judge then sends the decision to the person; it
   * never asks another account.
   */
  readonly unavailable?: string | undefined;
  readonly complete: (input: {
    readonly instructions: string;
    readonly prompt: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal | undefined;
  }) => Promise<ShieldModelOutcome>;
}

/**
 * Shield's model calls count against the thread's and Project's spend
 * ceilings: a call reserves before it runs, and settling records what it used
 * under the thread (unreported when the provider said nothing) before the
 * reservation is released.
 */
export interface ShieldSpendPort {
  readonly admit: (scope: {
    readonly threadId: string;
    readonly projectId?: string | undefined;
    readonly model: ShieldModelChoice;
  }) =>
    | { readonly status: "admitted"; readonly settle: (usage: TurnUsage | undefined) => void }
    | {
        readonly status: "refused";
        readonly reason: string;
      };
}

/**
 * The thread facts Shield reads when a prompt arrives. `reviewing` answers
 * undefined when Shield is not this thread's reviewer right now (not Auto,
 * another reviewer, Plan, Full access), and the prompt goes where it went
 * before Shield existed.
 */
/**
 * The provider instance and model a helper runs on. Shield reviews a helper
 * through that runtime's approvals, so whether it can is judged there, not on
 * the parent's runtime.
 */
export interface ShieldHelperRuntime {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

export interface ShieldThreadFacts {
  /**
   * With `asAuto`, whether Shield would review a helper of the thread were the
   * thread at Auto, for a helper that recorded Shield as its reviewer under a
   * parent at Full access. With `runtime`, the prompt is a helper's on that
   * runtime: a helper's session has no reviewer of the provider's own, so the
   * person's choice resolves as on a provider without one, at whatever level
   * the parent holds.
   */
  readonly reviewing: (
    threadId: string,
    asAuto?: boolean,
    runtime?: ShieldHelperRuntime,
  ) =>
    | {
        readonly projectId?: string | undefined;
        readonly level: GuardrailLevel;
        /** The model that judges this thread, or undefined when none resolves. */
        readonly model: ShieldModelPort | undefined;
      }
    | undefined;
  readonly tainted: (threadId: string) => boolean;
  /**
   * Whether Strict is on for the thread now. Outside Strict a provider
   * runtime's forge commands go without the forge hard lines. Absent reads as
   * Strict.
   */
  readonly strict?: (threadId: string) => boolean;
  /** What the Watcher found in what the thread read: kinds only, never text. */
  readonly watcherLabels: (threadId: string) => ReadonlyArray<ShieldWatcherLabel>;
  /** The person's own messages in the thread, oldest first. Nothing the agent read. */
  readonly personMessages: (threadId: string) => ReadonlyArray<string>;
  readonly projectCommands: (boundRoot: string) => ReadonlyArray<string>;
  /** The servers the person registered; SSH to any other host goes to the person. */
  readonly servers?: (threadId: string) => ReadonlyArray<ShieldServerRule>;
  /** The secret guard's list in force: whether a path is one it protects. */
  readonly protectedSecretPath?: (path: string, threadId: string) => boolean;
  /** The places trusted for a Project while Network limits are on; none while they are off. */
  readonly safePlaces?: (projectId: string | undefined) => ReadonlyArray<SafeNetworkPlace>;
}

export interface OctantShieldOptions {
  readonly facts: ShieldThreadFacts;
  readonly spend?: ShieldSpendPort | undefined;
  readonly clock: () => string;
  readonly nowMs?: () => number;
  readonly timeoutMs?: number;
  /** Settings' brake counts, read at each review; absent keeps 3 and 20. */
  readonly brakeLimits?: () => ShieldBrakeLimits;
}

export interface ShieldReviewRequest {
  /** The thread whose prompts Shield answers; a subagent asks under its parent's. */
  readonly threadId: string;
  readonly call: ShieldCall;
  readonly boundRoot: string;
  /** The Project's extra folders, judged as the bound root is. */
  readonly extraRoots?: ReadonlyArray<string> | undefined;
  /**
   * The bound root is a folder on a server, not on this host, so nothing is
   * read from this host's disk at that path: a local folder of the same name
   * would otherwise vouch for commands that run on the server. Nor do this
   * host's safe places or protected paths judge it: `protectedPath` is the
   * server's reading of the list, and `server`'s profile caps the call. No
   * server (it left the registry) goes to the person.
   */
  readonly rootOnServer?:
    | {
        readonly server: ShieldServerRule | undefined;
        readonly protectedPath: (path: string) => boolean;
      }
    | undefined;
  /** A subagent's own taint, which counts beside its parent's. */
  readonly alsoTainted?: boolean | undefined;
  /** What the Watcher found in what a subagent read, beside its parent's. */
  readonly alsoWatcherLabels?: ReadonlyArray<ShieldWatcherLabel> | undefined;
  /**
   * A subagent that recorded Shield as its reviewer: Shield answers it as it
   * would its parent at Auto, whatever level the parent holds above that.
   */
  readonly asAuto?: true | undefined;
  /**
   * A helper's own runtime, on which Shield is judged. Its session carries no
   * reviewer of the provider's own, so where the person chose the provider's
   * own reviewer, Shield answers the helper instead of the person.
   */
  readonly runtime?: ShieldHelperRuntime | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** One decision for a thread's transcript. */
export interface ShieldTranscriptRecord {
  readonly threadId: string;
  readonly summary: string;
  readonly decision: ShieldDecision;
  /**
   * The call the approval was for and its tool, which key a folder turn's
   * review row; a checkout transcript appends the decision as its own row.
   */
  readonly requestId?: string | undefined;
  readonly toolName?: string | undefined;
}

/**
 * How an approval path reaches Shield: `review` answers undefined when Shield
 * is not the thread's reviewer, and `recordOnTranscript` shows a decision on
 * the thread's transcript beside its tool rows.
 */
export interface ShieldReviewPort {
  readonly review: (request: ShieldReviewRequest) => Promise<ShieldDecision | undefined>;
  /**
   * Whether Shield would review this thread's prompts were it at Auto, or,
   * given a helper's runtime, that helper's prompts on it.
   */
  readonly reviewsAsAuto?: (threadId: string, runtime?: ShieldHelperRuntime) => boolean;
  readonly recordOnTranscript?: (input: ShieldTranscriptRecord) => void;
}

/**
 * Octant Shield's Judge as the host runs it: the rule stages, then the model,
 * with the brakes kept per thread. It answers allow, ask, or deny, and every
 * failure (a malformed answer, a timeout, an unreachable model, a spend
 * ceiling) is an ask, so Shield fails closed to the person. It grants one call
 * at a time and never anything standing.
 *
 * The brakes live in memory for the host's lifetime: a restart gives a paused
 * thread back to Shield, which is no wider than before the denials, since
 * every denial was itself only a refusal.
 */
export class OctantShield {
  readonly #options: OctantShieldOptions;
  readonly #brakes = new Map<string, ShieldBrakeState>();

  constructor(options: OctantShieldOptions) {
    this.#options = options;
  }

  /** Whether Shield answers this thread's prompts right now. */
  reviews(threadId: string): boolean {
    return this.#options.facts.reviewing(threadId) !== undefined;
  }

  /** Whether Shield would answer this thread's prompts were it at Auto. */
  reviewsAsAuto(threadId: string, runtime?: ShieldHelperRuntime): boolean {
    return this.#options.facts.reviewing(threadId, true, runtime) !== undefined;
  }

  /**
   * Shield's decision on one pending call, or undefined when Shield is not
   * this thread's reviewer, so the caller asks as it always did.
   */
  async review(request: ShieldReviewRequest): Promise<ShieldDecision | undefined> {
    const facts = this.#options.facts;
    const currentReviewer = () =>
      facts.reviewing(request.threadId, request.asAuto === true, request.runtime);
    const reviewing = currentReviewer();
    if (reviewing === undefined) return undefined;
    const nowMs = this.#options.nowMs ?? Date.now;
    const startedAt = nowMs();
    const decide = (
      verdict: ShieldVerdict,
      stage: ShieldStage,
      reason: string,
      extra: { readonly rule?: string; readonly model?: ShieldModelChoice } = {},
    ): ShieldDecision => {
      const decision = decodeShieldDecision({
        reviewer: "octant-shield",
        verdict,
        stage,
        ...(extra.rule === undefined ? {} : { rule: extra.rule }),
        reason: reason.slice(0, MAX_SHIELD_REASON_LENGTH),
        ...(extra.model === undefined ? {} : { model: extra.model }),
        latencyMs: Math.max(0, Math.round(nowMs() - startedAt)),
        decidedAt: this.#options.clock(),
      });
      const brake = this.#brakes.get(request.threadId) ?? SHIELD_BRAKE_RELEASED;
      this.#brakes.set(
        request.threadId,
        nextShieldBrakeState(brake, stage === "brake" ? "braked" : verdict),
      );
      return decision;
    };

    const brake = shieldBrakeEngaged(
      this.#brakes.get(request.threadId) ?? SHIELD_BRAKE_RELEASED,
      this.#options.brakeLimits?.(),
    );
    if (brake.engaged) return decide("ask", "brake", brake.reason, { rule: "denial-brake" });

    const onServer = request.rootOnServer;
    if (onServer !== undefined && onServer.server === undefined) {
      return decide(
        "ask",
        "hard-line",
        "This Project's server is no longer registered, so the person decides.",
        { rule: "unregistered-server" },
      );
    }

    const ownLabels = facts.watcherLabels(request.threadId);
    const watcherLabels = SHIELD_WATCHER_LABELS.filter(
      (label) => ownLabels.includes(label) || request.alsoWatcherLabels?.includes(label) === true,
    );
    // A label is only ever raised on content the thread read, so a labelled
    // thread is marked even if its mark could not be read.
    const tainted =
      facts.tainted(request.threadId) || request.alsoTainted === true || watcherLabels.length > 0;
    const { protectedSecretPath } = facts;
    const input: ShieldJudgeInput = {
      call: request.call,
      boundRoot: request.boundRoot,
      ...(request.extraRoots === undefined ? {} : { extraRoots: request.extraRoots }),
      tainted,
      projectCommands: onServer !== undefined ? [] : facts.projectCommands(request.boundRoot),
      servers: facts.servers?.(request.threadId) ?? [],
      ...(onServer !== undefined
        ? { protectedSecretPath: onServer.protectedPath, rootServer: onServer.server }
        : protectedSecretPath === undefined
          ? {}
          : {
              protectedSecretPath: (path: string) => protectedSecretPath(path, request.threadId),
            }),
      safePlaces: onServer !== undefined ? [] : (facts.safePlaces?.(reviewing.projectId) ?? []),
      level: reviewing.level,
      personMessages: facts.personMessages(request.threadId),
      watcherLabels,
      forgeHardLines:
        request.call.fromProviderRuntime !== true || (facts.strict?.(request.threadId) ?? true),
    };
    const ruled = judgeShieldCallByRules(input);
    if (ruled.kind === "decided") {
      return decide(ruled.verdict, ruled.stage, ruled.reason, { rule: ruled.rule });
    }

    const model = reviewing.model;
    if (model === undefined) {
      return decide("ask", "fail-closed", "No Shield model is reachable, so the person decides.", {
        rule: "no-model",
      });
    }
    if (model.unavailable !== undefined) {
      return decide("ask", "fail-closed", `${model.unavailable} The person decides this call.`, {
        rule: "model-account-unavailable",
        model: model.model,
      });
    }
    if (request.signal?.aborted === true) {
      return decide(
        "ask",
        "fail-closed",
        "Shield's model could not be reached, so the person decides.",
        {
          rule: "model-unreachable",
          model: model.model,
        },
      );
    }
    const admission = this.#options.spend?.admit({
      threadId: request.threadId,
      projectId: reviewing.projectId,
      model: model.model,
    });
    if (admission?.status === "refused") {
      return decide("ask", "fail-closed", `${admission.reason} The person decides this call.`, {
        rule: "spend-ceiling",
        model: model.model,
      });
    }
    let outcome: ShieldModelOutcome;
    try {
      outcome = await withTimeout(
        model.complete({
          instructions: SHIELD_JUDGE_INSTRUCTIONS,
          prompt: shieldJudgePrompt(input),
          timeoutMs: this.#options.timeoutMs ?? SHIELD_MODEL_TIMEOUT_MS,
          signal: request.signal,
        }),
        this.#options.timeoutMs ?? SHIELD_MODEL_TIMEOUT_MS,
        request.signal,
      );
    } catch {
      outcome = { status: "failed" };
    }
    admission?.settle(outcome.status === "answered" ? outcome.usage : undefined);
    if (outcome.status !== "answered") {
      return decide(
        "ask",
        "fail-closed",
        outcome.status === "timed-out"
          ? "Shield's model did not answer in time, so the person decides."
          : "Shield's model could not be reached, so the person decides.",
        {
          rule: outcome.status === "timed-out" ? "model-timeout" : "model-unreachable",
          model: model.model,
        },
      );
    }
    const answer = parseShieldModelAnswer(outcome.text);
    if (answer === undefined) {
      return decide(
        "ask",
        "fail-closed",
        "Shield's model gave no clear answer, so the person decides.",
        {
          rule: "model-malformed",
          model: model.model,
        },
      );
    }
    // The model call can take seconds. A verdict is applied only under the
    // authority that holds when it is applied: once the person lowered the
    // thread off Auto meanwhile, Shield is no longer its reviewer and the
    // person decides.
    if (currentReviewer() === undefined) return undefined;
    return decide(answer.verdict, "model", answer.reason, { model: model.model });
  }
}

function withTimeout(
  promise: Promise<ShieldModelOutcome>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<ShieldModelOutcome> {
  if (signal?.aborted === true) return Promise.resolve({ status: "unreached" });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (outcome: ShieldModelOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      resolve(outcome);
    };
    const timer = setTimeout(() => finish({ status: "timed-out" }), timeoutMs);
    const abort = () => finish({ status: "unreached" });
    signal?.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => finish(value),
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        reject(error instanceof Error ? error : new Error("Shield model call failed."));
      },
    );
  });
}
