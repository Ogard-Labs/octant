import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeWindowId, type ProjectFailure, type WindowId } from "@octant/contracts";
import type { BindingReceiptStorePort } from "./bindingReceiptStore";
import type { ProjectRootPort } from "./projectRootPort";
import {
  admitDesktopBroker,
  admitsWindow,
  NATIVE_MAIN_HOST_FEATURES,
} from "./desktopBrokerAdmission";
import { authenticateRouteWindowId } from "./principalRouteContext";
import { isLoopbackHostname } from "./shellRoutes";
import {
  isCanonical256BitToken,
  WindowAuthorityError,
  NATIVE_WINDOW_LEASE_MS,
  type DesktopRendererProfile,
  type NativeWindowSource,
  type WindowAuthorityStore,
} from "./windowAuthorityStore";

const DEFAULT_BODY_LIMIT = 1_048_576;

export interface ProjectBindingRouteDependencies {
  readonly desktopBridgeSecret: string | undefined;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly bindingReceiptStore: BindingReceiptStorePort;
  readonly projectRootPort: Pick<ProjectRootPort, "validate">;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
  readonly onWindowRevoked?: (windowId: WindowId) => void;
}

export function createProjectBindingRouteHandler(dependencies: ProjectBindingRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const maxBody = dependencies.maxRequestBodySize ?? DEFAULT_BODY_LIMIT;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const isAuthorityRoute = url.pathname === "/api/desktop/window-authorities";
    const isNativeAuthorityRoute = url.pathname === "/api/desktop/native-window-authorities";
    const isReceiptRoute = url.pathname === "/api/desktop/project-binding-receipts";
    if (!isAuthorityRoute && !isReceiptRoute && !isNativeAuthorityRoute) return undefined;
    if (dependencies.desktopBridgeSecret === undefined) {
      return failure("unavailable", "Desktop Project binding is unavailable.", 503);
    }
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: dependencies.desktopBridgeSecret,
      windowAuthorityStore: dependencies.windowAuthorityStore,
      now: now(),
    });
    // Window registration stays with Stable's bridge secret; a native main may
    // only trade a picked root for a receipt bound to its own window.
    if (
      !isLoopbackHostname(url.hostname) ||
      admission.status !== "admitted" ||
      (admission.kind !== "desktop-bridge" && !isReceiptRoute)
    ) {
      return failure("unauthorized", "Desktop Project binding is unauthorized.", 401);
    }
    if (url.search !== "") {
      return failure("invalid", "Desktop Project binding request is invalid.", 400);
    }
    if (isReceiptRoute && request.method !== "POST") {
      return failure("unsupported", "HTTP method is not supported for this route.", 400);
    }
    if (
      (isAuthorityRoute || isNativeAuthorityRoute) &&
      !["POST", "PUT", "DELETE"].includes(request.method)
    ) {
      return failure("unsupported", "HTTP method is not supported for this route.", 400);
    }
    const decoded = await readJson(request, isReceiptRoute ? maxBody : Math.min(maxBody, 4096));
    if (decoded.kind === "too-large") return failure("invalid", "Request body is too large.", 413);
    if (decoded.kind === "invalid") return failure("invalid", "Request body is invalid.", 400);

    try {
      if (isNativeAuthorityRoute) {
        const body = decodeNativeAuthority(decoded.value, request.method === "POST");
        if (request.method === "DELETE") {
          dependencies.windowAuthorityStore.revokeNative(body);
          return new Response(null, { status: 204 });
        }
        const lease =
          request.method === "POST"
            ? dependencies.windowAuthorityStore.registerNative({
                ...body,
                rendererIdentity: requireRendererIdentity(body.rendererIdentity),
                nativeMainToken: requireRendererIdentity(body.nativeMainToken),
                now: now(),
              })
            : dependencies.windowAuthorityStore.renewNative({ ...body, now: now() });
        return Response.json(
          {
            ...lease,
            leaseMs: NATIVE_WINDOW_LEASE_MS,
            ...(request.method === "POST" ? { hostFeatures: NATIVE_MAIN_HOST_FEATURES } : {}),
          },
          { status: request.method === "POST" ? 201 : 200 },
        );
      }
      if (isAuthorityRoute && request.method === "POST") {
        const body = decodeAuthorityRegistration(decoded.value);
        dependencies.windowAuthorityStore.register({ ...body, now: now() });
        return new Response(null, { status: 204 });
      }
      if (isAuthorityRoute && request.method === "PUT") {
        const body = decodeRendererRotation(decoded.value);
        dependencies.windowAuthorityStore.rotateRenderer({ ...body, now: now() });
        return new Response(null, { status: 204 });
      }
      if (isAuthorityRoute) {
        const body = decodeAuthorityRevocation(decoded.value);
        // Only the desktop's bridge secret reaches this route, so only the
        // desktop can say its app is quitting; a window the host revokes on
        // its own (a lapsed capability) carries no such statement.
        const revoked = dependencies.windowAuthorityStore.revokeDesktop(
          body.windowId,
          body.rendererGeneration,
          {
            requestedBy: "desktop",
            appQuitting: body.desktopQuitAccepted,
          },
        );
        if (revoked) dependencies.onWindowRevoked?.(body.windowId);
        return new Response(null, { status: 204 });
      }
      const body = decodeReceiptRequest(decoded.value);
      if (!admitsWindow(admission, body.windowId)) {
        return failure("unauthorized", "Desktop Project binding is unauthorized.", 401);
      }
      const canonicalBinding = await dependencies.projectRootPort.validate(
        body.projectType,
        body.path,
      );
      const receipt = dependencies.bindingReceiptStore.issue({
        windowId: body.windowId,
        projectType: body.projectType,
        canonicalBinding,
        now: now(),
      });
      return Response.json(receipt, { status: 201 });
    } catch (error) {
      const category = getErrorCategory(error);
      const clockRecovery = error instanceof WindowAuthorityError;
      return failure(
        category,
        safeMessage(category, clockRecovery),
        category === "unavailable" && clockRecovery
          ? 503
          : category === "conflict"
            ? 409
            : isNativeAuthorityRoute && category === "unauthorized"
              ? 401
              : 400,
      );
    }
  };
}

export function authenticateProjectRequest(input: {
  readonly request: Request;
  readonly body: unknown;
  readonly store: WindowAuthorityStore;
  readonly now: number;
}): WindowId {
  const url = new URL(input.request.url);
  if (
    url.searchParams.has("windowId") ||
    (isRecord(input.body) && Object.prototype.hasOwnProperty.call(input.body, "windowId"))
  ) {
    throw new Error("Project requests cannot supply window identity.");
  }
  return authenticateRouteWindowId({
    request: input.request,
    store: input.store,
    now: input.now,
  });
}

async function readJson(
  request: Request,
  maxBytes: number,
): Promise<{ kind: "ok"; value: unknown } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function decodeGeneration(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new Error("invalid");
  return value;
}

function decodeRendererRotation(value: unknown) {
  requireKeys(value, [
    "windowId",
    "expectedGeneration",
    "newCapability",
    "newRendererIdentity",
    "newExpectedOrigin",
    "previewProfile",
  ]);
  if (
    !isCanonical256BitToken(value.newCapability) ||
    !isCanonical256BitToken(value.newRendererIdentity) ||
    (value.newExpectedOrigin !== null && typeof value.newExpectedOrigin !== "string") ||
    typeof value.previewProfile !== "boolean"
  )
    throw new Error("invalid");
  return {
    windowId: decodeWindowId(value.windowId),
    expectedGeneration: decodeGeneration(value.expectedGeneration),
    newCapability: value.newCapability,
    newRendererIdentity: value.newRendererIdentity,
    newExpectedOrigin: value.newExpectedOrigin,
    previewProfile: value.previewProfile,
  };
}

function decodeAuthorityRegistration(value: unknown): {
  windowId: WindowId;
  capability: string;
  rendererIdentity?: string;
  profile?: DesktopRendererProfile;
} {
  requireKeysWithOptional(
    value,
    ["windowId", "capability"],
    ["rendererIdentity", "rendererGeneration", "expectedOrigin", "previewProfile"],
  );
  let profile: DesktopRendererProfile | undefined;
  if ("rendererGeneration" in value || "expectedOrigin" in value || "previewProfile" in value) {
    const rendererGeneration = decodeGeneration(value.rendererGeneration);
    if (
      rendererGeneration === 0 ||
      typeof value.previewProfile !== "boolean" ||
      (value.expectedOrigin !== null && typeof value.expectedOrigin !== "string")
    )
      throw new Error("invalid");
    profile = {
      rendererGeneration,
      expectedOrigin: value.expectedOrigin,
      previewProfile: value.previewProfile,
    };
  }
  if (!isCanonical256BitToken(value.capability)) throw new Error("invalid");
  if (value.rendererIdentity !== undefined && !isCanonical256BitToken(value.rendererIdentity)) {
    throw new Error("invalid");
  }
  return {
    windowId: decodeWindowId(value.windowId),
    capability: value.capability,
    ...(value.rendererIdentity === undefined ? {} : { rendererIdentity: value.rendererIdentity }),
    ...(profile === undefined ? {} : { profile }),
  };
}

/**
 * `desktopQuitAccepted` is optional so a desktop that predates it keeps
 * working, and a desktop that sends it to a host that predates it falls back
 * to the plain body.
 */
function decodeAuthorityRevocation(value: unknown): {
  windowId: WindowId;
  desktopQuitAccepted: boolean;
  rendererGeneration: number;
} {
  if (!isRecord(value)) throw new Error("invalid");
  const { desktopQuitAccepted, rendererGeneration, ...rest } = value;
  requireKeys(rest, ["windowId"]);
  if (desktopQuitAccepted !== undefined && typeof desktopQuitAccepted !== "boolean")
    throw new Error("invalid");
  return {
    windowId: decodeWindowId(rest.windowId),
    desktopQuitAccepted: desktopQuitAccepted === true,
    rendererGeneration: rendererGeneration === undefined ? 0 : decodeGeneration(rendererGeneration),
  };
}

function decodeReceiptRequest(value: unknown): {
  windowId: WindowId;
  projectType: FolderBoundRoute;
  path: string;
} {
  requireKeys(value, ["windowId", "projectType", "path"]);
  if (value.projectType !== THREAD_ROUTE.folder && value.projectType !== THREAD_ROUTE.checkout)
    throw new Error("invalid");
  if (typeof value.path !== "string" || value.path.length === 0) throw new Error("invalid");
  return {
    windowId: decodeWindowId(value.windowId),
    projectType: value.projectType,
    path: value.path,
  };
}

function requireKeys(
  value: unknown,
  keys: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error("invalid");
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error("invalid");
  }
}

function requireKeysWithOptional(
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isRecord(value)) throw new Error("invalid");
  const allowed = new Set([...required, ...optional]);
  const actual = Object.keys(value);
  if (
    required.some((key) => !Object.prototype.hasOwnProperty.call(value, key)) ||
    actual.some((key) => !allowed.has(key))
  ) {
    throw new Error("invalid");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getErrorCategory(error: unknown): ProjectFailure["category"] {
  if (isRecord(error) && typeof error.category === "string") {
    if (
      ["invalid", "unauthorized", "unsupported", "unavailable", "conflict"].includes(error.category)
    ) {
      return error.category as ProjectFailure["category"];
    }
  }
  return "invalid";
}

function safeMessage(category: ProjectFailure["category"], clockRecovery = false): string {
  return category === "unavailable"
    ? clockRecovery
      ? "Desktop Project binding is unavailable while host time recovery is required."
      : "The selected Project root is unavailable."
    : "Desktop Project binding request is invalid.";
}

function failure(category: ProjectFailure["category"], message: string, status: number): Response {
  return Response.json({ category, message }, { status });
}

function requireRendererIdentity(value: string | undefined): string {
  if (!isCanonical256BitToken(value)) throw new Error("invalid");
  return value;
}

function decodeNativeAuthority(
  value: unknown,
  registering: boolean,
): {
  readonly windowId: WindowId;
  readonly capability: string;
  readonly rendererIdentity?: string;
  readonly nativeMainToken?: string;
  readonly source: NativeWindowSource;
} {
  requireKeys(
    value,
    registering
      ? ["windowId", "capability", "rendererIdentity", "nativeMainToken", "source"]
      : ["windowId", "capability", "source"],
  );
  const source = value.source;
  requireKeys(source, ["kind", "processRegistration", "incarnation", "generation"]);
  if (
    !isCanonical256BitToken(value.capability) ||
    source.kind !== "native-nightly" ||
    !isCanonical256BitToken(source.processRegistration) ||
    typeof source.incarnation !== "string" ||
    !/^[0-9a-f]{64}$/.test(source.incarnation) ||
    typeof source.generation !== "number" ||
    !Number.isSafeInteger(source.generation) ||
    source.generation < 1
  )
    throw new Error("invalid");
  return {
    windowId: decodeWindowId(value.windowId),
    capability: value.capability,
    ...(registering
      ? {
          rendererIdentity: requireRendererIdentity(
            typeof value.rendererIdentity === "string" ? value.rendererIdentity : undefined,
          ),
          nativeMainToken: requireRendererIdentity(
            typeof value.nativeMainToken === "string" ? value.nativeMainToken : undefined,
          ),
        }
      : {}),
    source: {
      kind: "native-nightly",
      processRegistration: source.processRegistration,
      incarnation: source.incarnation,
      generation: source.generation,
    },
  };
}
