import { Schema } from "effect";
import { STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import {
  DEFAULT_COORDINATOR_ROUNDS,
  DEFAULT_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATOR_ROUNDS,
  MAX_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATORS_PER_PROJECT,
  MAX_COORDINATORS_PER_PROJECT_SETTING,
} from "./octantLimits";
import {
  MAX_NATIVE_HARNESS_SLOT_CANDIDATES,
  MAX_NATIVE_HARNESS_SLOTS,
  NativeHarnessSlotCandidate,
  NativeHarnessSlotId,
  nativeHarnessSlotCandidateKey,
} from "./nativeHarnessRouting";
import { AggregateId, AggregateVersion, UtcTimestamp } from "./events";
import { ProjectId } from "./projects";
import { ThreadId } from "./threadId";
import { ReviewFlowName } from "./reviewFlowNames";
import { ProjectWorkingFolderId } from "./workingDirectory";

/**
 * Coordinator threads (docs/design/coordinator-threads.md): the start
 * setting, its bounds, and the `start` operation of `octant_threads`.
 */

/** Settings › Orchestration › Coordinators › Starting workers. */
export const CoordinatorStartingChoice = Schema.Literals([
  "start-without-asking",
  "propose-for-approval",
]);
export type CoordinatorStartingChoice = typeof CoordinatorStartingChoice.Type;

/** At most this many Projects may carry their own Starting workers choice. */
export const MAX_COORDINATOR_PROJECT_OVERRIDES = 256;

/** Per-Project overrides; a Project not listed uses Settings. */
export const CoordinatorStartingByProject = Schema.Record(
  ProjectId,
  CoordinatorStartingChoice,
).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= MAX_COORDINATOR_PROJECT_OVERRIDES, {
    message: "Too many Project overrides.",
  }),
);
export type CoordinatorStartingByProject = typeof CoordinatorStartingByProject.Type;

/** Per-Project overrides of automatic cross-provider worker review; absent uses Settings. */
export const CoordinatorAutoReviewByProject = Schema.Record(ProjectId, Schema.Boolean).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= MAX_COORDINATOR_PROJECT_OVERRIDES, {
    message: "Too many Project overrides.",
  }),
);
export type CoordinatorAutoReviewByProject = typeof CoordinatorAutoReviewByProject.Type;

/** Settings › Orchestration › Coordinators › Show workers: where a coordinator's workers
 * are listed outside the coordinator's own thread
 * (docs/design/workspace.md#coordinators). A view preference only; it never
 * changes what a worker may do or who sees its requests. Both default to off.
 */
export const CoordinatorWorkerListing = Schema.Struct({
  sidebar: Schema.Boolean,
  board: Schema.Boolean,
});
export type CoordinatorWorkerListing = typeof CoordinatorWorkerListing.Type;

/** Per-Project overrides of the Show workers choice; a Project not listed uses Settings. */
export const CoordinatorWorkerListingByProject = Schema.Record(
  ProjectId,
  CoordinatorWorkerListing,
).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= MAX_COORDINATOR_PROJECT_OVERRIDES, {
    message: "Too many Project overrides.",
  }),
);
export type CoordinatorWorkerListingByProject = typeof CoordinatorWorkerListingByProject.Type;

export const DEFAULT_COORDINATOR_OPEN_WORKER_LIMIT = 6;
export const MAX_COORDINATOR_OPEN_WORKER_LIMIT = 16;
export {
  DEFAULT_COORDINATOR_ROUNDS,
  DEFAULT_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATOR_ROUNDS,
  MAX_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATORS_PER_PROJECT,
  MAX_COORDINATORS_PER_PROJECT_SETTING,
};
export const DEFAULT_COORDINATOR_STARTS_PER_HOUR = 60;
/** Keeps a coordinator from filling a Project with threads. */
export const MAX_COORDINATOR_STARTS_PER_HOUR = 600;

/**
 * One coordinator's bounds as a person set them at a local window. A field
 * left out uses its default, and so does every coordinator journaled before
 * these fields existed.
 */
export const CoordinatorBounds = Schema.Struct({
  /** Wake turns per thread in any hour, for the coordinator and its workers. */
  wakesPerHour: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_COORDINATOR_WAKES_PER_HOUR })),
  ),
  /** Rounds of agents answering each other before a message stops waking. */
  rounds: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_COORDINATOR_ROUNDS })),
  ),
  /** `start` calls in any hour, admitted or proposed. */
  startsPerHour: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_COORDINATOR_STARTS_PER_HOUR })),
  ),
});
export type CoordinatorBounds = typeof CoordinatorBounds.Type;

/** At most this many Projects beside the home Project in one coordinator's scope. */
export const MAX_COORDINATOR_SCOPE_PROJECTS = 16;
/** The Projects a person removed that the record still names, newest kept. */
export const MAX_COORDINATOR_SCOPE_REMOVED = 32;
/** At most this many chosen folders in one coordinator's scope. */
export const MAX_COORDINATOR_SCOPE_FOLDERS = 32;

/** One Project beside the home Project that a coordinator may send work to. */
export const CoordinatorScopeProject = Schema.Struct({
  projectId: ProjectId,
  /**
   * New each time a person adds the Project. Work queued under an earlier
   * entry does not count as approved under this one.
   */
  entryId: AggregateId,
  addedAt: UtcTimestamp,
});
export type CoordinatorScopeProject = typeof CoordinatorScopeProject.Type;

/** A Project a person took out of the scope while the coordinator goes on. */
export const CoordinatorScopeRemovedProject = Schema.Struct({
  projectId: ProjectId,
  entryId: AggregateId,
  removedAt: UtcTimestamp,
});
export type CoordinatorScopeRemovedProject = typeof CoordinatorScopeRemovedProject.Type;

/** An approved extra folder, in the home Project or another in scope, where a worker may begin. */
export const CoordinatorScopeFolder = Schema.Struct({
  projectId: ProjectId,
  folderId: ProjectWorkingFolderId,
});
export type CoordinatorScopeFolder = typeof CoordinatorScopeFolder.Type;

/**
 * A chosen folder on the coordinator's record. Its entry is new each time a
 * person adds the folder, so work let into an earlier one never counts for it.
 * A folder recorded before folders had entries has none.
 */
export const CoordinatorScopeFolderEntry = Schema.Struct({
  ...CoordinatorScopeFolder.fields,
  entryId: Schema.optional(AggregateId),
  addedAt: Schema.optional(UtcTimestamp),
});
export type CoordinatorScopeFolderEntry = typeof CoordinatorScopeFolderEntry.Type;

/**
 * Where a person lets a coordinator send work beside its home Project's main
 * folder. The home Project is implied and never listed. It names destinations
 * and grants no access: the host checks each one again when it is used.
 */
export const CoordinatorScope = Schema.Struct({
  projects: Schema.Array(CoordinatorScopeProject).check(
    Schema.isMaxLength(MAX_COORDINATOR_SCOPE_PROJECTS),
  ),
  folders: Schema.optional(
    Schema.Array(CoordinatorScopeFolderEntry).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_COORDINATOR_SCOPE_FOLDERS),
      Schema.makeFilter(
        (folders) => new Set(folders.map((entry) => entry.folderId)).size === folders.length,
        { message: "A folder may stand in the scope once." },
      ),
    ),
  ),
  /**
   * Projects a person removed. No new work starts there, and a worker already
   * there still belongs to the coordinator. Newest last.
   */
  removed: Schema.optional(
    Schema.Array(CoordinatorScopeRemovedProject).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_COORDINATOR_SCOPE_REMOVED),
    ),
  ),
}).check(
  Schema.makeFilter(
    (scope) =>
      scope.projects.length > 0 || scope.folders !== undefined || scope.removed !== undefined,
    { message: "A scope with nothing in it is left out." },
  ),
  Schema.makeFilter(
    (scope) => {
      const entries = [...scope.projects, ...(scope.removed ?? [])];
      return (
        new Set(entries.map((entry) => entry.projectId)).size === entries.length &&
        new Set(entries.map((entry) => entry.entryId)).size === entries.length
      );
    },
    { message: "A Project may stand in the scope once." },
  ),
);
export type CoordinatorScope = typeof CoordinatorScope.Type;

/**
 * Where the person wants a coordinator to work beside its home Project's main
 * folder. The host writes the entry ids, the dates and the removed Projects.
 */
export const CoordinatorPlaces = Schema.Struct({
  projectIds: Schema.Array(ProjectId).check(
    Schema.isMaxLength(MAX_COORDINATOR_SCOPE_PROJECTS),
    Schema.makeFilter((ids) => new Set(ids).size === ids.length, {
      message: "A Project may be named once.",
    }),
  ),
  folders: Schema.Array(CoordinatorScopeFolder).check(
    Schema.isMaxLength(MAX_COORDINATOR_SCOPE_FOLDERS),
    Schema.makeFilter(
      (folders) => new Set(folders.map((entry) => entry.folderId)).size === folders.length,
      { message: "A folder may be named once." },
    ),
  ),
});
export type CoordinatorPlaces = typeof CoordinatorPlaces.Type;

/** A change to a coordinator that can reach work already given out. */
export const CoordinatorChange = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("scope"), places: CoordinatorPlaces }),
  Schema.Struct({ kind: Schema.Literal("stop") }),
]);
export type CoordinatorChange = typeof CoordinatorChange.Type;

/**
 * The coordinator a person put an existing thread under
 * (docs/design/coordinator-threads.md, Directing an existing thread). It says
 * who directs the thread and never who started it.
 */
export const CoordinatorDirection = Schema.Struct({
  /** New each time a person coordinates the thread, so nothing sent under an earlier one counts. */
  directionId: AggregateId,
  coordinatorThreadId: ThreadId,
  since: UtcTimestamp,
  /** The person let the two wake each other. Absent, neither does because of this. */
  wake: Schema.optional(Schema.Literal(true)),
});
export type CoordinatorDirection = typeof CoordinatorDirection.Type;

/** At most this many threads in one Coordinate. */
export const MAX_COORDINATOR_DIRECTION_THREADS = 50;

/** Why a person cannot put a thread under a coordinator now. */
export const CoordinatorDirectionRefusal = Schema.Literals([
  /** Unknown, or in a Project the person's window does not show. */
  "unavailable",
  "other-project",
  "archived",
  "done",
  "coordinator",
  "project-conversation",
  "planner",
  /** A coordinator started it, whether or not that one still coordinates. */
  "worker",
  "directed",
  "provider-rule",
]);
export type CoordinatorDirectionRefusal = typeof CoordinatorDirectionRefusal.Type;

/** What Coordinate would do for each thread a person named. Nothing has changed. */
export const CoordinatorDirectionPreviewed = Schema.Struct({
  kind: Schema.Literal("thread-direction-previewed"),
  /** The coordinator's version the person reviewed, which the save names. */
  version: AggregateVersion,
  /** The coordinator's own Wake when a message arrives is off, so no wake can be granted. */
  wake: Schema.Literals(["available", "switched-off"]),
  threads: Schema.Array(
    Schema.Union([
      Schema.Struct({
        status: Schema.Literal("eligible"),
        threadId: ThreadId,
        version: AggregateVersion,
        state: Schema.Literals(["idle", "working", "waiting-for-person"]),
      }),
      Schema.Struct({
        status: Schema.Literal("refused"),
        threadId: ThreadId,
        reason: CoordinatorDirectionRefusal,
      }),
    ]),
  ),
});
export type CoordinatorDirectionPreviewed = typeof CoordinatorDirectionPreviewed.Type;

/** SHA-256 of the change and what it reaches, so a save acts on what the person saw. */
export const CoordinatorChangeDigest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));

/** One piece of work a change reaches, and what happens to it. */
export const CoordinatorChangeEffect = Schema.Struct({
  kind: Schema.Literals([
    /** A running worker goes on, outside the scope or without its coordinator. */
    "worker-goes-on",
    /** A start the person approved goes back to its proposal, on hold. */
    "approval-held",
    /** A proposal waiting for the person is put on hold. */
    "proposal-held",
    /** A start the coordinator queued on its own is cancelled. */
    "start-cancelled",
    /** A Done when item stays unmet while its worker is out of scope. */
    "done-when-unmet",
    /** The Done when condition goes with the role. */
    "done-when-cleared",
    /** A thread the person put under the coordinator goes on without it. */
    "thread-released",
  ]),
  projectId: ProjectId,
  /** The worker's thread, the proposal, the queued start or the coordinator. */
  subjectId: AggregateId,
  /** Left out where the viewer may not read that Project. */
  title: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256))),
});
export type CoordinatorChangeEffect = typeof CoordinatorChangeEffect.Type;

export const CoordinatorChangePreviewed = Schema.Struct({
  kind: Schema.Literal("coordinator-change-previewed"),
  digest: CoordinatorChangeDigest,
  effects: Schema.Array(CoordinatorChangeEffect),
});
export type CoordinatorChangePreviewed = typeof CoordinatorChangePreviewed.Type;

/**
 * One model role as a coordinator keeps it for itself: the role's models in
 * order with their reasoning levels, and the role's two choices. It has the
 * fields of a role's list in Settings that a person edits per role, so the
 * routes that walk a role's list walk this one unchanged. A role's name stays
 * in Settings.
 */
export const CoordinatorModelRoleChoice = Schema.Struct({
  id: NativeHarnessSlotId,
  candidates: Schema.Array(NativeHarnessSlotCandidate).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_NATIVE_HARNESS_SLOT_CANDIDATES),
    Schema.makeFilter(
      (candidates) =>
        new Set(candidates.map(nativeHarnessSlotCandidateKey)).size === candidates.length,
    ),
  ),
  askBeforeUsing: Schema.optional(Schema.Boolean),
  continueOnFallback: Schema.optional(Schema.Boolean),
});
export type CoordinatorModelRoleChoice = typeof CoordinatorModelRoleChoice.Type;

/**
 * What a coordinator a person made keeps for itself, on its own thread record
 * (docs/design/coordinator-threads.md, A coordinator's own choices). Each part
 * left out follows the Project, and a record journaled before these fields
 * existed decodes unchanged.
 *
 * `modelRoles` lists only the roles this coordinator chose its own models
 * for; a role not listed uses the Project's list, then Settings'.
 * `reviewFlows` is `off` where this coordinator and the workers it starts are
 * sent no flows. `defaultFlow` names the flow this coordinator's guidance
 * marks as the default; where no flow has that name any more, Settings'
 * default is used.
 */
export const CoordinatorChoices = Schema.Struct({
  modelRoles: Schema.optional(
    Schema.Array(CoordinatorModelRoleChoice).check(
      Schema.isMaxLength(MAX_NATIVE_HARNESS_SLOTS),
      Schema.makeFilter((roles) => new Set(roles.map((role) => role.id)).size === roles.length),
    ),
  ),
  reviewFlows: Schema.optional(Schema.Literal("off")),
  defaultFlow: Schema.optional(ReviewFlowName),
});
export type CoordinatorChoices = typeof CoordinatorChoices.Type;
export const decodeCoordinatorChoices = Schema.decodeUnknownSync(
  CoordinatorChoices,
  STRICT_DECODE_OPTIONS,
);

/** The level a person may fix for every worker a coordinator starts. */
export const CoordinatorWorkerLevel = Schema.Literals([
  "approval-gated",
  "auto-accept-edits",
  "full-access",
]);
export type CoordinatorWorkerLevel = typeof CoordinatorWorkerLevel.Type;

/** How many open workers one coordinator may have, set by a person. */
export const CoordinatorOpenWorkerLimit = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: MAX_COORDINATOR_OPEN_WORKER_LIMIT }),
);
export type CoordinatorOpenWorkerLimit = typeof CoordinatorOpenWorkerLimit.Type;

/** The profile allowlist entry for `start`; see `THREADS_TOOL_SEND_ALLOWLIST_ENTRY`. */
export const THREADS_TOOL_START_ALLOWLIST_ENTRY = "octant_threads.start";

export const MAX_COORDINATOR_WORKER_TITLE_LENGTH = 80;
export const MAX_COORDINATOR_WORKER_PROMPT_LENGTH = 4_000;
/** Maximum sibling worker dependencies one staged start may wait on. */
export const MAX_COORDINATOR_START_AFTER = 8;

/** The kind of work a worker does; `research` goes to the coordinator's Scout, not `start`. */
export const CoordinatorWorkerTask = Schema.Literals([
  "small-fix",
  "feature",
  "ui",
  "tests",
  "docs",
  "review",
]);
export type CoordinatorWorkerTask = typeof CoordinatorWorkerTask.Type;

/** How hard the work is; it picks the worker's role. */
export const CoordinatorWorkerSize = Schema.Literals(["quick", "normal", "hard"]);
export type CoordinatorWorkerSize = typeof CoordinatorWorkerSize.Type;

/**
 * The model roles a worker may run in, as the slot ids Settings stores them
 * under: Quick edit, Builder, Hard problems and Reviewer.
 */
export const CoordinatorWorkerRole = Schema.Literals(["quick", "default", "deep", "slow"]);
export type CoordinatorWorkerRole = typeof CoordinatorWorkerRole.Type;

/** The role names an agent writes in a `start` call, as the role card prints them. */
export const CoordinatorWorkerRoleName = Schema.Literals([
  "quick-edit",
  "builder",
  "hard-problems",
  "reviewer",
]);
export type CoordinatorWorkerRoleName = typeof CoordinatorWorkerRoleName.Type;

export const MAX_COORDINATOR_START_WHY_LENGTH = 200;
/**
 * Longer than any flow's name, so a wrong name is answered with the flows
 * (`flow-unknown`) and is not refused as a malformed input.
 */
export const MAX_COORDINATOR_START_FLOW_LENGTH = 200;

/** A worker the same coordinator started, as the roster names it (`<thread>@<project>` or the thread id). */
const WorkerReference = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(160));

const OrchestrationOptionId = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128));
const OrchestrationOptionValue = Schema.Union([
  Schema.String.check(Schema.isMaxLength(256)),
  Schema.Boolean,
]);
export const CoordinatorModelOptions = Schema.Record(
  OrchestrationOptionId,
  OrchestrationOptionValue,
).check(
  Schema.makeFilter((entries) => Object.keys(entries).length <= 32, {
    message: "Too many model options.",
  }),
);
export type CoordinatorModelOptions = typeof CoordinatorModelOptions.Type;

/** What a coordinator's agent passes to `start`; the host supplies everything else. */
export const CoordinatorStartInput = Schema.Struct({
  operation: Schema.Literal("start"),
  /** Another Project in the coordinator's scope; absent is its home Project. */
  projectId: Schema.optional(ProjectId),
  /** An extra folder the person chose in the scope, where the worker begins. */
  workingFolderId: Schema.optional(ProjectWorkingFolderId),
  title: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_COORDINATOR_WORKER_TITLE_LENGTH),
  ),
  prompt: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_COORDINATOR_WORKER_PROMPT_LENGTH),
  ),
  /**
   * A provider instance UUID or unique account display name (such as "Claude Aurora")
   * and model id. Read without roles, on linked starts, or as an explicit override with `why`.
   */
  providerInstanceId: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  ),
  modelId: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(256))),
  reasoning: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(64))),
  options: Schema.optional(CoordinatorModelOptions),
  level: Schema.optional(Schema.Literals(["approval-gated", "auto-accept-edits", "full-access"])),
  /** Required once roles are configured. */
  task: Schema.optional(CoordinatorWorkerTask),
  size: Schema.optional(CoordinatorWorkerSize),
  /** The earlier worker this one retries; it starts one tier above that worker. */
  retries: Schema.optional(WorkerReference),
  /** The worker a `review` reviews; the review prefers another provider. */
  reviews: Schema.optional(WorkerReference),
  risk: Schema.optional(Schema.Literal("high")),
  /** Overrides the role `size` picks; needs `why`. */
  role: Schema.optional(CoordinatorWorkerRoleName),
  /** A model handle from the role card (`b1`…); needs `why`. */
  model: Schema.optional(Schema.String.check(Schema.isPattern(/^b[1-9][0-9]{0,2}$/))),
  needsImages: Schema.optional(Schema.Boolean),
  why: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_COORDINATOR_START_WHY_LENGTH)),
  ),
  /**
   * The name of a review flow, matched without regard to case. Its Build role
   * stands in for the role `size` picks, and the worker is told its stages.
   */
  flow: Schema.optional(Schema.String.check(Schema.isMaxLength(MAX_COORDINATOR_START_FLOW_LENGTH))),
  /**
   * Earlier sibling workers of this coordinator that must settle before this
   * worker starts. When any listed worker is still open, the host queues the
   * start durably and dispatches it once every listed worker settles.
   */
  after: Schema.optional(
    Schema.Array(WorkerReference).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(MAX_COORDINATOR_START_AFTER),
    ),
  ),
  /**
   * Only valid when `after` names exactly one worker: start the new worker's
   * managed worktree from that settled worker's delivery branch instead of
   * the Project's base branch.
   */
  baseFromDependency: Schema.optional(Schema.Boolean),
});
export type CoordinatorStartInput = typeof CoordinatorStartInput.Type;
export const decodeCoordinatorStartInput = Schema.decodeUnknownSync(
  CoordinatorStartInput,
  STRICT_DECODE_OPTIONS,
);

/** Why a `start` call was refused; each is an answer the agent must handle. */
export const CoordinatorStartRefuseReason = Schema.Literals([
  "unauthorized",
  "policy",
  "limit-reached",
  "rate-limited",
  "provider-unavailable",
  "unavailable",
  "model-not-eligible",
  "no-eligible-model",
  "flow-unknown",
  "flow-unavailable",
]);
export type CoordinatorStartRefuseReason = typeof CoordinatorStartRefuseReason.Type;

/** The closed set of worker states a coordinator's roster and notices carry. */
export const CoordinatorWorkerState = Schema.Literals([
  "working",
  "waiting-for-person",
  "idle",
  "done",
]);
export type CoordinatorWorkerState = typeof CoordinatorWorkerState.Type;

/** Closed-set reason why a worker thread escalates back to its coordinator. */
export const CoordinatorEscalationKind = Schema.Literals([
  "blocked",
  "ambiguous",
  "scope-change",
  "needs-decision",
]);
export type CoordinatorEscalationKind = typeof CoordinatorEscalationKind.Type;

export const MAX_COORDINATOR_ESCALATION_SUMMARY_LENGTH = 400;
export const MAX_COORDINATOR_ESCALATION_OPTIONS = 6;
export const MAX_COORDINATOR_ESCALATION_OPTION_LENGTH = 120;

/** What a worker thread passes to `octant_threads` `escalate`. */
export const CoordinatorWorkerEscalationInput = Schema.Struct({
  operation: Schema.Literal("escalate"),
  kind: CoordinatorEscalationKind,
  summary: Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_COORDINATOR_ESCALATION_SUMMARY_LENGTH),
  ),
  options: Schema.optional(
    Schema.Array(
      Schema.Trimmed.check(
        Schema.isNonEmpty(),
        Schema.isMaxLength(MAX_COORDINATOR_ESCALATION_OPTION_LENGTH),
      ),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_COORDINATOR_ESCALATION_OPTIONS)),
  ),
});
export type CoordinatorWorkerEscalationInput = typeof CoordinatorWorkerEscalationInput.Type;
export const decodeCoordinatorWorkerEscalationInput = Schema.decodeUnknownSync(
  CoordinatorWorkerEscalationInput,
  STRICT_DECODE_OPTIONS,
);

/**
 * What a state notice to a coordinator says about one worker: a state the
 * roster carries, `continued-on-fallback` when the host moved a running
 * worker to the next model of its role because its own stopped, or
 * `escalated` when the worker explicitly escalated a blocker or decision.
 */
export const CoordinatorWorkerNotice = Schema.Literals([
  ...CoordinatorWorkerState.literals,
  "continued-on-fallback",
  "escalated",
]);
export type CoordinatorWorkerNotice = typeof CoordinatorWorkerNotice.Type;

/**
 * Where in its role's list the model a worker started on sits. `main` is the
 * role's first model; `fallback` the n-th one after it; `borrowed` a model
 * of another role's list because every model of this role was unavailable;
 * `chosen` a model the coordinator named by its handle; `person` a model a
 * person picked in the proposal review.
 */
export const CoordinatorWorkerChoiceRank = Schema.Union([
  Schema.Literals(["main", "chosen", "person"]),
  Schema.Struct({ fallback: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 })) }),
  Schema.Struct({
    borrowed: CoordinatorWorkerRole,
    /** Set when Hard problems borrowed Builder's list: a lower tier. */
    lowerTier: Schema.optional(Schema.Literal(true)),
  }),
]);
export type CoordinatorWorkerChoiceRank = typeof CoordinatorWorkerChoiceRank.Type;

export const MAX_COORDINATOR_CHOICE_REASON_LENGTH = 400;

/**
 * How the host chose a worker's model, journaled on the worker's own record
 * at creation (docs/design/coordinator-threads.md, Starting workers). The
 * reason is host-written from its own facts ("main at usage limit until
 * 14:00"); `why` is the coordinator's reason for an override, as it wrote it.
 * Never the prompt.
 *
 * `needsImages` and `reviewedProviderKind` are the start's own filters, kept
 * so a later move to the role's next model applies them again. `move` says
 * the host wrote this choice when it moved a running worker on: the model
 * stopped and the role's **Continue on the fallback** setting allowed it.
 */
export const CoordinatorWorkerChoice = Schema.Struct({
  role: CoordinatorWorkerRole,
  rank: CoordinatorWorkerChoiceRank,
  reason: Schema.optional(
    Schema.Trimmed.check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(MAX_COORDINATOR_CHOICE_REASON_LENGTH),
    ),
  ),
  why: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(MAX_COORDINATOR_START_WHY_LENGTH)),
  ),
  needsImages: Schema.optional(Schema.Literal(true)),
  reviewedProviderKind: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(128)),
  ),
  move: Schema.optional(Schema.Literal("continued-on-fallback")),
});
export type CoordinatorWorkerChoice = typeof CoordinatorWorkerChoice.Type;
