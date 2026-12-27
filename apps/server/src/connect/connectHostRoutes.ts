// Octant Connect from a window on this computer, or from `octant connect`
// there. Signing in and accepting a computer or device are a person's acts at
// this host, so like the listener's own controls these routes
// answer only the loopback desktop bridge with an authenticated window
// capability. The private listener refuses the whole prefix, and so does a
// connection Connect carries.

import { createHash, timingSafeEqual } from "node:crypto";
import {
  CONNECT_HOST_ROUTES,
  decodeConnectHostCommand,
  decodeConnectHostLookRequest,
  decodeConnectHostOpenRequest,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_LIBRARY_HOST_ROUTES,
  decodeConnectLibraryHostCommand,
} from "@octant/contracts/connect-library-host";
import { decodeConnectHostAddRequest } from "@octant/contracts/octant-connect-circle";
import { isLoopbackHostname } from "../shellRoutes";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import type { ConnectHostService } from "./connectHostService";
import type { ConnectLibraryService } from "./library/connectLibraryService";

const MAX_BODY_BYTES = 64 * 1_024;

export interface ConnectHostRouteOptions {
  readonly desktopBridgeSecret: string | undefined;
  readonly windowAuthorityStore: Pick<WindowAuthorityStore, "authenticate">;
  readonly connect: Pick<
    ConnectHostService,
    "status" | "command" | "lookAt" | "account" | "open" | "addComputer"
  >;
  readonly library: Pick<ConnectLibraryService, "status" | "command">;
  readonly now?: () => number;
}

const ROUTES: ReadonlySet<string> = new Set([
  ...Object.values(CONNECT_HOST_ROUTES),
  ...Object.values(CONNECT_LIBRARY_HOST_ROUTES),
]);

export function createConnectHostRouteHandler(
  options: ConnectHostRouteOptions,
): (request: Request) => Promise<Response | undefined> {
  const now = options.now ?? Date.now;
  const { connect, library } = options;
  return async (request) => {
    const url = new URL(request.url);
    if (!ROUTES.has(url.pathname)) return undefined;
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
    try {
      options.windowAuthorityStore.authenticate(
        request.headers.get("x-octant-window-capability") ?? "",
        now(),
      );
    } catch {
      return failure("unauthorized", 401);
    }
    if (url.search !== "") return failure("invalid", 400);

    if (request.method === "GET") {
      if (url.pathname === CONNECT_HOST_ROUTES.status) return answer(connect.status());
      if (url.pathname === CONNECT_HOST_ROUTES.account) return answer(await connect.account());
      if (url.pathname === CONNECT_LIBRARY_HOST_ROUTES.status) return answer(library.status());
      return failure("invalid", 400);
    }
    if (request.method !== "POST") return failure("invalid", 400);
    const text = await request.text();
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) return failure("invalid", 413);
    let act: () => Promise<unknown>;
    try {
      const body: unknown = JSON.parse(text);
      switch (url.pathname) {
        case CONNECT_HOST_ROUTES.look: {
          const { address } = decodeConnectHostLookRequest(body);
          act = () => connect.lookAt(address);
          break;
        }
        case CONNECT_HOST_ROUTES.command: {
          const command = decodeConnectHostCommand(body);
          act = () => connect.command(command);
          break;
        }
        case CONNECT_HOST_ROUTES.open: {
          const wanted = decodeConnectHostOpenRequest(body);
          act = () => connect.open(wanted);
          break;
        }
        case CONNECT_HOST_ROUTES.addComputer: {
          const wanted = decodeConnectHostAddRequest(body);
          act = () => connect.addComputer(wanted);
          break;
        }
        case CONNECT_LIBRARY_HOST_ROUTES.command: {
          const command = decodeConnectLibraryHostCommand(body);
          act = () => library.command(command);
          break;
        }
        default:
          return failure("invalid", 400);
      }
    } catch {
      return failure("invalid", 400);
    }
    return answer(await act());
  };
}

function answer(value: unknown): Response {
  return Response.json(value, { headers: { "cache-control": "no-store" } });
}

function failure(error: string, status: number): Response {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

function secretsEqual(expected: string, supplied: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(expected), digest(supplied));
}
