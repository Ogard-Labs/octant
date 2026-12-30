// Loopback administration routes for any host's direct push sender
// (`/api/desktop/push-sender*`). Like the computer's own administration routes, these answer
// only the local desktop bridge with an authenticated window capability and
// refuse any request carrying an Origin header. A paired device or
// another computer never reaches them.

import { createHash, timingSafeEqual } from "node:crypto";
import {
  decodeHubDirectPushCredentialRemoveRequest,
  decodeHubDirectPushCredentialRequest,
  decodeHubDirectPushEnvironmentRequest,
  decodeHubDirectPushSwitchRequest,
  decodeHostPushDeviceRequestV1,
  decodePushSenderRouteRequest,
  type AuditActingPrincipal,
  type HostPushReceivingDevicesV1,
  type RemotePushTestResultV1,
} from "@octant/contracts";
import { permitsPush } from "./pushAudience";
import { isLoopbackHostname } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { PushSenderChangeOutcome, PushSenderService } from "./pushSenderService";

const DEFAULT_BODY_LIMIT = 64 * 1_024;
const WINDOW_PRINCIPAL: AuditActingPrincipal = { kind: "local-window" };

export const PUSH_SENDER_ROUTES = {
  status: "/api/desktop/push-sender",
  route: "/api/desktop/push-sender/route",
  environment: "/api/desktop/push-sender/environment",
  credential: "/api/desktop/push-sender/credential",
  credentialRemove: "/api/desktop/push-sender/credential/remove",
  /** Receiving devices with their last result; a window reads it, a paired device never does. */
  deliveries: "/api/desktop/push-sender/deliveries",
  stopDevice: "/api/desktop/push-sender/devices/stop",
  test: "/api/desktop/push-sender/test",
} as const;

/** The devices that receive this computer's notifications, as a local window may see and change them. */
export interface PushReceivingDevicesPort {
  readonly list: () => HostPushReceivingDevicesV1;
  /** Clears that device's registration through the path its own turn-off uses. */
  readonly stop: (deviceId: string) => { readonly result: string };
  readonly test: (deviceId: string) => Promise<RemotePushTestResultV1>;
}

export interface PushSenderRouteOptions {
  readonly desktopBridgeSecret: string | undefined;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly pushSender: PushSenderService;
  /** Bound once the notification services exist; until then these routes answer unavailable. */
  readonly receivingDevices?: () => PushReceivingDevicesPort | undefined;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
}

const NO_STORE = { "cache-control": "no-store" } as const;

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

function failure(error: string, status: number): Response {
  return json({ error }, status);
}

function outcomeResponse(result: PushSenderChangeOutcome): Response {
  if (result.status === "changed") return json({ status: "changed" });
  const status = result.kind === "invalid-credential" || result.kind === "no-service" ? 409 : 503;
  return json({ status: "refused", reason: result.kind }, status);
}

function hasBridgeSecret(request: Request, expected: string | undefined): boolean {
  const actual = request.headers.get("x-octant-desktop-secret");
  if (expected === undefined || expected.length === 0 || actual === null) return false;
  const left = createHash("sha256").update(expected, "utf8").digest();
  const right = createHash("sha256").update(actual, "utf8").digest();
  return timingSafeEqual(left, right);
}

async function readBody(
  request: Request,
  limit: number,
): Promise<{ readonly status: "ok"; readonly text: string } | { readonly status: "too-large" }> {
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > limit) return { status: "too-large" };
  return { status: "ok", text: new TextDecoder().decode(bytes) };
}

export function createPushSenderRouteHandler(options: PushSenderRouteOptions) {
  const now = options.now ?? Date.now;
  const maxBodyBytes = options.maxRequestBodySize ?? DEFAULT_BODY_LIMIT;
  const paths = new Set<string>(Object.values(PUSH_SENDER_ROUTES));

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!paths.has(url.pathname)) return undefined;
    if (!isLoopbackHostname(url.hostname)) {
      return failure("Push sender administration requests must use loopback.", 400);
    }
    if (request.headers.get("origin") !== null) {
      return failure("Cross-origin push sender administration requests are refused.", 403);
    }
    if (!hasBridgeSecret(request, options.desktopBridgeSecret)) {
      return failure("Desktop bridge authentication is required.", 403);
    }
    const capability = request.headers.get("x-octant-window-capability");
    if (capability === null || capability.trim() === "") {
      return failure("Window capability is required.", 401);
    }
    try {
      options.windowAuthorityStore.authenticate(capability, now());
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return failure("Window capability is invalid.", 401);
      }
      return failure("Window capability could not be verified.", 400);
    }

    if (url.pathname === PUSH_SENDER_ROUTES.status && request.method === "GET") {
      const pushSender = await options.pushSender.status();
      const { audience } = options.pushSender;
      const registered = options.receivingDevices?.()?.list().devices;
      const selected = registered?.filter(({ deviceId }) => permitsPush(audience, deviceId));
      // Report registration counts only. Neither stored credentials nor a token
      // prove consent, standing or a successful provider/device receipt.
      return json({
        pushSender,
        readiness: {
          audience: audience.mode,
          pilotRequired: audience.pilotRequired,
          pilotSize: audience.mode === "pilot" ? audience.deviceIds.size : null,
          registrations:
            selected === undefined
              ? null
              : {
                  ios: selected.filter((d) => d.platform === "ios").length,
                  android: selected.filter((d) => d.platform === "android").length,
                  lastFailed: selected.filter((d) => d.lastOutcome === "failed").length,
                },
        },
      });
    }
    if (url.pathname === PUSH_SENDER_ROUTES.deliveries && request.method === "GET") {
      const port = options.receivingDevices?.();
      if (port === undefined) return failure("Notification delivery is not ready.", 503);
      return json(port.list());
    }
    if (request.method !== "POST") {
      return failure("Method not allowed.", 405);
    }

    const body = await readBody(request, maxBodyBytes);
    if (body.status === "too-large") return failure("Request body is too large.", 413);

    let parsed: unknown;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      return failure("Request body must be valid JSON.", 400);
    }

    try {
      switch (url.pathname) {
        case PUSH_SENDER_ROUTES.status: {
          const value = decodeHubDirectPushSwitchRequest(parsed);
          return outcomeResponse(options.pushSender.setEnabled(value.enabled, WINDOW_PRINCIPAL));
        }
        case PUSH_SENDER_ROUTES.route: {
          const value = decodePushSenderRouteRequest(parsed);
          return outcomeResponse(await options.pushSender.setRoute(value, WINDOW_PRINCIPAL));
        }
        case PUSH_SENDER_ROUTES.environment: {
          const value = decodeHubDirectPushEnvironmentRequest(parsed);
          return outcomeResponse(
            options.pushSender.setEnvironment(value.environment, WINDOW_PRINCIPAL),
          );
        }
        case PUSH_SENDER_ROUTES.credential: {
          const value = decodeHubDirectPushCredentialRequest(parsed);
          return outcomeResponse(await options.pushSender.storeCredential(value, WINDOW_PRINCIPAL));
        }
        case PUSH_SENDER_ROUTES.credentialRemove: {
          const value = decodeHubDirectPushCredentialRemoveRequest(parsed);
          return outcomeResponse(
            await options.pushSender.removeCredential(value.platform, WINDOW_PRINCIPAL),
          );
        }
        case PUSH_SENDER_ROUTES.stopDevice: {
          const value = decodeHostPushDeviceRequestV1(parsed);
          const port = options.receivingDevices?.();
          if (port === undefined) return failure("Notification delivery is not ready.", 503);
          return json(port.stop(value.deviceId));
        }
        case PUSH_SENDER_ROUTES.test: {
          const value = decodeHostPushDeviceRequestV1(parsed);
          const port = options.receivingDevices?.();
          if (port === undefined) return failure("Notification delivery is not ready.", 503);
          if (!permitsPush(options.pushSender.audience, value.deviceId))
            return failure("This device is outside the notification audience.", 403);
          return json(await port.test(value.deviceId));
        }
        default:
          return undefined;
      }
    } catch {
      return failure("Request body is invalid.", 400);
    }
  };
}

/**
 * The routes are made with the automation wiring, before the notification
 * services exist; the notification wiring binds the port once they do.
 */
export interface PushReceivingDevicesSlot {
  readonly current: () => PushReceivingDevicesPort | undefined;
  readonly bind: (port: PushReceivingDevicesPort) => void;
}

export function createPushReceivingDevicesSlot(): PushReceivingDevicesSlot {
  let bound: PushReceivingDevicesPort | undefined;
  return {
    current: () => bound,
    bind: (port) => {
      bound = port;
    },
  };
}
