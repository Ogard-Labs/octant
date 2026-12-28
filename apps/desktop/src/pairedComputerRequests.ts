// The one way an Octant window reaches a computer paired through Other
// computers. The window's page policy lets it connect to loopback only, so it
// sends a request here and main sends it over the Node transport held to that
// computer's recorded pin: the address is judged, the served key must match the
// pin, and no request byte leaves before both pass.
//
// The window holds the device key and signs its own requests; main signs
// nothing and returns no key material. What main decides is where a request may
// go and what may come back:
//
//   - the origin must be a listed paired computer, matched exactly;
//   - the method and path must be on the short list the window needs;
//   - only the headers a signed request carries are sent, and the cookie may
//     name only that computer's Octant sessions;
//   - a redirect is returned, never followed;
//   - a reply loses its cookies and any header that looks like a credential,
//     and an oversized or slow reply fails instead of buffering.
//
// A computer forgotten while a request is in flight answers nothing.
//
// Away from the private network, a computer is reached through a relay
// instead: the Octant Connect service this app is signed in to, or the
// computer's public entrance, at the address it told this app at home. Only
// when the direct connection failed before sending anything. Main runs the relay and its TLS, held to the same pin; the window
// signs the relay's admission, and nothing else, with its device key.

import {
  THREAD_ROUTES,
  THREAD_COMMAND_PATH,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import type { KeptListenerConnections } from "@octant/client-runtime/kept-listener-connections";
import type { ListenerConnection } from "@octant/client-runtime/pinned-listener-exchange";
import {
  createListenerFetch,
  createRelayedListenerFetch,
  type ListenerFetch,
} from "@octant/client-runtime/remote-listener-tls-node";
import {
  REMOTE_RELAY_ADDRESS_PATH,
  relayAddressFromResponse,
  relayNamedFetch,
  relayRoutesFor,
} from "@octant/client-runtime/paired-host-relay";
import type { ConnectOpening } from "@octant/client-runtime/connect-tunnel";
import type { RelayAdmissionSignature, RelayRoute } from "@octant/client-runtime/relay-tunnel";
import { MAX_CHECKOUT_ATTACHMENT_BYTES } from "@octant/contracts/checkout-threads";
import {
  HUB_WINDOW_NOTE_HEADER,
  MAX_FOLDER_ATTACHMENT_BYTES,
  MAX_PAIRED_BROWSER_FILE_BYTES,
} from "@octant/contracts";
import {
  LISTENER_TRUST_REFUSAL_COPY,
  ListenerTrustRefused,
  type ListenerOriginTrust,
} from "@octant/client-runtime/remote-listener-trust";
import {
  carriedByRelay,
  hostConnectionFailureOf,
  hostRouteFailuresOf,
  type HostConnectionFailure,
  type HostRouteFailure,
} from "@octant/client-runtime/host-connection-diagnosis";
import { hostRelayOf, type HostRelay } from "@octant/client-runtime/host-connection-failure";
import {
  REMOTE_ROUTES_PATH,
  dialledOriginOf,
  hostRoutesFromResponse,
} from "@octant/client-runtime/host-routes";
import { createRouteFallbackFetch } from "@octant/client-runtime/host-route-choice";
import type { PairedComputerPins } from "./pairedComputers";

export const PAIRED_COMPUTER_REQUEST_LIMITS = {
  requestBodyBytes: 8 * 1024 * 1024,
  responseBodyBytes: 16 * 1024 * 1024,
  timeoutMs: 30_000,
  /**
   * Provider CLI updates run up to 120 seconds on the remote host before the
   * post-update probe runs, so `/api/providers/commands` needs room past the
   * ordinary 30-second channel bound.
   */
  providerCommandTimeoutMs: 150_000,
  /**
   * Provider discovery scans allow up to 45 seconds in `createDiscoveryClient`,
   * and connecting a discovered runtime probes before completing.
   */
  providerDiscoveryTimeoutMs: 60_000,
  pathChars: 2_048,
} as const;

/**
 * What a window may ask a paired computer for, as exact method and path
 * patterns. Query parameters are free except where a route requires them.
 * Thread and evidence ids match only lowercase UUIDs. Checkout thread events are
 * carried only with `wait=0`, because without it the host holds the read open
 * past this channel's time limit. To-do routes refuse any device but the
 * person's own. A member of this host's hub, pinned from the host's roster,
 * may also be asked to admit the window as the guest the hub introduced; a
 * computer paired directly is never sent that request. Anything else,
 * including the relay under `/api/server-proxy/<grant>/` and forward
 * connections at `/api/server-proxy/<forward>`, which the desktop's own
 * forwarder and forward listener drive, is refused.
 */
export const PAIRED_COMPUTER_ALLOWED_REQUESTS: ReadonlyArray<{
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly path: string;
  /** Query parameters the request must carry with exactly these values. */
  readonly requiredQuery?: Readonly<Record<string, string>>;
  /** Sent only to a member of this host's hub, never to a computer paired directly. */
  readonly hubMemberOnly?: true;
  /** Longer bound when the host itself runs a bounded slow operation (such as a CLI update). */
  readonly timeoutMs?: number;
}> = [
  { method: "GET", path: "/api/remote/hello" },
  { method: "POST", path: "/api/remote/devices/computer-links" },
  { method: "POST", path: "/api/remote/pairing" },
  { method: "POST", path: "/api/remote/pairing/status" },
  { method: "POST", path: "/api/remote/negotiate" },
  { method: "POST", path: "/api/remote/auth/challenge" },
  { method: "POST", path: "/api/remote/auth/session" },
  { method: "POST", path: "/api/remote/auth/server-proxy-session" },
  { method: "GET", path: "/api/remote/auth/device" },
  // Where the computer's hub relay is; the computer answers it only at home.
  { method: "GET", path: REMOTE_RELAY_ADDRESS_PATH },
  // Every private address the computer serves now.
  { method: "GET", path: REMOTE_ROUTES_PATH },
  { method: "POST", path: "/api/remote/auth/sign-out" },
  { method: "POST", path: "/api/remote/auth/rotate-key" },
  { method: "POST", path: "/api/remote/auth/revoke-self" },
  { method: "POST", path: "/api/server-proxy/grants" },
  { method: "GET", path: "/api/server-proxy/forwards" },
  { method: "POST", path: "/api/server-proxy/forwards" },
  { method: "POST", path: "/api/server-proxy/forwards/close" },
  { method: "GET", path: "/api/host/resources" },
  { method: "POST", path: "/api/code/local-servers/commands" },
  { method: "POST", path: "/api/code/desktops" },
  { method: "POST", path: "/api/code/desktops/frame" },
  // The host authenticates the device and decides each Browser operation.
  ...[
    "/api/browser/scope",
    "/api/browser/contexts",
    "/api/browser/contexts/current",
    "/api/browser/contexts/inspect",
    "/api/browser/page-offer/claim",
    "/api/browser/page-offer/release",
    "/api/browser/page-offer/dismiss",
    "/api/browser/contexts/take-over",
    "/api/browser/contexts/hand-back",
    "/api/browser/contexts/cancel",
    "/api/browser/contexts/stop",
    "/api/browser/contexts/release",
    "/api/browser/actions",
    "/api/browser/remote-control/watch",
    "/api/browser/remote-control/stream",
    "/api/browser/remote-control/input",
    "/api/browser/remote-control/file",
    "/api/browser/task-profile/current",
    "/api/browser/task-profile",
    "/api/browser/captures",
    "/api/browser/captures/image",
    "/api/browser/captures/take",
    "/api/browser/steps",
    "/api/browser/downloads",
    "/api/browser/download-permissions",
    "/api/browser/upload-permissions",
    "/api/browser/session-grants",
    "/api/browser/profiles",
    "/api/browser/extensions",
    "/api/browser/flows",
    "/api/browser/approvals",
    "/api/browser/credential-use",
  ].map((path) => ({ method: "POST" as const, path })),
  { method: "GET", path: "/api/todos" },
  { method: "GET", path: "/api/todos/changes" },
  { method: "POST", path: "/api/todos/commands" },
  ...[
    "/api/chat/bootstrap",
    "/api/chat/navigation",
    "/api/work/threads/bootstrap",
    "/api/work/navigation",
    "/api/reply-detail",
    "/api/conversation-inputs",
    "/api/work/requests",
    "/api/code/attachments",
    "/api/work/attachments",
  ].map((path) => ({ method: "GET" as const, path })),
  ...[
    THREAD_COMMAND_PATH.text,
    THREAD_COMMAND_PATH.folder,
    "/api/work/coordinator/commands",
    "/api/work/coordinator/proposals/commands",
    THREAD_COMMAND_PATH.startFolderTurn,
    THREAD_COMMAND_PATH.cancelFolderTurn,
    THREAD_COMMAND_PATH.rewindFolderTurn,
    "/api/work/mutations",
    "/api/work/requests/commands",
  ].map((path) => ({ method: "POST" as const, path })),
  { method: "POST", path: "/api/chat/attachments" },
  { method: "PUT", path: "/api/code/attachments" },
  { method: "PUT", path: "/api/work/attachments" },
  { method: "DELETE", path: "/api/code/attachments" },
  { method: "DELETE", path: "/api/work/attachments" },
  ...[
    "/api/chat/threads/:id",
    "/api/chat/threads/:id/window",
    "/api/chat/threads/:id/events",
    "/api/work/turns/transcript/:id",
    "/api/work/turns/window/:id",
    "/api/work/turns/stream/:id",
    "/api/work/coordinator/:id",
    "/api/code/content/:id",
    "/api/chat/attachments/:id",
  ].map((path) => ({ method: "GET" as const, path })),
  { method: "DELETE", path: "/api/chat/attachments/:id" },
  { method: "GET", path: "/api/code/bootstrap" },
  { method: "GET", path: "/api/code/navigation" },
  { method: "GET", path: "/api/video/jobs" },
  { method: "POST", path: "/api/video/clip" },
  { method: "GET", path: "/api/video/clip" },
  { method: "GET", path: "/api/code/threads/:id" },
  { method: "GET", path: "/api/code/threads/:id/conversation" },
  { method: "GET", path: "/api/code/threads/:id/conversation/window" },
  { method: "GET", path: "/api/code/threads/:id/follow-up" },
  { method: "POST", path: "/api/code/threads/:id/follow-up" },
  { method: "GET", path: "/api/code/threads/:id/events", requiredQuery: { wait: "0" } },
  { method: "GET", path: "/api/code/threads/:id/operations/:id/events" },
  { method: "GET", path: "/api/code/threads/:id/operations/:id/steps" },
  { method: "GET", path: "/api/code/threads/:id/operations/:id/evidence/:id" },
  { method: "POST", path: THREAD_COMMAND_PATH.checkout },
  { method: "POST", path: "/api/code/evidence/batch" },
  { method: "PUT", path: "/api/code/evidence" },
  // Restoring a cleaned-up worktree before the next turn on a paired Code
  // thread; the remote host admits only its own person's device.
  { method: "POST", path: "/api/code/cleaned-up-worktrees/restore" },
  // Coordinator proposals on a paired checkout thread: reading a Project's pending
  // proposals (keyed by Project UUID) and approving or declining one.
  { method: "GET", path: "/api/code/planner/:id" },
  { method: "POST", path: "/api/code/planner/proposals/commands" },
  { method: "GET", path: "/api/projects/bootstrap" },
  // Choosing a folder on that computer and making a checkout Project from it, as
  // its own person; the host refuses any other device.
  { method: "POST", path: "/api/folders/browse" },
  { method: "POST", path: "/api/folders/select" },
  { method: "POST", path: "/api/projects/repository-bootstrap/clone" },
  { method: "POST", path: "/api/projects/repository-bootstrap/clone/status" },
  { method: "POST", path: "/api/projects/repository-bootstrap/clone/cancel" },
  { method: "POST", path: "/api/projects/repository-bootstrap/land-files" },
  { method: "POST", path: "/api/projects/commands" },
  // Cloning GitHub repositories on that computer with its own gh accounts: the
  // host admits only its own person's device, runs the clones itself and makes
  // the Projects there. Signing in to GitHub stays on that computer.
  { method: "GET", path: "/api/github/profiles" },
  { method: "POST", path: "/api/github/catalogue/reads" },
  { method: "POST", path: "/api/github/catalogue/recents" },
  { method: "POST", path: "/api/github/clone/commands" },
  { method: "GET", path: "/api/github/clone/operations" },
  // Project memory confirmation cards, one-use credential cards, and saved-command
  // run approvals for a person-paired Full session; the remote host refuses any
  // restricted, guest, or agent session and keeps binding save/remove local-only.
  { method: "GET", path: "/api/projects/memory/proposals" },
  { method: "POST", path: "/api/projects/memory/proposals/decide" },
  { method: "GET", path: "/api/credential-requests" },
  { method: "POST", path: "/api/credential-requests" },
  { method: "GET", path: "/api/secret-stores/command-bindings" },
  { method: "POST", path: "/api/secret-stores/command-bindings" },
  // Computer settings travel over the same Full person-paired session as
  // provider setup. Project routing and native file pickers stay on the host.
  { method: "GET", path: "/api/shell/settings" },
  { method: "POST", path: "/api/shell/settings" },
  { method: "GET", path: "/api/native-harness/routing" },
  { method: "PUT", path: "/api/native-harness/routing" },
  { method: "GET", path: "/api/agent-run-settings" },
  { method: "PUT", path: "/api/agent-run-settings" },
  { method: "GET", path: "/api/review-flows" },
  { method: "PUT", path: "/api/review-flows" },
  { method: "GET", path: "/api/person-memory" },
  { method: "POST", path: "/api/person-memory/commands" },
  { method: "GET", path: "/api/providers/bootstrap" },
  // Reading already-observed provider usage limits from a directly paired
  // computer for the pooled Limits view; never triggers a remote refresh.
  { method: "GET", path: "/api/provider-usage-limits" },
  // Provider CLI updates and version checks on person-paired computers; the
  // remote host refuses every restricted or hub-introduced device itself.
  {
    method: "POST",
    path: "/api/providers/commands",
    timeoutMs: PAIRED_COMPUTER_REQUEST_LIMITS.providerCommandTimeoutMs,
  },
  // Organization and subscription sign-in on person-paired computers; the
  // remote host refuses every restricted, read-only, or hub-introduced device.
  { method: "POST", path: "/api/providers/oauth" },
  { method: "POST", path: "/api/providers/device-sign-in/begin" },
  { method: "POST", path: "/api/providers/device-sign-in/poll" },
  // Write-only provider credentials and API key pools on person-paired
  // computers; the remote host refuses every restricted, read-only, or
  // hub-introduced device, and `/remove-provider` stays bridge-secret-only.
  ...[
    "/api/providers/credentials/status",
    "/api/providers/credentials/set",
    "/api/providers/credentials/remove",
    "/api/providers/credentials/keys/list",
    "/api/providers/credentials/keys/add",
    "/api/providers/credentials/keys/rename",
    "/api/providers/credentials/keys/replace",
    "/api/providers/credentials/keys/remove",
    "/api/providers/credentials/keys/set-active",
    "/api/providers/credentials/keys/move",
  ].map((path) => ({ method: "POST" as const, path })),
  // Scanning for installed provider CLIs and connecting a found runtime on
  // person-paired computers; native file-picker routes stay local-only.
  ...[
    "/api/providers/discovery/scan",
    "/api/providers/discovery/connect",
    "/api/providers/discovery/use-scanned-binary",
  ].map((path) => ({
    method: "POST" as const,
    path,
    timeoutMs: PAIRED_COMPUTER_REQUEST_LIMITS.providerDiscoveryTimeoutMs,
  })),
  // Provider cloud-session opt-in and management on person-paired computers.
  { method: "POST", path: "/api/provider-cloud" },
  // Saved Project terminal actions and terminal shells on person-paired computers;
  // the remote host refuses every restricted, read-only, or hub-introduced device.
  { method: "POST", path: "/api/code/project-terminals" },
  // Structured tool-call records for text and folder threads on person-paired
  // computers; the remote host refuses restricted and hub-introduced devices.
  { method: "POST", path: "/api/threads/tool-call-records" },
  // Artifact sync status, replica store, replica membership, and artifact mirror
  // administration; the remote host enforces Full host-person standing on mutations
  // and membership reads.
  { method: "GET", path: "/api/replica-sync/status" },
  { method: "GET", path: "/api/replica-store/settings" },
  { method: "POST", path: "/api/replica-store/commands" },
  { method: "GET", path: "/api/replica-membership/state" },
  { method: "POST", path: "/api/replica-membership/commands" },
  { method: "GET", path: "/api/artifacts/mirror" },
  { method: "POST", path: "/api/artifacts/mirror" },
  // Intent-only host-owned Octant updates on person-paired computers; the
  // remote host refuses every restricted, hub-introduced, or agent session.
  { method: "POST", path: "/api/host-control/update" },
  // Reading confirmed thread-purge tombstones so locally stashed drafts and
  // attachments are cleared when their remote source thread is purged; writing
  // retention policy or requesting purges remains refused here.
  { method: "GET", path: "/api/host-control/thread-retention" },
  { method: "GET", path: "/api/pending-requests" },
  { method: "GET", path: "/api/active-work" },
  // Listing and answering a thread's MCP tool approvals, which Needs you opens
  // there; the host answers only its own person's device.
  { method: "POST", path: "/api/extensions/tool-approvals" },
  // Reading a computer's own connector state and connecting a connector on it
  // from Settings. Each is the extension API's POST; the host adds, trusts and
  // enables only for its own person's device, and a view-only session reads the
  // snapshot alone.
  { method: "POST", path: "/api/extensions/snapshot" },
  // Which connectors that computer holds a sign-in for; refused below person standing.
  { method: "POST", path: "/api/extensions/connections" },
  // Connect: installs, trusts and enables a connector on that computer in one act.
  { method: "POST", path: "/api/extensions/user-servers" },
  // Sign-in status, begin, poll and sign-out run on that computer, keyed to this device.
  { method: "POST", path: "/api/extensions/sign-in" },
  // Finishing a relay sign-in by pasting the callback to the computer that began it.
  { method: "POST", path: "/api/extensions/mcp-sign-in/relay" },
  // Listing and answering a thread's secret cards from a paired computer; the
  // host admits only its own person's device and keeps linked stores off it.
  { method: "POST", path: "/api/thread-secrets/paired" },
  { method: "POST", path: "/api/hub/guest", hubMemberOnly: true },
];

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** True when `pathname` fills the allowed path, an `:id` segment taking only a lowercase UUID. */
function pathMatches(pattern: string, pathname: string): boolean {
  const expected = pattern.split("/");
  const actual = pathname.split("/");
  if (expected.length !== actual.length) return false;
  return expected.every((segment, index) => {
    const given = actual[index];
    if (given === undefined) return false;
    return segment === ":id" ? UUID_SEGMENT.test(given) : segment === given;
  });
}

/** The routes a pairing uses; only these may be held to a pin that is staged and not yet recorded. */
const PAIRING_PATHS: ReadonlySet<string> = new Set([
  "/api/remote/hello",
  "/api/remote/pairing",
  "/api/remote/pairing/status",
]);

/** The headers a signed request carries; every other name is refused, not dropped. */
const THREAD_ATTACHMENT_PATH = new RegExp(
  `^/api/(${THREAD_ROUTES.join("|")})/attachments(?:/[^/]+)?$`,
);
const ALLOWED_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  "accept",
  "content-type",
  "cookie",
  "origin",
  "sec-fetch-site",
  "x-octant-device-proof",
  "x-octant-csrf",
  "x-octant-command-id",
  THREAD_HEADERS.checkout.threadId,
  "x-octant-hub-link",
  // A note this computer signed for the window, which only a hub member reads.
  HUB_WINDOW_NOTE_HEADER,
]);

/** Octant's own session cookies for a paired computer, and nothing else. */
const SESSION_COOKIE_PATTERN =
  /^__Secure-octant-(?:remote-session|server-proxy-session)=[A-Za-z0-9._~-]{1,512}$/;

/** A reply header that is a cookie or reads like a credential never reaches the window. */
const WITHHELD_RESPONSE_HEADER =
  /^set-cookie2?$|authorization|credential|secret|token|(^|-)key(-|$)/i;

export type PairedComputerAnswer =
  | {
      readonly status: "answered";
      readonly httpStatus: number;
      readonly headers: ReadonlyArray<readonly [string, string]>;
      readonly body: Uint8Array;
      readonly browserStreamId?: string;
      readonly relayed?: true;
      readonly relay?: HostRelay;
      /** The computer's other origin that answered, when it was not the one asked. */
      readonly dialledOrigin?: string;
    }
  | { readonly status: "refused"; readonly message: string }
  | {
      readonly status: "unreachable";
      readonly message: string;
      readonly failure?: HostConnectionFailure;
      readonly relayed?: true;
      /** How each route failed, when more than one was tried. */
      readonly routes?: ReadonlyArray<HostRouteFailure>;
    };

const NOT_PAIRED = "Octant isn't paired with that computer.";

/**
 * Sends one window request to a listed paired computer. Every failure is a
 * value: `refused` when the request itself is not allowed, `unreachable` when
 * the computer could not be reached or answered something Octant will not pass on.
 */
export async function requestPairedComputer(input: {
  readonly request: unknown;
  readonly openBrowserStream?: (body: ReadableStream<Uint8Array>, current: () => boolean) => string;
  readonly pins: PairedComputerPins;
  /** The Node transport; replaced only by tests. */
  readonly fetchFor?: (origin: string, trust: ListenerOriginTrust) => typeof globalThis.fetch;
  /**
   * Signs a relay admission with the device key of the window that asked;
   * absent, this request never relays.
   */
  readonly admitRelay?: (origin: string, payload: string) => Promise<RelayAdmissionSignature>;
  /** This app's sign-in to Octant Connect, told from any other; asked only when the direct way fails. */
  readonly connectSignIn?: () => Promise<string | undefined>;
  /** Starts a connection to that computer through Octant Connect. */
  readonly openConnect?: (origin: string, hostId: string) => Promise<ConnectOpening | undefined>;
  /** The Node relay transport; replaced only by tests. */
  readonly relayedFetchFor?: (
    origin: string,
    trust: ListenerOriginTrust,
    route: RelayRoute,
    /** Connections that wait for another request; absent where each opens its own. */
    kept?: KeptListenerConnections<ListenerConnection>,
  ) => ListenerFetch;
}): Promise<PairedComputerAnswer> {
  const decoded = decodeRequest(input.request, input.pins);
  if (decoded.status === "refused") return decoded;
  const { origin, method, path, headers, body, timeoutMs } = decoded;
  const pairing = PAIRING_PATHS.has(new URL(path, origin).pathname);
  const pin = input.pins.reachPinFor(origin, pairing);
  if (pin === undefined) return { status: "refused", message: NOT_PAIRED };

  const trust = input.pins.trustFor(origin, pairing);
  // A pairing open at an address another computer still names as a route is
  // a new computer's, so it carries nothing recorded for that other one.
  const recorded = !(pairing && input.pins.pairingOpenAt(origin));
  const hostId = recorded ? input.pins.hostIdFor(origin) : undefined;
  if (trust === undefined) return { status: "refused", message: NOT_PAIRED };
  // The computer's pairing, trust and key transitions are kept under the
  // origin it was paired on, whichever of its routes a request goes to.
  const primary = recorded ? input.pins.primaryFor(origin) : undefined;
  const fetchFor =
    input.fetchFor ??
    ((o, t) =>
      createListenerFetch({
        origin: o,
        ...(primary === undefined || o === primary ? {} : { pairedOrigin: primary }),
        trust: t,
        ...(hostId === undefined ? {} : { hostId }),
        ...(!recorded || input.pins.pinFor(o) === undefined
          ? {}
          : {
              onTrust: (previous: ListenerOriginTrust, next: ListenerOriginTrust) =>
                input.pins.rememberTrust(o, previous, next),
            }),
      }));
  const onTrust =
    !recorded || input.pins.pinFor(origin) === undefined
      ? undefined
      : (previous: ListenerOriginTrust, next: ListenerOriginTrust) =>
          input.pins.rememberTrust(origin, previous, next);
  const relayedFetchFor =
    input.relayedFetchFor ??
    ((o, t, route, kept) =>
      createRelayedListenerFetch({
        origin: o,
        trust: t,
        relay: route,
        ...(kept === undefined ? {} : { kept }),
        ...(hostId === undefined ? {} : { hostId }),
        ...(onTrust === undefined ? {} : { onTrust }),
      }));
  const { admitRelay, connectSignIn, openConnect } = input;
  // A pairing never relays: the computer refuses pairing through its hub, and
  // a computer not yet recorded has no known way in. The hello does: it is a
  // live session's first call as much as a pairing's.
  const pathname = new URL(path, origin).pathname;
  // A session lives on the route it was made on, so a request to another of
  // the computer's origins goes to that route alone. A request to the primary
  // tries each route, then the relay.
  const neverRelayed =
    !recorded ||
    input.pins.pinFor(origin) === undefined ||
    primary !== origin ||
    pathname === "/api/remote/pairing" ||
    pathname.startsWith("/api/remote/pairing/");
  const away = input.pins.relayAwayFor(origin);
  const directFor = (route: string): ListenerFetch => fetchFor(route, trust);
  const relays =
    neverRelayed || admitRelay === undefined || hostId === undefined
      ? undefined
      : async (): Promise<ReadonlyArray<ListenerFetch>> => {
          const signIn = openConnect === undefined ? undefined : await connectSignIn?.();
          const { connections } = input.pins;
          connections.signedInAs(signIn);
          const relayTrust = input.pins.trustFor(origin, false) ?? trust;
          const fetches: ListenerFetch[] = [];
          for (const route of relayRoutesFor({
            entrance: input.pins.entranceFor(origin),
            signer: {
              targetMemberId: hostId,
              admit: (payload) => admitRelay(origin, payload),
            },
            ...(openConnect === undefined || signIn === undefined
              ? {}
              : { connect: () => openConnect(origin, hostId) }),
          })) {
            const kept =
              "open" in route && signIn !== undefined
                ? connections.to(origin, JSON.stringify([hostId, relayTrust]), signIn)
                : undefined;
            fetches.push(relayNamedFetch(route, relayedFetchFor(origin, relayTrust, route, kept)));
          }
          return fetches;
        };
  // The relay runs inside the route fallback, so a failure still names how
  // each of the computer's addresses failed before the hub was tried.
  const transport =
    primary === undefined || primary !== origin
      ? directFor(origin)
      : createRouteFallbackFetch({
          primary,
          routes: input.pins.routesFor(origin),
          priority: input.pins.routePriorityFor(origin),
          directFor,
          memory: input.pins.routeMemoryFor(origin),
          ...(relays === undefined ? {} : { relays }),
          ...(away === undefined ? {} : { away }),
        });
  const signal = AbortSignal.timeout(timeoutMs);
  const refreshRoutes =
    method === "GET" && path === REMOTE_ROUTES_PATH
      ? input.pins.beginRouteRefresh(origin)
      : undefined;
  let response: Response;
  try {
    response = await transport(`${origin}${path}`, {
      method,
      headers,
      body: body ?? null,
      redirect: "manual",
      signal,
    });
  } catch (error) {
    // Only the stage and its code cross to the window, never an address.
    const failure = hostConnectionFailureOf(error);
    const routeFailures = hostRouteFailuresOf(error);
    const withFailure = {
      ...(failure === undefined ? {} : { failure }),
      ...(carriedByRelay(error) ? { relayed: true as const } : {}),
      ...(routeFailures === undefined ? {} : { routes: routeFailures }),
    };
    if (error instanceof ListenerTrustRefused) {
      return {
        status: "unreachable",
        message: LISTENER_TRUST_REFUSAL_COPY[error.reason],
        ...withFailure,
      };
    }
    return {
      status: "unreachable",
      message: "Octant couldn't reach that computer.",
      ...withFailure,
    };
  }
  // The key it changed from opened the connections there are.
  if (pathname === "/api/remote/auth/rotate-key") input.pins.connections.forget(origin);
  const relayed = carriedByRelay(response);
  const relay = hostRelayOf(response);
  const eventBatch =
    path.split("?", 1)[0]?.endsWith("/events") === true ||
    path.startsWith("/api/work/turns/stream/");
  const live =
    (path === "/api/browser/remote-control/watch" ||
      path === "/api/browser/remote-control/stream") &&
    response.ok &&
    response.headers.get("content-type")?.split(";", 1)[0]?.trim() === "application/x-ndjson" &&
    input.openBrowserStream !== undefined
      ? response.body
      : null;
  const read = live === null ? await readBounded(response, signal, eventBatch) : new Uint8Array();
  // A computer forgotten (or re-paired under another key) while this request
  // was out answers nothing, whatever it sent back.
  const currentTrust = input.pins.trustFor(origin, pairing);
  const responsePin = input.pins.reachPinFor(origin, pairing);
  if (
    currentTrust === undefined ||
    (responsePin !== pin &&
      !(
        trust.staged?.trust.kind === "pinned" &&
        currentTrust.current.kind === "pinned" &&
        currentTrust.current.pin === trust.staged.trust.pin
      ))
  ) {
    void live?.cancel().catch(() => undefined);
    return { status: "refused", message: NOT_PAIRED };
  }
  if (read === undefined) {
    return { status: "unreachable", message: "That computer's answer was too large or too slow." };
  }
  // The relay address is kept only from the computer's own answer at home.
  if (!relayed && method === "GET" && path === REMOTE_RELAY_ADDRESS_PATH) {
    const learned = await relayAddressFromResponse(
      new Response(new Uint8Array(read), { status: response.status }),
    );
    if (learned !== "unchanged") input.pins.rememberRelayAddress(origin, learned);
  }
  // The computer's routes are kept from its own answer, wherever it came from:
  // each address is judged again before it is dialled.
  if (refreshRoutes !== undefined) {
    const learned = await hostRoutesFromResponse(
      new Response(new Uint8Array(read), { status: response.status }),
    );
    if (learned !== "unchanged") refreshRoutes(learned, relayed);
  }
  const dialled = dialledOriginOf(response);
  const answered: Array<readonly [string, string]> = [];
  response.headers.forEach((value, name) => {
    if (!WITHHELD_RESPONSE_HEADER.test(name)) answered.push([name, value]);
  });
  return {
    status: "answered",
    httpStatus: response.status,
    headers: answered,
    body: read,
    ...(live === null || input.openBrowserStream === undefined
      ? {}
      : {
          browserStreamId: input.openBrowserStream(
            live,
            () =>
              responsePin !== undefined && input.pins.reachPinFor(origin, false) === responsePin,
          ),
        }),
    ...(relayed ? { relayed: true as const } : {}),
    ...(relay === undefined ? {} : { relay }),
    ...(dialled === undefined || dialled === origin ? {} : { dialledOrigin: dialled }),
  };
}

type DecodedRequest =
  | {
      readonly status: "decoded";
      readonly origin: string;
      readonly method: string;
      readonly path: string;
      readonly headers: Readonly<Record<string, string>>;
      readonly body: Uint8Array<ArrayBuffer> | undefined;
      readonly timeoutMs: number;
    }
  | { readonly status: "refused"; readonly message: string };

function decodeRequest(value: unknown, pins: PairedComputerPins): DecodedRequest {
  const refuse = (message: string): { readonly status: "refused"; readonly message: string } => ({
    status: "refused",
    message,
  });
  if (typeof value !== "object" || value === null) return refuse("Octant refused that request.");
  const { origin, method, path, headers, body } = value as Record<string, unknown>;
  if (typeof origin !== "string" || pins.reachPinFor(origin, true) === undefined) {
    return refuse(NOT_PAIRED);
  }
  const allowed =
    typeof method === "string"
      ? matchAllowedRequest(origin, path, method, pins.isThroughHub(origin))
      : undefined;
  if (allowed === undefined) {
    return refuse("Octant doesn't send that request to another computer.");
  }
  const pathname = new URL(path as string, origin).pathname;
  // Held to the recorded pin unless this is a pairing route.
  if (pins.reachPinFor(origin, PAIRING_PATHS.has(pathname)) === undefined) {
    return refuse(NOT_PAIRED);
  }
  const rangedClip = method === "GET" && pathname === "/api/video/clip";
  const decodedHeaders = decodeHeaders(headers, origin, pathname, rangedClip);
  if (decodedHeaders === undefined || (rangedClip && decodedHeaders.range === undefined)) {
    return refuse("Octant refused that request's headers.");
  }
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  if (body !== undefined && body !== null) {
    if (typeof body === "string") bytes = new TextEncoder().encode(body);
    else if (body instanceof Uint8Array) bytes = new Uint8Array(body);
    else return refuse("Octant refused that request's body.");
    const limit =
      method === "POST" && pathname === "/api/browser/remote-control/file"
        ? MAX_PAIRED_BROWSER_FILE_BYTES
        : method === "POST" && pathname === "/api/chat/attachments"
          ? MAX_CHECKOUT_ATTACHMENT_BYTES
          : method === "PUT" && pathname === "/api/code/attachments"
            ? MAX_CHECKOUT_ATTACHMENT_BYTES
            : method === "PUT" && pathname === "/api/work/attachments"
              ? MAX_FOLDER_ATTACHMENT_BYTES
              : PAIRED_COMPUTER_REQUEST_LIMITS.requestBodyBytes;
    if (bytes.byteLength > limit) {
      return refuse("That request is too large to send to another computer.");
    }
    if (method === "GET" && bytes.byteLength > 0) {
      return refuse("Octant refused that request's body.");
    }
    if (bytes.byteLength === 0) bytes = undefined;
  }
  return {
    status: "decoded",
    origin,
    method: method as string,
    path: path as string,
    headers: decodedHeaders,
    body: bytes,
    timeoutMs: allowed.timeoutMs ?? PAIRED_COMPUTER_REQUEST_LIMITS.timeoutMs,
  };
}

/**
 * The path and query as sent on the wire: it must already be in the form a URL
 * parser would give it, so the request line, the signed path, and the allow
 * list all see the same string. Dot segments, a second slash, a scheme or
 * authority, and control characters never pass.
 */
function matchAllowedRequest(
  origin: string,
  path: unknown,
  method: string,
  hubMember: boolean,
): (typeof PAIRED_COMPUTER_ALLOWED_REQUESTS)[number] | undefined {
  if (typeof path !== "string" || path.length === 0) return undefined;
  if (path.length > PAIRED_COMPUTER_REQUEST_LIMITS.pathChars) return undefined;
  if (!path.startsWith("/") || path.startsWith("//") || /[\\#]/.test(path)) return undefined;
  if (hasControlOrSpace(path)) return undefined;
  let url: URL;
  try {
    url = new URL(path, origin);
  } catch {
    return undefined;
  }
  if (url.origin !== origin || `${url.pathname}${url.search}` !== path) return undefined;
  return PAIRED_COMPUTER_ALLOWED_REQUESTS.find(
    (allowed) =>
      allowed.method === method &&
      (allowed.hubMemberOnly !== true || hubMember) &&
      pathMatches(allowed.path, url.pathname) &&
      Object.entries(allowed.requiredQuery ?? {}).every(
        ([name, value]) => url.searchParams.get(name) === value,
      ),
  );
}

/** A space or a control character; a header value may hold spaces, so they can be allowed. */
function hasControlOrSpace(text: string, allowSpace = false): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f || (code === 0x20 && !allowSpace)) return true;
  }
  return false;
}

function decodeHeaders(
  value: unknown,
  origin: string,
  path: string,
  rangedClip: boolean,
): Readonly<Record<string, string>> | undefined {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const headers: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(value)) {
    const name = rawName.toLowerCase();
    if (
      typeof rawValue !== "string" ||
      rawValue.length > 4_096 ||
      hasControlOrSpace(rawValue, true)
    ) {
      return undefined;
    }
    const attachment = THREAD_ATTACHMENT_PATH.exec(path)?.[1];
    const browserFileHeader =
      path === "/api/browser/remote-control/file" &&
      /^x-octant-browser-(lease-id|chooser-id|file-name)$/.test(name);
    const attachmentHeader =
      attachment !== undefined &&
      new RegExp(`^x-octant-${attachment}-(?:thread-id|attachment-id|display-name)$`).test(name);
    // The host caps each video range below the desktop channel's reply bound.
    const videoRange = rangedClip && name === "range" && /^bytes=\d{1,10}-\d{0,10}$/.test(rawValue);
    if (
      (!ALLOWED_REQUEST_HEADERS.has(name) &&
        !browserFileHeader &&
        !attachmentHeader &&
        !videoRange) ||
      name in headers
    )
      return undefined;
    if (name === "cookie" && !SESSION_COOKIE_PATTERN.test(rawValue)) return undefined;
    if (name === "origin" && rawValue !== origin) return undefined;
    if (name === "sec-fetch-site" && rawValue !== "same-origin") return undefined;
    headers[name] = rawValue;
  }
  return headers;
}

/** Reads a reply up to the size limit, or nothing when it is larger or slower. */
async function readBounded(
  response: Response,
  signal: AbortSignal,
  eventBatch: boolean,
): Promise<Uint8Array | undefined> {
  const limit = PAIRED_COMPUTER_REQUEST_LIMITS.responseBodyBytes;
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    void response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  if (response.body === null) return new Uint8Array();
  const reader = response.body.getReader();
  // The request's timer stops mattering to the transport once the reply
  // starts, so a reply that stalls mid-body is cut off here.
  let expire: (() => void) | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    expire = () => reject(signal.reason);
    if (signal.aborted) expire();
    else signal.addEventListener("abort", expire, { once: true });
  });
  const ndjson =
    eventBatch && response.headers.get("content-type")?.split(";", 1)[0] === "application/x-ndjson";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), expired]);
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        void reader.cancel().catch(() => undefined);
        return undefined;
      }
      chunks.push(value);
      if (ndjson && value.includes(10)) {
        // IPC replies are whole bodies. End on a complete frame; the ordinary
        // client reconnects with its last cursor, so an unfinished tail is replayed.
        const batch = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          batch.set(chunk, offset);
          offset += chunk.byteLength;
        }
        const end = batch.lastIndexOf(10) + 1;
        void reader.cancel().catch(() => undefined);
        return batch.slice(0, end);
      }
    }
  } catch {
    void reader.cancel().catch(() => undefined);
    return undefined;
  } finally {
    if (expire !== undefined) signal.removeEventListener("abort", expire);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
