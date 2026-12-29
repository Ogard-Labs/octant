import { THREAD_REMOTE_ACTION } from "@octant/contracts/thread-protocol";
import { DEVICE_ACCESS_LEVEL_REFUSED_REASON } from "@octant/contracts/remote-access";
import {
  PAIRED_THREAD_SECRETS_PATH,
  THREAD_SECRETS_PATH,
} from "./threadSecrets/threadSecretRoutes";
import { THREAD_READ_POSITIONS_PATH } from "@octant/contracts/thread-read-positions";
import { authorizePrincipalAction } from "@octant/domain";
import { ACTIVE_WORK_PATH } from "./activeWork/activeWorkRoutes";
import { FORGE_ACCOUNTS_PATH } from "./forges/forgeAccounts";
import { removeImageMetadata } from "./attachments/imageMetadataRemoval";
import { NEW_DEVICE_ALERTS_PATH } from "./hub/newDeviceAlertRoutes";
import { THREAD_MOVE_REQUEST_ROUTES } from "./hub/threadMoveRequestRoutes";
import {
  principalAccessLevel,
  principalActsAsHostPerson,
  principalAuthorityKind,
  type ClientPrincipal,
} from "./clientPrincipal";
import {
  bindPrincipalRouteContext,
  resolvePrincipalRouteContext,
  type PrincipalRouteContext,
} from "./principalRouteContext";

export interface AuthenticatedProductDispatchHandoff {
  readonly request: Request;
  readonly principal: ClientPrincipal;
  /** What the person called an outside agent; only its grant's session names one. */
  readonly agentName?: string;
  readonly abortSignal?: AbortSignal;
  readonly authorityEnded?: AbortSignal;
  readonly sessionNow?: () => number;
  readonly freshness?: "current" | "rotation-due";
  readonly requestFacts?: unknown;
}

export interface AuthenticatedProductDispatchOptions {
  readonly dispatch: (
    request: Request,
    context: PrincipalRouteContext,
  ) => Response | undefined | Promise<Response | undefined>;
}

/**
 * Adapt the remote authentication handoff to the existing product route
 * chain. Authentication is complete before this function runs; it binds the
 * verified principal, applies the least-authority catalog, and then lets the
 * route/service re-check mode, Project, thread, root, and approval state.
 */
export function createAuthenticatedProductDispatch(
  options: AuthenticatedProductDispatchOptions,
): (handoff: AuthenticatedProductDispatchHandoff) => Promise<Response | undefined> {
  return async (handoff) => {
    // A device the host's own person paired is that person: every route the
    // private listener forwards reaches its handler, as it does for a local
    // window, and the handler's own authority checks decide. Any other device
    // session is held to the catalogue, where an uncatalogued action fails closed.
    // A device the person paired below Full is held there too, and a read-only
    // one to the catalogue's reads.
    if (!principalActsAsHostPerson(handoff.principal)) {
      const classified = classifyProductAction(handoff.request);
      const accessLevel = principalAccessLevel(handoff.principal);
      // The extension approval route accepts an exact list command and a
      // separate decision command on the same POST endpoint.
      const action =
        accessLevel === "read-only" &&
        classified === "extension.tool-call.answer-once" &&
        (await listsExtensionToolApprovals(handoff.request))
          ? "settings.read-non-secret"
          : classified;
      const decision = authorizePrincipalAction({
        principalKind: principalAuthorityKind(handoff.principal),
        action: action ?? "",
        ...(accessLevel === undefined ? {} : { accessLevel }),
      });
      if (decision.kind === "deny") return unauthorizedResponse(accessLevel !== undefined);
    }

    const context = resolvePrincipalRouteContext({
      request: handoff.request,
      principal: handoff.principal,
      ...(handoff.agentName === undefined ? {} : { agentName: handoff.agentName }),
      ...(handoff.abortSignal === undefined ? {} : { abortSignal: handoff.abortSignal }),
      ...(handoff.authorityEnded === undefined ? {} : { authorityEnded: handoff.authorityEnded }),
      ...(handoff.sessionNow === undefined ? {} : { sessionNow: handoff.sessionNow }),
    });
    bindPrincipalRouteContext(handoff.request, context);
    const cleaned = await withoutImageMetadata(handoff.request, handoff.principal);
    if (cleaned.status === "refused") return refusedImageResponse();
    const internalRequest = makeLoopbackDispatchRequest(cleaned.request);
    bindPrincipalRouteContext(internalRequest, context);
    return options.dispatch(internalRequest, context);
  };
}

async function listsExtensionToolApprovals(request: Request): Promise<boolean> {
  try {
    const body: unknown = await request.clone().json();
    return (
      typeof body === "object" &&
      body !== null &&
      "kind" in body &&
      body.kind === "list" &&
      Object.keys(body).length === 1
    );
  } catch {
    return false;
  }
}

/** Map only the bounded authenticated web product surface to catalogued actions. */
export function classifyProductAction(request: Request): string | undefined {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const path = url.pathname;

  // Private credential entry and saved-command runs are never catalogued
  // actions for restricted, read-only, or hub-introduced devices: a device the
  // host's person paired at Full bypasses this catalogue, and each route
  // re-checks its own principal and session standing.
  if (
    path === "/api/credential-requests" ||
    path === "/api/secret-stores/command-bindings" ||
    path === THREAD_SECRETS_PATH ||
    path === PAIRED_THREAD_SECRETS_PATH
  )
    return undefined;

  const harnessSession =
    /^\/api\/native-harness\/sessions\/[^/]+(?:\/(approvals|questions))?$/.exec(path);
  if (harnessSession !== null) {
    if (harnessSession[1] === undefined)
      return method === "GET" ? "project.overview.read" : undefined;
    return method === "POST" ? "agent-run.request.answer-once" : undefined;
  }
  // A thread's move card is answered by whoever may answer the thread's
  // approvals; the route itself keeps adopting a limited thread to the person.
  if (path === THREAD_MOVE_REQUEST_ROUTES.read)
    return method === "GET" ? "project.overview.read" : undefined;
  if (path === THREAD_MOVE_REQUEST_ROUTES.commands)
    return method === "POST" ? "agent-run.request.answer-once" : undefined;
  if (path.startsWith("/api/chat/")) {
    if (method === "POST" && (path.endsWith("/commands") || path === "/api/chat/attachments")) {
      return THREAD_REMOTE_ACTION.sendText;
    }
    if (method === "GET" || method === "HEAD") return "project.overview.read";
    return undefined;
  }
  // Every connected device is told when a new device joins; a read only.
  if (path === NEW_DEVICE_ALERTS_PATH) {
    return method === "GET" ? "project.overview.read" : undefined;
  }
  if (path === "/api/machine/changes") {
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  if (path.startsWith("/api/work/")) {
    if (
      method === "POST" &&
      (path === "/api/work/coordinator/commands" ||
        path === "/api/work/coordinator/proposals/commands")
    ) {
      return undefined;
    }
    if (method === "POST" && path === "/api/work/board") return "project.overview.read";
    // Staging a picture is the first half of sending the thread a turn.
    if (method === "PUT" && path === "/api/work/attachments")
      return THREAD_REMOTE_ACTION.updateDocument;
    if (method === "POST") return THREAD_REMOTE_ACTION.updateDocument;
    if (method === "GET" || method === "HEAD") return "project.overview.read";
    return undefined;
  }
  if (path.startsWith("/api/code/")) {
    // The host's logins are outside the Project overview read grant.
    if (path === FORGE_ACCOUNTS_PATH) return undefined;
    // Debugging runs the program on the host and shows what it holds, which
    // stays with the host's own person. A device that person paired never
    // reaches this catalogue; for every device session that does, no remote
    // action starts, controls, or observes a session, whatever the method.
    if (path.startsWith("/api/code/debug/")) return undefined;
    // Host worktrees live on this computer's disk; only a local window or Full
    // host-person paired device reaches them (bypassing this catalogue).
    if (path === "/api/code/host-worktrees" || path.startsWith("/api/code/host-worktrees/")) {
      return undefined;
    }
    if (method === "POST" && path === "/api/code/board") return "project.overview.read";
    if (
      method === "POST" &&
      (path === "/api/code/pull-request-reviews/project/query" ||
        path === "/api/code/pull-request-reviews/thread/query" ||
        path === "/api/code/pull-request-reviews/pr/query" ||
        // A paired phone reads guides; writing one and Viewed stay with a local window.
        path === "/api/code/pull-request-guides/query")
    ) {
      return "project.overview.read";
    }
    if (method === "POST" && path === "/api/code/evidence/batch") {
      return "project.overview.read";
    }
    if (method === "PUT" && path === "/api/code/evidence")
      return THREAD_REMOTE_ACTION.planCheckoutTurn;
    if (method === "PUT" && path === "/api/code/attachments")
      return THREAD_REMOTE_ACTION.planCheckoutTurn;
    if (method === "POST" && path.includes("/threads")) return THREAD_REMOTE_ACTION.createCheckout;
    // Local servers is a catalogued authority of its own, so it must not
    // ride in on the checkout turn action. Admission is granted at the surface's
    // least authority; the service re-derives the actor from the bound
    // principal and the domain policy still keeps a leftover Stop on the host.
    if (method === "POST" && path === "/api/code/local-servers/commands") {
      return THREAD_REMOTE_ACTION.listServers;
    }
    // A person's Desktop tab watches and operates the thread's leased desktop.
    // The route re-derives the person from the bound principal and the lease
    // service re-checks the thread on every request, frames included.
    if (
      method === "POST" &&
      (path === "/api/code/desktops" || path === "/api/code/desktops/frame")
    ) {
      return THREAD_REMOTE_ACTION.operateDesktop;
    }
    // Language services are a read of a thread the device already reaches.
    // Syncing the editor's open documents feeds that read and writes nothing,
    // so both ride on the read action; the service re-checks reach, the
    // thread, and the checkout, and the launch policy refuses any server that
    // would run repository tooling for a device.
    if (
      method === "POST" &&
      (path === "/api/code/language/read" || path === "/api/code/language/documents")
    ) {
      return THREAD_REMOTE_ACTION.readLanguage;
    }
    // A device confirming an action it asked for; the route itself admits
    // only a device the host's person paired, at Full or Approve and steer.
    if (method === "POST" && path.startsWith("/api/code/operation-approvals/")) {
      return THREAD_REMOTE_ACTION.approveOwnAction;
    }
    if (method === "POST" && path.endsWith("/commands"))
      return THREAD_REMOTE_ACTION.planCheckoutTurn;
    if (method === "GET" || method === "HEAD") return "project.overview.read";
    return undefined;
  }
  if (path.startsWith("/api/projects/")) {
    // Project memory confirmation cards belong to the host's person at Full;
    // restricted, read-only, and hub-introduced devices never list or decide them.
    if (path === "/api/projects/memory/proposals") return undefined;
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  // Load figures are a read of this host, the same authority as reading its
  // projects. A paired device that does not already have that authority is
  // refused by the route, which returns no figures.
  if (path === "/api/host/resources" && method === "GET") return "project.overview.read";
  // Search across modes reads what each mode's own GETs already read under
  // the overview grant, and only among the threads each mode lists.
  if (path === "/api/search" && method === "GET") return "project.overview.read";
  // Active work reads what each mode's own lists already read under the
  // overview grant, narrowed to the caller by its route.
  if (path === ACTIVE_WORK_PATH && method === "GET") return "project.overview.read";
  // Sync status is a read of this host with nothing to act on; setting up,
  // joining, and revoking stay on the host's own membership routes.
  if (path === "/api/replica-sync/status" && method === "GET") return "project.overview.read";
  if (path.startsWith("/api/context/")) {
    // Inspect and commands share one POST-only handler, so only an exact path
    // separates them: inspect returns a context snapshot, while commands
    // mutate the harness and stay denied for a remote device. Admission is
    // still only forwarding: the route authenticates the window and refuses
    // any window identity supplied by the caller before answering.
    if (method === "POST" && path === "/api/context/inspect") return "project.overview.read";
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  if (path.startsWith("/api/preview/")) {
    // Preview routes all use POST; only read-only preview lifecycle operations
    // map to `preview.open-authorized`. File writes (`/text`) and host-local
    // native handoffs (`/handoff`) stay uncatalogued for restricted devices.
    if (
      method === "POST" &&
      (path === "/api/preview/open" ||
        path === "/api/preview/refresh" ||
        path === "/api/preview/chunks" ||
        path === "/api/preview/cancel")
    ) {
      return "preview.open-authorized";
    }
    return undefined;
  }
  if (path.startsWith("/api/artifacts")) {
    // The library gathers artifacts across every Project on this host, which is
    // wider than a window's own Project scope. A paired device is admitted to
    // read it and to nothing else here: the service clamps which Projects it
    // may see, and the one write on this surface — tagging a Canvas from a
    // window on this host — is not admitted for a remote device.
    if (method === "POST" && path === "/api/artifacts/library") {
      return "project.overview.read";
    }
    return undefined;
  }
  if (path.startsWith("/api/canvas/")) {
    // A Canvas's "Allow network" switch is the person's choice, and the proxy
    // its pages fetch through answers a frame on the host's own machine. A
    // device the person paired at Full never reaches this catalogue: it is the
    // person, and the route admits it. Neither is a read a restricted device is
    // given, although both are reached with GET.
    if (path === "/api/canvas/network-access" || path.startsWith("/api/canvas/network/")) {
      return undefined;
    }
    // Opening a shared snapshot is a read, and it is POST because the request
    // carries the snapshot it is opening. Denying it here made the audience
    // check unreachable for the only caller it exists for: a paired device is
    // exactly who a share names, and the route now evaluates the asking
    // principal against that audience rather than the owner. Minting and
    // revoking a share stay owner-only and stay denied for a remote device.
    if (method === "POST" && path === "/api/canvas/share-access") {
      return "project.overview.read";
    }
    // Asking for a running design's page is a read of that design: the route
    // runs the Canvas read check and hands back a ticket for one page load.
    if (method === "POST" && path === "/api/canvas/design-run") {
      return "project.overview.read";
    }
    // Redeeming a single-use design-run ticket over an authenticated device
    // session (direct or relayed) is a read of that design's rendered HTML.
    if (method === "GET" && path === "/api/canvas/design-page-document") {
      return "project.overview.read";
    }
    // A published page's snapshot is a read of a thread the device can open:
    // the route runs that thread's read check before it issues a ticket.
    if (method === "POST" && path === "/api/canvas/published-snapshot-run") {
      return "project.overview.read";
    }
    // A connector call's kept app is a read of a thread the device can open:
    // the route runs that thread's read check before it answers or tickets.
    if (method === "POST" && path === "/api/canvas/connector-app-run") {
      return "project.overview.read";
    }
    // The HTML file is a read of the Canvas the device can already open: the
    // route runs the same read check and sends the file to no one else. It is
    // POST because the request carries the theme the window draws designs in.
    // Its frame picture starts the host's browser, and the route refuses it
    // to a device.
    if (method === "POST" && path === "/api/canvas/html-file") {
      return "project.overview.read";
    }
    // Revising and refreshing change the Canvas, so they are a document
    // update, not a read, and a read-only device is refused them.
    if (
      method === "POST" &&
      (path.endsWith("/revise") || path.endsWith("/refresh") || path.endsWith("/refresh-cancel"))
    ) {
      return THREAD_REMOTE_ACTION.updateDocument;
    }
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  if (path === "/api/providers/bootstrap") {
    return method === "GET" || method === "HEAD" ? "provider.list-models" : undefined;
  }
  if (path.startsWith("/api/integrations/")) {
    if (method === "GET" || method === "HEAD") return "settings.read-non-secret";
    // Signing a connector in or out and its operations change something
    // through the connector, so they are their own action, not a read.
    if (
      method === "POST" &&
      (path.endsWith("/authentication/commands") ||
        path.endsWith("/operations") ||
        path.endsWith("/secrets"))
    ) {
      return "integration.command";
    }
    return undefined;
  }
  if (path.startsWith("/api/github/")) {
    // A paired user can explicitly confirm host-local GitHub authentication
    // lifecycle commands. Profiles, repository catalogue reads, and managed
    // clone routes carry no catalogued action so only a device the host's own
    // person paired at Full reaches them.
    if ((method === "GET" || method === "HEAD") && path === "/api/github/authentication") {
      return "settings.read-non-secret";
    }
    if (method === "POST" && path === "/api/github/authentication/commands") {
      return "integration.command";
    }
    return undefined;
  }
  if (path === "/api/conversation-inputs" || path === "/api/thread-next-messages")
    return method === "GET" ? "project.overview.read" : undefined;
  // The queue serves all three modes from one path and names the mode in the
  // command, so admission is at the least of their send actions. The queue
  // rechecks the device against the mode's own action before it accepts a
  // message and again before it dispatches one.
  if (path === "/api/thread-message-queue")
    return method === "GET" ? "project.overview.read" : undefined;
  if (path === "/api/thread-message-queue/commands")
    return method === "POST" ? THREAD_REMOTE_ACTION.sendText : undefined;
  // The Reply detail default and the threads' own levels: a presentation read,
  // never a write. Changing either is a settings replacement: a window's on the
  // shell route, a person-paired device's on the shell settings route, which
  // has no catalogued action and so stays closed to every other device.
  if (path === "/api/reply-detail") {
    return method === "GET" ? "settings.read-non-secret" : undefined;
  }
  if (path.startsWith("/api/speech/")) {
    // A paired device reads whether dictation is ready and sends a clip; the
    // route holds it to its own budget. Read-aloud has no remote action: only
    // a device the host's own person paired at Full reaches it, as a window
    // does, and the route holds it to its own budget (maintainer decision,
    // 2026-12-13).
    if (method === "GET" && path === "/api/speech/status") return "settings.read-non-secret";
    if (method === "POST" && path === "/api/speech/transcriptions") return "speech.transcribe";
    return undefined;
  }
  // The diagnostics export, its journal-growth read and the support bundle have
  // no action here: a device the host's own person paired takes them as a
  // local window does, and every other device session stays denied.
  if (path.startsWith("/api/diagnostics/")) return undefined;
  // Moving the person's own read position records what they looked at and
  // changes no thread; the route itself refuses a device its person did not pair.
  if (path === THREAD_READ_POSITIONS_PATH) {
    return method === "POST" ? "thread.read-position.move" : undefined;
  }
  if (path === "/api/threads/export") {
    // A thread export is a read of a thread the caller can already Open.
    // The service re-checks that Open and clamps to that one thread, so a
    // paired device never dumps the host.
    return method === "POST" ? "project.overview.read" : undefined;
  }
  if (path.startsWith("/api/video/")) {
    // Listing a thread's video jobs, minting a single-clip playback ticket,
    // and reading clip byte ranges are scoped reads of a thread the device
    // can already open. Stopping a job stays uncatalogued and local-only.
    if (
      (method === "GET" || method === "HEAD") &&
      (path === "/api/video/jobs" || path === "/api/video/clip")
    ) {
      return "project.overview.read";
    }
    if (method === "POST" && path === "/api/video/clip") {
      return "project.overview.read";
    }
    return undefined;
  }
  if (path === "/api/agent-grants" || path === "/api/agent-grants/threads") {
    // What each outside agent may do and which threads it started.
    return method === "GET" ? "settings.read-non-secret" : undefined;
  }
  if (path === "/api/agent-grants/revoke") {
    // Ending a grant only takes authority away, so a paired device may do it.
    return method === "POST" ? "agent-access.revoke" : undefined;
  }
  // A pending app sign-in: reading what it asks for changes nothing, and
  // denying it only refuses authority, so a Read only device may do both.
  // Approving it is the person's act at Full and names no catalogued action.
  if (path === "/api/agent-grants/sign-in-requests/read") {
    return method === "POST" ? "settings.read-non-secret" : undefined;
  }
  if (path === "/api/agent-grants/sign-in-requests/deny") {
    return method === "POST" ? "agent-access.revoke" : undefined;
  }
  if (path.startsWith("/api/automations")) {
    // Ordinary Automation Center mutations are remote-approvable per the
    // design's per-command policy; the route still re-checks host, Project,
    // and version before journaling.
    if (method === "POST" && path === "/api/automations/commands") return "automation.manage";
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  if (path.startsWith("/api/workflows/")) {
    // The route and the workflow service still refuse every device that is
    // not the host's person; this names what a request would be.
    if (method === "POST" && path === "/api/workflows/commands") return "automation.manage";
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  if (path.startsWith("/api/automation-notifications")) {
    // Honest delivery status and preference reads are non-secret. Preference
    // mutation stays local-window and is refused by the route for remote.
    return method === "GET" || method === "HEAD" ? "settings.read-non-secret" : undefined;
  }
  if (path.startsWith("/api/usage/")) {
    // Combined hub spoke usage is for a Full host-person paired device or local
    // window only; restricted, read-only, hub-introduced, and agent-grant
    // sessions fail closed here and again inside the route.
    if (path === "/api/usage/hub-members") return undefined;
    // Every Usage read is POST by construction — the routes answer 405 to any
    // other method — so admitting only GET/HEAD left the whole surface
    // unreadable from a paired browser. Reset and retain purge the host-wide
    // ledger and the local history reads the home folder: none has an action
    // here, so each stays denied for a device held to this catalogue. Admission is still only
    // forwarding: the route authenticates the window and scopes the read to
    // that window's Projects before answering.
    if (
      method === "POST" &&
      (path === "/api/usage/dashboard" ||
        path === "/api/usage/query" ||
        path === "/api/usage/diagnostics" ||
        path === "/api/usage/host-health" ||
        path === "/api/usage/export")
    ) {
      return "settings.read-non-secret";
    }
    return method === "GET" || method === "HEAD" ? "settings.read-non-secret" : undefined;
  }
  if (path.startsWith("/api/extensions/")) {
    // A paired device answers the MCP tool prompts its own turns raised. The
    // approval service limits it to those prompts and refuses a remembered
    // answer, so the action is approve once or deny.
    if (method === "POST" && path === "/api/extensions/tool-approvals") {
      return "extension.tool-call.answer-once";
    }
    // A connector app's tool call is not a read: it can change things through
    // its connector. The route admits only the host's own person, so it
    // carries no catalogued action, and only a local window or a device that
    // person paired at Full reaches it; Approve and steer, Read only, a
    // hub-introduced device and an agent grant are refused here first.
    if (method === "POST" && path === "/api/extensions/app-tool-calls") {
      return undefined;
    }
    // An app's other requests are held the same way: a message or a save
    // changes the thread or the host, and the route admits only the host's
    // own person, so no narrower device reaches it.
    if (method === "POST" && path === "/api/extensions/app-requests") {
      return undefined;
    }
    // The Extension API is POST-only — it answers 405 to any other method — so
    // a GET/HEAD-only classification denied every extension request the remote
    // route policy forwards. That forward list is otherwise the read subset:
    // lifecycle, skills, and tool grants are local-only, and
    // local folder import is never forwarded and stays local-window at the
    // route. Each of these five carries exactly one read command, or no body
    // at all for the snapshot. Admission is still only forwarding: the route
    // resolves the authenticated principal before answering.
    //
    // Inspect and preview take a caller-supplied source, so what keeps this
    // from becoming remote reach into arbitrary host directories is that a
    // `local-folder` source names an opaque registry reference rather than a
    // path: an unregistered one resolves to nothing, and registering one is
    // `import-local`, which is never forwarded and stays local-window.
    if (
      method === "POST" &&
      (path === "/api/extensions/inspect" ||
        path === "/api/extensions/preview" ||
        path === "/api/extensions/snapshot" ||
        path === "/api/extensions/state" ||
        path === "/api/extensions/thread-diagnostics")
    ) {
      return "settings.read-non-secret";
    }
    return method === "GET" || method === "HEAD" ? "settings.read-non-secret" : undefined;
  }
  if (path.startsWith("/api/browser/")) {
    // A companion client watches the page the host already opened and acts
    // inside it. Reading the thread's scope, its current context, and the
    // latest observation are reads; the action route carries the gestures.
    // Creating, releasing, cancelling, and stopping a browser session are not
    // listed, so they stay denied. The route re-derives the principal and
    // refuses every action kind that would drive the host rather than act
    // within its view.
    if (
      method === "POST" &&
      (path === "/api/browser/scope" ||
        path === "/api/browser/contexts/current" ||
        path === "/api/browser/contexts/inspect" ||
        path === "/api/browser/project-agent-pages")
    ) {
      return "browser.observe";
    }
    if (method === "POST" && path === "/api/browser/actions") return "browser.interact";
    if (method === "POST" && path === "/api/browser/approvals") return "browser.interact";
    return method === "GET" || method === "HEAD" ? "settings.read-non-secret" : undefined;
  }
  if (path === "/api/apple/xcode-build-data" || path.startsWith("/api/apple/xcode-build-data/")) {
    return undefined;
  }
  // Thread plans: paired devices may read a thread's active plan, while plan
  // mutations stay with a Full host-person paired device or local window.
  if (path === "/api/plans") {
    return method === "GET" || method === "HEAD" ? "project.overview.read" : undefined;
  }
  if (path === "/api/plans/commands") {
    return undefined;
  }
  // A thread's Goal, its loop and its Side Chat are the host's own person's:
  // a Full device passes without a catalogued action, every other is refused.
  if (
    path === "/api/goals" ||
    path === "/api/goals/commands" ||
    path === "/api/goal-loops" ||
    path === "/api/goal-loops/commands" ||
    path === "/api/side-chats/commands"
  ) {
    return undefined;
  }
  // Read-only `#` pull-request and issue search for the composer; thread-mention
  // commands are never forwarded and stay local-only.
  if (method === "POST" && path === "/api/thread-mentions/trackers") {
    return "project.overview.read";
  }
  // A checkout thread's Simulator or Android emulator. Its live screen and a
  // recorded screenshot are reads; discovery, actions and input operate it,
  // each still decided by the thread's access, with the device confirming
  // below Full access.
  if (
    method === "POST" &&
    (path === "/api/apple/screen-stream" ||
      path === "/api/apple/artifacts" ||
      path === "/api/android/screen-stream" ||
      path === "/api/android/artifacts")
  ) {
    return "simulator.observe";
  }
  if (method === "POST" && (path === "/api/apple/toolchain" || path === "/api/android/toolchain")) {
    return "simulator.operate";
  }
  if (
    path === "/api/agent-profiles" ||
    path.startsWith("/api/agent-profiles/") ||
    path.startsWith("/api/theme/") ||
    path.startsWith("/api/apple/") ||
    path.startsWith("/api/android/") ||
    path.startsWith("/api/computer-use/") ||
    path.startsWith("/api/zen")
  ) {
    return method === "GET" || method === "HEAD" ? "settings.read-non-secret" : undefined;
  }
  return undefined;
}

function unauthorizedResponse(byAccessLevel: boolean): Response {
  return Response.json(
    {
      category: "unauthorized",
      message: byAccessLevel
        ? "This device's access level does not allow that. The person can change it in Settings on the host."
        : "Remote action is not authorized.",
      ...(byAccessLevel ? { reasonCode: DEVICE_ACCESS_LEVEL_REFUSED_REASON } : {}),
    },
    {
      status: 403,
      headers: {
        "cache-control": "no-store",
        "content-type": "application/json; charset=utf-8",
      },
    },
  );
}

/**
 * A paired device's image reaches no route with its EXIF, XMP, IPTC, or
 * comments: a phone camera writes GPS coordinates and the device model into
 * every photo, and pickers differ in what they remove, so the host removes them
 * here, once, for every route that admits an image. The device's signed body
 * was checked before this; what the route stores is the cleaned image. An image
 * the host cannot read to its end, or whose bytes are not the type it names, is
 * refused rather than passed on.
 */
async function withoutImageMetadata(
  request: Request,
  principal: ClientPrincipal,
): Promise<
  { readonly status: "kept"; readonly request: Request } | { readonly status: "refused" }
> {
  const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (principal.kind !== "remote-device" || !mediaType?.startsWith("image/")) {
    return { status: "kept", request };
  }
  const removal = removeImageMetadata(new Uint8Array(await request.arrayBuffer()), mediaType);
  if (removal.status === "refused") return { status: "refused" };
  const headers = new Headers(request.headers);
  headers.set("content-length", String(removal.bytes.byteLength));
  return {
    status: "kept",
    request: new Request(request.url, {
      method: request.method,
      headers,
      body: removal.bytes,
      signal: request.signal,
    }),
  };
}

function refusedImageResponse(): Response {
  return Response.json(
    { category: "invalid", message: "The image could not be read, so it was not attached." },
    {
      status: 415,
      headers: {
        "cache-control": "no-store",
        "content-type": "application/json; charset=utf-8",
      },
    },
  );
}

/**
 * Existing product handlers deliberately reject non-loopback origins. Remote
 * authentication has already proved the configured remote origin, so dispatch
 * a loopback-shaped internal request while retaining the remote principal in
 * the bound context. The original request URL/headers never reach a product
 * handler and the signed path/query remain unchanged, as does the body apart
 * from an image's metadata.
 */
function makeLoopbackDispatchRequest(request: Request): Request {
  const source = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.set("host", "127.0.0.1");
  headers.set("origin", "http://127.0.0.1");
  if (request.body === null) {
    return new Request(`http://127.0.0.1${source.pathname}${source.search}`, {
      method: request.method,
      headers,
      signal: request.signal,
    });
  }
  const init = {
    method: request.method,
    headers,
    body: request.clone().body,
    signal: request.signal,
    duplex: "half" as const,
  } satisfies RequestInit & { duplex: "half" };
  return new Request(`http://127.0.0.1${source.pathname}${source.search}`, init);
}
