import { AsyncLocalStorage } from "node:async_hooks";
import type { WindowId } from "@octant/contracts";
import {
  CLOUD_DOCUMENT_MAX_BYTES,
  decodeCloudDocumentRequest,
  type CloudDocumentContext,
  type CloudDocumentRequest,
} from "@octant/contracts/cloud-documents";
import { authenticateRoutePrincipal, retainRouteAdmissionCurrent } from "../principalRouteContext";
import { isLocalRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import type { WindowAuthorityStore } from "../windowAuthorityStore";
import { refused, scopeKey } from "./cloudDocumentAuthority";
import type { CloudDocumentScope } from "./cloudDocumentTypes";

type LiveScope = CloudDocumentScope & { readonly plan: boolean };
type Resolve = (windowId: string, context: CloudDocumentContext) => LiveScope | undefined;

// One base64-encoded Office file plus the bounded request envelope.
const bodyLimit = Math.ceil(CLOUD_DOCUMENT_MAX_BYTES / 3) * 4 + 65_536;

async function readCommand(request: Request): Promise<CloudDocumentRequest | undefined> {
  if (Number(request.headers.get("content-length")) > bodyLimit) return undefined;
  const reader = request.body?.getReader();
  if (reader === undefined) throw new Error("Missing body");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > bodyLimit) {
        await reader.cancel().catch(() => undefined);
        return undefined;
      }
      parts.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(parts, size));
  return decodeCloudDocumentRequest(JSON.parse(json));
}

export function createCloudDocumentRoutes(input: {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly allowedRendererHttpOrigin?: string | null;
  readonly admit: (
    windowId: WindowId,
    context: CloudDocumentContext,
    signal: AbortSignal,
  ) => Promise<(() => LiveScope | undefined) | undefined>;
  readonly createService: (resolve: Resolve) => {
    readonly request: (
      windowId: string,
      request: CloudDocumentRequest,
      signal: AbortSignal,
    ) => Promise<unknown>;
  };
}) {
  // A window id can be registered again under a different capability. Every
  // synchronous service check must still belong to the exact admitting request.
  const admissions = new AsyncLocalStorage<{ resolve?: Resolve }>();
  const service = input.createService((id, context) =>
    admissions.getStore()?.resolve?.(id, context),
  );
  const store = input.windowAuthorityStore;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/cloud-documents") return undefined;
    const origin = request.headers.get("origin");
    const allowed =
      isLoopbackHostname(url.hostname) &&
      (origin === null || isLocalRendererOrigin(origin, url, input.allowedRendererHttpOrigin));
    const headers = {
      ...loopbackCorsHeaders(
        allowed ? origin : null,
        "POST, OPTIONS",
        "content-type, x-octant-window-capability",
      ),
      "cache-control": "no-store",
    };
    const refuse = (status: number) => Response.json(refused, { status, headers });
    if (!allowed) return refuse(403);
    if (url.search !== "") return refuse(400);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return refuse(405);

    let caller;
    try {
      caller = authenticateRoutePrincipal({ request, store, now: Date.now() });
    } catch {
      return refuse(401);
    }
    if (caller.principal.kind !== "local-window") return refuse(403);
    const current = retainRouteAdmissionCurrent({ request, store, context: caller, now: Date.now });
    if (!current()) return refuse(403);
    let command;
    try {
      command = await readCommand(request);
    } catch {
      return refuse(400);
    }
    if (command === undefined) return refuse(413);
    if (!current()) return refuse(403);
    const { scopeId: windowId, abortSignal } = caller;
    const signal =
      abortSignal === undefined ? request.signal : AbortSignal.any([request.signal, abortSignal]);
    const admission: { resolve?: Resolve } = {};
    try {
      const check = await input.admit(windowId, command.context, signal);
      if (!check || !current()) return refuse(403);
      const original = check();
      if (!original) return refuse(403);
      const key = scopeKey(original);
      admission.resolve = (id, context) => {
        if (windowId !== id || context !== command.context || !current()) return undefined;
        const live = check();
        return live !== undefined && live.plan === original.plan && scopeKey(live) === key
          ? live
          : undefined;
      };
      const result = await admissions.run(admission, () =>
        service.request(windowId, command, signal),
      );
      if (admission.resolve(windowId, command.context) === undefined) return refuse(403);
      return Response.json(result, { headers });
    } catch {
      // Neither decoding failures nor broker or adapter exceptions are wire values.
      return refuse(500);
    } finally {
      delete admission.resolve;
    }
  };
}
