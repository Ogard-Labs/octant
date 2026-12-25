import { inflateRawSync } from "node:zlib";
import type { CanvasDocumentRecipe } from "@octant/contracts/canvas-skill";
import { admitCanvasDesignSystemApply } from "@octant/domain/canvas-design-system-policy";
import {
  CANVAS_SUGGESTION_PROMPT_MAX_CHARS,
  decodeCanvasAgentEditsCommand,
  decodeCanvasSuggestionDecideResult,
  decodeCanvasSuggestionId,
  decodeCanvasSuggestionsOutcome,
  type CanvasSuggestionDecideResult,
  type CanvasSuggestionsOutcome,
} from "@octant/contracts/canvas-suggestion";
import {
  decodeCanvasDesignSystemApplyCommand,
  type CanvasDesignSystemApplyCommand,
} from "@octant/contracts/canvas-board";
import type { CanvasDesignSystem, CanvasDocumentSetup } from "@octant/contracts/canvas";
import type { CanvasLibraryTemplate } from "@octant/contracts/canvas-library";
import { canvasRecipeStarterBlocks } from "@octant/domain/canvas-recipe-starter";
import { canvasQuickStart, canvasQuickStartBlocks } from "@octant/domain/canvas-quick-starts";
import { inTreeCanvasDocumentRecipes } from "./canvasDocumentRecipes";
import {
  decodeCanvasDocumentImportRequest,
  decodeCanvasDocumentImportResult,
  type CanvasDocumentImportRequest,
  type CanvasDocumentImportResult,
} from "@octant/contracts/canvas-document-import";
import { canvasImportBlocks } from "@octant/domain/canvas-document-import";
import { readCanvasMarkdownImport } from "@octant/domain/canvas-markdown-import";
import type { OoxmlInflateRaw } from "@octant/domain/canvas-ooxml-archive";
import { readCanvasPowerPointImport } from "@octant/domain/canvas-powerpoint-import";
import { readCanvasWordImport } from "@octant/domain/canvas-word-import";
import {
  decodeCanvasActionCancelRequest,
  decodeCanvasActionRequest,
  decodeCanvasActionResult,
  decodeCanvasActor,
  decodeCanvasCreateResult,
  decodeCanvasHtmlImportRequest,
  decodeCanvasHtmlImportResult,
  decodeCanvasDeckProposeCommand,
  decodeCanvasDiagramLayoutReviseCommand,
  decodeCanvasDocumentReviseCommand,
  decodeCanvasSpreadsheetImportRequest,
  decodeCanvasSpreadsheetImportResult,
  decodeCanvasPlanTaskReviseCommand,
  decodeCanvasId,
  decodeCanvasReviseRequest,
  decodeCanvasReviseResult,
  decodeCanvasVersionRestoreCommand,
  decodeCanvasVersionRestoreResult,
  decodeCanvasRefreshCancelRequest,
  decodeCanvasRefreshRequest,
  decodeCanvasRefreshResult,
  decodeCanvasVersion,
  decodeCanvasVersionId,
  decodeProviderInstanceId,
  CANVAS_SCHEMA_VERSION,
  CANVAS_CARD_SCHEMA_VERSION,
  CANVAS_VISUAL_TEXT_MAX_CHARS,
  type CanvasDesignBlock,
  LOCAL_HOST_ID,
  decodeProviderModelId,
  type CanvasActionCancelRequest,
  type CanvasActionReport,
  type CanvasActionRequest,
  type CanvasActionResult,
  type CanvasActor,
  type CanvasPresentation,
  type CanvasVersion,
  type CanvasVersionId,
  type CanvasBoardDenialCode,
  type CanvasCreateResult,
  type CanvasSpreadsheetImportResult,
  type CanvasHtmlImportRequest,
  type CanvasHtmlImportResult,
  type CanvasDeckProposeCommand,
  type CanvasDiagramLayoutReviseCommand,
  type CanvasDiagramLayoutReviseResult,
  type CanvasDocumentReviseCommand,
  type CanvasPlanTaskReviseCommand,
  type CanvasThreadReferenceCard,
  type CanvasGetOutcome,
  type CanvasHistoryOutcome,
  type CanvasId,
  type CanvasReviseResult,
  type CanvasVersionRestoreCommand,
  type CanvasVersionRestoreResult,
  type CanvasRefreshCancelRequest,
  type CanvasRefreshRequest,
  type CanvasRefreshRecipe,
  type CanvasRefreshSkill,
  type CanvasRefreshSkillOptions,
  type CanvasRefreshResult,
  type CanvasRefreshSourceResult,
  type CanvasDefinition,
  type CanvasProvenance,
  type CanvasWorkspaceScope,
  type EventActor,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  CanvasCardsPolicyRejected,
  CanvasRevisionPolicyRejected,
  admitCanvasCreate,
  admitCanvasDiagramLayoutRevision,
  admitCanvasDeckProposal,
  admitCanvasDocumentRevision,
  parseCanvasSpreadsheetCsv,
  parseCanvasSpreadsheetXlsx,
  SPREADSHEET_IMPORT_MAX_BYTES,
  admitCanvasPlanTaskRevision,
  admitCanvasRevise,
  admitCanvasAgentEditsSetting,
  admitCanvasSuggestionDecision,
  admitCanvasVersionRestore,
  canvasSuggestionChanges,
  canvasSuggestionIsStale,
  canvasSuggestionView,
  authorizeCanvasCreateRequest,
  buildCreateVersion,
  computeCanvasCheckpointDiff,
  importCanvasHtmlPage,
  CANVAS_LIBRARY_KIT,
  listCanvasVersionHistory,
  projectThreadReferenceCardFromVersion,
  CanvasRefreshPolicyRejected,
  buildCanvasRefreshVersion,
  classifyCanvasRefreshOutcome,
  validateCanvasRefreshRequest,
  CanvasActionPolicyRejected,
  authorizeCanvasAction,
  evaluateCanvasActionApproval,
  planCanvasActionEffect,
  reportCanvasActionCapability,
  sameCanvasActionIdentity,
  type CanvasActionCapability,
  type CanvasBoardRejectionCode,
} from "@octant/domain";
import { Schema } from "effect";
import type { CanvasProjection } from "./canvasProjection";
import {
  CanvasEventStore,
  CanvasEventStoreError,
  UNREADABLE_MARK_MESSAGE,
} from "./canvasEventStore";
import { replicaVersionAuthor } from "./canvasOutsideContentMark";
import { CanvasSuggestionStore, CanvasSuggestionStoreUnavailable } from "./canvasSuggestionStore";
import { ConcurrencyConflict, DuplicateEventIdentity } from "../persistence/journalErrors";

export interface CanvasServiceOptions {
  readonly projection: CanvasProjection;
  readonly eventStore: CanvasEventStore;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
  readonly actor?: CanvasActor;
  readonly providerInstanceId?: ReturnType<typeof decodeProviderInstanceId>;
  readonly modelId?: ReturnType<typeof decodeProviderModelId>;
  /**
   * Told about every version this service commits, whatever surface asked for
   * it. The mirror listens here so materialization follows revision rather than
   * being re-triggered by each renderer that can revise.
   *
   * It is told after the journal write, never before, and its failure is not
   * the revision's: a file that could not be written must not undo a version
   * that already happened.
   */
  readonly onVersionCommitted?: (version: CanvasVersion) => void;
  /**
   * Told about every version authored locally on this host — creates,
   * revisions, board edits, and refreshes — never carried-in or
   * replica-adopted versions. Used to record Project image digests without
   * stamping today's files onto historical versions from another machine or
   * triggering mirror/replica publication on refresh.
   */
  readonly onLocalVersionCommitted?: (version: CanvasVersion) => void;
  /**
   * Where an agent's revision of a Canvas set to have its agent suggest is
   * held for the person. Absent, such a revision is refused rather than
   * written as a version: a host that cannot hold a suggestion fails closed.
   */
  readonly suggestions?: CanvasSuggestionStore;
}

export interface CanvasAuthorizationContext {
  readonly mode: "chat" | "work" | "code";
  readonly projectId: string | null;
  readonly hostId?: string;
  readonly workspace?: import("@octant/contracts/canvas-cards").CanvasWorkspaceScope;
  readonly originThreadId?: string;
}

export interface CanvasProjectRecord {
  readonly id: string;
  readonly type: "chat" | "work" | "code";
  readonly lifecycle: "active" | "archived";
}

export type CanvasRefreshSourceOutcome = CanvasRefreshSourceResult & {
  /** New server-validated definition produced by the authoritative source. */
  readonly refreshedDefinition?: CanvasDefinition;
};

/**
 * The honest result of dispatching an admitted, reauthorized Canvas action
 * command. Read commands complete with a typed navigation/selection report;
 * `request-refresh` and `propose-thread` are handed off to their own
 * subsystems and reported as `requested`. A dispatch that could not produce a
 * side effect fails closed rather than faking success.
 */
export type CanvasActionExecutionOutcome =
  | { readonly outcome: "completed" | "requested"; readonly report: CanvasActionReport }
  | { readonly outcome: "failed"; readonly message?: string };

export interface CanvasServiceDependencies {
  readonly authorize: (
    entry: NonNullable<ReturnType<CanvasProjection["getById"]>>,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ) => boolean;
  /**
   * Whether a Chat thread may own a Canvas of its own: it exists, is active,
   * and is in no Chat Project. A create that names no Project is refused
   * without this, so a host that cannot read its threads opens no Canvas
   * bound to one.
   */
  readonly threadMayOwnCanvas?: (threadId: string) => boolean;
  /** Reauthorize a source against provider, extension, and credential state. */
  readonly refreshSource?: (
    source: import("@octant/contracts").CanvasSourceManifestEntry,
    request: CanvasRefreshRequest,
    currentDefinition: import("@octant/contracts").CanvasDefinition,
    isCancelled?: () => boolean,
  ) => CanvasRefreshSourceOutcome | Promise<CanvasRefreshSourceOutcome>;
  /**
   * Resolve the active server-owned workspace for a Canvas from durable host
   * state. The Canvas's own provenance identifies it, so the resolution never
   * depends on client-supplied scope. `undefined` fails a mutation closed.
   */
  readonly resolveWorkspace?: (provenance: CanvasProvenance) => CanvasWorkspaceScope | undefined;
  /**
   * List the skills eligible to present this Canvas, for the client to offer as
   * a refresh choice. The host is the only source of a digest-pinned skill
   * identity; selection grants nothing, because `skillAuthorized` and the
   * contribution resolver re-check the chosen skill on the refresh itself.
   */
  readonly listRefreshSkills?: (
    provenance: CanvasProvenance,
    workspace: CanvasWorkspaceScope,
  ) => CanvasRefreshSkillOptions;
  readonly skillAuthorized?: (skill: CanvasRefreshSkill, request: CanvasRefreshRequest) => boolean;
  /**
   * The document recipes a person may start a Canvas from: the in-tree
   * catalog and what admitted skills add, the list describe gives an agent.
   * Absent means the in-tree catalog.
   */
  readonly documentRecipes?: () => ReadonlyArray<CanvasDocumentRecipe>;
  /**
   * One of the person's saved templates, or one a trusted, enabled skill
   * offers, by id, read on the host. Absent, no Canvas is made from a
   * template.
   */
  readonly libraryTemplate?: (
    templateId: string,
  ) =>
    | Pick<CanvasLibraryTemplate, "blocks" | "presentation" | "designSystem" | "outsideContent">
    | undefined;
  /**
   * Resolve a trusted skill contribution (layouts/presentation rules) for a
   * refresh recipe skill. A denied resolution fails the refresh closed; the
   * contribution never grants authority beyond the reauthorized sources.
   */
  readonly resolveSkillContribution?: (
    skill: CanvasRefreshSkill,
    request: CanvasRefreshRequest,
    currentDefinition: CanvasDefinition,
  ) => import("@octant/contracts/canvas-skill").CanvasSkillContributionResolution | undefined;
  readonly parameterAuthorized?: (
    parameter: CanvasRefreshRequest["recipe"]["parameters"][number],
    request: CanvasRefreshRequest,
    currentDefinition: CanvasDefinition,
  ) => boolean;
  /**
   * Reauthorize a specific command against current capability/credential state
   * just before dispatch. Returning a revocation fails the action closed with
   * an auditable receipt-less denial; used to prove capability revocation for
   * typed Canvas actions.
   */
  readonly reauthorizeCommand?: (
    request: CanvasActionRequest,
    capability: CanvasActionCapability,
  ) =>
    | { readonly ok: true }
    | { readonly ok: false; readonly code: "revoked" | "unauthorized"; readonly message: string };
  /**
   * Dispatch an admitted, reauthorized command. The default performs the
   * representative D2 stubs (authorized reads, honest refresh/thread hand-offs).
   * A host wires the real subsystems here; a thrown error fails the action
   * closed. The `isCancelled` probe lets a long dispatch observe an in-flight
   * cancellation.
   */
  readonly executeCommand?: (
    request: CanvasActionRequest,
    capability: CanvasActionCapability,
    currentDefinition: CanvasDefinition,
    isCancelled: () => boolean,
  ) => CanvasActionExecutionOutcome | Promise<CanvasActionExecutionOutcome>;
}

/**
 * Server-authoritative Canvas revision and history service. Mutations journal a
 * new immutable version; reads expose opaque history rows without secrets.
 */
export class CanvasService {
  readonly #projection: CanvasProjection;
  readonly #eventStore: CanvasEventStore;
  readonly #uuid: () => string;
  readonly #clock: () => UtcTimestamp;
  readonly #authorize: CanvasServiceDependencies["authorize"];
  readonly #threadMayOwnCanvas: CanvasServiceDependencies["threadMayOwnCanvas"];
  readonly #promptSummaries = new Map<string, string>();
  readonly #onVersionCommitted: CanvasServiceOptions["onVersionCommitted"];
  readonly #onLocalVersionCommitted: CanvasServiceOptions["onLocalVersionCommitted"];
  readonly #suggestions: CanvasSuggestionStore | undefined;
  readonly #actor: CanvasActor;
  readonly #providerInstanceId: ReturnType<typeof decodeProviderInstanceId>;
  readonly #modelId: ReturnType<typeof decodeProviderModelId>;
  readonly #refreshSource: NonNullable<CanvasServiceDependencies["refreshSource"]>;
  readonly #resolveWorkspace: CanvasServiceDependencies["resolveWorkspace"];
  readonly #listRefreshSkills: CanvasServiceDependencies["listRefreshSkills"];
  readonly #skillAuthorized: CanvasServiceDependencies["skillAuthorized"];
  readonly #documentRecipes: () => ReadonlyArray<CanvasDocumentRecipe>;
  readonly #libraryTemplate: CanvasServiceDependencies["libraryTemplate"];
  readonly #resolveSkillContribution: CanvasServiceDependencies["resolveSkillContribution"];
  readonly #parameterAuthorized: CanvasServiceDependencies["parameterAuthorized"];
  readonly #refreshResults = new Map<string, CanvasRefreshResult>();
  readonly #refreshInFlight = new Map<string, Promise<CanvasRefreshResult>>();
  readonly #refreshInFlightIdentity = new Map<
    string,
    { readonly canvasId: string; readonly recipeId: string }
  >();
  readonly #refreshOperations = new Map<
    string,
    { readonly canvasId: string; readonly recipeId: string; readonly recipe: CanvasRefreshRecipe }
  >();
  readonly #reauthorizeCommand: CanvasServiceDependencies["reauthorizeCommand"];
  readonly #executeCommand: NonNullable<CanvasServiceDependencies["executeCommand"]>;
  readonly #actionResults = new Map<string, CanvasActionResult>();
  readonly #actionInFlight = new Map<string, Promise<CanvasActionResult>>();
  readonly #actionInFlightIdentity = new Map<
    string,
    { readonly canvasId: string; readonly blockId: string }
  >();
  readonly #actionOperations = new Map<
    string,
    {
      readonly canvasId: string;
      readonly blockId: string;
      readonly capability: CanvasActionCapability;
    }
  >();

  constructor(options: CanvasServiceOptions, dependencies: CanvasServiceDependencies) {
    this.#projection = options.projection;
    this.#eventStore = options.eventStore;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#onVersionCommitted = options.onVersionCommitted;
    this.#onLocalVersionCommitted = options.onLocalVersionCommitted;
    this.#suggestions = options.suggestions;
    this.#authorize = dependencies.authorize;
    this.#threadMayOwnCanvas = dependencies.threadMayOwnCanvas;
    this.#resolveWorkspace = dependencies.resolveWorkspace;
    this.#listRefreshSkills = dependencies.listRefreshSkills;
    this.#skillAuthorized = dependencies.skillAuthorized;
    this.#documentRecipes = dependencies.documentRecipes ?? inTreeCanvasDocumentRecipes;
    this.#libraryTemplate = dependencies.libraryTemplate;
    this.#resolveSkillContribution = dependencies.resolveSkillContribution;
    this.#parameterAuthorized = dependencies.parameterAuthorized;
    this.#actor =
      options.actor ??
      decodeCanvasActor({
        kind: "local-user",
        actorId: "00000000-0000-4000-8000-000000000002",
      });
    this.#providerInstanceId =
      options.providerInstanceId ??
      decodeProviderInstanceId("00000000-0000-4000-8000-000000000003");
    this.#modelId = options.modelId ?? decodeProviderModelId("octant-local");
    this.#refreshSource =
      dependencies.refreshSource ??
      ((source) => ({
        sourceId: source.sourceId,
        status: "failed",
        message: "Source refresh authority is unavailable; the prior Canvas remains available.",
      }));
    this.#reauthorizeCommand = dependencies.reauthorizeCommand;
    this.#executeCommand =
      dependencies.executeCommand ??
      ((request) => {
        const plan = planCanvasActionEffect(request);
        return { outcome: plan.outcome, report: plan.report };
      });
    for (const receipt of options.eventStore.replayRefreshReceipts?.() ?? []) {
      this.#refreshResults.set(
        String(receipt.requestId),
        decodeCanvasRefreshResult({
          kind: "accepted",
          receipt,
        }),
      );
    }
    for (const receipt of options.eventStore.replayActionReceipts?.() ?? []) {
      this.#actionResults.set(
        String(receipt.requestId),
        decodeCanvasActionResult({ kind: "accepted", receipt }),
      );
    }
  }

  /** The recipes a person may start a Canvas from. A recipe grants nothing. */
  documentRecipes(): ReadonlyArray<CanvasDocumentRecipe> {
    return this.#documentRecipes();
  }

  get(
    canvasId: CanvasId,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    versionId?: ReturnType<typeof decodeCanvasVersionId>,
  ): CanvasGetOutcome {
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "unavailable",
        canvasId,
        reason: "Canvas is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return { kind: "unauthorized", canvasId };
    }
    if (versionId !== undefined) {
      const version = this.#projection.getVersion(canvasId, versionId);
      if (version === undefined) {
        return {
          kind: "unavailable",
          canvasId,
          reason: "Canvas version is unavailable.",
        };
      }
      return { kind: "ready", version, ...this.#publishedScope(version.definition) };
    }
    return {
      kind: "ready",
      version: entry.currentVersion,
      ...this.#publishedScope(entry.currentVersion.definition),
    };
  }

  /**
   * What a client needs from the host before it may mutate a Canvas: the
   * workspace scope it must echo back, and the skills the host considers
   * eligible to present this Canvas.
   *
   * A host without a resolver, or one that cannot resolve the scope, publishes
   * nothing: the Canvas still reads, and the client withholds the mutation
   * surfaces rather than inferring a scope the server would reject. Skill
   * eligibility is scoped by that same workspace, so an unresolved scope
   * publishes no skills either.
   */
  #publishedScope(definition: CanvasDefinition): {
    readonly workspace?: CanvasWorkspaceScope;
    readonly refreshSkills?: CanvasRefreshSkillOptions;
  } {
    const workspace = this.#resolveWorkspace?.(definition.provenance);
    if (workspace === undefined) return {};
    const refreshSkills = this.#listRefreshSkills?.(definition.provenance, workspace);
    return refreshSkills === undefined || refreshSkills.length === 0
      ? { workspace }
      : { workspace, refreshSkills };
  }

  /**
   * Record a Canvas carried here with a thread that moved from another of the
   * person's computers: every version, oldest first, under the ids the move
   * gave them, bound to the moved thread and the Project it moved into (none
   * for a Chat thread in none). The content is kept as written, so a source
   * reference still names the computer it was read on. A Canvas that held
   * outside content there carries that mark from its first version here.
   *
   * A finish asked again after a stop carries the same Canvas again: the
   * versions already recorded are kept and only the rest are appended. A
   * failure throws, so the move never arrives without a part it promised.
   */
  carryMovedCanvas(input: {
    readonly canvasId: CanvasId;
    readonly versions: ReadonlyArray<{
      readonly versionId: CanvasVersionId;
      readonly source: CanvasVersion;
    }>;
    readonly provenance: {
      readonly hostId: CanvasVersion["definition"]["provenance"]["hostId"];
      readonly projectId: string | null;
      readonly threadId: string;
    };
    readonly carriesOutsideContent: boolean;
    readonly afterCommit?: (publish: () => void) => void;
  }): void {
    let current = this.#projection.getById(input.canvasId)?.currentVersion;
    for (const [index, carried] of input.versions.entries()) {
      const sequence = index + 1;
      if (current !== undefined && current.sequence >= sequence) continue;
      const version = decodeCanvasVersion({
        schemaVersion: carried.source.schemaVersion,
        canvasId: input.canvasId,
        versionId: carried.versionId,
        sequence,
        definition: {
          ...carried.source.definition,
          provenance: { ...carried.source.definition.provenance, ...input.provenance },
        },
        ...(carried.source.checkpoint ? { checkpoint: carried.source.checkpoint } : {}),
        createdBy: carried.source.createdBy,
        createdAt: carried.source.createdAt,
      });
      if (current === undefined) {
        this.#eventStore.appendCreate({
          canvasId: input.canvasId,
          version,
          occurredAt: version.createdAt,
          ...(input.carriesOutsideContent ? { movedWithOutsideContent: true } : {}),
        });
        this.#projection.applyCreated({ canvasId: input.canvasId, version });
      } else {
        this.#eventStore.appendVersion({
          canvasId: input.canvasId,
          current,
          next: version,
          occurredAt: version.createdAt,
        });
        this.#projection.applyVersionAppended({ canvasId: input.canvasId, version });
      }
      if (input.afterCommit) input.afterCommit(() => this.#announceVersion(version));
      else this.#announceVersion(version);
      current = version;
    }
  }

  history(
    canvasId: CanvasId,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): CanvasHistoryOutcome {
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "unavailable",
        canvasId,
        reason: "Canvas is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return { kind: "unauthorized", canvasId };
    }
    const summaries = new Map<string, string>();
    for (const version of entry.versions) {
      const summary = this.#promptSummaries.get(String(version.versionId));
      if (summary !== undefined) summaries.set(String(version.versionId), summary);
    }
    return {
      kind: "ready",
      history: listCanvasVersionHistory(canvasId, entry.versions, summaries),
    };
  }

  /**
   * Append a new version to a canvas.
   *
   * `blocks` is the document an author wrote. Without it the prompt is recorded
   * as a note on the page rather than answered, which is all a revision with
   * nobody to write it can honestly do.
   */
  revise(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    blocks?: ReadonlyArray<CanvasDefinition["blocks"][number]>,
    presentation?: CanvasPresentation,
    /** A device the host's own person paired, which the journal names; absent, the store's actor. */
    deviceActor?: EventActor,
    /**
     * A look the agent tool checked and dressed the Canvas in with these
     * blocks, so both land as one version. A route never passes it: a person
     * switches looks through `applyDesignSystem`.
     */
    designSystem?: CanvasDesignSystem,
    /** The header and page setup the agent tool gave the document; empty takes it away. */
    documentSetup?: CanvasDocumentSetup,
  ): CanvasReviseResult {
    let request;
    try {
      request = decodeCanvasReviseRequest(requestInput);
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas revise request is malformed.",
      };
    }

    const canvasId = decodeCanvasId(request.canvasId);
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "Canvas is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return {
        kind: "denied",
        denialCode: "unauthorized",
        message: "Canvas revise is not authorized in this workspace.",
      };
    }
    // The person had this Canvas take its agent's changes as suggestions, so
    // an agent's revision is held for them and nothing is written to the
    // Canvas. The head's setting decides, never the request's.
    const holds =
      request.actor.kind === "agent" && entry.currentVersion.definition.agentEdits === "suggest";
    const suggestions = holds ? this.#suggestions : undefined;
    if (holds && suggestions === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message:
          "This Canvas takes the agent's changes as suggestions, which this computer cannot hold.",
      };
    }
    const held = suggestions?.state(canvasId);
    // A further revision builds on the agent's own suggestion while the head
    // it was made against stands, so revising in steps keeps every step.
    const building =
      held?.pending !== undefined && !canvasSuggestionIsStale(held.pending, entry.currentVersion)
        ? held.pending
        : undefined;
    const current =
      building === undefined
        ? entry.currentVersion
        : { ...entry.currentVersion, definition: building.definition };

    try {
      const diff =
        blocks === undefined
          ? undefined
          : computeCanvasCheckpointDiff(entry.currentVersion.definition, { blocks });
      const checkpoint =
        request.actor.kind === "agent"
          ? {
              kind: "agent-turn" as const,
              turnId: request.turnId ?? String(request.requestId),
              ...(diff === undefined || diff.touchedBlockIds.length === 0
                ? {}
                : { touchedBlockIds: diff.touchedBlockIds }),
              ...(diff === undefined || diff.touchedFrameIds.length === 0
                ? {}
                : { touchedFrameIds: diff.touchedFrameIds }),
            }
          : request.actor.kind === "local-user"
            ? {
                kind: "manual-edit" as const,
                ...(diff === undefined || diff.touchedBlockIds.length === 0
                  ? {}
                  : { touchedBlockIds: diff.touchedBlockIds }),
                ...(diff === undefined || diff.touchedFrameIds.length === 0
                  ? {}
                  : { touchedFrameIds: diff.touchedFrameIds }),
              }
            : undefined;
      const admitted = admitCanvasRevise({
        request: requestInput,
        current,
        receiptId: this.#uuid(),
        nextVersionId: this.#uuid(),
        now: this.#clock(),
        ...(blocks === undefined ? {} : { blocks }),
        ...(presentation === undefined ? {} : { presentation }),
        ...(designSystem === undefined ? {} : { designSystem }),
        ...(documentSetup === undefined ? {} : { document: documentSetup }),
        ...(checkpoint === undefined ? {} : { checkpoint }),
      });
      if (suggestions !== undefined && held !== undefined) {
        const head = entry.currentVersion;
        const changes = canvasSuggestionChanges(head.definition, admitted.next.definition);
        const suggestionId = decodeCanvasSuggestionId(this.#uuid());
        try {
          suggestions.propose({
            canvasId,
            state: held,
            suggestion: {
              suggestionId,
              baseVersionId: head.versionId,
              baseSequence: head.sequence,
              author: request.actor,
              turnId: request.turnId ?? String(request.requestId),
              prompt: request.prompt.slice(0, CANVAS_SUGGESTION_PROMPT_MAX_CHARS).trim(),
              proposedAt: admitted.receipt.createdAt,
              definition: admitted.next.definition,
              changes,
            },
            ...(held.pending === undefined ? {} : { replaces: held.pending.suggestionId }),
            ...(deviceActor === undefined ? {} : { actor: deviceActor }),
          });
        } catch (error) {
          if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
            return {
              kind: "denied",
              denialCode: "stale-version",
              message: "Another suggestion reached this Canvas first. Read it and revise again.",
            };
          }
          throw error;
        }
        return decodeCanvasReviseResult({
          kind: "suggested",
          suggestion: {
            suggestionId,
            canvasId,
            baseVersionId: head.versionId,
            baseSequence: head.sequence,
            changes: changes.length,
            replaced: held.pending !== undefined,
          },
        });
      }
      this.#eventStore.appendVersion({
        canvasId,
        current: entry.currentVersion,
        next: admitted.next,
        occurredAt: admitted.receipt.createdAt,
        ...(deviceActor === undefined ? {} : { actor: deviceActor }),
      });
      this.#projection.applyVersionAppended({ canvasId, version: admitted.next });
      this.#promptSummaries.set(String(admitted.next.versionId), request.prompt);
      this.#announceVersion(admitted.next);
      this.#notifyLocalVersionCommitted(admitted.next);
      return decodeCanvasReviseResult({
        kind: "accepted",
        receipt: admitted.receipt,
      });
    } catch (error) {
      if (error instanceof CanvasRevisionPolicyRejected) {
        return {
          kind: "denied",
          denialCode: error.denialCode,
          message: error.message,
        };
      }
      if (isUnreadableMark(error)) {
        return { kind: "denied", denialCode: "unavailable", message: UNREADABLE_MARK_MESSAGE };
      }
      throw error;
    }
  }

  /**
   * The suggestion waiting on a Canvas, as the person's review reads it.
   * Unauthorized reads carry nothing of it.
   */
  suggestions(
    canvasId: CanvasId,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): CanvasSuggestionsOutcome {
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return decodeCanvasSuggestionsOutcome({
        kind: "unavailable",
        canvasId,
        reason: "Canvas is unavailable. Reopen it from the Project.",
      });
    }
    if (!this.#authorize(entry, context, project)) {
      return decodeCanvasSuggestionsOutcome({ kind: "unauthorized", canvasId });
    }
    const store = this.#suggestions;
    if (store === undefined) {
      return decodeCanvasSuggestionsOutcome({
        kind: "unavailable",
        canvasId,
        reason: "Suggestions are unavailable on this computer.",
      });
    }
    const state = store.state(canvasId);
    const suggestion = canvasSuggestionView(state, entry.currentVersion);
    return decodeCanvasSuggestionsOutcome({
      kind: "ready",
      canvasId,
      sequence: state.sequence,
      ...(suggestion === undefined ? {} : { suggestion }),
    });
  }

  /**
   * The agent's own suggestion on the head as it stands, for the Canvas tool
   * to show and build on. A suggestion made against an older head is the
   * person's to clear, so the agent works from the head instead.
   */
  pendingSuggestion(canvasId: CanvasId):
    | {
        readonly suggestionId: string;
        readonly definition: CanvasVersion["definition"];
        readonly changes: number;
      }
    | undefined {
    const entry = this.#projection.getById(canvasId);
    const pending = this.#suggestions?.state(canvasId).pending;
    if (entry === undefined || pending === undefined) return undefined;
    if (canvasSuggestionIsStale(pending, entry.currentVersion)) return undefined;
    return {
      suggestionId: String(pending.suggestionId),
      definition: pending.definition,
      changes: pending.changes.length,
    };
  }

  /** Drop the suggestions held for erased Canvases, whose frames the erase purged. */
  forgetSuggestions(canvasIds: ReadonlyArray<string>): void {
    this.#suggestions?.forget(canvasIds);
  }

  /**
   * Record the person's decision on the waiting suggestion. When it leaves no
   * change undecided and some accepted, their version is appended in the same
   * transaction as the decision, as the agent's `agent-turn` version. The
   * route has already admitted only the Canvas's own person.
   */
  decideSuggestion(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasSuggestionDecideResult {
    let canvasId: CanvasId;
    try {
      canvasId = decodeCanvasId((requestInput as { canvasId?: unknown } | null)?.canvasId);
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "The decision on a suggestion is malformed.",
      };
    }
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "Canvas is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return {
        kind: "denied",
        denialCode: "unauthorized",
        message: "Deciding suggestions is not authorized in this workspace.",
      };
    }
    const store = this.#suggestions;
    if (store === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "Suggestions are unavailable on this computer.",
      };
    }
    const state = store.state(canvasId);
    const head = entry.currentVersion;
    const admitted = admitCanvasSuggestionDecision({
      command: requestInput,
      state,
      head,
      nextVersionId: decodeCanvasVersionId(this.#uuid()),
      now: this.#clock(),
    });
    if (admitted.kind === "rejected") {
      return { kind: "denied", denialCode: admitted.code, message: admitted.message };
    }
    const version = admitted.version;
    try {
      store.decide({
        canvasId,
        state,
        decided: admitted.decided,
        ...(deviceActor === undefined ? {} : { actor: deviceActor }),
        ...(version === undefined
          ? {}
          : {
              alongside: () => {
                this.#eventStore.appendVersion({
                  canvasId,
                  current: head,
                  next: version,
                  occurredAt: version.createdAt,
                  ...(deviceActor === undefined ? {} : { actor: deviceActor }),
                });
              },
            }),
      });
    } catch (error) {
      if (
        error instanceof ConcurrencyConflict ||
        error instanceof DuplicateEventIdentity ||
        (error instanceof CanvasEventStoreError && error.category === "invalid")
      ) {
        return {
          kind: "denied",
          denialCode: "stale-version",
          message:
            "The Canvas or its suggestion changed on this computer. Reload and decide again.",
        };
      }
      if (isUnreadableMark(error)) {
        return { kind: "denied", denialCode: "unavailable", message: UNREADABLE_MARK_MESSAGE };
      }
      if (error instanceof CanvasSuggestionStoreUnavailable) {
        return { kind: "denied", denialCode: "unavailable", message: error.message };
      }
      throw error;
    }
    if (version !== undefined) {
      this.#projection.applyVersionAppended({ canvasId, version });
      const prompt = state.pending?.prompt;
      if (prompt !== undefined) this.#promptSummaries.set(String(version.versionId), prompt);
      this.#announceVersion(version);
      this.#notifyLocalVersionCommitted(version);
    }
    return decodeCanvasSuggestionDecideResult({
      kind: "accepted",
      canvasId,
      suggestionId: admitted.decided.suggestionId,
      closed: admitted.closed,
      ...(version === undefined
        ? {}
        : { applied: { versionId: version.versionId, sequence: version.sequence } }),
    });
  }

  /**
   * Record the person's choice of how the Canvas takes its agent's revisions
   * as a version of the head. Like a drag, it comes from the person's own
   * window or paired device, so the host records it as that person whatever
   * actor the request names; no agent operation reaches it.
   */
  setAgentEdits(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasDiagramLayoutReviseResult {
    let command: Readonly<{ canvasId: CanvasId; versionId: CanvasVersionId }>;
    try {
      command = decodeCanvasAgentEditsCommand({
        ...(requestInput as Record<string, unknown>),
        actor: this.#actor,
      });
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "The setting is malformed.",
      };
    }
    return this.#appendBoardRevision(
      command,
      context,
      project,
      "Changing how the agent edits this Canvas is not authorized in this workspace.",
      (current) =>
        admitCanvasAgentEditsSetting({ ...command, actor: this.#actor }, current, this.#clock()),
      {
        ...(deviceActor === undefined ? {} : { actor: deviceActor }),
        // The setting's version differs from the head only in the setting,
        // which a suggestion never changes, so a suggestion waiting on the
        // head moves onto it and stays open to accept.
        withVersion: (current, next, append) => {
          const store = this.#suggestions;
          const state = store?.state(command.canvasId);
          const pending = state?.pending;
          if (
            store === undefined ||
            state === undefined ||
            pending === undefined ||
            canvasSuggestionIsStale(pending, current)
          ) {
            append();
            return;
          }
          store.rebase({
            canvasId: command.canvasId,
            state,
            rebased: {
              canvasId: command.canvasId,
              suggestionId: pending.suggestionId,
              baseVersionId: next.versionId,
              baseSequence: next.sequence,
              rebasedAt: next.createdAt,
            },
            alongside: append,
            ...(deviceActor === undefined ? {} : { actor: deviceActor }),
          });
        },
      },
    );
  }

  /**
   * Append the version a user's drag produced.
   *
   * The client names the new version id, so a retry after a lost response
   * finds the version already journaled and is answered with it instead of
   * being refused as stale. A command whose expected sequence no longer
   * matches the head is refused; the renderer reloads and the user drags
   * again on the version that actually exists.
   */
  reviseDiagramLayout(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasDiagramLayoutReviseResult {
    let command: CanvasDiagramLayoutReviseCommand;
    try {
      // A drag comes from the person's own window, so the host records it as
      // that person; the renderer used to send the creating agent's identity.
      command = { ...decodeCanvasDiagramLayoutReviseCommand(requestInput), actor: this.#actor };
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas layout revision is malformed.",
      };
    }
    return this.#appendBoardRevision(
      command,
      context,
      project,
      "Canvas layout revision is not authorized in this workspace.",
      (current) =>
        admitCanvasDiagramLayoutRevision(command, current, command.versionId, this.#clock()),
      deviceActor === undefined ? undefined : { actor: deviceActor },
    );
  }

  /**
   * Record a person's one-click deck proposal as a new version: the host
   * derives the deck from the head it holds, so the request carries no deck,
   * and like a drag it comes from the person's own window, so the host records
   * it as that person whatever actor the request names.
   */
  proposeDeck(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasDiagramLayoutReviseResult {
    let command: CanvasDeckProposeCommand;
    try {
      command = { ...decodeCanvasDeckProposeCommand(requestInput), actor: this.#actor };
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas deck proposal is malformed.",
      };
    }
    return this.#appendBoardRevision(
      command,
      context,
      project,
      "Canvas deck proposal is not authorized in this workspace.",
      (current) => admitCanvasDeckProposal(command, current, command.versionId, this.#clock()),
      deviceActor === undefined ? undefined : { actor: deviceActor },
    );
  }

  /**
   * Record a person's switch of the Canvas's design system as a new version.
   * The route has already read the chosen `DESIGN.md` under the Canvas's own
   * Project (`designSystem`, undefined for none); like a drag, the switch
   * comes from the person's own window, so it is recorded as that person.
   */
  applyDesignSystem(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    designSystem: CanvasDesignSystem | undefined,
    deviceActor?: EventActor,
  ): CanvasDiagramLayoutReviseResult {
    let command: CanvasDesignSystemApplyCommand;
    try {
      command = { ...decodeCanvasDesignSystemApplyCommand(requestInput), actor: this.#actor };
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas design system switch is malformed.",
      };
    }
    return this.#appendBoardRevision(
      command,
      context,
      project,
      "Canvas design system switch is not authorized in this workspace.",
      (current) => admitCanvasDesignSystemApply(command, current, designSystem, this.#clock()),
      deviceActor === undefined ? undefined : { actor: deviceActor },
    );
  }

  /**
   * Record a person's change to one plan task's status as a new version. Like
   * a drag, it comes from the person's own window, so the host records it as
   * that person whatever actor the request names.
   */
  revisePlanTask(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasDiagramLayoutReviseResult {
    let command: CanvasPlanTaskReviseCommand;
    try {
      command = { ...decodeCanvasPlanTaskReviseCommand(requestInput), actor: this.#actor };
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas plan task revision is malformed.",
      };
    }
    return this.#appendBoardRevision(
      command,
      context,
      project,
      "Canvas plan revision is not authorized in this workspace.",
      (current) => admitCanvasPlanTaskRevision(command, current, command.versionId, this.#clock()),
      deviceActor === undefined ? undefined : { actor: deviceActor },
    );
  }

  /**
   * Record a person's direct structured document/block edit as one new
   * immutable version stamped as `local-user` and `manual-edit`.
   */
  reviseDocument(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasDiagramLayoutReviseResult {
    let command: CanvasDocumentReviseCommand;
    try {
      command = { ...decodeCanvasDocumentReviseCommand(requestInput), actor: this.#actor };
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas document revision is malformed.",
      };
    }
    return this.#appendBoardRevision(
      command,
      context,
      project,
      "Canvas document revision is not authorized in this workspace.",
      (current) => admitCanvasDocumentRevision(command, current, command.versionId, this.#clock()),
      deviceActor === undefined ? undefined : { actor: deviceActor },
    );
  }

  /**
   * Parse an uploaded CSV, TSV, or XLSX file within strict byte and ZIP safety
   * caps, append the resulting spreadsheet block as a new immutable version,
   * and atomically mark the Canvas as carrying outside content.
   */
  importSpreadsheet(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): CanvasSpreadsheetImportResult {
    let req;
    try {
      req = decodeCanvasSpreadsheetImportRequest(requestInput);
    } catch {
      return decodeCanvasSpreadsheetImportResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Spreadsheet import request is malformed.",
      });
    }
    const rawBytes = Buffer.from(req.base64, "base64");
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > SPREADSHEET_IMPORT_MAX_BYTES) {
      return decodeCanvasSpreadsheetImportResult({
        kind: "denied",
        denialCode: "oversized-payload",
        message: "Uploaded spreadsheet exceeds the 5 MiB size limit or is empty.",
      });
    }
    const blockId = `sheet-${this.#uuid().slice(0, 8)}`;
    const title = req.title ?? req.fileName.replace(/\.[^.]+$/, "");
    const parsed =
      req.format === "xlsx"
        ? parseCanvasSpreadsheetXlsx(new Uint8Array(rawBytes), {
            blockId,
            title,
            inflateRaw: (compressed, maxOutputLength) =>
              new Uint8Array(inflateRawSync(compressed, { maxOutputLength })),
          })
        : parseCanvasSpreadsheetCsv(rawBytes.toString("utf8"), {
            blockId,
            title,
            format: req.format,
          });
    if (!parsed.ok) {
      return decodeCanvasSpreadsheetImportResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: parsed.message,
      });
    }
    const nextVersionId = decodeCanvasVersionId(this.#uuid());
    const now = this.#clock();
    const outcome = this.#appendBoardRevision(
      { canvasId: req.canvasId, versionId: nextVersionId },
      context,
      project,
      "Spreadsheet import is not authorized in this workspace.",
      (current) =>
        admitCanvasDocumentRevision(
          {
            kind: "canvas-document-revise",
            canvasId: req.canvasId,
            versionId: nextVersionId,
            blocks: [...current.definition.blocks, parsed.block],
            actor: this.#actor,
            expectedSequence: req.expectedSequence,
            schemaVersion: CANVAS_SCHEMA_VERSION,
            issuedAt: now,
          },
          current,
          nextVersionId,
          now,
        ),
      { importedPage: true },
    );
    if (outcome.kind === "denied") {
      return decodeCanvasSpreadsheetImportResult(outcome);
    }
    return decodeCanvasSpreadsheetImportResult({
      kind: "accepted",
      canvasId: outcome.canvasId,
      versionId: outcome.versionId,
      sequence: outcome.sequence,
      blockId: parsed.block.blockId,
      warnings: parsed.warnings.slice(0, 64),
    });
  }

  /**
   * The shared tail of a person's board revision: authorize against the
   * Canvas, answer a retried version id with the version already journaled,
   * then admit and append.
   */
  #appendBoardRevision(
    command: Readonly<{ canvasId: CanvasId; versionId: CanvasVersionId }>,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    unauthorizedMessage: string,
    admit: (current: CanvasVersion) => ReturnType<typeof admitCanvasPlanTaskRevision>,
    options?: {
      readonly importedPage?: true;
      readonly actor?: EventActor;
      /** Journal the version, given as `append`, with whatever must commit beside it. */
      readonly withVersion?: (
        current: CanvasVersion,
        next: CanvasVersion,
        append: () => void,
      ) => void;
    },
  ): CanvasDiagramLayoutReviseResult {
    const canvasId = decodeCanvasId(command.canvasId);
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "Canvas is unavailable. Reopen it from the Project.",
      };
    }
    if (!this.#authorize(entry, context, project)) {
      return { kind: "denied", denialCode: "unauthorized", message: unauthorizedMessage };
    }
    const already = entry.versions.find(
      (version) => String(version.versionId) === String(command.versionId),
    );
    if (already !== undefined) {
      return {
        kind: "accepted",
        canvasId,
        versionId: already.versionId,
        sequence: already.sequence,
      };
    }
    const admitted = admit(entry.currentVersion);
    if (admitted.kind === "rejected") {
      return {
        kind: "denied",
        denialCode: layoutDenialCode(admitted.code),
        message: admitted.message,
      };
    }
    const diff = computeCanvasCheckpointDiff(
      entry.currentVersion.definition,
      admitted.next.definition,
    );
    const nextVersion = decodeCanvasVersion({
      ...admitted.next,
      schemaVersion: CANVAS_SCHEMA_VERSION,
      checkpoint: admitted.next.checkpoint ?? {
        kind: "manual-edit",
        ...(diff.touchedBlockIds.length === 0 ? {} : { touchedBlockIds: diff.touchedBlockIds }),
        ...(diff.touchedFrameIds.length === 0 ? {} : { touchedFrameIds: diff.touchedFrameIds }),
      },
    });
    try {
      const append = () =>
        this.#eventStore.appendVersion({
          canvasId,
          current: entry.currentVersion,
          next: nextVersion,
          occurredAt: nextVersion.createdAt,
          ...(options?.importedPage === true ? { importedPage: true } : {}),
          ...(options?.actor === undefined ? {} : { actor: options.actor }),
        });
      if (options?.withVersion === undefined) append();
      else options.withVersion(entry.currentVersion, nextVersion, append);
    } catch (error) {
      if (isUnreadableMark(error)) {
        return { kind: "denied", denialCode: "unavailable", message: UNREADABLE_MARK_MESSAGE };
      }
      if (error instanceof ConcurrencyConflict || error instanceof DuplicateEventIdentity) {
        return {
          kind: "denied",
          denialCode: "stale-version",
          message: "The Canvas changed on this computer. Reload and try again.",
        };
      }
      throw error;
    }
    this.#projection.applyVersionAppended({ canvasId, version: nextVersion });
    this.#announceVersion(nextVersion);
    this.#notifyLocalVersionCommitted(nextVersion);
    return {
      kind: "accepted",
      canvasId,
      versionId: nextVersion.versionId,
      sequence: nextVersion.sequence,
    };
  }

  /**
   * Restore a Canvas to an earlier version, undo an agent turn, or restore a
   * subset of blocks as a new immutable restore-point version.
   */
  restoreVersion(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    deviceActor?: EventActor,
  ): CanvasVersionRestoreResult {
    let command: CanvasVersionRestoreCommand;
    try {
      command = { ...decodeCanvasVersionRestoreCommand(requestInput), actor: this.#actor };
    } catch {
      return decodeCanvasVersionRestoreResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas version restore command is malformed.",
      });
    }
    const canvasId = decodeCanvasId(command.canvasId);
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return decodeCanvasVersionRestoreResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "Artifact is unavailable. Reopen it from the Project.",
      });
    }
    if (!this.#authorize(entry, context, project)) {
      return decodeCanvasVersionRestoreResult({
        kind: "denied",
        denialCode: "unauthorized",
        message: "Artifact restore is not authorized in this workspace.",
      });
    }
    const already = entry.versions.find(
      (version) => String(version.versionId) === String(command.versionId),
    );
    if (already !== undefined && already.checkpoint?.kind === "restore-point") {
      return decodeCanvasVersionRestoreResult({
        kind: "accepted",
        canvasId,
        versionId: already.versionId,
        sequence: already.sequence,
        restoredFromVersionId: already.checkpoint.restoredFromVersionId ?? command.targetVersionId,
        restoredFromSequence: already.checkpoint.restoredFromSequence ?? 1,
      });
    }
    const admitted = admitCanvasVersionRestore({
      command,
      versions: entry.versions,
      now: this.#clock(),
    });
    if (admitted.kind === "rejected") {
      return decodeCanvasVersionRestoreResult({
        kind: "denied",
        denialCode: admitted.code,
        message: admitted.message,
        ...(admitted.conflicts === undefined || admitted.conflicts.length === 0
          ? {}
          : { conflicts: [...admitted.conflicts] }),
      });
    }
    try {
      this.#eventStore.appendVersion({
        canvasId,
        current: entry.currentVersion,
        next: admitted.next,
        occurredAt: admitted.next.createdAt,
        ...(deviceActor === undefined ? {} : { actor: deviceActor }),
      });
    } catch (error) {
      if (isUnreadableMark(error)) {
        return decodeCanvasVersionRestoreResult({
          kind: "denied",
          denialCode: "unavailable",
          message: UNREADABLE_MARK_MESSAGE,
        });
      }
      throw error;
    }
    this.#projection.applyVersionAppended({ canvasId, version: admitted.next });
    this.#announceVersion(admitted.next);
    this.#notifyLocalVersionCommitted(admitted.next);
    return decodeCanvasVersionRestoreResult({
      kind: "accepted",
      canvasId,
      versionId: admitted.next.versionId,
      sequence: admitted.next.sequence,
      restoredFromVersionId: admitted.restoredFromVersionId,
      restoredFromSequence: admitted.restoredFromSequence,
    });
  }

  /**
   * Tell whoever is listening that a version was committed.
   *
   * A listener that throws is swallowed on purpose. The version is already in
   * the journal; letting a mirror's failure escape here would report a revision
   * as denied when it plainly happened.
   */
  #announceVersion(version: CanvasVersion): void {
    try {
      this.#onVersionCommitted?.(version);
    } catch {
      // Reported by the listener's own receipt, never by the revision.
    }
  }

  #notifyLocalVersionCommitted(version: CanvasVersion): void {
    try {
      this.#onLocalVersionCommitted?.(version);
    } catch {
      // A failed recording never undoes a committed version.
    }
  }

  /**
   * Record a version another of this person's computers wrote, as this
   * Canvas's next version, or as its first one when it is not open in a
   * thread here yet (bind to a compatible thread).
   *
   * The content - title, blocks, sources, presentation - is adopted as given,
   * at the schema version it was written under, as a Canvas carried in with a
   * moved thread is. Stamping the version envelope with this runtime's own
   * version instead would refuse every version written before the latest
   * bump, because an envelope and its definition declare one version. A
   * Canvas's history never moves to an earlier schema version, so a version
   * written under an earlier one than the head here is still refused.
   * The provenance is never taken from the other computer: a first version
   * names the thread, Project, and mode `context` authorizes, and a later
   * one keeps the thread the Canvas is already bound to. The caller has
   * already decided the thread is compatible and recorded the content as
   * external content on it; this refuses anything the Canvas authority would
   * refuse a revise.
   */
  adoptVersion(
    input: {
      readonly canvasId: CanvasId;
      readonly versionId: CanvasVersionId;
      readonly content: CanvasDefinition;
      readonly createdAt: UtcTimestamp;
    },
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ):
    | { readonly kind: "adopted"; readonly version: CanvasVersion }
    | { readonly kind: "denied"; readonly message: string } {
    const entry = this.#projection.getById(input.canvasId);
    const { provenance: _theirs, ...content } = input.content;
    try {
      if (entry === undefined) {
        if (
          context.originThreadId === undefined ||
          context.projectId === null ||
          project === undefined ||
          project.lifecycle !== "active" ||
          project.type !== context.mode ||
          String(project.id) !== String(context.projectId) ||
          input.content.provenance.mode !== context.mode
        ) {
          return { kind: "denied", message: "The thread cannot take this artifact." };
        }
        const version = decodeCanvasVersion({
          schemaVersion: input.content.schemaVersion,
          canvasId: input.canvasId,
          versionId: input.versionId,
          sequence: 1,
          definition: {
            ...content,
            provenance: {
              ...input.content.provenance,
              hostId: context.hostId ?? LOCAL_HOST_ID,
              projectId: project.id,
              threadId: context.originThreadId,
            },
          },
          createdBy: replicaVersionAuthor(input.versionId),
          createdAt: input.createdAt,
        });
        this.#eventStore.appendCreate({
          canvasId: input.canvasId,
          version,
          occurredAt: input.createdAt,
        });
        this.#projection.applyCreated({ canvasId: input.canvasId, version });
        this.#announceVersion(version);
        return { kind: "adopted", version };
      }
      if (!this.#authorize(entry, context, project)) {
        return { kind: "denied", message: "This Canvas is not authorized in this workspace." };
      }
      const current = entry.currentVersion;
      if (input.content.provenance.mode !== current.definition.provenance.mode) {
        return { kind: "denied", message: "The version is from a different mode." };
      }
      const next = decodeCanvasVersion({
        schemaVersion: input.content.schemaVersion,
        canvasId: input.canvasId,
        versionId: input.versionId,
        sequence: current.sequence + 1,
        definition: { ...content, provenance: current.definition.provenance },
        createdBy: replicaVersionAuthor(input.versionId),
        createdAt: input.createdAt,
      });
      this.#eventStore.appendVersion({
        canvasId: input.canvasId,
        current,
        next,
        occurredAt: input.createdAt,
      });
      this.#projection.applyVersionAppended({ canvasId: input.canvasId, version: next });
      this.#announceVersion(next);
      return { kind: "adopted", version: next };
    } catch (error) {
      if (isUnreadableMark(error)) {
        return { kind: "denied", message: UNREADABLE_MARK_MESSAGE };
      }
      if (error instanceof CanvasEventStoreError || Schema.isSchemaError(error)) {
        return { kind: "denied", message: "The version could not be recorded here." };
      }
      throw error;
    }
  }

  /**
   * An HTML reply has a host-measured snapshot of the page's visible words.
   * Keep that snapshot on the creation event, outside the editable document
   * and the thread's list of cards. Reading or replaying it runs no script.
   */
  createInlineVisual(
    context: CanvasAuthorizationContext & {
      readonly workspace: CanvasWorkspaceScope;
      readonly originThreadId: string;
    },
    project: CanvasProjectRecord | undefined,
    visual: {
      readonly title: string;
      readonly block: CanvasDesignBlock;
      readonly renderedText?: string | undefined;
      readonly visualTurnId?: string | undefined;
    },
  ): CanvasCreateResult {
    const renderedText = visual.renderedText
      ?.replaceAll("\0", " ")
      .replaceAll(/\s+/gu, " ")
      .trim()
      .slice(0, CANVAS_VISUAL_TEXT_MAX_CHARS)
      .toWellFormed()
      .trimEnd();
    // The host creates the card in the live turn's scope. The document and
    // the card have separate schemas, and the page grants no tools or access.
    return this.#open(
      {
        schemaVersion: CANVAS_CARD_SCHEMA_VERSION,
        kind: "canvas-create",
        requestId: this.#uuid(),
        intent: "blank",
        hostId: LOCAL_HOST_ID,
        mode: context.mode,
        workspace: context.workspace,
        originThreadId: context.originThreadId,
        title: visual.title,
        sourceManifest: [],
        requestedAuthority: {
          filesystem: false,
          shell: false,
          git: false,
          network: false,
          tools: false,
          subagents: false,
          executionPolicy: "plan",
          permissionPersistence: "current-session",
        },
      },
      context,
      project,
      {
        blocks: [visual.block],
        authoredBy: decodeCanvasActor({ kind: "agent", actorId: this.#uuid() }),
        presentation: "inline",
        ...(renderedText ? { renderedText } : {}),
        visualTurnId: visual.visualTurnId ?? null,
      },
    );
  }

  /** Open a canvas. `blocks` is the document an author wrote, when one did. */
  create(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    blocks?: ReadonlyArray<CanvasDefinition["blocks"][number]>,
    /**
     * Host-stamped author for a managed child. Routes never pass this: a
     * renderer cannot choose who a Canvas says wrote it.
     */
    authoredBy?: CanvasActor,
    presentation?: CanvasPresentation,
    /**
     * The Project's design system, read by the host. A route never passes
     * it: the agent tool stamps the one its thread's Project follows.
     */
    designSystem?: CanvasDesignSystem,
    /** A device the host's own person paired, which the journal names; absent, the person here. */
    deviceActor?: EventActor,
    /** The header and page setup the agent tool gave the document. */
    documentSetup?: CanvasDocumentSetup,
  ): CanvasCreateResult {
    return this.#open(requestInput, context, project, {
      ...(blocks === undefined ? {} : { blocks }),
      ...(authoredBy === undefined ? {} : { authoredBy }),
      ...(presentation === undefined ? {} : { presentation }),
      ...(designSystem === undefined ? {} : { designSystem }),
      ...(deviceActor === undefined ? {} : { deviceActor }),
      ...(documentSetup === undefined ? {} : { documentSetup }),
    });
  }

  /**
   * Open a Canvas holding an HTML page a person brought: a file or pasted
   * markup, as one `design` block. The import is the create a person could
   * make in the same window, with the same scope and authority checks first;
   * then the page is read and refused or reduced (`importCanvasHtmlPage`)
   * before anything is journaled. The Canvas's title is what the person typed
   * or the file's name, never the page's own `<title>`: a thread's Canvas list
   * hands titles to its agent without reading the Canvas, so outside text
   * stays inside the design, where reading it marks the reader. The Canvas
   * carries outside content from its first version.
   */
  importHtml(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    /** A device the host's own person paired, which the journal names; absent, the person here. */
    deviceActor?: EventActor,
  ): CanvasHtmlImportResult {
    let request: CanvasHtmlImportRequest;
    try {
      request = decodeCanvasHtmlImportRequest(requestInput);
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas import request is malformed.",
      };
    }
    const title = request.title ?? fileTitle(request.fileName) ?? "Imported page";
    const create = {
      schemaVersion: request.schemaVersion,
      kind: "canvas-create",
      requestId: request.requestId,
      intent: "blank",
      hostId: request.hostId,
      mode: request.mode,
      workspace: request.workspace,
      originThreadId: request.originThreadId,
      title,
      sourceManifest: [],
      requestedAuthority: request.requestedAuthority,
    };
    try {
      authorizeCanvasCreateRequest({ request: create, activeContext: context });
    } catch (error) {
      if (error instanceof CanvasCardsPolicyRejected) {
        return { kind: "denied", denialCode: error.denialCode, message: error.message };
      }
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas import request is malformed.",
      };
    }
    const page = importCanvasHtmlPage(request.html, { title });
    if (page.status === "refused") {
      return { kind: "refused", reason: page.reason, message: page.message };
    }
    const opened = this.#open(create, context, project, {
      blocks: [page.block],
      importedPage: true,
      ...(deviceActor === undefined ? {} : { deviceActor }),
    });
    if (opened.kind === "denied") return opened;
    return decodeCanvasHtmlImportResult({
      kind: "imported",
      receipt: opened.receipt,
      card: opened.card,
      frame: page.frame,
      dropped: page.dropped,
      ...(page.libraries.length === 0
        ? {}
        : { kitLibraries: page.libraries.map((library) => CANVAS_LIBRARY_KIT[library].name) }),
    });
  }

  /**
   * A Word document, Markdown file, or PowerPoint file a person brings into a
   * new Canvas. Checked as a create is before the file is read; the file is
   * read within its format's bounds, follows no reference, and loads nothing.
   * The title is what the person typed or the file's name, never the file's
   * own, and the Canvas carries outside content from its first version.
   */
  importDocument(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    /** A device the host's own person paired, which the journal names; absent, the person here. */
    deviceActor?: EventActor,
  ): CanvasDocumentImportResult {
    let request: CanvasDocumentImportRequest;
    try {
      request = decodeCanvasDocumentImportRequest(requestInput);
    } catch {
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas import request is malformed.",
      };
    }
    const title =
      request.title ?? fileTitle(request.fileName, DOCUMENT_FILE_EXTENSION) ?? "Imported document";
    const create = {
      schemaVersion: request.schemaVersion,
      kind: "canvas-create",
      requestId: request.requestId,
      intent: "blank",
      hostId: request.hostId,
      mode: request.mode,
      workspace: request.workspace,
      originThreadId: request.originThreadId,
      title,
      sourceManifest: [],
      requestedAuthority: request.requestedAuthority,
    };
    try {
      authorizeCanvasCreateRequest({ request: create, activeContext: context });
    } catch (error) {
      if (error instanceof CanvasCardsPolicyRejected) {
        return { kind: "denied", denialCode: error.denialCode, message: error.message };
      }
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas import request is malformed.",
      };
    }
    const read = readImportedDocument(request);
    if (!read.ok) return { kind: "refused", reason: read.reason, message: read.message };
    const imported = canvasImportBlocks(read.parts, read.found);
    if (imported.blocks.length === 0) {
      return { kind: "refused", reason: "empty", message: "This file holds nothing to import." };
    }
    const opened = this.#open(create, context, project, {
      blocks: imported.blocks,
      importedPage: true,
      ...(deviceActor === undefined ? {} : { deviceActor }),
    });
    if (opened.kind === "denied") return opened;
    return decodeCanvasDocumentImportResult({
      kind: "imported",
      receipt: opened.receipt,
      card: opened.card,
      leftOut: imported.leftOut,
    });
  }

  #open(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
    document: {
      readonly blocks?: ReadonlyArray<CanvasDefinition["blocks"][number]>;
      readonly authoredBy?: CanvasActor;
      readonly presentation?: CanvasPresentation;
      readonly designSystem?: CanvasDesignSystem;
      /** The blocks hold a page a person imported from outside Octant. */
      readonly importedPage?: true;
      readonly renderedText?: string;
      readonly visualTurnId?: string | null;
      /** The device the journal names for the create, when one asked. */
      readonly deviceActor?: EventActor;
      readonly documentSetup?: CanvasDocumentSetup;
    },
  ): CanvasCreateResult {
    const { blocks, authoredBy } = document;
    let { presentation, designSystem } = document;
    let request;
    try {
      request = authorizeCanvasCreateRequest({
        request: requestInput,
        activeContext: context,
      });
    } catch (error) {
      if (error instanceof CanvasCardsPolicyRejected) {
        return { kind: "denied", denialCode: error.denialCode, message: error.message };
      }
      return {
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas create request is malformed.",
      };
    }
    // A Chat Canvas with no Project belongs to its thread: the request names
    // no Project, the window has none active, and the thread is an active
    // Chat thread outside any Chat Project. Anything else needs its Project.
    const threadOwned = request.mode === "chat" && request.workspace.projectId === null;
    if (threadOwned) {
      if (
        project !== undefined ||
        context.projectId !== null ||
        this.#threadMayOwnCanvas?.(String(request.originThreadId)) !== true
      ) {
        return {
          kind: "denied",
          denialCode: "unavailable",
          message: "This Chat thread cannot hold a Canvas of its own.",
        };
      }
    } else if (
      project === undefined ||
      project.lifecycle !== "active" ||
      project.type !== request.mode
    ) {
      return {
        kind: "denied",
        denialCode: "unavailable",
        message: "The active Canvas Project is unavailable.",
      };
    }
    // A Canvas started from a recipe opens with the recipe's starter document.
    // The id is resolved against what this host offers now, so a renderer
    // cannot name a recipe from a skill that is no longer enabled. An author
    // who wrote blocks keeps them: the recipe was only their starting shape.
    let starter = blocks;
    // A quick start (a blank document, sheet, or presentation) is named by a
    // template id the host keeps for itself, and the host builds its blocks.
    const quickStart =
      request.intent === "template" && starter === undefined
        ? canvasQuickStart(String(request.templateId))
        : undefined;
    if (quickStart !== undefined) {
      starter = canvasQuickStartBlocks(quickStart.kind, request.title);
    } else if (request.intent === "template" && starter === undefined) {
      const recipe = this.#documentRecipes().find(
        (candidate) => String(candidate.id) === String(request.templateId),
      );
      if (recipe === undefined) {
        return {
          kind: "denied",
          denialCode: "invalid-template",
          message: "That recipe is not offered on this host.",
        };
      }
      starter = canvasRecipeStarterBlocks(recipe);
    }
    // A Canvas made from one of the person's templates opens with its blocks
    // and its look. The template is read on the host, never sent by the window.
    let fromMarkedTemplate = false;
    if (request.libraryTemplateId !== undefined && starter === undefined) {
      const template = this.#libraryTemplate?.(String(request.libraryTemplateId));
      if (template === undefined) {
        return {
          kind: "denied",
          denialCode: "invalid-template",
          message: "That template is no longer offered on this host.",
        };
      }
      starter = template.blocks;
      presentation ??= template.presentation;
      designSystem ??= template.designSystem;
      fromMarkedTemplate = template.outsideContent === true;
    }
    try {
      const canvasId = decodeCanvasId(this.#uuid());
      const versionId = decodeCanvasVersionId(this.#uuid());
      const admitted = admitCanvasCreate({
        request,
        receiptId: this.#uuid(),
        canvasId,
        versionId,
        now: this.#clock(),
      });
      const version = buildCreateVersion({
        request,
        admitted,
        canvasId,
        versionId,
        projectId: project === undefined ? null : (project.id as never),
        actor: authoredBy ?? this.#actor,
        providerInstanceId: this.#providerInstanceId,
        modelId: this.#modelId,
        createdAt: admitted.receipt.createdAt,
        ...(starter === undefined ? {} : { blocks: starter }),
        ...(presentation === undefined ? {} : { presentation }),
        ...(designSystem === undefined ? {} : { designSystem }),
        ...(document.documentSetup === undefined ? {} : { document: document.documentSetup }),
      });
      this.#eventStore.appendCreate({
        canvasId,
        version,
        occurredAt: admitted.receipt.createdAt,
        ...(document.importedPage === true ? { importedPage: true } : {}),
        ...(document.renderedText === undefined ? {} : { renderedText: document.renderedText }),
        visualTurnId: document.visualTurnId,
        ...(fromMarkedTemplate ? { fromMarkedTemplate: true as const } : {}),
        ...(document.deviceActor === undefined ? {} : { actor: document.deviceActor }),
      });
      this.#projection.applyCreated({ canvasId, version, visualTurnId: document.visualTurnId });
      // A created Canvas is a committed version like any other, and since an
      // author can write its document at creation it is no longer reliably
      // empty. Announcing only revisions would leave a first draft with no
      // file until someone happened to edit it.
      this.#announceVersion(version);
      this.#notifyLocalVersionCommitted(version);
      const card = projectThreadReferenceCardFromVersion({
        version,
        cardId: version.versionId,
        authority: admitted.receipt.effectiveAuthority,
        workspace: request.workspace,
        visualTurnId: document.visualTurnId,
      });
      return decodeCanvasCreateResult({
        kind: "accepted",
        receipt: admitted.receipt,
        card,
      });
    } catch (error) {
      if (error instanceof CanvasCardsPolicyRejected) {
        return { kind: "denied", denialCode: error.denialCode, message: error.message };
      }
      if (error instanceof CanvasEventStoreError) {
        return { kind: "denied", denialCode: "unavailable", message: error.message };
      }
      throw error;
    }
  }

  /**
   * Reauthorize and replay an approved refresh recipe. A partial outcome never
   * appends a version, preserving the last complete Canvas for recovery.
   */
  async refresh(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): Promise<CanvasRefreshResult> {
    let requestId: string | undefined;
    try {
      requestId = String(decodeCanvasRefreshRequest(requestInput).requestId);
    } catch {
      // The internal decoder returns the canonical malformed-request result.
    }
    if (requestId !== undefined) {
      const existing = this.#refreshInFlight.get(requestId);
      if (existing !== undefined) {
        const decoded = decodeCanvasRefreshRequest(requestInput);
        const identity = this.#refreshInFlightIdentity.get(requestId);
        if (
          identity?.canvasId !== String(decoded.canvasId) ||
          identity.recipeId !== String(decoded.recipe.recipeId)
        ) {
          return decodeCanvasRefreshResult({
            kind: "denied",
            denialCode: "unauthorized",
            message: "Refresh identity does not match the active operation.",
          });
        }
        return existing;
      }
      const decoded = decodeCanvasRefreshRequest(requestInput);
      this.#refreshInFlightIdentity.set(requestId, {
        canvasId: String(decoded.canvasId),
        recipeId: String(decoded.recipe.recipeId),
      });
    }
    const operation = this.#refreshInternal(requestInput, context, project);
    if (requestId === undefined) return operation;
    this.#refreshInFlight.set(requestId, operation);
    try {
      return await operation;
    } finally {
      if (this.#refreshInFlight.get(requestId) === operation)
        this.#refreshInFlight.delete(requestId);
      this.#refreshInFlightIdentity.delete(requestId);
      this.#refreshOperations.delete(requestId);
    }
  }

  async #refreshInternal(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): Promise<CanvasRefreshResult> {
    let acceptedContribution:
      | import("@octant/contracts/canvas-skill").CanvasSkillContribution
      | undefined;
    let decoded: CanvasRefreshRequest;
    try {
      decoded = decodeCanvasRefreshRequest(requestInput);
    } catch {
      return decodeCanvasRefreshResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas refresh request is malformed.",
      });
    }
    const cached = this.#refreshResults.get(String(decoded.requestId));
    if (cached !== undefined) {
      if (
        cached.kind === "accepted" &&
        (String(cached.receipt.canvasId) !== String(decoded.canvasId) ||
          String(cached.receipt.recipeId) !== String(decoded.recipe.recipeId))
      ) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "unauthorized",
          message: "Refresh identity does not match the recorded operation.",
        });
      }
      return cached;
    }
    const canvasId = decodeCanvasId(decoded.canvasId);
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return decodeCanvasRefreshResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "Canvas is unavailable. Reopen it from the Project.",
      });
    }
    if (project === undefined || project.lifecycle !== "active") {
      return decodeCanvasRefreshResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "The active Canvas Project is unavailable.",
      });
    }
    if (!this.#authorize(entry, context, project)) {
      return decodeCanvasRefreshResult({
        kind: "denied",
        denialCode: "unauthorized",
        message: "Canvas refresh is not authorized in this workspace.",
      });
    }
    try {
      const serverWorkspace = this.#resolveWorkspace?.(entry.currentVersion.definition.provenance);
      if (this.#resolveWorkspace !== undefined && serverWorkspace === undefined) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "scope-mismatch",
          message: "The active server workspace scope is unavailable.",
        });
      }
      if (
        decoded.recipe.skill !== undefined &&
        (this.#skillAuthorized === undefined ||
          !this.#skillAuthorized(decoded.recipe.skill, decoded))
      ) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "unauthorized",
          message: "The selected refresh skill is no longer authorized.",
        });
      }
      // Resolve the skill's trusted layout/presentation contribution. Only a
      // trusted, enabled, effective skill contributes; a contribution never
      // widens authority beyond the reauthorized sources, so an unsupported
      // source or an untrusted skill fails the refresh closed here.
      if (decoded.recipe.skill !== undefined && this.#resolveSkillContribution !== undefined) {
        const contribution = this.#resolveSkillContribution(
          decoded.recipe.skill,
          decoded,
          entry.currentVersion.definition,
        );
        if (contribution !== undefined && contribution.kind === "denied") {
          return decodeCanvasRefreshResult({
            kind: "denied",
            denialCode:
              contribution.denialCode === "unsupported-source" ? "incompatible" : "unauthorized",
            message: contribution.message,
          });
        }
        // Retain the authorized contribution so the accepted receipt can carry
        // auditable provenance. It stays presentation metadata: the refresh was
        // already authorized above, and echoing it grants nothing.
        if (contribution !== undefined && contribution.kind === "admitted") {
          acceptedContribution = contribution.contribution;
        }
      }
      const request = validateCanvasRefreshRequest({
        request: decoded,
        current: entry.currentVersion,
        context: {
          ...context,
          ...(serverWorkspace === undefined ? {} : { workspace: serverWorkspace }),
        },
      });
      if (
        request.recipe.parameters.some(
          (parameter) =>
            this.#parameterAuthorized === undefined ||
            !this.#parameterAuthorized(parameter, request, entry.currentVersion.definition),
        )
      ) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "unauthorized",
          message: "Canvas refresh parameter is not an authorized server-owned reference.",
        });
      }
      const currentSources = new Map(
        entry.currentVersion.definition.sourceManifest.map((source) => [
          String(source.sourceId),
          source,
        ]),
      );
      const manifestValid = request.recipe.sourceManifest.every((source) => {
        const canonical = currentSources.get(String(source.sourceId));
        return (
          canonical !== undefined &&
          sameCanvasSource(source, canonical) &&
          canonical.hostId === entry.currentVersion.definition.provenance.hostId &&
          String(canonical.projectId) ===
            String(entry.currentVersion.definition.provenance.projectId)
        );
      });
      this.#refreshOperations.set(String(request.requestId), {
        canvasId: String(request.canvasId),
        recipeId: String(request.recipe.recipeId),
        recipe: request.recipe,
      });
      const sources: CanvasRefreshSourceResult[] = [];
      let refreshedDefinition: CanvasDefinition | undefined;
      const requestedSourceIds = new Set<string>();
      for (const source of request.recipe.sourceManifest) {
        // Give the cancellation route a macrotask boundary between sources;
        // synchronous resolvers must not monopolize the event loop.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        const currentSource = currentSources.get(String(source.sourceId));
        requestedSourceIds.add(String(source.sourceId));
        if (!manifestValid) {
          sources.push({
            sourceId: source.sourceId,
            status: currentSource === undefined ? "missing" : "unauthorized",
            message: "The complete refresh manifest is not authorized for this Canvas.",
          });
          continue;
        }
        if (currentSource === undefined) {
          sources.push({
            sourceId: source.sourceId,
            status: "missing",
            message: "Source is no longer part of this Canvas.",
          });
          continue;
        }
        if (!sameCanvasSource(source, currentSource)) {
          sources.push({
            sourceId: source.sourceId,
            status: "unauthorized",
            message: "Source manifest entry does not match the canonical Canvas source.",
          });
          continue;
        }
        if (
          currentSource.hostId !== entry.currentVersion.definition.provenance.hostId ||
          String(currentSource.projectId) !==
            String(entry.currentVersion.definition.provenance.projectId)
        ) {
          sources.push({
            sourceId: source.sourceId,
            status: "unauthorized",
            message: "Source is no longer authorized for this Canvas Project.",
          });
          continue;
        }
        if (this.#isRefreshCancelled(request.requestId)) {
          sources.push({
            sourceId: source.sourceId,
            status: "interrupted",
            message: "Refresh cancelled before source reauthorization completed.",
          });
          break;
        }
        try {
          const result = await this.#refreshSource(
            currentSource,
            request,
            entry.currentVersion.definition,
            () => this.#isRefreshCancelled(request.requestId),
          );
          if (String(result.sourceId) !== String(currentSource.sourceId)) {
            sources.push({
              sourceId: source.sourceId,
              status: "failed",
              message: "Source refresh identity changed; the prior Canvas remains available.",
            });
            continue;
          }
          if (result.status === "ready" && result.refreshedDefinition !== undefined) {
            if (
              refreshedDefinition !== undefined &&
              JSON.stringify(refreshedDefinition) !== JSON.stringify(result.refreshedDefinition)
            ) {
              sources.push({
                sourceId: source.sourceId,
                status: "failed",
                message: "Sources produced conflicting Canvas definitions.",
              });
              continue;
            }
            refreshedDefinition = result.refreshedDefinition;
          }
          if (result.status === "ready" && result.refreshedDefinition === undefined) {
            sources.push({
              sourceId: source.sourceId,
              status: "failed",
              message: "Source refresh did not provide a regenerated Canvas definition.",
            });
            continue;
          }
          sources.push({
            sourceId: result.sourceId,
            status: result.status,
            ...(result.message === undefined ? {} : { message: result.message }),
            ...(result.observedVersion === undefined
              ? {}
              : { observedVersion: result.observedVersion }),
          });
        } catch {
          sources.push({
            sourceId: source.sourceId,
            status: "failed",
            message: "Source refresh failed; the prior Canvas remains available.",
          });
        }
      }
      for (const currentSource of currentSources.values()) {
        if (!requestedSourceIds.has(String(currentSource.sourceId))) {
          sources.push({
            sourceId: currentSource.sourceId,
            status: "missing",
            message: "The approved refresh recipe omitted a canonical Canvas source.",
          });
        }
      }
      if (
        this.#isRefreshCancelled(request.requestId) &&
        !sources.some((source) => source.status === "interrupted")
      ) {
        sources.push({
          sourceId:
            request.recipe.sourceManifest[Math.max(0, sources.length - 1)]?.sourceId ??
            request.recipe.sourceManifest[0]?.sourceId ??
            ("00000000-0000-4000-8000-000000000000" as never),
          status: "interrupted",
          message: "Refresh cancelled before all sources completed.",
        });
      }
      const outcome = classifyCanvasRefreshOutcome(sources);
      if (outcome === "ready") {
        const next = buildCanvasRefreshVersion({
          canvasId,
          current: entry.currentVersion,
          nextVersionId: decodeCanvasVersionId(this.#uuid()),
          request,
          sources,
          ...(refreshedDefinition === undefined ? {} : { refreshedDefinition }),
          actor: this.#actor,
          createdAt: this.#clock(),
        });
        const receipt = decodeCanvasRefreshResult({
          kind: "accepted",
          ...(acceptedContribution === undefined ? {} : { contribution: acceptedContribution }),
          receipt: {
            schemaVersion: 1,
            kind: "canvas-refresh-receipt",
            requestId: request.requestId,
            recipeId: request.recipe.recipeId,
            recipe: request.recipe,
            canvasId,
            versionId: next.versionId,
            sequence: next.sequence,
            outcome,
            sources,
            completedAt: next.createdAt,
          },
        });
        if (receipt.kind !== "accepted")
          throw new Error("Canvas refresh receipt construction failed.");
        this.#eventStore.appendVersion({
          canvasId,
          current: entry.currentVersion,
          next,
          occurredAt: next.createdAt,
          refreshReceipt: receipt.receipt,
        });
        this.#projection.applyVersionAppended({ canvasId, version: next });
        // Refresh does not announce to mirror/replica, so Project image
        // digests are recorded separately for the refreshed version.
        this.#notifyLocalVersionCommitted(next);
        this.#rememberRefreshResult(receipt);
        return receipt;
      }
      const receipt = decodeCanvasRefreshResult({
        kind: "accepted",
        ...(acceptedContribution === undefined ? {} : { contribution: acceptedContribution }),
        receipt: {
          schemaVersion: 1,
          kind: "canvas-refresh-receipt",
          requestId: request.requestId,
          recipeId: request.recipe.recipeId,
          recipe: request.recipe,
          canvasId,
          outcome,
          sources,
          completedAt: this.#clock(),
          recoveryReason:
            outcome === "cancelled"
              ? "Refresh interrupted; retry the approved recipe when the source is available."
              : "The prior complete Canvas version remains available.",
        },
      });
      if (outcome === "cancelled") {
        const cancelled = this.#refreshResults.get(String(request.requestId));
        if (cancelled !== undefined) return cancelled;
      }
      this.#persistRefreshResult(receipt);
      return receipt;
    } catch (error) {
      if (error instanceof CanvasRefreshPolicyRejected) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: error.denialCode,
          message: error.message,
        });
      }
      if (isUnreadableMark(error)) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "unavailable",
          message: UNREADABLE_MARK_MESSAGE,
        });
      }
      if (error instanceof CanvasEventStoreError && error.category === "invalid") {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "stale-version",
          message: "Canvas refresh raced with another version; retry the approved recipe.",
        });
      }
      throw error;
    }
  }

  async cancelRefresh(requestInput: unknown): Promise<CanvasRefreshResult> {
    let request: CanvasRefreshCancelRequest;
    try {
      request = decodeCanvasRefreshCancelRequest(requestInput);
    } catch {
      return decodeCanvasRefreshResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas refresh cancellation is malformed.",
      });
    }
    const existing = this.#refreshResults.get(String(request.requestId));
    if (existing !== undefined) {
      if (
        existing.kind === "accepted" &&
        (String(existing.receipt.canvasId) !== String(request.canvasId) ||
          String(existing.receipt.recipeId) !== String(request.recipeId))
      ) {
        return decodeCanvasRefreshResult({
          kind: "denied",
          denialCode: "unauthorized",
          message: "Cancellation identity does not match the recorded refresh.",
        });
      }
      return existing;
    }
    const operation = this.#refreshOperations.get(String(request.requestId));
    if (
      operation === undefined ||
      operation.canvasId !== String(request.canvasId) ||
      operation.recipeId !== String(request.recipeId)
    ) {
      return decodeCanvasRefreshResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "The refresh operation is unavailable or does not match this Canvas.",
      });
    }
    const cancelled = decodeCanvasRefreshResult({
      kind: "accepted",
      receipt: {
        schemaVersion: 1,
        kind: "canvas-refresh-receipt",
        requestId: request.requestId,
        recipeId: request.recipeId,
        recipe: operation.recipe,
        canvasId: request.canvasId,
        outcome: "cancelled",
        sources: [],
        completedAt: this.#clock(),
        recoveryReason: "Refresh cancelled before source reauthorization began.",
      },
    });
    this.#persistRefreshResult(cancelled);
    return cancelled;
  }

  #isRefreshCancelled(requestId: CanvasRefreshRequest["requestId"]): boolean {
    const cached = this.#refreshResults.get(String(requestId));
    return cached?.kind === "accepted" && cached.receipt.outcome === "cancelled";
  }

  #rememberRefreshResult(result: CanvasRefreshResult): void {
    if (result.kind === "accepted") {
      this.#refreshResults.set(String(result.receipt.requestId), result);
    }
  }

  #persistRefreshResult(result: CanvasRefreshResult): void {
    if (result.kind === "accepted") {
      const appendRefreshReceipt = (
        this.#eventStore as unknown as {
          appendRefreshReceipt?: CanvasEventStore["appendRefreshReceipt"];
        }
      ).appendRefreshReceipt;
      if (appendRefreshReceipt === undefined) {
        throw new CanvasEventStoreError(
          "invalid",
          "Canvas refresh receipt persistence is unavailable.",
        );
      }
      appendRefreshReceipt.call(this.#eventStore, {
        receipt: result.receipt,
        occurredAt: result.receipt.completedAt,
      });
    }
    this.#rememberRefreshResult(result);
  }

  /**
   * Reauthorize and execute an admitted Canvas action (D2). A duplicate
   * requestId replays the recorded receipt idempotently; a mismatched identity
   * for a reused requestId fails closed. Read commands complete; mutating
   * commands are approval-gated and handed off honestly. Every terminal outcome
   * is journaled as an auditable receipt.
   */
  async executeAction(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): Promise<CanvasActionResult> {
    let requestId: string | undefined;
    try {
      requestId = String(decodeCanvasActionRequest(requestInput).requestId);
    } catch {
      // The internal decoder returns the canonical malformed-request result.
    }
    if (requestId !== undefined) {
      const existing = this.#actionInFlight.get(requestId);
      if (existing !== undefined) {
        const decoded = decodeCanvasActionRequest(requestInput);
        const identity = this.#actionInFlightIdentity.get(requestId);
        if (
          identity?.canvasId !== String(decoded.canvasId) ||
          identity.blockId !== String(decoded.block.blockId)
        ) {
          return decodeCanvasActionResult({
            kind: "denied",
            denialCode: "unauthorized",
            message: "Action identity does not match the active operation.",
          });
        }
        return existing;
      }
      const decoded = decodeCanvasActionRequest(requestInput);
      this.#actionInFlightIdentity.set(requestId, {
        canvasId: String(decoded.canvasId),
        blockId: String(decoded.block.blockId),
      });
    }
    const operation = this.#executeActionInternal(requestInput, context, project);
    if (requestId === undefined) return operation;
    this.#actionInFlight.set(requestId, operation);
    try {
      return await operation;
    } finally {
      if (this.#actionInFlight.get(requestId) === operation) this.#actionInFlight.delete(requestId);
      this.#actionInFlightIdentity.delete(requestId);
      this.#actionOperations.delete(requestId);
    }
  }

  async #executeActionInternal(
    requestInput: unknown,
    context: CanvasAuthorizationContext,
    project: CanvasProjectRecord | undefined,
  ): Promise<CanvasActionResult> {
    let decoded: CanvasActionRequest;
    try {
      decoded = decodeCanvasActionRequest(requestInput);
    } catch {
      return decodeCanvasActionResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas action request is malformed.",
      });
    }
    const cached = this.#actionResults.get(String(decoded.requestId));
    if (cached !== undefined) {
      if (
        cached.kind === "accepted" &&
        (String(cached.receipt.canvasId) !== String(decoded.canvasId) ||
          String(cached.receipt.blockId) !== String(decoded.block.blockId))
      ) {
        return decodeCanvasActionResult({
          kind: "denied",
          denialCode: "unauthorized",
          message: "Action identity does not match the recorded operation.",
        });
      }
      return cached;
    }
    const canvasId = decodeCanvasId(decoded.canvasId);
    const entry = this.#projection.getById(canvasId);
    if (entry === undefined) {
      return decodeCanvasActionResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "Canvas is unavailable. Reopen it from the Project.",
      });
    }
    if (project === undefined || project.lifecycle !== "active") {
      return decodeCanvasActionResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "The active Canvas Project is unavailable.",
      });
    }
    if (!this.#authorize(entry, context, project)) {
      return decodeCanvasActionResult({
        kind: "denied",
        denialCode: "unauthorized",
        message: "Canvas action is not authorized in this workspace.",
      });
    }
    try {
      // Actions dispatch side effects, so they are held to the same
      // server-owned scope as a refresh: a host that cannot resolve the
      // Canvas's workspace denies rather than accepting the client's word.
      const serverWorkspace = this.#resolveWorkspace?.(entry.currentVersion.definition.provenance);
      if (this.#resolveWorkspace !== undefined && serverWorkspace === undefined) {
        return decodeCanvasActionResult({
          kind: "denied",
          denialCode: "scope-mismatch",
          message: "The active server workspace scope is unavailable.",
        });
      }
      const request = authorizeCanvasAction({
        request: decoded,
        current: entry.currentVersion,
        context: {
          ...context,
          ...(serverWorkspace === undefined ? {} : { workspace: serverWorkspace }),
        },
      });
      const capability = reportCanvasActionCapability(request);
      // Capability revocation reauth just before dispatch.
      const reauth = this.#reauthorizeCommand?.(request, capability);
      if (reauth !== undefined && !reauth.ok) {
        return decodeCanvasActionResult({
          kind: "denied",
          denialCode: reauth.code,
          message: reauth.message,
        });
      }
      evaluateCanvasActionApproval(capability, request.approval);
      this.#actionOperations.set(String(request.requestId), {
        canvasId: String(request.canvasId),
        blockId: String(request.block.blockId),
        capability,
      });
      // Give a concurrent cancellation a boundary to interrupt an in-flight
      // action before any side effect is dispatched.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const cancelledBefore = this.#cancelledActionResult(request.requestId);
      if (cancelledBefore !== undefined) return cancelledBefore;
      let execution: CanvasActionExecutionOutcome;
      try {
        execution = await this.#executeCommand(
          request,
          capability,
          entry.currentVersion.definition,
          () => this.#isActionCancelled(request.requestId),
        );
      } catch {
        execution = {
          outcome: "failed",
          message: "Canvas action failed to execute; no side effect was recorded.",
        };
      }
      const cancelledAfter = this.#cancelledActionResult(request.requestId);
      if (cancelledAfter !== undefined) return cancelledAfter;
      const receipt = decodeCanvasActionResult({
        kind: "accepted",
        receipt: {
          schemaVersion: 1,
          kind: "canvas-action-receipt",
          requestId: request.requestId,
          canvasId,
          blockId: request.block.blockId,
          capability,
          outcome: execution.outcome,
          ...(execution.outcome === "failed" ? {} : { report: execution.report }),
          completedAt: this.#clock(),
          ...(execution.outcome === "failed" && execution.message !== undefined
            ? { recoveryReason: execution.message }
            : {}),
        },
      });
      this.#persistActionResult(receipt);
      return receipt;
    } catch (error) {
      if (error instanceof CanvasActionPolicyRejected) {
        return decodeCanvasActionResult({
          kind: "denied",
          denialCode: error.denialCode,
          message: error.message,
        });
      }
      throw error;
    }
  }

  /**
   * Cancel an in-flight or not-yet-dispatched action. A cancellation must name
   * the same Canvas and action block as the recorded operation; a completed
   * action replays its terminal receipt idempotently.
   */
  async cancelAction(requestInput: unknown): Promise<CanvasActionResult> {
    let request: CanvasActionCancelRequest;
    try {
      request = decodeCanvasActionCancelRequest(requestInput);
    } catch {
      return decodeCanvasActionResult({
        kind: "denied",
        denialCode: "malformed-request",
        message: "Canvas action cancellation is malformed.",
      });
    }
    const existing = this.#actionResults.get(String(request.requestId));
    if (existing !== undefined) {
      if (
        existing.kind === "accepted" &&
        (String(existing.receipt.canvasId) !== String(request.canvasId) ||
          String(existing.receipt.blockId) !== String(request.blockId))
      ) {
        return decodeCanvasActionResult({
          kind: "denied",
          denialCode: "unauthorized",
          message: "Cancellation identity does not match the recorded action.",
        });
      }
      return existing;
    }
    const operation = this.#actionOperations.get(String(request.requestId));
    if (
      operation === undefined ||
      !sameCanvasActionIdentity(
        { canvasId: operation.canvasId, blockId: operation.blockId },
        { canvasId: String(request.canvasId), blockId: String(request.blockId) },
      )
    ) {
      return decodeCanvasActionResult({
        kind: "denied",
        denialCode: "unavailable",
        message: "The action operation is unavailable or does not match this Canvas.",
      });
    }
    const cancelled = decodeCanvasActionResult({
      kind: "accepted",
      receipt: {
        schemaVersion: 1,
        kind: "canvas-action-receipt",
        requestId: request.requestId,
        canvasId: request.canvasId,
        blockId: request.blockId,
        capability: operation.capability,
        outcome: "cancelled",
        completedAt: this.#clock(),
        recoveryReason: "Canvas action cancelled before it completed.",
      },
    });
    this.#persistActionResult(cancelled);
    return cancelled;
  }

  #isActionCancelled(requestId: CanvasActionRequest["requestId"]): boolean {
    const cached = this.#actionResults.get(String(requestId));
    return cached?.kind === "accepted" && cached.receipt.outcome === "cancelled";
  }

  #cancelledActionResult(
    requestId: CanvasActionRequest["requestId"],
  ): CanvasActionResult | undefined {
    const cached = this.#actionResults.get(String(requestId));
    return cached?.kind === "accepted" && cached.receipt.outcome === "cancelled"
      ? cached
      : undefined;
  }

  #rememberActionResult(result: CanvasActionResult): void {
    if (result.kind === "accepted") {
      this.#actionResults.set(String(result.receipt.requestId), result);
    }
  }

  #persistActionResult(result: CanvasActionResult): void {
    if (result.kind === "accepted") {
      const appendActionReceipt = (
        this.#eventStore as unknown as {
          appendActionReceipt?: CanvasEventStore["appendActionReceipt"];
        }
      ).appendActionReceipt;
      if (appendActionReceipt === undefined) {
        throw new CanvasEventStoreError(
          "invalid",
          "Canvas action receipt persistence is unavailable.",
        );
      }
      appendActionReceipt.call(this.#eventStore, {
        receipt: result.receipt,
        occurredAt: result.receipt.completedAt,
      });
    }
    this.#rememberActionResult(result);
  }

  /**
   * The Canvases a thread shows. A Chat thread also shows the Canvases it
   * owned before it was moved into a Chat Project: they stay the thread's,
   * never the Project's, and a thread that moved would otherwise lose sight
   * of them.
   */
  threadReferenceCards(input: {
    readonly mode: "chat" | "work" | "code";
    readonly threadId: string;
    readonly projectId: string | null;
  }): ReadonlyArray<CanvasThreadReferenceCard> {
    const owned = this.#projection.byThread({
      mode: input.mode,
      threadId: input.threadId,
      projectId: input.projectId as never,
    });
    const threadOwned =
      input.mode === "chat" && input.projectId !== null
        ? this.#projection.byThread({ mode: "chat", threadId: input.threadId, projectId: null })
        : [];
    // Resolve the journaled owner's checkout once for the thread, as get() does
    // for a document. Older cards remain readable when the checkout is unavailable.
    const provenance = owned[0]?.currentVersion.definition.provenance;
    const workspace =
      provenance?.mode === "code" ? this.#resolveWorkspace?.(provenance) : undefined;
    return [...threadOwned, ...owned]
      .sort((left, right) =>
        left.updatedAt < right.updatedAt ? -1 : left.updatedAt > right.updatedAt ? 1 : 0,
      )
      .map((entry) =>
        projectThreadReferenceCardFromVersion({
          version: entry.currentVersion,
          cardId: entry.currentVersion.versionId,
          visualTurnId: entry.visualTurnId,
          ...(workspace?.kind === "code-worktree" &&
          workspace.verified &&
          workspace.projectId === entry.currentVersion.definition.provenance.projectId
            ? { workspace }
            : {}),
          ...(entry.versions[0] === undefined
            ? {}
            : { canvasCreatedAt: entry.versions[0].createdAt }),
          authority: {
            filesystem: false,
            shell: false,
            git: false,
            network: false,
            tools: true,
            subagents: false,
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
          },
        }),
      );
  }
}

function sameCanvasSource(
  left: import("@octant/contracts").CanvasSourceManifestEntry,
  right: import("@octant/contracts").CanvasSourceManifestEntry,
): boolean {
  return (
    String(left.sourceId) === String(right.sourceId) &&
    left.kind === right.kind &&
    left.hostId === right.hostId &&
    String(left.projectId) === String(right.projectId) &&
    left.opaqueRef === right.opaqueRef &&
    // sourceVersion is a mutable observation, not part of source identity.
    left.displayName === right.displayName
  );
}

/** A file's name without its folder or HTML extension, as a Canvas title. */
function fileTitle(fileName: string | undefined, extension = /\.html?$/i): string | undefined {
  if (fileName === undefined) return undefined;
  const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  const stem = base.replace(extension, "").trim();
  return stem.length === 0 ? undefined : stem;
}

const DOCUMENT_FILE_EXTENSION = /\.(?:md|markdown|docx|pptx)$/i;

/** A deflate stream inflated on the host, stopping at the reader's bound. */
const inflateImportedPart: OoxmlInflateRaw = (compressed, maxOutputLength) => {
  try {
    return { ok: true, bytes: new Uint8Array(inflateRawSync(compressed, { maxOutputLength })) };
  } catch (error) {
    return {
      ok: false,
      // Past `maxOutputLength` node raises a RangeError; a broken stream, a zlib error.
      reason: error instanceof RangeError ? "too-large" : "unreadable",
    };
  }
};

/** Office files travel as base64; anything else in the text is not one. */
function base64Bytes(content: string): Uint8Array | undefined {
  const compact = content.replace(/\s+/g, "");
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) return undefined;
  return new Uint8Array(Buffer.from(compact, "base64"));
}

type ReadImportedDocument =
  | ReturnType<typeof readCanvasWordImport>
  | ReturnType<typeof readCanvasMarkdownImport>;

function readImportedDocument(request: CanvasDocumentImportRequest): ReadImportedDocument {
  if (request.format === "markdown") return readCanvasMarkdownImport(request.content);
  const bytes = base64Bytes(request.content);
  const label = request.format === "word" ? "Word document" : "PowerPoint file";
  if (bytes === undefined) {
    return { ok: false, reason: "unreadable", message: `This ${label} could not be read.` };
  }
  return request.format === "word"
    ? readCanvasWordImport(bytes, inflateImportedPart)
    : readCanvasPowerPointImport(bytes, inflateImportedPart);
}

/**
 * The board policy shares one rejection vocabulary between comments and
 * layout; a layout revision can only raise the layout half, so a comment code
 * arriving here is a policy bug reported as a malformed request rather than a
 * code the renderer has no wording for.
 */
function isUnreadableMark(error: unknown): boolean {
  return error instanceof CanvasEventStoreError && error.category === "unreadable-mark";
}

function layoutDenialCode(code: CanvasBoardRejectionCode): CanvasBoardDenialCode {
  switch (code) {
    case "malformed-request":
    case "stale-version":
    case "unauthorized":
    case "oversized-payload":
    case "not-a-diagram":
    case "unknown-node":
    case "missing-position":
    case "not-a-plan":
    case "unknown-task":
    case "nothing-to-present":
      return code;
    case "comment-budget-exceeded":
    case "unknown-comment":
    case "duplicate-comment":
    case "duplicate-reply":
    case "reply-budget-exceeded":
    case "unknown-reply-target":
      return "malformed-request";
  }
}
