/**
 * The public, provider-neutral platform tool port.
 *
 * Platform tool plugins (built-in or third-party) compose their tool
 * definitions and execution solely over a turn-scoped `PlatformToolHostPort`.
 * All authoritative boundaries remain host-owned:
 * - window/thread authority and live turn admission,
 * - persistence, project/theme/environment command execution, and git cloning,
 * - workspace file confinement, HTML sandboxing, and inline canvas rendering,
 * - secret redaction and journaled mid-turn conversation delivery,
 * - user confirmation cards below Full access.
 */
import type { ThreadRoute, ProviderToolDefinition, ProviderToolImage } from "@octant/contracts";
import type {
  ThreadFolderColour,
  ThreadFolderIcon,
  ThreadFolderId,
  ThreadFolderProposalGroup,
  ThreadFolderProposalId,
} from "@octant/contracts/thread-folders";
import { Schema } from "effect";

export const PLATFORM_TOOL_CONTRIBUTION_KIND = "platform-tool" as const;
export type PlatformToolContributionKind = typeof PLATFORM_TOOL_CONTRIBUTION_KIND;

export type PlatformToolConfirmOutcome =
  | "approved"
  | "denied"
  | "cancelled"
  | "expired"
  | "unavailable";

export interface PlatformToolTurnContext {
  readonly mode: ThreadRoute;
  /** Live check for whether this turn is currently in Plan mode. */
  readonly inPlan: () => boolean;
  /** Live check for whether this turn is currently at Full access. */
  readonly fullAccess: () => boolean;
  /**
   * Live check for whether this turn's thread runs under Strict. Absent reads
   * as Strict, so a host that cannot tell keeps every ask.
   */
  readonly strict?: () => boolean;
  /** Live check for whether the turn's window/thread still holds authority. */
  readonly allowed: (toolName?: string) => boolean;
}

export interface PlatformToolCallInput {
  readonly name: string;
  readonly inputJson: string;
  readonly signal?: AbortSignal;
}

export interface PlatformToolResult {
  readonly result: unknown;
  readonly isError?: boolean;
  readonly images?: ReadonlyArray<ProviderToolImage>;
  /**
   * Set only by a host-owned bridge when the host itself refused the call
   * before or instead of returning plugin-produced output. Contributed tool
   * wrappers strip any plugin-supplied value so plugins cannot forge a refusal.
   */
  readonly hostRefused?: true;
}

export interface PlatformToolSet {
  readonly definitions: ReadonlyArray<ProviderToolDefinition>;
  readonly execute: (call: PlatformToolCallInput) => Promise<PlatformToolResult>;
  readonly close: () => Promise<void> | void;
}

/** Capability-scoped host port for Project listing, inspection, and lifecycle commands. */
export interface PlatformProjectsHostPort {
  readonly list: (input: { readonly cursor?: number; readonly limit?: number }) => Promise<
    | {
        readonly status: "listed";
        readonly total: number;
        readonly projects: ReadonlyArray<Readonly<Record<string, unknown>>>;
        readonly nextCursor?: number;
      }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  readonly read: (
    projectId: string,
  ) => Promise<
    | { readonly status: "read"; readonly project: Readonly<Record<string, unknown>> }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  readonly create: (
    input: {
      readonly title: string;
      readonly type: ThreadRoute;
      readonly workspaceRoot?: string;
      readonly createWorkspaceRootIfMissing?: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "created"; readonly result: unknown }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  readonly update: (
    input: {
      readonly projectId: string;
      readonly title?: string;
      readonly archived?: boolean;
      readonly defaultThreadEnvMode?: "local" | "worktree";
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "updated"; readonly result: unknown }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  readonly delete: (
    input: {
      readonly projectId: string;
      readonly force?: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "deleted"; readonly projectId: string; readonly result: unknown }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  readonly clone: (
    input: {
      readonly remoteUrl: string;
      readonly destinationPath: string;
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "cloned"; readonly path: string; readonly remoteUrl: string }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
}

export interface PlatformEnvironmentPreferencesPatch {
  readonly defaultThreadEnvMode?: "local" | "worktree";
  readonly newWorktreesStartFromOrigin?: boolean;
  readonly enableProviderUpdateChecks?: boolean;
  readonly backgroundActivityProfile?: "balanced" | "performance" | "battery-saver";
  readonly sourceControlWritingStyle?: {
    readonly mode?: "repo_conventions" | "conventional_commits" | "custom";
    readonly customInstructions?: string;
    readonly followChangeRequestTemplates?: boolean;
  };
}

/** A level a thread can run at, as a computer's grant to another computer names it. */
export type PlatformEnvironmentLinkLevel =
  | "plan"
  | "ask-first"
  | "auto-accept-edits"
  | "auto"
  | "full-access";

/**
 * An agent's request that the person link another computer. It links
 * nothing: the host shows the person a card, and the person picks the
 * computer and the level.
 */
export interface PlatformEnvironmentLinkRequest {
  /** A computer the hub already lists, when the agent means one. */
  readonly memberId?: string;
  /** An address the person gave (Tailscale, LAN or loopback), never a guessed one. */
  readonly address?: string;
  /** The person's own words for the computer. */
  readonly name: string;
  /** One sentence on why the agent asks. */
  readonly reason: string;
  readonly level?: PlatformEnvironmentLinkLevel;
}

/** Capability-scoped host port for reading host identity/settings and updating environment preferences. */
export interface PlatformEnvironmentHostPort {
  readonly read: () => Promise<Readonly<Record<string, unknown>>>;
  readonly updatePreferences?: (
    patch: PlatformEnvironmentPreferencesPatch,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "updated"; readonly preferences: Readonly<Record<string, unknown>> }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  /**
   * Shows the person a card asking to link a computer and answers at once;
   * the person's answer reaches the thread later.
   */
  readonly link?: (
    request: PlatformEnvironmentLinkRequest,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "pending"; readonly requestId: string }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
  /** Does what the person's own action for that computer does here: Remove, or forgetting its grants. */
  readonly forget?: (
    input: { readonly memberId: string },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "forgotten"; readonly memberId: string }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
}

export interface PlatformThemeOverrideInput {
  readonly tokenId: string;
  readonly value: string;
  readonly mode?: "light" | "dark";
}

export interface PlatformThemeSetRequest {
  readonly themeId?: string;
  readonly appearance?: "light" | "dark" | "system";
  readonly semanticOverrides?: ReadonlyArray<PlatformThemeOverrideInput>;
  readonly clearOverrides?: boolean;
}

/** Capability-scoped host port for reading and updating Octant's appearance/theme. */
export interface PlatformThemeHostPort {
  readonly read: () =>
    | Promise<Readonly<Record<string, unknown>>>
    | Readonly<Record<string, unknown>>;
  readonly set: (
    request: PlatformThemeSetRequest,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "updated"; readonly theme: Readonly<Record<string, unknown>> }
    | { readonly status: "refused"; readonly error: string; readonly message?: string }
  >;
}

export interface PlatformHtmlPreviewOutcome {
  readonly status: "previewed";
  readonly contentHeight: number;
  readonly width: number;
  readonly appearance: "dark" | "light";
  /** The page from top to bottom, one picture after the other. */
  readonly images?: ReadonlyArray<ProviderToolImage>;
  readonly consoleOutput?: ReadonlyArray<string>;
  readonly warnings?: ReadonlyArray<string>;
}

export interface PlatformHtmlVisualSource {
  readonly html: string;
  /** Workspace-relative parent of a file source. Inline HTML resolves from the workspace root. */
  readonly baseDir?: string;
}

/** Capability-scoped host port for sandboxed HTML preview and inline thread rendering. */
export interface PlatformHtmlVisualHostPort {
  readonly readSource: (input: {
    readonly html?: string;
    readonly path?: string;
  }) => Promise<
    | (PlatformHtmlVisualSource & { readonly ok: true })
    | { readonly ok: false; readonly error: string; readonly message: string }
  >;
  readonly preview: (
    input: PlatformHtmlVisualSource & {
      readonly width: number;
      readonly appearance: "dark" | "light";
      readonly publicAssets?: ReadonlyArray<string>;
    },
    signal?: AbortSignal,
  ) => Promise<
    PlatformHtmlPreviewOutcome | { readonly status: "unavailable"; readonly message: string }
  >;
  readonly render: (
    input: PlatformHtmlVisualSource & {
      readonly title: string;
      readonly height: number;
    },
    signal?: AbortSignal,
  ) => Promise<
    | { readonly status: "rendered"; readonly canvasId: string; readonly versionId?: string }
    | { readonly status: "refused"; readonly message: string }
  >;
}

const documentHandle = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,256}$/));
const documentRegion = {
  opaqueRef: documentHandle,
  revision: documentHandle,
  text: Schema.String.check(Schema.isMaxLength(65_536)),
};
const strictDocumentFields = { onExcessProperty: "error" } as const;

/** One whole native region. The host binds opaqueRef to both the item and anchor. */
export const PlatformSelectedDocumentReadOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("read"),
    kind: Schema.Literals(["paragraph", "formula", "shape"]),
    ...documentRegion,
  }),
  Schema.Struct({ status: Schema.Literal("refused") }),
]);
export type PlatformSelectedDocumentReadOutcome = typeof PlatformSelectedDocumentReadOutcome.Type;
export const decodePlatformSelectedDocumentReadOutcome = Schema.decodeUnknownResult(
  PlatformSelectedDocumentReadOutcome,
  strictDocumentFields,
);

/** Echo both host-issued handles from read and supply only the new text. */
export const PlatformSelectedDocumentReplaceInput = Schema.Struct(documentRegion);
export type PlatformSelectedDocumentReplaceInput = typeof PlatformSelectedDocumentReplaceInput.Type;
export const decodePlatformSelectedDocumentReplaceInput = Schema.decodeUnknownResult(
  PlatformSelectedDocumentReplaceInput,
  strictDocumentFields,
);

/** Only verified same-item read-back yields a new revision. Never retry an unconfirmed write. */
export const PlatformSelectedDocumentReplaceOutcome = Schema.Union([
  Schema.Struct({ status: Schema.Literal("replaced"), revision: documentHandle }),
  Schema.Struct({ status: Schema.Literals(["refused", "conflict", "unconfirmed"]) }),
]);
export type PlatformSelectedDocumentReplaceOutcome =
  typeof PlatformSelectedDocumentReplaceOutcome.Type;
export const decodePlatformSelectedDocumentReplaceOutcome = Schema.decodeUnknownResult(
  PlatformSelectedDocumentReplaceOutcome,
  strictDocumentFields,
);

/**
 * One explicit selection on a live local folder or checkout turn. Decoding grants
 * no authority. The host rechecks the tool, turn, agent grant, selection and
 * approval for each operation, after waits and before returning content.
 */
export interface PlatformSelectedDocumentHostPort {
  /** Plan requires a separately approved read under an existing read-only grant. */
  readonly read: (signal?: AbortSignal) => Promise<PlatformSelectedDocumentReadOutcome>;
  /** Absent in Plan and unless the provider can enforce the revision at final commit. */
  readonly replace?: (
    input: PlatformSelectedDocumentReplaceInput,
    signal?: AbortSignal,
  ) => Promise<PlatformSelectedDocumentReplaceOutcome>;
}

/** Capability-scoped host port for submitting schema-validated structured turn outputs. */
export interface PlatformStructuredOutputHostPort {
  readonly submit: (json: string) => Promise<
    | { readonly status: "submitted"; readonly value: unknown }
    | {
        readonly status: "rejected";
        readonly error: string;
        readonly message: string;
        readonly errors?: ReadonlyArray<string>;
      }
  >;
}

/** Capability-scoped host port for journaled mid-turn verbatim Markdown delivery. */
export interface PlatformMidTurnMessageHostPort {
  readonly deliver: (
    message: string,
  ) => Promise<
    | { readonly status: "sent"; readonly bytes: number }
    | { readonly status: "refused"; readonly error: string; readonly message: string }
  >;
}

/** What a playbook operation answers: a host receipt, or a refusal naming why. */
export type PlatformPlaybookOutcome =
  | { readonly status: "ok"; readonly result: Readonly<Record<string, unknown>> }
  | {
      readonly status: "refused";
      readonly error: string;
      readonly message: string;
      readonly details?: ReadonlyArray<string>;
    };

/**
 * Capability-scoped host port for a coordinator's playbooks. The host binds it
 * to the calling coordinator and its Project, so no input names a thread,
 * Project, level or model, and a run starts no helper or turn.
 */
export interface PlatformPlaybooksHostPort {
  readonly list: () => Promise<PlatformPlaybookOutcome>;
  readonly read: (input: {
    readonly name?: string;
    readonly playbookRunId?: string;
    /** With `playbookRunId`: that one step's definition, state and result. */
    readonly step?: number;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly save: (input: {
    readonly name: string;
    readonly steps: ReadonlyArray<unknown>;
    readonly replace: boolean;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly delete: (input: { readonly name: string }) => Promise<PlatformPlaybookOutcome>;
  readonly run: (input: { readonly name: string }) => Promise<PlatformPlaybookOutcome>;
  readonly begin: (input: {
    readonly playbookRunId: string;
    readonly step: number;
    readonly helperRunId?: string;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly complete: (input: {
    readonly playbookRunId: string;
    readonly step: number;
    readonly json: string;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly fail: (input: {
    readonly playbookRunId: string;
    readonly step: number;
    readonly reason: string;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly stop: (input: { readonly playbookRunId: string }) => Promise<PlatformPlaybookOutcome>;
  readonly ask: (input: {
    readonly playbookRunId: string;
    readonly step: number;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly answer: (input: {
    readonly playbookRunId: string;
    readonly step: number;
    readonly choice: string;
    readonly reason?: string;
  }) => Promise<PlatformPlaybookOutcome>;
  readonly withdraw: (input: {
    readonly playbookRunId: string;
    readonly step: number;
  }) => Promise<PlatformPlaybookOutcome>;
}

/** What a workflows operation answers: a page or receipt, or a refusal naming why. */
export type PlatformWorkflowsOutcome =
  | { readonly status: "ok"; readonly result: Readonly<Record<string, unknown>> }
  | { readonly status: "refused"; readonly error: string; readonly message: string };

/**
 * Capability-scoped host port for the Project's workflows. The host binds it to
 * the calling thread and its Project, so no input names a thread, Project or level.
 */
export interface PlatformWorkflowsHostPort {
  readonly list: (input: { readonly cursor?: string }) => Promise<PlatformWorkflowsOutcome>;
  readonly validate: (input: { readonly file: string }) => Promise<PlatformWorkflowsOutcome>;
  readonly start: (
    input: { readonly workflow: string; readonly input?: unknown; readonly key: string },
    signal?: AbortSignal,
  ) => Promise<PlatformWorkflowsOutcome>;
  readonly runs: (input: { readonly cursor?: string }) => Promise<PlatformWorkflowsOutcome>;
  readonly run: (input: {
    readonly runId: string;
    readonly cursor?: string;
  }) => Promise<PlatformWorkflowsOutcome>;
  readonly step: (input: {
    readonly runId: string;
    readonly seq: number;
    readonly offset?: number;
  }) => Promise<PlatformWorkflowsOutcome>;
  readonly result: (input: {
    readonly runId: string;
    readonly offset?: number;
  }) => Promise<PlatformWorkflowsOutcome>;
  readonly signal: (
    input: {
      readonly runId: string;
      readonly waitId: string;
      readonly value: unknown;
      readonly signalId: string;
    },
    signal?: AbortSignal,
  ) => Promise<PlatformWorkflowsOutcome>;
  readonly cancel: (input: {
    readonly runId: string;
    readonly reason?: string;
  }) => Promise<PlatformWorkflowsOutcome>;
}

/** One ordered step inside a proposed ThreadPlan. */
export interface PlatformPlanProposalStepInput {
  readonly title: string;
  readonly rationale?: string;
}

/** Structured plan submitted by a built-in or contributed platform tool while in Plan mode. */
export interface PlatformPlanProposalInput {
  readonly title: string;
  readonly summary?: string;
  readonly steps: ReadonlyArray<PlatformPlanProposalStepInput>;
}

/**
 * Host outcome after validating, durably recording, and putting a proposed
 * ThreadPlan before the person on the Approve plan card.
 */
export type PlatformPlanProposalOutcome =
  | {
      readonly status: "approved";
      readonly planId: string;
      readonly revisionId: string;
      readonly nextLevel: string;
    }
  | {
      readonly status: "changes-requested";
      readonly planId: string;
      readonly revisionId: string;
      readonly feedback: string;
    }
  | {
      readonly status: "declined";
      readonly planId: string;
      readonly revisionId: string;
    }
  | {
      readonly status: "cancelled";
      readonly planId: string;
      readonly revisionId: string;
    }
  | {
      readonly status: "refused" | "invalid" | "failed" | "unavailable";
      readonly message: string;
      readonly planId?: string;
      readonly revisionId?: string;
    };

/**
 * Capability-scoped host port for proposing a structured ThreadPlan while in
 * Plan mode and waiting on the person's Approve plan card. The host retains
 * ThreadPlan persistence, secret redaction, review-size bounds, authority
 * checks, and level transitions.
 */
export interface PlatformPlanProposalHostPort {
  readonly propose: (
    input: PlatformPlanProposalInput,
    signal?: AbortSignal,
  ) => Promise<PlatformPlanProposalOutcome>;
}

/** One existing sidebar thread folder surfaced to folder-organizing tools. */
export interface PlatformThreadFolderSummary {
  readonly id: ThreadFolderId;
  readonly name: string;
  readonly colour: ThreadFolderColour;
  readonly icon: ThreadFolderIcon;
  readonly pinned: boolean;
  readonly threadCount: number;
}

/** One open sidebar thread surfaced to folder-organizing tools. */
export interface PlatformThreadFolderOpenThread {
  readonly threadId: string;
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string;
  readonly projectName?: string;
  readonly branch?: string;
  readonly pinned: boolean;
  readonly updatedAt: string;
  readonly folderId?: ThreadFolderId;
  readonly folderName?: string;
}

/** Host outcome when inspecting open sidebar threads and existing folders. */
export type PlatformThreadFolderReadOutcome =
  | {
      readonly status: "ok";
      readonly mode: ThreadRoute;
      readonly folders: ReadonlyArray<PlatformThreadFolderSummary>;
      readonly threads: ReadonlyArray<PlatformThreadFolderOpenThread>;
    }
  | {
      readonly status:
        | "disabled"
        | "refused"
        | "invalid"
        | "not-found"
        | "conflict"
        | "unavailable"
        | "failed";
      readonly message: string;
    };

/** One proposed folder grouping submitted to `file_threads`. */
export interface PlatformThreadFolderProposalGroupInput {
  readonly folderId?: ThreadFolderId;
  readonly folderName: string;
  readonly icon?: ThreadFolderIcon;
  readonly colour?: ThreadFolderColour;
  readonly rationale?: string;
  readonly threadIds: ReadonlyArray<string>;
}

/** Structured folder-organization proposal submitted to the host approval card. */
export interface PlatformThreadFolderProposalInput {
  readonly mode: ThreadRoute;
  readonly summary: string;
  readonly groups: ReadonlyArray<PlatformThreadFolderProposalGroupInput>;
}

/** Host outcome after validating and staging a folder-organization proposal card. */
export type PlatformThreadFolderProposalOutcome =
  | {
      readonly status: "proposed";
      readonly proposalId: ThreadFolderProposalId;
      readonly mode: ThreadRoute;
      readonly summary: string;
      readonly groupCount: number;
      readonly threadCount: number;
      readonly groups: ReadonlyArray<ThreadFolderProposalGroup>;
    }
  | {
      readonly status:
        | "disabled"
        | "refused"
        | "invalid"
        | "not-found"
        | "conflict"
        | "unavailable"
        | "failed";
      readonly message: string;
    };

/**
 * Capability-scoped host port for reading open sidebar threads and proposing
 * sidebar folder organization cards. Persistence, thread-folder settings,
 * window authority, and approval enforcement stay host-owned.
 */
export interface PlatformThreadFolderHostPort {
  /** Default sidebar mode when the tool call omits `mode` (defaults to `port.turn.mode`). */
  readonly defaultMode?: ThreadRoute;
  readonly isAvailable: () => boolean;
  readonly readOpenThreads: (mode: ThreadRoute) => PlatformThreadFolderReadOutcome;
  readonly createProposal: (
    input: PlatformThreadFolderProposalInput,
  ) => PlatformThreadFolderProposalOutcome;
}

/** One Project connector override change suggested by `octant_connectors`. */
export interface PlatformConnectorsSuggestChange {
  readonly extensionId: string;
  readonly mode: "inherit" | "pin" | "suppress";
}

/**
 * Capability-scoped host port for inspecting the calling thread's relevant
 * connectors and suggesting a single Project override or strict 1-for-1
 * substitution for person review. Thread/Project identity, eligibility,
 * redaction, proposal storage, and confirmation remain strictly host-owned.
 */
export interface PlatformConnectorsHostPort {
  /** Whether `suggest` is offered on this turn (attended Work/Code only; false in Chat). */
  readonly canSuggest: boolean;
  readonly inspect: () => Promise<
    | { readonly status: "ok"; readonly result: Readonly<Record<string, unknown>> }
    | { readonly status: "refused"; readonly error: string; readonly message: string }
  >;
  readonly suggest?: (input: {
    readonly changes: ReadonlyArray<PlatformConnectorsSuggestChange>;
    readonly reason: string;
  }) => Promise<
    | {
        readonly status: "proposed";
        readonly proposalId: string;
        readonly summary: string;
        readonly expiresAt: string;
      }
    | { readonly status: "refused"; readonly error: string; readonly message: string }
  >;
}

/**
 * Capability-scoped turn port handed to built-in and contributed platform tool plugins.
 * Exposes no window id, thread id, filesystem handle, persistence handle, or raw host service.
 */
export interface PlatformToolHostPort {
  readonly turn: PlatformToolTurnContext;
  readonly confirm?: (summary: string, signal?: AbortSignal) => Promise<PlatformToolConfirmOutcome>;
  readonly projects?: PlatformProjectsHostPort;
  readonly environment?: PlatformEnvironmentHostPort;
  readonly theme?: PlatformThemeHostPort;
  readonly html?: PlatformHtmlVisualHostPort;
  /** Absent unless the host admits this tool for the selected native region. */
  readonly selectedDocument?: PlatformSelectedDocumentHostPort;
  readonly structuredOutput?: PlatformStructuredOutputHostPort;
  readonly midTurnMessage?: PlatformMidTurnMessageHostPort;
  /** Present only on a coordinator's checkout turn. */
  readonly playbooks?: PlatformPlaybooksHostPort;
  /** Present only on folder and checkout turns in a window's scope or for a device paired at Full, while Workflows is on and the platform is supported. */
  readonly workflows?: PlatformWorkflowsHostPort;
  /** Present only on interactive checkout and folder turns that may propose a ThreadPlan in Plan mode. */
  readonly planProposal?: PlatformPlanProposalHostPort;
  /** Present only when sidebar thread folders and agent proposals are both turned on. */
  readonly threadFolders?: PlatformThreadFolderHostPort;
  /** Present only on attended lead turns; omitted from child runs, host-owned turns, and restricted devices. */
  readonly connectors?: PlatformConnectorsHostPort;
}

export interface PlatformToolPluginDefinition {
  readonly kind: PlatformToolContributionKind;
  readonly id: string;
  readonly modes: ReadonlyArray<ThreadRoute>;
  readonly createTools: (port: PlatformToolHostPort) => PlatformToolSet | undefined;
}
