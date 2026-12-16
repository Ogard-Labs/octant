import { randomUUID } from "node:crypto";
import type { WindowId } from "@octant/contracts";
import {
  CONTINUE_ON_DESKTOP_PATH,
  CONTINUE_ON_PHONE_PATH,
  decodePhoneContinuationAnswer,
  DESKTOP_CONTINUATION_WINDOW_PATH,
  decodeDesktopContinuationCommand,
  decodeDesktopContinuationTarget,
  type DesktopContinuation,
  type DesktopContinuationTarget,
} from "@octant/contracts/continue-on-desktop";
import { principalActsAsHostPerson, principalIsDirectlyPaired } from "./clientPrincipal";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "./shellRoutes";
import type { DeviceRegistrationProjectionRow } from "./persistence/remoteAccessProjection";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

interface Pending {
  readonly target: DesktopContinuationTarget;
  readonly current: () => boolean;
  readonly finish: (offered: boolean) => void;
}

type Phone = Pick<
  DeviceRegistrationProjectionRow,
  "device_id" | "host_id" | "credential_generation" | "device_label"
>;

interface WaitingOnPhone {
  readonly phone: Phone;
  readonly target: DesktopContinuationTarget;
  readonly requestId: string;
  readonly expires: number;
  readonly title: string;
}

function samePairing(phone: Phone, other: Phone | undefined) {
  return (
    other?.host_id === phone.host_id &&
    other.device_id === phone.device_id &&
    other.credential_generation === phone.credential_generation
  );
}

/** One local window can receive from a phone. Each chosen phone has its own one-use offer. */
export function createContinueOnDesktopRoutes(options: {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly changed: () => void;
  readonly phones: () => ReadonlyArray<Phone>;
  readonly resolve: (
    scope: WindowId,
    target: DesktopContinuationTarget,
    destination: "phone" | "desktop",
  ) => Promise<Omit<DesktopContinuation, "target"> | undefined>;
}) {
  const waitingOnPhone = new Map<string, WaitingOnPhone>();
  // Pairing has no form-factor field. A phone identifies itself by reading its
  // inbox after unlock. Knowing that it can receive offers confers no access.
  const receivers = new Map<string, number>();
  const phones = () =>
    options.phones().filter((row) => receivers.get(row.device_id) === row.credential_generation);
  const findPhone = (id: string) => phones().find((phone) => phone.device_id === id);
  let pending: Pending | undefined;
  let offered:
    | {
        readonly requestId: string;
        readonly windowId: WindowId;
        readonly target: DesktopContinuationTarget;
        readonly expires: number;
      }
    | undefined;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const window = url.pathname === DESKTOP_CONTINUATION_WINDOW_PATH;
    const phone = url.pathname === CONTINUE_ON_PHONE_PATH;
    if (!window && !phone && url.pathname !== CONTINUE_ON_DESKTOP_PATH) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname) || (origin !== null && !isAllowedRendererOrigin(origin)))
      return new Response(null, { status: 400 });
    const headers = {
      "cache-control": "no-store",
      ...loopbackCorsHeaders(
        origin,
        phone ? "GET, POST, OPTIONS" : "POST, OPTIONS",
        "content-type, x-octant-window-capability",
      ),
    };
    const empty = (status: number) => new Response(null, { status, headers });
    if (request.method === "OPTIONS") return empty(204);
    const peek = phone && request.method === "GET";
    if (!peek && request.method !== "POST") return empty(405);
    if (url.search) return empty(400);
    const store = options.windowAuthorityStore;
    let context;
    try {
      context = authenticateRoutePrincipal({ request, store, now: Date.now() });
    } catch {
      return empty(401);
    }
    const { principal, scopeId } = context;
    if (
      window
        ? principal.kind !== "local-window"
        : !principalIsDirectlyPaired(principal) || !principalActsAsHostPerson(principal)
    )
      return empty(403);
    const current = retainRouteAdmissionCurrent({ request, context, store, now: Date.now });
    let body: unknown;
    if (!peek) {
      try {
        const text = await request.text();
        if (Buffer.byteLength(text) > 16_384) return empty(413);
        body = JSON.parse(text);
      } catch {
        return empty(400);
      }
    }
    if (!current()) return empty(403);
    const resolve = async (
      target: DesktopContinuationTarget,
      destination: "phone" | "desktop" = "desktop",
    ) => {
      try {
        return await options.resolve(scopeId, target, destination);
      } catch {
        return undefined;
      }
    };
    if (phone) {
      if (principal.kind !== "remote-device") return empty(403);
      const id = String(principal.deviceId);
      if (peek && receivers.get(id) !== principal.credentialGeneration) {
        const device = options.phones().find((row) => row.device_id === id);
        if (
          device?.host_id !== principal.hostId ||
          device.credential_generation !== principal.credentialGeneration
        )
          return empty(403);
        receivers.set(id, principal.credentialGeneration);
      }
      const waiting = waitingOnPhone.get(id);
      if (!waiting) return empty(peek ? 204 : 404);
      if (waiting.expires <= Date.now() || !samePairing(waiting.phone, findPhone(id))) {
        waitingOnPhone.delete(id);
        return empty(peek ? 204 : 404);
      }
      if (
        principal.hostId !== waiting.phone.host_id ||
        principal.credentialGeneration !== waiting.phone.credential_generation
      )
        return empty(403);
      const { requestId, target, title } = waiting;
      if (peek)
        return Response.json(
          {
            requestId,
            title,
            destination: target.diff ? "diff" : target.turnId ? "turn" : "thread",
          },
          { headers },
        );
      let answer;
      try {
        answer = decodePhoneContinuationAnswer(body);
      } catch {
        return empty(400);
      }
      if (answer.requestId !== requestId) return empty(404);
      waitingOnPhone.delete(id);
      if (answer.kind === "dismiss") return empty(204);
      const thread = await resolve(target, "phone");
      if (
        !thread ||
        !current() ||
        waiting.expires <= Date.now() ||
        !samePairing(waiting.phone, findPhone(id))
      )
        return empty(404);
      return Response.json({ target, ...thread }, { headers });
    }
    if (!window) {
      let target;
      try {
        target = decodeDesktopContinuationTarget(body);
      } catch {
        return empty(400);
      }
      if (!(await resolve(target))) return empty(404);
      if (!current()) return empty(403);
      if (pending) return empty(409);
      const received = await new Promise<boolean>((resolveReceipt) => {
        const timer = setTimeout(() => finish(false), 5000);
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          pending = undefined;
          resolveReceipt(ok);
        };
        pending = { target, current, finish };
        options.changed();
      });
      return received ? Response.json({ status: "offered" }, { headers }) : empty(503);
    }

    let command;
    try {
      command = decodeDesktopContinuationCommand(body);
    } catch {
      return empty(400);
    }
    if (command.kind === "phones") {
      return Response.json(
        phones().map((row) => ({ deviceId: row.device_id, name: row.device_label })),
        { headers },
      );
    }
    if (command.kind === "offer") {
      const { target, deviceId } = command;
      const chosen = findPhone(deviceId);
      if (!chosen) return empty(404);
      const thread = await resolve(target, "phone");
      if (!thread || !current() || !samePairing(chosen, findPhone(deviceId))) return empty(404);
      const requestId = randomUUID();
      waitingOnPhone.set(deviceId, {
        phone: chosen,
        requestId,
        target,
        title: thread.title,
        expires: Date.now() + 60_000,
      });
      setTimeout(() => {
        if (waitingOnPhone.get(deviceId)?.requestId === requestId) waitingOnPhone.delete(deviceId);
      }, 60_000).unref();
      return Response.json({ status: "offered" }, { headers });
    }
    if (command.kind === "take") {
      const waiting = pending;
      if (!waiting || !waiting.current()) return empty(204);
      const { target } = waiting;
      const thread = await resolve(target);
      // Another window may have won, or the phone may have left during the read.
      if (!thread || pending !== waiting || !waiting.current() || !current()) return empty(204);
      const requestId = randomUUID();
      offered = { windowId: scopeId, requestId, target, expires: Date.now() + 60_000 };
      waiting.finish(true);
      return Response.json(
        {
          requestId,
          title: thread.title,
          destination: target.diff ? "diff" : target.turnId ? "turn" : "thread",
        },
        { headers },
      );
    }
    if (
      !offered ||
      offered.requestId !== command.requestId ||
      offered.windowId !== scopeId ||
      offered.expires <= Date.now()
    )
      return empty(404);
    const { target } = offered;
    offered = undefined;
    const thread = await resolve(target);
    if (!thread || !current()) return empty(404);
    return Response.json({ target, ...thread }, { headers });
  };
}
