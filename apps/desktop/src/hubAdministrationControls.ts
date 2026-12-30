/**
 * The desktop's side of Settings › Computers & devices: each operation a window
 * may ask for is one of the host's loopback administration routes, sent with the desktop
 * bridge secret and that window's own capability. Canonical:
 * docs/design/hub-and-spokes.md.
 *
 * Main forwards only the operations named here, to their fixed paths, and only
 * after the body decodes against that operation's contract schema, so a window
 * cannot send arbitrary JSON or reach an arbitrary path. A paired device never
 * reaches these routes, because only this process holds the bridge secret.
 */

import {
  CONNECT_HOST_ROUTES,
  decodeComputerLinkCommand,
  decodeConnectHostCommand,
  decodeConnectHostLookRequest,
  decodeHubDirectPushCredentialRemoveRequest,
  decodeHubDirectPushCredentialRequest,
  decodeHubDirectPushEnvironmentRequest,
  decodeHostPushDeviceRequestV1,
  decodeHubDirectPushSwitchRequest,
  decodePushSenderRouteRequest,
  decodeHubOfferRequest,
  decodeHubOfferWithdrawRequest,
  decodeHubProposalDecisionRequest,
  decodeHubProvisionSwitchRequest,
  decodeHubSignInAsk,
  decodeHubSignInDecisionRequest,
  decodeHubPublicEntranceSwitchRequest,
  decodeHubPublicFunnelRequest,
  decodeHubVisitorLinkRequest,
  decodeHubVisitorShareRequest,
  decodeHubVisitorSwitchRequest,
  decodeHubWebhookCreateRequest,
  decodeHubWebhookEndpointRequest,
  decodeHubWebhookSecretRequest,
  decodeHubRelayDeviceRequest,
  decodeHubRelaySwitchRequest,
} from "@octant/contracts";
import {
  CONNECT_LIBRARY_HOST_ROUTES,
  decodeConnectLibraryHostCommand,
} from "@octant/contracts/connect-library-host";
import {
  CONNECT_SHARED_HOST_ROUTES,
  decodeConnectSharedHostCommand,
  decodeConnectSharedPageDesignAssetsRequest,
  decodeConnectSharedPageDesignRunRequest,
  decodeConnectSharedPageEditRequest,
  decodeConnectSharedPageGetRequest,
  decodeConnectSharedPageHistoryRequest,
  decodeConnectSharedPageLookFontsRequest,
  decodeConnectSharedPageVideoTicketRequest,
} from "@octant/contracts/connect-shared-host";
import { Schema } from "effect";

type BodyDecoder = (value: unknown) => unknown;

interface HubAdministrationRoute {
  readonly method: "GET" | "POST";
  readonly path: string;
  /** Absent when the operation takes no body. */
  readonly decodeBody?: BodyDecoder;
  /** Largest accepted JSON body when larger than the default 64 KiB bound. */
  readonly maxBodyBytes?: number;
}

const CertificateBody = Schema.Struct({
  action: Schema.Literals(["enable", "disable", "renew"]),
  acknowledgedCertificateTransparency: Schema.optional(Schema.Boolean),
});

export const HUB_ADMINISTRATION_OPERATIONS = {
  "computer-links": {
    method: "POST",
    path: "/api/desktop/remote/devices/computer-links",
    decodeBody: decodeComputerLinkCommand,
  },
  status: { method: "GET", path: "/api/desktop/hub/status" },
  usage: { method: "GET", path: "/api/desktop/hub/usage" },
  "certificate-status": { method: "GET", path: "/api/desktop/hub/certificate" },
  certificate: {
    method: "POST",
    path: "/api/desktop/hub/certificate",
    decodeBody: (value) =>
      Schema.decodeUnknownSync(CertificateBody, { onExcessProperty: "error" })(value, {
        onExcessProperty: "error",
      }),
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
  // This computer's webhook endpoints; a new secret is shown once.
  "webhook-create": {
    method: "POST",
    path: "/api/desktop/hub/webhooks/create",
    decodeBody: decodeHubWebhookCreateRequest,
  },
  // The secret Stripe minted for one of this computer's Stripe endpoints, pasted in.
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
  // The visitor-link switch, and this computer's read-only links.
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
  // The device relay switch, and which of this host's paired devices may come through it.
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
  // How this host sends to its phones: available on any host.
  "push-sender-status": { method: "GET", path: "/api/desktop/push-sender" },
  // Through a notification service, or with this computer's own keys.
  "push-sender-route": {
    method: "POST",
    path: "/api/desktop/push-sender/route",
    decodeBody: decodePushSenderRouteRequest,
  },
  // The phones that receive this computer's notifications, how the last one ended, and a test.
  "push-sender-deliveries": { method: "GET", path: "/api/desktop/push-sender/deliveries" },
  "push-sender-device-stop": {
    method: "POST",
    path: "/api/desktop/push-sender/devices/stop",
    decodeBody: decodeHostPushDeviceRequestV1,
  },
  "push-sender-test": {
    method: "POST",
    path: "/api/desktop/push-sender/test",
    decodeBody: decodeHostPushDeviceRequestV1,
  },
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
  // Octant Connect, as this computer's own host holds it. Opening a connection
  // to another computer is main's alone, so it is not offered here.
  "connect-status": { method: "GET", path: CONNECT_HOST_ROUTES.status },
  "connect-look": {
    method: "POST",
    path: CONNECT_HOST_ROUTES.look,
    decodeBody: decodeConnectHostLookRequest,
  },
  "connect-command": {
    method: "POST",
    path: CONNECT_HOST_ROUTES.command,
    decodeBody: decodeConnectHostCommand,
  },
  "connect-account": { method: "GET", path: CONNECT_HOST_ROUTES.account },
  // The artifact library on Octant Connect, as this computer has it.
  "connect-library": { method: "GET", path: CONNECT_LIBRARY_HOST_ROUTES.status },
  "connect-library-command": {
    method: "POST",
    path: CONNECT_LIBRARY_HOST_ROUTES.command,
    decodeBody: decodeConnectLibraryHostCommand,
  },
  // Artifacts shared with other people through Octant Connect.
  "connect-shares": { method: "GET", path: CONNECT_SHARED_HOST_ROUTES.status },
  "connect-shares-command": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.command,
    decodeBody: decodeConnectSharedHostCommand,
    maxBodyBytes: 8 * 1_024 * 1_024,
  },
  "connect-shares-page-get": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageGet,
    decodeBody: decodeConnectSharedPageGetRequest,
  },
  "connect-shares-page-history": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageHistory,
    decodeBody: decodeConnectSharedPageHistoryRequest,
  },
  "connect-shares-page-design-assets": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageDesignAssets,
    decodeBody: decodeConnectSharedPageDesignAssetsRequest,
  },
  "connect-shares-page-look-fonts": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageLookFonts,
    decodeBody: decodeConnectSharedPageLookFontsRequest,
  },
  "connect-shares-page-design-run": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageDesignRun,
    decodeBody: decodeConnectSharedPageDesignRunRequest,
  },
  "connect-shares-page-video-ticket": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageVideoTicket,
    decodeBody: decodeConnectSharedPageVideoTicketRequest,
  },
  "connect-shares-page-edit": {
    method: "POST",
    path: CONNECT_SHARED_HOST_ROUTES.pageEdit,
    decodeBody: decodeConnectSharedPageEditRequest,
    maxBodyBytes: 8 * 1_024 * 1_024,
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
    return refusal(400, "Octant refused an unknown request.");
  }
  const route: HubAdministrationRoute = HUB_ADMINISTRATION_OPERATIONS[operation];
  let encoded: string | undefined;
  if (route.decodeBody !== undefined) {
    let decoded: unknown;
    try {
      decoded = route.decodeBody(body);
    } catch {
      return refusal(400, "Octant refused a request that is not valid.");
    }
    encoded = JSON.stringify(decoded);
    if (Buffer.byteLength(encoded, "utf8") > (route.maxBodyBytes ?? MAX_BODY_BYTES)) {
      return refusal(413, "Octant refused a request that is too large.");
    }
  } else if (body !== undefined) {
    return refusal(400, "Octant refused a request that takes no body.");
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
    throw new HubAdministrationControlFailure("Octant could not reach this computer’s settings.");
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
