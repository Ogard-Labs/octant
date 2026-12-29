import {
  THREAD_ROUTE,
  THREAD_HEADERS,
  THREAD_HEADERS_BY_ROUTE,
  THREAD_PROTOCOL,
} from "@octant/contracts/thread-protocol";
import {
  CONTINUE_ON_DESKTOP_PATH,
  CONTINUE_ON_PHONE_PATH,
} from "@octant/contracts/continue-on-desktop";
import {
  MOVE_PHONE_PATH,
  PERSONAL_MOVE_COMMAND_PATH,
  PERSONAL_MOVE_MAX_BYTES,
  PERSONAL_MOVE_PATH,
} from "@octant/contracts/thread-move-requests";
import {
  THREAD_VISITOR_LINK_SHARE_PATH,
  THREAD_VISITOR_LINK_STOP_PATH,
  THREAD_VISITOR_LINKS_PATH,
} from "@octant/contracts/thread-visitor-links";
import {
  PERSON_MEMORY_SYNC_MAX_BYTES,
  PERSON_MEMORY_SYNC_PATH,
} from "@octant/contracts/person-memory";
import { THREAD_READ_POSITIONS_PATH } from "@octant/contracts/thread-read-positions";
import {
  ISSUE_ACTION_CONTEXT_PATH,
  ISSUE_ACTIONS_PATH,
  MAX_ISSUE_ACTION_REQUEST_BYTES,
} from "@octant/contracts/issue-actions";
import { AGENT_MENTION_MAX_RESPONSE_BYTES } from "@octant/contracts/agent-mentions";
import { AGENT_OAUTH_ROUTES, AGENT_PROOF_HEADER } from "@octant/contracts/agent-access";
import { SPEECH_SYNTHESIS_MAX_AUDIO_BYTES } from "@octant/contracts";
import { CANVAS_DESIGN_PAGE_PATH } from "@octant/contracts/canvas";
import { CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES } from "@octant/contracts/connector-apps";
import {
  CODE_OWNER_UNLOCKED_MERGE_PATHS,
  ATTACHMENT_MEDIA_TYPE_PATTERN,
  FOLDERLESS_ATTACHMENT_MEDIA_TYPES,
  CHECKOUT_ATTACHMENT_MEDIA_TYPES,
  HUB_WAKE_MAX_SPOKES,
  HUB_PUSH_BODY_MAX_BYTES,
  HUB_WAKE_MAX_TIMES_PER_SPOKE,
  HUB_WINDOW_NOTE_HEADER,
  MAX_BROWSER_RECORDING_BYTES,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
  THREAD_IMAGE_CHUNK_BYTES,
  MAX_FOLDER_ATTACHMENT_BYTES,
  OWNER_IDENTITY_KEY_HEADER,
  OWNER_SESSION_HEADER,
  OWNER_UNLOCK_HEADER,
  PUBLIC_FORWARD_MAX_WIRE_BYTES,
  WEBHOOK_DELIVERY_MAX_WIRE_BYTES,
  WEBHOOK_ENDPOINTS_MAX_WIRE_BYTES,
  PROJECT_HOOK_RESULTS_PATH,
  REMOTE_SERVER_PROXY_RELAYED,
  REMOTE_SERVER_PROXY_RELAYED_HEADER,
  SHELL_SETTINGS_PATH,
  VISITOR_FETCH_ANSWER_MAX_BYTES,
  REPO_LESSON_PATH,
  SERVICE_OFFERS_DECIDE_PATH,
  SERVICE_OFFERS_PATH,
  SERVICE_OFFER_DECISION_MAX_BYTES,
  FOLDER_ATTACHMENT_MEDIA_TYPES,
  RELAYED_ADMIN_REFUSED,
  MAX_PEER_THREAD_ACT_BODY_BYTES,
} from "@octant/contracts";
import { REPOSITORY_BOOTSTRAP_LAND_FILES_MAX_BODY_BYTES } from "@octant/contracts/repository-bootstrap";
import { CANVAS_DESIGN_PAGE_POLICY, isConnectorAppPagePolicy } from "./canvas/canvasDesignPage";
import { AGENT_SIGN_IN_PAGE_POLICY, isAgentSignInPagePolicy } from "./agentAccess/agentSignInPage";
import { HUB_LINK_HEADER, HUB_PEER_KEY_HEADER } from "./hub/hubLink";
import { ACTIVE_WORK_PATH } from "./activeWork/activeWorkRoutes";
import { FORGE_ACCOUNTS_PATH } from "./forges/forgeAccounts";
import { PENDING_REQUESTS_PATH } from "./pendingRequestRoutes";
import { REVIEW_FLOWS_MAX_BODY_BYTES, REVIEW_FLOWS_PATH } from "./reviewFlows/reviewFlowsRoutes";
import { THREAD_MOVE_REQUEST_ROUTES } from "./hub/threadMoveRequestRoutes";
import { NEW_DEVICE_ALERTS_PATH } from "./hub/newDeviceAlertRoutes";
import { PAIRED_DEVICE_PROVIDER_CREDENTIAL_PATHS } from "./providers/providerCredentialRoutes";
import { PAIRED_DEVICE_PROVIDER_SIGN_IN_PATHS } from "./providers/oauth/providerDeviceSignInRoutes";
import { PAIRED_DEVICE_ADMINISTRATION_ROUTES } from "./remote/localDeviceAdministrationRoutes";
import { PAIRED_DEVICE_ACCESS_ACTIVITY_ROUTES } from "./remote/accessActivityRoutes";
import { THREAD_LIST_PATH } from "@octant/contracts/thread-list";
import { PAIRED_THREAD_SECRETS_PATH } from "./threadSecrets/threadSecretRoutes";
import { MAX_EDITABLE_CODE_FILE_BYTES } from "./checkout/codeFileService";
import { withAdmissionRelease } from "./remote/remoteAdmissionPolicy";
import { carriesWebSocketUpgrade } from "./webSocketRelay";

const DEFAULT_BODY_BYTES = 1_048_576;
/**
 * The largest ordinary answer the gateway passes to a paired device unless a
 * route sets its own (maintainer decision, 2026-12-13: raised from 8 MiB).
 * The listener forwards an answer in chunks and keeps no copy, but a route
 * builds its answer whole, and that body stays in memory until a slow device
 * has read it. The listener admits `DEFAULT_CONCURRENT_REQUESTS` (32)
 * requests at once, so 32 MiB bounds ordinary answers in flight at 1 GiB.
 * 64 MiB was rejected: 2 GiB is more than a small always-on host (an 8 GiB Mac
 * mini, a small Linux server) should give to answers. The bounded thread list
 * keeps everyday answers far below it; this is a ceiling, not a target.
 */
export const REMOTE_DEFAULT_RESPONSE_MAX_BYTES = 32 * 1_024 * 1_024;
const DEFAULT_RESPONSE_BYTES = REMOTE_DEFAULT_RESPONSE_MAX_BYTES;
/** Media types a product route streams: framed frames, NDJSON events, server-sent events. */
const STREAMED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "application/x-ndjson",
  "application/octet-stream",
  "text/event-stream",
]);
const DEFAULT_CONCURRENT_REQUESTS = 32;
/**
 * The proxy surface's own concurrency, counted apart from every other surface,
 * so a dev page's requests cannot take the slots the Octant interface needs,
 * nor the reverse.
 */
const DEFAULT_CONCURRENT_SERVER_PROXY_REQUESTS = 64;
const SERVER_PROXY_PREFIX = "/api/server-proxy/";
/**
 * A request a paired device relays to its dev server may carry an upload this
 * large. The forwarder hashes the body for the request's proof before sending
 * it, so it is bounded rather than streamed.
 */
export const REMOTE_SERVER_PROXY_RELAY_MAX_BODY_BYTES = 8 * 1_024 * 1_024;
/**
 * A proxy request whose cookie names no live proxy session can only be
 * refused, so the listener reads no more of its body than the grants route
 * takes, and holds only a few such requests from one source at once. Without
 * this, unauthenticated uploads could hold the proxy surface's every slot with
 * 8 MiB each before any proof was checked.
 */
const UNAUTHENTICATED_SERVER_PROXY_BODY_BYTES = 4_096;
/**
 * The largest attachment a paired device uploads, in every mode: the Work and
 * Code bound, below Chat's local one. The listener holds the whole body to
 * check its proof before forwarding it, so the bound is the one a phone photo
 * needs rather than the largest file a person at the host may attach.
 */
export const REMOTE_ATTACHMENT_UPLOAD_MAX_BODY_BYTES = Math.min(
  MAX_FOLDER_ATTACHMENT_BYTES,
  MAX_CHECKOUT_ATTACHMENT_BYTES,
);
const UNAUTHENTICATED_SERVER_PROXY_PER_SOURCE = 4;

const REMOTE_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "x-octant-command-id",
  "x-octant-csrf",
  "x-octant-device-proof",
] as const;

const REMOTE_CONTENT_TYPES = [
  "application/json",
  "application/x-ndjson",
  "application/octet-stream",
] as const;

const LOCAL_ONLY_PREFIXES = [
  REPO_LESSON_PATH,
  "/api/desktop",
  // A window's own shell: its bootstrap, its workspace commands and the two
  // local sessions. The shell settings route beside them is forwarded below.
  "/api/shell/bootstrap",
  "/api/shell/commands",
  "/api/shell/launch-session",
  "/api/shell/local-session",
  // Native file-picker receipts stay local. A separate route accepts only a
  // binary from this host's own latest scan.
  "/api/providers/discovery/locate-binary",
  "/api/providers/discovery/binary-receipts",
  // The whole host's export: bulk data with no bound of its own for a remote
  // caller. Every other host-control route is forwarded below.
  "/api/host-control/export",
  // Linking a store and pointing a key at it are acts at this machine.
  // Running a saved command binding is forwarded separately below for a
  // person-paired Full device; saving or removing bindings stays local-only.
  "/api/secret-stores/settings",
  "/api/secret-stores/commands",
  // Source-side repository inspection and ignored-file reads stay local to the
  // machine that owns the source checkout Project.
  "/api/projects/repository-bootstrap/inspect",
  "/api/projects/repository-bootstrap/read-ignored-file",
] as const;

/**
 * Routes forwarded for a device the host's own person paired, which does what
 * a local window does (maintainer decision, 2026-11-12). Forwarding admits
 * nobody: the product dispatch holds every other device session (one the hub's
 * roster introduced, an agent grant) to the remote action catalogue, where
 * none of these is an action, and each route refuses such a principal itself.
 */
const PERSON_PAIRED_DEVICE_ROUTES = [
  // Browsing this computer's folders and choosing one for a Project: the
  // receipt is bound to the device's own scope, and the route refuses every
  // principal that is not the host's person.
  "/api/folders/browse",
  "/api/folders/select",
  // Cloning a repository onto this computer from another paired computer: the
  // route refuses any principal that does not act as this computer's person.
  "/api/projects/repository-bootstrap/clone",
  "/api/projects/repository-bootstrap/clone/status",
  "/api/projects/repository-bootstrap/clone/cancel",
  // Installing, trusting, enabling, and removing a package; remembered tool
  // approvals; adding, pinning, signing in to, and reconnecting a server.
  "/api/extensions/lifecycle",
  // Manage folder skills. Choosing a new folder still uses the host's native picker.
  "/api/extensions/skills",
  "/api/extensions/tool-grants",
  "/api/extensions/connector-access",
  "/api/extensions/user-servers",
  "/api/extensions/project-pins",
  "/api/extensions/project-offer-proposals",
  "/api/extensions/sign-in",
  "/api/extensions/connections",
  "/api/extensions/discovered",
  // Provider administration and sign-in start, and a provider key on its way
  // to the credential broker: stored, replaced or cleared, never read back.
  "/api/providers/commands",
  "/api/providers/thread-native-setup",
  "/api/providers/oauth",
  ...PAIRED_DEVICE_PROVIDER_SIGN_IN_PATHS,
  ...PAIRED_DEVICE_PROVIDER_CREDENTIAL_PATHS,
  // Reviewing what a thread read and clearing its outside-content mark.
  "/api/thread-external-content",
  // The person's notes on a thread and its recap; the route refuses any
  // principal that does not act as the host's person.
  "/api/thread-notes/commands",
  "/api/terminal-sessions/list",
  "/api/terminal-sessions/history",
  "/api/person-memory/commands",
  // The person's own to-do list: every change.
  "/api/todos/commands",
  // Filing threads in the person's own folders and changing those folders; the
  // route refuses any principal that does not act as the host's person.
  "/api/thread-folders/commands",
  // Your instructions for Octant; the route refuses a change from any
  // principal that does not act as the host's person.
  "/api/octant-instructions/commands",
  // Making a registered server an Octant computer over SSH; the route
  // refuses any principal that does not act as the host's person.
  "/api/shield/servers/member-install",
] as const;

/**
 * A running Canvas design's page. A frame loads it by address, so it can send
 * neither the session proof nor any header of ours; the single-use ticket in
 * its query is the whole authority, issued by the authenticated Canvas route.
 * Its responses keep the page's own sandbox policy in place of the remote
 * default, which would refuse the frame and admit no script.
 */
export const REMOTE_CANVAS_DESIGN_PAGE_ROUTE_ID = "canvas-design-page";

export const REMOTE_PROTOCOL_ROUTE_IDS = {
  hello: "remote-protocol-hello",
  pairing: "remote-protocol-pairing",
  pairingStatus: "remote-protocol-pairing-status",
  negotiate: "remote-protocol-negotiate",
} as const;

/**
 * The most a wake copy carries, from the schema's bounds: every spoke at the
 * per-spoke maximum of times. One encoded time is 117 bytes (a 64-character id and
 * a timestamp) and one spoke's own fields come to about 130; the budget rounds both
 * up. Four full spokes already overran the 64 KiB these routes started with, and the
 * gateway answered 413 to a body the hub could not shrink.
 */
export const HUB_WAKE_COPY_MAX_BODY_BYTES =
  HUB_WAKE_MAX_SPOKES * (HUB_WAKE_MAX_TIMES_PER_SPOKE * 128 + 256) + 4_096;
/** A hand-back adds up to 64 members the standby made (a few KiB each) and the ids it removed. */
export const HUB_HANDBACK_MAX_BODY_BYTES = HUB_WAKE_COPY_MAX_BODY_BYTES + 1_048_576;

/**
 * The routes an outside agent reaches (docs/design/agent-access.md): a key
 * claim against a one-time ticket, its one MCP endpoint, and OAuth sign-in.
 * They sit on the pre-auth surface because each authenticates itself, a
 * signed bridge request or a bearer agent key, as the hub's signed routes do,
 * or, for sign-in, finishes only with a sign-in code the person made or their
 * paired browser's approval. The sign-in routes answer only on the listener's
 * Tailscale name; on any other address they refuse.
 */
export const REMOTE_AGENT_ACCESS_ROUTE_IDS = {
  claim: "agent-access-claim",
  mcp: "agent-access-mcp",
  oauthProtectedResource: "agent-oauth-protected-resource",
  oauthProtectedResourceRoot: "agent-oauth-protected-resource-root",
  oauthAuthorizationServer: "agent-oauth-authorization-server",
  oauthRegister: "agent-oauth-register",
  oauthAuthorize: "agent-oauth-authorize",
  oauthToken: "agent-oauth-token",
  oauthRevoke: "agent-oauth-revoke",
} as const;

export const REMOTE_HUB_LINK_ROUTE_IDS = {
  join: "hub-link-join",
  leave: "hub-link-leave",
  roster: "hub-link-roster",
  status: "hub-link-status",
  usage: "hub-link-usage",
  guestRoster: "hub-link-guest-roster",
  guest: "hub-link-guest",
  windowGuest: "hub-link-window-guest",
  standby: "hub-link-standby",
  heartbeat: "hub-link-heartbeat",
  handback: "hub-link-handback",
  wakeTimes: "hub-link-wake-times",
  wakeNudge: "hub-link-wake-nudge",
  wakeCopy: "hub-link-wake-copy",
  push: "hub-link-push",
  pushGrant: "hub-link-push-grant",
  pushCopy: "hub-link-push-copy",
  provisionOffer: "hub-link-provision-offer",
  provisionMirror: "hub-link-provision-mirror",
  signInRequest: "hub-link-sign-in-request",
  signInOutcome: "hub-link-sign-in-outcome",
  publicForward: "hub-link-public-forward",
  publicForwardRelay: "hub-link-public-forward-relay",
  publicSealingKey: "hub-link-public-sealing-key",
  publicWebhookEndpoints: "hub-link-public-webhook-endpoints",
  publicWebhookDelivery: "hub-link-public-webhook-delivery",
  publicVisitorGrants: "hub-link-public-visitor-grants",
  publicVisitorFetch: "hub-link-public-visitor-fetch",
  publicWebhookHandback: "hub-link-public-webhook-handback",
  publicRelayDevices: "hub-link-public-relay-devices",
  relayTunnel: "hub-link-relay-tunnel",
  owner: "hub-link-owner",
  credentialTransfer: "hub-link-credential-transfer",
  peerThreadsList: "hub-link-peer-threads-list",
  peerThreadsRead: "hub-link-peer-threads-read",
  peerThreadsState: "hub-link-peer-threads-state",
  peerThreadsAct: "hub-link-peer-threads-act",
  peerThreadsGrant: "hub-link-peer-threads-grant",
  peerThreadsCapabilities: "hub-link-peer-threads-capabilities",
  peerThreadsMove: "hub-link-peer-threads-move",
  computerPullRequest: "computer-pull-request",
  computerUsage: "computer-usage",
  computerWake: "computer-wake",
  computerSetup: "computer-setup",
  computerSignIn: "computer-sign-in",
  computerPush: "computer-push",
  personMemory: "hub-link-peer-person-memory",
} as const;

const DEFAULT_PRE_AUTH_ROUTES: readonly RemoteRouteDefinition[] = [
  {
    id: REMOTE_AGENT_ACCESS_ROUTE_IDS.claim,
    match: { kind: "exact", path: "/api/agent-access/claim" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_AGENT_ACCESS_ROUTE_IDS.mcp,
    match: { kind: "exact", path: "/api/agent-access/mcp" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: [
      "content-type",
      "accept",
      "authorization",
      AGENT_PROOF_HEADER,
      "mcp-protocol-version",
      "mcp-session-id",
    ],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 262_144,
    maxResponseBytes: 1_048_576,
  },
  ...(
    [
      [REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthProtectedResource, AGENT_OAUTH_ROUTES.protectedResource],
      [
        REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthProtectedResourceRoot,
        AGENT_OAUTH_ROUTES.protectedResourceRoot,
      ],
      [
        REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthAuthorizationServer,
        AGENT_OAUTH_ROUTES.authorizationServer,
      ],
    ] as const
  ).map(([id, path]): RemoteRouteDefinition => ({
    id,
    match: { kind: "exact", path },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: ["mcp-protocol-version"],
    maxResponseBytes: 4_096,
  })),
  {
    id: REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthRegister,
    match: { kind: "exact", path: AGENT_OAUTH_ROUTES.register },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 8_192,
  },
  // The sign-in page an app opens in the person's browser, and its form's
  // answer. The only agent route that takes a query: the app's sign-in link.
  // Its page names the app's return address in `form-action`, so the browser
  // may follow the answer back to the app; the gateway keeps only a policy
  // the page itself writes.
  {
    id: REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthAuthorize,
    match: { kind: "exact", path: AGENT_OAUTH_ROUTES.authorize },
    surface: "pre-auth",
    methods: ["GET", "POST"],
    allowQuery: true,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/x-www-form-urlencoded"],
    maxBodyBytes: 16_384,
    maxResponseBytes: 32_768,
    responsePolicy: AGENT_SIGN_IN_PAGE_POLICY,
    keepsResponsePolicy: isAgentSignInPagePolicy,
  },
  ...(
    [
      [REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthToken, AGENT_OAUTH_ROUTES.token],
      [REMOTE_AGENT_ACCESS_ROUTE_IDS.oauthRevoke, AGENT_OAUTH_ROUTES.revoke],
    ] as const
  ).map(([id, path]): RemoteRouteDefinition => ({
    id,
    match: { kind: "exact", path },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/x-www-form-urlencoded"],
    maxBodyBytes: 16_384,
    maxResponseBytes: 4_096,
  })),
  {
    id: REMOTE_CANVAS_DESIGN_PAGE_ROUTE_ID,
    match: { kind: "exact", path: CANVAS_DESIGN_PAGE_PATH },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: true,
    allowedRequestHeaders: [],
    responsePolicy: CANVAS_DESIGN_PAGE_POLICY,
    // A connector app's page runs under the policy checked for that app (its
    // declared sources and `allow-forms`); overwriting it left a phone or a
    // browser frame with no network and no forms the app declared.
    keepsResponsePolicy: isConnectorAppPagePolicy,
  },
  {
    id: "health",
    match: { kind: "exact", path: "/health" },
    surface: "pre-auth",
    methods: ["GET", "HEAD"],
    allowQuery: false,
    allowedRequestHeaders: [],
  },
  {
    id: "hosts",
    match: { kind: "exact", path: "/api/hosts" },
    surface: "pre-auth",
    methods: ["GET", "HEAD"],
    allowQuery: false,
    allowedRequestHeaders: [],
  },
  {
    id: REMOTE_PROTOCOL_ROUTE_IDS.hello,
    match: { kind: "exact", path: "/api/remote/hello" },
    surface: "pre-auth",
    methods: ["GET", "HEAD"],
    // Only the client's hello nonce; the gateway refuses any other query.
    allowQuery: true,
    allowedRequestHeaders: [],
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_PROTOCOL_ROUTE_IDS.pairing,
    match: { kind: "exact", path: "/api/remote/pairing" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_PROTOCOL_ROUTE_IDS.pairingStatus,
    match: { kind: "exact", path: "/api/remote/pairing/status" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_PROTOCOL_ROUTE_IDS.negotiate,
    match: { kind: "exact", path: "/api/remote/negotiate" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 8_192,
  },
  {
    id: "remote-auth-challenge",
    match: { kind: "exact", path: "/api/remote/auth/challenge" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: "remote-auth-session",
    match: { kind: "exact", path: "/api/remote/auth/session" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 8_192,
  },
  {
    id: "remote-auth-server-proxy-session",
    match: { kind: "exact", path: "/api/remote/auth/server-proxy-session" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type"],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 8_192,
  },
  // Member-to-member requests of a hub and its spokes. They carry no paired
  // device's session: each is signed with the sender's identity key, and the
  // handler answers only a sender it already trusts, within what the receiving
  // host's hub role or hub grant allows.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.join,
    match: { kind: "exact", path: "/api/hub/join" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 16_384,
    // A join a standing-in standby answers carries two signed rosters.
    maxResponseBytes: 131_072,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.leave,
    match: { kind: "exact", path: "/api/hub/leave" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.roster,
    match: { kind: "exact", path: "/api/hub/roster" },
    surface: "pre-auth",
    methods: ["PUT"],
    allowQuery: false,
    // A standby that is standing in presents its identity key beside its signature.
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 65_536,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.standby,
    match: { kind: "exact", path: "/api/hub/standby" },
    surface: "pre-auth",
    methods: ["PUT"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.heartbeat,
    match: { kind: "exact", path: "/api/hub/heartbeat" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    maxResponseBytes: 131_072,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.handback,
    match: { kind: "exact", path: "/api/hub/handback" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: HUB_HANDBACK_MAX_BODY_BYTES,
    maxResponseBytes: 65_536,
  },
  // The wake service: a spoke's routine times (opaque ids and times only), the
  // hub's nudge before one is due, and the copy a standby holds.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.wakeTimes,
    match: { kind: "exact", path: "/api/hub/wake-times" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 32_768,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.wakeNudge,
    match: { kind: "exact", path: "/api/hub/wake-nudge" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.wakeCopy,
    match: { kind: "exact", path: "/api/hub/wake-copy" },
    surface: "pre-auth",
    methods: ["PUT"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: HUB_WAKE_COPY_MAX_BODY_BYTES,
    maxResponseBytes: 4_096,
  },
  // Push through the hub: a spoke's sealed delivery request for the hub to forward
  // (a capability and one sealed envelope, never readable here), the hub's question
  // whether the spoke's grant ticks Push, and the switch a standby holds.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.push,
    match: { kind: "exact", path: "/api/hub/push" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 32_768,
    maxResponseBytes: 4_096,
  },
  // A member's public entrance hands the acting hub a request it admitted from
  // the internet: one public request and its answer, base64 inside JSON.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicForward,
    match: { kind: "exact", path: "/api/hub/public/forward" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: PUBLIC_FORWARD_MAX_WIRE_BYTES,
    maxResponseBytes: PUBLIC_FORWARD_MAX_WIRE_BYTES,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicForwardRelay,
    match: { kind: "exact", path: "/api/hub/public/forward-relay" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    maxBodyBytes: 1_024,
    maxResponseBytes: 4_096,
    opensDeviceRelay: true,
  },
  // Webhook receipt (decision H33): a spoke fetches the hub's sealing key and
  // hands it its endpoints, and the acting hub hands a spoke one queued delivery.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicSealingKey,
    match: { kind: "exact", path: "/api/hub/public/sealing-key" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicWebhookEndpoints,
    match: { kind: "exact", path: "/api/hub/public/webhook-endpoints" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: WEBHOOK_ENDPOINTS_MAX_WIRE_BYTES,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicWebhookDelivery,
    match: { kind: "exact", path: "/api/hub/public/webhook-delivery" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: WEBHOOK_DELIVERY_MAX_WIRE_BYTES,
    maxResponseBytes: 4_096,
  },
  // A standby that stood in hands the hub back one webhook delivery it still queues.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicWebhookHandback,
    match: { kind: "exact", path: "/api/hub/public/webhook-handback" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: WEBHOOK_DELIVERY_MAX_WIRE_BYTES,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicVisitorGrants,
    match: { kind: "exact", path: "/api/hub/public/visitor-grants" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 262_144,
    maxResponseBytes: 4_096,
  },
  // The device relay (decision H36): a host lists the device keys the hub may
  // admit, and the hub opens one device's tunnel here, a WebSocket whose bytes
  // are that device's own TLS to this listener.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicRelayDevices,
    match: { kind: "exact", path: "/api/hub/public/relay-devices" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 32_768,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.relayTunnel,
    match: { kind: "prefix", path: "/api/hub/relay" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    maxBodyBytes: 1_024,
    maxResponseBytes: 4_096,
    opensDeviceRelay: true,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.publicVisitorFetch,
    match: { kind: "exact", path: "/api/hub/public/visitor-fetch" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 16_384,
    maxResponseBytes: VISITOR_FETCH_ANSWER_MAX_BYTES,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.pushGrant,
    match: { kind: "exact", path: "/api/hub/push-grant" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.pushCopy,
    match: { kind: "exact", path: "/api/hub/push-copy" },
    surface: "pre-auth",
    methods: ["PUT"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 4_096,
  },
  // Provisioning: the hub's offer to a spoke (configuration, never a secret) and a
  // spoke's request for the signed update feed document an offer mirrors.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.provisionOffer,
    match: { kind: "exact", path: "/api/hub/provision-offer" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 65_536,
    maxResponseBytes: 4_096,
  },
  // Hub-started sign-in: the hub's question to a spoke (a kind and a request id, never a
  // credential) and a spoke's one-word answer about how it ended.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.signInRequest,
    match: { kind: "exact", path: "/api/hub/sign-in-request" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 1_024,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.signInOutcome,
    match: { kind: "exact", path: "/api/hub/sign-in-outcome" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 1_024,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.provisionMirror,
    match: { kind: "exact", path: "/api/hub/provision-mirror" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 16_384,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.status,
    match: { kind: "exact", path: "/api/hub/status" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER],
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.usage,
    match: { kind: "exact", path: "/api/hub/usage" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER],
    // At most 128 provider entries, each a handful of windows.
    maxResponseBytes: 524_288,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.guestRoster,
    match: { kind: "exact", path: "/api/hub/guest-roster" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER],
    maxResponseBytes: 65_536,
  },
  // A spoke asks the hub to list its own desktop window as a guest, signed
  // with the spoke's identity key like a leave.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.windowGuest,
    match: { kind: "exact", path: "/api/hub/window-guest" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.guest,
    match: { kind: "exact", path: "/api/hub/guest" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    // A desktop window adds its own computer's note; a phone or browser sends none.
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_WINDOW_NOTE_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  // The sending host's half of a sign-in copy an owner device started: the key
  // arrives only against a one-time ticket the owner made on this host.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.credentialTransfer,
    match: { kind: "exact", path: "/api/hub/peer/credentials" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 16_384,
    maxResponseBytes: 4_096,
  },
  // Cross-computer thread status, transcript, and state reads from another linked
  // computer, signed with the asking computer's identity key and gated by the
  // receiving host's `readThreads` grant.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsList,
    match: { kind: "exact", path: "/api/computers/threads" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 131_072,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsRead,
    match: { kind: "exact", path: "/api/computers/threads/read" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    // Helper result collection carries up to 65,536 characters in latestReply
    // alongside the bounded transcript preview, and JSON escaping can expand
    // control or multibyte characters up to sixfold.
    maxResponseBytes: MAX_PEER_THREAD_ACT_BODY_BYTES,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsState,
    match: { kind: "exact", path: "/api/computers/threads/state" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsAct,
    match: { kind: "exact", path: "/api/computers/threads/act" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: MAX_PEER_THREAD_ACT_BODY_BYTES,
    // A queue read answers up to 16,000 characters, which JSON escaping can
    // grow sixfold; a cut answer would read as unavailable.
    maxResponseBytes: MAX_PEER_THREAD_ACT_BODY_BYTES,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsMove,
    match: { kind: "exact", path: PERSONAL_MOVE_PATH },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: PERSONAL_MOVE_MAX_BYTES,
    // Readiness may return the list of matching destination Projects.
    maxResponseBytes: 64 * 1024,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.computerSignIn,
    match: { kind: "exact", path: "/api/computers/sign-in" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1024,
    maxResponseBytes: 1024,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.computerSetup,
    match: { kind: "exact", path: "/api/computers/setup" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 65_536,
    maxResponseBytes: 16_384,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.computerPush,
    match: { kind: "exact", path: "/api/computers/push" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1024,
    maxResponseBytes: HUB_PUSH_BODY_MAX_BYTES,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.computerWake,
    match: { kind: "exact", path: "/api/computers/wake" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 32768,
    maxResponseBytes: 1024,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.computerUsage,
    match: { kind: "exact", path: "/api/computers/usage" },
    surface: "pre-auth",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: [HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    maxResponseBytes: 524_288,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.computerPullRequest,
    match: { kind: "exact", path: "/api/computers/pull-request" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 32_768,
    maxResponseBytes: 8192,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsGrant,
    match: { kind: "exact", path: "/api/computers/threads/grant" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 131_072,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.peerThreadsCapabilities,
    match: { kind: "exact", path: "/api/computers/threads/capabilities" },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: AGENT_MENTION_MAX_RESPONSE_BYTES,
  },
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.personMemory,
    match: { kind: "exact", path: PERSON_MEMORY_SYNC_PATH },
    surface: "pre-auth",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: ["content-type", HUB_LINK_HEADER, HUB_PEER_KEY_HEADER],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: PERSON_MEMORY_SYNC_MAX_BYTES,
    maxResponseBytes: PERSON_MEMORY_SYNC_MAX_BYTES,
  },
  // An owner device's administration of a host, signed like the routes above
  // and checked against the host's own owner list and a fresh unlock.
  {
    id: REMOTE_HUB_LINK_ROUTE_IDS.owner,
    match: { kind: "prefix", path: "/api/hub/owner" },
    surface: "pre-auth",
    methods: ["GET", "POST"],
    allowQuery: false,
    allowedRequestHeaders: [
      "content-type",
      HUB_LINK_HEADER,
      OWNER_UNLOCK_HEADER,
      OWNER_SESSION_HEADER,
      OWNER_IDENTITY_KEY_HEADER,
    ],
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 16_384,
    maxResponseBytes: 32_768,
  },
];

/**
 * Routes only a proxy session reaches. They are their own surface, never
 * product routes: the product forward list, the product action classifier, and
 * product dispatch never see them, and a product session cannot authenticate
 * here.
 */
const DEFAULT_SERVER_PROXY_ROUTES: readonly RemoteRouteDefinition[] = [
  {
    id: "server-proxy-grants",
    match: { kind: "exact", path: "/api/server-proxy/grants" },
    surface: "server-proxy",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    // A port forward opens or lists active forwards here; its connections then
    // travel on `/api/server-proxy/<forward id>` under the relay prefix below.
    id: "server-proxy-forwards",
    match: { kind: "exact", path: "/api/server-proxy/forwards" },
    surface: "server-proxy",
    methods: ["GET", "POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 8_192,
  },
  {
    // Stops one active port forward belonging to the asking device's proxy session.
    id: "server-proxy-forwards-close",
    match: { kind: "exact", path: "/api/server-proxy/forwards/close" },
    surface: "server-proxy",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    // `/api/server-proxy/<grant id>/<the dev server's path>`. Matched after the
    // grants route, so that exact path never reaches a dev server.
    id: "server-proxy-relay",
    match: { kind: "prefix", path: SERVER_PROXY_PREFIX },
    surface: "server-proxy",
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxBodyBytes: REMOTE_SERVER_PROXY_RELAY_MAX_BODY_BYTES,
    relaysDevServer: true,
  },
];

const DEFAULT_AUTHENTICATED_SERVICE_ROUTES: readonly RemoteRouteDefinition[] = [
  {
    id: "text-question-files",
    match: { kind: "exact", path: "/api/chat/question-files" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8 * 1_024 * 1_024,
    uploadsAttachment: true,
  },
  {
    // The session's approvals, commands and steering keep their 16 KiB budget.
    id: "native-harness-question-answer",
    match: { kind: "prefix", path: "/api/native-harness/sessions/", childAction: "questions" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8 * 1_024 * 1_024,
    uploadsAttachment: true,
  },
  {
    id: "remote-auth-device",
    match: { kind: "exact", path: "/api/remote/auth/device" },
    surface: "authenticated-product",
    methods: ["GET", "HEAD"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 4_096,
  },
  {
    id: "remote-auth-sign-out",
    match: { kind: "exact", path: "/api/remote/auth/sign-out" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  {
    id: "remote-auth-rotate-key",
    match: { kind: "exact", path: "/api/remote/auth/rotate-key" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 4_096,
  },
  {
    id: "remote-auth-revoke-self",
    match: { kind: "exact", path: "/api/remote/auth/revoke-self" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 4_096,
    maxResponseBytes: 4_096,
  },
  // The hub's relay address for this device (decision H36): answered on the
  // private network only, so it is also refused through the relay itself.
  {
    id: "remote-relay-address",
    match: { kind: "exact", path: "/api/remote/relay-address" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 4_096,
  },
  // The origins this host serves, primary first, so a paired device keeps
  // every route to it. Answered through the relay too: the relay carries only
  // ciphertext, and the device judges every address before it uses one.
  {
    id: "remote-routes",
    match: { kind: "exact", path: "/api/remote/routes" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 16_384,
  },
  {
    id: "remote-auth-push-token",
    match: { kind: "exact", path: "/api/remote/auth/push-token" },
    surface: "authenticated-product",
    methods: ["GET", "PUT", "DELETE"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    // GET can include this phone’s saved profiles from an 8 KiB PUT.
    maxResponseBytes: 16_384,
  },
  // A test notification to the asking device's own registration. The device
  // comes only from the authenticated principal; no body or query names one.
  {
    id: "remote-auth-push-token-test",
    match: { kind: "exact", path: "/api/remote/auth/push-token/test" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 1_024,
    maxResponseBytes: 1_024,
  },
  // Recent push delivery receipts for the asking device (newest first, last 7
  // days, at most 100 entries). Host and device ids come only from the
  // authenticated principal; no query parameters are admitted.
  {
    id: "remote-auth-push-deliveries",
    match: { kind: "exact", path: "/api/remote/auth/push-deliveries" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 65_536,
  },
  // Per-computer Live Activity (iOS) / ongoing notification (Android) token
  // registration. Host and device ids come only from the authenticated
  // principal.
  {
    id: "remote-auth-live-status-token",
    match: { kind: "exact", path: "/api/remote/auth/live-status-token" },
    surface: "authenticated-product",
    methods: ["PUT", "DELETE"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 8_192,
    maxResponseBytes: 4_096,
  },
  // Voice for a paired device: its status and its dictation clip, as the same
  // multipart upload the desktop sends, and read-aloud (`/api/speech/synthesis`).
  // Read-aloud has no remote action, so product dispatch refuses every device
  // but the host's own person, and the route refuses it again.
  {
    id: "speech-status",
    match: { kind: "exact", path: "/api/speech/status" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 4_096,
  },
  {
    id: "conversation-inputs",
    match: { kind: "exact", path: "/api/conversation-inputs" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 128 * 1_024,
  },
  {
    id: "thread-next-messages",
    match: { kind: "exact", path: "/api/thread-next-messages" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 8 * 1_024,
  },
  // The message queue: a paired device reads a thread's queue and queues a
  // message on a thread it may already send to. The service rechecks the
  // device's pairing, the thread and the mode on every command and again at
  // dispatch. Pause, resume, reorder and another's message are the host's own
  // person's, at a window on the host or on a device they paired; the service
  // refuses them to any other device.
  {
    id: "thread-message-queue",
    match: { kind: "exact", path: "/api/thread-message-queue" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    id: "thread-message-queue-commands",
    match: { kind: "exact", path: "/api/thread-message-queue/commands" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: DEFAULT_BODY_BYTES,
  },
  // Reply detail: the presentation level a paired device draws a thread at.
  // Read only; changing it stays with a window on the host.
  {
    id: "reply-detail",
    match: { kind: "exact", path: "/api/reply-detail" },
    surface: "authenticated-product",
    methods: ["GET"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    // 500 threads at the longest id the schema allows fit with room to spare.
    maxResponseBytes: 128 * 1_024,
  },
  {
    id: "speech-transcriptions",
    match: { kind: "exact", path: "/api/speech/transcriptions" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["multipart/form-data"],
    maxBodyBytes: DEFAULT_BODY_BYTES,
  },
  {
    id: "speech-synthesis",
    match: { kind: "exact", path: "/api/speech/synthesis" },
    surface: "authenticated-product",
    methods: ["POST"],
    allowQuery: false,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"],
    maxBodyBytes: 65_536,
    // Set apart from the default answer cap: a reply's audio is up to 10 MiB.
    maxResponseBytes: SPEECH_SYNTHESIS_MAX_AUDIO_BYTES,
  },
];

const DEFAULT_AUTHENTICATED_ROUTE_MATCHES = [
  { kind: "exact" as const, path: "/api/image/jobs", methods: ["GET"] as const, allowQuery: true },
  { kind: "exact" as const, path: "/api/video/jobs", methods: ["GET"] as const, allowQuery: true },
  {
    // Clip tickets and ranged clip bytes for a paired player; Stop stays a
    // local-only route the policy never forwards.
    kind: "exact" as const,
    path: "/api/video/clip",
    methods: ["GET", "POST"] as const,
    allowQuery: true,
    allowedRequestHeaders: [...REMOTE_REQUEST_HEADERS, "range"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
    maxResponseBytes: 10 * 1_024 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/image/thread-artifact",
    methods: ["GET"] as const,
    allowQuery: true,
    maxResponseBytes: THREAD_IMAGE_CHUNK_BYTES,
  },
  {
    kind: "exact" as const,
    path: SERVICE_OFFERS_PATH,
    methods: ["GET"] as const,
    allowQuery: true,
    maxResponseBytes: 512 * 1_024,
  },
  {
    kind: "exact" as const,
    path: SERVICE_OFFERS_DECIDE_PATH,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: SERVICE_OFFER_DECISION_MAX_BYTES,
    maxResponseBytes: 4_096,
  },
  {
    // Host model roles only. No catalogued action admits a restricted device.
    kind: "exact" as const,
    path: "/api/native-harness/routing",
    methods: ["GET", "PUT"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 512 * 1_024,
    maxResponseBytes: 1_048_576,
  },
  {
    // Review flows, read and changed as the host model roles are: by a device
    // the host's own person paired at Full. No catalogued action admits any
    // other device, and the route itself refuses a change from one.
    kind: "exact" as const,
    path: REVIEW_FLOWS_PATH,
    methods: ["GET", "PUT"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: REVIEW_FLOWS_MAX_BODY_BYTES,
    maxResponseBytes: 1_048_576,
  },
  {
    kind: "prefix" as const,
    path: "/api/native-harness/sessions/",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 512 * 1_024,
  },
  {
    // A checkout thread's network access: its rules, its Project's rules and its
    // open proposals, and the person's answers to them. It has no catalogued
    // action, so only a device the host's own person paired reaches it; the
    // route names that device in every rule and change it records.
    kind: "prefix" as const,
    path: "/api/native-harness/egress/threads/",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 512 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/github/authentication",
    methods: ["GET", "HEAD"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/github/authentication/commands",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 4_096,
  },
  // Forge accounts, connected gh profiles, repository catalogue reads, and managed clone
  // operations for a device the host's own person paired at Full. None has a
  // catalogued remote action, so hub-introduced devices, narrower pairings,
  // and agent grants fail closed before reaching the route.
  {
    kind: "exact" as const,
    path: FORGE_ACCOUNTS_PATH,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 64 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/github/profiles",
    methods: ["GET", "HEAD"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 32 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/github/catalogue/reads",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 512 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/github/catalogue/recents",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 64 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/github/clone/commands",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
    maxResponseBytes: 512 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/github/clone/operations",
    methods: ["GET", "HEAD"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 512 * 1_024,
  },
  {
    // The person's own answers to an issue, and what their controls may name
    // on one. Uncatalogued, so only the host person's Full device gets past
    // the device gate; the handler refuses everybody else itself.
    kind: "exact" as const,
    path: ISSUE_ACTION_CONTEXT_PATH,
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
    maxResponseBytes: 256 * 1_024,
  },
  {
    kind: "exact" as const,
    path: ISSUE_ACTIONS_PATH,
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: MAX_ISSUE_ACTION_REQUEST_BYTES,
    maxResponseBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/integrations/linear/authentication",
    methods: ["GET", "HEAD"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/integrations/linear/accounts",
    methods: ["GET", "HEAD"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    // Up to 16 accounts with non-secret labels and capability lists.
    maxResponseBytes: 16 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/integrations/linear/authentication/commands",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/integrations/linear/operations",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: 512 * 1_024,
  },
  {
    // A paired device lists and answers the MCP tool prompts its own turns
    // raised. The approval service lets only the host's own person remember
    // an answer: a hub-introduced device approves once or denies.
    kind: "exact" as const,
    path: "/api/extensions/tool-approvals",
    // The route accepts ?include=connector-history only when listing.
    allowQuery: true,
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  },
  {
    // A connector app's tool call from a paired device's page. The route
    // admits only the host's own person and asks the same approval a
    // model's call does; the answer stays open while that approval waits.
    kind: "exact" as const,
    path: "/api/extensions/app-tool-calls",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    // The call's JSON text is itself escaped inside the body, which can
    // triple it; the route reads the same bound, so a call a local window
    // may make is never cut off on a paired device.
    maxBodyBytes: 3 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  },
  {
    // A connector app's other requests: a read of its own server, a note,
    // and a message or a save the person is asked about first. A saved
    // file comes back within the gateway's answer bound.
    kind: "exact" as const,
    path: "/api/extensions/app-requests",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 3 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  },
  {
    // Read-only passive thread connector diagnostics. Restricted devices may
    // read a thread they can already open, with edit and sign-in actions
    // disabled; agent grants are refused at the route.
    kind: "exact" as const,
    path: "/api/extensions/thread-diagnostics",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  // Each mode's own attachment route, under that thread's authority, for the
  // media types that mode takes. Matched before the mode's prefix, which keeps
  // JSON bodies within the listener's default budget.
  ...(
    [
      // Every mode takes a file of any type (maintainer decision, 2026-11-16):
      // Chat decides at send whether its model takes it natively or as text.
      ["/api/chat/attachments", "POST", THREAD_ROUTE.text, FOLDERLESS_ATTACHMENT_MEDIA_TYPES, true],
      ["/api/work/attachments", "PUT", THREAD_ROUTE.folder, FOLDER_ATTACHMENT_MEDIA_TYPES, true],
      [
        "/api/code/attachments",
        "PUT",
        THREAD_ROUTE.checkout,
        CHECKOUT_ATTACHMENT_MEDIA_TYPES,
        true,
      ],
    ] as const
  ).map(([path, method, mode, mediaTypes, anyType]) => ({
    kind: "exact" as const,
    path,
    methods: [method],
    allowedRequestHeaders: [
      ...REMOTE_REQUEST_HEADERS,
      THREAD_HEADERS_BY_ROUTE[mode].threadId,
      THREAD_HEADERS_BY_ROUTE[mode].attachmentId,
      THREAD_HEADERS_BY_ROUTE[mode].displayName,
    ],
    allowedContentTypes: mediaTypes,
    ...(anyType ? { acceptsAnyAttachmentType: true as const } : {}),
    maxBodyBytes: REMOTE_ATTACHMENT_UPLOAD_MAX_BODY_BYTES,
    uploadsAttachment: true as const,
  })),
  {
    kind: "exact" as const,
    path: "/api/providers/bootstrap",
    methods: ["GET", "HEAD"] as const,
  },
  // A paired client's merge may carry an owner device's unlock beside it.
  ...CODE_OWNER_UNLOCKED_MERGE_PATHS.map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedRequestHeaders: [...REMOTE_REQUEST_HEADERS, OWNER_UNLOCK_HEADER] as const,
    allowedContentTypes: ["application/json"] as const,
  })),
  // Restoring a cleaned-up worktree from the thread, for a device the host's own
  // person paired: the body is one thread id, and the route refuses any other
  // principal. Listing them is a GET under the `/api/code/` prefix above.
  {
    kind: "exact" as const,
    path: "/api/code/cleaned-up-worktrees/restore",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 1_024,
  },
  // Saving a Code file from the Files panel, for a device the host's own
  // person paired at Full (maintainer request, 2026-11-30): that device is the
  // person, and a file they edit at a window they may edit there. Every other
  // device session is held to the catalogue, which names no write here, so it
  // is refused before the route. The body is the file's text, as large as the
  // editor opens.
  {
    kind: "exact" as const,
    path: "/api/code/files/content",
    methods: ["PUT"] as const,
    allowedRequestHeaders: [
      ...REMOTE_REQUEST_HEADERS,
      THREAD_HEADERS.checkout.threadId,
      "x-octant-code-checkout-id",
      "x-octant-code-relative-path",
      "x-octant-code-file-device",
      "x-octant-code-file-inode",
      "x-octant-code-expected-digest",
    ] as const,
    allowedContentTypes: ["text/plain"] as const,
    maxBodyBytes: MAX_EDITABLE_CODE_FILE_BYTES,
    savesFile: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/code/evidence",
    methods: ["PUT"] as const,
    allowedRequestHeaders: [...REMOTE_REQUEST_HEADERS, THREAD_HEADERS.checkout.threadId] as const,
    allowedContentTypes: ["text/plain"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  {
    kind: "exact" as const,
    path: PROJECT_HOOK_RESULTS_PATH,
    methods: ["GET"] as const,
    maxResponseBytes: 2 * 1_048_576,
  },
  ...PERSON_PAIRED_DEVICE_ROUTES.map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
  })),
  // Landing explicitly ticked ignored files after a repository clone completes
  // on this host: bounded JSON payload for a person-paired device only.
  {
    kind: "exact" as const,
    path: "/api/projects/repository-bootstrap/land-files",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: REPOSITORY_BOOTSTRAP_LAND_FILES_MAX_BODY_BYTES,
  },
  // A thread secret's card on a device that acts as the person: eight fields of the largest value.
  {
    kind: "exact" as const,
    path: PAIRED_THREAD_SECRETS_PATH,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 262_144,
  },
  // One-use credential cards on a device that acts as the host's person: GET
  // reads pending cards for one thread (`?threadId=`), POST submits a one-use
  // answer or decline. Uncatalogued, so restricted and hub-introduced devices
  // never reach it; the route itself refuses any non-person or agent session.
  {
    kind: "exact" as const,
    path: "/api/credential-requests",
    methods: ["GET", "POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    allowQuery: true as const,
    maxBodyBytes: 8_192,
    maxResponseBytes: 32 * 1_024,
  },
  // Saved-command credential runs on a device that acts as the host's person:
  // GET reads saved bindings and pending runs for one checkout Project or thread,
  // POST reviews, approves, denies, or cancels a run (saving or removing
  // bindings stays local-window only). Uncatalogued for restricted devices.
  {
    kind: "exact" as const,
    path: "/api/secret-stores/command-bindings",
    methods: ["GET", "POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    allowQuery: true as const,
    maxBodyBytes: 16_384,
    maxResponseBytes: 512 * 1_024,
  },
  // One-time connector OAuth callback relay for a person-paired device:
  // JSON-only, tightly bounded, never in the restricted device catalogue.
  {
    kind: "exact" as const,
    path: "/api/extensions/mcp-sign-in/relay",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 8_192,
  },
  // The person's own reads and lists, for a device that person paired: every
  // approval and question their scope can answer and putting one off, the
  // fleet read, provider limits and an asked-for refresh, and the protected
  // files list and its changes. None has a catalogued action.
  ...["/api/fleet-activity", "/api/provider-usage-limits", "/api/octant-instructions"].map(
    (path) => ({
      kind: "exact" as const,
      path,
      methods: ["GET"] as const,
      allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    }),
  ),
  // A Full device may offer a location. Only a local window can take or open it.
  {
    kind: "exact" as const,
    path: CONTINUE_ON_DESKTOP_PATH,
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16_384,
  },
  // The local sender uses the window path. Only the chosen phone sees a waiting offer.
  {
    kind: "exact" as const,
    path: CONTINUE_ON_PHONE_PATH,
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 1024,
  },
  // The bounded thread list: the route parses its own query (`shelf`,
  // `before`, `modes`) and answers a device the person paired at Full only;
  // the restricted catalogue has no action for it.
  {
    kind: "exact" as const,
    path: THREAD_LIST_PATH,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowQuery: true,
  },
  // The route reads and bounds its own query: `?threadId=` narrows the list
  // to one thread, `reads=approval-answers` asks for what each approval can be
  // answered with, `reads=workflow-questions` asks to be listed workflow
  // questions, and any other query is refused there.
  {
    kind: "exact" as const,
    path: PENDING_REQUESTS_PATH,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowQuery: true,
  },
  // The work on this host a paired device may already open; the route narrows
  // the answer to the device that asked.
  {
    kind: "exact" as const,
    path: ACTIVE_WORK_PATH,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  // Every connected device is told when a new device joins, a hub guest
  // included: the read changes nothing, and dismissing or removing stays with
  // a Full host-person paired device (uncatalogued, so restricted and
  // hub-introduced devices are refused before reaching the route).
  {
    kind: "exact" as const,
    path: NEW_DEVICE_ALERTS_PATH,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: `${NEW_DEVICE_ALERTS_PATH}/dismiss`,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 1_024,
  },
  {
    kind: "exact" as const,
    path: `${PENDING_REQUESTS_PATH}/defer`,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 1_024,
  },
  // Full devices only. The destination checks the selected direct registration.
  {
    kind: "exact" as const,
    path: MOVE_PHONE_PATH,
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4096,
  },
  // Moving a thread from a device the host's own person paired directly at
  // Full. A list of selected new files can exceed the ordinary card answer.
  {
    kind: "exact" as const,
    path: PERSONAL_MOVE_COMMAND_PATH,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: PERSONAL_MOVE_MAX_BYTES,
  },
  // This thread's live visitor links, for the same devices.
  {
    kind: "exact" as const,
    path: THREAD_VISITOR_LINKS_PATH,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowQuery: true,
  },
  ...[THREAD_VISITOR_LINK_SHARE_PATH, THREAD_VISITOR_LINK_STOP_PATH].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 1_024,
  })),
  // A thread's move cards: an agent's waiting move request and a limited
  // arrival, read by `?mode=&threadId=` and answered on the commands route.
  // Catalogued as reading the overview and answering a request once, so a
  // device paired at Approve and steer answers the card of a thread its
  // window shows; the route refuses an agent's grant and holds adoption to a
  // person here.
  {
    kind: "exact" as const,
    path: THREAD_MOVE_REQUEST_ROUTES.read,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowQuery: true,
  },
  {
    kind: "exact" as const,
    path: THREAD_MOVE_REQUEST_ROUTES.commands,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/provider-usage-limits/refresh",
    methods: ["POST"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/sandbox-restrictions",
    methods: ["GET"] as const,
    allowQuery: true as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/sandbox-restrictions/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 131_072,
  },
  {
    kind: "exact" as const,
    path: "/api/protected-files",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/protected-files/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 8_192,
  },
  // Settings › Permissions › Blocked tools, which a device the host's own
  // person paired reads and changes as a window does.
  {
    kind: "exact" as const,
    path: "/api/blocked-tools",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/blocked-tools/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  },
  // The host's shell settings, for a device the host's own person paired: it
  // has no window here to bootstrap, so this is where it reads them and
  // replaces them (a thread's Reply detail, for one).
  {
    kind: "exact" as const,
    path: SHELL_SETTINGS_PATH,
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 512 * 1_024,
  },
  // A Project's design systems, for a device the host's own person paired:
  // the list and one file are reads, a save is a POST the route holds to its
  // own 256 KiB document bound.
  {
    kind: "exact" as const,
    path: "/api/design-systems",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    namesProjectInQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/design-systems/file",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 300_000,
    namesProjectInQuery: true as const,
  },
  // Host control, for a device the host's own person paired: status, the
  // data map, the retention windows and web search are reads; service
  // lifecycle, backup, memory limits, retention, web search and purge are
  // changes the route holds to 8 KiB.
  ...["status", "data-map", "thread-retention", "web-search"].map((name) => ({
    kind: "exact" as const,
    path: `/api/host-control/${name}`,
    methods:
      name === "thread-retention" || name === "web-search"
        ? (["GET", "POST"] as const)
        : (["GET"] as const),
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 8_192,
  })),
  ...[
    "lifecycle",
    "update",
    "backup",
    "restore",
    "memory-limits",
    "thread-purge",
    "web-search/key",
  ].map((name) => ({
    kind: "exact" as const,
    path: `/api/host-control/${name}`,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 8_192,
  })),
  // Paired devices and pairing requests, for a device the host's own person
  // paired: the lists are reads, every change a POST.
  ...PAIRED_DEVICE_ADMINISTRATION_ROUTES.map(({ path, method }) => ({
    kind: "exact" as const,
    path,
    methods: [method],
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  })),
  // Access activity and change notices; the route answers only a device
  // paired at Full and no restricted device reaches it through the catalogue.
  ...PAIRED_DEVICE_ACCESS_ACTIVITY_ROUTES.map(({ path, method }) => ({
    kind: "exact" as const,
    path,
    methods: [method],
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  })),
  {
    kind: "exact" as const,
    path: "/api/person-memory",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/todos/changes",
    methods: ["GET"] as const,
    allowQuery: true as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/todos",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/thread-folders",
    methods: ["GET"] as const,
    allowQuery: true as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/usage/dashboard",
    methods: ["POST"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/usage/query",
    methods: ["POST"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/usage/diagnostics",
    methods: ["POST"] as const,
  },
  // Combined spoke plan-limit readings when this computer is the acting hub.
  // Uncatalogued so only a Full host-person paired device reaches it; the
  // handler re-checks the principal too.
  {
    kind: "exact" as const,
    path: "/api/usage/hub-members",
    methods: ["GET"] as const,
    maxResponseBytes: 524_288,
  },
  // Thread plans: read for paired devices, commands for Full host-person devices only.
  {
    kind: "exact" as const,
    path: "/api/plans",
    methods: ["GET"] as const,
    allowQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/plans/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 256 * 1_024,
  },
  // A thread's Goal and its loop. Uncatalogued, so only a Full host-person
  // paired device reaches them; each handler re-checks the principal too.
  {
    kind: "exact" as const,
    path: "/api/goals",
    methods: ["GET"] as const,
    allowQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/goals/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/goal-loops",
    methods: ["GET"] as const,
    allowQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/goal-loops/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  // Opening a thread's Side Chat and preparing a reply for its source draft.
  // Full host-person only, and uncatalogued like the Goal routes.
  {
    kind: "exact" as const,
    path: "/api/side-chats/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4 * 1_024,
  },
  // Read-only `#` pull-request and issue mention lookup; `/api/thread-mentions/commands`
  // remains local-only.
  {
    kind: "exact" as const,
    path: "/api/thread-mentions/trackers",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  // Full host-person only. Leave this out of the narrower device action catalogue.
  {
    kind: "exact" as const,
    path: "/api/thread-mentions/agents",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
    maxResponseBytes: AGENT_MENTION_MAX_RESPONSE_BYTES,
  },
  // Server Projects (read, bind, rename, remove, saved actions, Developer
  // tools), server load, setup checks, relayed previews, cloud machines and
  // provider cloud jobs, for a device the host's own person paired. Hub-introduced
  // devices and agent grants are held to the remote action catalogue (none of
  // these is catalogued) and refused again inside each route.
  {
    kind: "exact" as const,
    path: "/api/server-projects",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
    namesProjectInQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/server-projects/resources",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    namesProjectInQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/server-project-preview",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
    namesProjectInQuery: true as const,
  },
  {
    kind: "exact" as const,
    path: "/api/remote-setup-check",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/cloud-machines",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/provider-cloud",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 131_072,
  },
  // Scanning the host for installed provider commands and connecting what
  // the scan found, for a device the host's own person paired; the route
  // refuses every other.
  ...[
    "/api/providers/discovery/scan",
    "/api/providers/discovery/connect",
    "/api/providers/discovery/use-scanned-binary",
  ].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  })),
  // The provider history read and the two host-wide ledger purges, for a
  // device the host's own person paired; the routes refuse every other.
  ...["/api/usage/local-history", "/api/usage/reset", "/api/usage/retain"].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  })),
  // Agents settings and the local work resource limits, read and changed by a
  // device the host's own person paired; the route refuses every other device
  // session and journals the device as the actor.
  {
    kind: "exact" as const,
    path: "/api/agent-run-settings",
    methods: ["GET", "PUT"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/agent-run-settings/resources",
    methods: ["GET"] as const,
  },
  // A coordinator's playbook runs and its Project's playbooks, and the
  // playbook limits, read and changed by a device the host's own person
  // paired as a local window does; the route refuses every other device
  // session and journals the device as the actor.
  {
    kind: "exact" as const,
    path: "/api/playbooks",
    methods: ["GET"] as const,
    // `?threadId=`; the route reads only that key.
    allowQuery: true,
  },
  {
    kind: "exact" as const,
    path: "/api/playbooks/limits",
    methods: ["GET"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/playbooks/commands",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  // Workflows: a Project's workflow files and runs, one run's steps and
  // revision, the run that owns a turn, and the commands that enable, start and steer them, read and
  // sent by a device the host's own person paired at Full; the service
  // refuses every other session. Each route is its own exact entry, because a
  // prefix entry drops the response cap, and answers at most 2 MiB.
  ...(
    [
      "/api/workflows/definitions",
      "/api/workflows/definition",
      "/api/workflows/runs",
      "/api/workflows/run",
      "/api/workflows/step",
      "/api/workflows/revision",
      "/api/workflows/turn-owner",
    ] as const
  ).map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["GET"] as const,
    allowQuery: true,
    maxResponseBytes: 2 * 1_048_576,
  })),
  {
    kind: "exact" as const,
    path: "/api/workflows/commands",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 256 * 1_024,
    maxResponseBytes: 2 * 1_048_576,
  },
  // Safe networks and the Network limits switch, read and changed by a device
  // the host's own person paired; the route refuses a change from every other
  // device session and journals the device as the actor.
  {
    kind: "exact" as const,
    path: "/api/access/safe-networks",
    methods: ["GET", "POST"] as const,
    // `?projectId=`; the route reads only that key.
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  // A thread's wake-ups, read and cancelled or run by a device the host's own
  // person paired; the route refuses every other device session itself.
  {
    kind: "exact" as const,
    path: "/api/thread-wakeups",
    methods: ["GET"] as const,
    // `?mode=&threadId=`; the route refuses every other query itself.
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/thread-wakeups/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/usage/host-health",
    methods: ["POST"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/usage/export",
    methods: ["POST"] as const,
  },
  // The diagnostics export, its journal-growth read and the support bundle,
  // for a device the host's own person paired as a local window takes them
  // (maintainer decision, 2026-11-12); the routes refuse every other device,
  // and the desktop save stays on the loopback chain, never forwarded.
  {
    kind: "exact" as const,
    path: "/api/diagnostics/export",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 8 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/diagnostics/journal-growth",
    methods: ["GET"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/diagnostics/bundle",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/diagnostics/bundle/preview",
    methods: ["GET"] as const,
  },
  {
    kind: "exact" as const,
    path: "/api/host/resources",
    methods: ["GET"] as const,
    // `?detail=vitals`; the route refuses every other query itself.
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    maxResponseBytes: 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/search",
    methods: ["GET"] as const,
    // `?q=&scope=&project=`; the route refuses every other query key itself.
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/replica-sync/status",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  // Artifact replica store settings and membership, for a device the host's
  // own person paired; each route refuses every other device session itself.
  {
    kind: "exact" as const,
    path: "/api/replica-store/settings",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/replica-store/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16_384,
  },
  {
    kind: "exact" as const,
    path: "/api/replica-membership/state",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/replica-membership/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 262_144,
  },
  // Shield server registry (`Settings › Computers & devices › Your servers`), read and
  // changed by a device the host's own person paired; the route refuses a
  // change from every other device session and journals the device as actor.
  {
    kind: "exact" as const,
    path: "/api/shield/servers",
    methods: ["GET", "POST"] as const,
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  // Routine notification preferences, delivery reads, and phone push gateway
  // settings. Restricted devices stay read-only via the action catalogue; a
  // person-paired device changes them as a local window does.
  {
    kind: "exact" as const,
    path: "/api/automation-notifications",
    methods: ["GET", "PUT"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  {
    kind: "exact" as const,
    path: "/api/automation-notifications/status",
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  {
    kind: "exact" as const,
    path: "/api/automation-notifications/deliveries",
    methods: ["GET"] as const,
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  // Artifact library, tags, Claude page snapshots/copies, mirror, and synced
  // artifacts. Restricted devices reach only `/api/artifacts/library` under
  // `project.overview.read`; person-paired devices reach all of them.
  ...[
    "/api/artifacts/library",
    "/api/artifacts/tag",
    "/api/artifacts/claude-snapshot",
    "/api/artifacts/claude-copy",
    "/api/artifacts/synced",
  ].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
  })),
  {
    kind: "exact" as const,
    path: "/api/artifacts/mirror",
    methods: ["GET", "POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  // Preparing a private snapshot requires the host person. Restricted devices may
  // export without captures or tool records and are refused tool-call records;
  // person-paired devices read both as a local window does.
  ...["/api/threads/share-snapshot", "/api/threads/export", "/api/threads/tool-call-records"].map(
    (path) => ({
      kind: "exact" as const,
      path,
      methods: ["POST"] as const,
      allowedContentTypes: ["application/json"] as const,
      maxBodyBytes: 16 * 1_024,
    }),
  ),
  // How far the host's person has read their threads. Any access level may
  // post it; the route refuses every device its person did not pair.
  {
    kind: "exact" as const,
    path: THREAD_READ_POSITIONS_PATH,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 32 * 1_024,
  },
  // Provider tooling management, for a device the host's own person paired.
  ...[
    "/api/provider-tooling/list",
    "/api/provider-tooling/plan",
    "/api/provider-tooling/cancel",
    "/api/provider-tooling/apply",
  ].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  })),
  // Which MCP servers Plan may reach, shown beside that tooling. A hub-introduced
  // or restricted device is refused before dispatch, as for the tooling itself.
  { kind: "exact" as const, path: "/api/mcp-plan-read-only", methods: ["GET"] as const },
  {
    kind: "exact" as const,
    path: "/api/mcp-plan-read-only/commands",
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 16 * 1_024,
  },
  // Kept provider sessions, background live tasks, and what a checkout thread waits
  // on, for a device the host's own person paired; each route refuses
  // restricted devices.
  ...[
    "/api/code-live-tasks",
    THREAD_PROTOCOL.waits,
    "/api/thread-waits",
    "/api/code-native-sessions",
    "/api/work-live-tasks",
    "/api/work-native-sessions",
  ].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["GET"] as const,
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  })),
  ...[
    "/api/code-live-tasks/stop",
    THREAD_PROTOCOL.stopWait,
    "/api/thread-waits/commands",
    "/api/code-native-sessions/adopt",
    "/api/code-native-sessions/import",
    "/api/work-live-tasks/stop",
    "/api/work-native-sessions/adopt",
  ].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  })),
  // A thread's subagents, read, stopped and sent a note by a device the host's
  // own person paired at Full (maintainer decision, 2026-12-13); Background
  // stays with a window here. No remote action covers these, so every other
  // device is refused before the route, and the route refuses it again.
  {
    kind: "exact" as const,
    path: "/api/agent-runs/parent-summary",
    methods: ["GET"] as const,
    allowQuery: true,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  ...["/api/agent-runs/cancel", "/api/agent-runs/observed/stop"].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  })),
  ...["/api/agent-runs/steer", "/api/agent-runs/observed/message"].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 65_536,
  })),
  ...["/api/agent-grants", "/api/agent-grants/threads"].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["GET"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  })),
  {
    kind: "exact" as const,
    path: "/api/agent-grants/revoke",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
  },
  // Making, changing and revoking a grant, connection codes and keys, from a
  // device the host's own person paired; the route refuses every other
  // session and journals the device as the actor.
  {
    kind: "exact" as const,
    path: "/api/agent-grants/commands",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 64 * 1_024,
  },
  // A pending app sign-in, from a device the host's own person paired: any
  // of them reads it and may deny it, and only one at Full approves it. The
  // route checks the principal again.
  ...[
    "/api/agent-grants/sign-in-requests/read",
    "/api/agent-grants/sign-in-requests/deny",
    "/api/agent-grants/sign-in-requests/approve",
  ].map((path) => ({
    kind: "exact" as const,
    path,
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  })),
  // Paired-device Browser remote control: one long-lived NDJSON frame/status
  // stream and a bounded 10 MiB file-chooser upload. Matched before the
  // `/api/browser/` prefix so its request body keeps its own small budget and
  // file uploads fit the 10 MiB attachment budget; the stream itself passes
  // uncapped like every streamed product answer.
  {
    kind: "exact" as const,
    path: "/api/browser/remote-control/stream",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
  },
  // A capture is read back as a base64 data URL in JSON, and a recording's
  // video may be as large as the size limit allows, 200 MiB: about 267 MiB on
  // the wire, past the default budget
  // that cut a paired device's read of any recording over about 6 MiB.
  {
    kind: "exact" as const,
    path: "/api/browser/captures/image",
    methods: ["POST"] as const,
    allowedRequestHeaders: REMOTE_REQUEST_HEADERS,
    allowedContentTypes: ["application/json"] as const,
    maxBodyBytes: 4_096,
    maxResponseBytes: Math.ceil(MAX_BROWSER_RECORDING_BYTES / 3) * 4 + 4_096,
  },
  {
    kind: "exact" as const,
    path: "/api/browser/remote-control/file",
    methods: ["POST"] as const,
    allowedRequestHeaders: [
      ...REMOTE_REQUEST_HEADERS,
      "x-octant-browser-lease-id",
      "x-octant-browser-chooser-id",
      "x-octant-browser-file-name",
    ] as const,
    allowedContentTypes: REMOTE_CONTENT_TYPES,
    acceptsAnyAttachmentType: true as const,
    maxBodyBytes: REMOTE_ATTACHMENT_UPLOAD_MAX_BODY_BYTES,
    uploadsAttachment: true as const,
  },
  // Authenticated retrieval of a single-use ticketed Canvas design page HTML
  // document for native mobile companions, including over the hub device relay
  // (where pre-auth routes remain strictly limited to handshake paths). Only
  // fetch requests (absent or `Sec-Fetch-Dest: empty`) may reach it so browser
  // document/iframe navigations are refused before auth strips `sec-fetch-*`.
  {
    kind: "exact" as const,
    path: "/api/canvas/design-page-document",
    methods: ["GET"] as const,
    allowQuery: true as const,
    allowedFetchDestinations: ["empty"] as const,
    responsePolicy: CANVAS_DESIGN_PAGE_POLICY,
  },
  ...[
    "/api/agent-profiles",
    "/api/android/",
    "/api/apple/",
    "/api/automations/",
    "/api/browser/",
    "/api/chat/",
    "/api/code/",
    "/api/computer-use/",
    "/api/context/",
    "/api/machine/",
    "/api/work/",
    "/api/extensions/inspect",
    "/api/extensions/preview",
    "/api/extensions/snapshot",
    "/api/extensions/state",
    "/api/preview/",
    "/api/canvas/",
    "/api/projects/",
    "/api/spend-ceilings",
    "/api/theme/",
    "/api/zen",
  ].map((path) => ({
    kind: "prefix" as const,
    path,
    methods: ["GET", "HEAD", "POST"] as const,
  })),
].map((match) => {
  return {
    id: `product-${match.path.slice(5).replaceAll("/", "-") || "root"}`,
    match: { kind: match.kind, path: match.path },
    surface: "authenticated-product" as const,
    methods: match.methods,
    allowedRequestHeaders:
      "allowedRequestHeaders" in match ? match.allowedRequestHeaders : REMOTE_REQUEST_HEADERS,
    allowedContentTypes:
      "allowedContentTypes" in match ? match.allowedContentTypes : REMOTE_CONTENT_TYPES,
    ...("maxBodyBytes" in match ? { maxBodyBytes: match.maxBodyBytes } : {}),
    ...(match.kind === "exact" && "maxResponseBytes" in match
      ? { maxResponseBytes: match.maxResponseBytes }
      : {}),
    ...("uploadsAttachment" in match ? { uploadsAttachment: match.uploadsAttachment } : {}),
    ...("savesFile" in match ? { savesFile: match.savesFile } : {}),
    ...("acceptsAnyAttachmentType" in match
      ? { acceptsAnyAttachmentType: match.acceptsAnyAttachmentType }
      : {}),
    ...("allowedFetchDestinations" in match
      ? { allowedFetchDestinations: match.allowedFetchDestinations }
      : {}),
    ...("responsePolicy" in match ? { responsePolicy: match.responsePolicy } : {}),
    // An exact route takes a query only when it says so: one naming a Project
    // there, or one that declares `allowQuery` because its own handler reads
    // and bounds the query (the load read's `?detail=vitals`, search's
    // `?q=&scope=`). Dropping the declaration refused those reads from every
    // paired device before they reached their route.
    allowQuery:
      match.kind === "prefix" ||
      "namesProjectInQuery" in match ||
      ("allowQuery" in match && match.allowQuery === true),
  };
});

const DEFAULT_AUTHENTICATED_ROUTES: readonly RemoteRouteDefinition[] = [
  ...DEFAULT_AUTHENTICATED_SERVICE_ROUTES,
  ...DEFAULT_AUTHENTICATED_ROUTE_MATCHES,
];

/** The product and remote-auth routes the private listener forwards by default. */
export function listDefaultRemoteAuthenticatedRoutes(): readonly RemoteRouteDefinition[] {
  return DEFAULT_AUTHENTICATED_ROUTES;
}

type RemoteHttpMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";
type RemoteRouteSurface = "pre-auth" | "authenticated-product" | "server-proxy";
type RemoteRouteMatch =
  | { readonly kind: "exact"; readonly path: string }
  | { readonly kind: "prefix"; readonly path: string; readonly childAction?: string };

export interface RemoteRouteDefinition {
  readonly id: string;
  readonly match: RemoteRouteMatch;
  readonly surface: RemoteRouteSurface;
  readonly methods: readonly RemoteHttpMethod[];
  readonly allowedRequestHeaders?: readonly string[];
  readonly allowedContentTypes?: readonly string[];
  readonly allowQuery?: boolean;
  readonly maxBodyBytes?: number;
  readonly maxResponseBytes?: number;
  /**
   * When set, any request that carries a `Sec-Fetch-Dest` header must match one
   * of these values before reaching the route (checked before authentication
   * strips `sec-fetch-*` headers).
   */
  readonly allowedFetchDestinations?: readonly string[];
  /** The Content-Security-Policy this route's responses carry instead of the default. */
  readonly responsePolicy?: string;
  /**
   * A served Content-Security-Policy the gateway keeps in place of
   * `responsePolicy`. It must recognise only policies the host itself writes,
   * so an answer can never widen its own policy.
   */
  readonly keepsResponsePolicy?: (policy: string) => boolean;
  /**
   * Set only on the proxy route that relays a paired device's request to its
   * dev server. The route's body budget is its own, above the listener's
   * default; any media type passes, since the dev server decides what it
   * accepts; and a response the relay marks as the dev server's own passes
   * with its headers unchanged and no size cap (the relay bounds it by idle
   * time). The host's own answers on the route keep the listener's headers
   * and budget.
   */
  readonly relaysDevServer?: true;
  /**
   * Set only on the device relay's tunnel route. An answer that accepted the
   * WebSocket upgrade passes as it is, so the listener's transport can take
   * the acceptance; the hub's own tunnel cap bounds how many stay open.
   */
  readonly opensDeviceRelay?: true;
  /**
   * Set only on a mode's attachment upload route. Its body budget is its own,
   * above the listener's default, so a phone photo fits; its media types are
   * still the route's own.
   */
  readonly uploadsAttachment?: true;
  /**
   * Set only on the Files save route. A file's text may exceed the listener's
   * default body, so the route carries its own budget, as an upload does.
   */
  readonly savesFile?: true;
  /**
   * An attachment upload whose body may be a file of any media type, named as
   * `type/subtype`; `allowedContentTypes` then lists only the images the mode
   * sends natively.
   */
  readonly acceptsAnyAttachmentType?: true;
}

export type RemoteRouteResponse = Response | undefined;

export interface RedactedRemoteRequestFacts {
  readonly method: string;
  readonly surface: "web-assets" | RemoteRouteSurface | "local-only" | "unknown";
  readonly authority: "matched" | "mismatched";
  readonly origin: "absent" | "matched" | "mismatched";
  readonly forwardedHeaders: boolean;
}

export type RemoteRouteDecision =
  | {
      readonly kind: "allow";
      readonly surface: "web-assets" | RemoteRouteSurface;
      readonly route?: RemoteRouteDefinition;
      readonly headers: Headers;
      readonly maxBodyBytes: number;
      readonly maxResponseBytes: number;
      readonly facts: RedactedRemoteRequestFacts;
    }
  | {
      readonly kind: "preflight";
      readonly headers: Headers;
      readonly facts: RedactedRemoteRequestFacts;
    }
  | {
      readonly kind: "reject";
      readonly response: Response;
      readonly facts: RedactedRemoteRequestFacts;
    };

export interface RemoteRoutePolicyOptions {
  readonly origin: string;
  readonly preAuthRoutes?: readonly RemoteRouteDefinition[];
  readonly authenticatedRoutes?: readonly RemoteRouteDefinition[];
  readonly serverProxyRoutes?: readonly RemoteRouteDefinition[];
  readonly maxBodyBytes?: number;
  readonly maxResponseBytes?: number;
  readonly maxConcurrentRequests?: number;
  readonly maxConcurrentServerProxyRequests?: number;
  /**
   * The origin of the hub's web app, when this host is a spoke that holds a
   * roster naming one. A browser guest on the hub's page reaches the spoke
   * directly from there, so the page's origin may make the few signed requests
   * in `HUB_WEB_APP_REQUESTS` and no other.
   */
  readonly hubWebOrigin?: () => string | undefined;
  /**
   * The web origins of the roster members this host, as a hub, serves its web
   * app to. The page may connect to exactly these besides itself, so a browser
   * on it can reach each spoke; read per response so a roster change applies.
   */
  readonly spokeWebOrigins?: () => readonly string[];
}

export interface RemoteRoutePolicy {
  readonly inspect: (request: Request) => RemoteRouteDecision;
  /** A concurrency slot on the proxy surface's budget, or on everything else's. */
  readonly acquire: (surface?: "web-assets" | RemoteRouteSurface) => (() => void) | undefined;
  readonly maxBodyBytes: number;
  readonly maxResponseBytes: number;
}

export interface RemoteRouteHandlerOptions {
  readonly policy: RemoteRoutePolicy;
  readonly webAssets: (request: Request) => RemoteRouteResponse | Promise<RemoteRouteResponse>;
  readonly preAuth: (
    request: Request,
    route: RemoteRouteDefinition,
    facts?: RemoteRouteFacts,
  ) => RemoteRouteResponse | Promise<RemoteRouteResponse>;
  readonly authenticatedProduct: (
    request: Request,
    route: RemoteRouteDefinition,
    facts?: RemoteRouteFacts,
  ) => RemoteRouteResponse | Promise<RemoteRouteResponse>;
  /** Absent, every proxy route answers not found. */
  readonly serverProxy?: (
    request: Request,
    route: RemoteRouteDefinition,
    facts?: RemoteRouteFacts,
  ) => RemoteRouteResponse | Promise<RemoteRouteResponse>;
  /**
   * Whether a proxy request's cookie names a live proxy session whose device
   * still stands, asked before its body is read. Absent, none does.
   */
  readonly hasServerProxySession?: (request: Request) => boolean;
}

/**
 * Transport facts passed through to route handlers by the facts-aware route
 * handler. The gateway derives these from the accepted socket so protocol and
 * authentication handlers receive the trusted source class without reading
 * headers.
 */
export interface RemoteRouteFacts {
  readonly sourceClass: "loopback" | "lan-private" | "tailscale" | "unknown";
  readonly sourceKey: string;
  /** The peer's private-network address, for a new-device alert only. */
  readonly privateAddress?: string;
  /** The remote-access state when the gateway first admitted an agent request. */
  readonly agentAccessPauseSignal?: AbortSignal;
  /** Set only on a request a paired device sent through its hub's device relay. */
  readonly relayed?: true;
  /** The relayed device's key fingerprint; a session there must be that device's. */
  readonly relayedDeviceFingerprint?: string;
}

/**
 * The pre-auth routes a paired device uses to reach its session: the signed
 * host hello, negotiation, and the device-key sign-in. Every other pre-auth
 * route (pairing, hub member routes, agent access, push, the server proxy's
 * own sign-in) is for the private network, never for the relay.
 */
const RELAYED_PRE_AUTH_PATHS: ReadonlySet<string> = new Set([
  "/health",
  "/api/remote/hello",
  "/api/remote/negotiate",
  "/api/remote/auth/challenge",
  "/api/remote/auth/session",
]);

/**
 * Whether a request that arrived through the device relay may reach this
 * route at all: only what a paired device reaches with its session, never
 * by default because a route exists.
 */
/** Authenticated routes for the private network alone; a relayed request never reaches them. */
const PRIVATE_ONLY_ROUTE_IDS: ReadonlySet<string> = new Set(["remote-relay-address"]);

function relayedMayReach(decision: Extract<RemoteRouteDecision, { readonly kind: "allow" }>) {
  if (decision.route !== undefined && PRIVATE_ONLY_ROUTE_IDS.has(decision.route.id)) return false;
  if (decision.surface === "authenticated-product" || decision.surface === "web-assets")
    return true;
  const match = decision.route?.match;
  return (
    decision.surface === "pre-auth" &&
    match?.kind === "exact" &&
    RELAYED_PRE_AUTH_PATHS.has(match.path)
  );
}

export const REMOTE_SECURITY_POLICY = {
  hsts: "max-age=31536000; includeSubDomains",
  csp: "default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; media-src 'self' blob:",
  nosniff: "nosniff",
  referrer: "no-referrer",
} as const;

export function createRemoteRoutePolicy(options: RemoteRoutePolicyOptions): RemoteRoutePolicy {
  const parsedOrigin = parseRemoteOrigin(options.origin);
  const preAuthRoutes = validateRoutes(
    options.preAuthRoutes ?? DEFAULT_PRE_AUTH_ROUTES,
    "pre-auth",
  );
  const authenticatedRoutes = validateRoutes(
    options.authenticatedRoutes ?? DEFAULT_AUTHENTICATED_ROUTES,
    "authenticated-product",
  );
  const serverProxyRoutes = validateRoutes(
    options.serverProxyRoutes ?? DEFAULT_SERVER_PROXY_ROUTES,
    "server-proxy",
  );
  const routes = [...preAuthRoutes, ...authenticatedRoutes, ...serverProxyRoutes];
  const clampBodyToDefault = options.maxBodyBytes !== undefined;
  const clampResponseToDefault = options.maxResponseBytes !== undefined;
  const maxBodyBytes = boundedPositiveInteger(
    options.maxBodyBytes ?? DEFAULT_BODY_BYTES,
    "remote request body budget",
  );
  const maxResponseBytes = boundedPositiveInteger(
    options.maxResponseBytes ?? DEFAULT_RESPONSE_BYTES,
    "remote response stream budget",
  );
  const maxConcurrentRequests = boundedPositiveInteger(
    options.maxConcurrentRequests ?? DEFAULT_CONCURRENT_REQUESTS,
    "remote concurrency budget",
  );
  const maxConcurrentServerProxyRequests = boundedPositiveInteger(
    options.maxConcurrentServerProxyRequests ?? DEFAULT_CONCURRENT_SERVER_PROXY_REQUESTS,
    "remote proxy concurrency budget",
  );
  const active = { other: 0, "server-proxy": 0 };

  return {
    maxBodyBytes,
    maxResponseBytes,
    acquire: (surface) => {
      const budget = surface === "server-proxy" ? "server-proxy" : "other";
      const limit =
        budget === "server-proxy" ? maxConcurrentServerProxyRequests : maxConcurrentRequests;
      if (active[budget] >= limit) return undefined;
      active[budget] += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active[budget] -= 1;
      };
    },
    inspect: (request) =>
      inspectRequest(
        request,
        parsedOrigin,
        routes,
        maxBodyBytes,
        maxResponseBytes,
        clampBodyToDefault,
        clampResponseToDefault,
        options.hubWebOrigin?.(),
        options.spokeWebOrigins?.() ?? [],
      ),
  };
}

/**
 * What a browser on the hub's own page may ask a spoke from that other origin:
 * admit it as a guest, and read the alerts and holds an owner device sees. Both
 * reads change nothing; every request that changes something (and so asks for
 * an unlock, which a passkey bound to the hub's origin cannot give here) stays
 * same-origin. Each is signed by the browser's device key and judged by the
 * handler, so the origin is a door the handler still has to open.
 */
const HUB_WEB_APP_REQUESTS: ReadonlyArray<{ readonly method: string; readonly path: string }> = [
  { method: "POST", path: "/api/hub/guest" },
  { method: "GET", path: "/api/hub/owner/alerts" },
  { method: "GET", path: "/api/hub/owner/held-members" },
];

function hubWebAppMayAsk(request: Request, pathname: string): boolean {
  const method =
    request.method.toUpperCase() === "OPTIONS"
      ? normalizedHeader(request.headers, "access-control-request-method")?.toUpperCase()
      : request.method.toUpperCase();
  return HUB_WEB_APP_REQUESTS.some((entry) => entry.method === method && entry.path === pathname);
}

export function createRemoteRouteHandler(
  options: RemoteRouteHandlerOptions,
): (request: Request, facts?: RemoteRouteFacts) => Promise<Response> {
  const unauthenticatedProxyBySource = new Map<string, number>();
  return async (request, facts) => {
    const decision = options.policy.inspect(request);
    if (decision.kind === "reject") return decision.response;
    if (decision.kind === "preflight")
      return new Response(null, { status: 204, headers: decision.headers });
    if (facts?.relayed === true && !relayedMayReach(decision)) {
      await request.body?.cancel().catch(() => undefined);
      return Response.json(
        { status: "refused", kind: RELAYED_ADMIN_REFUSED },
        { status: 403, headers: decision.headers },
      );
    }

    let maxBodyBytes = decision.maxBodyBytes;
    let releaseUnauthenticated: (() => void) | undefined;
    if (decision.surface === "server-proxy" && options.hasServerProxySession?.(request) !== true) {
      maxBodyBytes = Math.min(maxBodyBytes, UNAUTHENTICATED_SERVER_PROXY_BODY_BYTES);
      if (declaredBodyBytes(request) > maxBodyBytes) {
        await request.body?.cancel().catch(() => undefined);
        return rejectionResponse(413, decision.headers);
      }
      const source = facts?.sourceKey ?? "";
      const held = unauthenticatedProxyBySource.get(source) ?? 0;
      if (held >= UNAUTHENTICATED_SERVER_PROXY_PER_SOURCE) {
        await request.body?.cancel().catch(() => undefined);
        return rejectionResponse(429, decision.headers);
      }
      unauthenticatedProxyBySource.set(source, held + 1);
      let released = false;
      releaseUnauthenticated = () => {
        if (released) return;
        released = true;
        const next = (unauthenticatedProxyBySource.get(source) ?? 1) - 1;
        if (next <= 0) unauthenticatedProxyBySource.delete(source);
        else unauthenticatedProxyBySource.set(source, next);
      };
    }
    try {
      return await routeAdmitted(request, facts, decision, maxBodyBytes);
    } finally {
      // An unauthenticated request's answer is the host's own small refusal,
      // so its source slot ends with the handler rather than a body stream.
      releaseUnauthenticated?.();
    }
  };

  async function routeAdmitted(
    request: Request,
    facts: RemoteRouteFacts | undefined,
    decision: Extract<RemoteRouteDecision, { readonly kind: "allow" }>,
    maxBodyBytes: number,
  ): Promise<Response> {
    const release = options.policy.acquire(decision.surface);
    if (release === undefined) {
      return rejectionResponse(429, decision.headers);
    }
    let prepared: PreparedRequestResult;
    try {
      prepared = await prepareRequestBody(request, maxBodyBytes);
    } catch {
      release();
      return rejectionResponse(400, decision.headers);
    }
    if (prepared.kind !== "prepared") {
      release();
      return rejectionResponse(prepared.status, decision.headers);
    }
    let response: RemoteRouteResponse;
    try {
      if (decision.surface === "web-assets") {
        response = await options.webAssets(prepared.request);
      } else if (decision.surface === "pre-auth") {
        response = await options.preAuth(
          prepared.request,
          decision.route as RemoteRouteDefinition,
          facts,
        );
      } else if (decision.surface === "server-proxy") {
        response = await options.serverProxy?.(
          prepared.request,
          decision.route as RemoteRouteDefinition,
          facts,
        );
      } else {
        response = await options.authenticatedProduct(
          prepared.request,
          decision.route as RemoteRouteDefinition,
          facts,
        );
      }
    } catch {
      release();
      return rejectionResponse(503, decision.headers);
    }
    if (response === undefined) {
      release();
      return rejectionResponse(404, decision.headers);
    }
    if (
      decision.route?.relaysDevServer === true &&
      response.headers.get(REMOTE_SERVER_PROXY_RELAYED_HEADER) === REMOTE_SERVER_PROXY_RELAYED
    ) {
      // The dev server's own response: its headers stand and its body streams
      // uncapped, holding this request's slot until it ends.
      return withAdmissionRelease(response, release);
    }
    if (decision.route?.opensDeviceRelay === true && carriesWebSocketUpgrade(response)) {
      release();
      return response;
    }
    // A streamed product answer runs for as long as its view is open: a
    // Simulator's frames, a terminal's output, a Browser page, a file watch.
    // Each route bounds its own frames, and the stream ends when the client
    // stops reading. The listener's total-bytes cap cut the Simulator's live
    // view after about eight seconds and a terminal after 8 MiB of output, so
    // it no longer applies to them (maintainer request, 2026-11-30). A route
    // that declares its own response budget keeps it, and an ordinary answer
    // keeps the listener's.
    if (
      decision.surface === "authenticated-product" &&
      decision.route?.maxResponseBytes === undefined &&
      STREAMED_MEDIA_TYPES.has(
        response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ?? "",
      )
    ) {
      const headers = withSecurityHeaders(
        response.headers,
        decision.headers,
        decision.route?.responsePolicy !== undefined,
      );
      headers.delete("content-length");
      return withAdmissionRelease(
        new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        }),
        release,
      );
    }
    return limitResponse(
      response,
      securityHeadersFor(decision.route, decision.headers, response),
      decision.maxResponseBytes,
      release,
      decision.route?.responsePolicy !== undefined,
    );
  }
}

function securityHeadersFor(
  route: RemoteRouteDefinition | undefined,
  headers: Headers,
  response: Response,
): Headers {
  const served = response.headers.get("content-security-policy");
  if (served === null || route?.keepsResponsePolicy?.(served) !== true) return headers;
  const kept = new Headers(headers);
  kept.set("content-security-policy", served);
  return kept;
}

function inspectRequest(
  request: Request,
  origin: URL,
  routes: readonly RemoteRouteDefinition[],
  defaultMaxBodyBytes: number,
  defaultMaxResponseBytes: number,
  clampBodyToDefault: boolean,
  clampResponseToDefault: boolean,
  hubWebOrigin: string | undefined,
  spokeWebOrigins: readonly string[],
): RemoteRouteDecision {
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const headerOrigin = request.headers.get("origin");
  const authorityMatched = request.headers.get("host") === origin.host;
  const ownOrigin = headerOrigin === null || headerOrigin === origin.origin;
  const fromHubWebApp =
    !ownOrigin &&
    hubWebOrigin !== undefined &&
    headerOrigin === hubWebOrigin &&
    hubWebAppMayAsk(request, url.pathname);
  const originMatched = ownOrigin || fromHubWebApp;
  const forwardedHeaders = hasForwardedIdentity(request.headers);
  const pathSurface = classifyPath(url.pathname, routes);
  const facts: RedactedRemoteRequestFacts = {
    method,
    surface: pathSurface,
    authority: authorityMatched ? "matched" : "mismatched",
    origin: headerOrigin === null ? "absent" : ownOrigin ? "matched" : "mismatched",
    forwardedHeaders,
  };

  if (url.protocol !== "https:" || url.origin !== origin.origin || !authorityMatched) {
    return reject(400, facts);
  }
  if (forwardedHeaders) return reject(400, facts);
  if (!originMatched || headerOrigin === "null") return reject(403, facts);

  const fetchSite = normalizedHeader(request.headers, "sec-fetch-site");
  if (
    fetchSite !== undefined &&
    fetchSite !== "same-origin" &&
    fetchSite !== "none" &&
    !(fromHubWebApp && (fetchSite === "cross-site" || fetchSite === "same-site"))
  ) {
    return reject(403, facts);
  }

  if (method === "OPTIONS") {
    const route = routes.find((candidate) => matches(candidate.match, url.pathname));
    if (route === undefined || headerOrigin === null || !routeAllowsQuery(route, url)) {
      return reject(404, facts);
    }
    return inspectPreflight(
      request,
      route,
      facts,
      fromHubWebApp && headerOrigin !== null ? headerOrigin : origin.origin,
    );
  }

  if (pathSurface === "local-only" || pathSurface === "unknown") return reject(404, facts);
  if (pathSurface === "web-assets") {
    if (method !== "GET" && method !== "HEAD") return reject(405, facts);
    if (hasBody(request)) return reject(413, facts);
    const headers = remoteHeaders(headerOrigin === null ? undefined : headerOrigin, []);
    // The app frames one thing: a running design's page on this same origin.
    // The page's own meta policy allows any tailnet name; this header narrows
    // that to the spokes the roster names. A browser enforces both.
    const connectSrc =
      spokeWebOrigins.length === 0 ? "" : `; connect-src 'self' ${spokeWebOrigins.join(" ")}`;
    headers.set(
      "content-security-policy",
      `${REMOTE_SECURITY_POLICY.csp}${connectSrc}; frame-src ${origin.origin}${CANVAS_DESIGN_PAGE_PATH}`,
    );
    return allow(
      "web-assets",
      undefined,
      facts,
      headers,
      defaultMaxBodyBytes,
      defaultMaxResponseBytes,
    );
  }

  const route = routes.find((candidate) => matches(candidate.match, url.pathname));
  if (route === undefined || !routeAllowsQuery(route, url)) return reject(404, facts);
  if (!route.methods.includes(method as RemoteHttpMethod)) return reject(405, facts);
  const fetchDest = normalizedHeader(request.headers, "sec-fetch-dest");
  if (
    route.allowedFetchDestinations !== undefined &&
    fetchDest !== undefined &&
    !route.allowedFetchDestinations.includes(fetchDest)
  ) {
    return reject(403, facts);
  }
  const bodyLimit =
    route.maxBodyBytes !== undefined &&
    (!clampBodyToDefault ||
      route.relaysDevServer === true ||
      route.uploadsAttachment === true ||
      route.savesFile === true)
      ? route.maxBodyBytes
      : Math.min(route.maxBodyBytes ?? defaultMaxBodyBytes, defaultMaxBodyBytes);
  if (
    declaredBodyBytes(request) > bodyLimit ||
    (hasBody(request) && (method === "GET" || method === "HEAD"))
  ) {
    return reject(413, facts);
  }
  if (route.relaysDevServer !== true && hasBody(request) && !contentTypeAllowed(request, route)) {
    return reject(415, facts);
  }
  const headers = remoteHeaders(
    headerOrigin === null ? undefined : headerOrigin,
    route.allowedRequestHeaders ?? REMOTE_REQUEST_HEADERS,
  );
  if (route.responsePolicy !== undefined) {
    headers.set("content-security-policy", route.responsePolicy);
  }
  const responseLimit =
    route.maxResponseBytes !== undefined && !clampResponseToDefault
      ? route.maxResponseBytes
      : Math.min(route.maxResponseBytes ?? defaultMaxResponseBytes, defaultMaxResponseBytes);
  return allow(route.surface, route, facts, headers, bodyLimit, responseLimit);
}

function inspectPreflight(
  request: Request,
  route: RemoteRouteDefinition,
  facts: RedactedRemoteRequestFacts,
  origin: string,
): RemoteRouteDecision {
  const requestedMethod = normalizedHeader(
    request.headers,
    "access-control-request-method",
  )?.toUpperCase();
  const requestedHeaders = parseHeaderList(request.headers.get("access-control-request-headers"));
  const allowedHeaders = new Set(
    (route.allowedRequestHeaders ?? REMOTE_REQUEST_HEADERS).map((header) => header.toLowerCase()),
  );
  if (
    requestedMethod === undefined ||
    !route.methods.includes(requestedMethod as RemoteHttpMethod) ||
    requestedHeaders.some((header) => !allowedHeaders.has(header))
  ) {
    return reject(403, facts);
  }
  return {
    kind: "preflight",
    headers: remoteHeaders(origin, [...allowedHeaders].sort(), route.methods),
    facts,
  };
}

function classifyPath(
  pathname: string,
  routes: readonly RemoteRouteDefinition[],
): RedactedRemoteRequestFacts["surface"] {
  if (LOCAL_ONLY_PREFIXES.some((prefix) => pathMatchesPrefix(pathname, prefix)))
    return "local-only";
  const route = routes.find((candidate) => matches(candidate.match, pathname));
  if (route !== undefined) return route.surface;
  if (pathname.startsWith("/api/")) return "unknown";
  return "web-assets";
}

function validateRoutes(
  routes: readonly RemoteRouteDefinition[],
  surface: RemoteRouteSurface,
): readonly RemoteRouteDefinition[] {
  const ids = new Set<string>();
  for (const route of routes) {
    if (
      !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(route.id) ||
      ids.has(route.id) ||
      route.surface !== surface ||
      !route.match.path.startsWith("/") ||
      route.match.path.includes("..") ||
      route.match.path.includes("?") ||
      route.match.path.includes("#") ||
      route.match.path === "/api/" ||
      route.methods.length === 0 ||
      !validRouteBudget(route.maxBodyBytes) ||
      !validRouteBudget(route.maxResponseBytes) ||
      (surface === "authenticated-product" && !route.match.path.startsWith("/api/")) ||
      (surface === "server-proxy") !== pathMatchesPrefix(route.match.path, SERVER_PROXY_PREFIX) ||
      (route.relaysDevServer === true &&
        (surface !== "server-proxy" || route.maxBodyBytes === undefined)) ||
      ((route.uploadsAttachment === true || route.savesFile === true) &&
        (surface !== "authenticated-product" || route.maxBodyBytes === undefined)) ||
      isLocalOnlyMatch(route.match)
    ) {
      throw new Error("Remote route definition is invalid or local-only.");
    }
    ids.add(route.id);
  }
  return routes;
}

function validRouteBudget(value: number | undefined): boolean {
  return value === undefined || (Number.isSafeInteger(value) && value > 0);
}

function isLocalOnlyMatch(match: RemoteRouteMatch): boolean {
  return LOCAL_ONLY_PREFIXES.some((prefix) => pathMatchesPrefix(match.path, prefix));
}

function parseRemoteOrigin(value: string): URL {
  let origin: URL;
  try {
    origin = new URL(value);
  } catch {
    throw new Error("Remote origin is invalid.");
  }
  const effectivePort = origin.port === "" && origin.protocol === "https:" ? "443" : origin.port;
  if (
    origin.protocol !== "https:" ||
    origin.username !== "" ||
    origin.password !== "" ||
    origin.pathname !== "/" ||
    origin.search !== "" ||
    origin.hash !== "" ||
    effectivePort === ""
  ) {
    throw new Error("Remote origin must be an explicit HTTPS origin.");
  }
  return origin;
}

function matches(match: RemoteRouteMatch, pathname: string): boolean {
  if (match.kind === "exact") return pathname === match.path;
  if (!pathMatchesPrefix(pathname, match.path)) return false;
  if (match.childAction === undefined) return true;
  const [id, action, extra] = pathname.slice(match.path.length).split("/");
  return Boolean(id) && action === match.childAction && extra === undefined;
}

function pathMatchesPrefix(pathname: string, prefix: string): boolean {
  const boundary = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  return pathname === boundary || pathname.startsWith(`${boundary}/`);
}

function routeAllowsQuery(route: RemoteRouteDefinition, url: URL): boolean {
  return route.allowQuery === true || url.search === "";
}

function contentTypeAllowed(request: Request, route: RemoteRouteDefinition): boolean {
  const contentType = request.headers.get("content-type");
  if (contentType === null) return false;
  const mediaType = contentType.split(";", 1)[0]?.trim().toLowerCase();
  if (route.acceptsAnyAttachmentType === true && mediaType !== undefined) {
    return routeAcceptsAttachmentType(route, mediaType);
  }
  return (route.allowedContentTypes ?? REMOTE_CONTENT_TYPES).includes(mediaType as never);
}

/** Whether an attachment upload route takes a body of this media type. */
export function routeAcceptsAttachmentType(
  route: Pick<RemoteRouteDefinition, "acceptsAnyAttachmentType" | "allowedContentTypes">,
  mediaType: string,
): boolean {
  if (route.acceptsAnyAttachmentType === true) return ATTACHMENT_MEDIA_TYPE_PATTERN.test(mediaType);
  return (route.allowedContentTypes ?? []).includes(mediaType);
}

function declaredBodyBytes(request: Request): number {
  const value = request.headers.get("content-length");
  if (value === null) return 0;
  if (!/^\d+$/.test(value)) return Number.POSITIVE_INFINITY;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function hasBody(request: Request): boolean {
  return (
    request.body !== null ||
    declaredBodyBytes(request) > 0 ||
    request.headers.has("transfer-encoding")
  );
}

type PreparedRequestResult =
  | { readonly kind: "prepared"; readonly request: Request }
  | { readonly kind: "too-large"; readonly status: 413 }
  | { readonly kind: "aborted"; readonly status: 400 };

async function prepareRequestBody(
  request: Request,
  maxBodyBytes: number,
): Promise<PreparedRequestResult> {
  const declared = declaredBodyBytes(request);
  if (declared > maxBodyBytes) {
    await request.body?.cancel().catch(() => undefined);
    return { kind: "too-large", status: 413 };
  }
  if (request.body === null) return { kind: "prepared", request };
  if (request.bodyUsed) {
    await request.body.cancel().catch(() => undefined);
    return { kind: "aborted", status: 400 };
  }

  let reader: ReadableStreamDefaultReader<Uint8Array>;
  try {
    reader = request.body.getReader();
  } catch {
    await request.body.cancel().catch(() => undefined);
    return { kind: "aborted", status: 400 };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done || next.value === undefined) break;
      if (total + next.value.byteLength > maxBodyBytes) {
        await reader.cancel();
        return { kind: "too-large", status: 413 };
      }
      chunks.push(next.value);
      total += next.value.byteLength;
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { kind: "aborted", status: 400 };
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const headers = new Headers(request.headers);
    headers.delete("transfer-encoding");
    headers.set("content-length", String(total));
    const boundedInit: RequestInit = { body, headers };
    return { kind: "prepared", request: new Request(request, boundedInit) };
  } catch {
    return { kind: "aborted", status: 400 };
  }
}

function hasForwardedIdentity(headers: Headers): boolean {
  for (const [name] of headers) {
    const normalized = name.toLowerCase();
    if (
      normalized === "forwarded" ||
      normalized === "x-real-ip" ||
      normalized === "x-client-cert" ||
      normalized === "x-forwarded-client-cert" ||
      normalized === "ssl-client-cert" ||
      normalized.startsWith("x-forwarded-")
    ) {
      return true;
    }
  }
  return false;
}

function normalizedHeader(headers: Headers, name: string): string | undefined {
  const value = headers.get(name);
  return value === null ? undefined : value.trim().toLowerCase();
}

function parseHeaderList(value: string | null): string[] {
  if (value === null || value.trim() === "") return [];
  return value
    .split(",")
    .map((header) => header.trim().toLowerCase())
    .filter((header) => header.length > 0);
}

function boundedPositiveInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${label} is invalid.`);
  return value;
}

function allow(
  surface: "web-assets" | RemoteRouteSurface,
  route: RemoteRouteDefinition | undefined,
  facts: RedactedRemoteRequestFacts,
  headers: Headers,
  maxBodyBytes: number,
  maxResponseBytes: number,
): RemoteRouteDecision {
  return {
    kind: "allow",
    surface,
    ...(route === undefined ? {} : { route }),
    headers,
    maxBodyBytes,
    maxResponseBytes,
    facts,
  };
}

function reject(status: number, facts: RedactedRemoteRequestFacts): RemoteRouteDecision {
  return {
    kind: "reject",
    response: rejectionResponse(status, remoteHeaders(undefined, [])),
    facts,
  };
}

function rejectionResponse(status: number, headers: Headers): Response {
  return Response.json(
    {
      product: "Octant",
      status: "rejected",
      category: "invalid",
      message: "Remote request rejected.",
    },
    { status, headers },
  );
}

function remoteHeaders(
  origin: string | undefined,
  allowedHeaders: readonly string[],
  methods: readonly string[] = [],
): Headers {
  const headers = new Headers({
    "content-security-policy": REMOTE_SECURITY_POLICY.csp,
    "referrer-policy": REMOTE_SECURITY_POLICY.referrer,
    "strict-transport-security": REMOTE_SECURITY_POLICY.hsts,
    vary: "Origin",
    "x-content-type-options": REMOTE_SECURITY_POLICY.nosniff,
  });
  if (origin !== undefined) headers.set("access-control-allow-origin", origin);
  if (allowedHeaders.length > 0)
    headers.set("access-control-allow-headers", allowedHeaders.join(", "));
  if (methods.length > 0) headers.set("access-control-allow-methods", methods.join(", "));
  return headers;
}

/**
 * The listener's security headers over a product answer's own. A policy the
 * answer already carries is kept beside the listener's, and a browser enforces
 * both, so it can only narrow what the page may do. Replacing it dropped the
 * `default-src 'none'; sandbox` on the Chat and Work attachment file reads, so
 * a file opened from a paired device ran under the app's own policy.
 *
 * A route that declares its own response policy has already chosen between
 * that policy and the one the answer carries, so its choice stands alone: a
 * running design's page answers with a policy naming this computer's address,
 * and that must not reach a paired device beside the route's.
 */
function withSecurityHeaders(
  own: Headers,
  securityHeaders: Headers,
  routeChoosesPolicy: boolean,
): Headers {
  const headers = new Headers(own);
  const ownPolicy = own.get("content-security-policy");
  for (const [name, value] of securityHeaders) headers.set(name, value);
  if (
    !routeChoosesPolicy &&
    ownPolicy !== null &&
    ownPolicy !== headers.get("content-security-policy")
  ) {
    headers.append("content-security-policy", ownPolicy);
  }
  return headers;
}

function limitResponse(
  response: Response,
  securityHeaders: Headers,
  maxBytes: number,
  release: () => void,
  routeChoosesPolicy: boolean,
): Response {
  const headers = withSecurityHeaders(response.headers, securityHeaders, routeChoosesPolicy);
  if (response.body === null) {
    release();
    return new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
  headers.delete("content-length");
  const reader = response.body.getReader();
  let total = 0;
  let released = false;
  const finish = () => {
    if (released) return;
    released = true;
    release();
  };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done || next.value === undefined) {
          finish();
          controller.close();
          return;
        }
        const remaining = maxBytes - total;
        if (remaining <= 0) {
          await reader.cancel();
          finish();
          controller.close();
          return;
        }
        const chunk =
          next.value.byteLength > remaining ? next.value.slice(0, remaining) : next.value;
        total += chunk.byteLength;
        controller.enqueue(chunk);
        if (total >= maxBytes) {
          await reader.cancel();
          finish();
          controller.close();
        }
      } catch {
        finish();
        controller.error(new Error("Remote response stream exceeded its budget."));
      }
    },
    async cancel() {
      await reader.cancel().catch(() => undefined);
      finish();
    },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}
