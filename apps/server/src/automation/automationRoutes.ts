import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  type ClientPrincipal,
} from "../clientPrincipal";
import { randomUUID } from "node:crypto";
import {
  AUTOMATION_THREAD_FINISHED_READS_FLAG,
  AUTOMATION_WEBHOOK_DELIVERY_SHOWN_BYTES,
  AUTOMATION_WEBHOOK_ENDPOINT_FILTER,
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  AutomationEventSourceChoices,
  decodeAutomationWebhookDeliveryQueryResponse,
  type AutomationEventSourceChoice,
  decodeAutomationCommandResult,
  decodeAutomationCommand,
  decodeAutomationFinishWaitId,
  decodeAutomationFinishWaitSpec,
  decodeAutomationFinishWaitTargetsResponse,
  decodeAutomationFollowUpRequest,
  decodeAutomationThreadFinishedTrigger,
  decodeAutomationThreadRoutineRequest,
  decodeAutomationScheduledTrigger,
  decodeRoutineProposalDecision,
  decodeRoutineProposalId,
  decodeRoutineProposalDecisionResult,
  decodeRoutineProposalList,
  decodeAutomationId,
  decodeAutomationRunId,
  decodeAutomationQueryResponse,
  decodeProjectId,
  decodeWindowId,
  isAutomationThreadRun,
  MAX_AUTOMATION_HISTORY_ENTRIES,
  MAX_AUTOMATION_QUERY_CURSOR_LENGTH,
  MAX_AUTOMATION_QUERY_LIMIT,
  type AutomationCommand,
  type AutomationDefinitionDraft,
  type AutomationCommandFailure,
  type AutomationCommandResult,
  type AutomationDefinition,
  type AutomationThreadDefinition,
  type FolderThreadAccess,
  type AutomationFinishWaitRemoteMember,
  type AutomationFinishWaitTargetCandidate,
  type AutomationId,
  type AutomationTrigger,
  type AutomationMode,
  type AutomationRun,
  type AutomationRunLevel,
  type AutomationThreadId,
  type HostId,
  type ProjectId,
  type RoutineChangeRequest,
  type RoutineFinishWaitProposal,
  type RoutineProposal,
  type UtcTimestamp,
} from "@octant/contracts";
import { Schema } from "effect";
import type { WindowId } from "@octant/contracts";
import type { AutomationEventSourcePreparation } from "./automationEventSources";
import { automationDispatchPromptText, automationRunEventSource } from "./automationFileContext";
import { checkpointWithoutPendingData, runWithoutEventData } from "./automationEventSourceState";
import { cutUtf8 } from "../hub/webhookBodyFiles";
import {
  AUTOMATION_THREAD_FOLDER_UNREACHABLE,
  defaultThreadFinishWaitExpiry,
  resolveNextAutomationOccurrence,
  routineRunLevels,
  triggerWithoutWebhookEndpoint,
  type AutomationFollowUpThreadFacts,
  type ThreadFinishTargetFacts,
  type WebhookLeftOutReason,
} from "@octant/domain";
import { ClientPrincipalError, WINDOW_CAPABILITY_HEADER } from "../clientPrincipal";
import { resolvePrincipalRouteContext, type PrincipalRouteContext } from "../principalRouteContext";
import type { ProjectService } from "../projectService";
import { isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import {
  workflowBindingMutationRefusal,
  type AutomationCommandService,
  type AutomationThreadTarget,
} from "./automationCommandService";
import type { AutomationProjection } from "./automationProjection";
import type { RoutineProposalService } from "./routineProposalService";
import {
  webhookDeliveryResults,
  webhookRunResult,
  type WebhookDeliveryRow,
} from "./webhookDeliveryResults";
import { webhookRoutineSaveRefusal } from "./webhookRoutineInputs";
import type { ThreadRoutineDraftInput, ThreadRoutineDraftResult } from "./threadRoutineDraft";
import type {
  AutomationFileSourcePreparation,
  AutomationFileSourceRearmPreparation,
} from "./automationFileSourceAuthority";
import { AutomationFileSourceReviewError } from "./automationFileSources";
import type {
  RemoteFinishWaitTargetRead,
  VerifiedRemoteFinishWaitTarget,
} from "./automationThreadFinishRemote";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 1_048_576;
const DEFAULT_PAGE_LIMIT = 50;
const DETAIL_RUNS_LIMIT = 50;

export interface AutomationRouteDependencies {
  readonly eventSourceChoices?: () => Promise<ReadonlyArray<AutomationEventSourceChoice>>;
  /** This computer's log of a webhook endpoint's latest deliveries and the requests it kept. */
  readonly webhookDeliveries?: {
    readonly log: (endpointId: string) => ReadonlyArray<WebhookDeliveryRow>;
    /** Why a routine's rules left out these events of its endpoint; one it cannot tell is absent. */
    readonly leftOutReasons: (input: {
      readonly endpointId: string;
      readonly filters: Readonly<Record<string, string>>;
      readonly events: ReadonlyArray<{ readonly id: string; readonly at: number }>;
    }) => Promise<ReadonlyMap<string, WebhookLeftOutReason>>;
    readonly detail: (
      endpointId: string,
      deliveryId: string,
    ) =>
      | {
          readonly eventId: string;
          readonly request: {
            readonly method?: string;
            readonly contentType?: string;
            readonly headers: Readonly<Record<string, string>>;
            readonly query: Readonly<Record<string, string>>;
            readonly body?: string;
            readonly bodyCut: boolean;
          };
        }
      | undefined;
  };
  readonly prepareEventSource?: (input: {
    readonly command: Extract<
      AutomationCommand,
      { readonly kind: "create-automation" | "update-automation" }
    >;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<AutomationEventSourcePreparation | undefined>;
  readonly projection: AutomationProjection;
  readonly commands: Pick<AutomationCommandService, "execute">;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly projects: Pick<ProjectService, "bootstrap">;
  /**
   * The checkout and folder Projects on the person's registered servers. They are a
   * catalog of their own, so the local bootstrap never lists them, and a
   * routine there is reached only by the host's own person, who reads that catalog.
   */
  readonly serverProjects?: () => ReadonlyArray<{
    readonly id: string;
    readonly mode: FolderBoundRoute;
  }>;
  /** The identity of the host that owns every Automation this server holds. */
  readonly hostId: string;
  /** The listener's stable identity when definitions use a host-local id. */
  readonly remoteHostId?: () => string;
  /**
   * False when start-up could not rebuild Automation history. The list then
   * says so instead of reading as empty, and commands are refused rather than
   * written against history the host never loaded.
   */
  readonly historyAvailable?: () => boolean;
  /**
   * Routines thread agents proposed, and pauses or archives they asked for.
   * Listed and answered only by the window whose turn raised them; a confirm
   * builds the routine from the thread's live facts and creates it, or pauses
   * or archives the named routine, through the same command path as
   * `commands`.
   */
  readonly proposals?: {
    readonly service: Pick<RoutineProposalService, "list" | "claim">;
    readonly draft: (proposal: ThreadRoutineDraftInput) => ThreadRoutineDraftResult;
  };
  /**
   * What the host knows now of a thread a person picked for a routine to run
   * in, read in the routine's mode. Absent, no routine can be moved into a
   * thread here.
   */
  readonly readRoutineThread?: (input: {
    readonly mode: AutomationMode;
    readonly threadId: AutomationThreadId;
  }) => AutomationFollowUpThreadFacts;
  /** Looks now at a thread's unreachable folder, so one put back counts before a refusal. */
  readonly recheckRoutineThreadFolder?: (input: {
    readonly mode: AutomationMode;
    readonly threadId: AutomationThreadId;
  }) => Promise<void>;
  /**
   * The level a thread runs at now, Auto included; absent where it cannot be
   * read, which a device below Full is refused on.
   */
  readonly readThreadLevel?: (input: {
    readonly mode: AutomationMode;
    readonly threadId: string;
  }) => FolderThreadAccess | undefined;
  /** The level a Project's new threads start at now; absent where it is not read. */
  readonly readProjectLevel?: (input: {
    readonly mode: AutomationMode;
    readonly projectId: string;
  }) => FolderThreadAccess | undefined;
  /**
   * Reads a local target thread's current finish state (including baseline
   * completed turn id) when arming a `thread-finished` trigger or one-shot wait.
   */
  readonly readFinishWaitTarget?: (input: {
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
  }) => ThreadFinishTargetFacts;
  /**
   * Queries another directly linked computer via `POST /api/computers/threads/state`
   * when arming a cross-host finish wait so baseline turn id/timestamp and
   * protocol support are verified before the wait is saved.
   */
  readonly readRemoteFinishWaitTarget?: (input: {
    readonly memberId: string;
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
  }) => Promise<RemoteFinishWaitTargetRead>;
  /** Lists local (and connected remote) threads the caller can wait on. */
  readonly listFinishWaitTargets?: (input: {
    readonly accessible: ReadonlyMap<string, ThreadRoute>;
  }) =>
    | ReadonlyArray<AutomationFinishWaitTargetCandidate>
    | Promise<
        | ReadonlyArray<AutomationFinishWaitTargetCandidate>
        | {
            readonly targets: ReadonlyArray<AutomationFinishWaitTargetCandidate>;
            readonly remoteMembers?: ReadonlyArray<AutomationFinishWaitRemoteMember>;
          }
      >;
  readonly now?: () => number;
  readonly uuid?: () => string;
  /**
   * Whether the device behind a scope is, at this moment, an active device the
   * host's own person paired. File and event setup re-check their caller while
   * preparation awaits; a window is re-checked by its capability, and a device,
   * which holds none, by its pairing on the host.
   */
  readonly personPairedDeviceCurrent?: (scopeId: WindowId) => boolean;
  readonly prepareFileRearm?: (input: {
    readonly command: Extract<AutomationCommand, { readonly kind: "rearm-file-automation" }>;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<AutomationFileSourceRearmPreparation>;
  readonly prepareFileSource?: (input: {
    readonly command: Extract<
      AutomationCommand,
      { readonly kind: "create-automation" | "update-automation" }
    >;
    readonly current: () => boolean;
    readonly signal: AbortSignal;
  }) => Promise<AutomationFileSourcePreparation>;
  /**
   * Notified when a person explicitly confirms a held run or starts one via
   * Run now, carrying their authenticated window or paired-device scope so the
   * dispatcher can launch the first turn interactively instead of unattended.
   */
  readonly onHumanConfirmedRun?: (input: {
    readonly definition: AutomationDefinition;
    readonly run: AutomationRun;
    readonly windowId: WindowId;
  }) => void;
}

/**
 * Authenticated Automation Center routes. Every request must arrive on
 * loopback (directly, or rewritten by the remote gateway after device
 * authentication), carry a verifiable principal, and pass exact Project
 * access checks before the projection is read or a command reaches the
 * journal. Principals and origins are injected from the authenticated
 * transport only; request bodies cannot supply them.
 */
export function createAutomationRouteHandler(dependencies: AutomationRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/automations")) return undefined;
    const route = url.pathname.slice("/api/automations".length).replace(/^\//, "");

    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failureResponse("Automation API requests must use loopback.", 400, null);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return failureResponse("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    let body: unknown;
    if (request.method === "POST") {
      const read = await readJson(request);
      if (read.kind === "too-large") {
        return failureResponse("Automation request is too large.", 413, origin);
      }
      if (read.kind === "invalid") {
        return failureResponse("Automation request is not valid JSON.", 400, origin);
      }
      body = read.value;
    }

    let context: PrincipalRouteContext;
    try {
      context = resolvePrincipalRouteContext({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
        ...(body === undefined ? {} : { body }),
      });
    } catch (error) {
      if (error instanceof ClientPrincipalError) {
        return failureResponse(
          "Automation request is unauthorized.",
          error.category === "invalid" ? 400 : 401,
          origin,
        );
      }
      if (error instanceof WindowAuthorityError) {
        return failureResponse("Automation request is unauthorized.", 401, origin);
      }
      return failureResponse("Automation request is invalid.", 400, origin);
    }

    // A definition is owned by exactly one host; a remote device may only act
    // against its own authenticated host, never a foreign one.
    if (
      context.principal.kind === "remote-device" &&
      String(context.principal.hostId) !== (dependencies.remoteHostId?.() ?? dependencies.hostId)
    ) {
      return failureResponse("Automation request is unauthorized.", 401, origin);
    }

    try {
      if (route === "list" && request.method === "GET") {
        return await handleList(dependencies, context, url, origin);
      }
      if (route === "event-sources" && request.method === "GET") {
        if (!principalActsAsHostPerson(context.principal))
          return failureResponse(
            "Configure event sources from a window on this computer or a device you paired at Full access.",
            403,
            origin,
          );
        const choices = (await dependencies.eventSourceChoices?.()) ?? [];
        return jsonResponse(
          Schema.decodeUnknownSync(AutomationEventSourceChoices)(choices),
          200,
          origin,
        );
      }
      if (route === "get" && request.method === "GET") {
        return await handleGet(dependencies, context, url, origin);
      }
      if (route === "webhook-deliveries" && request.method === "GET") {
        return await handleWebhookDeliveries(dependencies, context, url, origin);
      }
      if (route === "history" && request.method === "GET") {
        return await handleHistory(dependencies, context, url, origin);
      }
      if (route === "commands" && request.method === "POST") {
        return await handleCommand(dependencies, context, body, origin, request);
      }
      if (route === "proposals" && request.method === "GET") {
        const readsFinish = readsThreadFinished(url);
        const all = dependencies.proposals?.service.list(context.scopeId) ?? [];
        const proposals = readsFinish
          ? all
          : all.filter((item) => !("kind" in item && item.kind === "routine-finish-wait-proposal"));
        return jsonResponse(
          decodeRoutineProposalList({
            kind: "routine-proposal-list",
            proposals,
          }),
          200,
          origin,
        );
      }
      if (route === "finish-wait-targets" && request.method === "GET") {
        if (!canArmFinishWaitPrincipal(context.principal)) {
          return failureResponse(
            "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
            403,
            origin,
          );
        }
        const accessible = await accessibleProjects(dependencies, context);
        const listed = (await dependencies.listFinishWaitTargets?.({ accessible })) ?? [];
        const payload =
          "targets" in listed
            ? {
                kind: "automation-finish-wait-targets" as const,
                targets: listed.targets,
                ...(listed.remoteMembers === undefined || listed.remoteMembers.length === 0
                  ? {}
                  : { remoteMembers: listed.remoteMembers }),
              }
            : { kind: "automation-finish-wait-targets" as const, targets: listed };
        return jsonResponse(decodeAutomationFinishWaitTargetsResponse(payload), 200, origin);
      }
      if (route === "proposals/decide" && request.method === "POST") {
        return await handleProposalDecision(dependencies, context, body, origin, request);
      }
      if (route === "follow-ups" && request.method === "POST") {
        return await handleFollowUp(dependencies, context, body, origin, request);
      }
      if (route === "thread-routines" && request.method === "POST") {
        return await handleThreadRoutine(dependencies, context, body, origin);
      }
      return failureResponse("Automation request is invalid.", 400, origin);
    } catch {
      return failureResponse("Automation request is invalid.", 400, origin);
    }
  };
}

const AUTOMATION_TOTALS_WINDOW_DAYS = 30;

type AccessibleProjects = ReadonlyMap<string, ThreadRoute>;

/** Active Projects the authenticated principal can reach right now. */
async function accessibleProjects(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
): Promise<AccessibleProjects> {
  const bootstrap = await dependencies.projects.bootstrap(context.scopeId);
  const accessible = new Map<string, ThreadRoute>();
  for (const project of bootstrap.active) {
    if (project.lifecycle === "active") accessible.set(String(project.id), project.type);
  }
  // The server catalog is read only by the host's own person, as its own
  // route allows, so a restricted device reaches no routine there either.
  if (principalActsAsHostPerson(context.principal)) {
    for (const project of dependencies.serverProjects?.() ?? []) {
      accessible.set(project.id, project.mode);
    }
  }
  return accessible;
}

function isDefinitionAccessible(
  definition: AutomationDefinition,
  accessible: AccessibleProjects,
): boolean {
  return accessible.get(String(definition.projectId)) === definition.mode;
}

async function handleList(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  url: URL,
  origin: string | null,
): Promise<Response> {
  const allowed = new Set(["mode", "projectId", "search", "limit", "cursor", "reads"]);
  if (![...url.searchParams.keys()].every((key) => allowed.has(key))) {
    return failureResponse("Automation list request is invalid.", 400, origin);
  }
  const includeThreadFinished = readsThreadFinished(url);
  const mode = url.searchParams.get("mode") ?? "all";
  if (
    mode !== "all" &&
    mode !== THREAD_ROUTE.text &&
    mode !== THREAD_ROUTE.folder &&
    mode !== THREAD_ROUTE.checkout
  ) {
    return failureResponse("Automation list mode is invalid.", 400, origin);
  }
  let projectId: ProjectId | undefined;
  if (url.searchParams.has("projectId")) {
    try {
      projectId = decodeProjectId(url.searchParams.get("projectId") ?? "");
    } catch {
      return failureResponse("Automation Project ID is invalid.", 400, origin);
    }
  }
  const limit = parseLimit(url.searchParams.get("limit"), MAX_AUTOMATION_QUERY_LIMIT);
  if (limit === undefined) {
    return failureResponse("Automation list limit is invalid.", 400, origin);
  }
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (cursor !== undefined && cursor.length > MAX_AUTOMATION_QUERY_CURSOR_LENGTH) {
    return failureResponse("Automation list cursor is invalid.", 400, origin);
  }
  const search = url.searchParams.get("search") ?? undefined;

  if (dependencies.historyAvailable?.() === false) {
    return jsonResponse(
      decodeAutomationQueryResponse({
        kind: "automation-list",
        items: [],
        historyUnavailable: true,
      }),
      200,
      origin,
    );
  }
  const accessible = await accessibleProjects(dependencies, context);
  if (projectId !== undefined && !accessible.has(String(projectId))) {
    return jsonResponse(
      decodeAutomationQueryResponse({ kind: "automation-list", items: [] }),
      200,
      origin,
    );
  }
  const page = dependencies.projection.listSummaries({
    hostId: dependencies.hostId as HostId,
    mode,
    ...(projectId === undefined ? {} : { projectId }),
    ...(search === undefined ? {} : { search }),
    limit,
    ...(cursor === undefined ? {} : { cursor }),
    includeThreadFinished,
  });
  const shown = shownToPrincipal(dependencies, context.principal);
  const items = page.items
    .filter((item) => accessible.get(String(item.projectId)) === item.mode)
    .map((item) => ({ ...item, trigger: shown.summaryTrigger(item) }));
  const totals = dependencies.projection.totals({
    hostId: dependencies.hostId as HostId,
    mode,
    ...(projectId === undefined ? {} : { projectId }),
    accessible,
    since: new Date(
      (dependencies.now ?? Date.now)() - AUTOMATION_TOTALS_WINDOW_DAYS * 86_400_000,
    ).toISOString() as UtcTimestamp,
    includeThreadFinished,
  });
  return jsonResponse(
    decodeAutomationQueryResponse({
      kind: "automation-list",
      items,
      totals: { ...totals, windowDays: AUTOMATION_TOTALS_WINDOW_DAYS },
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    }),
    200,
    origin,
  );
}

async function handleGet(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  url: URL,
  origin: string | null,
): Promise<Response> {
  const allowed = new Set(["automationId", "reads"]);
  if (
    !url.searchParams.has("automationId") ||
    ![...url.searchParams.keys()].every((key) => allowed.has(key))
  ) {
    return failureResponse("Automation get request is invalid.", 400, origin);
  }
  const includeThreadFinished = readsThreadFinished(url);
  const automationId = parseAutomationId(url.searchParams.get("automationId"));
  if (automationId === undefined) {
    return failureResponse("Automation ID is invalid.", 400, origin);
  }
  const definition = dependencies.projection.getThreadDefinition(automationId);
  const accessible = await accessibleProjects(dependencies, context);
  // Fail closed with the same not-found for unknown and foreign automations
  // so probes cannot distinguish existence from access.
  if (
    definition === undefined ||
    !isDefinitionAccessible(definition, accessible) ||
    (!includeThreadFinished && definition.trigger.kind === "thread-finished")
  ) {
    return failureResponse("Automation is unavailable.", 404, origin);
  }
  const runs = dependencies.projection.listRuns({
    automationId,
    limit: DETAIL_RUNS_LIMIT,
    includeThreadFinished,
  });
  const fileSource = dependencies.projection.getFileSourceSummary(automationId);
  const eventSource = dependencies.projection.getEventSource(automationId);
  const eventSourceNotRun = dependencies.projection.getEventSourceNotRun(automationId);
  const finishWait = includeThreadFinished
    ? dependencies.projection.getFinishWait(automationId)
    : undefined;
  const shown = shownToPrincipal(dependencies, context.principal);
  return jsonResponse(
    decodeAutomationQueryResponse({
      kind: "automation-detail",
      ...(fileSource === undefined ? {} : { fileSource }),
      ...(eventSource === undefined
        ? {}
        : { eventSource: checkpointWithoutPendingData(eventSource) }),
      ...(eventSource === undefined || eventSourceNotRun === undefined
        ? {}
        : { eventSourceNotRun }),
      ...(finishWait === undefined ? {} : { finishWait }),
      automation: { ...definition, trigger: shown.trigger(definition, definition.trigger) },
      runs: runs.runs.map((run) => runWithoutEventData(shown.run(definition, run))),
    }),
    200,
    origin,
  );
}

/**
 * A webhook routine's endpoint log, or one delivery from it: the request this
 * computer kept, with credentials and signatures already gone, and the prompt the
 * routine's run received when that delivery started one. Shown only to the
 * host's own person, as the routine's source is configured only by them.
 */
async function handleWebhookDeliveries(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  url: URL,
  origin: string | null,
): Promise<Response> {
  if (!principalActsAsHostPerson(context.principal))
    return failureResponse(
      "Open webhook deliveries from a window on this computer or a device you paired at Full access.",
      403,
      origin,
    );
  const allowed = new Set(["automationId", "deliveryId"]);
  if (![...url.searchParams.keys()].every((key) => allowed.has(key))) {
    return failureResponse("Webhook delivery request is invalid.", 400, origin);
  }
  const automationId = parseAutomationId(url.searchParams.get("automationId"));
  if (automationId === undefined) {
    return failureResponse("Automation ID is invalid.", 400, origin);
  }
  const definition = dependencies.projection.getThreadDefinition(automationId);
  const accessible = await accessibleProjects(dependencies, context);
  const trigger = definition?.trigger;
  const endpointId =
    trigger?.kind === "integration-event" &&
    trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID
      ? trigger.filters[AUTOMATION_WEBHOOK_ENDPOINT_FILTER]
      : undefined;
  if (
    definition === undefined ||
    !isDefinitionAccessible(definition, accessible) ||
    endpointId === undefined ||
    dependencies.webhookDeliveries === undefined
  ) {
    return failureResponse("Automation is unavailable.", 404, origin);
  }
  const deliveryId = url.searchParams.get("deliveryId");
  if (deliveryId === null) {
    const { webhookDeliveries, projection } = dependencies;
    const filters = trigger?.kind === "integration-event" ? trigger.filters : {};
    const rows = webhookDeliveries.log(endpointId).slice(0, 50);
    const results = await webhookDeliveryResults({
      rows,
      createdAt: definition.createdAt,
      lifecycle: definition.lifecycle,
      runs: projection.listRuns({ automationId, limit: MAX_AUTOMATION_HISTORY_ENTRIES }).runs,
      checkpoint: projection.getEventSource(automationId),
      unstarted: projection.getUnstartedEvents(automationId),
      leftOutReasons: (events) => webhookDeliveries.leftOutReasons({ endpointId, filters, events }),
    });
    return jsonResponse(
      decodeAutomationWebhookDeliveryQueryResponse({
        kind: "automation-webhook-deliveries",
        automationId,
        // The stored rows carry more than the contract names (the endpoint
        // id among them), and the strict decode refuses an extra key.
        deliveries: rows.map((entry, index) => ({
          at: entry.at,
          outcome: entry.outcome,
          ...(entry.deliveryId === undefined ? {} : { deliveryId: entry.deliveryId }),
          ...(results[index] === undefined ? {} : { result: results[index] }),
        })),
      }),
      200,
      origin,
    );
  }
  if (deliveryId === "" || deliveryId.length > 256) {
    return failureResponse("Webhook delivery request is invalid.", 400, origin);
  }
  const detail = dependencies.webhookDeliveries.detail(endpointId, deliveryId);
  if (detail === undefined) {
    return failureResponse("This delivery is no longer kept.", 404, origin);
  }
  const run = dependencies.projection
    .listRuns({ automationId, limit: MAX_AUTOMATION_HISTORY_ENTRIES })
    .runs.find(
      (candidate) =>
        automationRunEventSource(candidate)?.event.id === detail.eventId &&
        // A run that has not started received no prompt.
        webhookRunResult(candidate) === "started",
    );
  const prompt =
    run === undefined || !isAutomationThreadRun(run)
      ? undefined
      : cutUtf8(automationDispatchPromptText(run), AUTOMATION_WEBHOOK_DELIVERY_SHOWN_BYTES);
  return jsonResponse(
    decodeAutomationWebhookDeliveryQueryResponse({
      kind: "automation-webhook-delivery",
      automationId,
      deliveryId,
      request: {
        ...(detail.request.method === undefined ? {} : { method: detail.request.method }),
        ...(detail.request.contentType === undefined
          ? {}
          : { contentType: detail.request.contentType }),
        headers: detail.request.headers,
        query: detail.request.query,
        ...(detail.request.body === undefined ? {} : { body: detail.request.body }),
        bodyCut: detail.request.bodyCut,
      },
      ...(prompt === undefined ? {} : { prompt: prompt.text, promptCut: prompt.cut }),
    }),
    200,
    origin,
  );
}

async function handleHistory(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  url: URL,
  origin: string | null,
): Promise<Response> {
  const allowed = new Set(["automationId", "limit", "cursor", "reads"]);
  if (
    !url.searchParams.has("automationId") ||
    ![...url.searchParams.keys()].every((key) => allowed.has(key))
  ) {
    return failureResponse("Automation history request is invalid.", 400, origin);
  }
  const includeThreadFinished = readsThreadFinished(url);
  const automationId = parseAutomationId(url.searchParams.get("automationId"));
  if (automationId === undefined) {
    return failureResponse("Automation ID is invalid.", 400, origin);
  }
  const limit = parseLimit(url.searchParams.get("limit"), MAX_AUTOMATION_HISTORY_ENTRIES);
  if (limit === undefined) {
    return failureResponse("Automation history limit is invalid.", 400, origin);
  }
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (cursor !== undefined && cursor.length > MAX_AUTOMATION_QUERY_CURSOR_LENGTH) {
    return failureResponse("Automation history cursor is invalid.", 400, origin);
  }
  const definition = dependencies.projection.getThreadDefinition(automationId);
  const accessible = await accessibleProjects(dependencies, context);
  if (
    definition === undefined ||
    !isDefinitionAccessible(definition, accessible) ||
    (!includeThreadFinished && definition.trigger.kind === "thread-finished")
  ) {
    return failureResponse("Automation is unavailable.", 404, origin);
  }
  const page = dependencies.projection.listRuns({
    automationId,
    limit,
    includeThreadFinished,
    ...(cursor === undefined ? {} : { cursor }),
  });
  return jsonResponse(
    decodeAutomationQueryResponse({
      kind: "automation-history",
      automationId,
      runs: page.runs.map((run) =>
        runWithoutEventData(shownToPrincipal(dependencies, context.principal).run(definition, run)),
      ),
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
    }),
    200,
    origin,
  );
}

async function handleCommand(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  body: unknown,
  origin: string | null,
  request: Request,
): Promise<Response> {
  const signal = request.signal;
  // File and event setup and review belong to the host's own person. For a
  // window, retain the original capability, not merely a window id that could
  // be revoked and registered again while preparation awaits. A device the
  // person paired holds no capability: its pairing is read again on the host
  // at the same points (maintainer decision, 2026-11-13).
  const capability = request.headers.get(WINDOW_CAPABILITY_HEADER);
  const localAuthorityCurrent = () => {
    if (context.principal.kind === "remote-device")
      return (
        principalActsAsHostPerson(context.principal) &&
        dependencies.personPairedDeviceCurrent?.(context.scopeId) === true
      );
    if (capability === null) return false;
    try {
      return (
        dependencies.windowAuthorityStore.authenticate(
          capability,
          dependencies.now?.() ?? Date.now(),
        ) === context.scopeId
      );
    } catch {
      return false;
    }
  };
  if (!isRecord(body)) {
    return failureResponse("Automation command is invalid.", 400, origin);
  }
  // Identity comes only from the authenticated transport; a body that tries
  // to carry its own principal or origin is rejected outright.
  if ("principal" in body || "origin" in body) {
    return failureResponse("Automation commands cannot supply principal or origin.", 400, origin);
  }

  if (dependencies.historyAvailable?.() === false) {
    return jsonResponse(
      decodeAutomationCommandResult({
        kind: "automation-command-failed",
        reason: "unsupported",
        message: "Automation history could not be loaded, so Automations cannot change.",
      }),
      200,
      origin,
    );
  }
  // Running a routine at its Project's level, or at a level picked on the
  // routine, can mean Full access with nobody watching, and Full access is
  // chosen at a window on this host, so a paired device cannot set either.
  if (
    !principalActsAsHostPerson(context.principal) &&
    (body.kind === "create-automation" || body.kind === "update-automation") &&
    isRecord(body.definition) &&
    (body.definition.projectLevel !== undefined || body.definition.runLevel !== undefined)
  ) {
    return jsonResponse(
      decodeAutomationCommandResult({
        kind: "automation-command-failed",
        reason: "unauthorized",
        message: "An automation's level is chosen in the Octant window on this host.",
      }),
      200,
      origin,
    );
  }
  // Letting a routine merge the pull requests it opens is the person's standing
  // permission for work nobody watches, so only a window on this host grants it.
  if (
    !principalActsAsHostPerson(context.principal) &&
    (body.kind === "create-automation" || body.kind === "update-automation") &&
    isRecord(body.definition) &&
    body.definition.agentMerge !== undefined
  ) {
    return jsonResponse(
      decodeAutomationCommandResult({
        kind: "automation-command-failed",
        reason: "unauthorized",
        message:
          "Letting an automation merge its pull requests is chosen in the Octant window on this host.",
      }),
      200,
      origin,
    );
  }
  // A file routine's activity window is part of its setup, which only the
  // host's own person changes, as with the input folder itself.
  if (
    body.kind === "change-file-automation-activity-window" &&
    !principalActsAsHostPerson(context.principal)
  ) {
    return jsonResponse(
      commandFailure(
        "unauthorized",
        "Change a file automation's activity history from an Octant window on this computer or a device you paired at Full access.",
      ),
      200,
      origin,
    );
  }
  // A device the host's person did not pair at Full may lower a thread but
  // never raise one to Full access, which is chosen at a window on this host
  // or on a device they paired there. A routine's runs are held to the same
  // line: such a device neither sets up or moves a routine where its runs
  // would take Full access nor changes, resumes, runs or confirms a held run
  // of one whose runs take it. Pausing and archiving stay open to it.
  const gate = await gateRoutineChange(dependencies, context, body, (accessible) => ({
    kind: "prepared",
    value: accessible,
    aboveGrant:
      body.kind === "create-automation" ||
      body.kind === "update-automation" ||
      body.kind === "resume-automation" ||
      body.kind === "run-now-automation" ||
      body.kind === "confirm-automation-run"
        ? routineCommandRunsAboveDeviceGrant(dependencies, context.principal, body, accessible)
        : undefined,
  }));
  if (gate.kind === "refused") {
    return jsonResponse(decodeAutomationCommandResult(gate.failure), 200, origin);
  }
  const accessible = gate.value;

  let command = {
    ...body,
    principal: context.principal,
    origin: { kind: "interactive" },
  } as AutomationCommand;
  // Refuse a bound routine before preparing its source or checking a thread.
  try {
    const bindingIssue = workflowBindingMutationRefusal(
      dependencies.projection,
      decodeAutomationCommand(command),
    );
    if (bindingIssue !== undefined) return jsonResponse(bindingIssue, 200, origin);
  } catch {
    // The route and command service already validate ordinary command bodies.
  }
  let preparation:
    | AutomationFileSourcePreparation
    | AutomationFileSourceRearmPreparation
    | undefined;
  let eventPreparation: AutomationEventSourcePreparation | undefined;
  if (
    (command.kind === "create-automation" || command.kind === "update-automation") &&
    isRecord(body.definition) &&
    isRecord(body.definition.trigger) &&
    body.definition.trigger.kind === "integration-event"
  ) {
    if (!principalActsAsHostPerson(context.principal))
      return jsonResponse(
        commandFailure(
          "unauthorized",
          command.kind === "update-automation" && command.rearmEvents === true
            ? "Only you can turn this automation on again, from a window on this computer or a device you paired at Full access."
            : "Configure an event automation from a window on this computer or a device you paired at Full access.",
        ),
        200,
        origin,
      );
    const checked = decodeAutomationCommand(command);
    if (checked.kind !== "create-automation" && checked.kind !== "update-automation")
      return jsonResponse(
        commandFailure("invalid", "The event automation is invalid."),
        200,
        origin,
      );
    // Named by what the person typed, so they can see which value no delivery carries.
    const keysRefusal =
      checked.definition.trigger.kind === "integration-event" &&
      checked.definition.trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID
        ? webhookRoutineSaveRefusal(checked.definition.trigger.filters)
        : undefined;
    if (keysRefusal !== undefined)
      return jsonResponse(commandFailure("invalid", keysRefusal), 200, origin);
    const current = () =>
      !signal.aborted &&
      context.abortSignal?.aborted !== true &&
      localAuthorityCurrent() &&
      (checked.kind === "create-automation"
        ? dependencies.projection.getDefinition(checked.automationId) === undefined
        : dependencies.projection.getDefinition(checked.automationId)?.version ===
          checked.expectedVersion);
    eventPreparation = await dependencies.prepareEventSource?.({
      command: checked,
      current,
      signal,
    });
    if (
      eventPreparation === undefined ||
      !eventPreparation.current() ||
      authorizeCommandProject(
        dependencies,
        body,
        await accessibleProjects(dependencies, context),
      ) !== undefined ||
      !current()
    )
      return jsonResponse(commandFailure("blocked", eventSourceRefusal(checked)), 200, origin);
    command = { ...checked, definition: eventPreparation.definition };
  }
  if (command.kind === "rearm-file-automation") {
    // A device the host's own person paired reviews as a window does; the
    // journaled review names that device, and recovery rebuilds the routine's
    // author from it (maintainer decision, 2026-11-12).
    if (!principalActsAsHostPerson(context.principal))
      return jsonResponse(
        commandFailure(
          "unauthorized",
          "Only you can turn this automation on again, from a window on this computer or a device you paired at Full access.",
        ),
        200,
        origin,
      );
    let checked: AutomationCommand;
    try {
      checked = decodeAutomationCommand(command);
    } catch {
      return jsonResponse(commandFailure("invalid", "The input review is invalid."), 200, origin);
    }
    if (checked.kind !== "rearm-file-automation")
      return jsonResponse(commandFailure("invalid", "The input review is invalid."), 200, origin);
    const current = () =>
      !signal.aborted &&
      context.abortSignal?.aborted !== true &&
      localAuthorityCurrent() &&
      dependencies.projection.getDefinition(checked.automationId)?.version ===
        checked.expectedVersion;
    try {
      if (dependencies.prepareFileRearm === undefined || !current())
        return jsonResponse(
          commandFailure(
            "blocked",
            "The current input review is unavailable. Refresh and try again.",
          ),
          200,
          origin,
        );
      preparation = await dependencies.prepareFileRearm({ command: checked, current, signal });
      const latestProjects = await accessibleProjects(dependencies, context);
      if (
        !current() ||
        !preparation.current() ||
        authorizeCommandProject(dependencies, body, latestProjects) !== undefined
      )
        return jsonResponse(
          commandFailure(
            "stale-version",
            "This review is out of date. Refresh, look at the files again, then turn the automation on.",
          ),
          200,
          origin,
        );
    } catch (error) {
      return jsonResponse(
        commandFailure(
          "blocked",
          error instanceof AutomationFileSourceReviewError
            ? error.message
            : "The input could not be verified. Check the Project, refresh and try again.",
        ),
        200,
        origin,
      );
    }
  }
  if (
    (command.kind === "create-automation" || command.kind === "update-automation") &&
    isRecord(body.definition) &&
    isRecord(body.definition.trigger) &&
    body.definition.trigger.kind === "file-arrival"
  ) {
    if (!principalActsAsHostPerson(context.principal))
      return jsonResponse(
        commandFailure(
          "unauthorized",
          "Configure a file automation from an Octant window on this computer or a device you paired at Full access.",
        ),
        200,
        origin,
      );
    // A file routine watches a folder of this host, and a server Project has
    // none here; the dispatcher refuses one at every occurrence, so it is
    // refused at save with the same reason rather than as a missing folder.
    const fileProjectId = body.definition.projectId;
    if (dependencies.serverProjects?.().some((project) => project.id === fileProjectId) === true)
      return jsonResponse(
        commandFailure(
          "blocked",
          "A file automation watches a folder on this computer, so it cannot run in a Project on a server.",
        ),
        200,
        origin,
      );
    let checked: AutomationCommand;
    try {
      checked = decodeAutomationCommand(command);
    } catch {
      return jsonResponse(
        commandFailure("invalid", "The file automation is invalid."),
        200,
        origin,
      );
    }
    if (checked.kind !== "create-automation" && checked.kind !== "update-automation")
      return jsonResponse(
        commandFailure("invalid", "The file automation is invalid."),
        200,
        origin,
      );
    const current = () =>
      !signal.aborted &&
      context.abortSignal?.aborted !== true &&
      localAuthorityCurrent() &&
      (checked.kind === "create-automation"
        ? dependencies.projection.getDefinition(checked.automationId) === undefined
        : dependencies.projection.getDefinition(checked.automationId)?.version ===
          checked.expectedVersion);
    try {
      if (dependencies.prepareFileSource === undefined || !current())
        return jsonResponse(
          commandFailure(
            "blocked",
            "The local input folder is unavailable. Check the Project and try again.",
          ),
          200,
          origin,
        );
      preparation = await dependencies.prepareFileSource({ command: checked, current, signal });
      const latestProjects = await accessibleProjects(dependencies, context);
      if (
        !current() ||
        !preparation.current() ||
        authorizeCommandProject(dependencies, body, latestProjects) !== undefined
      )
        return jsonResponse(
          commandFailure(
            "unauthorized",
            "The file automation's Project or window authority changed. Review it and try again.",
          ),
          200,
          origin,
        );
    } catch {
      return jsonResponse(
        commandFailure(
          "blocked",
          "The local input folder is unavailable or changed. Check the Project and try again.",
        ),
        200,
        origin,
      );
    }
  }
  let remoteFinishTarget: VerifiedRemoteFinishWaitTarget | undefined;
  if (
    command.kind === "create-automation" &&
    isRecord(body.definition) &&
    isRecord(body.definition.trigger) &&
    body.definition.trigger.kind === "thread-finished"
  ) {
    if (!canArmFinishWaitPrincipal(context.principal)) {
      return jsonResponse(
        commandFailure(
          "unauthorized",
          "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
        ),
        200,
        origin,
      );
    }
    let checked: AutomationCommand;
    try {
      checked = decodeAutomationCommand(command);
    } catch {
      return jsonResponse(
        commandFailure("invalid", "The thread-finished automation is invalid."),
        200,
        origin,
      );
    }
    if (
      checked.kind !== "create-automation" ||
      checked.definition.trigger.kind !== "thread-finished"
    ) {
      return jsonResponse(
        commandFailure("invalid", "The thread-finished automation is invalid."),
        200,
        origin,
      );
    }
    const trigger = checked.definition.trigger;
    const {
      baselineTurnId: _clientBaselineId,
      baselineTurnAt: _clientBaselineAt,
      baselineDone: _clientBaselineDone,
      targetMemberName: _clientMemberName,
      ...cleanTrigger
    } = trigger;
    if (trigger.targetMemberId === undefined) {
      if (accessible.get(String(trigger.targetProjectId)) !== trigger.targetMode) {
        return jsonResponse(
          commandFailure(
            "unauthorized",
            "You can only wait on a thread in a Project you can open.",
          ),
          200,
          origin,
        );
      }
      const baselineTurnId = readBaselineTurnId(dependencies, {
        threadId: String(trigger.targetThreadId),
        mode: trigger.targetMode,
        projectId: String(trigger.targetProjectId),
      });
      command = {
        ...checked,
        definition: {
          ...checked.definition,
          trigger: decodeAutomationThreadFinishedTrigger({
            ...cleanTrigger,
            ...(baselineTurnId === undefined ? {} : { baselineTurnId }),
          }),
        },
      };
    } else {
      const remote = await verifyRemoteFinishWaitTarget(
        dependencies,
        context,
        () => isFinishWaitArmerStillCurrent(dependencies, context, request),
        {
          memberId: String(trigger.targetMemberId),
          threadId: String(trigger.targetThreadId),
          mode: trigger.targetMode,
          projectId: String(trigger.targetProjectId),
        },
      );
      if (remote.kind === "failed") {
        return jsonResponse(decodeAutomationCommandResult(remote.failure), 200, origin);
      }
      remoteFinishTarget = remote.verified;
      command = {
        ...checked,
        definition: {
          ...checked.definition,
          trigger: decodeAutomationThreadFinishedTrigger({
            ...cleanTrigger,
            ...(remote.memberName === undefined ? {} : { targetMemberName: remote.memberName }),
            ...(remote.baselineTurnId === undefined
              ? {}
              : { baselineTurnId: remote.baselineTurnId }),
            ...(remote.baselineTurnAt === undefined
              ? {}
              : { baselineTurnAt: remote.baselineTurnAt }),
            baselineDone: remote.baselineDone,
          }),
        },
      };
    }
  }
  if (command.kind === "update-automation" && isRecord(body.definition)) {
    const existing =
      typeof body.automationId === "string"
        ? (() => {
            const parsedId = parseAutomationId(body.automationId);
            return parsedId === undefined
              ? undefined
              : dependencies.projection.getDefinition(parsedId);
          })()
        : undefined;
    const incomingThreadFinished =
      isRecord(body.definition.trigger) && body.definition.trigger.kind === "thread-finished";
    if (incomingThreadFinished || existing?.trigger.kind === "thread-finished") {
      if (!canArmFinishWaitPrincipal(context.principal)) {
        return jsonResponse(
          commandFailure(
            "unauthorized",
            "Only you can change a wait for another thread, from a window on this computer or a device you paired at Full access.",
          ),
          200,
          origin,
        );
      }
    }
  }
  if (
    command.kind === "arm-finish-wait" &&
    isRecord(body.wait) &&
    typeof body.wait.targetMemberId === "string"
  ) {
    if (!canArmFinishWaitPrincipal(context.principal)) {
      return jsonResponse(
        commandFailure(
          "unauthorized",
          "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
        ),
        200,
        origin,
      );
    }
    let checked: AutomationCommand;
    try {
      checked = decodeAutomationCommand(command);
    } catch {
      return jsonResponse(commandFailure("invalid", "The finish wait is invalid."), 200, origin);
    }
    if (checked.kind !== "arm-finish-wait" || checked.wait.targetMemberId === undefined) {
      return jsonResponse(commandFailure("invalid", "The finish wait is invalid."), 200, origin);
    }
    const remote = await verifyRemoteFinishWaitTarget(
      dependencies,
      context,
      () => isFinishWaitArmerStillCurrent(dependencies, context, request),
      {
        memberId: String(checked.wait.targetMemberId),
        threadId: String(checked.wait.targetThreadId),
        mode: checked.wait.targetMode,
        projectId: String(checked.wait.targetProjectId),
      },
    );
    if (remote.kind === "failed") {
      return jsonResponse(decodeAutomationCommandResult(remote.failure), 200, origin);
    }
    remoteFinishTarget = remote.verified;
    const {
      baselineTurnId: _clientWaitBaselineId,
      baselineTurnAt: _clientWaitBaselineAt,
      baselineDone: _clientWaitBaselineDone,
      targetMemberName: _clientWaitMemberName,
      ...cleanWait
    } = checked.wait;
    command = {
      ...checked,
      wait: decodeAutomationFinishWaitSpec({
        ...cleanWait,
        ...(remote.memberName === undefined ? {} : { targetMemberName: remote.memberName }),
        ...(remote.baselineTurnId === undefined ? {} : { baselineTurnId: remote.baselineTurnId }),
        ...(remote.baselineTurnAt === undefined ? {} : { baselineTurnAt: remote.baselineTurnAt }),
        baselineDone: remote.baselineDone,
      }),
    };
  }
  let threadTarget: AutomationThreadTarget | undefined;
  if (
    (command.kind === "create-automation" || command.kind === "update-automation") &&
    body.targetThreadId !== undefined
  ) {
    const checked = await checkRoutineThreadTarget(dependencies, accessible, command);
    if (checked.kind === "refused")
      return jsonResponse(decodeAutomationCommandResult(checked.failure), 200, origin);
    threadTarget = checked.target;
  }
  const result = dependencies.commands.execute(
    command,
    undefined,
    preparation,
    eventPreparation,
    remoteFinishTarget,
    threadTarget,
  );
  if (
    result.kind === "automation-run-confirmed" ||
    ((command.kind === "run-now-automation" || command.kind === "run-missed-finish-wait") &&
      result.kind === "automation-run-accepted")
  ) {
    const definition = dependencies.projection.getDefinition(result.run.automationId);
    if (definition !== undefined) {
      dependencies.onHumanConfirmedRun?.({
        definition,
        run: result.run,
        windowId: context.scopeId,
      });
    }
  }
  return jsonResponse(
    decodeAutomationCommandResult(resultShownTo(dependencies, context.principal, result)),
    200,
    origin,
  );
}

/**
 * A person's answer to a thread's routine proposal or change request. It
 * leaves the waiting list on the first answer, so a retry cannot act twice.
 * A confirm is a create, pause, or archive by this request's own principal,
 * held to the same Project check and command service as the person's own;
 * only the host adds which thread proposed a created routine.
 */
async function handleProposalDecision(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  body: unknown,
  origin: string | null,
  request: Request,
): Promise<Response> {
  const proposals = dependencies.proposals;
  let decision;
  try {
    decision = decodeRoutineProposalDecision(body);
  } catch {
    return failureResponse("Automation proposal decision is invalid.", 400, origin);
  }
  const claimed = proposals?.service.claim(context.scopeId, decision.proposalId);
  if (proposals === undefined || claimed === undefined) {
    return jsonResponse(
      decodeRoutineProposalDecisionResult({ kind: "routine-proposal-gone" }),
      200,
      origin,
    );
  }
  if ("status" in claimed) {
    // The answer could not be journaled, so nothing acts on it; the proposal
    // stays waiting and the card reports the failure instead of vanishing.
    return jsonResponse(
      decodeRoutineProposalDecisionResult({
        kind: "routine-proposal-answer-unrecorded",
        message: "The answer could not be saved; nothing was changed. Try again.",
      }),
      200,
      origin,
    );
  }
  if (decision.decision === "decline") {
    claimed.settle({ status: "declined" });
    return jsonResponse(
      decodeRoutineProposalDecisionResult({ kind: "routine-proposal-declined" }),
      200,
      origin,
    );
  }
  const refuse = (failure: AutomationCommandFailure): Response => {
    claimed.settle({ status: "not-created", message: failure.message });
    return jsonResponse(decodeRoutineProposalDecisionResult(failure), 200, origin);
  };
  try {
    if ("kind" in claimed.proposal) {
      if (claimed.proposal.kind === "routine-finish-wait-proposal") {
        const armed = await confirmFinishWaitProposal(dependencies, context, claimed.proposal, () =>
          isFinishWaitArmerStillCurrent(dependencies, context, request),
        );
        if (armed.kind !== "automation-created" && armed.kind !== "automation-updated") {
          return refuse(
            armed.kind === "automation-command-failed"
              ? armed
              : commandFailure("invalid", "The wait could not be set up. Try again."),
          );
        }
        claimed.settle({ status: "confirmed", automationId: armed.automation.id });
        return jsonResponse(
          decodeRoutineProposalDecisionResult({
            kind: "routine-proposal-confirmed",
            automation: armed.automation,
          }),
          200,
          origin,
        );
      }
      const changed = await changeThreadRoutine(dependencies, context, claimed.proposal);
      if (changed.kind !== "automation-paused" && changed.kind !== "automation-archived") {
        return refuse(
          changed.kind === "automation-command-failed"
            ? changed
            : commandFailure("invalid", "The automation was not changed."),
        );
      }
      claimed.settle({ status: "confirmed", automationId: changed.automation.id });
      return jsonResponse(
        decodeRoutineProposalDecisionResult({
          kind: "routine-proposal-confirmed",
          automation: shownToPrincipal(dependencies, context.principal).definition(
            changed.automation,
          ),
        }),
        200,
        origin,
      );
    }
    const result = await createThreadRoutine(dependencies, context, claimed.proposal);
    if (result.kind !== "automation-created") {
      return refuse(
        result.kind === "automation-command-failed"
          ? result
          : commandFailure("invalid", "The automation was not created."),
      );
    }
    claimed.settle({ status: "confirmed", automationId: result.automation.id });
    return jsonResponse(
      decodeRoutineProposalDecisionResult({
        kind: "routine-proposal-confirmed",
        automation: shownToPrincipal(dependencies, context.principal).definition(result.automation),
      }),
      200,
      origin,
    );
  } finally {
    // A claimed request is off the waiting list and has no expiry, so a
    // command that threw would leave its tool call waiting for good. Settling
    // twice is a no-op, so this only acts when nothing above settled it.
    claimed.settle({ status: "not-created", message: "The automation was not changed." });
  }
}

/**
 * Create the routine a thread asked for, as this request's own principal:
 * the definition is built from the thread's live facts, held to the same
 * Project check and command service as a create from the editor, and only
 * the host records which thread it came from.
 */
async function createThreadRoutine(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  proposal: ThreadRoutineDraftInput,
  remoteFinishTarget?: VerifiedRemoteFinishWaitTarget,
  /** For a finish wait: whether the arming principal still holds authority, read after the Project check. */
  armerCurrent?: () => boolean,
): Promise<AutomationCommandResult> {
  if (dependencies.historyAvailable?.() === false) {
    return commandFailure(
      "unsupported",
      "Automation history could not be loaded, so Automations cannot change.",
    );
  }
  if (dependencies.proposals === undefined) {
    return commandFailure("unsupported", "Automations from a thread are unavailable on this host.");
  }
  const proposals = dependencies.proposals;
  // The draft reads the thread, so it is built only once the Project the
  // request names has passed the Project check; the draft keeps that Project.
  const gate = await gateRoutineChange(
    dependencies,
    context,
    {
      kind: "create-automation",
      definition: { projectId: String(proposal.projectId), mode: proposal.mode },
    },
    () => {
      const built = proposals.draft(proposal);
      if (built.status === "refused")
        return { kind: "refused", failure: commandFailure("invalid", built.message) };
      return {
        kind: "prepared",
        value: built.draft,
        aboveGrant: routineRunsAboveDeviceGrant(
          dependencies,
          context.principal,
          built.draft,
          built.draft.targetPolicy === "same-thread" ? String(proposal.threadId) : undefined,
        ),
      };
    },
  );
  if (gate.kind === "refused") return gate.failure;
  if (armerCurrent?.() === false) return armerChanged();
  const create = {
    kind: "create-automation",
    automationId: decodeAutomationId((dependencies.uuid ?? randomUUID)()),
    expectedVersion: 0,
    definition: gate.value,
  };
  return dependencies.commands.execute(
    {
      ...create,
      principal: context.principal,
      origin: { kind: "interactive" },
    } as AutomationCommand,
    { originThreadId: proposal.threadId },
    undefined,
    undefined,
    remoteFinishTarget,
  );
}

/**
 * Pause or archive the routine a thread's agent asked about, as this
 * request's own principal: the same Project check and command as the person's
 * own pause or archive in Automation Center, at the version the agent saw, so
 * a routine changed since the request is refused rather than changed.
 */
async function changeThreadRoutine(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  request: RoutineChangeRequest,
): Promise<AutomationCommandResult> {
  if (dependencies.historyAvailable?.() === false) {
    return commandFailure(
      "unsupported",
      "Automation history could not be loaded, so Automations cannot change.",
    );
  }
  const command = {
    kind: request.change === "pause" ? "pause-automation" : "archive-automation",
    automationId: request.automationId,
    expectedVersion: request.expectedVersion,
  };
  const accessible = await accessibleProjects(dependencies, context);
  const denial = authorizeCommandProject(dependencies, command, accessible);
  if (denial !== undefined) return denial;
  return dependencies.commands.execute({
    ...command,
    principal: context.principal,
    origin: { kind: "interactive" },
  } as AutomationCommand);
}

/**
 * A person creating a routine from a thread's Environment: the same draft
 * from the thread's live facts and the same create as a confirmed proposal,
 * so its Project, mode, and authority are the thread's, never the body's.
 */
async function handleThreadRoutine(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  body: unknown,
  origin: string | null,
): Promise<Response> {
  let request;
  try {
    request = decodeAutomationThreadRoutineRequest(body);
  } catch {
    return failureResponse("Automation request is invalid.", 400, origin);
  }
  // A one-time turn in the thread is a follow-up, which has its own way in.
  if (request.targetPolicy === "same-thread" && request.trigger.kind === "once") {
    return jsonResponse(
      decodeAutomationCommandResult(
        commandFailure("invalid", "Use Follow up later for a one-time turn in this thread."),
      ),
      200,
      origin,
    );
  }
  const now = new Date((dependencies.now ?? Date.now)()).toISOString() as UtcTimestamp;
  const firstRunAt = resolveNextAutomationOccurrence({
    trigger: request.trigger,
    after: now,
    inclusive: false,
  });
  if (firstRunAt === undefined) {
    return jsonResponse(
      decodeAutomationCommandResult(
        commandFailure("invalid", "That schedule never runs after now."),
      ),
      200,
      origin,
    );
  }
  const result = await createThreadRoutine(dependencies, context, {
    threadId: request.threadId,
    mode: request.mode,
    projectId: request.projectId,
    displayName: request.displayName,
    taskPrompt: request.taskPrompt,
    trigger: request.trigger,
    missedRunPolicy: request.missedRunPolicy,
    targetPolicy: request.targetPolicy,
    ...(request.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true as const } : {}),
    ...(request.sessionPolicy === undefined ? {} : { sessionPolicy: request.sessionPolicy }),
    ...(request.playbookName === undefined ? {} : { playbookName: request.playbookName }),
  });
  return jsonResponse(
    decodeAutomationCommandResult(resultShownTo(dependencies, context.principal, result)),
    200,
    origin,
  );
}

/**
 * The thread a person picked for a routine to run in, used only once the host
 * finds it live (not archived, done, or gone) in the routine's own Project and
 * mode, a Project the person may open.
 */
async function checkRoutineThreadTarget(
  dependencies: AutomationRouteDependencies,
  accessible: ReadonlyMap<string, ThreadRoute>,
  command: AutomationCommand,
): Promise<
  | { readonly kind: "verified"; readonly target: AutomationThreadTarget }
  | { readonly kind: "refused"; readonly failure: AutomationCommandResult }
> {
  let checked: AutomationCommand;
  try {
    checked = decodeAutomationCommand(command);
  } catch {
    return { kind: "refused", failure: commandFailure("invalid", "The automation is invalid.") };
  }
  if (
    (checked.kind !== "create-automation" && checked.kind !== "update-automation") ||
    checked.targetThreadId === undefined
  )
    return { kind: "refused", failure: commandFailure("invalid", "The automation is invalid.") };
  const definition = checked.definition;
  // A thread is named only for a routine that runs in one, so the route and
  // the command service read where it lands the same way.
  if (definition.targetPolicy !== "same-thread")
    return {
      kind: "refused",
      failure: commandFailure(
        "invalid",
        "A thread is picked only for an automation that runs in a thread.",
      ),
    };
  if (dependencies.readRoutineThread === undefined)
    return {
      kind: "refused",
      failure: commandFailure(
        "unsupported",
        "Automations cannot run in a thread on this computer.",
      ),
    };
  if (accessible.get(String(definition.projectId)) !== definition.mode)
    return {
      kind: "refused",
      failure: commandFailure(
        "unauthorized",
        "You can only pick a thread in a Project you can open.",
      ),
    };
  const target = { mode: definition.mode, threadId: checked.targetThreadId };
  const thread = dependencies.readRoutineThread(target);
  if (
    thread.kind !== "present" ||
    thread.archived ||
    thread.done ||
    thread.projectId !== String(definition.projectId)
  )
    return {
      kind: "refused",
      failure: commandFailure(
        "invalid",
        "Pick an open thread of this automation's mode in its own Project.",
      ),
    };
  // Saved there, its first run would pause it for the same reason. The folder
  // is looked at again only now, once the thread is known to be this
  // routine's own: looking journals what it sees, which no request may cause
  // in a Project it cannot open.
  let unreachable = thread.checkoutUnavailable === true;
  if (unreachable) {
    await dependencies.recheckRoutineThreadFolder?.(target).catch(() => undefined);
    const again = dependencies.readRoutineThread(target);
    unreachable = again.kind !== "present" || again.checkoutUnavailable === true;
  }
  if (unreachable)
    return {
      kind: "refused",
      failure: commandFailure(
        "invalid",
        `${AUTOMATION_THREAD_FOLDER_UNREACHABLE}, so an automation cannot run in it.`,
      ),
    };
  return { kind: "verified", target: { threadId: checked.targetThreadId } };
}

/** The plain name a follow-up a person set up from the thread goes by. */
const FOLLOW_UP_DISPLAY_NAME = "Follow up";

/**
 * A person setting up or moving a follow-up from the thread. Setting one up
 * is a confirmed proposal in all but name: the same draft from the thread's
 * live facts, the same create. Moving one is an ordinary update of its time,
 * held to the same Project check as any edit.
 */
async function handleFollowUp(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  body: unknown,
  origin: string | null,
  httpRequest: Request,
): Promise<Response> {
  let request;
  try {
    request = decodeAutomationFollowUpRequest(body);
  } catch {
    return failureResponse("Follow-up request is invalid.", 400, origin);
  }
  const nowMs = (dependencies.now ?? Date.now)();
  if (request.kind === "arm-thread-finish-follow-up") {
    const result = await armThreadFinishFollowUp(dependencies, context, request, nowMs, () =>
      isFinishWaitArmerStillCurrent(dependencies, context, httpRequest),
    );
    return jsonResponse(
      decodeAutomationCommandResult(resultShownTo(dependencies, context.principal, result)),
      200,
      origin,
    );
  }
  if (request.kind === "arm-routine-finish-wait") {
    const result = await armRoutineFinishWait(dependencies, context, request, nowMs, () =>
      isFinishWaitArmerStillCurrent(dependencies, context, httpRequest),
    );
    return jsonResponse(
      decodeAutomationCommandResult(resultShownTo(dependencies, context.principal, result)),
      200,
      origin,
    );
  }
  if (Date.parse(request.scheduledAt) <= nowMs) {
    return jsonResponse(
      decodeAutomationCommandResult(commandFailure("invalid", "Pick a time in the future.")),
      200,
      origin,
    );
  }
  const trigger = decodeAutomationScheduledTrigger({
    kind: "once",
    scheduledAt: request.scheduledAt,
  });
  if (request.kind === "schedule-follow-up") {
    const result = await createThreadRoutine(dependencies, context, {
      threadId: request.threadId,
      mode: request.mode,
      projectId: request.projectId,
      displayName: FOLLOW_UP_DISPLAY_NAME,
      taskPrompt: request.taskPrompt,
      trigger,
      missedRunPolicy: "run-once",
      targetPolicy: "same-thread",
    });
    return jsonResponse(
      decodeAutomationCommandResult(resultShownTo(dependencies, context.principal, result)),
      200,
      origin,
    );
  }
  if (dependencies.historyAvailable?.() === false) {
    return jsonResponse(
      decodeAutomationCommandResult(
        commandFailure(
          "unsupported",
          "Automation history could not be loaded, so Automations cannot change.",
        ),
      ),
      200,
      origin,
    );
  }
  // What the routine is, and its thread's level, are read only once the
  // Project check has passed, so the answer says nothing of a routine in a
  // Project the device cannot open.
  const gate = await gateRoutineChange(
    dependencies,
    context,
    { kind: "update-automation", automationId: request.automationId },
    () => {
      const current = dependencies.projection.getDefinition(request.automationId);
      // Only a one-time follow-up has a time to change; an in-thread routine
      // keeps its schedule, which Automation Center edits.
      if (
        current === undefined ||
        current.targetPolicy !== "same-thread" ||
        current.trigger.kind !== "once"
      )
        return { kind: "refused", failure: commandFailure("not-found", "That follow-up is gone.") };
      return {
        kind: "prepared",
        value: current,
        // A new time is a change to the run, held to the same line as any other.
        aboveGrant: routineRunsAboveDeviceGrant(
          dependencies,
          context.principal,
          current,
          current.originThreadId?.toString(),
        ),
      };
    },
  );
  if (gate.kind === "refused")
    return jsonResponse(decodeAutomationCommandResult(gate.failure), 200, origin);
  const current = gate.value;
  const update = {
    kind: "update-automation",
    automationId: current.id,
    expectedVersion: request.expectedVersion,
    definition: {
      displayName: current.displayName,
      taskPrompt: current.taskPrompt,
      hostId: current.hostId,
      mode: current.mode,
      projectId: current.projectId,
      projectVersion: current.projectVersion,
      binding: current.binding,
      executionProfile: current.executionProfile,
      authorityProfile: current.authorityProfile,
      deliveryTarget: current.deliveryTarget,
      trigger,
      missedRunPolicy: current.missedRunPolicy,
      targetPolicy: current.targetPolicy,
      // A new time is the only change: the level it was given stays.
      ...(current.projectLevel === undefined ? {} : { projectLevel: current.projectLevel }),
      ...(current.runLevel === undefined ? {} : { runLevel: current.runLevel }),
      ...(current.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true as const } : {}),
      ...(current.agentMerge === undefined ? {} : { agentMerge: current.agentMerge }),
      ...(current.playbookName === undefined ? {} : { playbookName: current.playbookName }),
    },
  };
  const result = dependencies.commands.execute({
    ...update,
    principal: context.principal,
    origin: { kind: "interactive" },
  } as AutomationCommand);
  return jsonResponse(
    decodeAutomationCommandResult(resultShownTo(dependencies, context.principal, result)),
    200,
    origin,
  );
}

async function armThreadFinishFollowUp(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  request: Extract<
    ReturnType<typeof decodeAutomationFollowUpRequest>,
    { readonly kind: "arm-thread-finish-follow-up" }
  >,
  nowMs: number,
  armerCurrent: () => boolean,
  runLevel?: AutomationRunLevel,
): Promise<AutomationCommandResult> {
  if (!canArmFinishWaitPrincipal(context.principal)) {
    return commandFailure(
      "unauthorized",
      "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
    );
  }
  const armedAt = new Date(nowMs).toISOString() as UtcTimestamp;
  const expiresAt = request.expiresAt ?? defaultThreadFinishWaitExpiry(armedAt);
  let baselineTurnId: string | undefined;
  let baselineTurnAt: UtcTimestamp | undefined;
  let baselineDone: boolean | undefined;
  let targetMemberName: string | undefined;
  let verifiedRemote: VerifiedRemoteFinishWaitTarget | undefined;
  if (request.targetMemberId === undefined) {
    const accessible = await accessibleProjects(dependencies, context);
    if (!armerCurrent()) return armerChanged();
    if (accessible.get(String(request.targetProjectId)) !== request.targetMode) {
      return commandFailure(
        "unauthorized",
        "You can only wait on a thread in a Project you can open.",
      );
    }
    baselineTurnId = readBaselineTurnId(dependencies, {
      threadId: String(request.targetThreadId),
      mode: request.targetMode,
      projectId: String(request.targetProjectId),
    });
  } else {
    const remote = await verifyRemoteFinishWaitTarget(dependencies, context, armerCurrent, {
      memberId: String(request.targetMemberId),
      threadId: String(request.targetThreadId),
      mode: request.targetMode,
      projectId: String(request.targetProjectId),
    });
    if (remote.kind === "failed") return remote.failure;
    baselineTurnId = remote.baselineTurnId;
    baselineTurnAt = remote.baselineTurnAt;
    baselineDone = remote.baselineDone;
    targetMemberName = remote.memberName;
    verifiedRemote = remote.verified;
  }
  let trigger;
  try {
    trigger = decodeAutomationThreadFinishedTrigger({
      kind: "thread-finished",
      targetThreadId: request.targetThreadId,
      targetMode: request.targetMode,
      targetProjectId: request.targetProjectId,
      ...(request.targetMemberId === undefined ? {} : { targetMemberId: request.targetMemberId }),
      ...(targetMemberName === undefined ? {} : { targetMemberName }),
      condition: request.condition,
      armedAt,
      expiresAt,
      ...(baselineTurnId === undefined ? {} : { baselineTurnId }),
      ...(baselineTurnAt === undefined ? {} : { baselineTurnAt }),
      ...(baselineDone === undefined ? {} : { baselineDone }),
    });
  } catch {
    return commandFailure("invalid", "The wait expiry must be after now.");
  }
  return createThreadRoutine(
    dependencies,
    context,
    {
      threadId: request.threadId,
      mode: request.mode,
      projectId: request.projectId,
      displayName: request.displayName ?? FOLLOW_UP_DISPLAY_NAME,
      taskPrompt: request.taskPrompt,
      trigger,
      missedRunPolicy: "run-once",
      targetPolicy: request.action,
      ...(runLevel === undefined ? {} : { runLevel }),
    },
    verifiedRemote,
    armerCurrent,
  );
}

async function armRoutineFinishWait(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  request: Extract<
    ReturnType<typeof decodeAutomationFollowUpRequest>,
    { readonly kind: "arm-routine-finish-wait" }
  >,
  nowMs: number,
  armerCurrent: () => boolean,
): Promise<AutomationCommandResult> {
  if (!canArmFinishWaitPrincipal(context.principal)) {
    return commandFailure(
      "unauthorized",
      "Only you can set up a wait for another thread, from a window on this computer or a device you paired at Full access.",
    );
  }
  if (dependencies.historyAvailable?.() === false) {
    return commandFailure(
      "unsupported",
      "Automation history could not be loaded, so Automations cannot change.",
    );
  }
  // Refuse a hidden binding before reading a local or remote target. Check
  // the principal again after the read, just before the command commits.
  const allowed = await accessibleProjects(dependencies, context);
  if (!armerCurrent()) return armerChanged();
  const issue = authorizeCommandProject(dependencies, request, allowed);
  if (issue !== undefined) return issue;
  const binding = dependencies.projection.getDefinition(request.automationId)?.workflow;
  if (binding !== undefined) {
    return commandFailure(
      "blocked",
      `Change triggers for ${binding.name} from Workflows.`,
      request.automationId,
    );
  }
  const armedAt = new Date(nowMs).toISOString() as UtcTimestamp;
  const expiresAt = request.expiresAt ?? defaultThreadFinishWaitExpiry(armedAt);
  let baselineTurnId: string | undefined;
  let baselineTurnAt: UtcTimestamp | undefined;
  let baselineDone: boolean | undefined;
  let targetMemberName: string | undefined;
  let verifiedRemote: VerifiedRemoteFinishWaitTarget | undefined;
  if (request.targetMemberId === undefined) {
    if (allowed.get(String(request.targetProjectId)) !== request.targetMode) {
      return commandFailure(
        "unauthorized",
        "You can only wait on a thread in a Project you can open.",
      );
    }
    baselineTurnId = readBaselineTurnId(dependencies, {
      threadId: String(request.targetThreadId),
      mode: request.targetMode,
      projectId: String(request.targetProjectId),
    });
  } else {
    const remote = await verifyRemoteFinishWaitTarget(dependencies, context, armerCurrent, {
      memberId: String(request.targetMemberId),
      threadId: String(request.targetThreadId),
      mode: request.targetMode,
      projectId: String(request.targetProjectId),
    });
    if (remote.kind === "failed") return remote.failure;
    baselineTurnId = remote.baselineTurnId;
    baselineTurnAt = remote.baselineTurnAt;
    baselineDone = remote.baselineDone;
    targetMemberName = remote.memberName;
    verifiedRemote = remote.verified;
  }
  let wait;
  try {
    wait = decodeAutomationFinishWaitSpec({
      waitId: decodeAutomationFinishWaitId((dependencies.uuid ?? randomUUID)()),
      targetThreadId: request.targetThreadId,
      targetMode: request.targetMode,
      targetProjectId: request.targetProjectId,
      ...(request.targetMemberId === undefined ? {} : { targetMemberId: request.targetMemberId }),
      ...(targetMemberName === undefined ? {} : { targetMemberName }),
      condition: request.condition,
      armedAt,
      expiresAt,
      ...(baselineTurnId === undefined ? {} : { baselineTurnId }),
      ...(baselineTurnAt === undefined ? {} : { baselineTurnAt }),
      ...(baselineDone === undefined ? {} : { baselineDone }),
    });
  } catch {
    return commandFailure("invalid", "The wait expiry must be after now.");
  }
  const command = {
    kind: "arm-finish-wait" as const,
    automationId: request.automationId,
    expectedVersion: request.expectedVersion,
    wait,
  };
  const accessible = await accessibleProjects(dependencies, context);
  if (!armerCurrent()) return armerChanged();
  const denial = authorizeCommandProject(dependencies, command, accessible);
  if (denial !== undefined) return denial;
  return dependencies.commands.execute(
    {
      ...command,
      principal: context.principal,
      origin: { kind: "interactive" },
    } as AutomationCommand,
    undefined,
    undefined,
    undefined,
    verifiedRemote,
  );
}

async function confirmFinishWaitProposal(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  proposal: RoutineFinishWaitProposal,
  armerCurrent: () => boolean,
  runLevel?: AutomationRunLevel,
): Promise<AutomationCommandResult> {
  const nowMs = (dependencies.now ?? Date.now)();
  if (proposal.action === "run-routine") {
    if (proposal.targetRoutineId === undefined) {
      return commandFailure(
        "invalid",
        "Automation finish-wait proposal is missing targetRoutineId.",
      );
    }
    const existing = dependencies.projection.getDefinition(proposal.targetRoutineId);
    if (existing === undefined) {
      return commandFailure("not-found", "The target automation no longer exists.");
    }
    return armRoutineFinishWait(
      dependencies,
      context,
      {
        kind: "arm-routine-finish-wait",
        automationId: existing.id,
        expectedVersion: existing.version,
        targetThreadId: proposal.targetThreadId,
        targetMode: proposal.targetMode,
        targetProjectId: proposal.targetProjectId,
        ...(proposal.targetMemberId === undefined
          ? {}
          : { targetMemberId: proposal.targetMemberId }),
        condition: proposal.condition,
        expiresAt: proposal.expiresAt,
      },
      nowMs,
      armerCurrent,
    );
  }
  if (proposal.taskPrompt === undefined) {
    return commandFailure("invalid", "Finish-wait proposal is missing its prompt.");
  }
  return armThreadFinishFollowUp(
    dependencies,
    context,
    {
      kind: "arm-thread-finish-follow-up",
      action: proposal.action,
      threadId: proposal.threadId,
      mode: proposal.mode,
      projectId: proposal.projectId,
      displayName: proposal.displayName,
      taskPrompt: proposal.taskPrompt,
      targetThreadId: proposal.targetThreadId,
      targetMode: proposal.targetMode,
      targetProjectId: proposal.targetProjectId,
      ...(proposal.targetMemberId === undefined ? {} : { targetMemberId: proposal.targetMemberId }),
      condition: proposal.condition,
      expiresAt: proposal.expiresAt,
    },
    nowMs,
    armerCurrent,
    runLevel,
  );
}

/**
 * Arm a wait-on-thread follow-up or routine run that a thread's agent set up
 * with no card: Octant's own tools show no card outside Strict (maintainer
 * decision, 2026-12-07). It acts as the turn's own principal, through the same
 * principal check, Project check and command a confirmed card takes, and stops
 * when that principal no longer holds authority or the turn ended.
 */
export function armFinishWaitAsTurn(
  dependencies: AutomationRouteDependencies,
  input: {
    readonly principal: ClientPrincipal;
    readonly scopeId: WindowId;
    readonly proposal: RoutineFinishWaitProposal;
    readonly runLevel?: AutomationRunLevel;
    readonly signal?: AbortSignal;
  },
): Promise<AutomationCommandResult> {
  const context: PrincipalRouteContext = {
    principal: input.principal,
    scopeId: input.scopeId,
    ...(input.signal === undefined ? {} : { abortSignal: input.signal }),
  };
  return confirmFinishWaitProposal(
    dependencies,
    context,
    input.proposal,
    () => input.signal?.aborted !== true && turnPrincipalCurrent(dependencies, context),
    input.runLevel,
  );
}

function turnPrincipalCurrent(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
): boolean {
  const { principal } = context;
  if (principal.kind === "local-window") {
    const authority = dependencies.windowAuthorityStore.currentAuthority(
      decodeWindowId(principal.windowId),
    );
    return (
      authority !== undefined && (authority.generation ?? 0) === principal.capabilityGeneration
    );
  }
  return (
    canArmFinishWaitPrincipal(principal) &&
    dependencies.personPairedDeviceCurrent?.(context.scopeId) === true
  );
}

function armerChanged(): AutomationCommandFailure {
  return commandFailure(
    "unauthorized",
    "Your access from this window or device changed while the wait was being set up. Try again.",
  );
}

async function verifyRemoteFinishWaitTarget(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  armerCurrent: () => boolean,
  target: {
    readonly memberId: string;
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
  },
): Promise<
  | {
      readonly kind: "verified";
      readonly verified: VerifiedRemoteFinishWaitTarget;
      readonly baselineTurnId?: string;
      readonly baselineTurnAt?: UtcTimestamp;
      readonly baselineDone: boolean;
      readonly memberName?: string;
    }
  | { readonly kind: "failed"; readonly failure: AutomationCommandFailure }
> {
  if (dependencies.readRemoteFinishWaitTarget === undefined) {
    return {
      kind: "failed",
      failure: commandFailure(
        "unsupported",
        "Waiting on a thread on another computer is unavailable on this host.",
      ),
    };
  }
  const remote = await dependencies.readRemoteFinishWaitTarget(target);
  if (!armerCurrent()) return { kind: "failed", failure: armerChanged() };
  if (remote.kind === "unsupported") {
    return { kind: "failed", failure: commandFailure("unsupported", remote.message) };
  }
  if (remote.kind === "unavailable") {
    return { kind: "failed", failure: commandFailure("unauthorized", remote.message) };
  }
  if (remote.kind === "offline") {
    return { kind: "failed", failure: commandFailure("blocked", remote.message) };
  }
  return {
    kind: "verified",
    verified: {
      memberId: target.memberId,
      projectId: target.projectId,
      threadId: target.threadId,
    },
    ...(remote.baselineTurnId === undefined ? {} : { baselineTurnId: remote.baselineTurnId }),
    ...(remote.baselineTurnAt === undefined ? {} : { baselineTurnAt: remote.baselineTurnAt }),
    baselineDone: remote.baselineDone,
    ...(remote.memberName === undefined ? {} : { memberName: remote.memberName }),
  };
}

export function canArmFinishWaitPrincipal(principal: ClientPrincipal): boolean {
  return principalActsAsHostPerson(principal) && !isAgentGrantSession(principal);
}

function isFinishWaitArmerStillCurrent(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  httpRequest: Request,
): boolean {
  if (httpRequest.signal.aborted || context.abortSignal?.aborted === true) return false;
  if (context.principal.kind === "remote-device") {
    return (
      canArmFinishWaitPrincipal(context.principal) &&
      (dependencies.personPairedDeviceCurrent === undefined ||
        dependencies.personPairedDeviceCurrent(context.scopeId))
    );
  }
  const capability = httpRequest.headers.get(WINDOW_CAPABILITY_HEADER);
  if (capability === null) return false;
  try {
    return (
      dependencies.windowAuthorityStore.authenticate(
        capability,
        dependencies.now?.() ?? Date.now(),
      ) === context.scopeId
    );
  } catch {
    return false;
  }
}

function readBaselineTurnId(
  dependencies: AutomationRouteDependencies,
  target: {
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
  },
): string | undefined {
  const facts = dependencies.readFinishWaitTarget?.(target);
  return facts?.kind === "present" ? facts.latestCompletedTurn?.turnId : undefined;
}

function readsThreadFinished(url: URL): boolean {
  const raw = url.searchParams.get("reads");
  if (raw === null) return false;
  return raw
    .split(",")
    .map((part) => part.trim())
    .includes(AUTOMATION_THREAD_FINISHED_READS_FLAG);
}

type DeviceGrantExcess = "full-access" | "unknown" | undefined;

/**
 * The one order every routine change a request makes goes through: the
 * Project check first, then `prepare`, which may read the routine and its
 * thread, then a device's level check on what `prepare` found. A device's
 * answer therefore says nothing about a routine or thread in a Project it
 * cannot open: whatever that thread's level, it gets the Project refusal.
 * `project` is the command, or the part of it, the Project check reads.
 */
async function gateRoutineChange<T>(
  dependencies: AutomationRouteDependencies,
  context: PrincipalRouteContext,
  project: Record<string, unknown>,
  prepare: (
    accessible: AccessibleProjects,
  ) =>
    | { readonly kind: "prepared"; readonly value: T; readonly aboveGrant: DeviceGrantExcess }
    | { readonly kind: "refused"; readonly failure: AutomationCommandResult },
): Promise<
  | { readonly kind: "passed"; readonly value: T }
  | { readonly kind: "refused"; readonly failure: AutomationCommandResult }
> {
  const accessible = await accessibleProjects(dependencies, context);
  const denial = authorizeCommandProject(dependencies, project, accessible);
  if (denial !== undefined) return { kind: "refused", failure: denial };
  const prepared = prepare(accessible);
  if (prepared.kind === "refused") return prepared;
  if (prepared.aboveGrant !== undefined)
    return {
      kind: "refused",
      failure: commandFailure("unauthorized", aboveDeviceGrant(prepared.aboveGrant)),
    };
  return { kind: "passed", value: prepared.value };
}

/**
 * Exact-Project authorization for mutations: create must target an accessible
 * Project of the matching mode, and every other command must address an
 * existing Automation whose Project the principal can reach.
 */
function authorizeCommandProject(
  dependencies: AutomationRouteDependencies,
  body: Record<string, unknown>,
  accessible: AccessibleProjects,
): AutomationCommandFailure | undefined {
  if (body["kind"] === "create-automation") {
    const draft = body["definition"];
    if (!isRecord(draft)) return commandFailure("invalid", "Automation draft is malformed.");
    const projectId = draft["projectId"];
    const mode = draft["mode"];
    if (
      typeof projectId !== "string" ||
      typeof mode !== "string" ||
      accessible.get(projectId) !== mode
    ) {
      return commandFailure(
        "unauthorized",
        "Automations can only be created in an accessible Project of the matching mode.",
      );
    }
    // A caller supplies the ID. A collision must not disclose a workflow
    // name from another Project through the binding refusal.
    if (typeof body.automationId === "string") {
      const existing = dependencies.projection.getDefinition(body.automationId as AutomationId);
      if (existing !== undefined && !isDefinitionAccessible(existing, accessible)) {
        return commandFailure(
          "unauthorized",
          "Automation mutations require access to the owning Project.",
        );
      }
    }
    return undefined;
  }
  const automationId = body["automationId"];
  if (typeof automationId !== "string") {
    return commandFailure("invalid", "Automation command is missing its Automation ID.");
  }
  const definition = dependencies.projection.getDefinition(automationId as AutomationId);
  if (definition === undefined) {
    return commandFailure("not-found", "Automation does not exist on this host.");
  }
  if (!isDefinitionAccessible(definition, accessible)) {
    return commandFailure(
      "unauthorized",
      "Automation mutations require access to the owning Project.",
      definition.id,
    );
  }
  // An update may move the routine to another Project, which must be one this
  // principal can open too, or a device could write a routine into a Project
  // it cannot open and read that Project's level from the answer.
  // A body with no draft is refused by the command decoder.
  const draft = body["kind"] === "update-automation" ? body["definition"] : undefined;
  if (isRecord(draft)) {
    if (
      typeof draft["projectId"] !== "string" ||
      typeof draft["mode"] !== "string" ||
      accessible.get(draft["projectId"]) !== draft["mode"]
    )
      return commandFailure(
        "unauthorized",
        "Automation mutations require access to the owning Project.",
        definition.id,
      );
  }
  return undefined;
}

/**
 * What of a routine this principal is shown. A webhook routine's endpoint
 * names its public URL, which a device below Full is not shown for a routine
 * whose runs take Full access (maintainer decision, 2026-12-08); the signing
 * secret never leaves the host's own window at all.
 */
function shownToPrincipal(dependencies: AutomationRouteDependencies, principal: ClientPrincipal) {
  const trigger = (routine: AutomationDefinition, shown: AutomationTrigger): AutomationTrigger => {
    const withheld = triggerWithoutWebhookEndpoint(shown);
    if (withheld === shown) return shown;
    return routineRunsAboveDeviceGrant(
      dependencies,
      principal,
      routine,
      routine.targetPolicy === "same-thread" ? routine.originThreadId?.toString() : undefined,
    ) === undefined
      ? shown
      : withheld;
  };
  return {
    trigger,
    definition: (routine: AutomationThreadDefinition): AutomationThreadDefinition => ({
      ...routine,
      trigger: trigger(routine, routine.trigger),
    }),
    summaryTrigger: (summary: {
      readonly id: AutomationId;
      readonly trigger: AutomationTrigger;
    }) => {
      if (triggerWithoutWebhookEndpoint(summary.trigger) === summary.trigger)
        return summary.trigger;
      const routine = dependencies.projection.getDefinition(summary.id);
      return routine === undefined
        ? triggerWithoutWebhookEndpoint(summary.trigger)
        : trigger(routine, summary.trigger);
    },
    run: <Run extends { readonly definitionSnapshot: { readonly trigger: AutomationTrigger } }>(
      routine: AutomationDefinition | undefined,
      run: Run,
    ): Run => ({
      ...run,
      definitionSnapshot: {
        ...run.definitionSnapshot,
        trigger:
          routine === undefined
            ? triggerWithoutWebhookEndpoint(run.definitionSnapshot.trigger)
            : trigger(routine, run.definitionSnapshot.trigger),
      },
    }),
  };
}

/**
 * A command's result as this principal may see it: the routine or run it
 * hands back passes the same filter as a read, so pausing a routine never
 * shows a device what reading it would not.
 */
function resultShownTo(
  dependencies: AutomationRouteDependencies,
  principal: ClientPrincipal,
  result: AutomationCommandResult,
): AutomationCommandResult {
  if (principalActsAsHostPerson(principal)) return result;
  const shown = shownToPrincipal(dependencies, principal);
  if ("automation" in result && result.automation !== undefined)
    return { ...result, automation: shown.definition(result.automation) };
  if ("run" in result && result.run !== undefined) {
    const routine = dependencies.projection.getDefinition(result.run.automationId);
    return {
      ...result,
      run: shown.run(routine, result.run),
    };
  }
  return result;
}

/** The refusal a device below Full gets, naming the level its runs execute at. */
function aboveDeviceGrant(level: "full-access" | "unknown"): string {
  return level === "full-access"
    ? "An automation that runs at Full access is changed in the Octant window on this computer."
    : "An automation whose mode this computer cannot read now is changed in the Octant window on this computer.";
}

/**
 * Whether a principal that is not the host's person would set a routine
 * running at Full access, or at a level the host cannot read now, and which.
 * It judges the level a run executes at: the routine's own when it has one,
 * else its thread's or its Project's (maintainer decision, 2026-12-08). A
 * Chat routine's runs take no level.
 */
function routineRunsAboveDeviceGrant(
  dependencies: AutomationRouteDependencies,
  principal: ClientPrincipal,
  routine: Pick<
    AutomationDefinition,
    "mode" | "projectId" | "targetPolicy" | "runLevel" | "projectLevel" | "authorityProfile"
  >,
  threadId: string | undefined,
): DeviceGrantExcess {
  if (principalActsAsHostPerson(principal) || routine.mode === THREAD_ROUTE.text) return undefined;
  if (routine.targetPolicy === "workflow-run" || routine.authorityProfile === undefined)
    return undefined;
  const levels = routineRunLevels({
    routine: {
      mode: routine.mode,
      targetPolicy: routine.targetPolicy,
      ...(routine.runLevel === undefined ? {} : { runLevel: routine.runLevel }),
      ...(routine.projectLevel === undefined ? {} : { projectLevel: routine.projectLevel }),
      capturedExecutionPolicy: routine.authorityProfile.effective.executionPolicy,
    },
    threadLevel:
      threadId === undefined
        ? undefined
        : dependencies.readThreadLevel?.({ mode: routine.mode, threadId }),
    projectLevel: dependencies.readProjectLevel?.({
      mode: routine.mode,
      projectId: String(routine.projectId),
    }),
  });
  if (levels.includes("full-access")) return "full-access";
  return levels.includes("unknown") ? "unknown" : undefined;
}

/**
 * A command from such a principal that would set runs going at Full access:
 * one on a routine whose runs take it now, a held run made at it, or a
 * create or update that lands one where its runs would take it. A change is
 * judged at the higher of the level before and after it, so it can never
 * lower the bar for itself. Where it lands is read as the command service
 * reads it: a checked thread makes it run in that thread.
 */
function routineCommandRunsAboveDeviceGrant(
  dependencies: AutomationRouteDependencies,
  principal: ClientPrincipal,
  body: Readonly<Record<string, unknown>>,
  accessible: AccessibleProjects,
): DeviceGrantExcess {
  if (principalActsAsHostPerson(principal)) return undefined;
  const runsIn = (routine: Pick<AutomationDefinition, "targetPolicy">, threadId: unknown) =>
    routine.targetPolicy === "same-thread" && typeof threadId === "string" ? threadId : undefined;
  const higher = (a: DeviceGrantExcess, b: DeviceGrantExcess) =>
    a === "full-access" || b === "full-access" ? "full-access" : (a ?? b);
  let placed: { readonly draft: AutomationDefinitionDraft; readonly threadId: unknown } | undefined;
  if (body.kind === "create-automation" || body.kind === "update-automation") {
    let command: AutomationCommand;
    try {
      // Decoded as the command service will receive it; one it cannot
      // decode is refused there.
      command = decodeAutomationCommand({ ...body, principal, origin: { kind: "interactive" } });
    } catch {
      return undefined;
    }
    if (command.kind === "create-automation" || command.kind === "update-automation") {
      if (command.definition.targetPolicy === "workflow-run") return undefined;
      const draft =
        command.targetThreadId === undefined
          ? command.definition
          : { ...command.definition, targetPolicy: "same-thread" as const };
      // A named thread is read for its level only when it is a thread of the
      // draft's own Project the device can open. Any other is refused by the
      // thread check that follows, with the same answer whatever its level.
      const named = command.targetThreadId;
      const thread =
        named === undefined || accessible.get(String(draft.projectId)) !== draft.mode
          ? undefined
          : dependencies.readRoutineThread?.({ mode: draft.mode, threadId: named });
      if (
        named === undefined ||
        (thread?.kind === "present" && thread.projectId === String(draft.projectId))
      )
        placed = { draft, threadId: named };
    }
  }
  let current: AutomationDefinition | undefined;
  try {
    current =
      body.kind === "create-automation"
        ? undefined
        : dependencies.projection.getDefinition(decodeAutomationId(body.automationId));
  } catch {
    return undefined;
  }
  const now =
    current === undefined
      ? undefined
      : routineRunsAboveDeviceGrant(
          dependencies,
          principal,
          current,
          runsIn(current, current.originThreadId),
        );
  if (body.kind === "confirm-automation-run" && current !== undefined) {
    // A held run starts with the levels saved when it was made, in the
    // routine's thread now, so a narrower pick since then does not lower it.
    let run: AutomationRun | undefined;
    try {
      run = dependencies.projection.getRun(decodeAutomationRunId(body.runId));
    } catch {
      return now;
    }
    if (run === undefined || String(run.automationId) !== String(current.id)) return now;
    return higher(
      now,
      routineRunsAboveDeviceGrant(
        dependencies,
        principal,
        run.definitionSnapshot,
        runsIn(run.definitionSnapshot, current.originThreadId),
      ),
    );
  }
  if (placed === undefined) return now;
  return higher(
    now,
    routineRunsAboveDeviceGrant(
      dependencies,
      principal,
      placed.draft,
      runsIn(placed.draft, placed.threadId ?? current?.originThreadId),
    ),
  );
}

/**
 * What helps when the host cannot take a command's event source. An edit keeps
 * the source and, except for a webhook's, the filters the automation began on.
 */
function eventSourceRefusal(
  command: Extract<AutomationCommand, { readonly kind: "create-automation" | "update-automation" }>,
): string {
  if (command.kind === "update-automation" && command.rearmEvents === true)
    return "Octant could not check this source. Finish and review the threads it has started, check its connection, then turn the automation on again.";
  const unusable = "Octant could not use this event source. Check its connection and filters.";
  if (command.kind === "create-automation") return unusable;
  const { trigger } = command.definition;
  return trigger.kind === "integration-event" &&
    trigger.integrationId === AUTOMATION_WEBHOOK_INTEGRATION_ID
    ? `${unusable} To watch another source, make a new automation.`
    : `${unusable} To watch another source or use other filters, make a new automation.`;
}

function commandFailure(
  reason: AutomationCommandFailure["reason"],
  message: string,
  automationId?: AutomationId,
): AutomationCommandFailure {
  return {
    kind: "automation-command-failed",
    reason,
    message,
    ...(automationId === undefined ? {} : { automationId }),
  } as AutomationCommandFailure;
}

function parseAutomationId(raw: string | null): AutomationId | undefined {
  try {
    return decodeAutomationId(raw ?? "");
  } catch {
    return undefined;
  }
}

function parseLimit(raw: string | null, max: number): number | undefined {
  if (raw === null) return DEFAULT_PAGE_LIMIT;
  if (!/^\d{1,6}$/.test(raw)) return undefined;
  const value = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) return undefined;
  return value;
}

async function readJson(
  request: Request,
): Promise<
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "invalid" }
  | { readonly kind: "too-large" }
> {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > BODY_LIMIT) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(new TextDecoder().decode(raw)) as unknown };
  } catch {
    return { kind: "invalid" };
  }
}

function jsonResponse(value: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      ...corsHeaders(origin),
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function failureResponse(message: string, status: number, origin: string | null): Response {
  return jsonResponse(
    { category: status === 401 ? "unauthorized" : "invalid", message },
    status,
    origin,
  );
}

function corsHeaders(origin: string | null): Record<string, string> {
  return origin === null
    ? {}
    : {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": METHODS,
        "access-control-allow-headers": HEADERS,
      };
}

function isAllowedOrigin(origin: string): boolean {
  try {
    return isLoopbackHostname(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
