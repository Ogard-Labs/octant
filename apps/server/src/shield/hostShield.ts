import { randomUUID } from "node:crypto";
import {
  decodeThreadId,
  decodeSpendCeilingReservationId,
  type AutoReviewer,
  type ThreadWithCheckout,
  type FolderThreadAccess,
  type ThreadWithFolderGrant,
  type ProviderCapabilities,
  type ProviderExecutionPolicy,
  type ProviderInstanceId,
  type ProviderModelId,
  type SafeNetworkPlace,
  type ShieldModelChoice,
  type ShieldWatcherLabel,
  type TurnUsage,
  type ThreadId,
} from "@octant/contracts";
import {
  permissionModeOf,
  resolveGuardrail,
  shieldReviewsPrompts,
  folderAccessOf,
  type ThreadAccess,
  type GuardrailResolution,
} from "@octant/domain/guardrail-policy";
import type { ShieldBrakeLimits } from "@octant/domain/shield-judge-policy";
import type { ShieldServerRule } from "@octant/domain/shield-server-policy";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import type { ThreadModelRule } from "../threadModelRule";
import type { SpendCeilingService } from "../spendCeilingService";
import {
  OctantShield,
  type ShieldHelperRuntime,
  type ShieldModelPort,
  type ShieldReviewPort,
  type ShieldTranscriptRecord,
} from "./octantShield";
import { createShieldModelPort, projectCommandsIn, resolveShieldModel } from "./shieldModel";

/** How many of the person's own messages the Judge reads. */
const SHIELD_PERSON_MESSAGE_COUNT = 12;
/** What one Shield call may spend, reserved against the ceilings before it runs. */
const SHIELD_CALL_TOKEN_BOUND = 4_096;

export interface HostShieldDependencies {
  readonly readThreadWithCheckout: (threadId: ThreadId) => ThreadWithCheckout | undefined;
  /**
   * A folder thread, which Shield reviews at Auto as it reviews a checkout thread:
   * Work and Code share one capability set at the thread's level. Absent,
   * Shield reviews checkout threads only.
   */
  readonly readThreadWithFolderGrant?: (threadId: ThreadId) => ThreadWithFolderGrant | undefined;
  /** The level a folder thread's running turn runs at, when one runs. */
  readonly readFolderTurnAccess?: (threadId: string) => FolderThreadAccess | undefined;
  /** A folder thread's own turn prompts, oldest first: what the person wrote. */
  readonly workPersonMessages?: (threadId: ThreadId, limit: number) => ReadonlyArray<string>;
  /** The posture the thread's running turn may use, when one runs. */
  readonly readTurnExecutionPolicy?: (threadId: string) => ProviderExecutionPolicy | undefined;
  /** Whether the thread's running turn may use Auto, when one runs. */
  readonly readTurnAutoApprove?: (threadId: string) => boolean | undefined;
  readonly providerCapabilities: (
    providerInstanceId: ProviderInstanceId,
  ) => Pick<ProviderCapabilities, "harnessAutoReview"> | undefined;
  /**
   * Whether this provider instance's runtime sends its approval prompts to
   * Octant, so Shield can answer them. A runtime that decides inside itself
   * without asking cannot be reviewed.
   */
  readonly routesApprovals: (providerInstanceId: ProviderInstanceId) => boolean;
  readonly catalog: (
    providerInstanceId: ProviderInstanceId,
  ) => ReadonlyArray<{ readonly id: ProviderModelId; readonly displayName: string }> | undefined;
  readonly resolveDriver: (providerInstanceId: ProviderInstanceId) => ProviderDriver | undefined;
  readonly tainted: (threadId: string) => boolean;
  /** Whether Strict is on for the thread now; absent reads as Strict. */
  readonly strict?: (threadId: string) => boolean;
  /** What the Watcher found in what the thread read: kinds only, never text. */
  readonly watcherLabels: (threadId: string) => ReadonlyArray<ShieldWatcherLabel>;
  /** The thread's own turn prompts, oldest first: what the person wrote. */
  readonly personMessages: (threadId: ThreadId, limit: number) => ReadonlyArray<string>;
  /** The person's chosen Shield model, when they picked one. */
  readonly chosenModel?: () => ShieldModelChoice | undefined;
  /**
   * Why the person's chosen account cannot be asked right now, as one plain
   * sentence; undefined when it can. The decision then goes to the person.
   */
  readonly chosenModelUnavailable?: (choice: ShieldModelChoice) => string | undefined;
  /**
   * Why a thread's text may not go to a model. The Judge reads what the thread
   * runs, so a model that a Project in its coordinator's scope refuses is not
   * asked. The model the host reviews with is not judged by the thread's own
   * Project's rule.
   */
  readonly modelRule?: ThreadModelRule;
  /**
   * Why a provider account cannot be used as the default Shield Judge (e.g. an
   * agent whose personal sign-in refuses background model calls); undefined
   * when it can.
   */
  readonly backgroundModelUnavailable?: (
    providerInstanceId: ProviderInstanceId,
  ) => string | undefined;
  /** The person's Auto reviewer for a thread: its Project's, else Settings'. */
  readonly chosenReviewer?: (
    thread: ThreadWithCheckout | ThreadWithFolderGrant,
  ) => AutoReviewer | undefined;
  readonly spendCeiling?: Pick<SpendCeilingService, "admit" | "settle" | "abandon">;
  /**
   * Records what one review's model call used under the reviewed thread, so
   * the usage ledger and the spend ceilings count it.
   */
  readonly recordUsage?: (input: {
    readonly threadId: string;
    readonly model: ShieldModelChoice;
    readonly usage: TurnUsage | undefined;
  }) => void;
  /** The servers the person registered, judged by their profiles. */
  /** The servers a thread reaches: its Project's own list, else the account list. */
  readonly servers?: (threadId: string) => ReadonlyArray<ShieldServerRule>;
  /**
   * The secret guard's list in force, the person's changes included, so the
   * Judge asks about a file the person added as it asks about a built-in one.
   */
  readonly protectedSecretPath?: (path: string, threadId: string) => boolean;
  /** The places trusted for a Project while Network limits are on; none while they are off. */
  readonly safePlaces?: (projectId: string | undefined) => ReadonlyArray<SafeNetworkPlace>;
  /** A folder outside every Project, where Shield's one-shot sessions start. */
  readonly scratchRoot: string;
  /** Settings › Limits' Shield brake counts, read at each review. */
  readonly brakeLimits?: () => ShieldBrakeLimits;
  readonly clock?: () => string;
}

export interface HostShield extends ShieldReviewPort {
  readonly shield: OctantShield;
  /** Whether Shield can run for a thread on this provider instance at all. */
  readonly availableFor: (providerInstanceId: ProviderInstanceId) => boolean;
  readonly reviewsAsAuto: (threadId: string, runtime?: ShieldHelperRuntime) => boolean;
  /** The same reviewer route and model as enforcement, without making a model call. */
  readonly describe: (
    threadId: string,
    access: ThreadAccess,
  ) =>
    | {
        readonly resolution: GuardrailResolution;
        readonly model?: ShieldModelChoice;
        readonly modelUnavailable: boolean;
      }
    | undefined;
  /** Where decisions show on a thread's transcript; set once the Code runtime exists. */
  readonly showDecisionsWith: (record: (input: ShieldTranscriptRecord) => void) => void;
}

/** A thread at Auto: Ask first with its reviewer answering. */
const AUTO_ACCESS: ThreadAccess = { executionPolicy: "approval-gated", autoApprove: true };

/**
 * Octant Shield as this host wires it, for folder and checkout threads. It is the thread's
 * reviewer at Auto on a prompting posture when the person chose it, or when
 * the thread's provider has no reviewer of its own; the provider's own
 * reviewer keeps answering where it exists and was not overruled.
 */
export function createHostShield(deps: HostShieldDependencies): HostShield {
  let showDecision: ((input: ShieldTranscriptRecord) => void) | undefined;
  const readThread = (threadId: string): ThreadWithCheckout | undefined => {
    try {
      return deps.readThreadWithCheckout(decodeThreadId(threadId));
    } catch {
      return undefined;
    }
  };
  const readThreadWithFolderGrant = (threadId: string): ThreadWithFolderGrant | undefined => {
    if (deps.readThreadWithFolderGrant === undefined) return undefined;
    try {
      return deps.readThreadWithFolderGrant(decodeThreadId(threadId));
    } catch {
      return undefined;
    }
  };
  /**
   * The thread Shield would review, Work or Code, with the posture its
   * running turn may use (or its stored one between turns).
   */
  const subjectOf = (threadId: string) => {
    const code = readThread(threadId);
    if (code !== undefined) {
      return {
        kind: "thread.checkout" as const,
        thread: code,
        access: {
          executionPolicy: deps.readTurnExecutionPolicy?.(threadId) ?? code.executionPolicy,
          autoApprove: deps.readTurnAutoApprove?.(threadId) ?? code.autoApprove,
        },
      };
    }
    const work = readThreadWithFolderGrant(threadId);
    if (work === undefined) return undefined;
    return {
      kind: "thread.folder" as const,
      thread: work,
      access: folderAccessOf(deps.readFolderTurnAccess?.(threadId) ?? work.access),
    };
  };
  const modelFor = (thread: {
    readonly id: ThreadId;
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }): ShieldModelPort | undefined => {
    const chosen = deps.chosenModel?.();
    const unavailable = chosen === undefined ? undefined : deps.chosenModelUnavailable?.(chosen);
    const asksNobody = (model: ShieldModelChoice, reason: string): ShieldModelPort => ({
      model,
      unavailable: reason,
      complete: async () => ({ status: "unreached" }),
    });
    if (chosen !== undefined && unavailable !== undefined) return asksNobody(chosen, unavailable);
    const model = resolveShieldModel({
      chosen,
      thread: { providerInstanceId: thread.providerInstanceId, modelId: thread.modelId },
      catalog: deps.catalog,
    });
    const defaultUnavailable =
      chosen === undefined
        ? deps.backgroundModelUnavailable?.(model.providerInstanceId)
        : undefined;
    if (defaultUnavailable !== undefined) return undefined;
    const span = deps.modelRule?.(String(thread.id), model);
    if (span?.rule === "assignment") return asksNobody(model, span.message);
    const driver = deps.resolveDriver(model.providerInstanceId);
    return driver === undefined
      ? undefined
      : createShieldModelPort({ model, driver, scratchRoot: deps.scratchRoot, uuid: randomUUID });
  };
  const availableFor = (providerInstanceId: ProviderInstanceId): boolean => {
    if (!deps.routesApprovals(providerInstanceId)) return false;
    const chosen = deps.chosenModel?.();
    // A chosen account that cannot be asked still reviews: the Judge says why
    // and sends each decision to the person, rather than the prompt skipping it.
    if (chosen !== undefined && deps.chosenModelUnavailable?.(chosen) !== undefined) return true;
    if (
      chosen === undefined &&
      deps.backgroundModelUnavailable?.(providerInstanceId) !== undefined
    ) {
      return false;
    }
    return deps.resolveDriver(chosen?.providerInstanceId ?? providerInstanceId) !== undefined;
  };
  const shield = new OctantShield({
    ...(deps.brakeLimits === undefined ? {} : { brakeLimits: deps.brakeLimits }),
    facts: {
      reviewing: (threadId, asAuto, runtime) => {
        const subject = subjectOf(threadId);
        if (subject === undefined || subject.thread.lifecycle !== "active") return undefined;
        // A helper is reviewed through its own runtime's approvals, so
        // whether Shield can run, and its model, come from that runtime.
        const thread =
          runtime !== undefined
            ? {
                ...subject.thread,
                providerInstanceId: runtime.providerInstanceId,
                modelId: runtime.modelId,
              }
            : subject.thread;
        const reviews = shieldReviewsPrompts({
          reviewer: deps.chosenReviewer?.(thread),
          access: asAuto === true ? AUTO_ACCESS : subject.access,
          capabilities: {
            // A helper's session carries no reviewer of the provider's own, so
            // for it "the provider's own" means Shield, as on a provider
            // without one.
            providerReview:
              asAuto !== true &&
              runtime === undefined &&
              deps.providerCapabilities(thread.providerInstanceId)?.harnessAutoReview ===
                "supported",
            providerSandbox: false,
            shield: availableFor(thread.providerInstanceId)
              ? { available: true }
              : { available: false, reason: "No Shield model is reachable." },
          },
        });
        if (!reviews) return undefined;
        return {
          projectId: String(thread.projectId),
          level: "provider-review",
          model: modelFor(thread),
        };
      },
      tainted: deps.tainted,
      ...(deps.strict === undefined ? {} : { strict: deps.strict }),
      watcherLabels: deps.watcherLabels,
      personMessages: (threadId) => {
        const thread = readThread(threadId);
        if (thread !== undefined)
          return deps.personMessages(thread.id, SHIELD_PERSON_MESSAGE_COUNT);
        const work = readThreadWithFolderGrant(threadId);
        return work === undefined
          ? []
          : (deps.workPersonMessages?.(work.id, SHIELD_PERSON_MESSAGE_COUNT) ?? []);
      },
      projectCommands: projectCommandsIn,
      ...(deps.servers === undefined ? {} : { servers: deps.servers }),
      ...(deps.protectedSecretPath === undefined
        ? {}
        : { protectedSecretPath: deps.protectedSecretPath }),
      ...(deps.safePlaces === undefined ? {} : { safePlaces: deps.safePlaces }),
    },
    ...(deps.spendCeiling === undefined && deps.recordUsage === undefined
      ? {}
      : {
          spend: shieldSpend(
            deps.spendCeiling,
            deps.recordUsage,
            (threadId) => subjectOf(threadId)?.kind ?? "thread.checkout",
          ),
        }),
    clock: deps.clock ?? (() => new Date().toISOString()),
  });
  return {
    shield,
    availableFor,
    describe: (threadId, access) => {
      const subject = subjectOf(threadId);
      if (subject === undefined) return undefined;
      const thread = subject.thread;
      const chosenReviewer = deps.chosenReviewer?.(thread);
      const providerReview =
        deps.providerCapabilities(thread.providerInstanceId)?.harnessAutoReview === "supported";
      const needsShield =
        permissionModeOf(access) === "auto" &&
        (!providerReview || chosenReviewer === "octant-shield");
      const resolution = resolveGuardrail({
        access,
        reviewer: chosenReviewer,
        capabilities: {
          providerReview,
          providerSandbox: false,
          shield:
            needsShield && availableFor(thread.providerInstanceId)
              ? { available: true }
              : { available: false, reason: "No Shield model is reachable." },
        },
      });
      const effective = resolution.status === "supported" ? resolution : resolution.fallback;
      if (effective.approver !== "octant-shield") return { resolution, modelUnavailable: false };
      const chosen = deps.chosenModel?.();
      const model = resolveShieldModel({ chosen, thread, catalog: deps.catalog });
      return {
        resolution,
        model,
        modelUnavailable:
          chosen !== undefined && deps.chosenModelUnavailable?.(chosen) !== undefined,
      };
    },
    review: (request) => shield.review(request),
    reviewsAsAuto: (threadId, runtime) => shield.reviewsAsAuto(threadId, runtime),
    recordOnTranscript: (input) => {
      try {
        showDecision?.(input);
      } catch {
        // A transcript that cannot show the decision does not change it; the
        // approval journal still holds it.
      }
    },
    showDecisionsWith: (record) => {
      showDecision = record;
    },
  };
}

function shieldSpend(
  spendCeiling: Pick<SpendCeilingService, "admit" | "settle" | "abandon"> | undefined,
  recordUsage: HostShieldDependencies["recordUsage"],
  threadTypeOf: (threadId: string) => "thread.folder" | "thread.checkout",
): NonNullable<ConstructorParameters<typeof OctantShield>[0]["spend"]> {
  return {
    admit: ({ threadId, projectId, model }) => {
      const reservationId = decodeSpendCeilingReservationId(randomUUID());
      const admission = spendCeiling?.admit({
        reservationId,
        threadId,
        threadType: threadTypeOf(threadId),
        ...(projectId === undefined ? {} : { projectId }),
        turnUpperBoundTokens: SHIELD_CALL_TOKEN_BOUND,
        // A review is spend, not a turn of the thread's own.
        countsAsTurn: false,
        skipTurnAndRunTimeCeiling: true,
      });
      if (admission?.status === "refused") {
        return { status: "refused", reason: admission.refusal.message };
      }
      return {
        status: "admitted",
        // What the call used is recorded under the thread before the
        // reservation goes, so the next admission sees it as committed spend.
        settle: (usage) => {
          try {
            recordUsage?.({ threadId, model, usage });
          } catch {
            // A ledger that refuses the record still releases the reservation.
          }
          spendCeiling?.settle({
            reservationId,
            ...(usage === undefined
              ? {}
              : { observedTokens: usage.inputTokens + usage.outputTokens }),
          });
        },
      };
    },
  };
}

export { shieldRoutesApprovals } from "@octant/domain/guardrail-policy";
