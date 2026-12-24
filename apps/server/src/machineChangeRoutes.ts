import {
  decodeMachineChangeFrame,
  MachineChangeEpoch,
  type MachineChangeFrame,
} from "@octant/contracts/machine-changes";
import { Schema } from "effect";
import { principalActsAsHostPerson } from "./clientPrincipal";
import { authenticateRoutePrincipal, type PrincipalRouteContext } from "./principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

export interface MachineChangeRouteDependencies {
  readonly feed: {
    readonly subscribe: (input: {
      readonly afterSequence: number;
      readonly epoch?: string;
      readonly signal: AbortSignal;
    }) => AsyncIterable<MachineChangeFrame>;
    /** Claims a slot for a paired device; absent when the feed holds no such budget. */
    readonly reserveRemoteFollower?: () => (() => void) | undefined;
  };
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly now?: () => number;
}

export function createMachineChangeRouteHandler(dependencies: MachineChangeRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/machine/changes") return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return failure("Machine changes require loopback.", 400, origin);
    }
    if (origin !== null && !isAllowedRendererOrigin(origin)) {
      return failure("Renderer origin is not allowed.", 400, null);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== "GET") {
      return failure("HTTP method is not supported.", 400, origin);
    }
    let context: PrincipalRouteContext;
    try {
      context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      return failure(
        error instanceof WindowAuthorityError
          ? "Machine change request is unauthorized."
          : "Machine change request is invalid.",
        error instanceof WindowAuthorityError ? 401 : 400,
        origin,
      );
    }
    // Feed topics are host-wide and cannot be narrowed to the Projects a
    // narrower device may browse, so only the host's own person follows it
    // (maintainer decision, 2026-12-13). Every other session keeps polling.
    const remote = context.principal.kind !== "local-window";
    if (remote && !principalActsAsHostPerson(context.principal)) {
      return failure("Machine changes are followed by the host's own person.", 403, origin);
    }
    const afterSequence = Number(url.searchParams.get("afterSequence"));
    const epoch = url.searchParams.get("epoch");
    if (
      url.searchParams.size !== (epoch === null ? 1 : 2) ||
      !Number.isSafeInteger(afterSequence) ||
      afterSequence < 0 ||
      (epoch !== null && !Schema.is(MachineChangeEpoch)(epoch))
    ) {
      return failure("Machine change cursor is invalid.", 400, origin);
    }
    let release: (() => void) | undefined;
    if (remote) {
      release = dependencies.feed.reserveRemoteFollower?.();
      if (release === undefined && dependencies.feed.reserveRemoteFollower !== undefined) {
        return failure("Machine change feed is busy.", 503, origin, { "retry-after": "30" });
      }
    }
    // A revoke, expiry or lock aborts the session's lifetime, and the stream
    // ends with it.
    const stop = new AbortController();
    const signal = AbortSignal.any([
      request.signal,
      stop.signal,
      ...(context.abortSignal === undefined ? [] : [context.abortSignal]),
    ]);
    return streamResponse(
      dependencies.feed.subscribe({
        afterSequence,
        ...(epoch === null ? {} : { epoch }),
        signal,
      }),
      signal,
      origin,
      release,
      stop,
    );
  };
}

function streamResponse(
  frames: AsyncIterable<MachineChangeFrame>,
  signal: AbortSignal,
  origin: string | null,
  onEnd: (() => void) | undefined,
  stop: AbortController,
): Response {
  const iterator = frames[Symbol.asyncIterator]();
  const encoder = new TextEncoder();
  const abort = () => {
    void iterator.return?.(undefined);
    onEnd?.();
  };
  if (signal.aborted) abort();
  else signal.addEventListener("abort", abort, { once: true });
  const body = new ReadableStream<Uint8Array>({
    // The headers leave with the first bytes, and until they arrive a follower
    // cannot tell a quiet computer from one that does not answer. Every client
    // skips an empty line.
    start(controller) {
      controller.enqueue(encoder.encode("\n"));
    },
    async pull(controller) {
      try {
        if (signal.aborted) {
          onEnd?.();
          controller.close();
          return;
        }
        const next = await iterator.next();
        if (next.done) {
          onEnd?.();
          controller.close();
          return;
        }
        controller.enqueue(
          encoder.encode(`${JSON.stringify(decodeMachineChangeFrame(next.value))}\n`),
        );
      } catch {
        onEnd?.();
        controller.close();
      }
    },
    async cancel() {
      signal.removeEventListener("abort", abort);
      onEnd?.();
      // A reader that leaves while the feed waits for a frame would otherwise
      // leave the subscription held: the generator only returns once woken.
      stop.abort();
      await iterator.return?.(undefined);
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      ...corsHeaders(origin),
      "content-type": "application/x-ndjson",
      "cache-control": "no-store",
    },
  });
}

function failure(
  message: string,
  status: number,
  origin: string | null,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    {
      category:
        status === 401 || status === 403
          ? "unauthorized"
          : status === 503
            ? "unavailable"
            : "invalid",
      message,
    },
    { status, headers: { ...corsHeaders(origin), ...headers } },
  );
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "x-octant-window-capability",
    ...(origin === null ? {} : { "access-control-allow-origin": origin }),
  };
}
