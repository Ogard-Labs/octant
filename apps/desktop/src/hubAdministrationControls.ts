/**
 * The desktop's side of Settings › Hub: each operation a window may ask for is
 * one of the host's loopback hub administration routes, sent with the desktop
 * bridge secret and that window's own capability. Canonical:
 * docs/design/hub-and-spokes.md.
 *
 * Main forwards only the operations named here, to their fixed paths, and only
 * after the body decodes against that operation's contract schema, so a window
 * cannot send arbitrary JSON or reach an arbitrary path. A paired device never
 * reaches these routes, because only this process holds the bridge secret.
 */

import {
  decodeConfirmNewMembersRequest,
  decodeDelegationAcceptingRequest,
  decodeHubAcceptMovedThreadsRequest,
  decodeHubActProjectsRequest,
  decodeHubReadThreadsRequest,
  decodePeerReadThreadsRequest,
  decodePeerThreadActionsRequest,
  decodePeerGrantLevelRequest,
  decodeHubAcceptThreadActionsRequest,
  decodeHubGrant,
  decodeHubAutoApplyRequest,
  decodeHubDirectPushCredentialRemoveRequest,
  decodeHubDirectPushCredentialRequest,
  decodeHubDirectPushEnvironmentRequest,
  decodeHubDirectPushSwitchRequest,
  decodeHubLeaveRequest,
  decodeHubOfferRequest,
  decodeHubOfferWithdrawRequest,
  decodeHubPromoteRequest,
  decodeHubProposalDecisionRequest,
  decodeHubProvisionSwitchRequest,
  decodeHubSignInAsk,
  decodeHubSignInDecisionRequest,
  decodeHubPublicEntranceSwitchRequest,
  decodeHubPublicFunnelRequest,
  decodeHubPublicStandbyServeRequest,
  decodeHubVisitorCommentRequest,
  decodeHubVisitorLinkRequest,
  decodeHubVisitorShareRequest,
  decodeHubVisitorSwitchRequest,
  decodeHubWebhookCreateRequest,
  decodeHubWebhookEndpointRequest,
  decodeHubWebhookSecretRequest,
  decodeHubPushSwitchRequest,
  decodeHubRelayDeviceRequest,
  decodeHubRelaySwitchRequest,
  decodeHubStandbyOrderRequest,
  decodeHubWakeHardwareAddressRequest,
  decodeHubWakeSwitchRequest,
  decodeHubWindowGuestRequest,
  decodeHubWindowNoteRequest,
  decodeOwnerAdditionRequest,
  decodeOwnerAlertRequest,
  decodeOwnerMemberRequest,
  decodeOwnerRemovalRequest,
  decodeOwnerUnlockRequirementRequest,
  decodePairedMergeUnlockRequest,
  decodeOwnerApprovalAnswerUnlockRequest,
  decodeHandoverContinueRequest,
  decodeHandoverControlRequest,
  decodeHandoverRequest,
  decodeShutdownChallengeRequest,
  decodeShutdownPhoneAskRequest,
  decodeShutdownHandoverRequest,
  decodeShutdownStartRequest,
  decodeThreadMoveChallengeRequest,
  decodeThreadMoveControlRequest,
  decodeThreadMovePhoneAskRequest,
  decodeThreadMoveSizesRequest,
  decodeThreadMoveStartRequest,
  decodeThreadMoveThreadRequest,
} from "@octant/contracts";
import { Schema } from "effect";

type BodyDecoder = (value: unknown) => unknown;

interface HubAdministrationRoute {
  readonly method: "GET" | "POST";
  readonly path: string;
  /** Absent when the operation takes no body. */
  readonly decodeBody?: BodyDecoder;
  /** The body may be left out; when sent, it still decodes. */
  readonly bodyOptional?: true;
}

const JoinCodeBody = Schema.Struct({ owner: Schema.Boolean });
const JoinBody = Schema.Struct({
  code: Schema.String.pipe(Schema.check(Schema.isMaxLength(4_096))),
});

const EmptyBody = Schema.Struct({});

const JoinFinishBody = Schema.Struct({
  unlockPublicKey: Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,512}$/))),
});

const CertificateBody = Schema.Struct({
  action: Schema.Literals(["enable", "disable", "renew"]),
  acknowledgedCertificateTransparency: Schema.optional(Schema.Boolean),
});

export const HUB_ADMINISTRATION_OPERATIONS = {
  status: { method: "GET", path: "/api/desktop/hub/status" },
  usage: { method: "GET", path: "/api/desktop/hub/usage" },
  enable: { method: "POST", path: "/api/desktop/hub/enable" },
  disable: { method: "POST", path: "/api/desktop/hub/disable" },
  "join-code": {
    method: "POST",
    path: "/api/desktop/hub/join-codes",
    decodeBody: Schema.decodeUnknownSync(JoinCodeBody, { onExcessProperty: "error" }),
  },
  remove: {
    method: "POST",
    path: "/api/desktop/hub/members/remove",
    decodeBody: decodeHubLeaveRequest,
  },
  join: {
    method: "POST",
    path: "/api/desktop/hub/join",
    decodeBody: Schema.decodeUnknownSync(JoinBody, { onExcessProperty: "error" }),
  },
  // An owner device presents the unlock key it made for this hub; the hub keeps
  // it only if the join code was an owner code.
  "join-finish": {
    method: "POST",
    path: "/api/desktop/hub/join/finish",
    decodeBody: Schema.decodeUnknownSync(JoinFinishBody, { onExcessProperty: "error" }),
    bodyOptional: true,
  },
  grant: { method: "POST", path: "/api/desktop/hub/grant", decodeBody: decodeHubGrant },
  // The window's own guest key and label; main records the pins of the members
  // the host names in its answer (see pairedComputers).
  "window-guest": {
    method: "POST",
    path: "/api/desktop/hub/window-guest",
    decodeBody: decodeHubWindowGuestRequest,
  },
  // A fresh note this computer signs for the window's own guest key, which the
  // window forwards unread when it asks a member for a device.
  "window-note": {
    method: "POST",
    path: "/api/desktop/hub/window-note",
    decodeBody: decodeHubWindowNoteRequest,
  },
  leave: { method: "POST", path: "/api/desktop/hub/leave" },
  "owners-add": {
    method: "POST",
    path: "/api/desktop/hub/owners/add",
    decodeBody: decodeOwnerAdditionRequest,
  },
  "owners-remove": {
    method: "POST",
    path: "/api/desktop/hub/owners/remove",
    decodeBody: decodeOwnerRemovalRequest,
  },
  "owners-unlock-requirement": {
    method: "POST",
    path: "/api/desktop/hub/owners/unlock-requirement",
    decodeBody: decodeOwnerUnlockRequirementRequest,
  },
  "confirm-new-members": {
    method: "POST",
    path: "/api/desktop/hub/confirm-new-members",
    decodeBody: decodeConfirmNewMembersRequest,
  },
  "delegation-accepting": {
    method: "POST",
    path: "/api/desktop/hub/delegation-accepting",
    decodeBody: decodeDelegationAcceptingRequest,
  },
  "paired-merge-unlock": {
    method: "POST",
    path: "/api/desktop/hub/paired-merge-unlock",
    decodeBody: decodePairedMergeUnlockRequest,
  },
  "owner-approval-answer-unlock": {
    method: "POST",
    path: "/api/desktop/hub/owner-approval-answer-unlock",
    decodeBody: decodeOwnerApprovalAnswerUnlockRequest,
  },
  "confirm-member": {
    method: "POST",
    path: "/api/desktop/hub/members/confirm",
    decodeBody: decodeOwnerMemberRequest,
  },
  "alert-dismiss": {
    method: "POST",
    path: "/api/desktop/hub/alerts/dismiss",
    decodeBody: decodeOwnerAlertRequest,
  },
  "alert-remove": {
    method: "POST",
    path: "/api/desktop/hub/alerts/remove",
    decodeBody: decodeOwnerAlertRequest,
  },
  "certificate-status": { method: "GET", path: "/api/desktop/hub/certificate" },
  certificate: {
    method: "POST",
    path: "/api/desktop/hub/certificate",
    decodeBody: (value) =>
      Schema.decodeUnknownSync(CertificateBody, { onExcessProperty: "error" })(value, {
        onExcessProperty: "error",
      }),
  },
  "standby-order": {
    method: "POST",
    path: "/api/desktop/hub/standby-order",
    decodeBody: decodeHubStandbyOrderRequest,
  },
  promote: {
    method: "POST",
    path: "/api/desktop/hub/promote",
    decodeBody: decodeHubPromoteRequest,
  },
  wake: {
    method: "POST",
    path: "/api/desktop/hub/wake",
    decodeBody: decodeHubWakeSwitchRequest,
  },
  "accept-moved-threads": {
    method: "POST",
    path: "/api/desktop/hub/accept-moved-threads",
    decodeBody: decodeHubAcceptMovedThreadsRequest,
  },
  // The hub's own Act list: the Projects there a member's window may work in.
  "act-projects": {
    method: "POST",
    path: "/api/desktop/hub/act-projects",
    decodeBody: decodeHubActProjectsRequest,
  },
  // The hub's own read-threads list: Projects here that full members may read.
  "read-threads": {
    method: "POST",
    path: "/api/desktop/hub/read-threads",
    decodeBody: decodeHubReadThreadsRequest,
  },
  // A spoke's per-member read-threads grant: Projects here that one member may read.
  "peer-read-threads": {
    method: "POST",
    path: "/api/desktop/hub/peer-read-threads",
    decodeBody: decodePeerReadThreadsRequest,
  },
  // A spoke's per-member Start and steer threads: Projects here one member's agents may act in.
  "peer-thread-actions": {
    method: "POST",
    path: "/api/desktop/hub/peer-thread-actions",
    decodeBody: decodePeerThreadActionsRequest,
  },
  // The level one member's agents act at here, at most: a level, or Full access for named Projects.
  "peer-grant-level": {
    method: "POST",
    path: "/api/desktop/hub/peer-grant-level",
    decodeBody: decodePeerGrantLevelRequest,
  },
  // Whether agents on the hub's members may start and steer threads on the hub.
  "accept-thread-actions": {
    method: "POST",
    path: "/api/desktop/hub/accept-thread-actions",
    decodeBody: decodeHubAcceptThreadActionsRequest,
  },
  "wake-hardware-address": {
    method: "POST",
    path: "/api/desktop/hub/wake/hardware-address",
    decodeBody: decodeHubWakeHardwareAddressRequest,
  },
  push: {
    method: "POST",
    path: "/api/desktop/hub/push",
    decodeBody: decodeHubPushSwitchRequest,
  },
  // This host's public entrance and its Funnel front.
  public: {
    method: "POST",
    path: "/api/desktop/hub/public",
    decodeBody: decodeHubPublicEntranceSwitchRequest,
  },
  "public-funnel": {
    method: "POST",
    path: "/api/desktop/hub/public/funnel",
    decodeBody: decodeHubPublicFunnelRequest,
  },
  // A named standby's own choice to serve the entrance while it stands in for the hub.
  "public-standby": {
    method: "POST",
    path: "/api/desktop/hub/public/standby",
    decodeBody: decodeHubPublicStandbyServeRequest,
  },
  // This spoke's webhook endpoints; a new secret is shown once.
  "webhook-create": {
    method: "POST",
    path: "/api/desktop/hub/webhooks/create",
    decodeBody: decodeHubWebhookCreateRequest,
  },
  // The secret Stripe minted for one of this spoke's Stripe endpoints, pasted in.
  "webhook-secret": {
    method: "POST",
    path: "/api/desktop/hub/webhooks/secret",
    decodeBody: decodeHubWebhookSecretRequest,
  },
  "webhook-rotate": {
    method: "POST",
    path: "/api/desktop/hub/webhooks/rotate",
    decodeBody: decodeHubWebhookEndpointRequest,
  },
  "webhook-remove": {
    method: "POST",
    path: "/api/desktop/hub/webhooks/remove",
    decodeBody: decodeHubWebhookEndpointRequest,
  },
  // The hub's visitor-link switch, and this spoke's links and the comments waiting on them.
  "visitor-list": { method: "GET", path: "/api/desktop/hub/visitors" },
  visitors: {
    method: "POST",
    path: "/api/desktop/hub/visitors",
    decodeBody: decodeHubVisitorSwitchRequest,
  },
  "visitor-share": {
    method: "POST",
    path: "/api/desktop/hub/visitors/share",
    decodeBody: decodeHubVisitorShareRequest,
  },
  "visitor-stop": {
    method: "POST",
    path: "/api/desktop/hub/visitors/stop",
    decodeBody: decodeHubVisitorLinkRequest,
  },
  "visitor-comment": {
    method: "POST",
    path: "/api/desktop/hub/visitors/comment",
    decodeBody: decodeHubVisitorCommentRequest,
  },
  // The hub's device relay switch, and which of this host's paired devices may come through it.
  relay: {
    method: "POST",
    path: "/api/desktop/hub/relay",
    decodeBody: decodeHubRelaySwitchRequest,
  },
  "relay-device": {
    method: "POST",
    path: "/api/desktop/hub/relay/devices",
    decodeBody: decodeHubRelayDeviceRequest,
  },
  // This host's own direct push sender: available on any host, not only a hub.
  "push-sender-status": { method: "GET", path: "/api/desktop/push-sender" },
  "direct-push": {
    method: "POST",
    path: "/api/desktop/push-sender",
    decodeBody: decodeHubDirectPushSwitchRequest,
  },
  "direct-push-environment": {
    method: "POST",
    path: "/api/desktop/push-sender/environment",
    decodeBody: decodeHubDirectPushEnvironmentRequest,
  },
  "direct-push-credential": {
    method: "POST",
    path: "/api/desktop/push-sender/credential",
    decodeBody: decodeHubDirectPushCredentialRequest,
  },
  "direct-push-credential-remove": {
    method: "POST",
    path: "/api/desktop/push-sender/credential/remove",
    decodeBody: decodeHubDirectPushCredentialRemoveRequest,
  },
  provision: {
    method: "POST",
    path: "/api/desktop/hub/provision",
    decodeBody: decodeHubProvisionSwitchRequest,
  },
  "provision-offer": {
    method: "POST",
    path: "/api/desktop/hub/provision/offers",
    decodeBody: decodeHubOfferRequest,
  },
  "provision-withdraw": {
    method: "POST",
    path: "/api/desktop/hub/provision/offers/withdraw",
    decodeBody: decodeHubOfferWithdrawRequest,
  },
  "provision-apply": {
    method: "POST",
    path: "/api/desktop/hub/provision/apply",
    decodeBody: decodeHubProposalDecisionRequest,
  },
  "provision-dismiss": {
    method: "POST",
    path: "/api/desktop/hub/provision/dismiss",
    decodeBody: decodeHubProposalDecisionRequest,
  },
  "provision-auto-apply": {
    method: "POST",
    path: "/api/desktop/hub/provision/auto-apply",
    decodeBody: decodeHubAutoApplyRequest,
  },
  "sign-in-ask": {
    method: "POST",
    path: "/api/desktop/hub/sign-in/ask",
    decodeBody: decodeHubSignInAsk,
  },
  "sign-in-accept": {
    method: "POST",
    path: "/api/desktop/hub/sign-in/accept",
    decodeBody: decodeHubSignInDecisionRequest,
  },
  "sign-in-decline": {
    method: "POST",
    path: "/api/desktop/hub/sign-in/decline",
    decodeBody: decodeHubSignInDecisionRequest,
  },
  "sign-in-check": {
    method: "POST",
    path: "/api/desktop/hub/sign-in/check",
    decodeBody: decodeHubSignInDecisionRequest,
  },
  // Moving one thread to another member, from that thread's Environment tool.
  "thread-move-destinations": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/destinations",
    decodeBody: decodeThreadMoveThreadRequest,
  },
  "thread-move-challenge": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/challenge",
    decodeBody: decodeThreadMoveChallengeRequest,
  },
  "thread-move-start": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/start",
    decodeBody: decodeThreadMoveStartRequest,
  },
  "thread-move-phone-ask": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/phone-ask",
    decodeBody: decodeThreadMovePhoneAskRequest,
  },
  "thread-move-status": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/status",
    decodeBody: decodeThreadMoveThreadRequest,
  },
  "thread-move-stop-waiting": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/stop-waiting",
    decodeBody: decodeThreadMoveThreadRequest,
  },
  "thread-move-cancel": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/cancel",
    decodeBody: decodeThreadMoveControlRequest,
  },
  "thread-move-take-back": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/take-back",
    decodeBody: decodeThreadMoveControlRequest,
  },
  "thread-move-activate": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/activate",
    decodeBody: decodeThreadMoveControlRequest,
  },
  "thread-move-dismiss": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/dismiss",
    decodeBody: decodeThreadMoveThreadRequest,
  },
  // Remove worktree on a moved thread's tombstone names the move, never a folder.
  "thread-move-remove-kept-worktree": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/remove-kept-worktree",
    decodeBody: decodeThreadMoveControlRequest,
  },
  "thread-move-sizes": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/sizes",
    decodeBody: decodeThreadMoveSizesRequest,
  },
  // Prepare to shut down: the host's threads, and one unlocked batch per destination.
  "shutdown-listing": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/shutdown/listing",
    decodeBody: Schema.decodeUnknownSync(EmptyBody, { onExcessProperty: "error" }),
    bodyOptional: true,
  },
  "shutdown-challenge": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/shutdown/challenge",
    decodeBody: decodeShutdownChallengeRequest,
  },
  "shutdown-start": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/shutdown/start",
    decodeBody: decodeShutdownStartRequest,
  },
  "shutdown-phone-ask": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/shutdown/phone-ask",
    decodeBody: decodeShutdownPhoneAskRequest,
  },
  // Hand over for a Prepare to shut down row, for the whole host as the batch acts.
  "shutdown-handover": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/shutdown/handover",
    decodeBody: decodeShutdownHandoverRequest,
  },
  "shutdown-sizes": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/shutdown/sizes",
    decodeBody: decodeThreadMoveSizesRequest,
  },
  // A Code thread that cannot move hands over through its branch.
  "handover-preview": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/handover/preview",
    decodeBody: decodeHandoverRequest,
  },
  handover: {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/handover",
    decodeBody: decodeHandoverRequest,
  },
  "handover-take-back": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/handover/take-back",
    decodeBody: decodeHandoverControlRequest,
  },
  "handovers-list": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/handovers/list",
    decodeBody: Schema.decodeUnknownSync(EmptyBody, { onExcessProperty: "error" }),
    bodyOptional: true,
  },
  "handovers-continue": {
    method: "POST",
    path: "/api/desktop/hub/thread-moves/handovers/continue",
    decodeBody: decodeHandoverContinueRequest,
  },
} as const satisfies Readonly<Record<string, HubAdministrationRoute>>;

export type HubAdministrationOperation = keyof typeof HUB_ADMINISTRATION_OPERATIONS;

export interface HubAdministrationAnswer {
  readonly status: number;
  readonly body: unknown;
}

/** The largest body a window may send; the server's own bound is the same. */
const MAX_BODY_BYTES = 64 * 1_024;

export function isHubAdministrationOperation(value: unknown): value is HubAdministrationOperation {
  return typeof value === "string" && Object.hasOwn(HUB_ADMINISTRATION_OPERATIONS, value);
}

export class HubAdministrationControlFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HubAdministrationControlFailure";
  }
}

export interface HubAdministrationControlRuntime {
  readonly serverUrl: string;
  readonly desktopBridgeSecret: string;
  readonly windowCapability: string;
  readonly fetch: typeof globalThis.fetch;
}

/** A request the desktop refuses before the host sees it, in the host's own refusal shape. */
function refusal(status: 400 | 413, message: string): HubAdministrationAnswer {
  return { status, body: { category: "invalid", message } };
}

/**
 * Sends one operation to the host. A refusal, whether the desktop's or the
 * host's, is an answer returned with its status; only a request that never
 * reached the host throws.
 */
export async function sendHubAdministrationOperation(
  runtime: HubAdministrationControlRuntime,
  operation: unknown,
  body: unknown,
): Promise<HubAdministrationAnswer> {
  if (!isHubAdministrationOperation(operation)) {
    return refusal(400, "Octant refused an unknown hub request.");
  }
  const route: HubAdministrationRoute = HUB_ADMINISTRATION_OPERATIONS[operation];
  let encoded: string | undefined;
  if (route.decodeBody !== undefined && !(route.bodyOptional === true && body === undefined)) {
    let decoded: unknown;
    try {
      decoded = route.decodeBody(body);
    } catch {
      return refusal(400, "Octant refused a hub request that is not valid.");
    }
    encoded = JSON.stringify(decoded);
    if (Buffer.byteLength(encoded, "utf8") > MAX_BODY_BYTES) {
      return refusal(413, "Octant refused a hub request that is too large.");
    }
  } else if (body !== undefined) {
    return refusal(400, "Octant refused a hub request that takes no body.");
  }
  let response: Response;
  try {
    response = await runtime.fetch(new URL(route.path, runtime.serverUrl), {
      method: route.method,
      redirect: "error",
      headers: {
        "x-octant-desktop-secret": runtime.desktopBridgeSecret,
        "x-octant-window-capability": runtime.windowCapability,
        ...(encoded === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(encoded === undefined ? {} : { body: encoded }),
    });
  } catch {
    throw new HubAdministrationControlFailure("Octant hub controls are unavailable.");
  }
  const text = await response.text().catch(() => "");
  let value: unknown = null;
  try {
    value = text === "" ? null : JSON.parse(text);
  } catch {
    value = null;
  }
  return { status: response.status, body: value };
}
