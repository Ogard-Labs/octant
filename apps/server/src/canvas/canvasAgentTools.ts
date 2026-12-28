import { THREAD_WORKSPACE, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  CanvasBlock,
  CanvasImageBlock,
  CanvasDesignFrameCustomSize,
  CANVAS_DESIGN_ASSET_MAX_BYTES,
  CANVAS_DESIGN_ASSETS_MAX_BYTES,
  CANVAS_MAX_DESIGN_ASSETS,
  CANVAS_MAX_DESIGN_DATA_SOURCES,
  CANVAS_MAX_DESIGN_MARKUP_LENGTH,
  CANVAS_MAX_DESIGN_MOTION_SECONDS,
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasBlock,
  decodeCanvasBlockEdit,
  canvasCommentAnchorBlockIds,
  decodeCanvasCommentAnchor,
  decodeCanvasId,
  CANVAS_COMMENT_BODY_MAX_CHARS,
  type CanvasActor,
  type CanvasBlockEdit,
  type CanvasChoiceAnswer,
  type CanvasCommentAnchor,
  type CanvasDesignBrand,
  type CanvasDocumentRecipe,
  type CanvasId,
  type CanvasPresentation,
  type CanvasDefinition,
  type CanvasProvenance,
  type ThreadWithoutFolder,
  type HostId,
  type PermissionPersistence,
  type ProviderExecutionPolicy,
  type ProviderToolImage,
  type ThreadCanvasPreviewReceipt,
  type WindowId,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import { Schema } from "effect";
import type { CanvasWorkspaceScope } from "@octant/contracts/canvas-cards";
import type { ChildCanvasWorkspaceResolution } from "./childCanvasWorkspace";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { ReaderMarking } from "../context/inheritedExternalContentMark";
import type { CanvasService } from "./canvasService";
import type {
  AgentCanvasComment,
  AgentCanvasCommentOutcome,
  CanvasCommentAgentRequestView,
} from "./canvasCommentService";
import type {
  CanvasPreviewImageOmitted,
  CanvasPreviewOutcome,
  CanvasPreviewService,
  CanvasPreviewWidth,
} from "./canvasPreviewService";
import { inTreeCanvasDocumentRecipes } from "./canvasDocumentRecipes";
import {
  importCanvasMermaid,
  isCanvasMermaidLanguage,
  type CanvasMermaidRefusalReason,
} from "@octant/domain/canvas-mermaid-import";
import {
  loginSequenceExample,
  orderStateExample,
  orderSchemaExample,
  supportFlowExample,
  releaseMindmapExample,
  chartExamples,
  mockupExamples,
  appWindowPrototypeExample,
  cartPrototypeExample,
  onboardingFlowExample,
  launchDeckExample,
  searchSpecExample,
  treemapExamples,
  heatmapExamples,
  barListExamples,
  comparisonMatrixExamples,
  mathExamples,
  metricExamples,
  reviewGalleryExample,
  tabbedOverviewExample,
  designBriefExample,
  launchGanttExample,
  kyotoRouteMapExample,
  onboardingWorkshopWhiteboardExample,
  dashboardExamples,
  applyCanvasBlockEdits,
  applyCanvasSpreadsheetEdits,
  applyDesignFrameLayerOps,
  DESIGN_MAX_LAYER_OPS_PER_EDIT,
  ensureDesignLayerIds,
  readDesignFrameLayers,
  mergeMockupAgentEdits,
  parseDesignLayerOp,
  canvasChoiceFormState,
  canvasInlineRefusal,
  effectiveCanvasPresentation,
  CANVAS_LOOK_IDS,
  CANVAS_LOOKS,
  canvasLookChoiceOf,
  canvasLookDesignSystem,
  type CanvasDesignLayerOp,
  type CanvasMockupNodeEdit,
  type CanvasSpreadsheetEditOp,
} from "@octant/domain";
import {
  CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION,
  CANVAS_SHEET_READINGS_SCHEMA_VERSION,
  CanvasDesignSystem,
  CanvasDocumentSetup,
  decodeCanvasSpreadsheetToolEdit,
} from "@octant/contracts/canvas";
import { canvasDesignWearingLook } from "@octant/domain/canvas-design-system-policy";
import {
  canvasLibraryLookFindings,
  canvasLibraryLookRefusal,
} from "@octant/domain/canvas-library-policy";
import {
  CANVAS_SAVE_REFUSAL,
  canvasDeckAuthoringGuide,
  canvasDocumentAuthoringGuide,
  canvasLookAuthoringGuide,
  canvasTemplateAuthoringGuide,
} from "./canvasAuthoringGuides";

export const CANVAS_TOOL_NAME = "octant_canvas";

const LOOK_GUIDE =
  'To give an artifact a finished look, pass look: { look, scheme } on create, choosing from looks by what the work is for and light or dark; revise with look to change it. Every typed block then draws in the look, and a design with "theme": "brand" takes it as its brand. Leave look out to follow the Project\'s design system or the workspace theme. To make a look of your own, describe with guide "look".';

/**
 * Said back with every inline result. Agents read the guidance once and still
 * misplaced the Canvas in their words in live runs. The thread now draws it
 * above the reply, and a reply that restates the summary says everything twice.
 */
const INLINE_WHERE_SHOWN =
  "The thread draws this artifact above your reply, so do not describe it: reply with only what it does not already say.";

/**
 * Said back with an inline revision. The thread keeps a Canvas in the turn
 * that created it, so a revision from a later turn is redrawn above that
 * earlier reply, not this one; telling the agent to leave its findings out of
 * this reply would leave the follow-up saying nothing of what changed.
 */
const INLINE_REVISED_WHERE_SHOWN =
  "The thread redraws this artifact in place, above the reply of the turn that created it. If that was an earlier turn, say in your reply what changed.";

/**
 * How many blocks one authoring call may carry.
 *
 * The canvas budget already bounds a document; this bounds one tool call, so a
 * runaway author is refused before a definition is assembled rather than after.
 */
const MAX_AUTHORED_BLOCKS = 128;
const MAX_BLOCK_EDITS = 32;
const MAX_TITLE_CHARS = 120;
const MAX_DESCRIBED_BLOCK_KINDS = 3;
const MAX_DESIGN_EDITS = 16;
/**
 * How many comments one call may leave. A critique's findings are a short
 * list a person reads and acts on, not a line-by-line review.
 */
const MAX_AGENT_COMMENTS = 12;

function memberKind(member: (typeof CanvasBlock.members)[number]): string {
  const kind = member.fields.kind.literal;
  if (kind === undefined) {
    throw new Error("An artifact block kind is missing from the catalogue.");
  }
  return kind;
}

// The kind catalogue derives one entry per union member; a heatmap has one
// member per layout, so the catalogue is deduped to keep the enum unique.
const blockKinds = [...new Set(CanvasBlock.members.map(memberKind))];

/**
 * The image block as an agent writes it, which describe shows in place of the
 * stored shape: a picture from the thread's folder is named by `file`, and
 * the host keeps a copy and names it `keptImage`. An agent never writes a
 * digest itself; one it read back from a block is kept as it is.
 */
const CanvasImageBlockAsWritten = (() => {
  const { keptImage, ...fields } = CanvasImageBlock.fields;
  return Schema.Struct({
    ...fields,
    file: Schema.optional(Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(1_024))),
    keptImage,
  });
})();

export const canvasDefinitionSchema = {
  type: "object",
  properties: {
    operation: {
      type: "string",
      enum: ["describe", "list", "read", "create", "revise", "preview", "comment"],
    },
    blockKinds: {
      type: "array",
      items: { type: "string", enum: blockKinds },
      minItems: 1,
      maxItems: MAX_DESCRIBED_BLOCK_KINDS,
      description:
        "For describe: up to three block kinds whose schemas to return, with guidance and examples. Omit to list every kind, the recipes, and a create example.",
    },
    guide: {
      type: "string",
      enum: ["look", "template", "document", "deck"],
      description: "For describe: how to make each of these.",
    },
    title: { type: "string", maxLength: MAX_TITLE_CHARS, description: "Title of a new artifact." },
    canvasId: {
      type: "string",
      description: "For read, revise, and preview: the id returned by create or list.",
    },
    version: {
      type: "integer",
      minimum: 1,
      description: "For preview: the version sequence to look at. Omit for the current one.",
    },
    width: {
      description:
        "For preview: inline draws it at the thread width, sidebar at the card width, or give a width in pixels from 320 to 1200. Defaults to sidebar.",
      oneOf: [
        { type: "string", enum: ["inline", "sidebar"] },
        { type: "integer", minimum: 320, maximum: 1200 },
      ],
    },
    theme: {
      type: "string",
      enum: ["light", "dark"],
      description: "For preview: the theme. Defaults to light.",
    },
    expectedSequence: {
      type: "integer",
      minimum: 1,
      description:
        "For revise: the last observed sequence. Creation starts at 1; use the one each revision returns.",
    },
    prompt: {
      type: "string",
      description: "Optional provenance note. The blocks hold the actual document.",
    },
    blocks: {
      type: "array",
      minItems: 1,
      maxItems: MAX_AUTHORED_BLOCKS,
      items: { type: "object" },
      description: "Complete blocks from describe (create/revise unless edit patch).",
    },
    designEdits: {
      type: "array",
      minItems: 1,
      maxItems: MAX_DESIGN_EDITS,
      items: { type: "object" },
      description: "Revise design: frames, frameEdits, fonts, styles, removeIds",
    },
    blockEdits: {
      type: "array",
      minItems: 1,
      maxItems: MAX_BLOCK_EDITS,
      items: { type: "object" },
      description: "For revise: [{op, blockId?, afterBlockId?, block?}].",
    },
    look: {
      type: "object",
      description: "For create or revise: { look, scheme } from describe, or { name, brand }.",
    },
    comments: {
      type: "array",
      items: { type: "object" },
      description: "For comment: [{ anchor, body }].",
    },
    document: {
      type: "object",
      description: "For create or revise: header and page setup.",
    },
    presentation: {
      type: "string",
      enum: ["inline", "sidebar"],
      description:
        "For create and revise: inline draws in the thread (a mockup, long choice form, or device-size design shows a preview card instead); sidebar, the default, opens beside the thread. Revise keeps it when omitted.",
    },
  },
  required: ["operation"],
} as const;

/**
 * What this host lends a thread's agent for authoring a Canvas.
 *
 * The agent writes blocks, never markup: every block is decoded against the
 * closed catalog before it reaches a definition, so authorship cannot widen
 * what a Canvas may contain. Everything else a Canvas needs — which Project it
 * belongs to, which workspace bounds it, what authority it carries — is
 * resolved here from the thread, exactly as the route resolves it for the
 * person clicking New Canvas. The tool takes no shortcut that surface could
 * not take.
 */
export interface CanvasAgentToolPort {
  readonly activeContext: (
    windowId: WindowId,
  ) =>
    | { readonly mode: string; readonly projectId: string | null }
    | undefined
    | Promise<{ readonly mode: string; readonly projectId: string | null } | undefined>;
  readonly project: (
    windowId: WindowId,
    projectId: string,
  ) => Promise<
    { readonly id: string; readonly type: string; readonly lifecycle: string } | undefined
  >;
  /**
   * The thread's own Project as the host records it, read without a window
   * for a folderless turn the host runs with none (a routine's or a follow-up's).
   * Absent on a host that runs no such turn, which is then refused a Canvas.
   */
  readonly threadProject?: (
    projectId: string,
  ) => { readonly id: string; readonly type: string; readonly lifecycle: string } | undefined;
  /**
   * The brand kit of the thread's own Project, when the person defined one.
   * Keyed by the Project the host bound the thread to, never by anything the
   * model names, and read without a window so describe stays free of window
   * state. Absent on a host without Projects' kits.
   */
  readonly brandKit?: (
    projectId: string,
  ) => CanvasProjectBrand | Promise<CanvasProjectBrand | undefined> | undefined;
  readonly canvas: Pick<CanvasService, "create" | "revise" | "get" | "threadReferenceCards">;
  /**
   * The agent's own suggestion waiting on a Canvas set to have it suggest,
   * while the head it was made against stands. Absent on a host that holds
   * none; the tool then works from the head.
   */
  readonly pendingSuggestion?: (canvasId: CanvasId) =>
    | {
        readonly suggestionId: string;
        readonly definition: CanvasDefinition;
        readonly changes: number;
      }
    | undefined;
  /**
   * The open comments a person sent to the agent about a Canvas. Absent on a
   * host without comments; the tool then shows no requests and checks no
   * revision against them.
   */
  readonly commentRequests?: (canvasId: CanvasId) => ReadonlyArray<CanvasCommentAgentRequestView>;
  /**
   * Keeps comments the agent of the Canvas's owning thread leaves, such as a
   * critique's findings, as the agent's own. Absent on a host without
   * comments; the comment operation is then refused.
   */
  readonly addAgentComments?: (input: {
    readonly canvasId: CanvasId;
    readonly context: Parameters<CanvasService["get"]>[1];
    readonly project: Parameters<CanvasService["get"]>[2];
    readonly author: CanvasActor;
    readonly comments: ReadonlyArray<AgentCanvasComment>;
    readonly issuedAt: string;
  }) => AgentCanvasCommentOutcome;
  /**
   * The answers a person saved to a Canvas's decision forms. Absent on a host
   * without them; `read` then shows no answers. They are the person's own and
   * are handed only to the Canvas's owning thread.
   */
  readonly choiceAnswers?: (canvasId: CanvasId) => ReadonlyArray<CanvasChoiceAnswer>;
  /**
   * Marks the thread or managed child about to read a Canvas, when the
   * Canvas carries outside content (`markCanvasReader`). Called after a read or
   * a preview succeeds and before anything from it is returned; `refused`
   * withholds it, so a model never sees a marked Canvas on an unmarked thread.
   */
  readonly markReader: (input: {
    readonly readerId: string;
    readonly canvasId: CanvasId;
  }) => ReaderMarking;
  /**
   * Renders a shipped Canvas and reports its layout warnings. Absent on a host
   * that has not wired the preview service, so the tool refuses the operation
   * rather than inventing a picture or a warning list.
   */
  readonly preview?: CanvasPreviewService;
  /**
   * Whether a provider instance's model accepts images in a tool result.
   *
   * Reported per provider rather than assumed: a model that cannot take an
   * image is told the warnings and the reason, never handed a picture it would
   * drop on the floor. Absent means this host cannot vouch for the capability,
   * which reads as "no" — the same fail-closed answer the model would receive.
   */
  readonly imagesInToolResults?: (input: {
    readonly providerInstanceId: CanvasAuthoringThread["providerInstanceId"];
    readonly modelId: CanvasAuthoringThread["modelId"];
  }) => boolean;
  readonly uuid: () => string;
  readonly hostId: HostId;
  /**
   * The confined root or worktree a folder or checkout thread is bound to now,
   * resolved from durable host state. Absent, or undefined for the thread,
   * refuses authoring: a document is never bound to a scope the host could
   * not name.
   */
  readonly resolveWorkspace?: (provenance: {
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
  }) => CanvasWorkspaceScope | undefined;
  /**
   * Keep a copy of a picture an image block names by `file`, read from the
   * thread's folder or checkout under its own binding. Absent, a block that
   * names a file is refused.
   */
  readonly keepImageFile?: (input: {
    readonly mode: FolderBoundRoute;
    readonly projectId: string;
    readonly threadId: string;
    readonly path: string;
  }) => Promise<
    | { readonly status: "kept"; readonly sha256: string; readonly byteLength: number }
    | { readonly status: "refused"; readonly reason: string }
  >;
}

/** The folder or checkout thread a Canvas tool authors for. */
export interface CanvasAuthoringThread {
  readonly id: string;
  readonly projectId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

type CanvasToolOwner =
  | {
      readonly mode: typeof THREAD_ROUTE.text;
      /** A thread without a folder may have a Project for memory. */
      readonly thread: Omit<CanvasAuthoringThread, "projectId"> & { readonly projectId?: string };
    }
  | {
      readonly mode: FolderBoundRoute;
      readonly thread: CanvasAuthoringThread;
    };

/** Which owner a text thread's Canvases have: its memory Project, or the thread alone. */
type FolderlessThreadCanvasOwner = "project" | "thread";

type ResolvedCanvasTarget =
  | {
      readonly kind: "ready";
      readonly mode: ThreadRoute;
      /** Echoed into the request, which the service decodes and reauthorizes. */
      readonly workspace:
        | CanvasWorkspaceScope
        | { readonly kind: typeof THREAD_WORKSPACE.text; readonly projectId: string };
      readonly context: {
        readonly mode: ThreadRoute;
        /** Null for a Canvas owned by a text thread outside a memory Project. */
        readonly projectId: string | null;
        readonly workspace?: CanvasWorkspaceScope;
        readonly originThreadId?: string;
      };
      /** Absent for a Canvas owned by its thread: there is no Project to name. */
      readonly project:
        | {
            readonly id: string;
            readonly type: ThreadRoute;
            readonly lifecycle: "active";
          }
        | undefined;
    }
  | { readonly kind: "refused"; readonly error: string };

function describedExamples(kinds: ReadonlyArray<string>): ReadonlyArray<unknown> {
  const examples: unknown[] = [];
  for (const kind of kinds) {
    if (kind === "sequence") examples.push(loginSequenceExample);
    if (kind === "state") examples.push(orderStateExample);
    if (kind === "er") examples.push(orderSchemaExample);
    if (kind === "swimlane") examples.push(supportFlowExample);
    if (kind === "mindmap") examples.push(releaseMindmapExample);
    if (kind === "chart") examples.push(...chartExamples);
    if (kind === "mockup") examples.push(...mockupExamples);
    if (kind === "design") {
      examples.push(
        onboardingFlowExample,
        launchDeckExample,
        searchSpecExample,
        cartPrototypeExample,
        appWindowPrototypeExample,
      );
    }
    if (kind === "treemap") examples.push(...treemapExamples);
    if (kind === "heatmap") examples.push(...heatmapExamples);
    if (kind === "bar-list") examples.push(...barListExamples);
    if (kind === "comparison-matrix") examples.push(...comparisonMatrixExamples);
    if (kind === "math") examples.push(...mathExamples);
    if (kind === "metric") examples.push(...metricExamples);
    if (kind === "image") examples.push(...reviewGalleryExample);
    if (kind === "tabs" || kind === "columns") examples.push(tabbedOverviewExample);
    if (kind === "diagram") {
      examples.push(
        ...designBriefExample.filter(
          (block) => block.blockId === "loop" || block.blockId === "zones",
        ),
      );
    }
    if (kind === "plan") examples.push(launchGanttExample);
    if (kind === "map") examples.push(kyotoRouteMapExample());
    if (kind === "whiteboard") examples.push(onboardingWorkshopWhiteboardExample());
    if (kind === "dashboard") examples.push(...dashboardExamples);
  }
  return examples;
}

/**
 * Where a thread's Canvas belongs, decided by the host rather than the agent.
 *
 * With no folder, the active memory Project owns the Canvas. Without a
 * Project, the thread owns it directly. For a folder or checkout, the host
 * resolves the thread's current binding. Switching the visible Project
 * cannot redirect the writes of an ongoing turn.
 */
async function resolveCanvasTarget(
  windowId: WindowId,
  owner: CanvasToolOwner,
  port: CanvasAgentToolPort,
): Promise<ResolvedCanvasTarget> {
  if (owner.mode === THREAD_ROUTE.text && owner.thread.projectId === undefined) {
    return {
      kind: "ready",
      mode: THREAD_ROUTE.text,
      workspace: { kind: THREAD_WORKSPACE.text, projectId: null },
      context: { mode: THREAD_ROUTE.text, projectId: null, originThreadId: owner.thread.id },
      project: undefined,
    };
  }
  if (owner.mode === THREAD_ROUTE.text) {
    const active = await port.activeContext(windowId);
    if (active === undefined || active.projectId === null || active.mode !== THREAD_ROUTE.text) {
      return {
        kind: "refused",
        error: "This window has no Project an artifact could belong to.",
      };
    }
    const project = await port.project(windowId, active.projectId);
    if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type !== THREAD_ROUTE.text
    ) {
      return { kind: "refused", error: "The artifact's Project is unavailable." };
    }
    return {
      kind: "ready",
      mode: THREAD_ROUTE.text,
      workspace: { kind: THREAD_WORKSPACE.text, projectId: active.projectId },
      // The thread names itself so a Canvas it owned before it was moved
      // into this Project still answers to it, and to no other thread.
      context: {
        mode: THREAD_ROUTE.text,
        projectId: active.projectId,
        originThreadId: owner.thread.id,
      },
      project: { id: project.id, type: THREAD_ROUTE.text, lifecycle: "active" },
    };
  }
  const projectId = owner.thread.projectId;
  const project = await port.project(windowId, projectId);
  if (project === undefined || project.lifecycle !== "active" || project.type !== owner.mode) {
    return { kind: "refused", error: "The artifact's Project is unavailable." };
  }
  const workspace = port.resolveWorkspace?.({ mode: owner.mode, threadId: owner.thread.id });
  if (workspace === undefined || String(workspace.projectId) !== projectId) {
    return {
      kind: "refused",
      error: "This thread's workspace is unavailable, so no artifact can be bound to it.",
    };
  }
  return {
    kind: "ready",
    mode: owner.mode,
    workspace,
    context: {
      mode: owner.mode,
      projectId,
      workspace,
      originThreadId: owner.thread.id,
    },
    project: { id: project.id, type: owner.mode, lifecycle: "active" },
  };
}

/**
 * Where a host-run folderless turn's Canvas belongs. There is no window whose active
 * memory Project could decide it, so the thread's own Project does: the one the
 * host bound the thread to, which must still be an active memory Project. The
 * scope is the same one a window showing that Project would give, and never
 * wider: a thread in no Project owns its Canvas itself, as it does from a
 * window.
 */
async function resolveHostRunFolderlessCanvasTarget(
  owner: Extract<CanvasToolOwner, { readonly mode: typeof THREAD_ROUTE.text }>,
  port: CanvasAgentToolPort,
): Promise<ResolvedCanvasTarget> {
  const projectId = owner.thread.projectId;
  if (projectId === undefined) {
    return {
      kind: "ready",
      mode: THREAD_ROUTE.text,
      workspace: { kind: THREAD_WORKSPACE.text, projectId: null },
      context: { mode: THREAD_ROUTE.text, projectId: null, originThreadId: owner.thread.id },
      project: undefined,
    };
  }
  const project = port.threadProject?.(projectId);
  if (
    project === undefined ||
    project.lifecycle !== "active" ||
    project.type !== THREAD_ROUTE.text
  ) {
    return { kind: "refused", error: "The artifact's Project is unavailable." };
  }
  return {
    kind: "ready",
    mode: THREAD_ROUTE.text,
    workspace: { kind: THREAD_WORKSPACE.text, projectId },
    context: { mode: THREAD_ROUTE.text, projectId, originThreadId: owner.thread.id },
    project: { id: project.id, type: THREAD_ROUTE.text, lifecycle: "active" },
  };
}

const LAYOUT_GROUP_GUIDE =
  "To arrange a long document, use tabs or columns. Both name blocks the same document holds, by blockId, and the document draws each named block inside its tab or column instead of in the block list. tabs has 2 to 12 panes, each with a short label and the blockIds it shows; columns has 2 to 4 tracks, each with the blockIds it stacks, and folds to one column when the artifact is narrow. A block sits in at most one tab, track, or dashboard cell; a tab or track may hold a dashboard but never another tabs or columns block or an action. Which tab is open is the reader's choice and is never saved.";

/**
 * How a design shows a real image, in the words of the thread's mode: a Chat
 * Project has no folder, so its designs reach only images generated in it,
 * and a text thread outside a Project reaches only its own.
 */
function designAssetGuidance(
  mode: ThreadRoute,
  textOwner: FolderlessThreadCanvasOwner = "project",
): string {
  const sources =
    mode === THREAD_ROUTE.text
      ? `Each asset is a generated image made in ${textOwner === "thread" ? "this thread" : "this Project"}, {"kind": "generated-image", "imageId": "<attachment id of a completed image>"}. This thread has no folder, so a file path is refused.`
      : `Each asset is a generated image made in this Project, {"kind": "generated-image", "imageId": "<attachment id of a completed image>"}, a file in ${mode === THREAD_ROUTE.folder ? "this thread's folder" : "this thread's checkout"}, {"kind": "project-file", "path": "screens/home.png"} relative to its root (no .., no absolute path, no link that leaves it), or a screenshot this thread kept in its Browser, {"kind": "browser-capture", "captureId": "<captureId from the screenshot result>"}. To redesign an existing site, open it in the Browser, take a screenshot, declare the kept capture as an asset, show it in a before frame, and draw the after frame yourself in HTML and CSS; never copy the page's remote images, styles, or fonts into a frame. Only this thread's own captures resolve, the picture is the small one the Browser keeps (about 40 KB), and it is drawn in the preview but never carried in an export or share.`;
  return `To show a real screenshot, a generated image, or a Project image in a design, declare it in the design's assets as {"assetId": "home-shot", "source": ...} and name it in a frame or in styles as octant-asset:home-shot in src, srcset, url(), or image-set(), written exactly like that. ${sources} The host reads PNG, JPEG, GIF, or WebP (not SVG; draw vector art inline) up to ${String(CANVAS_DESIGN_ASSET_MAX_BYTES / (1024 * 1024))} MB each and ${String(CANVAS_DESIGN_ASSETS_MAX_BYTES / (1024 * 1024))} MB per design, at most ${String(CANVAS_MAX_DESIGN_ASSETS)} per design, and draws a placeholder for one it cannot read; preview names it. The frame itself still loads nothing.`;
}

/**
 * Which block kind fits a need, and how to author it.
 *
 * The always-visible tool prefix is kept small, and this guidance
 * was more than half of every mode's prefix while it rode in the description.
 * Describe answers it instead: `use` for every listed kind when no kinds are
 * named, and `detail` for each kind an agent asks for, beside its schema.
 */
const BLOCK_GUIDANCE: Readonly<Record<string, { readonly use: string; readonly detail: string }>> =
  {
    plan: {
      use: "A plan: phases and tasks with a status.",
      detail:
        "For a plan, use a plan block: phases, and tasks that name their phase, with a status (todo, doing, blocked, done), and optional owner, estimate, acceptance notes, dates, and dependsOn. Give tasks startAt and dueAt and set view to gantt to open the plan as bars on days with its dependency arrows; a task without dates is listed under the chart. A plan can render inline as a read-only summary when presentation is inline, while task status editing and Start stay in the sidebar. The person can work the plan there too, so read the artifact before revising it and keep their progress.",
    },
    map: {
      use: "A geographic map with numbered stops and routes.",
      detail:
        "For locations, routes, directions, or an itinerary, use a map block (artifact schema version 34): markers (at least one, up to 64; each with markerId, label, lat in -85.05..85.05, lng in -180..180, and optional order, category, note, and tone of neutral, info, success, warning, or danger) and optional routes (up to 16; each with routeId, label, either markerIds naming stops in order or explicit points [{ lat, lng }], and optional style solid or dashed, tone, distanceLabel, and durationLabel). Optionally set title, subtitle, center, zoom (1 to 18), and height (180 to 640). Maps draw offline by default on a deterministic Web Mercator grid with zoom/pan, a numbered stop list, and a disclosed Data table; the person may opt in to host-proxied OpenStreetMap tiles with one click. Maps render inline cleanly and pair well with metric tiles, a read-only plan, and a compact inline choice block.",
    },
    whiteboard: {
      use: "A freeform board of notes, shapes, and connectors for working ideas out.",
      detail:
        'For brainstorming, a workshop, a retro, or ideas not yet in order, use a whiteboard block (artifact schema version 45): items (1 to 200), each with an itemId, a type, and x and y as whole points for its top-left corner (-20000 to 20000): a note { "text" up to 280 characters, optional width and height (24 to 2000, default 160 square), tone }, a text { "text", optional width (default 240) and size body or title }, or a shape { "shape" rectangle, ellipse, or diamond, width, height, optional label up to 80 characters, tone }; optional connectors (up to 200) { connectorId, from and to naming two different items, optional label, style arrow (the default), line, or dashed }; and optional sections (up to 24) { sectionId, label, x, y, width, height, tone }. A tone is neutral, accent, success, or danger. An item belongs to the section its centre falls in, so cluster notes by placing them inside a section, and label a cluster with its section or a title text above it. Space notes 180 points apart so none overlaps, and route connectors so no line crosses a note. The person moves and rewrites items on the board, so read the artifact before revising it and keep their positions and words. To turn a section into a diagram, an outline, or a deck, read its notes top to bottom, left to right, and add a new block of that kind after the whiteboard, keeping the board as it is. From artifact schema version 51 an item may be a picture { type "image", imageBlockId naming an image block of the same artifact, width, height }: the board draws the picture of that image block whole inside the box, and the block reads in the board rather than again in the document. Each image block is placed once, by one board item, and is a bare picture: generated, kept, or captured, with alt text and no figure, caption, or badge, which the board cannot show; keep an image that needs one in the document.',
    },
    spreadsheet: {
      use: "A working sheet: formulas across sheets, totals, and validated columns.",
      detail: `For figures someone will work with, use a spreadsheet block: one to 12 sheets, each with columns (id, label, type text, number, boolean, date, currency, or percent, and optional format, currencyCode, and widthPx) and rows of cells, each a value or { formula } beginning with =. The host recalculates formulas: arithmetic, comparisons, & to join text, ranges such as B1:B12 and Plan!A1, and the usual functions (SUM, AVERAGE, IF, IFS, SWITCH, XLOOKUP, INDEX and MATCH, SUMIFS, ROUND, TEXTJOIN, YEAR and EDATE on ISO dates, PMT, NPV, IRR, STDEV.S, and more). Row 1 is the first data row; the header is not a row. A function the host does not know reads #NAME?, and nothing reads the clock or chance, so give dates as values. From artifact schema version 41 a column may hold validation, { kind: list, values } for a value picked from a list or { kind: range, minimum, maximum } with either bound, where a value outside the rule is marked and kept, and total (sum, average, count, min, or max), drawn in a totals row under the sheet; a sheet may set banded and dataBars [{ ruleId, range }] over numeric cells, and frozenRows and frozenColumns. Preview reports formula errors by cell and a column whose label is only its letter or a placeholder. A chart draws a sheet's range through sourceSheet, so editing the sheet redraws the chart. From artifact schema version 50 the block may hold names [{ name, sheetId, range }], up to 32, each naming a cell or range of one sheet such as B2:B13 (a letter first, then letters, digits, or underscores, never a word that reads as a cell such as Q4), which a formula on any sheet reads as =SUM(Revenue) and a sourceSheet range reads in place of an address; and a sheet may hold summaries [{ summaryId, title?, groupBy, values }], up to 4, grouping its rows by one or two column ids and reading each value { columnId, total } per group with the same totals as the totals row, recomputed whenever the sheet changes. A sheet may also hold conditionalFormats [{ ruleId, range, predicate gt, gte, lt, lte, eq, neq, between, contains, or is-empty, value, upperValue for between, tone accent, success, warning, or danger, badge? }], up to 16, which tint the cells a rule holds for. From artifact schema version ${String(CANVAS_SHEET_CELL_FORMATS_SCHEMA_VERSION)} a sheet may hold cellFormats [{ range such as B2 or B2:D9 on its own sheet, format number, compact, percent, bytes, duration, or currency, and currencyCode for a currency }], up to 32, a later range winning where two overlap, each changing how a number reads, never what the cell holds. People sort and filter a sheet in the grid without changing its rows. An XLSX export keeps the formats, cell formats, totals, validation, banding, bars, tone rules, and names. To change a spreadsheet already written, revise with spreadsheetEdits [{ blockId, ops }] in place of blocks, so the cells you leave alone are never sent again. Each op is set-cell { sheetId, cell such as B2, value }, add-row { sheetId, rowId, cells }, delete-row { sheetId, rowId }, add-column { sheetId, column, defaultValue? }, add-sheet { sheet }, rename-sheet { sheetId, name }, delete-sheet { sheetId }, set-sheet-tools { sheetId and any of frozenRows, frozenColumns, banded, conditionalFormats, dataBars, summaries, cellFormats }, set-column { sheetId, columnId, and any of label, format, currencyCode, widthPx, validation, total }, or set-names { names } for the whole block. A field you send replaces what is there, null takes it away, and a field you leave out stays; a list such as conditionalFormats is sent whole. The ops apply in order and the host recalculates once.`,
    },
    image: {
      use: "A picture on its own: a generated image, a screenshot Octant keeps from a file, or a Browser capture.",
      detail:
        'An image block draws exactly one picture: generatedImageId, the attachment id of a completed image made in this thread or its Project. With a folder, you can also use file, a PNG, JPEG, GIF, or WebP path relative to the thread\'s folder or checkout (no .., no absolute path), or browserCaptureId, a screenshot this thread\'s Browser kept. For file, Octant keeps a copy with the artifact when you create or revise it and the block then names that copy as keptImage, so the picture stays after the file is gone: copy screenshots taken elsewhere (another machine, a temporary folder) into the folder first, and delete the files once the artifact is written so they are never committed. Leave a keptImage you read back as it is. Give it alt text, and for a finding a short title, a badge { label, tone } such as { "label": "P1", "tone": "danger" } or { "label": "Fixed", "tone": "success" } (tone neutral, info, success, warning, or danger; the label says what it means), and a caption that says what the reader should see. For a visual review, show the screenshots inline in a columns block (two per row) under the summary numbers, one image block each, so the person sees the evidence above your reply. The host says "Image unavailable" when it cannot draw a picture, and preview names it then. Saved HTML files and shares carry the picture; Markdown and destination exports carry its badge, title, alt text, and caption. Use a design only when the picture sits in a laid-out page.',
    },
    sequence: {
      use: "A login or request flow between participants.",
      detail:
        "A login or request flow is a sequence block: participants, ordered messages, activations, and notes.",
    },
    state: {
      use: "A lifecycle, such as an order's states and transitions.",
      detail:
        "A lifecycle such as an order is a state block: states that may nest, labeled transitions, and an initial and a final state.",
    },
    er: {
      use: "A data model of entities and relationships.",
      detail:
        "A data model is an er block: entities with named, typed attributes, and relationships with a cardinality at each end.",
    },
    swimlane: {
      use: "A process handed between people or teams.",
      detail:
        "A process handed between people or teams is a swimlane block: ordered lanes, the steps each lane owns (a decision step is flagged), and labeled connections.",
    },
    mindmap: {
      use: "A topic and its branches.",
      detail:
        "A topic and its branches is a mindmap block: one root topic, children that name their parent, and an optional note per topic.",
    },
    diagram: {
      use: "A generic graph of nodes and edges.",
      detail:
        "Use diagram for a generic graph of nodes and edges, such as a flowchart or a zone map: a node's role is process (a box), decision (a diamond), or terminator (a pill), or left out for a plain box; an edge's style is line, arrow, or dashed (a dashed arrow, for an optional or asynchronous step); an edge or a group may take a tone of neutral, accent, success, warning, or danger, and a toned group reads as a region. Tones are theme roles, never colours, and a label still says what the tone means. Lay out a system or architecture diagram by tier: one group per tier (clients, services, data), the flow left to right, node labels of a few words, and the protocol or data on each edge label. For an architecture diagram give each node an icon (client, browser, mobile, server, service, database, cache, queue, storage, cdn, gateway, auth, function, external, user, or analytics) and a short detail such as a technology or port, and nest a group inside another with parentGroupId (up to three levels) for a region that holds zones. Prefer sequence, state, er, swimlane, or mindmap when the drawing is one of those.",
    },
    deck: {
      use: "A presentation that mixes screens with data blocks, as slides.",
      detail:
        "A deck presents the document's own blocks as one ordered set of slides: a design's frame (with its frameId), a mockup's screen (with its variantId when it declares variants), or a chart, table, metric, progress, status, diagram, sequence, state, er, swimlane, mindmap, image, math, map, plan, or rich-text block (a dashboard is not a slide; place its numbers as slides of their own). A typed slide may take a title that states its takeaway, a takeaway line, a layout (headline, split, full-bleed, or big-number for a metric), and builds that reveal its parts step by step; the deck may take a transition (none, fade, or push) and a header and footer for every typed slide (artifact schema version 37). Each slide may carry presenter notes (never carried by a share). A block is placed once in the whole artifact, so a slide is never also a dashboard cell or a flow screen; Present walks the set across blocks, and a plain design block keeps its own Present. Describe with guide \"deck\" for the craft, the slide kit, builds, and an example.",
    },
    choice: {
      use: "A question or quick-reply action the person answers in the artifact or inline in the thread.",
      detail:
        "A choice block asks the person to decide from inside the artifact: a prompt and any number of questions, shaped like the ask-user questionnaire (each with an id, a prompt, selection single or multiple, one to twenty options with an id, a label, and an optional description and recommended flag, optional minSelections and maxSelections, and allowCustom false to withhold a written answer). It holds no answer. A compact choice (at most 4 questions, no sections, at most 8 options per question) can also be shown and answered inline in the thread when presentation is inline — a single-question choice renders as a compact horizontal quick-reply bar beside Send, and nothing reaches you until they press Send. For a long list or more than four questions, give the block sections (each an id, a title, an optional intro, and the questionIds it places, every question in exactly one) and let a question take a note from the person (allowNote false withholds it); a block with sections or allowNote needs artifact schema version 29 and stays in the sidebar, where answers save as the person goes and they can accept every recommendation you flagged. When they press Send, their answers arrive as their own next message in this thread, naming the artifact, the block id, and their chosen labels, written answer, and note, so wait for it rather than assuming one. For a long sidebar form the message may only count the answers; call read on the artifact to get them in choiceAnswers (a question marked stale was modified after it was answered, so ask it again). An optional question is one with minSelections 0. To offer looks or templates you made, give the block candidates (artifact schema version 36): each { questionId, optionId, canvasId, keep } names one option, an artifact this thread made, and keep look or template; once the person chooses that option, the form offers to keep it, and only they can (describe with guide look or template). A share, a public link, and an export show the questions without a way to answer.",
    },
    flow: {
      use: "An app or site's screens connected by their transitions, on a board.",
      detail:
        "An app or site flow is a flow block: it places screens the same artifact already holds and connects them. Each screen names a mockup block (with its variantId when the mockup declares variants) or one frame of a design that runs no script (with its frameId); a screen never copies its block, so revise the mockup or design and the board follows. An edge names fromScreenId and toScreenId, an optional label and tone, and optionally fromNodeId: the control a person taps, a node of the from-screen's mockup that is a button, list-row, nav, tabs, select, checkbox, toggle, search, menu, pagination, stepper, or slider, or on a design screen the id of an anchor in that frame written as <a id='...' href='#octant-flow:<toScreenId>'>. From artifact schema version 54 an edge may set transition fade or push, the motion Play and the exported page move to its screen with; without one the move is a cut, and Reduce motion makes every move a cut. A block is placed once in the whole artifact, so a screen is never also a dashboard cell or a tab child. People drag screens on the board and walk the flow with Play, so read the artifact before revising and keep their placements.",
    },
    chart: {
      use: "A pie, donut, stacked or grouped bar, bar-line, funnel, radar, sankey, waterfall, bullet, or slope chart, a line or bar chart that calls out its finding, or a benchmark against its budget.",
      detail:
        "A share of a whole is a pie or a donut: one series of labeled slices whose values are not negative. Comparing series across the same categories is a stacked-bar or a grouped-bar; every series lists those categories in the same order, and a stacked bar's values are not negative. A bar-line pairs bar series and line series on those categories, and each series names its mark. Drop-off through ordered stages is a funnel: one series of up to 16 labeled stages, each no larger than the one before. Comparing a few things on the same 3 to 16 qualities is a radar: every series lists the same labeled axes in the same order, with readings that are not negative. Where a quantity goes is a sankey: series is empty and links lists flows of { source, target, value } between node names (at most 80 characters, 64 nodes, 256 flows), each value positive, no flow listed twice, and no flow returning to a node it left. Any chart may take a title that states its finding as a sentence and a subtitle that says what was measured and over which span. On a line, area, scatter, bar, grouped-bar, or distribution chart, a point may carry a note of up to 40 characters, drawn beside it (such as +344 on a jump or 316x slower; at most 12 per chart), and emphasis: true on the reading the chart is about, which leaves that bar in the series colour and the others in neutral ink. For a benchmark or any reading judged against a budget: a unit such as ms (line, area, scatter, bar, grouped-bar, distribution) is written after every reading; orientation horizontal lays a bar or grouped-bar on its side so long operation names read whole; scale log (line, scatter, bar, grouped-bar; every reading positive) gives each power of ten equal room when readings span orders of magnitude; up to 4 referenceLines { value, label, tone, flags } draw a budget or limit across a line, area, scatter, bar, or grouped-bar chart, and on a bar or grouped-bar flags above (a ceiling such as a frame budget) or below (a floor) draws every bar past the line in its tone, listing the stricter line last; valueLabels true writes each bar's value at its end. From artifact schema version 42 a line, area, or bar chart of two or more series may set smallMultiples true to draw each series as its own small chart on one shared value axis, when each series' shape matters more than where they cross. Preview warns of a chart with no title, more than six series, or a pie or donut with more than six slices; a reader can select a bar or slice of a chart drawn from a sheet to see the rows behind it. From artifact schema version 48: how a total is built up and broken down is a waterfall, one series of up to 32 labeled steps read from zero, each a change; a first step with total: true is the opening figure, and a later one is the running total (a subtotal or the closing figure), its y equal to the sum so far. A reading against its target is a bullet, one series of up to 16 labeled rows, each with a target and up to 3 ascending bands (upper bounds of ranges such as poor, fair, good), none negative. Change between two points is a slope: every series holds exactly two points at the same two categories in the same order, at most 24 series. These three hold their own readings rather than a sourceSheet, take a unit, and carry no notes. From artifact schema version 49 a line, area, scatter, bar, or grouped-bar chart that holds its own readings (no sourceSheet, no smallMultiples) may tell a data story: story lists 2 to 12 steps { stepId, label (at most 80 characters), text (one short paragraph, at most 600) }, and each step may set highlight (series ids drawn in their colour, the rest in neutral ink), range { from, to } (zoom to the readings between two categories or x values, both included, keeping a reading of every series), and note { seriesId, x, text } (a callout of at most 40 characters on one reading, inside the range). The document pins the chart beside the steps and sets each state as the reader reaches it; print, exports, and shares draw every step in order. Write the steps as the argument the chart makes, one finding each, and leave the whole chart as the first or last step.",
    },
    mockup: {
      use: "A wireframe or UI mockup of a screen, with states or alternatives.",
      detail:
        "A wireframe or UI mockup of a screen is a mockup block, built only from its closed catalog; it holds no HTML, CSS, or images. Pick a device (desktop window, browser, phone, tablet, dock-panel, or custom with a size) and a fidelity (wireframe, the default, or styled to draw with the person's theme). Nodes name a parent rather than nesting: window, header, sidebar, nav, stack, row, grid, card, tabs (the first child is the shown tab), list, list-row, heading, text, form-field and select (with a value), button, toggle, checkbox, badge, avatar, icon (from the bundled set), image-placeholder, table (columns and rows), modal, and toast, plus the library wave: search (with a value), breadcrumb, pagination, stepper, progress and slider (with progress, 0 to 100), menu, footer, hero (its value is the lede), media and map (placeholder boxes; a mockup holds no image), chat with chat-message, and instance (places a reusable definition by defId and holds no children). A button, badge, or toast may take a tone; on draws a toggle or checkbox as set, or a list row as current. For states (loading, empty, error) or alternatives (A and B), declare variants and give each top-level node a variantId. Pin numbered callouts to nodes with annotations to explain behaviour; people comment on those callouts. To reuse a subtree (a repeated row or card), declare definitions (each with exactly one top-level node and node ids unused anywhere else in the block) and place each copy as an instance naming its defId; a definition holds a plain subtree, never an instance, and callouts and hotspots name screen nodes, not a definition's. The controls are drawn, not live.",
    },
    treemap: {
      use: "A hierarchy sized and coloured by measures, such as a repository map.",
      detail:
        "A hierarchy is a treemap: nodes that name a parent (one root, no cycles), a list of measures with ids, labels, and optional number formats, a default sizeBy and colorBy, and a colour scale of sequential, diverging, or categorical by top-level group. Values sit on leaves; a group sums its children, so give values only to leaves and never to a group. A leaf may name a manifest source id, which offers Open file through the allowlisted open-source action. The person can switch size and colour and zoom into a group without revising the artifact; use startNodeId to open a static export at a chosen node.",
    },
    heatmap: {
      use: "A grid coloured by value: a matrix, or a calendar of daily readings.",
      detail:
        "A grid coloured by value is a heatmap with a layout of matrix or calendar. A matrix names its rows and columns and carries a cell per coordinate with a value and an optional short note; a coordinate you do not list reads as missing, not as zero, and the person can sort the rows by their total without revising the artifact. A calendar carries one reading per date and reads as a week grid. Both take an optional format and a scale of sequential or diverging.",
    },
    design: {
      use: "Finished-looking app screens, a website or landing page, or a slide deck.",
      detail:
        'A finished-looking design is a design block: app screens, a website or landing page, a slide deck, or a document such as an article, spec, or design system. Pick one size for the block (phone 390x844, tablet 820x1180, desktop 1440x900, slide 1920x1080, or document, as wide as the artifact and as tall as its content), put shared CSS in styles, and write each screen, slide, or document section as a frame of static HTML. Link frames with href="#frameId"; a link may only name a frame or a section, and data-octant-transition="fade" or "push" on a link to a frame sets the motion Play moves there with (none is a cut). Frames run no JavaScript and load nothing: no script, event handlers, external links, remote images, fonts, or imports. Draw images with inline SVG, CSS gradients, or data:image URLs. A document is drawn in the workspace theme (theme workspace, its default; a device size defaults to none and keeps its own palette): it gets Octant\'s fonts and --oct-* colour tokens and the kit classes oct-article, oct-eyebrow, oct-lede, oct-grid, oct-card, oct-metrics with oct-metric (__label, __value, __delta--good or --bad), oct-badge (--accent, --success, --warn, --danger), oct-callout (--success, --warn, --danger), oct-table in oct-table-wrap, oct-code, and oct-tabs (radio inputs with labels, then one div.oct-tab-panel per tab, at most eight tabs). In a document, use the kit and tokens rather than your own colours or fonts, and never size anything with vh. Make a device design look finished: real copy, a clear type scale, and a deliberate palette. Lay a slide out in fixed pixels at its 1920x1080 size, never in vh or vw, with the slide kit (section.oct-slide and its layouts; describe with guide "deck"): body text at or above 32px, titles 64 to 96px, one idea per slide, and the same header and footer in the same place on every slide. A website or landing page is a desktop design whose page has its real sections in order (header, hero, features, proof, call to action, footer) in real copy. A UI kit\'s component sheet is a document with theme none that shows each control in its rest, hover, focus, disabled, and error states, each labelled. Describe design to get a phone flow, a deck, a themed spec, and a running cart. For a slide deck, put the speaker notes in each frame\'s notes field: short plain text, a sentence or two per slide. The presenter reads them in Present, and a share, a public link, and an export drop them.',
    },
    "bar-list": {
      use: "A ranking, such as hottest files or slowest tests.",
      detail:
        "A ranking is a bar list: rows with a label, a value, an optional second value, and an optional manifest source id. It sorts largest first by default, shows the top rows with Show all up to 500, and a row that names a source offers Open file through the allowlisted open-source action. Give each row a unique label, a value that is not negative, and a path-like label when it names a file (the renderer draws the directory dimmed). Bars use neutral ink, or the sequential scale when the magnitude matters.",
    },
    "comparison-matrix": {
      use: "Options compared against criteria, such as an architecture or vendor decision.",
      detail:
        "Comparing options against criteria, such as an architecture decision, a vendor or library choice, or a feature comparison, is a comparison-matrix: options (columns) and criteria (rows) with unique ids, and one cell per criterion and option holding a score, a short text, or a glyph of yes, partial, or no, with an optional note that explains it. A criterion takes an optional weight (absent counts once, 0 keeps it out of the score) and prefer lower when a low reading is good, such as cost. Declare a scoreRange such as 1 to 5 when you score. The host computes each option's weighted score from scores and glyphs, never text; do not write totals yourself. Name the option you recommend with recommendedOptionId and say why in recommendation; it may differ from the highest score.",
    },
    math: {
      use: "Mathematics: display formulas or prose with inline formulas, in LaTeX.",
      detail:
        "Mathematics is a math block written in LaTeX math markup, never in a text block or between dollar signs. A formula on its own line is layout display with a source and an optional caption that names it, such as Bayes' theorem; a sentence that carries formulas is layout inline with runs, each either prose (text, keep the spaces next to a formula) or a formula (math). A source is at most 1000 characters. Use standard commands, environments such as aligned, pmatrix, and cases, and \\text for words inside a formula. Macro definitions (\\def, \\newcommand), links and images (\\href, \\url, \\includegraphics, \\html...), and colour (\\color, \\textcolor) are refused: formulas take the reader's theme.",
    },
    table: {
      use: "Typed columns and rows the person can sort and filter.",
      detail: `A table is columns of a declared type (text, number, boolean, date, status) and rows that list one value per column in the same order. A column may take an optional format and an optional display: text (the plain reading), bar (an in-cell bar whose length is the value's share of the column's largest reading), heat (a tint on the shared sequential scale), or status (the value shown as a badge). The value is always shown, so bar and heat add a mark without replacing the reading; the person can sort, filter, and hide columns without revising the artifact. A text column whose values read as a path is drawn with the shared path style. A row may instead be { id, cells } with a short id unique in the table; people can comment on a row only when it has an id, and the comment stays on that id, so keep a row's id when you revise it and give a new row a new id. From artifact schema version ${String(CANVAS_SHEET_READINGS_SCHEMA_VERSION)} a table may instead read a range of a spreadsheet in the same artifact through sourceSheet { blockId, sheetId, range such as A1:D20 or a name }: the host writes the columns, named and typed as the sheet has them, and the rows, each keeping its sheet row's id, every time the artifact is saved, so send one placeholder column and rows []; a reader opens the rows behind it with every column of the sheet.`,
    },
    metric: {
      use: "Headline numbers, gathered into a tile row.",
      detail: `Headline numbers are metric blocks. Give each a label and a value, and add an optional format, unit, delta, a goodDirection of up, down, or neutral so a delta's tone is never guessed, a caption, and a sparkline of at most 256 recent readings. A target (a budget or goal in the value's own unit) with a goodDirection of up or down draws the value in the success or danger tone by which side of the target it is on, and the tile says so in words. Consecutive metric blocks are gathered into a responsive tile row of two to four tiles. From artifact schema version ${String(CANVAS_SHEET_READINGS_SCHEMA_VERSION)} a metric may read its value from a spreadsheet in the same artifact through sourceSheet { blockId, sheetId, range, total? }: one cell such as B14, or a range with a total of sum, average, count, min, or max; the host writes the value every time the artifact is saved, and a reader opens the rows behind it.`,
    },
    "code-excerpt": {
      use: "Code, or a Mermaid diagram you already have, which the host imports as a typed diagram.",
      detail:
        "A Mermaid diagram you already have may be passed as a code-excerpt block with language mermaid: the host translates a flowchart or graph (any direction, drawn down or right; [ ] process, { } decision, ([ ]) or (( )) terminator, [( )] database, ( ) plain; {{ }}, [[ ]], [/ /], and [\\ \\] as a process whose detail names the shape; -->, ==>, ---, and -.-> links with labels; <--> as an arrow each way; a & b lists; nested subgraphs), a sequenceDiagram (participants, actors, messages, notes beside one participant or over two, activate and deactivate or + and -, nested; loop, alt and else, opt, and par and and as notes on the first and last message of each part; a box as a note naming its participants), a stateDiagram (transitions, [*] start and end, aliases, descriptions, composite states), an erDiagram (relationships with cardinalities, attributes, PK), or a mindmap into the matching typed block under the same blockId. Styling (classDef, class, style, linkStyle, :::class, %%{init}%%, a sequence rect) is dropped for the artifact theme, and so is a flowchart click line. Anything else, such as a classDiagram or another diagram type, critical or break, or another shape or link, keeps the code block, and the result's mermaid list says which blocks were imported and why any were not. Mermaid itself is never drawn.",
    },
    tabs: {
      use: "A long document arranged in labelled tabs.",
      detail: LAYOUT_GROUP_GUIDE,
    },
    columns: {
      use: "Blocks side by side in two to four columns.",
      detail: LAYOUT_GROUP_GUIDE,
    },
    dashboard: {
      use: "A KPI dashboard grid that places metric, progress, status, chart, and table blocks.",
      detail:
        "A KPI dashboard is a dashboard block: a title that names the region, an optional number of columns from 1 to 4 (four when absent), and up to 24 cells, each naming the blockId of a metric, progress, status, chart, or table block elsewhere in the same artifact, with an optional span of columns. Write the placed blocks as ordinary blocks and list them in reading order; each block sits in at most one cell, tab, or track, and a dashboard never places another dashboard, tabs, or columns. A tile takes one column and a chart or table two unless you give a span no wider than the grid. The grid is drawn where the dashboard sits and collapses to one column in a narrow dock or on a phone, in cell order. From artifact schema version 42, when the dashboard's charts all draw from one sheet through sourceSheet, filters may name up to three of that sheet's column ids: the reader picks a value in each, every chart drawn from the sheet redraws over the rows holding it, and every other cell says the filters do not apply. What the reader picks is never saved, and a share starts unfiltered.",
    },
  };

/**
 * The three ways a Canvas carries work, lowest first. Stated once, unscoped,
 * so an agent chooses a tier before it chooses a block kind.
 */
const TIER_GUIDE =
  'An artifact carries work in three tiers; use the lowest tier that delivers the result, and mix them in one artifact when the work needs it. 1. Typed blocks (headings, text, tables, metrics, charts, plans, the diagram kinds, and tabs and columns to arrange them) carry data: people comment on them, a revision edits them, and a share keeps their structure. 2. A static design frame carries the look: a design block of HTML and CSS that runs nothing, either a document in the workspace theme (an article, a spec, a design system) or screens and slides at a device size. 3. A running design frame carries behaviour: a design with "runsScript": true, for a prototype whose state changes as the person uses it. Describe design for the frame kit classes, how a frame shows real images, the limits a running frame keeps, and a finished example of each frame tier.';

const RECIPE_GUIDE =
  'Match the request to a document recipe before inventing a shape: "write a plan" uses implementation-plan, "plan a trip, route, or itinerary" uses route-itinerary, "write a memo or a one-page report" uses memo, "review this PR" uses code-review, "summarise research" uses research-brief, "decide between designs" uses architecture-review, "write an article" uses article, "make slides" uses slide-deck, "show the key numbers" uses dashboard, "design or redesign a website or landing page" uses design-prototype at desktop size with the page\'s real sections, "redesign an existing website" uses website-redesign, "pitch a product or a game" uses design-brief, "show the design system" uses design-system, "a UI kit or component sheet" uses ui-kit, "diagram the architecture or how the system fits together" uses architecture-diagram, "a prototype I can try" uses clickable-prototype, and "redesign the whole app window" uses app-redesign-prototype. A design slot names the size it is drawn at. Fill a recipe\'s roles from block kinds that exist today, and do not invent a block kind the catalogue does not have.';

const PREVIEW_GUIDE =
  "Preview returns the same picture the person will see and the warnings it can measure: an inline document past its height cap, and on a chart clipped labels, legend overflow, empty series, or ink below its contrast target, on a bar list clipped labels or empty series, and on a design each declared image the host could not draw, with the frames that name it, a frame whose content is wider than its page, text below its contrast target, each script error a running design threw as it loaded, and a running design that still moves with Reduce motion on (design-moves-under-reduced-motion, with the animations still running and whether its picture kept changing): honour prefers-reduced-motion in its CSS and script. Every other block kind gets no warnings, so read its picture yourself.";

/** When a design should run script, and what a running one still may not do. */
const DESIGN_PROTOTYPE_GUIDANCE =
  'When the person asks for a working prototype (state that changes as they click, such as a cart that fills or a form that validates), set "runsScript": true on the design. Its frames may then use inline <script> elements and event handlers (onclick and the like); keep everything in the design. Still refused: <script src>, remote images, fonts, stylesheets, and imports, <meta>, <base>, <link>, iframes and other embedded documents, links that leave the design, and theme workspace at a device size (style it yourself, or give it "theme": "brand" and a brand, which Octant writes into its page as it does for a static design). Fetch, XHR, WebSocket, forms, and new windows are blocked, so put its data in the script. That is not a promise of privacy: a script can still open a direct connection to another computer, which Octant does not block yet, so keep secrets and private data out of a prototype and never tell the person it cannot reach the network. The person starts it with Run in the thread, and Octant stops a prototype that stops responding or loads another page. Use it only when interaction needs state; a clickable flow between screens is a static design with href="#frameId" links. Octant\'s bridge runs first in the page and reports its height, its uncaught errors (the first 280 characters of each), and a heartbeat every second; a page silent for 5 seconds, posting more than 250 messages a second, or loading another page is stopped, and preview returns the errors it threw as it loaded. For 3D, a custom data graphic, or animation, name libraries from Octant\'s offline kit in "libraries": "three" (three.js 0.188.0, the global THREE), "d3" (D3 7.9.2, d3), "anime" (anime.js 5.1.0, anime), "react" (React 19.3.1, the globals React and ReactDOM, with ReactDOM.createRoot), and "reveal" (reveal.js 6.0.2, Reveal, with its stylesheet). Octant writes each into the page before your script, so read the global and never load them yourself; nothing else is admitted. They load nothing either, so build geometry, data, and textures in the script. A scene that repaints the whole page every frame reaches the desktop app at about 16 frames a second at 1920x1080, so keep what moves small. With "react" named, write a script as JSX in <script type="text/jsx">: Octant turns it into React.createElement calls as it writes the page and changes nothing else, so use no import or export, read React and ReactDOM as globals, and mount with ReactDOM.createRoot(element).render(<App />). A JSX error comes back from preview like any other error. A page that is a slideshow of its own, such as one the person brings, can name "reveal" at size "slide": put each slide in a <section> inside <div class="reveal"><div class="slides">, call Reveal.initialize({ hash: false }), and style the slides yourself, since its themes and plugins are not in the kit. For a presentation Octant keeps, make a deck instead. When a deck\'s slide runs in Present, Present offers its Next and Previous to the page first, as a cancelable "octant-step" event on window whose detail.step is "next" or "previous": call event.preventDefault() in the listener when the page takes the step itself, and Present moves the deck when it does not, or gives no answer within half a second. With reveal named, Octant takes the step for the page, calling Reveal.next() or Reveal.prev() while a fragment or a slide remains that way, unless the page listens for "octant-step" on window itself. Clicked into, a running slide keeps the arrow keys and Space for itself.';

/**
 * How a running design becomes an animation the person records, and how it
 * reads the Canvas's own tables and sheets. It is sent with describe only.
 */
const DESIGN_MOTION_DATA_GUIDANCE = `For an animation (an explainer, a product teaser, an animated chart), make a running design that plays by itself from the moment the page loads and give it "motion": {"seconds": 8}, its length in whole seconds, at most ${String(CANVAS_MAX_DESIGN_MOTION_SECONDS)}. In the desktop app the person records it to a video of exactly that length, and the library lists it as a video. Under prefers-reduced-motion, show its last state without moving. For a calculator, planner, or explorer that works on the person's own numbers, name each table or sheet of this artifact it reads in "data": [{"name": "sales", "blockId": "the table's block id"}] (lowercase names, at most ${String(CANVAS_MAX_DESIGN_DATA_SOURCES)}) and read it in the script with octant.data("sales"). A table arrives as {kind: "table", columns, rows}, each row an object keyed by column id; a sheet as {kind: "sheet", title, sheets: [{name, columns, rows}]}, with its formulas already worked out. The values are a frozen copy taken when the page is drawn, and the page cannot change them; revise the table or sheet to change the numbers.`;

/** How a design defines a component once and places it many times. */
const DESIGN_COMPONENT_GUIDANCE =
  'For a part that repeats (a card, a button, a list row, a nav item), define it once in the design\'s "components": [{ "componentId": "card", "name": "Card", "html": one element of static markup, "exposes": ["background", "width"] }], mark each element that holds text the copies differ in with data-octant-slot="title" and the like, and place a copy in a frame as that element with data-octant-component="card", a data-octant-id of its own, and its own text in each slot. Octant draws every copy again from its component whenever the artifact is saved: a copy keeps its slots\' content and the style properties its component exposes, and takes everything else, so change a component\'s html once to change every copy. Write a copy\'s slots and exposed styles only; a component holds no script and places no other component, and a copy sits inside no other copy. Remove data-octant-component from a copy to make it ordinary markup again.';

/**
 * How to build a whole app window as a running prototype without one giant
 * call. The numbers come from the contract so the guidance cannot drift from
 * what the host accepts.
 */
const DESIGN_APP_WINDOW_GUIDANCE = `For a whole app window (sidebar, threads, panes, tabs, settings), use size desktop (1440x900) with "runsScript": true, and build it in steps instead of one huge call. First create the artifact with the shell: the shared styles (put colours on :root as CSS variables such as --accent, so changing one variable recolours everything) and one frame holding the window's layout and its script. Then add each screen or pane with a revise that sends designEdits instead of blocks: [{"blockId": "...", "frames": [a complete frame to add, or to replace the frame with the same frameId], "styles": "the whole stylesheet, only if it changed", "removeFrameIds": []}] with the expectedSequence you last saw. Every other block and frame stays as it is. A frame and the stylesheet each hold at most ${String(CANVAS_MAX_DESIGN_MARKUP_LENGTH)} characters, and all the text in an artifact at most 256 KiB, so give each large screen its own frame. Keep state without a framework: one state object, one render() that writes the state to the page (set aria-current, aria-selected, or hidden on elements, and set CSS variables on document.documentElement), and one click listener on document that reads data-* attributes, updates state, and calls render(); a colour picker is an input type=color whose input event sets state.accent and calls render(). A script in any frame runs once when the page loads, and every frame is in the page, so the script can reach elements in all of them. Move between whole screens with href="#frameId". Describe design returns a working window to start from. Preview after the first step, then after the last.`;

function blockGuide(): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(BLOCK_GUIDANCE).map(([kind, guidance]) => [kind, guidance.use]),
  );
}

/**
 * The brand a Project lends its designs: the tokens of its design system
 * (`DESIGN.md`) when that file carries any, else the brand kit on the Project
 * record. Code and documents then share one palette.
 */
export type CanvasProjectBrand =
  | {
      readonly source: "design-system";
      readonly brand: CanvasDesignBrand;
      readonly path: string;
      readonly name: string;
    }
  | { readonly source: "brand-kit"; readonly brand: CanvasDesignBrand };

/**
 * Written only when the Project has a brand kit, so a thread without one is
 * never told to look for it.
 */
const BRAND_KIT_GUIDANCE =
  'This Project has a brand kit, returned as brandKit. A design that should look like the person\'s product or company sets "theme": "brand" and "brand" to those tokens unchanged (copy the whole object; do not invent colours or fonts). Frames then read --brand-<token> custom properties (for example var(--brand-color-primary) and var(--brand-font-heading)) and the kit classes pick up the colour, font, and radius roles. Without "theme": "brand" the design keeps the workspace theme or its own palette. A brand design cannot run script.';

/**
 * Written only when the Project's design system carries tokens. It names
 * every kind of Canvas item, because a design system that reached screens but
 * not the deck or the document would leave them looking like two products.
 */
const DESIGN_SYSTEM_GUIDANCE =
  'This Project has a design system, returned as designSystem: its file path, its name, and its tokens as brand. Every design you make here follows it: a document (size "document"), a slide deck (size "slide", and the deck block that presents those frames), a website, app screens, a UI kit, a flow\'s screens. Set "theme": "brand" and "brand" to designSystem.brand unchanged (copy the whole object; do not invent colours or fonts), and style from the --brand-<token> custom properties (for example var(--brand-color-primary) and var(--brand-font-heading)); the kit classes pick up the colour, font, and radius roles. A design that runs script takes the brand the same way. Follow the written rules of the design system as well as its tokens: the file is in your context or can be read at designSystem.path. An artifact you create here follows the design system on its own, so its charts, tables, metrics, and diagrams draw their series and accent colours from it (a "chart-1" to "chart-6" palette under colors, else its primary and secondary); title and label them in the design system\'s voice.';

function projectBrandFields(projectBrand: CanvasProjectBrand | undefined) {
  if (projectBrand === undefined) return {};
  return projectBrand.source === "brand-kit"
    ? { brandKit: projectBrand.brand }
    : {
        designSystem: {
          path: projectBrand.path,
          name: projectBrand.name,
          brand: projectBrand.brand,
        },
      };
}

function projectBrandGuidance(projectBrand: CanvasProjectBrand | undefined) {
  if (projectBrand === undefined) return undefined;
  return projectBrand.source === "brand-kit" ? BRAND_KIT_GUIDANCE : DESIGN_SYSTEM_GUIDANCE;
}

function describedGuidance(
  kinds: ReadonlyArray<string>,
  mode: ThreadRoute,
  textOwner: FolderlessThreadCanvasOwner = "project",
  projectBrand?: CanvasProjectBrand,
): Readonly<Record<string, string>> {
  const brandGuidance = projectBrandGuidance(projectBrand);
  const guidance: Record<string, string> = {};
  for (const kind of kinds) {
    const detail = BLOCK_GUIDANCE[kind]?.detail;
    if (detail === undefined) continue;
    // Which images a design can reach depends on the thread's mode, so that
    // part is written per describe rather than stored with the kind.
    guidance[kind] =
      kind === "design"
        ? [
            detail,
            designAssetGuidance(mode, textOwner),
            DESIGN_COMPONENT_GUIDANCE,
            DESIGN_PROTOTYPE_GUIDANCE,
            DESIGN_MOTION_DATA_GUIDANCE,
            DESIGN_APP_WINDOW_GUIDANCE,
            ...(brandGuidance === undefined ? [] : [brandGuidance]),
          ].join(" ")
        : detail;
  }
  return guidance;
}

export function canvasToolDescription(
  mode: ThreadRoute,
  scope: "thread" | "run" = "thread",
  textOwner: FolderlessThreadCanvasOwner = "project",
): string {
  const where =
    mode === THREAD_ROUTE.text
      ? scope === "run"
        ? "this run"
        : textOwner === "thread"
          ? "this thread"
          : "this Project"
      : mode === THREAD_ROUTE.folder
        ? scope === "run"
          ? "this run's folder"
          : "this thread's folder"
        : scope === "run"
          ? "this run's checkout"
          : "this thread's checkout";
  return [
    `Create, read, or revise an Octant artifact: a structured, revisable document bound to ${where}.`,
    "Deliver work as an artifact rather than a long reply whenever the user will keep, share, present, or come back to it: a report, memo, plan, map, spec, comparison, article, slide deck, dashboard, web page, design or mockup, diagram, or prototype, and any reply that needs headings, tables, or charts, or runs past a few paragraphs. Author it here; for a sidebar artifact, reply in one or two sentences saying what it holds.",
    "Keep in the reply what is read once: short answers, a one-off snippet or command, clarifying questions (more than four decisions: an artifact choice block), and conversation. When in doubt, make the artifact; the user may ask for plain text.",
    scope === "run"
      ? "When the request iterates on earlier work, revise the existing artifact instead of creating another: list returns this run's artifacts, and read returns one's current blocks and sequence."
      : "When the request iterates on earlier work, revise the thread's existing artifact instead of creating another: list returns this thread's artifacts, and read returns one's current blocks and sequence.",
    "Operations: describe, list, read, create, revise, preview, comment. Before you author, call describe: with no block kinds it lists every kind, when to use the structured ones, the document recipes to start from, and a create example; with up to three blockKinds, their exact schemas, guidance, and examples. Start from a document recipe before inventing a shape, and make it look finished: typed blocks for data, a design frame only for the look.",
    "Author the content in blocks, not in prompt. Use structured blocks rather than HTML, JavaScript, or CSS; only a design block's frames are HTML and CSS; they load nothing, and run script only in a design that declares it. Mermaid is never drawn; describe code-excerpt for how a Mermaid diagram you already have becomes a typed diagram. rich-text renders safe Markdown (lists, emphasis, tasks, links); use heading blocks for sections and typed blocks for data, tables, charts, or spreadsheets.",
    "An artifact is a document: it grants no file, shell, Git, or network access. Creation adds a card to this thread and offers the artifact in its dock; the user can also select Open artifact. Never claim the user read it or invent a download URL.",
    "Choose where the thread shows it. A visualization that answers the current question goes inline, and so does a summary of findings that carry numbers, a trend, or a comparison (or screenshots from a visual review): a chart, a map, metrics, a small dashboard, a table, a diagram, a read-only plan, a compact choice, or an interactive visual as a document-size design. It shows above your reply, so do not describe it; reply with only what it does not already say. Longer documents, editable plans, long forms, mockups, and device-size designs stay in the sidebar (omit presentation); when shown as a card, presentationNote says why.",
    "Revise with the canvasId, the last observed expectedSequence, and the complete replacement blocks; people edit artifacts too, so read before revising and keep their changes. Reference blocks require source ids already in the artifact source manifest; create attaches no sources. Never invent file or artifact references.",
    "Preview once after you create or revise a chart, treemap, design, or inline artifact, revise to fix what its warnings or picture show, then reply. An unchanged document previews the same.",
  ].join(" ");
}

/** What became of each Mermaid code block an authoring call carried. */
type CanvasMermaidOutcome =
  | { readonly blockId: string; readonly status: "imported"; readonly kind: string }
  | {
      readonly blockId: string;
      readonly status: "kept-as-code";
      readonly reason: CanvasMermaidRefusalReason;
      readonly line?: number;
      readonly detail: string;
    };

/**
 * A change to one design, applied to the version the author read. Frames are
 * kept loose here: the merged block is decoded whole, so the block schema is
 * the one place that says what a frame is.
 */
interface CanvasDesignFrameEdit {
  readonly frameId: string;
  readonly title?: string;
  readonly customSize?: { readonly width: number; readonly height: number };
  readonly layerOps?: ReadonlyArray<CanvasDesignLayerOp>;
}

interface CanvasDesignEdit {
  readonly blockId: string;
  readonly styles?: string;
  readonly frames?: ReadonlyArray<unknown>;
  readonly removeFrameIds?: ReadonlyArray<string>;
  readonly frameEdits?: ReadonlyArray<CanvasDesignFrameEdit>;
  readonly fonts?: ReadonlyArray<unknown>;
}

interface CanvasAuthoringInput {
  readonly operation: "create" | "revise";
  readonly mermaid?: ReadonlyArray<CanvasMermaidOutcome>;
  readonly title?: string;
  readonly canvasId?: string;
  readonly expectedSequence?: number;
  readonly prompt?: string;
  /** Empty when `designEdits`, `blockEdits`, `spreadsheetEdits`, or `mockupEdits` is set. */
  readonly blocks: ReadonlyArray<CanvasBlock>;
  readonly designEdits?: ReadonlyArray<CanvasDesignEdit>;
  readonly blockEdits?: ReadonlyArray<CanvasBlockEdit>;
  readonly spreadsheetEdits?: ReadonlyArray<{
    readonly blockId: string;
    readonly ops: ReadonlyArray<CanvasSpreadsheetEditOp>;
  }>;
  readonly mockupEdits?: ReadonlyArray<{
    readonly blockId: string;
    readonly edits: ReadonlyArray<CanvasMockupNodeEdit>;
  }>;
  readonly presentation?: CanvasPresentation;
  /**
   * The look the Canvas wears from this version on: a preset, or the agent's
   * own look, which passed the library's checks when it was read.
   */
  readonly look?: CanvasDesignSystem;
  /** The header and page setup the document carries from this version on. */
  readonly document?: CanvasDocumentSetup;
  /**
   * A revise that changes the look or the document setup alone and keeps the
   * blocks as they stand.
   */
  readonly keepsBlocks?: true;
}

function parseMockupEdits(
  raw: unknown,
):
  | ReadonlyArray<{ readonly blockId: string; readonly edits: ReadonlyArray<CanvasMockupNodeEdit> }>
  | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_BLOCK_EDITS) {
    return { error: `mockupEdits carries one to ${String(MAX_BLOCK_EDITS)} mockup patches.` };
  }
  const patches: Array<{
    readonly blockId: string;
    readonly edits: ReadonlyArray<CanvasMockupNodeEdit>;
  }> = [];
  for (const [index, entry] of raw.entries()) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { error: `Mockup edit ${String(index + 1)} is not an object.` };
    }
    const rec = entry as Record<string, unknown>;
    if (
      typeof rec["blockId"] !== "string" ||
      !Array.isArray(rec["edits"]) ||
      rec["edits"].length === 0
    ) {
      return { error: `Mockup edit ${String(index + 1)} requires blockId and non-empty edits.` };
    }
    patches.push({
      blockId: rec["blockId"],
      edits: rec["edits"] as ReadonlyArray<CanvasMockupNodeEdit>,
    });
  }
  return patches;
}

function parseSpreadsheetEdits(raw: unknown):
  | ReadonlyArray<{
      readonly blockId: string;
      readonly ops: ReadonlyArray<CanvasSpreadsheetEditOp>;
    }>
  | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_BLOCK_EDITS) {
    return {
      error: `spreadsheetEdits carries one to ${String(MAX_BLOCK_EDITS)} spreadsheet patches.`,
    };
  }
  const patches: Array<{
    readonly blockId: string;
    readonly ops: ReadonlyArray<CanvasSpreadsheetEditOp>;
  }> = [];
  for (const [index, entry] of raw.entries()) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { error: `Spreadsheet edit ${String(index + 1)} is not an object.` };
    }
    const rec = entry as Record<string, unknown>;
    if (
      typeof rec["blockId"] !== "string" ||
      !Array.isArray(rec["ops"]) ||
      rec["ops"].length === 0
    ) {
      return { error: `Spreadsheet edit ${String(index + 1)} requires blockId and non-empty ops.` };
    }
    const ops: CanvasSpreadsheetEditOp[] = [];
    for (const [opIndex, op] of rec["ops"].entries()) {
      const name =
        typeof op === "object" && op !== null ? (op as Record<string, unknown>)["op"] : undefined;
      if (typeof name !== "string" || !SPREADSHEET_TOOL_OPS.has(name)) {
        ops.push(op as CanvasSpreadsheetEditOp);
        continue;
      }
      // A change to a sheet's tools is read whole before anything applies it,
      // so a field the host does not know, or a value out of its range, is
      // refused rather than written.
      try {
        ops.push(decodeCanvasSpreadsheetToolEdit(op));
      } catch {
        return {
          error: `Spreadsheet edit ${String(index + 1)}, op ${String(opIndex + 1)} is invalid: ${name} takes the fields describe lists for a spreadsheet, each a valid value or null to clear it.`,
        };
      }
    }
    patches.push({ blockId: rec["blockId"], ops });
  }
  return patches;
}

const SPREADSHEET_TOOL_OPS: ReadonlySet<string> = new Set([
  "set-sheet-tools",
  "set-column",
  "set-names",
]);

function parseBlockEdits(raw: unknown): ReadonlyArray<CanvasBlockEdit> | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_BLOCK_EDITS) {
    return { error: `blockEdits carries one to ${String(MAX_BLOCK_EDITS)} block changes.` };
  }
  const edits: CanvasBlockEdit[] = [];
  for (const [index, entry] of raw.entries()) {
    try {
      edits.push(decodeCanvasBlockEdit(entry));
    } catch {
      return {
        error: `Block edit ${String(index + 1)} is invalid: use op replace, insert-after, delete, or move with valid block fields.`,
      };
    }
  }
  return edits;
}

const decodeDesignFrameCustomSize = Schema.decodeUnknownSync(CanvasDesignFrameCustomSize, {
  onExcessProperty: "error",
});

function parseDesignEdits(raw: unknown): ReadonlyArray<CanvasDesignEdit> | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_DESIGN_EDITS) {
    return { error: `designEdits carries one to ${String(MAX_DESIGN_EDITS)} design changes.` };
  }
  const edits: CanvasDesignEdit[] = [];
  for (const [index, entry] of raw.entries()) {
    const at = `Design edit ${String(index + 1)}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return { error: `${at} is not an object.` };
    }
    const record = entry as Record<string, unknown>;
    const unknownKey = Object.keys(record).find(
      (key) =>
        !["blockId", "styles", "frames", "removeFrameIds", "frameEdits", "fonts"].includes(key),
    );
    if (unknownKey !== undefined) {
      return { error: `${at} has a field this host does not know: ${unknownKey}.` };
    }
    const { blockId, styles, frames, removeFrameIds, frameEdits, fonts } = record;
    if (typeof blockId !== "string") return { error: `${at} needs the blockId of a design.` };
    if (styles !== undefined && typeof styles !== "string") {
      return { error: `${at} styles must be text.` };
    }
    if (frames !== undefined && !Array.isArray(frames)) {
      return { error: `${at} frames must be a list.` };
    }
    if (
      removeFrameIds !== undefined &&
      (!Array.isArray(removeFrameIds) || !removeFrameIds.every((id) => typeof id === "string"))
    ) {
      return { error: `${at} removeFrameIds must be a list of frame ids.` };
    }
    if (fonts !== undefined && !Array.isArray(fonts)) {
      return { error: `${at} fonts must be a list.` };
    }
    let parsedFrameEdits: CanvasDesignFrameEdit[] | undefined;
    if (frameEdits !== undefined) {
      if (!Array.isArray(frameEdits) || frameEdits.length === 0) {
        return { error: `${at} frameEdits must be a non-empty list.` };
      }
      parsedFrameEdits = [];
      for (const [feIndex, fe] of frameEdits.entries()) {
        const feAt = `${at} frameEdits[${String(feIndex)}]`;
        if (typeof fe !== "object" || fe === null || Array.isArray(fe)) {
          return { error: `${feAt} is not an object.` };
        }
        const feRec = fe as Record<string, unknown>;
        const unknownFeKey = Object.keys(feRec).find(
          (key) => !["frameId", "title", "customSize", "layerOps"].includes(key),
        );
        if (unknownFeKey !== undefined) {
          return { error: `${feAt} has a field this host does not know: ${unknownFeKey}.` };
        }
        if (typeof feRec["frameId"] !== "string" || feRec["frameId"].trim().length === 0) {
          return { error: `${feAt} needs frameId.` };
        }
        if (feRec["title"] !== undefined && typeof feRec["title"] !== "string") {
          return { error: `${feAt} title must be text.` };
        }
        let parsedCustomSize: CanvasDesignFrameCustomSize | undefined;
        if (feRec["customSize"] !== undefined) {
          try {
            parsedCustomSize = decodeDesignFrameCustomSize(feRec["customSize"]);
          } catch {
            return {
              error: `${feAt} customSize must have integer width (240..2560) and height (240..4096).`,
            };
          }
        }
        let parsedLayerOps: CanvasDesignLayerOp[] | undefined;
        if (feRec["layerOps"] !== undefined) {
          if (!Array.isArray(feRec["layerOps"]) || feRec["layerOps"].length === 0) {
            return { error: `${feAt} layerOps must be a non-empty list.` };
          }
          if (feRec["layerOps"].length > DESIGN_MAX_LAYER_OPS_PER_EDIT) {
            return {
              error: `${feAt} layerOps allows at most ${String(DESIGN_MAX_LAYER_OPS_PER_EDIT)} operations per frame edit.`,
            };
          }
          parsedLayerOps = [];
          for (const [opIndex, rawOp] of feRec["layerOps"].entries()) {
            const parsedOp = parseDesignLayerOp(rawOp);
            if (!parsedOp.ok) {
              return { error: `${feAt} layerOps[${String(opIndex)}]: ${parsedOp.message}` };
            }
            parsedLayerOps.push(parsedOp.op);
          }
        }
        if (
          feRec["title"] === undefined &&
          parsedCustomSize === undefined &&
          parsedLayerOps === undefined
        ) {
          return { error: `${feAt} changes nothing: give title, customSize, or layerOps.` };
        }
        parsedFrameEdits.push({
          frameId: feRec["frameId"],
          ...(typeof feRec["title"] === "string" ? { title: feRec["title"] } : {}),
          ...(parsedCustomSize === undefined ? {} : { customSize: parsedCustomSize }),
          ...(parsedLayerOps === undefined ? {} : { layerOps: parsedLayerOps }),
        });
      }
    }
    if (
      styles === undefined &&
      frames === undefined &&
      removeFrameIds === undefined &&
      parsedFrameEdits === undefined &&
      fonts === undefined
    ) {
      return {
        error: `${at} changes nothing: give styles, frames, removeFrameIds, frameEdits, or fonts.`,
      };
    }
    edits.push({
      blockId,
      ...(styles === undefined ? {} : { styles }),
      ...(frames === undefined ? {} : { frames }),
      ...(removeFrameIds === undefined ? {} : { removeFrameIds }),
      ...(parsedFrameEdits === undefined ? {} : { frameEdits: parsedFrameEdits }),
      ...(fonts === undefined ? {} : { fonts }),
    });
  }
  return edits;
}

/**
 * The blocks with each edit applied: styles replaced, frames added or replaced
 * by frameId, frames removed, or incremental layer ops applied by data-octant-id.
 * Every block the edits do not name is kept as read, so a person's changes and
 * the other blocks survive an incremental build.
 */
function applyDesignEdits(
  blocks: ReadonlyArray<CanvasBlock>,
  edits: ReadonlyArray<CanvasDesignEdit>,
):
  | { readonly blocks: ReadonlyArray<CanvasBlock>; readonly createdIds: ReadonlyArray<string> }
  | { readonly error: string } {
  const next = [...blocks];
  const createdIds: string[] = [];
  for (const edit of edits) {
    const index = next.findIndex((block) => String(block.blockId) === edit.blockId);
    const design = next[index];
    if (design === undefined || design.kind !== "design") {
      return { error: `${edit.blockId} is not a design in this artifact.` };
    }
    const frames: unknown[] = [...design.frames];
    for (const frameId of edit.removeFrameIds ?? []) {
      const at = frames.findIndex(
        (frame) => String((frame as { frameId: unknown }).frameId) === frameId,
      );
      if (at === -1) return { error: `${edit.blockId} has no frame ${frameId} to remove.` };
      frames.splice(at, 1);
    }
    for (const frame of edit.frames ?? []) {
      const frameId =
        typeof frame === "object" && frame !== null
          ? String((frame as { frameId?: unknown }).frameId)
          : "";
      const at = frames.findIndex(
        (kept) => String((kept as { frameId: unknown }).frameId) === frameId,
      );
      if (at === -1) frames.push(frame);
      else frames[at] = frame;
    }
    const declaredAssets = new Set((design.assets ?? []).map((a) => String(a.assetId)));
    for (const frameEdit of edit.frameEdits ?? []) {
      const at = frames.findIndex(
        (kept) => String((kept as { frameId: unknown }).frameId) === frameEdit.frameId,
      );
      if (at === -1) {
        return { error: `${edit.blockId} has no frame ${frameEdit.frameId} to edit.` };
      }
      let targetFrame = frames[at] as (typeof design.frames)[number];
      if (frameEdit.title !== undefined) {
        targetFrame = { ...targetFrame, title: frameEdit.title };
      }
      if (frameEdit.customSize !== undefined) {
        targetFrame = { ...targetFrame, customSize: frameEdit.customSize };
      }
      if (frameEdit.layerOps !== undefined && frameEdit.layerOps.length > 0) {
        const applied = applyDesignFrameLayerOps({
          frame: targetFrame,
          ops: frameEdit.layerOps,
          declaredAssets,
          runsScript: design.runsScript === true,
        });
        if (!applied.ok)
          return { error: `${edit.blockId}/${frameEdit.frameId}: ${applied.message}` };
        targetFrame = applied.frame;
        createdIds.push(...applied.createdIds);
      }
      frames[at] = targetFrame;
    }
    try {
      next[index] = decodeCanvasBlock({
        ...design,
        schemaVersion: CANVAS_SCHEMA_VERSION,
        ...(edit.styles === undefined ? {} : { styles: edit.styles }),
        ...(edit.fonts === undefined ? {} : { fonts: edit.fonts }),
        frames,
      });
    } catch {
      return {
        error: `${edit.blockId} is not a valid design after that edit: check each frame's frameId, title, html, customSize, and fonts.`,
      };
    }
  }
  return { blocks: next, createdIds };
}

type CanvasToolInput =
  | CanvasAuthoringInput
  | {
      readonly operation: "describe";
      readonly blockKinds?: ReadonlyArray<string>;
      readonly guide?: "look" | "template" | "document" | "deck";
    }
  | { readonly operation: "list" }
  | { readonly operation: "read"; readonly canvasId: string }
  | {
      readonly operation: "comment";
      readonly canvasId: string;
      readonly comments: ReadonlyArray<AgentCanvasComment>;
    }
  | {
      readonly operation: "preview";
      readonly canvasId: string;
      readonly version?: number;
      readonly width?: CanvasPreviewWidth;
      readonly theme?: "light" | "dark";
    };

function listedDocumentRecipes(recipes: ReadonlyArray<CanvasDocumentRecipe>): ReadonlyArray<{
  readonly id: string;
  readonly title: string;
  readonly whenToUse: string;
  readonly skeleton: ReadonlyArray<{
    readonly kind: string;
    readonly role: string;
    readonly size?: string;
  }>;
}> {
  return recipes.map((recipe) => ({
    id: String(recipe.id),
    title: recipe.title,
    whenToUse: recipe.whenToUse,
    skeleton: recipe.skeleton.map((block) => ({
      kind: block.kind,
      role: block.role,
      ...(block.size === undefined ? {} : { size: block.size }),
    })),
  }));
}

/**
 * The authority a Canvas an agent wrote carries: none.
 *
 * A drawing is a document. It reads nothing and runs nothing, so it asks for
 * no filesystem, shell, Git, network, tool, or subagent authority, and the
 * chat-virtual clamp would refuse it if it did.
 */
function documentAuthority(): {
  readonly filesystem: false;
  readonly shell: false;
  readonly git: false;
  readonly network: false;
  readonly tools: false;
  readonly subagents: false;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly permissionPersistence: PermissionPersistence;
} {
  return {
    filesystem: false,
    shell: false,
    git: false,
    network: false,
    tools: false,
    subagents: false,
    executionPolicy: "plan",
    permissionPersistence: "current-session",
  };
}

/**
 * An image block an agent writes with `file` names a picture in its thread's
 * folder or checkout. The host keeps a copy now and the block names the copy
 * (`keptImage`), so the picture outlives the file, the worktree, and a later
 * edit, and the agent can delete the file so it is never committed. Every
 * other input passes through unchanged, and a file that cannot be kept
 * refuses the whole call with its reason, before anything is written.
 */
async function keepNamedImageFiles(
  inputJson: string,
  options: {
    readonly port: Pick<CanvasAgentToolPort, "keepImageFile">;
    readonly originThreadId: string;
    readonly resolveTarget: () => Promise<ResolvedCanvasTarget>;
  },
): Promise<{ readonly inputJson: string } | { readonly error: string }> {
  let raw: unknown;
  try {
    raw = JSON.parse(inputJson);
  } catch {
    return { inputJson };
  }
  if (typeof raw !== "object" || raw === null) return { inputJson };
  const record = raw as Record<string, unknown>;
  if (record["operation"] !== "create" && record["operation"] !== "revise") return { inputJson };
  const edits = Array.isArray(record["blockEdits"]) ? record["blockEdits"] : [];
  const written = [
    ...(Array.isArray(record["blocks"]) ? record["blocks"] : []),
    ...edits.map((edit: unknown) =>
      typeof edit === "object" && edit !== null
        ? (edit as Record<string, unknown>)["block"]
        : undefined,
    ),
  ];
  const naming = written.filter(
    (block): block is Record<string, unknown> =>
      typeof block === "object" &&
      block !== null &&
      (block as Record<string, unknown>)["kind"] === "image" &&
      typeof (block as Record<string, unknown>)["file"] === "string",
  );
  if (naming.length === 0) return { inputJson };
  const target = await options.resolveTarget();
  if (target.kind === "refused") return { error: target.error };
  if (target.mode === THREAD_ROUTE.text || target.project === undefined) {
    return {
      error:
        "This artifact has no folder to keep a picture from. Show a generated image with generatedImageId instead.",
    };
  }
  const keep = options.port.keepImageFile;
  if (keep === undefined) return { error: "This host cannot keep a picture from a file." };
  for (const block of naming) {
    const outcome = await keep({
      mode: target.mode,
      projectId: target.project.id,
      threadId: options.originThreadId,
      path: String(block["file"]),
    });
    if (outcome.status === "refused") {
      return { error: `Image block ${String(block["blockId"])}: ${outcome.reason}` };
    }
    delete block["file"];
    block["keptImage"] = { sha256: outcome.sha256, byteLength: outcome.byteLength };
  }
  return { inputJson: JSON.stringify(record) };
}

/**
 * A choice block may name the Canvas behind an option as a look or a
 * template the person can keep. Each must be a Canvas this thread made and
 * can read, so an agent never offers the person a Canvas from elsewhere; the
 * person's window still reads it under its own authority when they keep it.
 */
function choiceCandidateRefusal(
  inputJson: string,
  madeHere: (canvasId: string) => boolean,
): string | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(inputJson);
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const edits = Array.isArray(record["blockEdits"]) ? record["blockEdits"] : [];
  const written = [
    ...(Array.isArray(record["blocks"]) ? record["blocks"] : []),
    ...edits.map((edit: unknown) =>
      typeof edit === "object" && edit !== null
        ? (edit as Record<string, unknown>)["block"]
        : undefined,
    ),
  ];
  for (const block of written) {
    if (typeof block !== "object" || block === null) continue;
    const fields = block as Record<string, unknown>;
    if (fields["kind"] !== "choice" || !Array.isArray(fields["candidates"])) continue;
    for (const candidate of fields["candidates"] as ReadonlyArray<unknown>) {
      const named =
        typeof candidate === "object" && candidate !== null
          ? (candidate as Record<string, unknown>)["canvasId"]
          : undefined;
      if (typeof named !== "string" || !madeHere(named)) {
        return `Choice block ${String(fields["blockId"])}: each candidate must name an artifact this thread made.`;
      }
    }
  }
  return undefined;
}

const AGENT_COMMENT_ANCHOR_SHAPE =
  '{"kind": "frame", "blockId", "frameId", "elementId"?} for a design frame or one of its layers, or {"kind": "block", "blockId"}';

/** The comments an agent leaves, each a block or design frame anchor and a body. */
function parseCommentInput(
  record: Record<string, unknown>,
): CanvasToolInput | { readonly error: string } {
  const canvasId = record["canvasId"];
  if (typeof canvasId !== "string") return { error: "A comment needs the canvasId it is on." };
  const comments = record["comments"];
  if (!Array.isArray(comments) || comments.length === 0 || comments.length > MAX_AGENT_COMMENTS) {
    return {
      error: `Send one to ${String(MAX_AGENT_COMMENTS)} comments, each { anchor, body }.`,
    };
  }
  const parsed: AgentCanvasComment[] = [];
  for (const [index, entry] of comments.entries()) {
    const at = `Comment ${String(index + 1)}`;
    if (typeof entry !== "object" || entry === null) {
      return { error: `${at} is not { anchor, body }.` };
    }
    const body: unknown = Reflect.get(entry, "body");
    if (
      typeof body !== "string" ||
      body.trim() === "" ||
      body.trim().length > CANVAS_COMMENT_BODY_MAX_CHARS
    ) {
      return {
        error: `${at} needs a body of 1 to ${String(CANVAS_COMMENT_BODY_MAX_CHARS)} characters.`,
      };
    }
    let anchor: CanvasCommentAnchor;
    try {
      anchor = decodeCanvasCommentAnchor(Reflect.get(entry, "anchor"));
    } catch {
      return { error: `${at} needs an anchor: ${AGENT_COMMENT_ANCHOR_SHAPE}.` };
    }
    if (anchor.kind !== "frame" && anchor.kind !== "block") {
      return { error: `${at} anchors to a ${anchor.kind}; use ${AGENT_COMMENT_ANCHOR_SHAPE}.` };
    }
    parsed.push({ anchor, body: body.trim() });
  }
  return { operation: "comment", canvasId, comments: parsed };
}

/**
 * Why an agent's comment cannot stand on this version: each names a block it
 * holds and, for a design, one of its frames and a layer that frame draws.
 */
export function agentCommentAnchorRefusal(
  blocks: ReadonlyArray<CanvasBlock>,
  comments: ReadonlyArray<AgentCanvasComment>,
): string | undefined {
  for (const [index, { anchor }] of comments.entries()) {
    const at = `Comment ${String(index + 1)}`;
    if (anchor.kind !== "frame" && anchor.kind !== "block") {
      return `${at} anchors to a ${anchor.kind}; use ${AGENT_COMMENT_ANCHOR_SHAPE}.`;
    }
    const block = blocks.find((entry) => String(entry.blockId) === String(anchor.blockId));
    if (block === undefined) {
      return `${at} names block ${String(anchor.blockId)}, which this version does not hold.`;
    }
    if (anchor.kind === "block") continue;
    if (block.kind !== "design") {
      return `${at} names a frame of ${String(anchor.blockId)}, which is not a design.`;
    }
    const frame = block.frames.find((entry) => String(entry.frameId) === String(anchor.frameId));
    if (frame === undefined) {
      return `${at} names frame ${String(anchor.frameId)}, which ${String(anchor.blockId)} does not hold.`;
    }
    if (
      anchor.elementId !== undefined &&
      !readDesignFrameLayers(ensureDesignLayerIds(frame.html).html).some(
        (layer) => layer.id === String(anchor.elementId),
      )
    ) {
      return `${at} names layer ${String(anchor.elementId)}, which frame ${String(anchor.frameId)} does not draw.`;
    }
  }
  return undefined;
}

function parseInput(inputJson: string): CanvasToolInput | { readonly error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(inputJson);
  } catch {
    return { error: "Artifact tool input is not valid JSON." };
  }
  if (typeof raw !== "object" || raw === null) return { error: "Artifact tool input is invalid." };
  const record = raw as Record<string, unknown>;
  const operation = record["operation"];
  if (operation === "describe") {
    const requested = record["blockKinds"];
    const guide = record["guide"];
    if (guide !== undefined) {
      if (guide !== "look" && guide !== "template" && guide !== "document" && guide !== "deck") {
        return { error: "A describe guide is look, template, document, or deck." };
      }
      if (requested !== undefined) {
        return { error: "Describe a guide or block kinds, not both in one call." };
      }
      return { operation, guide };
    }
    if (requested === undefined) return { operation };
    if (
      !Array.isArray(requested) ||
      requested.length === 0 ||
      requested.length > MAX_DESCRIBED_BLOCK_KINDS ||
      !requested.every(
        (kind): kind is string =>
          typeof kind === "string" && blockKinds.some((known) => known === kind),
      )
    )
      return {
        error: "Describe needs one to three known block kinds, or no blockKinds to list them.",
      };
    return { operation, blockKinds: requested };
  }
  if (operation === "list") return { operation };
  if (operation === "read") {
    const canvasId = record["canvasId"];
    return typeof canvasId === "string"
      ? { operation, canvasId }
      : { error: "Reading an artifact needs its canvasId." };
  }
  if (operation === "preview") {
    const canvasId = record["canvasId"];
    if (typeof canvasId !== "string") {
      return { error: "A preview needs the canvasId of the artifact to look at." };
    }
    const version = record["version"];
    if (
      version !== undefined &&
      (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    ) {
      return { error: "A preview version is a whole number from 1." };
    }
    const width = record["width"];
    let previewWidth: CanvasPreviewWidth | undefined;
    if (width !== undefined) {
      if (width === "inline" || width === "sidebar") previewWidth = width;
      else if (
        typeof width === "number" &&
        Number.isInteger(width) &&
        width >= 320 &&
        width <= 1200
      )
        previewWidth = width;
      else
        return {
          error:
            "A preview width is inline, sidebar, or a whole number of pixels from 320 to 1200.",
        };
    }
    const theme = record["theme"];
    if (theme !== undefined && theme !== "light" && theme !== "dark") {
      return { error: "A preview theme is light or dark." };
    }
    return {
      operation,
      canvasId,
      ...(version === undefined ? {} : { version }),
      ...(previewWidth === undefined ? {} : { width: previewWidth }),
      ...(theme === undefined ? {} : { theme }),
    };
  }
  // Keeping a look or a template is the person's act; say so plainly, so
  // the agent asks them rather than reporting a save that never happened.
  if (operation === "comment") return parseCommentInput(record);
  if (typeof operation === "string" && /^(?:save|keep|store)/i.test(operation)) {
    return { error: CANVAS_SAVE_REFUSAL };
  }
  if (operation !== "create" && operation !== "revise") {
    return {
      error:
        "Artifact tool operation must be describe, list, read, create, revise, preview, or comment.",
    };
  }
  let designEdits: ReadonlyArray<CanvasDesignEdit> | undefined;
  if (record["designEdits"] !== undefined) {
    if (operation !== "revise")
      return { error: "designEdits change an artifact, so they belong to revise." };
    if (record["blocks"] !== undefined || record["blockEdits"] !== undefined) {
      return { error: "Send blocks, designEdits, or blockEdits to revise, not more than one." };
    }
    const parsed = parseDesignEdits(record["designEdits"]);
    if ("error" in parsed) return parsed;
    designEdits = parsed;
  }
  let blockEdits: ReadonlyArray<CanvasBlockEdit> | undefined;
  if (record["blockEdits"] !== undefined) {
    if (operation !== "revise")
      return { error: "blockEdits change an artifact, so they belong to revise." };
    if (record["blocks"] !== undefined || record["spreadsheetEdits"] !== undefined) {
      return { error: "Send one of blocks, designEdits, blockEdits, or spreadsheetEdits." };
    }
    const parsed = parseBlockEdits(record["blockEdits"]);
    if ("error" in parsed) return parsed;
    blockEdits = parsed;
  }
  let spreadsheetEdits:
    | ReadonlyArray<{
        readonly blockId: string;
        readonly ops: ReadonlyArray<CanvasSpreadsheetEditOp>;
      }>
    | undefined;
  if (record["spreadsheetEdits"] !== undefined) {
    if (operation !== "revise")
      return { error: "spreadsheetEdits change an artifact, so they belong to revise." };
    if (record["blocks"] !== undefined || record["mockupEdits"] !== undefined) {
      return {
        error: "Send one of blocks, designEdits, blockEdits, spreadsheetEdits, or mockupEdits.",
      };
    }
    const parsed = parseSpreadsheetEdits(record["spreadsheetEdits"]);
    if ("error" in parsed) return parsed;
    spreadsheetEdits = parsed;
  }
  let mockupEdits:
    | ReadonlyArray<{
        readonly blockId: string;
        readonly edits: ReadonlyArray<CanvasMockupNodeEdit>;
      }>
    | undefined;
  if (record["mockupEdits"] !== undefined) {
    if (operation !== "revise")
      return { error: "mockupEdits change an artifact, so they belong to revise." };
    if (record["blocks"] !== undefined) {
      return { error: "Send blocks or mockupEdits to revise, not both." };
    }
    const parsed = parseMockupEdits(record["mockupEdits"]);
    if ("error" in parsed) return parsed;
    mockupEdits = parsed;
  }
  const hasPatchEdits =
    designEdits !== undefined ||
    blockEdits !== undefined ||
    spreadsheetEdits !== undefined ||
    mockupEdits !== undefined;
  let look: CanvasDesignSystem | undefined;
  if (record["look"] !== undefined) {
    const read = readToolLook(record["look"]);
    if ("error" in read) return read;
    look = read.designSystem;
  }
  let documentSetup: CanvasDocumentSetup | undefined;
  if (record["document"] !== undefined) {
    try {
      documentSetup = decodeToolDocumentSetup(record["document"]);
    } catch {
      return {
        error:
          'A document is { subtitle?, byline?, date? (YYYY-MM-DD), status? { label, tone }, contents?: true, page? { size: "a4" | "letter", margins?, cover?, header?, footer?, pageNumbers? } } (describe with guide "document").',
      };
    }
  }
  // A revise may change the look or the document setup alone; the host keeps
  // the blocks as they stand.
  const keepsBlocks =
    operation === "revise" &&
    (look !== undefined || documentSetup !== undefined) &&
    !hasPatchEdits &&
    record["blocks"] === undefined;
  const blocks: unknown = hasPatchEdits || keepsBlocks ? [] : record["blocks"];
  if (!Array.isArray(blocks) || (blocks.length === 0 && !hasPatchEdits && !keepsBlocks)) {
    return { error: "An artifact needs at least one block." };
  }
  if (blocks.length > MAX_AUTHORED_BLOCKS) {
    return {
      error: `An artifact authoring call carries at most ${String(MAX_AUTHORED_BLOCKS)} blocks.`,
    };
  }
  const decoded: CanvasBlock[] = [];
  const mermaid: CanvasMermaidOutcome[] = [];
  for (const [index, block] of blocks.entries()) {
    let typed: CanvasBlock;
    try {
      typed = decodeCanvasBlock(block);
    } catch {
      // Naming the block that failed is what lets an author fix it; the
      // catalog itself is what refuses anything outside it.
      return { error: `Block ${String(index + 1)} is not an artifact block this host accepts.` };
    }
    // A Mermaid code block is translated into the typed diagram it describes,
    // under the same block id, when it stays inside the imported subset. A
    // source that does not keeps its code block, and the author is told why.
    // Mermaid itself is never drawn.
    if (
      typed.kind === "code-excerpt" &&
      typed.sourceId === undefined &&
      isCanvasMermaidLanguage(typed.language)
    ) {
      const outcome = importCanvasMermaid(typed.code, typed.blockId);
      if (outcome.status === "imported") {
        typed = outcome.block;
        mermaid.push({ blockId: String(typed.blockId), status: "imported", kind: typed.kind });
      } else {
        mermaid.push({
          blockId: String(typed.blockId),
          status: "kept-as-code",
          reason: outcome.reason,
          ...(outcome.line === undefined ? {} : { line: outcome.line }),
          detail: outcome.detail,
        });
      }
    }
    decoded.push(typed);
  }
  const presentation = record["presentation"];
  if (presentation !== undefined && presentation !== "inline" && presentation !== "sidebar") {
    return { error: "An artifact presentation is inline or sidebar." };
  }
  const title = record["title"];
  const canvasId = record["canvasId"];
  const expectedSequence = record["expectedSequence"];
  const prompt = record["prompt"];
  return {
    operation,
    blocks: decoded,
    ...(look === undefined ? {} : { look }),
    ...(documentSetup === undefined ? {} : { document: documentSetup }),
    ...(keepsBlocks ? { keepsBlocks: true as const } : {}),
    ...(designEdits === undefined ? {} : { designEdits }),
    ...(blockEdits === undefined ? {} : { blockEdits }),
    ...(spreadsheetEdits === undefined ? {} : { spreadsheetEdits }),
    ...(mockupEdits === undefined ? {} : { mockupEdits }),
    ...(mermaid.length === 0 ? {} : { mermaid }),
    ...(presentation === undefined ? {} : { presentation }),
    ...(typeof title === "string" ? { title: title.slice(0, MAX_TITLE_CHARS) } : {}),
    ...(typeof canvasId === "string" ? { canvasId } : {}),
    ...(typeof expectedSequence === "number" ? { expectedSequence } : {}),
    ...(typeof prompt === "string" ? { prompt } : {}),
  };
}

const LOOK_SHAPE = `A look is { look: ${CANVAS_LOOK_IDS.join(" | ")}, scheme: light | dark }, or your own { name, brand, fonts? } naming every look token (describe with guide "look").`;
const decodeToolLook = Schema.decodeUnknownSync(CanvasDesignSystem);
const decodeToolDocumentSetup = Schema.decodeUnknownSync(CanvasDocumentSetup);

/**
 * The look an agent names: one of Octant's, or its own name and brand, which
 * must pass the same checks a look the person keeps passes. The agent's own
 * look carries no source, since no file or preset is behind it.
 */
function readToolLook(
  value: unknown,
): { readonly designSystem: CanvasDesignSystem } | { readonly error: string } {
  const preset = canvasLookChoiceOf(value);
  if (preset !== undefined) {
    const designSystem = canvasLookDesignSystem(preset.look, preset.scheme);
    return designSystem === undefined ? { error: LOOK_SHAPE } : { designSystem };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { error: LOOK_SHAPE };
  }
  const { name, brand, fonts, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length > 0) return { error: LOOK_SHAPE };
  let designSystem: CanvasDesignSystem;
  try {
    designSystem = decodeToolLook({ name, brand, ...(fonts === undefined ? {} : { fonts }) });
  } catch {
    return { error: LOOK_SHAPE };
  }
  const refusal = canvasLibraryLookRefusal(canvasLibraryLookFindings(designSystem));
  return refusal === undefined
    ? { designSystem }
    : { error: `${refusal} Change those tokens and send the look again.` };
}

/**
 * Lend one thread's agent the ability to author a Canvas in its own scope.
 *
 * The scope is never the agent's choice: a Chat Canvas belongs to the window's
 * memory Project, or to the thread itself when the thread is in no Chat
 * Project, and a Work or Code Canvas to the root or worktree the host
 * resolves for that thread now. A thread whose binding the host cannot resolve
 * is refused rather than given an assumed one.
 */
export function createCanvasAgentTools(
  options: {
    readonly windowId: WindowId;
    readonly port: CanvasAgentToolPort;
    /**
     * A folderless turn the host runs with no window: its Canvas belongs to the
     * thread's own memory Project, never to one a window shows.
     */
    readonly hostRun?: true;
  } & (
    | { readonly mode?: typeof THREAD_ROUTE.text; readonly thread: ThreadWithoutFolder }
    | {
        readonly mode: FolderBoundRoute;
        readonly thread: CanvasAuthoringThread;
      }
  ),
): AppManagedToolSet {
  const owner: CanvasToolOwner =
    options.mode === THREAD_ROUTE.folder || options.mode === THREAD_ROUTE.checkout
      ? { mode: options.mode, thread: options.thread }
      : {
          mode: THREAD_ROUTE.text,
          thread: {
            id: options.thread.id,
            providerInstanceId: options.thread.providerInstanceId,
            modelId: options.thread.modelId,
            ...(options.thread.projectId === undefined
              ? {}
              : { projectId: String(options.thread.projectId) }),
          },
        };
  return canvasToolSet({
    mode: owner.mode,
    scope: "thread",
    ...(owner.mode === THREAD_ROUTE.text && owner.thread.projectId === undefined
      ? { textOwner: "thread" }
      : {}),
    port: options.port,
    originThreadId: owner.thread.id,
    readerId: owner.thread.id,
    providerInstanceId: owner.thread.providerInstanceId,
    modelId: owner.thread.modelId,
    brandKit: () =>
      owner.thread.projectId === undefined
        ? undefined
        : options.port.brandKit?.(owner.thread.projectId),
    resolveTarget: () =>
      options.hostRun === true && owner.mode === THREAD_ROUTE.text
        ? resolveHostRunFolderlessCanvasTarget(owner, options.port)
        : resolveCanvasTarget(options.windowId, owner, options.port),
  });
}

/**
 * Lend one managed child the Canvas tool, bound to the workspace the host
 * resolved for that run.
 *
 * The model cannot name a path or a Project. Discovery still lists the tool
 * when the workspace cannot be resolved; create and revise then refuse. The
 * child run is the author. The parent thread is the origin, so the document
 * appears in that thread's dock.
 */
export function createChildCanvasAgentTools(options: {
  readonly port: CanvasAgentToolPort & {
    readonly resolveChildWorkspace: (input: {
      readonly runId: string;
    }) => ChildCanvasWorkspaceResolution | Promise<ChildCanvasWorkspaceResolution>;
  };
  readonly run: {
    readonly id: string;
    readonly parentThreadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: string;
    readonly providerInstanceId: CanvasAuthoringThread["providerInstanceId"];
    readonly modelId: CanvasAuthoringThread["modelId"];
  };
}): AppManagedToolSet {
  // A Chat run has no workspace to bind a Canvas to, and a run with no Project
  // has none either, so every call would be refused. Offer nothing; the refusal
  // in `resolveChildCanvasTarget` stays as the backstop.
  if (options.run.mode === THREAD_ROUTE.text || options.run.projectId === undefined) {
    return {
      definitions: [],
      execute: async () => ({ result: { error: "tool-unavailable" }, isError: true }),
    };
  }
  const author = childAuthor(options.run.id);
  const projectId = options.run.projectId;
  return canvasToolSet({
    mode: options.run.mode,
    scope: "run",
    port: options.port,
    originThreadId: options.run.parentThreadId,
    // A child's own mark is kept under its run, as every tool it calls keeps it.
    readerId: options.run.id,
    providerInstanceId: options.run.providerInstanceId,
    modelId: options.run.modelId,
    ...(author === undefined ? {} : { author }),
    brandKit: () => options.port.brandKit?.(projectId),
    resolveTarget: () => resolveChildCanvasTarget(options),
  });
}

function childAuthor(runId: string): CanvasActor | undefined {
  try {
    return decodeCanvasActor({ kind: "agent", actorId: runId });
  } catch {
    return undefined;
  }
}

async function resolveChildCanvasTarget(options: {
  readonly port: {
    readonly resolveChildWorkspace: (input: {
      readonly runId: string;
    }) => ChildCanvasWorkspaceResolution | Promise<ChildCanvasWorkspaceResolution>;
  };
  readonly run: {
    readonly id: string;
    readonly mode: ThreadRoute;
    readonly projectId?: string;
    readonly parentThreadId: string;
  };
}): Promise<ResolvedCanvasTarget> {
  if (options.run.mode === THREAD_ROUTE.text || options.run.projectId === undefined) {
    return {
      kind: "refused",
      error: "This run's workspace is unavailable, so no artifact can be bound to it.",
    };
  }
  const resolved = await options.port.resolveChildWorkspace({ runId: options.run.id });
  if (resolved.status === "refused") {
    return {
      kind: "refused",
      error:
        resolved.reason === "foreign-project"
          ? "The artifact's Project is unavailable."
          : "This run's workspace is unavailable, so no artifact can be bound to it.",
    };
  }
  const binding = resolved.binding;
  if (
    binding.mode !== options.run.mode ||
    binding.projectId !== options.run.projectId ||
    String(binding.workspace.projectId) !== options.run.projectId
  ) {
    return { kind: "refused", error: "The artifact's Project is unavailable." };
  }
  return {
    kind: "ready",
    mode: binding.mode,
    workspace: binding.workspace,
    context: {
      mode: binding.mode,
      projectId: binding.projectId,
      workspace: binding.workspace,
      originThreadId: options.run.parentThreadId,
    },
    project: binding.project,
  };
}

function canvasToolSet(options: {
  readonly mode: ThreadRoute;
  readonly scope: "thread" | "run";
  /** Who owns a text thread's Canvases; a memory Project unless said otherwise. */
  readonly textOwner?: FolderlessThreadCanvasOwner;
  readonly port: CanvasAgentToolPort;
  readonly originThreadId: string;
  /** The thread or run whose model reads what this tool returns. */
  readonly readerId: string;
  readonly providerInstanceId: CanvasAuthoringThread["providerInstanceId"];
  readonly modelId: CanvasAuthoringThread["modelId"];
  readonly author?: CanvasActor;
  /** The thread's Project's brand kit, when it has one; read by describe alone. */
  readonly brandKit?: () =>
    | CanvasProjectBrand
    | Promise<CanvasProjectBrand | undefined>
    | undefined;
  readonly resolveTarget: () => Promise<ResolvedCanvasTarget>;
}): AppManagedToolSet {
  // One stable turn identifier across all revisions emitted during this turn so
  // "Restore before this turn" reverts the entire turn atomically.
  let agentTurnId: string | undefined;
  return {
    definitions: [
      {
        name: CANVAS_TOOL_NAME,
        description: canvasToolDescription(options.mode, options.scope, options.textOwner),
        inputSchema: canvasDefinitionSchema,
      },
    ],
    execute: async ({ name, inputJson }) => {
      if (name !== CANVAS_TOOL_NAME)
        return { result: { error: "tool-unavailable" }, isError: true };
      const kept = await keepNamedImageFiles(inputJson, options);
      if ("error" in kept) return { result: { error: kept.error }, isError: true };
      let input = parseInput(kept.inputJson);
      if ("error" in input) return { result: { error: input.error }, isError: true };
      if (input.operation === "describe" && input.guide !== undefined) {
        return {
          result:
            input.guide === "look"
              ? canvasLookAuthoringGuide()
              : input.guide === "document"
                ? canvasDocumentAuthoringGuide()
                : input.guide === "deck"
                  ? canvasDeckAuthoringGuide()
                  : canvasTemplateAuthoringGuide(),
        };
      }
      if (input.operation === "describe") {
        let projectBrand: CanvasProjectBrand | undefined;
        try {
          projectBrand = await options.brandKit?.();
        } catch {
          projectBrand = undefined;
        }
        const brand = projectBrandFields(projectBrand);
        const brandGuidance = projectBrandGuidance(projectBrand);
        if (input.blockKinds === undefined) {
          return {
            result: {
              ...brand,
              ...(projectBrand === undefined
                ? {}
                : projectBrand.source === "brand-kit"
                  ? { brandKitGuidance: brandGuidance }
                  : { designSystemGuidance: brandGuidance }),
              blockKinds,
              blockGuide: blockGuide(),
              tierGuide: TIER_GUIDE,
              recipeGuide: RECIPE_GUIDE,
              previewGuide: PREVIEW_GUIDE,
              recipes: listedDocumentRecipes(inTreeCanvasDocumentRecipes()),
              looks: CANVAS_LOOKS.map((look) => ({
                look: look.id,
                name: look.name,
                character: look.character,
                madeFor: look.madeFor,
              })),
              lookGuide: LOOK_GUIDE,
              example: {
                operation: "create",
                title: "Report",
                blocks: [
                  {
                    blockId: "summary",
                    schemaVersion: CANVAS_SCHEMA_VERSION,
                    kind: "rich-text",
                    text: "The report goes here.",
                  },
                ],
              },
            },
          };
        }
        const requested = input.blockKinds;
        const selected = CanvasBlock.members
          .filter((block) => requested.includes(memberKind(block)))
          .map((block) => (memberKind(block) === "image" ? CanvasImageBlockAsWritten : block));
        const examples = describedExamples(requested);
        const targetSchema =
          selected.length === 1 && selected[0] !== undefined ? selected[0] : Schema.Union(selected);
        const doc = Schema.toJsonSchemaDocument(targetSchema, { onExcessProperty: "error" });
        const blockSchema =
          Object.keys(doc.definitions).length === 0
            ? doc.schema
            : { ...doc.schema, $defs: doc.definitions };
        return {
          result: {
            blockSchema,
            guidance: describedGuidance(requested, options.mode, options.textOwner, projectBrand),
            ...(input.blockKinds?.includes("design") === true ? brand : {}),
            ...(examples.length === 0 ? {} : { examples }),
          },
        };
      }

      const target = await options.resolveTarget();
      if (target.kind === "refused") {
        return { result: { error: target.error }, isError: true };
      }
      if (options.scope === "run" && options.author === undefined) {
        return {
          result: { error: "This run cannot be recorded as an artifact author." },
          isError: true,
        };
      }
      if (input.operation === "create" || input.operation === "revise") {
        const refusal = choiceCandidateRefusal(kept.inputJson, (named) => {
          let canvasId;
          try {
            canvasId = decodeCanvasId(named);
          } catch {
            return false;
          }
          const outcome = options.port.canvas.get(canvasId, target.context, target.project);
          return (
            outcome.kind === "ready" &&
            String(outcome.version.definition.provenance.threadId) === options.originThreadId
          );
        });
        if (refusal !== undefined) return { result: { error: refusal }, isError: true };
      }

      if (input.operation === "list") {
        const canvases = options.port.canvas
          .threadReferenceCards({
            mode: target.mode,
            threadId: options.originThreadId,
            projectId: target.context.projectId,
          })
          .flatMap((card) => {
            const outcome = options.port.canvas.get(card.canvasId, target.context, target.project);
            return outcome.kind === "ready"
              ? [
                  {
                    canvasId: String(card.canvasId),
                    title: card.title,
                    sequence: outcome.version.sequence,
                  },
                ]
              : [];
          });
        return { result: { canvases } };
      }

      if (input.operation === "read") {
        let canvasId;
        try {
          canvasId = decodeCanvasId(input.canvasId);
        } catch {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        const outcome = options.port.canvas.get(canvasId, target.context, target.project);
        if (outcome.kind !== "ready") {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        if (!readerMarked(options, canvasId)) {
          return { result: { error: CANVAS_READER_UNMARKED }, isError: true };
        }
        const requested = pendingCommentRequests(
          options.port,
          canvasId,
          outcome.version.definition.provenance,
          options.originThreadId,
        );
        const answered = choiceAnswersForOwner(
          options.port,
          canvasId,
          outcome.version.definition,
          options.originThreadId,
        );
        const working = workingCanvas(
          options.port,
          canvasId,
          outcome.version.definition,
          options.originThreadId,
        );
        return {
          result: {
            canvasId: input.canvasId,
            title: working.definition.title,
            sequence: outcome.version.sequence,
            blocks: working.definition.blocks,
            ...(outcome.version.definition.agentEdits !== "suggest"
              ? {}
              : {
                  suggestsChanges: true,
                  ...(working.pending === undefined
                    ? {}
                    : { pendingSuggestion: { changes: working.pending.changes } }),
                  suggestionsGuidance: SUGGESTIONS_GUIDANCE,
                }),
            ...(answered.length === 0
              ? {}
              : { choiceAnswers: answered, choiceAnswersGuidance: CHOICE_ANSWERS_GUIDANCE }),
            ...(requested.length === 0
              ? {}
              : {
                  requestedChanges: requested.map((request) => ({
                    commentId: request.commentId,
                    anchor: request.anchor,
                    comment: request.body,
                    ...(request.replies.length === 0 ? {} : { replies: request.replies }),
                  })),
                  requestedChangesGuidance: REQUESTED_CHANGES_GUIDANCE,
                }),
          },
        };
      }

      if (input.operation === "preview") {
        const service = options.port.preview;
        if (service === undefined) {
          return {
            result: { error: "Preview is unavailable on this host." },
            isError: true,
          };
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(input.canvasId);
        } catch {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        const imagesInToolResults =
          options.port.imagesInToolResults?.({
            providerInstanceId: options.providerInstanceId,
            modelId: options.modelId,
          }) === true;
        const outcome = await service.preview(
          {
            canvasId,
            threadKey: options.originThreadId,
            ...(input.version === undefined ? {} : { version: input.version }),
            width: input.width ?? "sidebar",
            theme: input.theme ?? "light",
            imagesInToolResults,
          },
          target.context,
          target.project,
        );
        if (outcome.kind === "preview" && !readerMarked(options, canvasId)) {
          return { result: { error: CANVAS_READER_UNMARKED }, isError: true };
        }
        return previewToolResult(outcome, imagesInToolResults);
      }

      if (input.operation === "comment") {
        const addAgentComments = options.port.addAgentComments;
        if (addAgentComments === undefined) {
          return { result: { error: "Comments are unavailable on this host." }, isError: true };
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(input.canvasId);
        } catch {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        const current = options.port.canvas.get(canvasId, target.context, target.project);
        if (current.kind !== "ready") {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        // A comment speaks for the Canvas's own thread, as its revisions do:
        // another thread may read a Project's Canvas but not annotate it.
        if (String(current.version.definition.provenance.threadId) !== options.originThreadId) {
          return {
            result: {
              error: "Only the thread that made this artifact, and its agents, can comment on it.",
            },
            isError: true,
          };
        }
        const refusal = agentCommentAnchorRefusal(
          current.version.definition.blocks,
          input.comments,
        );
        if (refusal !== undefined) return { result: { error: refusal }, isError: true };
        const outcome = addAgentComments({
          canvasId,
          context: target.context,
          project: target.project,
          author:
            options.author ?? decodeCanvasActor({ kind: "agent", actorId: options.port.uuid() }),
          comments: input.comments,
          issuedAt: new Date().toISOString(),
        });
        if (outcome.kind === "denied") {
          return {
            result: {
              error: outcome.message,
              ...(outcome.commentIds.length === 0 ? {} : { kept: outcome.commentIds.length }),
            },
            isError: true,
          };
        }
        return {
          result: {
            canvasId: input.canvasId,
            sequence: current.version.sequence,
            commented: outcome.commentIds.length,
          },
        };
      }

      if (
        input.operation === "revise" &&
        (input.designEdits !== undefined ||
          input.blockEdits !== undefined ||
          input.spreadsheetEdits !== undefined ||
          input.mockupEdits !== undefined ||
          input.keepsBlocks === true)
      ) {
        if (input.canvasId === undefined || input.expectedSequence === undefined) {
          return {
            result: { error: "Revising an artifact needs its id and the version being revised." },
            isError: true,
          };
        }
        let canvasId;
        try {
          canvasId = decodeCanvasId(input.canvasId);
        } catch {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        const current = options.port.canvas.get(canvasId, target.context, target.project);
        if (current.kind !== "ready") {
          return { result: { error: "That artifact is unavailable." }, isError: true };
        }
        // The edits land on the blocks as they stand, so they must be the
        // version the author meant; a person's change in between is theirs.
        if (current.version.sequence !== input.expectedSequence) {
          return {
            result: {
              error: `That artifact is at sequence ${String(current.version.sequence)}, not ${String(input.expectedSequence)}. Read it and send the edits against its current sequence.`,
            },
            isError: true,
          };
        }
        // The merged version keeps blocks the author never read, so the
        // thread is marked as it is for a read.
        if (!readerMarked(options, canvasId)) {
          return { result: { error: CANVAS_READER_UNMARKED }, isError: true };
        }
        // Edits land on the agent's own suggestion while one waits, as a read shows it.
        const workingBlocks = workingCanvas(
          options.port,
          canvasId,
          current.version.definition,
          options.originThreadId,
        ).definition.blocks;
        if (input.keepsBlocks === true) {
          input = { ...input, blocks: workingBlocks };
        } else if (input.designEdits !== undefined) {
          const edited = applyDesignEdits(workingBlocks, input.designEdits);
          if ("error" in edited) return { result: { error: edited.error }, isError: true };
          input = { ...input, blocks: edited.blocks };
        } else if (input.blockEdits !== undefined) {
          const edited = applyCanvasBlockEdits(workingBlocks, input.blockEdits);
          if (!edited.ok) return { result: { error: edited.message }, isError: true };
          input = { ...input, blocks: edited.blocks };
        } else if (input.spreadsheetEdits !== undefined) {
          const nextBlocks = [...workingBlocks];
          for (const patch of input.spreadsheetEdits) {
            const idx = nextBlocks.findIndex((b) => String(b.blockId) === patch.blockId);
            const targetBlock = nextBlocks[idx];
            if (targetBlock === undefined || targetBlock.kind !== "spreadsheet") {
              return {
                result: { error: `${patch.blockId} is not a spreadsheet in this artifact.` },
                isError: true,
              };
            }
            const applied = applyCanvasSpreadsheetEdits(targetBlock, patch.ops);
            if (!applied.ok) return { result: { error: applied.message }, isError: true };
            nextBlocks[idx] = applied.block;
          }
          input = { ...input, blocks: nextBlocks };
        } else if (input.mockupEdits !== undefined) {
          const nextBlocks = [...workingBlocks];
          for (const patch of input.mockupEdits) {
            const idx = nextBlocks.findIndex((b) => String(b.blockId) === patch.blockId);
            const targetBlock = nextBlocks[idx];
            if (targetBlock === undefined || targetBlock.kind !== "mockup") {
              return {
                result: { error: `${patch.blockId} is not a mockup in this artifact.` },
                isError: true,
              };
            }
            const merged = mergeMockupAgentEdits({
              base: targetBlock,
              current: targetBlock,
              edits: patch.edits,
            });
            if (merged.kind === "error") {
              return { result: { error: merged.message }, isError: true };
            }
            if (merged.kind === "conflict") {
              return {
                result: {
                  error: "Mockup edits conflict with manual edits on the same fields.",
                  conflicts: merged.conflicts,
                },
                isError: true,
              };
            }
            nextBlocks[idx] = merged.block;
          }
          input = { ...input, blocks: nextBlocks };
        }
      }

      if (input.operation === "create") {
        const request = {
          schemaVersion: 1 as const,
          kind: "canvas-create" as const,
          requestId: options.port.uuid(),
          intent: input.prompt === undefined ? ("blank" as const) : ("prompt" as const),
          hostId: options.port.hostId,
          mode: target.mode,
          workspace: target.workspace,
          originThreadId: options.originThreadId,
          title: input.title ?? "Artifact",
          ...(input.prompt === undefined ? {} : { prompt: input.prompt }),
          sourceManifest: [],
          requestedAuthority: documentAuthority(),
        };
        const placed = placement(input);
        // A Canvas made in a Project that follows a design system follows it
        // too, so its charts and tables draw in the Project's colours. The
        // host stamps it from the thread's own Project; the model names none.
        let projectBrand: CanvasProjectBrand | undefined;
        try {
          projectBrand = await options.brandKit?.();
        } catch {
          projectBrand = undefined;
        }
        // A look the agent names wins: it chose one for this Canvas.
        const designSystem =
          input.look !== undefined
            ? input.look
            : projectBrand?.source === "design-system"
              ? {
                  name: projectBrand.name.slice(0, 128) || "Design system",
                  source: projectBrand.path.slice(0, 1024),
                  brand: projectBrand.brand,
                }
              : undefined;
        // A design the agent puts in the brand theme wears the look it named,
        // and the faces the look declares.
        const blocks =
          input.look === undefined || designSystem === undefined
            ? input.blocks
            : input.blocks.map((block) => canvasDesignWearingLook(block, designSystem));
        const result =
          input.document !== undefined
            ? options.port.canvas.create(
                request,
                target.context,
                target.project,
                designSystem === undefined ? input.blocks : blocks,
                options.author,
                placed.presentation,
                designSystem,
                undefined,
                input.document,
              )
            : designSystem !== undefined
              ? options.port.canvas.create(
                  request,
                  target.context,
                  target.project,
                  blocks,
                  options.author,
                  placed.presentation,
                  designSystem,
                )
              : placed.presentation !== undefined
                ? options.port.canvas.create(
                    request,
                    target.context,
                    target.project,
                    input.blocks,
                    options.author,
                    placed.presentation,
                  )
                : options.author === undefined
                  ? options.port.canvas.create(
                      request,
                      target.context,
                      target.project,
                      input.blocks,
                    )
                  : options.port.canvas.create(
                      request,
                      target.context,
                      target.project,
                      input.blocks,
                      options.author,
                    );
        if (result.kind !== "accepted") {
          return { result: { error: result.message }, isError: true };
        }
        return {
          result: {
            canvasId: result.card.canvasId,
            versionId: result.card.versionId,
            sequence: 1,
            blocks: input.blocks.length,
            presentation: result.card.presentation ?? "sidebar",
            ...(input.mermaid === undefined ? {} : { mermaid: input.mermaid }),
            ...(placed.note === undefined ? {} : { presentationNote: placed.note }),
            ...(result.card.presentation === "inline" ? { whereShown: INLINE_WHERE_SHOWN } : {}),
          },
        };
      }

      if (input.canvasId === undefined || input.expectedSequence === undefined) {
        return {
          result: { error: "Revising an artifact needs its id and the version being revised." },
          isError: true,
        };
      }
      const placed = placement(input);
      const actor =
        options.author ?? decodeCanvasActor({ kind: "agent", actorId: options.port.uuid() });
      // What the person asked to change, and the blocks as they stand, read
      // before the revision so the result can say whether it stayed inside.
      const focus = revisionFocus(options.port, input, target, options.originThreadId);
      const revision = {
        schemaVersion: 1,
        kind: "canvas-revise",
        requestId: options.port.uuid(),
        canvasId: input.canvasId,
        expectedSequence: input.expectedSequence,
        hostId: options.port.hostId,
        mode: target.mode,
        workspace: target.workspace,
        originThreadId: options.originThreadId,
        prompt: input.prompt ?? "Authored revision",
        actor,
        providerInstanceId: options.providerInstanceId,
        modelId: options.modelId,
        requestedAuthority: documentAuthority(),
        turnId: (agentTurnId ??= options.port.uuid()),
      };
      const result =
        input.look !== undefined || input.document !== undefined
          ? options.port.canvas.revise(
              revision,
              target.context,
              target.project,
              input.blocks,
              placed.presentation,
              undefined,
              input.look,
              input.document,
            )
          : placed.presentation === undefined
            ? options.port.canvas.revise(revision, target.context, target.project, input.blocks)
            : options.port.canvas.revise(
                revision,
                target.context,
                target.project,
                input.blocks,
                placed.presentation,
              );
      if (result.kind === "suggested") {
        const strayedHere =
          focus === undefined ? [] : blocksChangedOutsideRequests(focus, input.blocks);
        return {
          result: {
            canvasId: input.canvasId,
            sequence: result.suggestion.baseSequence,
            suggested: {
              changes: result.suggestion.changes,
              ...(result.suggestion.replaced ? { replacedEarlier: true } : {}),
            },
            note:
              result.suggestion.changes > 0
                ? SUGGESTION_PENDING_NOTE
                : result.suggestion.replaced
                  ? SUGGESTION_WITHDRAWN_NOTE
                  : SUGGESTION_NONE_NOTE,
            ...(strayedHere.length === 0 ? {} : { warning: outsideRequestWarning(strayedHere) }),
          },
        };
      }
      if (result.kind !== "accepted") {
        return { result: { error: result.message }, isError: true };
      }
      // A revision without a choice keeps the current one, which these blocks
      // may have outgrown; say so rather than let the agent assume inline.
      const revised = options.port.canvas.get(
        result.receipt.canvasId,
        target.context,
        target.project,
      );
      const effective =
        revised.kind === "ready"
          ? effectiveCanvasPresentation(revised.version.definition)
          : undefined;
      const note =
        placed.note ??
        (revised.kind === "ready" &&
        revised.version.definition.presentation === "inline" &&
        effective === "sidebar"
          ? canvasInlineRefusal(input.blocks)
          : undefined);
      const strayed = focus === undefined ? [] : blocksChangedOutsideRequests(focus, input.blocks);
      return {
        result: {
          canvasId: input.canvasId,
          versionId: result.receipt.versionId,
          sequence: result.receipt.sequence,
          ...(input.mermaid === undefined ? {} : { mermaid: input.mermaid }),
          ...(effective === undefined ? {} : { presentation: effective }),
          ...(note === undefined ? {} : { presentationNote: note }),
          ...(effective === "inline" ? { whereShown: INLINE_REVISED_WHERE_SHOWN } : {}),
          ...(strayed.length === 0 ? {} : { warning: outsideRequestWarning(strayed) }),
        },
      };
    },
  };
}

/**
 * One plain sentence beside the omission code. The code alone was not enough:
 * with a bare `no-renderer`, a live model reported the preview "returned no
 * picture" in one turn and described the picture it never saw in the next, so
 * the sentence says what did not happen, why, and what to go on instead.
 */
function noPictureSentence(reason: CanvasPreviewImageOmitted | undefined): string {
  const because =
    reason === "no-browser"
      ? "this host has no browser to draw the artifact"
      : reason === "no-renderer"
        ? "this build carries no artifact preview page"
        : reason === "render-failed"
          ? "the preview page did not settle or the screenshot failed"
          : reason === "provider-cannot-take-images"
            ? "the model driving this turn cannot be shown images in a tool result"
            : "the preview could not draw it";
  return `No picture was taken because ${because}, so rely on the listed warnings only.`;
}

// Carried on the read that shows the requests rather than in the tool's
// always-visible definition, which is kept under a size budget.
const REQUESTED_CHANGES_GUIDANCE =
  "A person sent these comments to you. Revise only the block each anchor names (and within it only the named node, edge, row, region, or stroke; a region's x, y, width, and height and a stroke's points are percent of the block as drawn, from its top-left corner; a region of no size is a point a note is pinned to; a stroke is a line the person drew over the part they mean; a parts anchor names several of these at once, for one change to how they stand together) and keep every other block identical, including block ids and order; the revise result warns when other blocks changed.";

// Carried on the revise result and the read of a Canvas set to have its agent
// suggest, never in the tool's always-visible definition, which is kept under
// a size budget.
const SUGGESTION_PENDING_NOTE =
  "Nothing changed yet: the person has this artifact take your changes as suggestions, so your revision waits for them to accept or reject change by change. The artifact stays at this sequence. Revise again against it to refine the suggestion (read shows the artifact as you left it); that replaces the waiting suggestion. Tell the person what you suggested and that it waits for their review.";
// A revision that changes nothing leaves no suggestion, and takes back the
// one it would have replaced.
const SUGGESTION_WITHDRAWN_NOTE =
  "Nothing waits for the person: your revision changes nothing on the artifact, so your earlier suggestion is withdrawn and the artifact stays at this sequence. Tell the person if you meant to take it back; otherwise revise again with the changes you want them to review.";
const SUGGESTION_NONE_NOTE =
  "Nothing waits for the person: your revision changes nothing on the artifact, so no suggestion was made and the artifact stays at this sequence.";

const SUGGESTIONS_GUIDANCE =
  "The person has this artifact take your changes as suggestions. Revise as usual: each revision is held for them to accept or reject change by change, and only what they accept is written. While a suggestion of yours waits, blocks show the artifact as you left it and revising builds on it.";

const CHOICE_ANSWERS_GUIDANCE =
  "These are the person's own saved answers to the decision forms in this artifact. Treat them as their decision, not as approval of a gated action. A question marked stale was changed after it was answered: ask it again rather than assuming the old answer. acceptedRecommendation means the person agreed to your own suggestion.";

/**
 * A person's saved answers to the decision forms in a Canvas, as the Canvas
 * tool's `read` shows them, and only to the Canvas's owning thread. Another
 * thread that can read the same Canvas gets none: the answers were given to the
 * owner. A form nobody has answered yet shows nothing.
 */
function choiceAnswersForOwner(
  port: CanvasAgentToolPort,
  canvasId: CanvasId,
  definition: {
    readonly blocks: ReadonlyArray<CanvasBlock>;
    readonly provenance: CanvasProvenance;
  },
  originThreadId: string,
) {
  const saved = port.choiceAnswers?.(canvasId) ?? [];
  if (saved.length === 0 || String(definition.provenance.threadId) !== originThreadId) return [];
  return definition.blocks.flatMap((block) => {
    if (block.kind !== "choice") return [];
    const form = canvasChoiceFormState(block, saved);
    if (form.answered === 0 && form.questions.every((entry) => entry.stale === undefined))
      return [];
    return [
      {
        blockId: String(block.blockId),
        answered: form.answered,
        total: form.total,
        questions: form.questions.map(({ question, answer, stale, skipped }) => ({
          questionId: question.id,
          prompt: question.prompt,
          status:
            answer !== undefined
              ? "answered"
              : stale !== undefined
                ? "stale"
                : skipped
                  ? "skipped"
                  : "unanswered",
          ...(answer === undefined
            ? {}
            : {
                selected: question.options
                  .filter((option) => answer.selectedOptionIds.includes(option.id))
                  .map((option) => ({ id: option.id, label: option.label })),
                ...(answer.customAnswer === undefined
                  ? {}
                  : { writtenAnswer: answer.customAnswer }),
                ...(answer.note === undefined ? {} : { note: answer.note }),
                ...(answer.acceptedRecommendation === true ? { acceptedRecommendation: true } : {}),
                answeredAt: answer.answeredAt,
              }),
        })),
      },
    ];
  });
}

/**
 * The comments a person sent to the agent that no agent version has answered
 * yet (the port drops an answered one), and only to the Canvas's owning
 * thread. Another thread's agent can read the same Canvas under the Project's
 * authorization, but the request was sent to the owner, so it neither sees it
 * nor is held to it.
 */
function pendingCommentRequests(
  port: CanvasAgentToolPort,
  canvasId: CanvasId,
  provenance: CanvasProvenance,
  originThreadId: string,
): ReadonlyArray<CanvasCommentAgentRequestView> {
  const requests = port.commentRequests?.(canvasId) ?? [];
  return requests.length > 0 && String(provenance.threadId) === originThreadId ? requests : [];
}

interface RevisionFocus {
  readonly requests: ReadonlyArray<CanvasCommentAgentRequestView>;
  readonly before: ReadonlyArray<CanvasBlock>;
}

/** The pending requests and the blocks they were made against, or nothing when none are pending. */
function revisionFocus(
  port: CanvasAgentToolPort,
  input: { readonly canvasId?: string; readonly expectedSequence?: number },
  target: Extract<ResolvedCanvasTarget, { readonly kind: "ready" }>,
  originThreadId: string,
): RevisionFocus | undefined {
  if (input.canvasId === undefined || input.expectedSequence === undefined) return undefined;
  let canvasId: CanvasId;
  try {
    canvasId = decodeCanvasId(input.canvasId);
  } catch {
    return undefined;
  }
  const current = port.canvas.get(canvasId, target.context, target.project);
  if (current.kind !== "ready" || current.version.sequence !== input.expectedSequence) {
    return undefined;
  }
  const requests = pendingCommentRequests(
    port,
    canvasId,
    current.version.definition.provenance,
    originThreadId,
  );
  if (requests.length === 0) return undefined;
  return {
    requests,
    before: workingCanvas(port, canvasId, current.version.definition, originThreadId).definition
      .blocks,
  };
}

/**
 * What the agent works on: its own suggestion while one waits on the head as
 * it stands, on a Canvas set to have it suggest, so revising in steps keeps
 * every step; otherwise the head. Only the Canvas's own thread revises it, so
 * only that thread is shown the suggestion.
 */
function workingCanvas(
  port: CanvasAgentToolPort,
  canvasId: CanvasId,
  head: CanvasDefinition,
  originThreadId: string,
): {
  readonly definition: CanvasDefinition;
  readonly pending?: { readonly suggestionId: string; readonly changes: number };
} {
  if (head.agentEdits !== "suggest" || String(head.provenance.threadId) !== originThreadId) {
    return { definition: head };
  }
  const pending = port.pendingSuggestion?.(canvasId);
  return pending === undefined
    ? { definition: head }
    : {
        definition: pending.definition,
        pending: { suggestionId: pending.suggestionId, changes: pending.changes },
      };
}

/**
 * The ids of blocks this revision changed, added, removed, or moved that no
 * pending request names. Blocks are compared with their keys in one order,
 * because the agent's JSON and the stored definition spell the same block in
 * different orders.
 */
function blocksChangedOutsideRequests(
  focus: RevisionFocus,
  after: ReadonlyArray<CanvasBlock>,
): ReadonlyArray<string> {
  // A comment on several parts names each of their blocks.
  const named = new Set(
    focus.requests.flatMap((request) => canvasCommentAnchorBlockIds(request.anchor)),
  );
  const previous = new Map(
    focus.before.map((block, index) => [String(block.blockId), { index, text: canonical(block) }]),
  );
  const changed: string[] = [];
  after.forEach((block, index) => {
    const id = String(block.blockId);
    const was = previous.get(id);
    previous.delete(id);
    if (was !== undefined && was.index === index && was.text === canonical(block)) return;
    if (!named.has(id)) changed.push(id);
  });
  for (const id of previous.keys()) if (!named.has(id)) changed.push(id);
  return changed;
}

function outsideRequestWarning(blockIds: ReadonlyArray<string>): string {
  return `This revision changed, moved, or removed blocks the person did not ask about: ${blockIds.join(", ")}. The request was to change only the anchored block and keep the rest identical; revise again if that was not intended.`;
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : inner,
  );
}

const CANVAS_READER_UNMARKED =
  "That artifact carries outside content, and this thread could not be marked with it, so it was not read. Try again.";

/** Whether the reader may be handed the Canvas: marked when it must be, or nothing to mark. */
function readerMarked(
  options: { readonly port: CanvasAgentToolPort; readonly readerId: string },
  canvasId: CanvasId,
): boolean {
  return options.port.markReader({ readerId: options.readerId, canvasId }).status !== "refused";
}

/**
 * The presentation to record for an authoring call, and why an inline request
 * is not drawn in the thread. The request is recorded as asked: a Canvas whose
 * blocks the thread cannot draw is still a sidebar Canvas
 * (`effectiveCanvasPresentation`), and the recorded request is what lets the
 * thread show it as a preview card rather than a row. The agent is told, so it
 * never believes a document sits in the conversation when the person sees a
 * card.
 */
function placement(input: CanvasAuthoringInput): {
  readonly presentation?: CanvasPresentation;
  readonly note?: string;
} {
  if (input.presentation !== "inline") {
    return input.presentation === undefined ? {} : { presentation: input.presentation };
  }
  const refusal = canvasInlineRefusal(input.blocks);
  return refusal === undefined
    ? { presentation: "inline" }
    : { presentation: "inline", note: refusal };
}

/**
 * How a preview reads back to the agent.
 *
 * A picture and the warnings travel separately: the warnings are the honest
 * layout reading and arrive whether or not a picture could be taken, and the
 * image rides in the tool result's own image channel. When no picture is
 * attached the result names the reason — no browser on this host, no preview
 * page in this build, a look that failed to render, or a model that cannot take
 * images — so the agent reports the warnings rather than believing it saw the
 * Canvas.
 */
function previewToolResult(
  outcome: CanvasPreviewOutcome,
  imagesInToolResults: boolean,
): {
  readonly result: unknown;
  readonly isError?: boolean;
  readonly images?: ReadonlyArray<ProviderToolImage>;
  readonly canvasPreview?: ThreadCanvasPreviewReceipt;
} {
  switch (outcome.kind) {
    case "preview":
      return {
        ...(outcome.image === undefined ? {} : { images: [outcome.image] }),
        // The row shows the version drawn, never the picture: the reference
        // is all the step keeps.
        canvasPreview: { canvasId: outcome.canvasId, versionId: outcome.versionId },
        result: {
          canvasId: outcome.canvasId,
          sequence: outcome.sequence,
          width: outcome.width,
          ...(outcome.height === undefined ? {} : { height: outcome.height }),
          warnings: outcome.warnings,
          ...(outcome.designMeasurements === undefined
            ? {}
            : { designMeasurements: outcome.designMeasurements }),
          imagesInToolResults,
          ...(outcome.image === undefined
            ? {
                imageIncluded: false,
                imageOmitted: outcome.imageOmitted,
                imageOmittedNote: noPictureSentence(outcome.imageOmitted),
              }
            : { imageIncluded: true }),
        },
      };
    case "busy":
      return {
        result: {
          error:
            "A preview is already running for this thread. Wait for it to finish, then preview again.",
        },
        isError: true,
      };
    case "rate-limited":
      return {
        result: {
          error:
            "Too many previews for this thread just now. Change the artifact, then preview again.",
        },
        isError: true,
      };
    case "unavailable":
      return { result: { error: outcome.message }, isError: true };
  }
}
