import { randomUUID } from "node:crypto";
import type { WindowId } from "@octant/contracts";
import {
  CONTINUE_ON_DESKTOP_PATH,
  CONTINUE_ON_PHONE_PATH,
  decodePhoneContinuationAnswer,
  DESKTOP_CONTINUATION_WINDOW_PATH,
  decodeDesktopContinuationCommand,
  decodeDesktopOffer,
  type DesktopContinuation,
  type DesktopContinuationTarget,
} from "@octant/contracts/continue-on-desktop";
import { principalActsAsHostPerson, principalIsDirectlyPaired } from "./clientPrincipal";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "./shellRoutes";
import type { DeviceRegistrationProjectionRow } from "./persistence/remoteAccessProjection";
import { createWorkspaceContinuity } from "./workspaceContinuity";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

interface Pending {
  readonly phone: Phone;
  readonly draftText?: string;
  readonly target: DesktopContinuationTarget;
  readonly current: () => boolean;
  readonly finish: (offered: boolean) => void;
}

type Phone = Pick<
  DeviceRegistrationProjectionRow,
  "device_id" | "host_id" | "credential_generation" | "device_label"
>;

interface WaitingOnPhone {
  readonly draftText?: string;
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
  readonly leavesNoTrace: (target: DesktopContinuationTarget) => boolean;
  readonly resolve: (
    scope: WindowId,
    target: DesktopContinuationTarget,
    destination: "phone" | "desktop",
  ) => Promise<Pick<DesktopContinuation, "title" | "projectId"> | undefined>;
}) {
  const workspace = createWorkspaceContinuity(options.leavesNoTrace);
  const deviceKey = (phone: Phone) =>
    [phone.host_id, phone.device_id, phone.credential_generation].join(":");
  const devices = () =>
    new Map([
      ["desktop", "Desktop"] as const,
      ...options.phones().map((phone) => [deviceKey(phone), phone.device_label] as const),
    ]);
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
        readonly phone: Phone;
        readonly draftText?: string;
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
    const paired =
      principal.kind === "remote-device"
        ? options
            .phones()
            .find(
              (row) =>
                row.device_id === principal.deviceId &&
                row.host_id === principal.hostId &&
                row.credential_generation === principal.credentialGeneration,
            )
        : undefined;
    if (!window && !paired) return empty(403);
    let command;
    try {
      command = window
        ? decodeDesktopContinuationCommand(body)
        : phone && !peek
          ? decodePhoneContinuationAnswer(body)
          : undefined;
    } catch {
      return empty(400);
    }
    if (
      command?.kind === "workspace" ||
      command?.kind === "workspace-status" ||
      command?.kind === "resume"
    ) {
      const result = await workspace(
        command,
        paired ? deviceKey(paired) : "desktop",
        devices,
        current,
        resolve,
      );
      return result && current() ? Response.json(result, { headers }) : empty(404);
    }
    if (phone && paired) {
      const id = paired.device_id;
      if (peek) receivers.set(id, paired.credential_generation);
      const waiting = waitingOnPhone.get(id);
      if (!waiting) return empty(peek ? 204 : 404);
      if (waiting.expires <= Date.now() || !samePairing(waiting.phone, paired)) {
        waitingOnPhone.delete(id);
        return empty(peek ? 204 : 404);
      }
      const { requestId, target, title } = waiting;
      if (peek)
        return Response.json(
          {
            requestId,
            title,
            ...(waiting.draftText === undefined ? {} : { hasDraft: true }),
            destination: target.diff ? "diff" : target.turnId ? "turn" : "thread",
          },
          { headers },
        );
      if (!command || !("requestId" in command) || command.requestId !== requestId)
        return empty(404);
      waitingOnPhone.delete(id);
      if (command.kind === "dismiss") return empty(204);
      const thread = await resolve(target, "phone");
      if (
        !thread ||
        !current() ||
        waiting.expires <= Date.now() ||
        !samePairing(waiting.phone, findPhone(id))
      )
        return empty(404);
      return Response.json(
        {
          target,
          ...thread,
          ...(command.kind === "open-with-draft" ? { draftText: waiting.draftText } : {}),
        },
        { headers },
      );
    }
    if (!window && paired) {
      let offer;
      try {
        offer = decodeDesktopOffer(body);
      } catch {
        return empty(400);
      }
      const { target, draftText } =
        "kind" in offer ? offer : { target: offer, draftText: undefined };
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
        pending = {
          target,
          phone: paired,
          ...(draftText === undefined ? {} : { draftText }),
          current,
          finish,
        };
        options.changed();
      });
      return received ? Response.json({ status: "offered" }, { headers }) : empty(503);
    }

    if (!command) return empty(400);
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
        ...(command.draftText === undefined ? {} : { draftText: command.draftText }),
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
      if (
        !thread ||
        pending !== waiting ||
        !waiting.current() ||
        !current() ||
        !devices().has(deviceKey(waiting.phone))
      )
        return empty(204);
      const requestId = randomUUID();
      offered = {
        windowId: scopeId,
        requestId,
        phone: waiting.phone,
        target,
        ...(waiting.draftText === undefined ? {} : { draftText: waiting.draftText }),
        expires: Date.now() + 60_000,
      };
      setTimeout(() => {
        if (offered?.requestId === requestId) offered = undefined;
      }, 60_000).unref();
      waiting.finish(true);
      return Response.json(
        {
          requestId,
          title: thread.title,
          ...(waiting.draftText === undefined ? {} : { hasDraft: true }),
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
    const { target, phone: sender, draftText, expires } = offered;
    offered = undefined;
    if (command.kind === "dismiss") return empty(204);
    const thread = await resolve(target);
    if (!thread || !current() || Date.now() >= expires || !devices().has(deviceKey(sender)))
      return empty(404);
    return Response.json(
      { target, ...thread, ...(command.kind === "open-with-draft" ? { draftText } : {}) },
      { headers },
    );
  };
}
