import { randomBytes } from "node:crypto";
import { linkSync, lstatSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import { decodeSupportBundleExportRequest, type SupportBundleSaveOutcome } from "@octant/contracts";
import { authorizeDiagnosticsExportActor, buildSupportBundleZip } from "@octant/domain";
import { admitDesktopBroker } from "./desktopBrokerAdmission";
import { diagnosticsExportCaller, isAllowedOrigin } from "./diagnosticsExportRoutes";
import { authenticateRoutePrincipal } from "./principalRouteContext";
import { isLoopbackHostname } from "./shellRoutes";
import {
  exportSupportBundle,
  previewSupportBundle,
  previewDiagnosticTriage,
  type StageSupportBundleDelivery,
  type SupportBundleSources,
} from "./supportBundleService";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

/**
 * The support bundle's routes: a read of what a bundle would hold and the
 * export that hands the files to the caller, both in the authenticated product
 * dispatch and the remote forward list, and the desktop app's save, where the
 * host writes the file at the path the native dialog chose. A local window and
 * a device the host's own person paired take a bundle (maintainer decision,
 * 2026-11-12); a restricted or hub-introduced device and an agent grant are
 * refused. The save stays on the loopback administration chain beside host
 * control: it needs the desktop secret, refuses any browser origin, and writes
 * to a path on this computer, so no device reaches it.
 */

// A separate read lets old hosts refuse it before they inspect the store or logs.
const TRIAGE_PATH = "/api/diagnostics/triage";
const PREVIEW_PATH = "/api/diagnostics/bundle/preview";
const EXPORT_PATH = "/api/diagnostics/bundle";
const SAVE_PATH = "/api/diagnostics/bundle/save";
const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const BODY_LIMIT = 1_024;

export interface SupportBundleRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly sources: () => SupportBundleSources;
  /**
   * Authenticates the desktop main process when it hands over the path the
   * person chose in the native save dialog. Absent, that route answers 401.
   */
  readonly desktopBridgeSecret?: string;
  readonly now?: () => number;
}

function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "access-control-allow-origin": origin ?? "",
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...corsHeaders(origin),
    },
  });
}

/**
 * Writes the zip beside its destination first and moves it into place on
 * commit. A new-file-only delivery links instead of renaming, so it fails
 * rather than replacing a file that appeared at that path in the meantime.
 */
function stageZipAt(
  path: string,
  modifiedAt: Date,
  delivery: "replace" | "new-file-only",
): StageSupportBundleDelivery {
  return (files) => {
    const staged = `${path}.octant-${randomBytes(6).toString("hex")}.tmp`;
    try {
      writeFileSync(staged, buildSupportBundleZip(files, modifiedAt), { mode: 0o600, flag: "wx" });
    } catch (error) {
      rmSync(staged, { force: true });
      throw error;
    }
    return {
      commit: () => {
        if (delivery === "replace") {
          renameSync(staged, path);
          return;
        }
        linkSync(staged, path);
        rmSync(staged, { force: true });
      },
      abort: () => rmSync(staged, { force: true }),
    };
  };
}

function pathExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The desktop app's save route, on the loopback administration chain only.
 */
export function createSupportBundleSaveRouteHandler(dependencies: SupportBundleRouteDependencies) {
  const now = dependencies.now ?? Date.now;

  // The desktop main process, not the renderer, names the path: it comes from
  // the native save dialog, and the renderer only ever learns the file name.
  async function saveToChosenPath(request: Request, url: URL): Promise<Response> {
    const secret = dependencies.desktopBridgeSecret;
    if (!isLoopbackHostname(url.hostname)) {
      return json({ error: "Support bundle requests must use loopback." }, 400, null);
    }
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: secret,
      windowAuthorityStore: dependencies.windowAuthorityStore,
      now: now(),
    });
    if (request.method !== "POST" || secret === undefined || admission.status !== "admitted") {
      return json({ error: "Support bundle save is unauthorized." }, 401, null);
    }
    // Stable's save dialog confirms a replacement itself. A native main's path
    // names no window and no dialog the host can see, so it only creates.
    const delivery = admission.kind === "native-main" ? "new-file-only" : "replace";
    let absolutePath: string;
    try {
      const text = await request.text();
      if (text.length > 8_192) return json({ error: "Request body is too large." }, 413, null);
      const value: unknown = JSON.parse(text);
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        Object.keys(value).join(",") !== "absolutePath" ||
        typeof (value as { absolutePath?: unknown }).absolutePath !== "string"
      ) {
        throw new Error("invalid");
      }
      absolutePath = (value as { absolutePath: string }).absolutePath;
      if (!isAbsolute(absolutePath) || absolutePath.endsWith("/") || absolutePath.includes("\0")) {
        throw new Error("invalid");
      }
    } catch {
      return json({ error: "Support bundle save request is invalid." }, 400, null);
    }
    if (delivery === "new-file-only" && pathExists(absolutePath)) {
      return json({ error: "A file already exists there. Nothing was saved." }, 409, null);
    }
    try {
      const outcome = await exportSupportBundle(
        { destinationCategory: "chosen-by-person" },
        dependencies.sources(),
        stageZipAt(absolutePath, new Date(now()), delivery),
      );
      const answer: SupportBundleSaveOutcome =
        outcome.kind === "exported"
          ? { kind: "saved", fileName: basename(absolutePath), receipt: outcome.receipt }
          : outcome;
      return json(answer, answer.kind === "saved" ? 200 : 422, null);
    } catch {
      return json({ error: "The support bundle could not be saved." }, 500, null);
    }
  }

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    return url.pathname === SAVE_PATH ? saveToChosenPath(request, url) : undefined;
  };
}

/**
 * The preview and export routes, admitted to a local window and a device the
 * host's own person paired.
 */
export function createSupportBundleRouteHandler(dependencies: SupportBundleRouteDependencies) {
  const now = dependencies.now ?? Date.now;

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const isTriage = url.pathname === TRIAGE_PATH;
    const isPreview = isTriage || url.pathname === PREVIEW_PATH;
    if (!isPreview && url.pathname !== EXPORT_PATH) return undefined;

    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname)) {
      return json({ error: "Support bundle requests must use loopback." }, 400, null);
    }
    if (origin !== null && !isAllowedOrigin(origin)) {
      return json({ error: "Renderer origin is not allowed." }, 400, null);
    }
    // A 204 carries no body: passing even "null" as one makes the runtime refuse it.
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== (isPreview ? "GET" : "POST")) {
      return json({ error: "Method not allowed." }, 405, origin);
    }

    let caller: ReturnType<typeof diagnosticsExportCaller>;
    try {
      caller = diagnosticsExportCaller(
        authenticateRoutePrincipal({
          request,
          store: dependencies.windowAuthorityStore,
          now: now(),
        }),
      );
    } catch (error) {
      return error instanceof WindowAuthorityError
        ? json({ error: "Support bundle is unauthorized." }, 401, origin)
        : json({ error: "Support bundle request is invalid." }, 400, origin);
    }
    if (authorizeDiagnosticsExportActor(caller.actorKind).kind === "denied") {
      return json({ error: "Support bundle is unauthorized." }, 403, origin);
    }

    if (isPreview) {
      try {
        if (isTriage) {
          if (caller.actorKind !== "local-window")
            return json({ error: "Troubleshooting needs a local window." }, 403, origin);
          return json(await previewDiagnosticTriage(dependencies.sources()), 200, origin);
        }
        return json(await previewSupportBundle(dependencies.sources()), 200, origin);
      } catch {
        return json({ error: "The support bundle list could not be read." }, 500, origin);
      }
    }

    let exportRequest;
    try {
      const text = await request.text();
      if (text.length > BODY_LIMIT)
        return json({ error: "Request body is too large." }, 413, origin);
      exportRequest = decodeSupportBundleExportRequest(JSON.parse(text));
    } catch {
      return json({ error: "Support bundle request is invalid." }, 400, origin);
    }
    try {
      const outcome = await exportSupportBundle(
        exportRequest,
        dependencies.sources(),
        undefined,
        caller.actor,
        request.signal,
      );
      return json(outcome, outcome.kind === "exported" ? 200 : 422, origin);
    } catch {
      return json({ error: "The support bundle could not be built." }, 500, origin);
    }
  };
}

/**
 * The loopback administration chain's bundle routes: the desktop save first,
 * then the preview and export a window and the `octant diagnostics` command
 * (which registers its own window) take.
 */
export function createLoopbackSupportBundleRouteHandler(
  dependencies: SupportBundleRouteDependencies,
) {
  const save = createSupportBundleSaveRouteHandler(dependencies);
  const bundle = createSupportBundleRouteHandler(dependencies);
  return async (request: Request): Promise<Response | undefined> =>
    (await save(request)) ?? (await bundle(request));
}
