// Loopback administration of what this computer does for the computers linked to
// it and for the public: its public entrance, webhook addresses, read-only links
// and device relay, the setups and sign-in requests it sends or holds, its web
// app certificate, and the plan limits it reads from linked computers.
//
// Each is a person's act at this computer. Like the private listener's own
// routes they answer only the loopback desktop bridge with an authenticated
// window capability, and refuse any request that carries an Origin header. A
// remote device or another computer reaches them on no path: the private
// listener refuses this whole prefix.

import { createHash, timingSafeEqual } from "node:crypto";
import {
  decodeHubOfferRequest,
  decodeHubOfferWithdrawRequest,
  decodeHubProposalDecisionRequest,
  decodeHubProvisionSwitchRequest,
  decodeHubPublicEntranceSwitchRequest,
  decodeHubPublicFunnelRequest,
  decodeHubPublicFrontsRequest,
  decodeHubPublicAddressRequest,
  decodeHubWebhookCreateRequest,
  decodeHubVisitorLinkRequest,
  decodeHubVisitorShareRequest,
  decodeHubVisitorSwitchRequest,
  decodeHubRelaySwitchRequest,
  decodeHubRelayDeviceRequest,
  decodeHubWebhookEndpointRequest,
  decodeHubWebhookSecretRequest,
  decodeHubSignInAsk,
  decodeHubSignInDecisionRequest,
  type AuditActingPrincipal,
} from "@octant/contracts";
import { isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { LinkedComputerUsage } from "./linkedComputerUsage";
import type { ProvisionService } from "./provisionService";
import type { HubWebhookService } from "./hubWebhookService";
import type { PublicEntranceService } from "./publicEntranceService";
import type { SpokeWebhookService } from "./spokeWebhookService";
import type { HubRelayService } from "./hubRelayService";
import type { SpokeRelayService } from "./spokeRelayService";
import type { HubVisitorService } from "./hubVisitorService";
import type { SpokeVisitorService } from "./spokeVisitorService";
import type { SignInService } from "./signInService";
import type { SpokeProvisionService } from "./spokeProvisionService";
import type { SpokeSignInService } from "./spokeSignInService";
import type { TailscaleCertificateService } from "./tailscaleCertificate";

const DEFAULT_BODY_LIMIT = 64 * 1_024;
const WINDOW_PRINCIPAL: AuditActingPrincipal = { kind: "local-window" };

export const HUB_ADMINISTRATION_ROUTES = {
  status: "/api/desktop/hub/status",
  /** Reads the plan limits of the computers linked to this one. */
  usage: "/api/desktop/hub/usage",
  /** The `*.ts.net` certificate for the web app: GET reads it, POST turns it on or off or renews it. */
  certificate: "/api/desktop/hub/certificate",
  /** This computer's public entrance and its Funnel front. */
  publicEntrance: "/api/desktop/hub/public",
  publicFunnel: "/api/desktop/hub/public/funnel",
  /** The Tailscale addresses of the person's own proxy on another machine. */
  publicFronts: "/api/desktop/hub/public/fronts",
  /** The public address the person's own front answers on, which devices are told as the relay. */
  publicAddress: "/api/desktop/hub/public/address",
  webhookCreate: "/api/desktop/hub/webhooks/create",
  webhookRotate: "/api/desktop/hub/webhooks/rotate",
  webhookRemove: "/api/desktop/hub/webhooks/remove",
  /** The secret Stripe minted for one of this computer's Stripe addresses, pasted in a window here. */
  webhookSecret: "/api/desktop/hub/webhooks/secret",
  /** The read-only link switch, and this computer's links. */
  visitorSwitch: "/api/desktop/hub/visitors",
  visitorShare: "/api/desktop/hub/visitors/share",
  visitorStop: "/api/desktop/hub/visitors/stop",
  /** The device relay switch, and which of this computer's paired devices may come through it. */
  relaySwitch: "/api/desktop/hub/relay",
  relayDevice: "/api/desktop/hub/relay/devices",
  /** Whether this computer sends setups to linked ones, and one setup for one of them. */
  provision: "/api/desktop/hub/provision",
  provisionOffer: "/api/desktop/hub/provision/offers",
  provisionWithdraw: "/api/desktop/hub/provision/offers/withdraw",
  /** Applies or dismisses a setup a linked computer sent here. */
  provisionApply: "/api/desktop/hub/provision/apply",
  provisionDismiss: "/api/desktop/hub/provision/dismiss",
  /** Asks one linked computer to sign in to a provider account. */
  signInAsk: "/api/desktop/hub/sign-in/ask",
  /** Accepts, declines, or checks a sign-in request a linked computer sent here. */
  signInAccept: "/api/desktop/hub/sign-in/accept",
  signInDecline: "/api/desktop/hub/sign-in/decline",
  signInCheck: "/api/desktop/hub/sign-in/check",
} as const;

type RouteValue = (typeof HUB_ADMINISTRATION_ROUTES)[keyof typeof HUB_ADMINISTRATION_ROUTES];

export interface HubAdministrationRouteOptions {
  readonly desktopBridgeSecret: string | undefined;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly usage: Pick<LinkedComputerUsage, "read">;
  readonly provision: ProvisionService;
  readonly spokeProvision: SpokeProvisionService;
  readonly signIn: SignInService;
  readonly spokeSignIn: SpokeSignInService;
  readonly certificate: TailscaleCertificateService;
  /** Absent where the public entrance is not composed; its routes then answer unavailable. */
  readonly publicEntrance?: PublicEntranceService;
  /** Both halves of webhook receipt; absent, their routes answer unavailable. */
  readonly webhooks?: Pick<HubWebhookService, "status">;
  readonly spokeWebhooks?: Pick<
    SpokeWebhookService,
    "view" | "create" | "rotate" | "remove" | "setSecret"
  >;
  /** Both halves of read-only links; absent, their routes answer unavailable. */
  readonly visitors?: Pick<HubVisitorService, "status" | "setEnabled">;
  readonly spokeVisitors?: Pick<SpokeVisitorService, "view" | "share" | "stop">;
  /** Both halves of the device relay; absent, their routes answer unavailable. */
  readonly relay?: Pick<HubRelayService, "status" | "setEnabled">;
  readonly spokeRelay?: Pick<SpokeRelayService, "view" | "allow">;
  /** This start could not finish ending the group this computer was in. */
  readonly groupUnfinished?: boolean;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
}

export function createHubAdministrationRouteHandler(
  options: HubAdministrationRouteOptions,
): (request: Request) => Promise<Response | undefined> {
  const maxBody = options.maxRequestBodySize ?? DEFAULT_BODY_LIMIT;
  const now = options.now ?? Date.now;
  const entranceOff = () => options.publicEntrance?.status().enabled === false;
  /** The view the status and the read-only link read both answer; absent where not composed. */
  const visitorsView = () =>
    options.visitors === undefined || options.spokeVisitors === undefined
      ? {}
      : { visitors: { hub: options.visitors.status(), spoke: options.spokeVisitors.view() } };
  return async (request) => {
    const url = new URL(request.url);
    if (
      !(Object.values(HUB_ADMINISTRATION_ROUTES) as ReadonlyArray<string>).includes(url.pathname)
    ) {
      return undefined;
    }
    const route = url.pathname as RouteValue;
    if (options.desktopBridgeSecret === undefined) return failure("unavailable", 503);
    if (
      !isLoopbackHostname(url.hostname) ||
      request.headers.has("origin") ||
      !secretsEqual(
        options.desktopBridgeSecret,
        request.headers.get("x-octant-desktop-secret") ?? "",
      )
    ) {
      return failure("unauthorized", 401);
    }
    if (url.search !== "") return failure("invalid", 400);
    try {
      options.windowAuthorityStore.authenticate(
        request.headers.get("x-octant-window-capability") ?? "",
        now(),
      );
    } catch (error) {
      return failure(error instanceof WindowAuthorityError ? "unauthorized" : "invalid", 401);
    }

    if (route === HUB_ADMINISTRATION_ROUTES.usage) {
      if (request.method !== "GET") return failure("invalid", 400);
      const outcome = await options.usage.read();
      if (outcome.status === "refused") {
        return Response.json(outcome, { status: 409 });
      }
      return Response.json({ members: outcome.members });
    }

    if (route === HUB_ADMINISTRATION_ROUTES.status) {
      if (request.method !== "GET") return failure("invalid", 400);
      return Response.json({
        provision: {
          targets: options.provision.targets(),
          sent: options.provision.status(),
          received: options.spokeProvision.view(),
        },
        signIn: {
          targets: options.signIn.targets(),
          sent: options.signIn.status(),
          received: options.spokeSignIn.view(),
        },
        ...(options.publicEntrance === undefined
          ? {}
          : { publicEntrance: options.publicEntrance.status() }),
        ...(options.spokeWebhooks === undefined || options.webhooks === undefined
          ? {}
          : {
              webhooks: { hub: options.webhooks.status(), spoke: options.spokeWebhooks.view() },
            }),
        ...visitorsView(),
        ...(options.relay === undefined || options.spokeRelay === undefined
          ? {}
          : { relay: { hub: options.relay.status(), devices: options.spokeRelay.view() } }),
        ...(options.groupUnfinished === true ? { groupUnfinished: true } : {}),
      });
    }
    if (route === HUB_ADMINISTRATION_ROUTES.certificate && request.method === "GET") {
      return Response.json(options.certificate.status(), {
        headers: { "cache-control": "no-store" },
      });
    }
    // The share dialog reads this every few seconds while open. The whole status
    // would run direct sending's credential checks, each a Keychain helper on macOS.
    if (route === HUB_ADMINISTRATION_ROUTES.visitorSwitch && request.method === "GET") {
      return Response.json(visitorsView(), { headers: { "cache-control": "no-store" } });
    }
    if (request.method !== "POST") return failure("invalid", 400);
    const body = await readBody(request, maxBody);
    if (body.kind !== "ok") return failure("invalid", body.kind === "too-large" ? 413 : 400);

    try {
      switch (route) {
        case HUB_ADMINISTRATION_ROUTES.publicEntrance: {
          const value = decodeHubPublicEntranceSwitchRequest(parseJson(request, body.text));
          if (options.publicEntrance === undefined) return failure("unavailable", 503);
          return outcome(await options.publicEntrance.setEnabled(value.enabled, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.publicFunnel: {
          const value = decodeHubPublicFunnelRequest(parseJson(request, body.text));
          if (options.publicEntrance === undefined) return failure("unavailable", 503);
          return outcome(
            await options.publicEntrance.setFunnel(
              { enabled: value.enabled, ...(value.port === undefined ? {} : { port: value.port }) },
              WINDOW_PRINCIPAL,
            ),
          );
        }
        case HUB_ADMINISTRATION_ROUTES.publicFronts: {
          const value = decodeHubPublicFrontsRequest(parseJson(request, body.text));
          if (options.publicEntrance === undefined) return failure("unavailable", 503);
          return outcome(await options.publicEntrance.setFronts(value.addresses, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.publicAddress: {
          const value = decodeHubPublicAddressRequest(parseJson(request, body.text));
          if (options.publicEntrance === undefined) return failure("unavailable", 503);
          return outcome(
            await options.publicEntrance.setOwnFrontAddress(value.url, WINDOW_PRINCIPAL),
          );
        }
        case HUB_ADMINISTRATION_ROUTES.webhookCreate: {
          const value = decodeHubWebhookCreateRequest(parseJson(request, body.text));
          if (options.spokeWebhooks === undefined) return failure("unavailable", 503);
          return outcome(await options.spokeWebhooks.create(value));
        }
        case HUB_ADMINISTRATION_ROUTES.webhookSecret: {
          const value = decodeHubWebhookSecretRequest(parseJson(request, body.text));
          if (options.spokeWebhooks === undefined) return failure("unavailable", 503);
          return outcome(
            await options.spokeWebhooks.setSecret(String(value.endpointId), value.secret),
          );
        }
        case HUB_ADMINISTRATION_ROUTES.webhookRotate:
        case HUB_ADMINISTRATION_ROUTES.webhookRemove: {
          const value = decodeHubWebhookEndpointRequest(parseJson(request, body.text));
          if (options.spokeWebhooks === undefined) return failure("unavailable", 503);
          return outcome(
            route === HUB_ADMINISTRATION_ROUTES.webhookRotate
              ? await options.spokeWebhooks.rotate(String(value.endpointId))
              : await options.spokeWebhooks.remove(String(value.endpointId)),
          );
        }
        case HUB_ADMINISTRATION_ROUTES.visitorSwitch: {
          const value = decodeHubVisitorSwitchRequest(parseJson(request, body.text));
          if (value.enabled && entranceOff())
            return outcome({ status: "refused", kind: "entrance-off" });
          if (options.visitors === undefined) return failure("unavailable", 503);
          return outcome(await options.visitors.setEnabled(value.enabled, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.visitorShare: {
          const value = decodeHubVisitorShareRequest(parseJson(request, body.text));
          if (options.spokeVisitors === undefined) return failure("unavailable", 503);
          return outcome(await options.spokeVisitors.share(value));
        }
        case HUB_ADMINISTRATION_ROUTES.visitorStop: {
          const value = decodeHubVisitorLinkRequest(parseJson(request, body.text));
          if (options.spokeVisitors === undefined) return failure("unavailable", 503);
          return outcome(await options.spokeVisitors.stop(String(value.linkId)));
        }
        case HUB_ADMINISTRATION_ROUTES.relaySwitch: {
          const value = decodeHubRelaySwitchRequest(parseJson(request, body.text));
          if (value.enabled && entranceOff())
            return outcome({ status: "refused", kind: "entrance-off" });
          if (options.relay === undefined) return failure("unavailable", 503);
          return outcome(options.relay.setEnabled(value.enabled, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.relayDevice: {
          const value = decodeHubRelayDeviceRequest(parseJson(request, body.text));
          if (value.allowed && entranceOff())
            return outcome({ status: "refused", kind: "entrance-off" });
          if (options.spokeRelay === undefined) return failure("unavailable", 503);
          return outcome(
            await options.spokeRelay.allow(value.deviceId, value.allowed, WINDOW_PRINCIPAL),
          );
        }
        case HUB_ADMINISTRATION_ROUTES.provision: {
          const sent = parseJson(request, body.text);
          if (isFormerGroupSwitch(sent)) return groupSwitchGone();
          const value = decodeHubProvisionSwitchRequest(sent);
          return outcome(options.provision.setEnabled(value.enabled, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.provisionOffer: {
          const value = decodeHubOfferRequest(parseJson(request, body.text));
          return outcome(await options.provision.offer(value, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.provisionWithdraw: {
          const value = decodeHubOfferWithdrawRequest(parseJson(request, body.text));
          return outcome(options.provision.withdraw(value.offerId, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.provisionApply: {
          const value = decodeHubProposalDecisionRequest(parseJson(request, body.text));
          return outcome(
            await options.spokeProvision.apply(value.offerId, WINDOW_PRINCIPAL, value.projectId),
          );
        }
        case HUB_ADMINISTRATION_ROUTES.provisionDismiss: {
          const value = decodeHubProposalDecisionRequest(parseJson(request, body.text));
          return outcome(options.spokeProvision.dismiss(value.offerId, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.signInAsk: {
          const value = decodeHubSignInAsk(parseJson(request, body.text));
          return outcome(await options.signIn.ask(value, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.signInAccept: {
          const value = decodeHubSignInDecisionRequest(parseJson(request, body.text));
          return outcome(options.spokeSignIn.accept(value.requestId, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.signInDecline: {
          const value = decodeHubSignInDecisionRequest(parseJson(request, body.text));
          return outcome(await options.spokeSignIn.decline(value.requestId, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.signInCheck: {
          const value = decodeHubSignInDecisionRequest(parseJson(request, body.text));
          return outcome(await options.spokeSignIn.check(value.requestId, WINDOW_PRINCIPAL));
        }
        case HUB_ADMINISTRATION_ROUTES.certificate: {
          const value = parseJson(request, body.text);
          if (typeof value !== "object" || value === null || Array.isArray(value)) {
            throw new Error("invalid");
          }
          const { action, acknowledgedCertificateTransparency, ...rest } = value as Record<
            string,
            unknown
          >;
          if (Object.keys(rest).length !== 0) throw new Error("invalid");
          if (action === "enable") {
            // Anything but a literal true is not the person saying they read the note.
            return outcome(
              options.certificate.enable({
                acknowledgedCertificateTransparency: acknowledgedCertificateTransparency === true,
              }),
            );
          }
          if (acknowledgedCertificateTransparency !== undefined) throw new Error("invalid");
          if (action === "disable") return outcome(await options.certificate.disable());
          if (action === "renew") return outcome(await options.certificate.renewIfDue());
          throw new Error("invalid");
        }
        default:
          return failure("invalid", 400);
      }
    } catch {
      return failure("invalid", 400);
    }
  };
}

/** A refusal is a state the person can act on, so it answers 409 with its kind; anything else is the outcome. */
function outcome(value: { readonly status: string; readonly kind?: string }): Response {
  if (value.status === "refused") {
    return Response.json(value, { status: 409, headers: { "cache-control": "no-store" } });
  }
  return Response.json(value, { headers: { "cache-control": "no-store" } });
}

function parseJson(request: Request, text: string): unknown {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json") {
    throw new Error("invalid");
  }
  return JSON.parse(text);
}

async function readBody(
  request: Request,
  maxBody: number,
): Promise<
  { readonly kind: "ok"; readonly text: string } | { readonly kind: "invalid" | "too-large" }
> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBody) return { kind: "too-large" };
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { kind: "invalid" };
  }
  return Buffer.byteLength(text, "utf8") > maxBody ? { kind: "too-large" } : { kind: "ok", text };
}

function secretsEqual(expected: string, actual: string): boolean {
  const left = createHash("sha256").update(expected, "utf8").digest();
  const right = createHash("sha256").update(actual, "utf8").digest();
  return timingSafeEqual(left, right);
}

/** An older command or window turning on setups for its whole group, not for linked computers. */
function isFormerGroupSwitch(value: unknown): boolean {
  return typeof value === "object" && value !== null && "enabled" in value && !("direct" in value);
}

function groupSwitchGone(): Response {
  return Response.json(
    {
      category: "invalid",
      message:
        "Groups of computers are gone, so nothing was changed. Update Octant, then choose what to send to each linked computer.",
    },
    { status: 400 },
  );
}

function failure(category: "invalid" | "unauthorized" | "unavailable", status: number): Response {
  return Response.json(
    {
      category,
      message:
        category === "unavailable"
          ? "This part of Settings is unavailable."
          : category === "unauthorized"
            ? "This window may not change these settings."
            : "The request for these settings is invalid.",
    },
    { status },
  );
}
