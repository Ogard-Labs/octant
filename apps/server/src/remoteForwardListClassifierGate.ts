import { THREAD_COMMAND_PATH } from "@octant/contracts/thread-protocol";
import { PROJECT_HOOK_RESULTS_PATH, RUN_PROJECT_HOOK_PATH } from "@octant/contracts";
import { PERSONAL_MOVE_COMMAND_PATH } from "@octant/contracts/thread-move-requests";
import {
  THREAD_VISITOR_LINK_SHARE_PATH,
  THREAD_VISITOR_LINK_STOP_PATH,
  THREAD_VISITOR_LINKS_PATH,
} from "@octant/contracts/thread-visitor-links";
import { classifyRemoteAction } from "@octant/domain";
import { classifyProductAction } from "./authenticatedProductRoutes";
import { createRemoteRoutePolicy, listDefaultRemoteAuthenticatedRoutes } from "./remoteRoutePolicy";

const GATE_ORIGIN = "https://octant.example:8443";

/**
 * Paths the private listener must never forward: host-wide ledger purges,
 * the desktop's support bundle save, and local-only administration.
 */
const LOCAL_ONLY_PROBES = [
  { path: "/api/diagnostics/bundle/save", method: "POST" },
  { path: "/api/host-control/export", method: "GET" },
  { path: RUN_PROJECT_HOOK_PATH, method: "POST" },
  { path: "/api/extensions/skill-folder-selection", method: "POST" },
  { path: "/api/extensions/worktree-folder-selection", method: "POST" },
  { path: "/api/extensions/import-local", method: "POST" },
  { path: "/api/shell/bootstrap", method: "POST" },
  { path: "/api/shell/commands", method: "POST" },
  { path: "/api/shell/launch-session", method: "POST" },
  { path: "/api/shell/local-session", method: "POST" },
  { path: "/api/desktop/window-authorities", method: "GET" },
  { path: "/api/desktop/provider-credentials/set", method: "POST" },
  { path: "/api/desktop/provider-sign-in/begin", method: "POST" },
  { path: "/api/desktop/provider-sign-in/poll", method: "POST" },
  { path: "/api/secret-stores/commands", method: "POST" },
  { path: "/api/secret-stores/settings", method: "GET" },
  { path: "/api/providers/discovery/locate-binary", method: "POST" },
  { path: "/api/providers/discovery/binary-receipts", method: "POST" },
  // Background stays with a window; stop, steer and message are forwarded.
  { path: "/api/agent-runs/observed/background", method: "POST" },
  { path: "/api/speech/local-engine", method: "GET" },
  { path: "/api/speech/local-engine", method: "POST" },
  { path: "/api/desktop/agent-access", method: "GET" },
  // The computer's whole visitor link list and the hub's switch. One thread's
  // links have a route of their own.
  { path: "/api/desktop/hub/visitors", method: "GET" },
  { path: "/api/desktop/hub/visitors", method: "POST" },
  { path: "/api/desktop/hub/visitors/share", method: "POST" },
  { path: "/api/desktop/hub/visitors/stop", method: "POST" },
  { path: "/api/desktop/agent-access/commands", method: "POST" },
  { path: "/api/thread-mentions/commands", method: "POST" },
] as const;

/**
 * Representative product paths under each forwarded prefix.
 */
const PRODUCT_PROBES = [
  { path: "/api/agent-grants", method: "GET" },
  { path: "/api/speech/synthesis", method: "POST" },
  { path: "/api/agent-runs/steer", method: "POST" },
  { path: "/api/agent-runs/observed/message", method: "POST" },
  { path: "/api/agent-grants/threads", method: "GET" },
  { path: "/api/agent-grants/revoke", method: "POST" },
  { path: "/api/chat/bootstrap", method: "GET" },
  { path: THREAD_COMMAND_PATH.text, method: "POST" },
  { path: "/api/chat/attachments", method: "POST" },
  // The smaller picture of an attachment, which a phone's transcript draws.
  {
    path: "/api/chat/attachments/00000000-0000-4000-8000-000000000001/picture?size=small",
    method: "GET",
  },
  { path: "/api/work/attachments/picture?size=small", method: "GET" },
  { path: "/api/code/attachments/picture?size=small", method: "GET" },
  { path: "/api/code/board", method: "POST" },
  { path: PROJECT_HOOK_RESULTS_PATH, method: "GET" },
  { path: "/api/work/board", method: "POST" },
  { path: "/api/chat/transcript-search?q=release", method: "GET" },
  { path: "/api/work/transcript-search?q=release", method: "GET" },
  { path: "/api/code/transcript-search?q=release", method: "GET" },
  { path: "/api/code/files/line-attribution", method: "GET" },
  { path: "/api/code/git/changes-since-message", method: "POST" },
  { path: "/api/search?q=release&scope=all", method: "GET" },
  {
    path: "/api/work/turns/window/00000000-0000-4000-8000-000000000001?limit=30",
    method: "GET",
  },
  {
    path: "/api/chat/threads/00000000-0000-4000-8000-000000000001/window?limit=30",
    method: "GET",
  },
  {
    path: "/api/code/threads/00000000-0000-4000-8000-000000000001/conversation/window?limit=20",
    method: "GET",
  },
  { path: "/api/code/evidence", method: "PUT" },
  { path: "/api/code/local-servers/commands", method: "POST" },
  { path: "/api/code/language/read", method: "POST" },
  { path: "/api/code/desktops", method: "POST" },
  { path: "/api/code/desktops/frame", method: "POST" },
  { path: "/api/code/language/documents", method: "POST" },
  { path: "/api/providers/bootstrap", method: "GET" },
  { path: "/api/github/authentication", method: "GET" },
  { path: "/api/github/authentication/commands", method: "POST" },
  { path: "/api/integrations/linear/authentication", method: "GET" },
  { path: "/api/integrations/linear/accounts", method: "GET" },
  { path: "/api/integrations/linear/authentication/commands", method: "POST" },
  { path: "/api/integrations/linear/operations", method: "POST" },
  { path: "/api/usage/dashboard", method: "POST" },
  { path: "/api/usage/query", method: "POST" },
  { path: "/api/usage/diagnostics", method: "POST" },
  { path: "/api/usage/host-health", method: "POST" },
  { path: "/api/usage/export", method: "POST" },
  { path: "/api/extensions/inspect", method: "POST" },
  { path: "/api/extensions/preview", method: "POST" },
  { path: "/api/extensions/snapshot", method: "POST" },
  { path: "/api/extensions/state", method: "POST" },
  { path: "/api/extensions/tool-approvals", method: "POST" },
  { path: "/api/extensions/app-tool-calls", method: "POST" },
  { path: "/api/extensions/app-requests", method: "POST" },
  { path: "/api/context/inspect", method: "POST" },
  {
    path: "/api/context/compaction?aggregateType=thread.checkout&aggregateId=00000000-0000-4000-8000-000000000001",
    method: "GET",
  },
  { path: "/api/browser/scope", method: "POST" },
  { path: "/api/browser/actions", method: "POST" },
  { path: "/api/automations/list", method: "GET" },
  { path: "/api/automations/commands", method: "POST" },
  { path: "/api/canvas/share-access", method: "POST" },
  { path: "/api/canvas/design-run", method: "POST" },
  {
    path: "/api/canvas/design-page-document?ticket=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    method: "GET",
  },
  { path: "/api/canvas/connector-app-run", method: "POST" },
  { path: "/api/canvas/html-file", method: "POST" },
  { path: "/api/agent-profiles", method: "GET" },
  { path: "/api/replica-sync/status", method: "GET" },
  { path: "/api/active-work", method: "GET" },
  {
    path: "/api/thread-message-queue?mode=chat&threadId=00000000-0000-4000-8000-000000000001",
    method: "GET",
  },
  { path: "/api/thread-message-queue/commands", method: "POST" },
  { path: "/api/plans?threadId=00000000-0000-4000-8000-000000000001", method: "GET" },
  { path: "/api/plans/commands", method: "POST" },
  { path: "/api/goals?threadId=00000000-0000-4000-8000-000000000001", method: "GET" },
  { path: "/api/goals/commands", method: "POST" },
  { path: "/api/goal-loops?threadId=00000000-0000-4000-8000-000000000001", method: "GET" },
  { path: "/api/goal-loops/commands", method: "POST" },
  { path: "/api/side-chats/commands", method: "POST" },
  { path: "/api/thread-mentions/trackers", method: "POST" },
  { path: "/api/thread-mentions/agents", method: "POST" },
  { path: "/api/android/toolchain", method: "POST" },
  { path: "/api/android/artifacts", method: "POST" },
  { path: "/api/android/screen-stream", method: "POST" },
  { path: "/api/usage/hub-members", method: "GET" },
  { path: PERSONAL_MOVE_COMMAND_PATH, method: "POST" },
  {
    path: `${THREAD_VISITOR_LINKS_PATH}?mode=chat&threadId=00000000-0000-4000-8000-000000000001`,
    method: "GET",
  },
  { path: THREAD_VISITOR_LINK_SHARE_PATH, method: "POST" },
  { path: THREAD_VISITOR_LINK_STOP_PATH, method: "POST" },
] as const;

export interface ForwardListClassifierMismatch {
  readonly path: string;
  readonly method: string;
  readonly reason:
    | "forwarded-local-host-required"
    | "local-only-forwarded"
    | "classified-remote-not-forwarded";
  readonly action?: string;
}

/**
 * Compare the default remote forward list with the product route classifier.
 *
 * The classifier is what holds a hub-introduced device and an agent grant: a
 * forwarded path must never classify as local-host-required for them. A
 * local-only path must never be forwarded. A classified remote-approvable
 * product path in the probe set must be forwarded, or the two lists have
 * drifted. A device the host's own person paired is not judged by the
 * classifier; it reaches every forwarded route, as a local window does.
 */
export function compareRemoteForwardListToClassifier(): ReadonlyArray<ForwardListClassifierMismatch> {
  const policy = createRemoteRoutePolicy({ origin: GATE_ORIGIN });
  const mismatches: Array<ForwardListClassifierMismatch> = [];
  const probes = [
    ...PRODUCT_PROBES,
    ...listDefaultRemoteAuthenticatedRoutes().flatMap((route) =>
      route.methods.map((method) => ({ path: route.match.path, method })),
    ),
  ];
  const seen = new Set<string>();
  for (const probe of probes) {
    const key = `${probe.method} ${probe.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const forwarded = isForwarded(policy, probe.path, probe.method);
    const action = classifyProductAction(productRequest(probe.path, probe.method));
    const remote = classifyRemoteAction(action ?? "");
    if (forwarded && remote.kind === "local-host-required") {
      mismatches.push({
        path: probe.path,
        method: probe.method,
        reason: "forwarded-local-host-required",
        ...(action === undefined ? {} : { action }),
      });
    }
    if (!forwarded && remote.kind === "remote-approvable") {
      mismatches.push({
        path: probe.path,
        method: probe.method,
        reason: "classified-remote-not-forwarded",
        ...(action === undefined ? {} : { action }),
      });
    }
  }

  for (const probe of LOCAL_ONLY_PROBES) {
    if (isForwarded(policy, probe.path, probe.method)) {
      mismatches.push({
        path: probe.path,
        method: probe.method,
        reason: "local-only-forwarded",
      });
    }
  }

  return mismatches;
}

export function defaultRemoteAuthenticatedRouteCount(): number {
  return listDefaultRemoteAuthenticatedRoutes().length;
}

function isForwarded(
  policy: ReturnType<typeof createRemoteRoutePolicy>,
  path: string,
  method: string,
): boolean {
  const decision = policy.inspect(productRequest(path, method));
  return decision.kind === "allow" && decision.surface === "authenticated-product";
}

function productRequest(path: string, method: string): Request {
  return new Request(`${GATE_ORIGIN}${path}`, {
    method,
    headers: {
      host: "octant.example:8443",
      origin: GATE_ORIGIN,
      "sec-fetch-site": "same-origin",
      ...(method === "GET" || method === "HEAD" ? {} : { "content-type": "application/json" }),
    },
  });
}
