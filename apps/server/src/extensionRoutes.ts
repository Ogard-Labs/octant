import {
  isAgentGrantSession,
  principalActsAsHostPerson,
  principalAuthorityKind,
  principalIsHubIntroduced,
} from "./clientPrincipal";
import { actsAsHostPerson, type PrincipalKind } from "@octant/domain/remote-access-policy";
import type { GoogleWorkspaceAccess } from "@octant/domain";
import { hubActRefusal, type HubActScopePort } from "./hub/hubActScope";
import type { McpOAuthClientRegistration } from "@octant/contracts/host-oauth";
import { CodeWorktreeLocation } from "@octant/contracts/checkout-threads";
import type { ToolExtensionId } from "@octant/contracts";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type {
  ConnectorOfferProposalDecisionResult,
  ConnectorOfferProposalList,
  ExtensionCommand,
  ExtensionCommandResult,
  ExtensionSnapshot,
  ExtensionApproval,
  ExtensionToolApprovalDecision,
  ExtensionToolGrant,
  ExtensionToolGrantRequest,
  ThreadMcpDiagnosticsRequest,
  ThreadMcpDiagnosticsView,
} from "@octant/contracts/extension-rpc";
import {
  decodeConnectorOfferProposalRequest,
  decodeExtensionCommand,
  decodeConnectorAccessRequest,
  decodeCreateSkillRequest,
  decodeExtensionToolApprovalDecision,
  decodeExtensionToolGrantRequest,
  decodeDiscoveredAgentToolingRequest,
  decodeExtensionProjectPinRequest,
  decodeMcpServerSignInRelayRequest,
  decodeMcpServerSignInRequest,
  decodeMcpServerConnectionRequest,
  decodeThreadMcpDiagnosticsRequest,
  decodeUserAddedMcpServerRequest,
  type CreateSkillRequest,
  type CreateSkillResult,
  type McpServerConnectionListing,
  type McpServerReconnectResult,
  type DiscoveredAgentToolingListing,
  type RuntimeCompactionDefaults,
  type ExtensionProjectPinListing,
  type McpServerSignInRelayResult,
  type McpServerSignInView,
  type McpClientSetupInput,
  type UserAddedMcpServerRequest,
  type ConnectorAccessRequest,
  type ConnectorAccessView,
} from "@octant/contracts/extension-rpc";
import {
  CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  decodeConnectorAppHostRequest,
  decodeConnectorAppToolCallRequest,
  type ConnectorAppHostOutcome,
  type ConnectorAppHostRequest,
  type ConnectorAppToolCallOutcome,
  type ConnectorAppToolCallRequest,
} from "@octant/contracts/connector-apps";
import type { ConnectorAppRequests } from "./extensions/connectorAppRequests";
import type { ConnectorAppToolCalls } from "./extensions/connectorAppToolCalls";
import type { McpSignInDeviceBinding } from "./extensions/mcpServerSignIn";
import type { ThreadMcpSignInRequest } from "./extensions/threadMcpSignIn";
import { isAbsolute } from "node:path";
import { decodeWindowId, SkillFolderPath, type EventActor } from "@octant/contracts";
import { eventActorForPrincipal } from "./principalEventActor";
import { Schema } from "effect";
import { AgentPluginsError } from "@octant/plugin-host/agent-plugins";
import { admitDesktopBroker, admitsWindow } from "./desktopBrokerAdmission";
import { ClientPrincipalError, resolveLocalWindowPrincipal } from "./clientPrincipal";
import { resolvePrincipalRouteContext, type PrincipalRouteContext } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import type { WindowAuthorityStore } from "./windowAuthorityStore";
import type { ExtensionSource } from "@octant/contracts/extensions";
import type { LocalPluginFolderRegistry } from "./extensions/localPluginFolderRegistry";
import type { LocalPluginImportReceiptStore } from "./extensions/localPluginImportReceiptStore";
import type { ExtensionToolApprovalAnswerer } from "./extensions/extensionToolApprovalService";
import type { DiscoveredServerRefusal } from "./extensions/agentToolingDiscovery";
import { UserAddedMcpServerError } from "./extensions/userAddedMcpServers";
import { REMOTE_DEFAULT_RESPONSE_MAX_BYTES } from "./remoteRoutePolicy";

export interface ExtensionRouteService {
  snapshot(): ExtensionSnapshot;
  execute(
    command: ExtensionCommand,
    signal?: AbortSignal,
    actor?: EventActor,
  ): Promise<ExtensionCommandResult>;
}

export function createExtensionRouteHandler(options: {
  readonly service: ExtensionRouteService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
  readonly desktopBridgeSecret?: string;
  /** Optional live check for paired device/window scope revocation after async body reads. */
  readonly isPrincipalScopeCurrent?: (scopeId: import("@octant/contracts").WindowId) => boolean;
  readonly localPluginFolderRegistry?: LocalPluginFolderRegistry;
  readonly localPluginImportReceipts?: LocalPluginImportReceiptStore;
  /** Writes the package for an MCP server a person adds by hand. */
  readonly userAddedMcpServers?: {
    add(request: UserAddedMcpServerRequest): Promise<{ readonly source: ExtensionSource }>;
    remove(sourceRef: string): Promise<void>;
  };
  /** Creates a new `SKILL.md` package in `~/.agents/skills` or a bound local Project. */
  readonly createSkill?: (request: CreateSkillRequest) => Promise<CreateSkillResult>;
  /**
   * The connectors marked to be offered in every new thread, shown to every
   * device that reads the snapshot. Only `connectorAccess` changes them.
   */
  readonly newThreadOffers?: () => ReadonlyArray<ToolExtensionId>;
  /** Plugins pinned or suppressed per Project, and the Projects a local window may configure. */
  readonly extensionProjectPins?: {
    list(): ExtensionProjectPinListing;
    set(
      projectId: string,
      extensionId: string,
      pinned: boolean,
      actor?: EventActor,
    ): "recorded" | "refused";
    setOffer?(
      projectId: string,
      extensionId: string,
      mode: ExtensionProjectOfferMode,
      actor?: EventActor,
    ): "recorded" | "refused";
  };
  /** Passive read-only thread connector diagnostics for the popover and paired readers. */
  readonly threadMcpDiagnostics?: (input: {
    readonly request: ThreadMcpDiagnosticsRequest;
    readonly principalContext: PrincipalRouteContext;
  }) => Promise<
    | { readonly status: "ok"; readonly view: ThreadMcpDiagnosticsView }
    | { readonly status: "unauthorized" | "not-found"; readonly message: string }
  >;
  /** Ephemeral window-scoped agent suggestions for Project connector overrides. */
  readonly connectorOfferProposals?: {
    list(input: {
      readonly principalContext: PrincipalRouteContext;
      readonly threadId?: string;
    }): ConnectorOfferProposalList;
    decide(input: {
      readonly principalContext: PrincipalRouteContext;
      readonly proposalId: string;
      readonly decision: "confirm" | "decline";
      readonly actor: EventActor;
    }): Promise<ConnectorOfferProposalDecisionResult>;
  };
  /** Sign-in to a hosted server a person added, through the host OAuth runner. */
  readonly mcpServerSignIn?: {
    prepareClient?(
      extensionId: string,
      componentId: string,
      principalKind: PrincipalKind,
    ): Promise<McpServerSignInView>;
    saveClient?(
      extensionId: string,
      componentId: string,
      setup: McpClientSetupInput,
      principalKind: PrincipalKind,
    ): Promise<McpServerSignInView>;
    configureClient(
      extensionId: string,
      componentId: string,
      registration: McpOAuthClientRegistration,
      principalKind: PrincipalKind,
    ): Promise<McpServerSignInView>;
    status(
      extensionId: string,
      componentId: string,
      principalKind: PrincipalKind,
      device?: McpSignInDeviceBinding,
    ): Promise<McpServerSignInView>;
    begin(
      extensionId: string,
      componentId: string,
      principalKind: PrincipalKind,
      actor?: EventActor,
      device?: McpSignInDeviceBinding,
      googleAccess?: GoogleWorkspaceAccess,
    ): Promise<McpServerSignInView>;
    poll(
      extensionId: string,
      componentId: string,
      attemptId: string,
      principalKind: PrincipalKind,
      device?: McpSignInDeviceBinding,
    ): Promise<McpServerSignInView>;
    relay?(input: {
      readonly attemptId: string;
      readonly callbackUrl: string;
      readonly principalKind: PrincipalKind;
      readonly device?: McpSignInDeviceBinding;
      readonly actor?: EventActor;
    }): Promise<McpServerSignInRelayResult>;
    signOut(
      extensionId: string,
      componentId: string,
      principalKind: PrincipalKind,
      actor?: EventActor,
    ): Promise<McpServerSignInView>;
  };
  /**
   * How each installed MCP server is connecting, read from retained facts.
   * A paired device may read it; only a local window may reconnect. Which
   * servers a thread needs signed in is told only to a principal that may
   * sign in.
   */
  readonly mcpServerConnections?: {
    list(): Promise<McpServerConnectionListing>;
    forThread?(request: ThreadMcpSignInRequest): Promise<McpServerConnectionListing>;
    reconnect(extensionId: string, componentId: string): Promise<McpServerReconnectResult>;
  };
  /** Lists MCP servers other agent tools on this computer know, for the person to add. */
  readonly agentToolingDiscovery?: {
    list(): Promise<DiscoveredAgentToolingListing>;
    server(id: string): UserAddedMcpServerRequest | undefined;
    refusal(id: string): DiscoveredServerRefusal | undefined;
    compactionDefaults(): Promise<RuntimeCompactionDefaults>;
  };
  /**
   * MCP tool prompts, listed and answered by a local window or a paired
   * device. The service decides which prompts each may see and answer, and
   * refuses a paired device's request to remember an answer.
   */
  readonly toolApprovals?: {
    list(answerer: ExtensionToolApprovalAnswerer): ReadonlyArray<ExtensionApproval>;
    decide(
      answerer: ExtensionToolApprovalAnswerer,
      decision: ExtensionToolApprovalDecision,
    ): boolean;
  };
  /** The member's Act item for its hub, which bounds where a device only the hub introduced may answer. */
  readonly hubActScope?: () => HubActScopePort | undefined;
  /** The Project of a checkout or folder thread; undefined for any other thread, such as a text thread. */
  readonly workspaceThreadProjectId?: (threadId: string) => string | undefined;
  /**
   * Records that someone other than a local window answered a prompt in this
   * thread's running turn, so the turn's finish-wait keeps its card.
   */
  readonly answeredElsewhere?: (threadId: string) => void;
  /**
   * Remembered tool approvals, for a local window to read and take away.
   * There is deliberately no way to add one here: a grant is recorded only
   * by answering a prompt through `toolApprovals`.
   */
  readonly toolGrants?: {
    list(): ReadonlyArray<ExtensionToolGrant>;
    revoke(grantId: string, actor?: EventActor): "revoked" | "not-found";
  };
  readonly connectorAccess?: (
    request: ConnectorAccessRequest,
    actor: EventActor,
  ) => Promise<ConnectorAccessView>;
  /** A connector app's page asking for one of its server's tools, through approvals. */
  readonly appToolCalls?: ConnectorAppToolCalls;
  /** A connector app's page reading its server, writing a note, sending a message or saving. */
  readonly appRequests?: ConnectorAppRequests;
}): (request: Request) => Promise<Response | undefined> {
  const now = options.now ?? Date.now;
  const maximumBodySize = options.maxRequestBodySize ?? 1_048_576;
  return async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/extensions/")) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return response(failure("invalid", "Extension API requires loopback."), 400, origin);
    }
    if (url.pathname === "/api/extensions/import-local-receipts") {
      const admission = admitDesktopBroker({
        request,
        desktopBridgeSecret: options.desktopBridgeSecret,
        windowAuthorityStore: options.windowAuthorityStore,
        now: now(),
      });
      if (
        request.method !== "POST" ||
        options.desktopBridgeSecret === undefined ||
        options.localPluginImportReceipts === undefined ||
        admission.status !== "admitted"
      ) {
        return response(
          failure("unauthorized", "Local folder receipt is unauthorized."),
          401,
          null,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, null);
      }
      const payload:
        | Readonly<{
            absolutePath: unknown;
            windowId: unknown;
            purpose?: "skill-folder" | "worktree-location";
          }>
        | undefined =
        body.kind === "ok" && hasExactKeys(body.value, ["absolutePath", "windowId"])
          ? {
              absolutePath: body.value.absolutePath,
              windowId: body.value.windowId,
            }
          : body.kind === "ok" &&
              hasExactKeys(body.value, ["absolutePath", "windowId", "purpose"]) &&
              (body.value.purpose === "skill-folder" || body.value.purpose === "worktree-location")
            ? {
                absolutePath: body.value.absolutePath,
                windowId: body.value.windowId,
                purpose: body.value.purpose,
              }
            : undefined;
      if (payload === undefined) {
        return response(failure("invalid", "Local folder receipt request is invalid."), 400, null);
      }
      const absolutePath = payload.absolutePath;
      if (typeof absolutePath !== "string" || !isAbsolute(absolutePath)) {
        return response(failure("invalid", "Local folder path must be absolute."), 400, null);
      }
      if (!admitsWindow(admission, payload.windowId)) {
        return response(
          failure("unauthorized", "Local folder receipt is unauthorized."),
          401,
          null,
        );
      }
      try {
        const receipt = options.localPluginImportReceipts.issue({
          windowId: String(decodeWindowId(payload.windowId)),
          absolutePath,
          now: now(),
          ...(payload.purpose === undefined ? {} : { purpose: payload.purpose }),
        });
        return Response.json(receipt, { status: 201 });
      } catch {
        return response(failure("invalid", "Local folder receipt request is invalid."), 400, null);
      }
    }
    if (origin !== null && !isAllowedRendererOrigin(origin)) {
      return response(failure("invalid", "Renderer origin is not allowed."), 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    let principalContext: PrincipalRouteContext;
    try {
      principalContext = resolvePrincipalRouteContext({
        request,
        store: options.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      return response(
        failure(
          error instanceof ClientPrincipalError ? "unauthorized" : "invalid",
          "Extension API request is unauthorized.",
        ),
        error instanceof ClientPrincipalError ? 401 : 400,
        origin,
      );
    }
    if (request.method !== "POST") {
      return response(failure("invalid", "Extension API requires POST."), 405, origin);
    }
    // Who the journal names for what this request changes: the device, when a
    // device asked.
    const actor = eventActorForPrincipal(principalContext.principal);
    /**
     * Re-verifies live window/principal authority after awaiting a request body
     * stream so a window or paired device revoked mid-request cannot mutate state.
     */
    const isPrincipalStillCurrent = (): boolean => {
      if (
        request.signal.aborted ||
        principalContext.abortSignal?.aborted === true ||
        principalContext.authorityEnded?.aborted === true
      ) {
        return false;
      }
      if (principalContext.principal.kind === "local-window") {
        try {
          const current = resolveLocalWindowPrincipal({
            request,
            store: options.windowAuthorityStore,
            now: now(),
          });
          return String(current.windowId) === String(principalContext.scopeId);
        } catch {
          return false;
        }
      }
      return options.isPrincipalScopeCurrent?.(principalContext.scopeId) ?? true;
    };
    if (url.pathname === "/api/extensions/connector-access") {
      if (
        !principalActsAsHostPerson(principalContext.principal) ||
        options.connectorAccess === undefined
      ) {
        return response(failure("unauthorized", "Connection access is unavailable."), 401, origin);
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let access;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        access = decodeConnectorAccessRequest(body.value);
      } catch {
        return response(
          failure("invalid", "The connection access request is invalid."),
          400,
          origin,
        );
      }
      try {
        return response(await options.connectorAccess(access, actor), 200, origin);
      } catch {
        return response(failure("failed", "Connection access could not be updated."), 500, origin);
      }
    }
    if (url.pathname === "/api/extensions/app-tool-calls") {
      if (options.appToolCalls === undefined) {
        return response(
          failure("unauthorized", "Connector app calls are unavailable."),
          401,
          origin,
        );
      }
      // The input is JSON text inside the JSON body, so escaping may double it.
      const body = await readBody(request, 3 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let call: ConnectorAppToolCallRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        call = decodeConnectorAppToolCallRequest(body.value);
      } catch {
        return response(failure("invalid", "The app's call is invalid."), 400, origin);
      }
      // The request stays open while an approval waits; the view going away
      // aborts it, which withdraws the ask.
      const outcome = await options.appToolCalls(
        {
          scopeId: principalContext.scopeId,
          actsAsHostPerson: principalActsAsHostPerson(principalContext.principal),
        },
        call,
        request.signal,
      );
      return response(outcome, 200, origin);
    }
    if (url.pathname === "/api/extensions/app-requests") {
      if (options.appRequests === undefined) {
        return response(
          failure("unauthorized", "Connector app requests are unavailable."),
          401,
          origin,
        );
      }
      // Embedded file bytes and text come inside the JSON body, so escaping may double them.
      const body = await readBody(request, 3 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let asked: ConnectorAppHostRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        asked = decodeConnectorAppHostRequest(body.value);
      } catch {
        return response(failure("invalid", "The app's request is invalid."), 400, origin);
      }
      // A message or a save stays open while its ask waits; the view going
      // away aborts it, which withdraws the ask. Anything but a local window
      // is answered through the gateway, so a save is held to its bound.
      const outcome = await options.appRequests(
        {
          scopeId: principalContext.scopeId,
          actsAsHostPerson: principalActsAsHostPerson(principalContext.principal),
          ...(principalContext.principal.kind === "local-window"
            ? {}
            : { answerMaxBytes: REMOTE_DEFAULT_RESPONSE_MAX_BYTES }),
        },
        asked,
        request.signal,
      );
      return response(outcome, 200, origin);
    }
    if (url.pathname === "/api/extensions/tool-approvals") {
      if (options.toolApprovals === undefined) {
        return response(
          failure("unauthorized", "Extension tool approval is unavailable."),
          401,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      if (body.kind !== "ok") {
        return response(failure("invalid", "Extension approval request is invalid."), 400, origin);
      }
      const listing = hasExactKeys(body.value, ["kind"]) && body.value.kind === "list";
      if (url.search !== "" && (!listing || url.search !== "?include=connector-history")) {
        return response(failure("invalid", "Extension approval query is invalid."), 400, origin);
      }
      const answerer: ExtensionToolApprovalAnswerer = {
        kind: principalAuthorityKind(principalContext.principal),
        scopeId: principalContext.scopeId,
        actor,
      };
      if (listing) {
        const approvals = options.toolApprovals.list(answerer);
        return response(
          url.search === "" ? approvals.filter((approval) => !("kind" in approval)) : approvals,
          200,
          origin,
        );
      }
      try {
        if (
          typeof body.value !== "object" ||
          body.value === null ||
          (body.value as { kind?: unknown }).kind !== "decide"
        ) {
          throw new Error("invalid");
        }
        const { kind: _kind, ...rawDecision } = body.value as Record<string, unknown>;
        const decision = decodeExtensionToolApprovalDecision(rawDecision);
        // A device only the hub introduced answers a checkout or folder thread's
        // prompt only in a Project the member's Act item names, read at this
        // answer. A prompt it may not answer is refused by the service anyway,
        // and Chat is not held to the Act item.
        const prompt = options.toolApprovals
          .list(answerer)
          .find((listed) => String(listed.approvalId) === String(decision.approvalId));
        if (principalIsHubIntroduced(principalContext.principal)) {
          const projectId =
            prompt === undefined
              ? undefined
              : options.workspaceThreadProjectId?.(String(prompt.threadId));
          const refusal =
            projectId === undefined
              ? undefined
              : hubActRefusal(options.hubActScope?.(), projectId, "answer");
          if (refusal !== undefined) {
            return response(failure("unauthorized", refusal), 403, origin);
          }
        }
        if (prompt !== undefined && answerer.kind !== "local-window") {
          options.answeredElsewhere?.(String(prompt.threadId));
        }
        const accepted = options.toolApprovals.decide(answerer, decision);
        return response({ accepted }, accepted ? 200 : 409, origin);
      } catch {
        return response(failure("invalid", "Extension approval decision is invalid."), 400, origin);
      }
    }
    if (url.pathname === "/api/extensions/tool-grants") {
      if (
        !principalActsAsHostPerson(principalContext.principal) ||
        options.toolGrants === undefined
      ) {
        return response(
          failure("unauthorized", "Remembered tool approvals are unavailable."),
          401,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let grantRequest: ExtensionToolGrantRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        grantRequest = decodeExtensionToolGrantRequest(body.value);
      } catch {
        return response(
          failure("invalid", "Remembered tool approval request is invalid."),
          400,
          origin,
        );
      }
      if (grantRequest.kind === "list") {
        return response(options.toolGrants.list(), 200, origin);
      }
      // Revoking a grant that is already gone is not a failure: it is gone.
      return response(
        { revoked: options.toolGrants.revoke(grantRequest.grantId, actor) === "revoked" },
        200,
        origin,
      );
    }
    if (url.pathname === "/api/extensions/snapshot") {
      try {
        const marked = options.newThreadOffers?.();
        const snapshot: ExtensionSnapshot =
          marked === undefined
            ? options.service.snapshot()
            : { ...options.service.snapshot(), newThreadOffers: marked };
        if (principalActsAsHostPerson(principalContext.principal))
          return response(snapshot, 200, origin);
        const { skillRoots: _localRootDiagnostics, ...remoteSnapshot } = snapshot;
        return response(remoteSnapshot, 200, origin);
      } catch {
        return response(failure("failed", "Extension snapshot failed."), 500, origin);
      }
    }
    if (
      url.pathname === "/api/extensions/skill-folder-selection" ||
      url.pathname === "/api/extensions/worktree-folder-selection"
    ) {
      const isWorktree = url.pathname === "/api/extensions/worktree-folder-selection";
      const purpose = isWorktree ? ("worktree-location" as const) : ("skill-folder" as const);
      const label = isWorktree ? "worktree" : "skill";
      if (
        principalContext.principal.kind !== "local-window" ||
        options.localPluginImportReceipts === undefined
      )
        return response(
          failure("unauthorized", `Choose a ${label} folder in the local desktop window.`),
          401,
          origin,
        );
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large")
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      if (
        body.kind !== "ok" ||
        !hasExactKeys(body.value, ["receiptId"]) ||
        typeof body.value.receiptId !== "string"
      )
        return response(failure("invalid", `Folder receipt is invalid.`), 400, origin);
      try {
        const current = resolveLocalWindowPrincipal({
          request,
          body: body.value,
          store: options.windowAuthorityStore,
          now: now(),
        });
        if (current.windowId !== principalContext.principal.windowId) throw new Error("changed");
      } catch {
        return response(failure("unauthorized", `Folder selection is unauthorized.`), 401, origin);
      }
      const path = options.localPluginImportReceipts.consume({
        receiptId: body.value.receiptId,
        windowId: String(principalContext.principal.windowId),
        purpose,
        now: now(),
      });
      try {
        const folderPath = isWorktree
          ? Schema.decodeUnknownSync(CodeWorktreeLocation)(path)
          : Schema.decodeUnknownSync(SkillFolderPath)(path);
        return Response.json({ folderPath }, { status: 200, headers: corsHeaders(origin) });
      } catch {
        return response(
          failure(
            "invalid",
            isWorktree
              ? "Worktree folder receipt expired or chose an unusable folder (such as a filesystem root). Choose another folder."
              : "Skill folder receipt expired or is unavailable. Choose the folder again.",
          ),
          400,
          origin,
        );
      }
    }
    if (url.pathname === "/api/extensions/import-local") {
      if (principalContext.principal.kind !== "local-window") {
        return response(
          failure("unauthorized", "Local package import requires a local folder picker."),
          401,
          origin,
        );
      }
      if (options.localPluginFolderRegistry === undefined) {
        return response(
          failure("unavailable", "Local package import is unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      if (body.kind === "invalid") {
        return response(failure("invalid", "Extension request body is invalid."), 400, origin);
      }
      const receiptId =
        hasExactKeys(body.value, ["receiptId"]) && typeof body.value.receiptId === "string"
          ? body.value.receiptId
          : undefined;
      if (receiptId === undefined || options.localPluginImportReceipts === undefined) {
        return response(failure("invalid", "Local folder receipt is invalid."), 400, origin);
      }
      const absolutePath = options.localPluginImportReceipts.consume({
        receiptId,
        windowId: String(principalContext.principal.windowId),
        now: now(),
      });
      if (absolutePath === undefined) {
        return response(failure("invalid", "Local folder receipt is invalid."), 400, origin);
      }
      try {
        const registered = await options.localPluginFolderRegistry.register(absolutePath);
        const inspected = await options.service.execute(
          { kind: "inspect-package", source: registered.source },
          request.signal,
        );
        return response(inspected, 200, origin);
      } catch (error) {
        if (error instanceof AgentPluginsError) {
          return response(failure("invalid", error.message), 400, origin);
        }
        return response(
          failure(
            "invalid",
            "Choose a folder containing a language server or debug adapter package.",
          ),
          400,
          origin,
        );
      }
    }
    if (url.pathname === "/api/extensions/skills/create") {
      if (!principalActsAsHostPerson(principalContext.principal)) {
        return response(
          failure("unauthorized", "Creating a skill requires the Octant window on this host."),
          401,
          origin,
        );
      }
      if (options.createSkill === undefined) {
        return response(failure("unavailable", "Creating a skill is unavailable."), 503, origin);
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let createRequest: CreateSkillRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        createRequest = decodeCreateSkillRequest(body.value);
      } catch {
        return response(failure("invalid", "The skill details are invalid."), 400, origin);
      }
      try {
        const created = await options.createSkill(createRequest);
        return response(created, 200, origin);
      } catch {
        return response(failure("failed", "The skill could not be created."), 500, origin);
      }
    }
    if (url.pathname === "/api/extensions/user-servers") {
      // Adding a server names a command this host will run or an address it
      // will send a key to, so only this host's own person may do it: the
      // local window, or a device that person paired at Full. A restricted,
      // hub-introduced or agent session never does. The whole add is one act:
      // the package is written, installed, trusted and enabled without a
      // second prompt.
      if (!principalActsAsHostPerson(principalContext.principal)) {
        return response(
          failure("unauthorized", "Adding an MCP server requires the Octant window on this host."),
          401,
          origin,
        );
      }
      if (options.userAddedMcpServers === undefined) {
        return response(
          failure("unavailable", "Adding an MCP server is unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let added: UserAddedMcpServerRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        added = decodeUserAddedMcpServerRequest(body.value);
      } catch {
        return response(failure("invalid", "The server details are invalid."), 400, origin);
      }
      return addUserMcpServer(
        options.service,
        options.userAddedMcpServers,
        added,
        request.signal,
        origin,
        actor,
      );
    }
    if (url.pathname === "/api/extensions/project-pins") {
      // A Project override changes what turns in a Project carry, so only the
      // host's person (local window or Full person-paired device) may set one;
      // other authenticated callers may read the list.
      if (options.extensionProjectPins === undefined) {
        return response(
          failure("unavailable", "Pinning plugins to a Project is unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let pin;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        pin = decodeExtensionProjectPinRequest(body.value);
      } catch {
        return response(failure("invalid", "The pin request is invalid."), 400, origin);
      }
      if (pin.kind === "set" || pin.kind === "set-offer") {
        if (!principalActsAsHostPerson(principalContext.principal) || !isPrincipalStillCurrent()) {
          return response(
            failure("unauthorized", "Pinning a plugin requires the Octant window on this host."),
            401,
            origin,
          );
        }
        const outcome =
          pin.kind === "set"
            ? options.extensionProjectPins.set(
                String(pin.projectId),
                String(pin.extensionId),
                pin.pinned,
                actor,
              )
            : options.extensionProjectPins.setOffer !== undefined
              ? options.extensionProjectPins.setOffer(
                  String(pin.projectId),
                  String(pin.extensionId),
                  pin.mode,
                  actor,
                )
              : pin.mode === "suppress"
                ? "refused"
                : options.extensionProjectPins.set(
                    String(pin.projectId),
                    String(pin.extensionId),
                    pin.mode === "pin",
                    actor,
                  );
        if (outcome === "refused") {
          return response(
            failure("invalid", "That plugin cannot be pinned to that Project."),
            400,
            origin,
          );
        }
      }
      return response(options.extensionProjectPins.list(), 200, origin);
    }
    if (url.pathname === "/api/extensions/thread-diagnostics") {
      if (isAgentGrantSession(principalContext.principal)) {
        return response(
          failure("unauthorized", "Connector diagnostics are unavailable to outside agents."),
          401,
          origin,
        );
      }
      if (options.threadMcpDiagnostics === undefined) {
        return response(
          failure("unavailable", "Thread connector diagnostics are unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, Math.min(maximumBodySize, 16_384));
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let diagRequest: ThreadMcpDiagnosticsRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        diagRequest = decodeThreadMcpDiagnosticsRequest(body.value);
      } catch {
        return response(
          failure("invalid", "The connector diagnostics request is invalid."),
          400,
          origin,
        );
      }
      if (!isPrincipalStillCurrent()) {
        return response(
          failure("unauthorized", "Connector diagnostics request is unauthorized."),
          401,
          origin,
        );
      }
      try {
        const outcome = await options.threadMcpDiagnostics({
          request: diagRequest,
          principalContext,
        });
        if (outcome.status !== "ok") {
          return response(
            failure(
              outcome.status === "unauthorized" ? "unauthorized" : "invalid",
              outcome.message,
            ),
            outcome.status === "unauthorized" ? 401 : 404,
            origin,
          );
        }
        return response(outcome.view, 200, origin);
      } catch {
        return response(
          failure("failed", "The thread connector diagnostics could not be read."),
          500,
          origin,
        );
      }
    }
    if (url.pathname === "/api/extensions/project-offer-proposals") {
      if (
        !principalActsAsHostPerson(principalContext.principal) ||
        isAgentGrantSession(principalContext.principal)
      ) {
        return response(
          failure(
            "unauthorized",
            "Reviewing connector suggestions requires the Octant window on this host.",
          ),
          401,
          origin,
        );
      }
      if (options.connectorOfferProposals === undefined) {
        return response(
          failure("unavailable", "Connector suggestions are unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, Math.min(maximumBodySize, 16_384));
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let proposalRequest;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        proposalRequest = decodeConnectorOfferProposalRequest(body.value);
      } catch {
        return response(
          failure("invalid", "The connector suggestion request is invalid."),
          400,
          origin,
        );
      }
      if (!isPrincipalStillCurrent()) {
        return response(
          failure(
            "unauthorized",
            "Reviewing connector suggestions requires the Octant window on this host.",
          ),
          401,
          origin,
        );
      }
      try {
        if (proposalRequest.kind === "list") {
          return response(
            options.connectorOfferProposals.list({
              principalContext,
              ...(proposalRequest.threadId === undefined
                ? {}
                : { threadId: proposalRequest.threadId }),
            }),
            200,
            origin,
          );
        }
        const decision = await options.connectorOfferProposals.decide({
          principalContext,
          proposalId: proposalRequest.proposalId,
          decision: proposalRequest.decision,
          actor,
        });
        return response(decision, decision.kind === "unauthorized" ? 401 : 200, origin);
      } catch {
        return response(
          failure("failed", "The connector suggestion could not be processed."),
          500,
          origin,
        );
      }
    }
    if (url.pathname === "/api/extensions/mcp-sign-in/relay") {
      // One-time callback relay is admitted ONLY for a person-paired device
      // over its signed session; hub-introduced, restricted, agent-grant, and
      // local-window callers are refused before touching the broker.
      if (options.mcpServerSignIn?.relay === undefined) {
        return response(
          failure("unavailable", "Signing in to a server is unavailable."),
          503,
          origin,
        );
      }
      const principal = principalContext.principal;
      if (
        principal.kind !== "remote-device" ||
        !principalActsAsHostPerson(principal) ||
        isAgentGrantSession(principal)
      ) {
        return response(
          failure("unauthorized", "Only a person-paired device can finish a sign-in by relay."),
          401,
          origin,
        );
      }
      const body = await readBody(request, Math.min(maximumBodySize, 8_192));
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let relayInput;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        relayInput = decodeMcpServerSignInRelayRequest(body.value);
      } catch {
        return response(failure("invalid", "The sign-in relay request is invalid."), 400, origin);
      }
      try {
        const result = await options.mcpServerSignIn.relay({
          attemptId: relayInput.attemptId,
          callbackUrl: relayInput.callbackUrl,
          principalKind: "person-paired-device",
          device: {
            deviceId: String(principal.deviceId),
            sessionId: String(principal.sessionId),
            credentialGeneration: principal.credentialGeneration,
          },
          actor,
        });
        return response(result, 200, origin);
      } catch {
        return response(
          failure("failed", "The sign-in relay could not be completed."),
          500,
          origin,
        );
      }
    }
    if (url.pathname === "/api/extensions/sign-in") {
      // A local window or a person-paired device starts, finishes, and ends
      // a sign-in; any other device (hub-introduced, unproved, agent grant)
      // may read the state only.
      if (options.mcpServerSignIn === undefined) {
        return response(
          failure("unavailable", "Signing in to a server is unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let signIn;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        signIn = decodeMcpServerSignInRequest(body.value);
      } catch {
        return response(failure("invalid", "The sign-in request is invalid."), 400, origin);
      }
      const principal = principalContext.principal;
      const isPersonPairedDevice =
        principal.kind === "remote-device" &&
        principalActsAsHostPerson(principal) &&
        !isAgentGrantSession(principal);
      const principalKind: PrincipalKind =
        principal.kind === "local-window"
          ? "local-window"
          : isPersonPairedDevice
            ? "person-paired-device"
            : "remote-device";
      const device: McpSignInDeviceBinding | undefined = isPersonPairedDevice
        ? {
            deviceId: String(principal.deviceId),
            sessionId: String(principal.sessionId),
            credentialGeneration: principal.credentialGeneration,
          }
        : undefined;
      const extensionId = String(signIn.extensionId);
      const componentId = String(signIn.componentId);
      try {
        if (signIn.kind === "prepare-client" || signIn.kind === "save-client") {
          if (!actsAsHostPerson(principalKind))
            return response(
              failure("unauthorized", "Set up the client from the Octant window on this host."),
              401,
              origin,
            );
          const view =
            signIn.kind === "prepare-client"
              ? await options.mcpServerSignIn.prepareClient?.(
                  extensionId,
                  componentId,
                  principalKind,
                )
              : await options.mcpServerSignIn.saveClient?.(
                  extensionId,
                  componentId,
                  signIn.setup,
                  principalKind,
                );
          return response(
            view ?? {
              kind: "refused",
              reason: "unavailable",
              message: "Client setup is unavailable on this host.",
            },
            200,
            origin,
          );
        }
        if (signIn.kind === "configure-client") {
          if (!actsAsHostPerson(principalKind))
            return response(
              failure("unauthorized", "Set up the client from the Octant window on this host."),
              401,
              origin,
            );
          return response(
            await options.mcpServerSignIn.configureClient(
              extensionId,
              componentId,
              signIn.registration,
              principalKind,
            ),
            200,
            origin,
          );
        }
        if (signIn.kind === "status") {
          return response(
            device === undefined
              ? await options.mcpServerSignIn.status(extensionId, componentId, principalKind)
              : await options.mcpServerSignIn.status(
                  extensionId,
                  componentId,
                  principalKind,
                  device,
                ),
            200,
            origin,
          );
        }
        if (signIn.kind === "begin") {
          return response(
            signIn.googleAccess !== undefined
              ? await options.mcpServerSignIn.begin(
                  extensionId,
                  componentId,
                  principalKind,
                  actor,
                  device,
                  signIn.googleAccess,
                )
              : device === undefined
                ? await options.mcpServerSignIn.begin(
                    extensionId,
                    componentId,
                    principalKind,
                    actor,
                  )
                : await options.mcpServerSignIn.begin(
                    extensionId,
                    componentId,
                    principalKind,
                    actor,
                    device,
                  ),
            200,
            origin,
          );
        }
        if (signIn.kind === "poll") {
          return response(
            device === undefined
              ? await options.mcpServerSignIn.poll(
                  extensionId,
                  componentId,
                  signIn.attemptId,
                  principalKind,
                )
              : await options.mcpServerSignIn.poll(
                  extensionId,
                  componentId,
                  signIn.attemptId,
                  principalKind,
                  device,
                ),
            200,
            origin,
          );
        }
        return response(
          await options.mcpServerSignIn.signOut(extensionId, componentId, principalKind, actor),
          200,
          origin,
        );
      } catch {
        return response(failure("failed", "The sign-in could not be read."), 500, origin);
      }
    }
    if (url.pathname === "/api/extensions/connections") {
      if (options.mcpServerConnections === undefined) {
        return response(failure("unavailable", "Server connections are unavailable."), 503, origin);
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let connection;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        connection = decodeMcpServerConnectionRequest(body.value);
      } catch {
        return response(failure("invalid", "The connection request is invalid."), 400, origin);
      }
      // A device the host's own person paired is judged as a local window is.
      const principalKind = principalActsAsHostPerson(principalContext.principal)
        ? "local-window"
        : "remote-device";
      // Reconnect drops a live session on this host, so it is a person's act
      // at this machine; a paired device reads the state only.
      if (connection.kind === "reconnect" && principalKind !== "local-window") {
        return response(
          failure("unauthorized", "Reconnect a server from the Octant window on this host."),
          401,
          origin,
        );
      }
      // The sign-in routes refuse everyone else, so naming a server to them
      // would offer what they cannot do.
      if (connection.kind === "thread-sign-in" && principalKind !== "local-window") {
        return response(
          failure("unauthorized", "Sign in to a server from the Octant window on this host."),
          401,
          origin,
        );
      }
      try {
        if (connection.kind === "thread-sign-in") {
          return response(
            (await options.mcpServerConnections.forThread?.(connection)) ?? { servers: [] },
            200,
            origin,
          );
        }
        return response(
          connection.kind === "list"
            ? await options.mcpServerConnections.list()
            : await options.mcpServerConnections.reconnect(
                String(connection.extensionId),
                String(connection.componentId),
              ),
          200,
          origin,
        );
      } catch {
        return response(
          failure("failed", "The server connections could not be read."),
          500,
          origin,
        );
      }
    }
    if (url.pathname === "/api/extensions/discovered") {
      // What another tool on this computer knows is read for a local window
      // only, like the folder import it leads to; a paired device sees none
      // of it. Adding a found server is the same act as adding one by hand.
      if (!principalActsAsHostPerson(principalContext.principal)) {
        return response(
          failure(
            "unauthorized",
            "Finding servers on this computer requires the Octant window on it.",
          ),
          401,
          origin,
        );
      }
      if (options.agentToolingDiscovery === undefined) {
        return response(
          failure("unavailable", "Finding servers on this computer is unavailable."),
          503,
          origin,
        );
      }
      const body = await readBody(request, maximumBodySize);
      if (body.kind === "too-large") {
        return response(failure("invalid", "Extension request is too large."), 413, origin);
      }
      let discovered;
      try {
        if (body.kind !== "ok") throw new Error("invalid");
        discovered = decodeDiscoveredAgentToolingRequest(body.value);
      } catch {
        return response(failure("invalid", "The request is invalid."), 400, origin);
      }
      if (discovered.kind === "compaction-defaults") {
        try {
          return response(await options.agentToolingDiscovery.compactionDefaults(), 200, origin);
        } catch {
          return response(
            failure("failed", "The other tools' files could not be read."),
            500,
            origin,
          );
        }
      }
      if (discovered.kind === "list") {
        try {
          return response(await options.agentToolingDiscovery.list(), 200, origin);
        } catch {
          return response(
            failure("failed", "The other tools' files could not be read."),
            500,
            origin,
          );
        }
      }
      if (discovered.kind === "add-server") {
        const found = options.agentToolingDiscovery.server(discovered.id);
        if (found === undefined || options.userAddedMcpServers === undefined) {
          return response(
            failure("stale", "That server is no longer listed. Look again."),
            404,
            origin,
          );
        }
        const refusal = options.agentToolingDiscovery.refusal(discovered.id);
        if (refusal !== undefined) {
          const names = refusal.names.join(", ");
          return response(
            failure(
              "invalid",
              refusal.kind === "unsupported-placeholders"
                ? `Octant does not copy ${names} into this server's command or address. Add it by hand with the value filled in.`
                : `This server needs a value for ${names}. Add it by hand and enter it there.`,
            ),
            400,
            origin,
          );
        }
        return addUserMcpServer(
          options.service,
          options.userAddedMcpServers,
          found,
          request.signal,
          origin,
          actor,
        );
      }
    }
    if (
      url.pathname !== "/api/extensions/inspect" &&
      url.pathname !== "/api/extensions/preview" &&
      url.pathname !== "/api/extensions/state" &&
      url.pathname !== "/api/extensions/lifecycle" &&
      url.pathname !== "/api/extensions/skills"
    ) {
      return undefined;
    }
    const body = await readBody(request, maximumBodySize);
    if (body.kind === "too-large") {
      return response(failure("invalid", "Extension request is too large."), 413, origin);
    }
    if (body.kind === "invalid") {
      return response(failure("invalid", "Extension request body is invalid."), 400, origin);
    }
    let command: ExtensionCommand;
    try {
      command = decodeExtensionCommand(body.value);
    } catch {
      return response(failure("invalid", "Extension command is invalid."), 400, origin);
    }
    if (
      (url.pathname === "/api/extensions/inspect" && command.kind !== "inspect-package") ||
      (url.pathname === "/api/extensions/preview" && command.kind !== "preview-package") ||
      (url.pathname === "/api/extensions/state" && command.kind !== "query-effective-state") ||
      (url.pathname === "/api/extensions/lifecycle" && !isLifecycleCommand(command)) ||
      (url.pathname === "/api/extensions/skills" && command.kind !== "reconcile-skills")
    ) {
      return response(
        failure("invalid", "Extension command is unavailable on this route."),
        400,
        origin,
      );
    }
    if (!principalActsAsHostPerson(principalContext.principal)) {
      // Remote forwarding never admits these, and the route refuses them too,
      // so no path from a paired device installs, trusts, or switches on a
      // package.
      if (url.pathname === "/api/extensions/lifecycle") {
        return response(
          failure("unauthorized", "Changing a package requires the Octant window on this host."),
          401,
          origin,
        );
      }
      // Skills are read from and written to folders on this computer. Only
      // the listener's forward list kept a restricted device from them; the
      // route now forwards for the host's own person, so it refuses the rest.
      if (url.pathname === "/api/extensions/skills") {
        return response(
          failure("unauthorized", "Skills are managed by the host's own person."),
          401,
          origin,
        );
      }
    }
    try {
      return response(await options.service.execute(command, request.signal, actor), 200, origin);
    } catch {
      return response(failure("failed", "Extension command failed."), 500, origin);
    }
  };
}

function isLifecycleCommand(command: ExtensionCommand): boolean {
  return (
    command.kind === "install-package" ||
    command.kind === "update-package" ||
    command.kind === "rollback-package" ||
    command.kind === "uninstall-package" ||
    command.kind === "set-source-trust" ||
    command.kind === "trust-new-publisher" ||
    command.kind === "forget-publisher" ||
    command.kind === "set-plugin-desired" ||
    command.kind === "set-component-desired" ||
    command.kind === "review-skill" ||
    command.kind === "trust-skill-source" ||
    command.kind === "set-skill-desired" ||
    command.kind === "select-skill-collision" ||
    command.kind === "reconcile-skills"
  );
}

async function readBody(
  request: Request,
  maximumBodySize: number,
): Promise<
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "invalid" }
  | { readonly kind: "too-large" }
> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maximumBodySize) {
    return { kind: "too-large" };
  }
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength === 0) return { kind: "invalid" };
    if (bytes.byteLength > maximumBodySize) return { kind: "too-large" };
    return { kind: "ok", value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { kind: "invalid" };
  }
}

function failure(
  category:
    | "invalid"
    | "unauthorized"
    | "blocked"
    | "stale"
    | "unavailable"
    | "interrupted"
    | "waiting"
    | "failed",
  message: string,
): ExtensionCommandResult {
  return { kind: "extension-command-failed", failure: { category, message } };
}

function response(
  value:
    | ExtensionCommandResult
    | ExtensionSnapshot
    | ReadonlyArray<ExtensionApproval>
    | ReadonlyArray<ExtensionToolGrant>
    | { readonly accepted: boolean }
    | { readonly revoked: boolean }
    | DiscoveredAgentToolingListing
    | RuntimeCompactionDefaults
    | McpServerSignInView
    | McpServerSignInRelayResult
    | ConnectorAccessView
    | McpServerConnectionListing
    | McpServerReconnectResult
    | ExtensionProjectPinListing
    | ThreadMcpDiagnosticsView
    | ConnectorOfferProposalList
    | ConnectorOfferProposalDecisionResult
    | ConnectorAppToolCallOutcome
    | ConnectorAppHostOutcome
    | CreateSkillResult,
  status: number,
  origin: string | null,
) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders(origin) },
  });
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin ?? "",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-octant-window-capability",
  };
}

function hasExactKeys(
  value: unknown,
  expected: readonly string[],
): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

/**
 * Adds a server the person named: the host writes its package, then installs,
 * trusts and switches it on as one act, because the person just asked for
 * exactly that; the ladder still records each step.
 */
async function addUserMcpServer(
  service: ExtensionRouteService,
  store: {
    add(request: UserAddedMcpServerRequest): Promise<{ readonly source: ExtensionSource }>;
    remove(sourceRef: string): Promise<void>;
  },
  added: UserAddedMcpServerRequest,
  signal: AbortSignal,
  origin: string | null,
  actor: EventActor,
): Promise<Response> {
  let source: ExtensionSource;
  try {
    source = (await store.add(added)).source;
  } catch (error) {
    // Like every other extension command, a refusal is a typed result the
    // client decodes, so it travels as a 200 and the dialog can show the
    // host's own words. The failure vocabulary has no "conflict", so a taken
    // name is an invalid request.
    if (error instanceof UserAddedMcpServerError) {
      const category =
        error.category === "unavailable"
          ? "unavailable"
          : error.category === "failed"
            ? "failed"
            : "invalid";
      return response(failure(category, error.message), 200, origin);
    }
    return response(failure("invalid", "The server could not be added."), 200, origin);
  }
  // `add` wrote and registered the package, so any refusal or failure before
  // it is installed removes it again; otherwise the same name would report a
  // conflict on every retry.
  const abandon = async (result: ExtensionCommandResult) => {
    if ("sourceRef" in source) await store.remove(source.sourceRef).catch(() => undefined);
    return response(result, 200, origin);
  };
  let inspected: ExtensionCommandResult;
  try {
    inspected = await service.execute({ kind: "inspect-package", source }, signal);
  } catch {
    return await abandon(failure("failed", "The server could not be inspected."));
  }
  if (inspected.kind !== "package-inspected") return await abandon(inspected);
  const entry = inspected.preview.entry;
  let installed: ExtensionCommandResult;
  try {
    installed = await service.execute(
      {
        kind: "install-package",
        extensionId: entry.extensionId,
        packageId: entry.packageId,
        version: entry.version,
        digest: entry.digest,
        // The person just typed this server in, so their one confirmation
        // installs, trusts and turns it on, as the one-step install of any
        // plugin does; the journal still records each step. With Add only
        // the server is installed and the other two steps stay theirs.
        ...(added.installOnly === true ? {} : { trust: true, enable: true }),
      },
      signal,
      actor,
    );
  } catch {
    return await abandon(failure("failed", "The server could not be installed."));
  }
  if (installed.kind !== "extension-state-updated") return await abandon(installed);
  const current = installed;
  const installedState = current.snapshot.packages.find(
    (candidate) => candidate.extensionId === entry.extensionId,
  );
  const addedComponent = installedState?.components.find(
    (component) => component.component.kind === "mcp-server",
  );
  return response(
    {
      ...current,
      addedPackage: {
        extensionId: entry.extensionId,
        ...(addedComponent === undefined ? {} : { componentId: addedComponent.component.id }),
      },
    },
    200,
    origin,
  );
}
