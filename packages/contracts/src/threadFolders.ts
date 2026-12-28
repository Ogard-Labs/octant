import { Schema } from "effect";
import { AggregateVersion, UtcTimestamp } from "./events";
import { ThreadRoute } from "./threadRoute";
import { ProjectId } from "./projects";
import { ProjectViewActivityPeriod, ProjectViewActivityRange } from "./projectView";
import { NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { SidebarThreadStatus } from "./sidebarThreadStatus";

const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));

export const MAX_THREAD_FOLDERS_PER_MODE = 120;
export const MAX_THREAD_FOLDER_NAME_LENGTH = 80;
export const MAX_THREAD_FOLDER_MEMBERSHIPS_PER_MODE = 4_000;
export const MAX_THREAD_FOLDER_RULE_IDS = 128;
export const MAX_THREAD_FOLDER_PROPOSAL_GROUPS = 40;
export const MAX_THREAD_FOLDER_PROPOSAL_THREADS = 400;

export const ThreadFolderId = brandedUuid("ThreadFolderId");
export type ThreadFolderId = typeof ThreadFolderId.Type;

export const ThreadFolderProposalId = brandedUuid("ThreadFolderProposalId");
export type ThreadFolderProposalId = typeof ThreadFolderProposalId.Type;

export const ThreadFolderUndoToken = brandedUuid("ThreadFolderUndoToken");
export type ThreadFolderUndoToken = typeof ThreadFolderUndoToken.Type;

export const ThreadFolderName = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_THREAD_FOLDER_NAME_LENGTH),
);
export type ThreadFolderName = typeof ThreadFolderName.Type;

/**
 * Curated semantic palette keys mapped to `--octant-palette-*` tokens in the
 * renderer. Storing token keys rather than hex strings keeps folder colours
 * readable across Light, Dark, Mono, and Increased Contrast.
 */
export const THREAD_FOLDER_COLOURS = [
  "neutral",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export const ThreadFolderColour = Schema.Literals(THREAD_FOLDER_COLOURS);
export type ThreadFolderColour = typeof ThreadFolderColour.Type;
export const DEFAULT_THREAD_FOLDER_COLOUR: ThreadFolderColour = "neutral";

export const THREAD_FOLDER_ICON_NAMES = [
  "folder",
  "inbox",
  "sparkles",
  "bug",
  "rocket",
  "wrench",
  "bookmark",
  "flag",
  "layers",
  "shield",
  "compass",
  "code",
  "terminal",
  "file-text",
  "git-branch",
  "star",
] as const;
export const ThreadFolderIconName = Schema.Literals(THREAD_FOLDER_ICON_NAMES);
export type ThreadFolderIconName = typeof ThreadFolderIconName.Type;

/**
 * A folder's mark in the sidebar: a named Lucide icon, a short emoji string, or
 * a 1-3 character monogram.
 */
export const ThreadFolderIcon = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("icon"),
    name: ThreadFolderIconName,
  }),
  Schema.Struct({
    kind: Schema.Literal("emoji"),
    emoji: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(16)),
  }),
  Schema.Struct({
    kind: Schema.Literal("monogram"),
    text: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(3)),
  }),
]);
export type ThreadFolderIcon = typeof ThreadFolderIcon.Type;
export const DEFAULT_THREAD_FOLDER_ICON: ThreadFolderIcon = { kind: "icon", name: "folder" };

/**
 * Rule that automatically collects matching threads into a folder. Reuses
 * Project View's activity window and sidebar thread status vocabulary so rules
 * stay aligned with sidebar filters. Empty arrays mean no constraint on that
 * axis.
 */
export const ThreadFolderRule = Schema.Struct({
  enabled: Schema.Boolean,
  projectIds: Schema.Array(ProjectId).check(Schema.isMaxLength(MAX_THREAD_FOLDER_RULE_IDS)),
  environmentIds: Schema.Array(NonEmptyTrimmedString).check(
    Schema.isMaxLength(MAX_THREAD_FOLDER_RULE_IDS),
  ),
  statuses: Schema.Array(SidebarThreadStatus).check(Schema.isMaxLength(16)),
  activity: ProjectViewActivityPeriod,
  activityRange: Schema.optional(ProjectViewActivityRange),
  branchPrefix: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120))),
  titleContains: Schema.optional(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120)),
  ),
});
export type ThreadFolderRule = typeof ThreadFolderRule.Type;

export const DEFAULT_THREAD_FOLDER_RULE: ThreadFolderRule = {
  enabled: false,
  projectIds: [],
  environmentIds: [],
  statuses: [],
  activity: "all",
};

export const ThreadFolder = Schema.Struct({
  id: ThreadFolderId,
  mode: ThreadRoute,
  name: ThreadFolderName,
  icon: ThreadFolderIcon,
  colour: ThreadFolderColour,
  pinned: Schema.Boolean,
  order: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  rule: Schema.optional(ThreadFolderRule),
  createdAt: UtcTimestamp,
  updatedAt: UtcTimestamp,
});
export type ThreadFolder = typeof ThreadFolder.Type;

/**
 * How a thread entered its folder. Tracking `"manual"` lets automatic folder
 * rules avoid overwriting the person's explicit filing choice.
 */
export const ThreadFolderAssignmentSource = Schema.Literals(["manual", "rule", "proposal"]);
export type ThreadFolderAssignmentSource = typeof ThreadFolderAssignmentSource.Type;

export const ThreadFolderMembership = Schema.Struct({
  threadId: NonEmptyTrimmedString,
  folderId: ThreadFolderId,
  assignedBy: ThreadFolderAssignmentSource,
  assignedAt: UtcTimestamp,
});
export type ThreadFolderMembership = typeof ThreadFolderMembership.Type;

/**
 * Durable per-mode folder state. Every thread belongs to at most one folder so
 * folder counts remain honest and unambiguous.
 */
export const ThreadFolderState = Schema.Struct({
  mode: ThreadRoute,
  folders: Schema.Array(ThreadFolder).check(
    Schema.isMaxLength(MAX_THREAD_FOLDERS_PER_MODE),
    Schema.makeFilter(
      (folders) => new Set(folders.map((folder) => String(folder.id))).size === folders.length,
      { message: "Thread folder ids must be unique within a mode." },
    ),
  ),
  memberships: Schema.Array(ThreadFolderMembership).check(
    Schema.isMaxLength(MAX_THREAD_FOLDER_MEMBERSHIPS_PER_MODE),
    Schema.makeFilter(
      (memberships) =>
        new Set(memberships.map((entry) => entry.threadId)).size === memberships.length,
      { message: "Each thread belongs to at most one folder." },
    ),
  ),
  version: AggregateVersion,
});
export type ThreadFolderState = typeof ThreadFolderState.Type;

export const ThreadFolderProposalGroup = Schema.Struct({
  groupId: NonEmptyTrimmedString,
  folderId: Schema.optional(ThreadFolderId),
  folderName: ThreadFolderName,
  icon: Schema.optional(ThreadFolderIcon),
  colour: Schema.optional(ThreadFolderColour),
  rationale: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(240))),
  threadIds: Schema.Array(NonEmptyTrimmedString).check(
    Schema.isMaxLength(MAX_THREAD_FOLDER_PROPOSAL_THREADS),
  ),
});
export type ThreadFolderProposalGroup = typeof ThreadFolderProposalGroup.Type;

export const ThreadFolderProposal = Schema.Struct({
  proposalId: ThreadFolderProposalId,
  mode: ThreadRoute,
  sourceThreadId: Schema.optional(NonEmptyTrimmedString),
  summary: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(320)),
  groups: Schema.Array(ThreadFolderProposalGroup).check(
    Schema.isNonEmpty(),
    Schema.isMaxLength(MAX_THREAD_FOLDER_PROPOSAL_GROUPS),
  ),
  createdAt: UtcTimestamp,
});
export type ThreadFolderProposal = typeof ThreadFolderProposal.Type;

export const ThreadFolderUndoSnapshot = Schema.Struct({
  undoToken: ThreadFolderUndoToken,
  mode: ThreadRoute,
  summary: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(320)),
  previousFolders: Schema.Array(ThreadFolder),
  previousMemberships: Schema.Array(ThreadFolderMembership),
  createdAt: UtcTimestamp,
});
export type ThreadFolderUndoSnapshot = typeof ThreadFolderUndoSnapshot.Type;

export const ThreadFolderMoveDirection = Schema.Literals(["up", "down"]);
export type ThreadFolderMoveDirection = typeof ThreadFolderMoveDirection.Type;

export const ThreadFolderCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("create-folder"),
    mode: ThreadRoute,
    name: ThreadFolderName,
    icon: Schema.optional(ThreadFolderIcon),
    colour: Schema.optional(ThreadFolderColour),
    pinned: Schema.optional(Schema.Boolean),
    rule: Schema.optional(ThreadFolderRule),
  }),
  Schema.Struct({
    kind: Schema.Literal("update-folder"),
    mode: ThreadRoute,
    folderId: ThreadFolderId,
    name: Schema.optional(ThreadFolderName),
    icon: Schema.optional(ThreadFolderIcon),
    colour: Schema.optional(ThreadFolderColour),
    pinned: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    kind: Schema.Literal("delete-folder"),
    mode: ThreadRoute,
    folderId: ThreadFolderId,
  }),
  Schema.Struct({
    kind: Schema.Literal("reorder-folders"),
    mode: ThreadRoute,
    orderedFolderIds: Schema.Array(ThreadFolderId).check(
      Schema.isMaxLength(MAX_THREAD_FOLDERS_PER_MODE),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("move-folder"),
    mode: ThreadRoute,
    folderId: ThreadFolderId,
    direction: ThreadFolderMoveDirection,
  }),
  Schema.Struct({
    kind: Schema.Literal("set-folder-pinned"),
    mode: ThreadRoute,
    folderId: ThreadFolderId,
    pinned: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("assign-thread"),
    mode: ThreadRoute,
    threadId: NonEmptyTrimmedString,
    folderId: ThreadFolderId,
  }),
  Schema.Struct({
    kind: Schema.Literal("assign-threads"),
    mode: ThreadRoute,
    threadIds: Schema.Array(NonEmptyTrimmedString).check(
      Schema.isNonEmpty(),
      Schema.isMaxLength(MAX_THREAD_FOLDER_PROPOSAL_THREADS),
    ),
    folderId: ThreadFolderId,
  }),
  Schema.Struct({
    kind: Schema.Literal("unassign-thread"),
    mode: ThreadRoute,
    threadId: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    kind: Schema.Literal("save-folder-rule"),
    mode: ThreadRoute,
    folderId: ThreadFolderId,
    rule: Schema.NullOr(ThreadFolderRule),
    applyToExisting: Schema.optional(Schema.Boolean),
  }),
]);
export type ThreadFolderCommand = typeof ThreadFolderCommand.Type;

export const ThreadFolderRulePreviewRequest = Schema.Struct({
  mode: ThreadRoute,
  folderId: Schema.optional(ThreadFolderId),
  rule: ThreadFolderRule,
});
export type ThreadFolderRulePreviewRequest = typeof ThreadFolderRulePreviewRequest.Type;

export const ThreadFolderRulePreviewResponse = Schema.Struct({
  matchingThreadIds: Schema.Array(NonEmptyTrimmedString),
  newlyMatchedThreadIds: Schema.Array(NonEmptyTrimmedString),
  alreadyInFolderThreadIds: Schema.Array(NonEmptyTrimmedString),
  skippedManualThreadIds: Schema.Array(NonEmptyTrimmedString),
  skippedPinnedThreadIds: Schema.Array(NonEmptyTrimmedString),
});
export type ThreadFolderRulePreviewResponse = typeof ThreadFolderRulePreviewResponse.Type;

export const ThreadFolderRelatedSuggestion = Schema.Struct({
  threadId: NonEmptyTrimmedString,
  reason: NonEmptyTrimmedString,
});
export type ThreadFolderRelatedSuggestion = typeof ThreadFolderRelatedSuggestion.Type;

export const ThreadFolderRelatedSuggestionsRequest = Schema.Struct({
  mode: ThreadRoute,
  folderId: ThreadFolderId,
});
export type ThreadFolderRelatedSuggestionsRequest =
  typeof ThreadFolderRelatedSuggestionsRequest.Type;

export const ThreadFolderRelatedSuggestionsResponse = Schema.Struct({
  folderId: ThreadFolderId,
  suggestions: Schema.Array(ThreadFolderRelatedSuggestion),
});
export type ThreadFolderRelatedSuggestionsResponse =
  typeof ThreadFolderRelatedSuggestionsResponse.Type;

export const ThreadFolderProposalListResponse = Schema.Struct({
  proposals: Schema.Array(ThreadFolderProposal),
});
export type ThreadFolderProposalListResponse = typeof ThreadFolderProposalListResponse.Type;

export const ThreadFolderProposalDecisionRequest = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("approve"),
    proposalId: ThreadFolderProposalId,
    groups: Schema.Array(ThreadFolderProposalGroup).check(
      Schema.isMaxLength(MAX_THREAD_FOLDER_PROPOSAL_GROUPS),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("dismiss"),
    proposalId: ThreadFolderProposalId,
  }),
]);
export type ThreadFolderProposalDecisionRequest = typeof ThreadFolderProposalDecisionRequest.Type;

export const ThreadFolderProposalDecisionResponse = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("approved"),
    proposalId: ThreadFolderProposalId,
    state: ThreadFolderState,
    undoToken: ThreadFolderUndoToken,
    summary: NonEmptyTrimmedString,
  }),
  Schema.Struct({
    status: Schema.Literal("dismissed"),
    proposalId: ThreadFolderProposalId,
  }),
]);
export type ThreadFolderProposalDecisionResponse = typeof ThreadFolderProposalDecisionResponse.Type;

export const ThreadFolderUndoRequest = Schema.Struct({
  mode: ThreadRoute,
  undoToken: ThreadFolderUndoToken,
});
export type ThreadFolderUndoRequest = typeof ThreadFolderUndoRequest.Type;

export const ThreadFolderUndoResponse = Schema.Struct({
  state: ThreadFolderState,
});
export type ThreadFolderUndoResponse = typeof ThreadFolderUndoResponse.Type;

/** Journal payload recorded whenever a mode's folder state changes. */
export const ThreadFolderStateReplaced = Schema.Struct({
  mode: ThreadRoute,
  folders: Schema.Array(ThreadFolder).check(Schema.isMaxLength(MAX_THREAD_FOLDERS_PER_MODE)),
  memberships: Schema.Array(ThreadFolderMembership).check(
    Schema.isMaxLength(MAX_THREAD_FOLDER_MEMBERSHIPS_PER_MODE),
  ),
});
export type ThreadFolderStateReplaced = typeof ThreadFolderStateReplaced.Type;

export const decodeThreadFolderId = Schema.decodeUnknownSync(ThreadFolderId, STRICT_DECODE_OPTIONS);
export const decodeThreadFolderProposalId = Schema.decodeUnknownSync(
  ThreadFolderProposalId,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderUndoToken = Schema.decodeUnknownSync(
  ThreadFolderUndoToken,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderIcon = Schema.decodeUnknownSync(
  ThreadFolderIcon,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderColour = Schema.decodeUnknownSync(
  ThreadFolderColour,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderRule = Schema.decodeUnknownSync(
  ThreadFolderRule,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolder = Schema.decodeUnknownSync(ThreadFolder, STRICT_DECODE_OPTIONS);
export const decodeThreadFolderState = Schema.decodeUnknownSync(
  ThreadFolderState,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderProposal = Schema.decodeUnknownSync(
  ThreadFolderProposal,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderCommand = Schema.decodeUnknownSync(
  ThreadFolderCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderRulePreviewRequest = Schema.decodeUnknownSync(
  ThreadFolderRulePreviewRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderRulePreviewResponse = Schema.decodeUnknownSync(
  ThreadFolderRulePreviewResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderRelatedSuggestionsRequest = Schema.decodeUnknownSync(
  ThreadFolderRelatedSuggestionsRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderRelatedSuggestionsResponse = Schema.decodeUnknownSync(
  ThreadFolderRelatedSuggestionsResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderProposalListResponse = Schema.decodeUnknownSync(
  ThreadFolderProposalListResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderProposalDecisionRequest = Schema.decodeUnknownSync(
  ThreadFolderProposalDecisionRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderProposalDecisionResponse = Schema.decodeUnknownSync(
  ThreadFolderProposalDecisionResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderUndoRequest = Schema.decodeUnknownSync(
  ThreadFolderUndoRequest,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderUndoResponse = Schema.decodeUnknownSync(
  ThreadFolderUndoResponse,
  STRICT_DECODE_OPTIONS,
);
export const decodeThreadFolderStateReplaced = Schema.decodeUnknownSync(
  ThreadFolderStateReplaced,
  STRICT_DECODE_OPTIONS,
);
