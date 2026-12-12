import { Schema } from "effect";
import {
  decodePairedBrowserNativeCommand,
  decodePairedBrowserNativeResult,
  MAX_PAIRED_BROWSER_FRAME_BYTES,
} from "@octant/contracts/paired-browser-control";
import {
  MAX_BROWSER_PAGE_SCRIPT_RESULT_BYTES,
  MAX_BROWSER_PAGE_SCRIPT_SOURCE_BYTES,
  decodeBrowserPageScriptNativeCommand,
  decodeBrowserPageScriptPreparation,
} from "@octant/contracts/browser-page-script";
import {
  decodeBrowserCredentialNativeCommand,
  decodeBrowserCredentialNativeResult,
} from "@octant/contracts/browser-credential-use";
import { decodeHumanBrowserRequest } from "@octant/contracts/browser-presentation";
import {
  MAX_PICK_COMPONENT_DEPTH_SETTING,
  MAX_PICK_COMPONENT_PROPERTY_READS_SETTING,
} from "@octant/contracts/product-feedback";
import type { BrowserComponentReadBudget } from "@octant/host-runtime";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isAbsolute } from "node:path";
import type {
  BrowserContextPolicy,
  BrowserProfileClearScope,
  BrowserRecordingTruncation,
} from "@octant/contracts";
import {
  BROWSER_RESIZE_BOUNDS,
  BrowserActionKind,
  BrowserAuditKind,
  BrowserRecordingFrameRate,
  BrowserColorScheme,
  BrowserDialogAnswer,
  BrowserObservationPart,
  BrowserPageToolCall,
  decodeBrowserWaitFor,
  decodeImportedCookie,
  MAX_BROWSER_HELD_DOWNLOAD_LIMIT,
  MAX_BROWSER_RECORDING_BYTES,
  MAX_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES,
  MAX_BROWSER_UPLOAD_FILE_COUNT_LIMIT,
  decodeStoredBrowserProfile,
  MAX_BROWSER_TABS_PER_CONTEXT,
  MAX_COOKIES_PER_IMPORT_BATCH,
  decodeBrowserContextId,
  decodeBrowserContextPolicy,
  decodePersistentBrowserLeaseBinding,
  PersistentBrowserLeaseId,
} from "@octant/contracts";
import type { BrowserProfileStore } from "./browserProfileStore";
import {
  BrowserNavigationBlockedError,
  BrowserRecordingUnavailableError,
  BrowserTargetStaleError,
  BrowserWaitTimedOutError,
  type BrowserSurfaceAction,
  type ReturnTypeOfBrowserSurfaceHost,
} from "./browserSurfaceHost";

const BODY_LIMIT = 96 * 1_024;
const TOKEN_HEADER = "x-octant-browser-broker-token";
const ROUTES = new Set([
  "/v1/persistent-owner/status",
  "/v1/persistent-owner/configure",
  "/v1/persistent-owner/create",
  "/v1/persistent-owner/release",
  "/v1/persistent-owner/release-context",
  "/v1/contexts/human-presentation",
  "/v1/available",
  "/v1/contexts/create",
  "/v1/contexts/inspect-target",
  "/v1/contexts/describe-point",
  "/v1/contexts/gone",
  "/v1/contexts/person-input",
  "/v1/contexts/paired-control-reclaimed",
  "/v1/contexts/recording-ended",
  "/v1/contexts/act",
  "/v1/contexts/inspect-secret-target",
  "/v1/contexts/type-secret",
  "/v1/contexts/peek",
  "/v1/contexts/credential-fill",
  "/v1/contexts/page-script",
  "/v1/contexts/paired-control",
  "/v1/contexts/download-claim",
  "/v1/contexts/download-discard",
  "/v1/contexts/close",
  "/v1/contexts/close-all",
  "/v1/profiles/list",
  "/v1/profiles/create-account",
  "/v1/profiles/clear",
  "/v1/profiles/clear-passkeys",
  "/v1/extensions/sync",
  "/v1/profiles/import-cookies",
  "/v1/profiles/safari-access",
  "/v1/profiles/import-safari-cookies",
]);
/** A batch of cookies is larger than any other request, and is bounded by count too. */
const IMPORT_BODY_LIMIT = 2 * 1_024 * 1_024;
/** Page-script requests may carry up to 32 KiB of source plus JSON escaping and URL/owner envelope. */
const PAGE_SCRIPT_BODY_LIMIT = 256 * 1_024;
/** Page-script reply envelope bound allowing JSON-escaping overhead on a full 64 KiB result. */
const MAX_PAGE_SCRIPT_REPLY_BYTES = MAX_BROWSER_PAGE_SCRIPT_RESULT_BYTES * 2 + 1_024;

/** What the host reports on its own, kept until the server next asks. */
interface BrokerEvents {
  readonly gone: Set<string>;
  readonly personInput: Set<string>;
  readonly pairedControlReclaimed: Set<string>;
  /** Recordings that stopped on their own, by context, with why. */
  readonly recordingEnded: Map<
    string,
    { readonly reason: BrowserRecordingTruncation; readonly recordingId: string | undefined }
  >;
}

export interface BrowserRuntimeBroker {
  readonly url: string;
  readonly token: string;
  readonly close: () => Promise<void>;
  readonly fetchForTest: (request: Request, peerAddress?: string) => Promise<Response>;
}

export async function startBrowserRuntimeBroker(
  host: ReturnTypeOfBrowserSurfaceHost,
  profiles?: BrowserProfileStore,
  appQuitting: () => boolean = () => false,
): Promise<BrowserRuntimeBroker> {
  await host.persistentOwner?.restart();
  const token = randomBytes(32).toString("base64url");
  const events: BrokerEvents = {
    gone: new Set<string>(),
    personInput: new Set<string>(),
    pairedControlReclaimed: new Set<string>(),
    recordingEnded: new Map(),
  };
  // Once the app is quitting, its windows closing take their pages with them;
  // that is not the Browser runtime being lost, and the host must not record
  // the pages as lost before the window revocation says the app is leaving.
  const removeGoneListener = host.onContextGone((contextId) => {
    if (!appQuitting()) events.gone.add(contextId);
  });
  const removePersonInputListener = host.onPersonInput((contextId) =>
    events.personInput.add(contextId),
  );
  const removePairedReclaimedListener = host.onPairedControlReclaimed((contextId) =>
    events.pairedControlReclaimed.add(contextId),
  );
  const removeRecordingEndedListener = host.onRecordingEnded((contextId, reason, recordingId) =>
    events.recordingEnded.set(contextId, { reason, recordingId }),
  );
  let brokerUrl: string | undefined;
  const server = createServer((incoming, outgoing) => {
    void handleIncoming(incoming, brokerUrl, token, host, events, profiles, outgoing).then(
      async (response) => {
        armSweepIfNeeded();
        if (outgoing.destroyed) return;
        const headers: Record<string, string> = {};
        response.headers.forEach((value, name) => (headers[name] = value));
        outgoing.writeHead(response.status, headers);
        outgoing.end(Buffer.from(await response.arrayBuffer()));
      },
      () => {
        if (outgoing.destroyed) return;
        outgoing.writeHead(500, { "content-type": "application/json" });
        outgoing.end(JSON.stringify({ error: "browser-broker-unavailable" }));
      },
    );
  });
  let closing: Promise<void> | undefined;
  let sweep: ReturnType<typeof setInterval> | undefined;
  const stopSweep = () => {
    if (sweep !== undefined) {
      clearInterval(sweep);
      sweep = undefined;
    }
  };
  const armSweepIfNeeded = () => {
    if (closing !== undefined || sweep !== undefined) return;
    if (host.persistentOwner?.retainsProcess() !== true) return;
    sweep = setInterval(() => {
      const owner = host.persistentOwner;
      if (owner === undefined || !owner.retainsProcess()) {
        stopSweep();
        return;
      }
      void owner.sweep().finally(() => {
        if (!owner.retainsProcess()) stopSweep();
      });
    }, 1000);
    sweep.unref();
  };
  const close = () => {
    closing ??= Promise.resolve().then(async () => {
      const failures: Array<unknown> = [];
      stopSweep();
      for (const unsubscribe of [
        removeGoneListener,
        removePersonInputListener,
        removePairedReclaimedListener,
        removeRecordingEndedListener,
      ]) {
        try {
          unsubscribe();
        } catch (error) {
          failures.push(error);
        }
      }
      try {
        await host.closeAll();
      } catch (error) {
        failures.push(error);
      }
      try {
        await new Promise<void>((resolve, reject) => {
          if (!server.listening) {
            server.closeAllConnections();
            resolve();
            return;
          }
          server.close((error) => (error === undefined ? resolve() : reject(error)));
          server.closeAllConnections();
        });
      } catch (error) {
        failures.push(error);
      }
      if (failures.length > 0)
        throw new AggregateError(failures, "Octant Browser runtime broker cleanup failed.");
    });
    return closing;
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    if (address === null || typeof address === "string")
      throw new Error("Octant Browser runtime broker is unavailable.");
    brokerUrl = `http://127.0.0.1:${address.port}/`;
    armSweepIfNeeded();
  } catch (error) {
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError(
        [error, cleanup],
        "Octant Browser runtime broker startup and cleanup failed.",
      );
    }
    throw error;
  }
  return Object.freeze({
    url: brokerUrl,
    token,
    close,
    fetchForTest: async (request: Request, peerAddress = "127.0.0.1") => {
      const response = await handleBrokerRequest(
        request,
        peerAddress,
        token,
        host,
        events,
        profiles,
      );
      armSweepIfNeeded();
      return response;
    },
  });
}

async function handleIncoming(
  incoming: IncomingMessage,
  brokerUrl: string | undefined,
  token: string,
  host: ReturnTypeOfBrowserSurfaceHost,
  events: BrokerEvents,
  profiles: BrowserProfileStore | undefined,
  outgoing: ServerResponse,
): Promise<Response> {
  if (brokerUrl === undefined) return failure("unavailable", 503);
  const abort = new AbortController();
  const cancelled = () => abort.abort(new Error("Browser broker request was cancelled."));
  // A complete POST can disconnect while its response is pending without IncomingMessage.aborted.
  const responseClosed = () => {
    if (!outgoing.writableFinished) cancelled();
  };
  incoming.once("aborted", cancelled);
  outgoing.once("close", responseClosed);
  try {
    const bytes = await readBody(incoming, bodyLimitFor(incoming.url));
    if (bytes === undefined) return failure("too-large", 413);
    const headers = new Headers();
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (Array.isArray(value)) value.forEach((item) => headers.append(name, item));
      else if (value !== undefined) headers.set(name, value);
    }
    const request = new Request(new URL(incoming.url ?? "/", brokerUrl), {
      method: incoming.method ?? "POST",
      headers,
      ...(incoming.method === "GET" || incoming.method === "HEAD"
        ? {}
        : { body: Buffer.from(bytes) }),
    });
    return await handleBrokerRequest(
      request,
      incoming.socket.remoteAddress ?? "",
      token,
      host,
      events,
      profiles,
      abort.signal,
    );
  } finally {
    incoming.removeListener("aborted", cancelled);
    outgoing.removeListener("close", responseClosed);
  }
}

async function handleBrokerRequest(
  request: Request,
  peerAddress: string,
  token: string,
  host: ReturnTypeOfBrowserSurfaceHost,
  events: BrokerEvents,
  profiles: BrowserProfileStore | undefined,
  signal?: AbortSignal,
): Promise<Response> {
  const url = new URL(request.url);
  if (!isAuthorized(peerAddress, request.headers, token)) return failure("unauthorized", 401);
  if (!ROUTES.has(url.pathname)) return failure("not-found", 404);
  if (request.method !== "POST" || url.search !== "") return failure("invalid-request", 400);
  if (url.pathname === "/v1/available") return Response.json({ available: host.available() });
  if (url.pathname === "/v1/contexts/gone") {
    const contextIds = [...events.gone];
    events.gone.clear();
    return Response.json({ contextIds });
  }
  // The pages the person typed or clicked in since the last ask, once each.
  if (url.pathname === "/v1/contexts/person-input") {
    const contextIds = [...events.personInput];
    events.personInput.clear();
    return Response.json({ contextIds });
  }
  if (url.pathname === "/v1/contexts/paired-control-reclaimed") {
    const contextIds = [...events.pairedControlReclaimed];
    events.pairedControlReclaimed.clear();
    return Response.json({ contextIds });
  }
  // The recordings that stopped on their own since the last ask, once each.
  if (url.pathname === "/v1/contexts/recording-ended") {
    const ended = [...events.recordingEnded].map(([contextId, { reason, recordingId }]) => ({
      contextId,
      reason,
      ...(recordingId === undefined ? {} : { recordingId }),
    }));
    events.recordingEnded.clear();
    return Response.json({ ended });
  }
  const body = await jsonBody(request);
  if (body === undefined) return failure("invalid-request", 400);
  try {
    if (url.pathname.startsWith("/v1/persistent-owner/")) {
      const owner = host.persistentOwner;
      if (owner === undefined) return Response.json({ status: "unavailable" });
      if (url.pathname === "/v1/persistent-owner/status") {
        if (Object.keys(body).length !== 0) return failure("invalid-request", 400);
        return Response.json(owner.status());
      }
      if (url.pathname === "/v1/persistent-owner/configure") {
        if (Object.keys(body).length !== 1 || typeof body.enabled !== "boolean")
          return failure("invalid-request", 400);
        return Response.json(await owner.configure(body.enabled));
      }
      if (url.pathname === "/v1/persistent-owner/release") {
        if (Object.keys(body).length !== 1) return failure("invalid-request", 400);
        return Response.json({
          status: await owner.release(
            Schema.decodeUnknownSync(PersistentBrowserLeaseId)(body.leaseId),
          ),
        });
      }
      if (url.pathname === "/v1/persistent-owner/release-context") {
        if (Object.keys(body).length !== 2 || !isUuid(body.contextId))
          return failure("invalid-request", 400);
        return Response.json({
          status: await owner.releaseContext(
            body.contextId,
            decodePersistentBrowserLeaseBinding(body.binding),
          ),
        });
      }
      if (url.pathname === "/v1/persistent-owner/create") {
        if (Object.keys(body).length !== 3 || !isPolicy(body.policy))
          return failure("invalid-request", 400);
        return Response.json(
          await owner.createContext(
            decodeBrowserContextId(body.contextId),
            decodeBrowserContextPolicy(body.policy),
            signal ?? request.signal,
            decodePersistentBrowserLeaseBinding(body.binding),
          ),
        );
      }
    }
    if (url.pathname === "/v1/contexts/human-presentation") {
      if (
        !isUuid(body.windowId) ||
        Object.keys(body).some((key) => key !== "request" && key !== "windowId") ||
        signal?.aborted
      )
        return failure("invalid-request", 400);
      const command = decodeHumanBrowserRequest(body.request);
      const result = await host.humanPresentation(command, body.windowId, signal);
      return signal?.aborted ? failure("unavailable", 409) : Response.json(result);
    }
    if (url.pathname === "/v1/profiles/create-account") {
      if (profiles?.createAccount === undefined) return failure("profiles-unavailable", 409);
      if (
        typeof body.label !== "string" ||
        body.label.trim().length === 0 ||
        body.label.trim().length > 80 ||
        Object.keys(body).some((key) => key !== "label")
      )
        return failure("invalid-request", 400);
      return Response.json(await profiles.createAccount(body.label));
    }
    if (url.pathname === "/v1/profiles/list") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      if (body.includeSizes !== undefined && typeof body.includeSizes !== "boolean")
        return failure("invalid-request", 400);
      return Response.json({
        profiles: await (body.includeSizes === undefined
          ? profiles.list()
          : profiles.list(body.includeSizes)),
      });
    }
    if (url.pathname === "/v1/profiles/clear") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      const target = storedProfileOf(body.profile);
      if (target === undefined || !isClearScope(body.scope)) {
        return failure("invalid-request", 400);
      }
      await profiles.clear(target, body.scope);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/v1/profiles/clear-passkeys") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      const target = storedProfileOf(body.profile);
      if (target === undefined || Object.keys(body).some((key) => key !== "profile")) {
        return failure("invalid-request", 400);
      }
      return Response.json(await profiles.clearPasskeys(target));
    }
    if (url.pathname === "/v1/extensions/sync") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      const target = storedProfileOf(body.profile);
      const wanted = enabledExtensionsOf(body.extensions);
      if (target === undefined || wanted === undefined) return failure("invalid-request", 400);
      await profiles.syncExtensions(target, wanted);
      return Response.json({ ok: true });
    }
    if (url.pathname === "/v1/profiles/import-cookies") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      const target = storedProfileOf(body.profile);
      const cookies = importedCookiesOf(body.cookies);
      if (target === undefined || cookies === undefined) return failure("invalid-request", 400);
      return Response.json(await profiles.importCookies(target, cookies));
    }
    if (url.pathname === "/v1/profiles/safari-access") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      if (Object.keys(body).length > 0) return failure("invalid-request", 400);
      return Response.json({ status: await profiles.safariCookieAccess() });
    }
    if (url.pathname === "/v1/profiles/import-safari-cookies") {
      if (profiles === undefined) return failure("profiles-unavailable", 409);
      if (Object.keys(body).some((key) => key !== "profile" && key !== "site")) {
        return failure("invalid-request", 400);
      }
      const target = storedProfileOf(body.profile);
      const site =
        body.site === undefined
          ? undefined
          : typeof body.site === "string" && body.site.trim().length > 0 && body.site.length <= 512
            ? body.site.trim()
            : null;
      if (target === undefined || site === null) return failure("invalid-request", 400);
      return Response.json(await profiles.importSafariCookies(target, site));
    }
    if (url.pathname === "/v1/contexts/paired-control") {
      const command = (() => {
        try {
          return decodePairedBrowserNativeCommand(body);
        } catch {
          return undefined;
        }
      })();
      if (command === undefined) return failure("invalid-request", 400);
      const result = decodePairedBrowserNativeResult(
        await host.pairedControl(command, signal ?? request.signal),
      );
      const json = JSON.stringify(result);
      if (
        Buffer.byteLength(json, "utf8") >
        Math.ceil((MAX_PAIRED_BROWSER_FRAME_BYTES * 4) / 3) + 1024
      )
        return Response.json({ status: "refused" }, { headers: { "cache-control": "no-store" } });
      return new Response(json, {
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }
    if (url.pathname === "/v1/contexts/page-script") {
      const command = (() => {
        try {
          return decodeBrowserPageScriptNativeCommand(body);
        } catch {
          return undefined;
        }
      })();
      if (
        command === undefined ||
        (command.operation === "prepare" &&
          Buffer.byteLength(command.source, "utf8") > MAX_BROWSER_PAGE_SCRIPT_SOURCE_BYTES)
      )
        return failure("invalid-request", 400);
      const result = decodeBrowserPageScriptPreparation(
        await host.runPageScript(command, signal ?? request.signal),
      );
      const json = JSON.stringify(result);
      if (Buffer.byteLength(json, "utf8") > MAX_PAGE_SCRIPT_REPLY_BYTES)
        return Response.json({
          status: "truncated",
          effect: result.status === "prepared" ? "none" : result.effect,
        });
      return new Response(json, { headers: { "content-type": "application/json" } });
    }
    if (url.pathname === "/v1/contexts/credential-fill") {
      const command = (() => {
        try {
          return decodeBrowserCredentialNativeCommand(body);
        } catch {
          return undefined;
        }
      })();
      if (command === undefined) return failure("invalid-request", 400);
      if (command.kind === "prepare")
        return Response.json(
          decodeBrowserCredentialNativeResult(
            await host.prepareCredentialFill(command.contextId, command.owner, command.origin),
          ),
        );
      if (command.kind === "validate")
        return Response.json({
          status: "validated",
          valid: await host.validateCredentialFill(
            command.contextId,
            command.owner,
            command.planId,
          ),
        });
      if (command.kind === "cancel") {
        return Response.json(
          decodeBrowserCredentialNativeResult(
            host.cancelCredentialFill(command.contextId, command.owner, command.planId),
          ),
        );
      }
      if (command.kind === "submit")
        return Response.json(
          decodeBrowserCredentialNativeResult(
            await host.submitCredentialFill(
              command.contextId,
              command.owner,
              command.planId,
              command.expiresAt,
            ),
          ),
        );
      return failure("invalid-request", 400);
    }
    if (url.pathname === "/v1/contexts/create") {
      if (!isUuid(body.contextId) || !isOwner(body.owner) || !isPolicy(body.policy)) {
        return failure("invalid-request", 400);
      }
      await host.createContext({
        contextId: body.contextId,
        owner: body.owner,
        policy: body.policy as BrowserContextPolicy,
      });
      return Response.json({ ok: true });
    }
    if (url.pathname === "/v1/contexts/inspect-target") {
      if (!isUuid(body.contextId) || typeof body.selector !== "string") {
        return failure("invalid-request", 400);
      }
      return Response.json(await host.inspectTarget(body.contextId, body.selector));
    }
    if (url.pathname === "/v1/contexts/describe-point") {
      // Only the element picker's read asks for markup, and only it may carry a
      // component read budget or skip the sign-in check outside Strict.
      const pickKeys = ["markup", "componentRead", "readsSignInPages"].filter((key) => key in body);
      if (
        Object.keys(body).length !== 3 + pickKeys.length ||
        ("markup" in body && body.markup !== true) ||
        ("componentRead" in body &&
          (body.markup !== true || !isComponentRead(body.componentRead))) ||
        ("readsSignInPages" in body && (body.markup !== true || body.readsSignInPages !== true)) ||
        !isUuid(body.contextId) ||
        !isUuid(body.selectionId) ||
        !isViewportPoint(body.point) ||
        Object.keys(body.point).length !== 2
      ) {
        return failure("invalid-request", 400);
      }
      return Response.json(
        await host.describePoint(
          body.contextId,
          body.point,
          signal ?? request.signal,
          body.selectionId,
          body.markup === true,
          body.markup === true
            ? {
                ...(isComponentRead(body.componentRead)
                  ? { componentRead: body.componentRead }
                  : {}),
                ...(body.readsSignInPages === true ? { readsSignInPages: true } : {}),
              }
            : undefined,
        ),
      );
    }
    if (url.pathname === "/v1/contexts/peek") {
      if (!isUuid(body.contextId)) return failure("invalid-request", 400);
      return Response.json(await host.peek(body.contextId));
    }
    if (url.pathname === "/v1/contexts/act") {
      if (!isUuid(body.contextId) || !isBrowserAction(body.request)) {
        return failure("invalid-request", 400);
      }
      return Response.json(
        signal === undefined
          ? await host.act(body.contextId, body.request)
          : await host.act(body.contextId, body.request, signal),
      );
    }
    if (url.pathname === "/v1/contexts/inspect-secret-target") {
      if (!isUuid(body.contextId) || !isBrowserSecretTargetCheckRequest(body.request)) {
        return failure("invalid-request", 400);
      }
      if (host.typeSecret === undefined) {
        return Response.json({
          status: "refused",
          reason: "unavailable",
          message: "Typing a thread secret is unavailable in this Browser runtime.",
        });
      }
      if (host.inspectSecretTarget === undefined) {
        return Response.json({ status: "ready" });
      }
      return Response.json(
        signal === undefined
          ? await host.inspectSecretTarget(body.contextId, body.request)
          : await host.inspectSecretTarget(body.contextId, body.request, signal),
      );
    }
    if (url.pathname === "/v1/contexts/type-secret") {
      if (!isUuid(body.contextId) || !isBrowserSecretTypeRequest(body.request)) {
        return failure("invalid-request", 400);
      }
      if (host.typeSecret === undefined) {
        return Response.json({
          status: "refused",
          reason: "unavailable",
          message: "Typing a thread secret is unavailable in this Browser runtime.",
        });
      }
      return Response.json(
        signal === undefined
          ? await host.typeSecret(body.contextId, body.request)
          : await host.typeSecret(body.contextId, body.request, signal),
      );
    }
    if (
      url.pathname === "/v1/contexts/download-claim" ||
      url.pathname === "/v1/contexts/download-discard"
    ) {
      if (!isUuid(body.contextId) || typeof body.downloadId !== "string") {
        return failure("invalid-request", 400);
      }
      if (!/^d[1-9][0-9]{0,5}$/.test(body.downloadId)) return failure("invalid-request", 400);
      if (url.pathname === "/v1/contexts/download-discard") {
        await host.discardDownload(body.contextId, body.downloadId);
        return Response.json({ ok: true });
      }
      return Response.json({ path: host.claimDownload(body.contextId, body.downloadId) ?? null });
    }
    if (url.pathname === "/v1/contexts/close") {
      if (!isUuid(body.contextId)) return failure("invalid-request", 400);
      await host.closeContext(body.contextId);
      return Response.json({ ok: true });
    }
    await host.closeAll();
    return Response.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message.includes("not a native Project window")) {
      return failure("owner-unavailable", 409);
    }
    if (error instanceof BrowserWaitTimedOutError) {
      return Response.json(
        { error: "wait-timed-out", message: error.message.slice(0, 1024) },
        { status: 422 },
      );
    }
    if (error instanceof BrowserTargetStaleError) {
      return Response.json({ error: "target-stale" }, { status: 422 });
    }
    if (error instanceof BrowserNavigationBlockedError) {
      return Response.json({ error: "navigation-blocked", url: error.url }, { status: 422 });
    }
    if (error instanceof BrowserRecordingUnavailableError) {
      return Response.json({ error: "recording-unavailable" }, { status: 422 });
    }
    return failure("browser-operation-failed", 503);
  }
}

function isAuthorized(peerAddress: string, headers: Headers, token: string): boolean {
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(peerAddress);
  const expected = createHash("sha256").update(token).digest();
  const actual = createHash("sha256")
    .update(headers.get(TOKEN_HEADER) ?? "")
    .digest();
  return loopback && !headers.has("origin") && timingSafeEqual(expected, actual);
}

async function jsonBody(request: Request): Promise<Record<string, unknown> | undefined> {
  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > bodyLimitFor(new URL(request.url).pathname)) return undefined;
    const parsed: unknown = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function bodyLimitFor(path: string | undefined): number {
  const pathname = path?.split("?")[0];
  if (pathname === "/v1/profiles/import-cookies") return IMPORT_BODY_LIMIT;
  if (pathname === "/v1/contexts/page-script") return PAGE_SCRIPT_BODY_LIMIT;
  return BODY_LIMIT;
}

function readBody(incoming: IncomingMessage, limit: number): Promise<Uint8Array | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    incoming.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size <= limit) chunks.push(chunk);
    });
    incoming.once("end", () => resolve(size <= limit ? Buffer.concat(chunks) : undefined));
    incoming.once("error", reject);
  });
}

function isPolicy(value: unknown): boolean {
  return (
    isRecord(value) &&
    value.profileMode === "isolated" &&
    (value.profile === undefined || storedOrPrivateProfile(value.profile)) &&
    Array.isArray(value.allowedOrigins) &&
    value.allowedOrigins.every((origin) => typeof origin === "string") &&
    value.credentialFieldProtection === true &&
    Number.isInteger(value.maxConcurrentTabs) &&
    (value.maxConcurrentTabs as number) >= 1 &&
    (value.maxConcurrentTabs as number) <= MAX_BROWSER_TABS_PER_CONTEXT &&
    typeof value.sessionTimeoutMs === "number"
  );
}

function storedOrPrivateProfile(value: unknown): boolean {
  if (isRecord(value) && value.kind === "private" && Object.keys(value).length === 1) return true;
  return storedProfileOf(value) !== undefined;
}

/** The folders to load, each an absolute path under a folder the host named by id. */
function enabledExtensionsOf(value: unknown) {
  if (!Array.isArray(value) || value.length > 64) return undefined;
  const wanted: Array<{ id: string; path: string; contentHash: string }> = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      !/^[0-9a-f]{32}$/.test(entry.id) ||
      typeof entry.path !== "string" ||
      !isAbsolute(entry.path) ||
      entry.path.includes("\0") ||
      typeof entry.contentHash !== "string" ||
      !/^[0-9a-f]{64}$/.test(entry.contentHash)
    ) {
      return undefined;
    }
    wanted.push({ id: entry.id, path: entry.path, contentHash: entry.contentHash });
  }
  return wanted;
}

function importedCookiesOf(value: unknown) {
  if (!Array.isArray(value) || value.length > MAX_COOKIES_PER_IMPORT_BATCH) return undefined;
  try {
    return value.map((cookie: unknown) => decodeImportedCookie(cookie));
  } catch {
    return undefined;
  }
}

function storedProfileOf(value: unknown) {
  try {
    return decodeStoredBrowserProfile(value);
  } catch {
    return undefined;
  }
}

function isClearScope(value: unknown): value is BrowserProfileClearScope {
  return value === "cookies" || value === "all";
}

function isOwner(value: unknown): value is { windowId: string; threadId: string } {
  return isRecord(value) && typeof value.windowId === "string" && isUuid(value.threadId);
}

function isHttpOriginString(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.origin === value;
  } catch {
    return false;
  }
}

function isSecretTargetExpected(
  value: unknown,
): value is { readonly role: string; readonly name: string; readonly url: string } {
  if (!isRecord(value)) return false;
  const expectedKeys = new Set(["role", "name", "url"]);
  if (Object.keys(value).some((key) => !expectedKeys.has(key))) return false;
  return (
    typeof value.role === "string" &&
    value.role.length <= 128 &&
    typeof value.name === "string" &&
    value.name.length <= 1024 &&
    typeof value.url === "string" &&
    value.url.length <= 4096
  );
}

function isBrowserSecretTargetCheckRequest(value: unknown): value is {
  readonly target: string;
  readonly expected?: { readonly role: string; readonly name: string; readonly url: string };
  readonly expectedOrigin?: string;
  readonly requireCredentialField?: boolean;
} {
  if (!isRecord(value)) return false;
  const allowedKeys = new Set(["target", "expected", "expectedOrigin", "requireCredentialField"]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;
  if (
    typeof value.target !== "string" ||
    value.target.trim().length === 0 ||
    value.target.length > 4096
  ) {
    return false;
  }
  if (value.expected !== undefined && !isSecretTargetExpected(value.expected)) return false;
  if (value.expectedOrigin !== undefined && !isHttpOriginString(value.expectedOrigin)) return false;
  if (
    value.requireCredentialField !== undefined &&
    typeof value.requireCredentialField !== "boolean"
  ) {
    return false;
  }
  return true;
}

function isBrowserSecretTypeRequest(value: unknown): value is {
  readonly target: string;
  readonly value: string;
  readonly clear?: boolean;
  readonly expected?: { readonly role: string; readonly name: string; readonly url: string };
  readonly expectedOrigin?: string;
  readonly requireCredentialField?: boolean;
} {
  if (!isRecord(value)) return false;
  const allowedKeys = new Set([
    "target",
    "value",
    "clear",
    "expected",
    "expectedOrigin",
    "requireCredentialField",
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;
  if (
    typeof value.target !== "string" ||
    value.target.trim().length === 0 ||
    value.target.length > 4096
  ) {
    return false;
  }
  if (typeof value.value !== "string" || value.value.length === 0 || value.value.length > 4096) {
    return false;
  }
  if (value.clear !== undefined && typeof value.clear !== "boolean") return false;
  if (value.expected !== undefined && !isSecretTargetExpected(value.expected)) return false;
  if (value.expectedOrigin !== undefined && !isHttpOriginString(value.expectedOrigin)) return false;
  if (
    value.requireCredentialField !== undefined &&
    typeof value.requireCredentialField !== "boolean"
  ) {
    return false;
  }
  return true;
}

function isBrowserAction(value: unknown): value is BrowserSurfaceAction {
  if (!isRecord(value)) return false;
  const allowedKeys = new Set([
    "kind",
    "target",
    "value",
    "point",
    "deltaX",
    "deltaY",
    "expected",
    "include",
    "destination",
    "destinationExpected",
    "files",
    "tabId",
    "waitFor",
    "viewport",
    "deviceScaleFactor",
    "mobile",
    "touch",
    "colorScheme",
    "diagnosticsSince",
    "diagnosticsWarnings",
    "auditKind",
    "downloads",
    "dialog",
    "downloadLimits",
    "pageTool",
    "startedBy",
    "button",
    "clickCount",
    "pixelPoint",
    "clear",
    "values",
    "recording",
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;
  if (!(BrowserActionKind.literals as ReadonlyArray<unknown>).includes(value.kind)) return false;
  return (
    (value.target === undefined ||
      (typeof value.target === "string" && value.target.length <= 4096)) &&
    (value.value === undefined ||
      (typeof value.value === "string" && value.value.length <= 65_536)) &&
    (value.button === undefined ||
      value.button === "left" ||
      value.button === "right" ||
      value.button === "middle") &&
    (value.clickCount === undefined ||
      (Number.isInteger(value.clickCount) &&
        (value.clickCount as number) >= 1 &&
        (value.clickCount as number) <= 3)) &&
    (value.pixelPoint === undefined || isPixelPoint(value.pixelPoint)) &&
    (value.clear === undefined || typeof value.clear === "boolean") &&
    (value.values === undefined ||
      (Array.isArray(value.values) &&
        value.values.length >= 1 &&
        value.values.length <= 64 &&
        value.values.every(
          (entry) => typeof entry === "string" && entry.length >= 1 && entry.length <= 1024,
        ))) &&
    (value.point === undefined || isViewportPoint(value.point)) &&
    (value.deltaX === undefined || isBoundedDelta(value.deltaX)) &&
    (value.deltaY === undefined || isBoundedDelta(value.deltaY)) &&
    (value.expected === undefined || isExpectedElement(value.expected)) &&
    (value.destination === undefined ||
      (typeof value.destination === "string" && value.destination.length <= 4096)) &&
    (value.destinationExpected === undefined || isExpectedElement(value.destinationExpected)) &&
    (value.files === undefined ||
      (Array.isArray(value.files) &&
        value.files.length >= 1 &&
        value.files.length <= MAX_BROWSER_UPLOAD_FILE_COUNT_LIMIT &&
        value.files.every(
          (file) => typeof file === "string" && file.length <= 4096 && isAbsolute(file),
        ))) &&
    (value.downloads === undefined || value.downloads === "hold") &&
    // Only a recording's start says how it records.
    (value.recording === undefined ||
      (value.kind === "record-start" && isRecordingSettings(value.recording))) &&
    // Only a navigation is ever the person's own; see `BrowserSurfaceAction`.
    (value.startedBy === undefined ||
      (value.startedBy === "person" && value.kind === "navigate")) &&
    (value.dialog === undefined || Schema.is(BrowserDialogAnswer)(value.dialog)) &&
    (value.pageTool === undefined || Schema.is(BrowserPageToolCall)(value.pageTool)) &&
    (value.downloadLimits === undefined || isDownloadLimits(value.downloadLimits)) &&
    (value.waitFor === undefined || isWaitFor(value.waitFor)) &&
    (value.diagnosticsSince === undefined ||
      (Number.isSafeInteger(value.diagnosticsSince) && (value.diagnosticsSince as number) >= 0)) &&
    (value.diagnosticsWarnings === undefined || typeof value.diagnosticsWarnings === "boolean") &&
    (value.auditKind === undefined ||
      (BrowserAuditKind.literals as ReadonlyArray<unknown>).includes(value.auditKind)) &&
    (value.viewport === undefined || isViewportSize(value.viewport)) &&
    (value.deviceScaleFactor === undefined ||
      (typeof value.deviceScaleFactor === "number" &&
        value.deviceScaleFactor > 0 &&
        value.deviceScaleFactor <= 4)) &&
    (value.mobile === undefined || typeof value.mobile === "boolean") &&
    // A pixel ratio or mobile flag belongs to a device size, never alone.
    ((value.deviceScaleFactor === undefined && value.mobile === undefined) ||
      value.viewport !== undefined) &&
    (value.touch === undefined || typeof value.touch === "boolean") &&
    (value.colorScheme === undefined ||
      (BrowserColorScheme.literals as ReadonlyArray<unknown>).includes(value.colorScheme)) &&
    (value.tabId === undefined ||
      (typeof value.tabId === "string" && /^t[1-9][0-9]{0,3}$/.test(value.tabId))) &&
    (value.include === undefined ||
      (Array.isArray(value.include) &&
        value.include.length <= 3 &&
        value.include.every((part) =>
          (BrowserObservationPart.literals as ReadonlyArray<unknown>).includes(part),
        )))
  );
}

function isWaitFor(value: unknown): boolean {
  try {
    decodeBrowserWaitFor(value);
    return true;
  } catch {
    return false;
  }
}

function isViewportSize(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => key === "width" || key === "height") &&
    Number.isInteger(value.width) &&
    Number.isInteger(value.height) &&
    (value.width as number) >= BROWSER_RESIZE_BOUNDS.minWidth &&
    (value.width as number) <= BROWSER_RESIZE_BOUNDS.maxWidth &&
    (value.height as number) >= BROWSER_RESIZE_BOUNDS.minHeight &&
    (value.height as number) <= BROWSER_RESIZE_BOUNDS.maxHeight
  );
}

function isExpectedElement(value: unknown): value is { role: string; name: string; url: string } {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => key === "role" || key === "name" || key === "url") &&
    typeof value.url === "string" &&
    value.url.length <= 4096 &&
    typeof value.role === "string" &&
    value.role.length <= 64 &&
    typeof value.name === "string" &&
    value.name.length <= 512
  );
}

function isPixelPoint(value: unknown): value is { readonly x: number; readonly y: number } {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => key === "x" || key === "y") &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    value.x >= 0 &&
    value.x <= 8192 &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    value.y >= 0 &&
    value.y <= 8192
  );
}

function isComponentRead(value: unknown): value is BrowserComponentReadBudget {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    Number.isInteger(value.propertyReads) &&
    typeof value.propertyReads === "number" &&
    value.propertyReads >= 1 &&
    value.propertyReads <= MAX_PICK_COMPONENT_PROPERTY_READS_SETTING &&
    Number.isInteger(value.depth) &&
    typeof value.depth === "number" &&
    value.depth >= 1 &&
    value.depth <= MAX_PICK_COMPONENT_DEPTH_SETTING
  );
}

function isViewportPoint(value: unknown): value is { readonly x: number; readonly y: number } {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => key === "x" || key === "y") &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    value.x >= 0 &&
    value.x <= 1 &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    value.y >= 0 &&
    value.y <= 1
  );
}

function isBoundedDelta(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= -2000 && value <= 2000;
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(error: string, status: number): Response {
  return Response.json({ error }, { status });
}

/**
 * A recording's frame rate, whether it checks each frame, and its size limit,
 * as the server sends them; the limit stays inside what any reader admits.
 */
const RECORDING_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

function isRecordingSettings(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).every(
      (key) => key === "frameRate" || key === "checksFrames" || key === "maxBytes" || key === "id",
    ) &&
    (value.id === undefined ||
      (typeof value.id === "string" && RECORDING_ID_PATTERN.test(value.id))) &&
    (BrowserRecordingFrameRate.literals as ReadonlyArray<unknown>).includes(value.frameRate) &&
    typeof value.checksFrames === "boolean" &&
    (value.maxBytes === undefined ||
      (typeof value.maxBytes === "number" &&
        Number.isSafeInteger(value.maxBytes) &&
        value.maxBytes >= 1 &&
        value.maxBytes <= MAX_BROWSER_RECORDING_BYTES))
  );
}

/** The person's download limits as the server sends them, inside what Settings allows. */
function isDownloadLimits(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { maxFileBytes, maxHeldDownloads, ...rest } = value as Record<string, unknown>;
  return (
    Object.keys(rest).length === 0 &&
    typeof maxFileBytes === "number" &&
    Number.isSafeInteger(maxFileBytes) &&
    maxFileBytes >= 1 &&
    maxFileBytes <= MAX_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES * 1024 * 1024 &&
    typeof maxHeldDownloads === "number" &&
    Number.isSafeInteger(maxHeldDownloads) &&
    maxHeldDownloads >= 1 &&
    maxHeldDownloads <= MAX_BROWSER_HELD_DOWNLOAD_LIMIT
  );
}
