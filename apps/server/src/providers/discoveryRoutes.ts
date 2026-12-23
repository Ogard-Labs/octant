import { access } from "node:fs/promises";
import { isAbsolute } from "node:path";
import {
  decodeDiscoveryCommand,
  decodeDiscoverySnapshot,
  decodeWindowId,
  type DiscoveryCommand,
  type DiscoveryCandidate,
  type EventActor,
  type FirstRunOnboardingStatus,
  type ProviderInstance,
  type ProviderInstanceId,
  type ProviderRegistryCommand,
} from "@octant/contracts";
import { canLocateRuntimeBinary } from "@octant/domain";
import { isLoopbackHostname } from "../shellRoutes";
import { eventActorForPrincipal } from "../principalEventActor";
import { boundPrincipalIsThePerson, readPrincipalRouteContext } from "../principalRouteContext";
import type { LocalPluginImportReceiptStore } from "../extensions/localPluginImportReceiptStore";
import { admitDesktopBroker, admitsWindow } from "../desktopBrokerAdmission";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import { authenticateProjectRequest } from "../projectBindingRoutes";
import type { DiscoveryService } from "./discoveryService";
import { autoRegisterPreferredCandidates } from "./discoveryAutoRegister";
import { locatedBinaryCommand } from "./locatedBinaryCommand";
import { ProviderServiceError } from "./providerService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
const DEFAULT_BODY_LIMIT = 1_048_576;

export interface DiscoveryRouteDependencies {
  readonly discoveryService: DiscoveryService;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly onConnect?: (
    command: Extract<DiscoveryCommand, { kind: "connect" }>,
    windowId: string,
    /** The paired device the provider's record names; absent for a window. */
    actor?: EventActor,
  ) => Promise<{ instanceId: string }>;
  readonly listInstances?: (windowId: string) => Promise<ReadonlyArray<ProviderInstance>>;
  readonly createFromDiscovery?: (
    candidate: DiscoveryCandidate,
    windowId: string,
    options: { readonly enabled: boolean },
    actor?: EventActor,
  ) => Promise<{ instanceId: ProviderInstanceId }>;
  readonly readFirstRunOnboarding?: () =>
    | FirstRunOnboardingStatus
    | Promise<FirstRunOnboardingStatus>;
  /** Authenticates the desktop main process when it trades a picked file for a receipt. */
  readonly desktopBridgeSecret?: string;
  /**
   * The window-bound, single-use receipts for executables picked in the native
   * file picker. The same store shape the local plugin folder picker uses: the
   * path stays on the host and the renderer only ever holds the receipt.
   */
  readonly binaryReceipts?: LocalPluginImportReceiptStore;
  readonly readInstance?: (instanceId: ProviderInstanceId) => ProviderInstance | undefined;
  readonly applyProviderCommand?: (
    windowId: string,
    command: ProviderRegistryCommand,
    actor?: EventActor,
  ) => Promise<unknown>;
  /** Whether a saved binary path still names a file; the filesystem by default. */
  readonly binaryExists?: (binaryPath: string) => Promise<boolean>;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function createDiscoveryRouteHandler(dependencies: DiscoveryRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const bodyLimit = dependencies.maxRequestBodySize ?? DEFAULT_BODY_LIMIT;

  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/providers/discovery")) return undefined;

    const isScan = url.pathname === "/api/providers/discovery/scan";
    const isConnect = url.pathname === "/api/providers/discovery/connect";
    const isLocate = url.pathname === "/api/providers/discovery/locate-binary";
    const isUseScanned = url.pathname === "/api/providers/discovery/use-scanned-binary";
    const isReceipt = url.pathname === "/api/providers/discovery/binary-receipts";
    if (!isScan && !isConnect && !isLocate && !isUseScanned && !isReceipt) return undefined;

    if (!isLoopbackHostname(url.hostname)) {
      return response(
        { category: "unsupported", message: "Discovery requests must use loopback." },
        400,
        null,
      );
    }

    if (isReceipt) return issueBinaryReceipt(request);

    const origin = request.headers.get("origin");
    if (origin !== null && !isAllowedOrigin(origin)) {
      return response(
        { category: "unsupported", message: "Renderer origin is not allowed." },
        400,
        null,
      );
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method !== "POST") {
      return response(
        { category: "unsupported", message: "HTTP method is not supported for discovery." },
        400,
        origin,
      );
    }

    if (url.search !== "") {
      return response(
        { category: "invalid-configuration", message: "Discovery request is invalid." },
        400,
        origin,
      );
    }

    // Authenticate the window or paired session.
    let body: unknown = {};
    if (isConnect || isLocate || isUseScanned) {
      const read = await readJson(request, bodyLimit);
      if (read.kind === "too-large") {
        return response(
          { category: "invalid-configuration", message: "Request body is too large." },
          413,
          origin,
        );
      }
      if (read.kind === "invalid") {
        return response(
          { category: "invalid-configuration", message: "Discovery request body is invalid." },
          400,
          origin,
        );
      }
      body = read.value;
    }

    let windowId: string;
    try {
      windowId = authenticateProjectRequest({
        request,
        body,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return response(
          { category: "unauthorized", message: "Discovery request is unauthorized." },
          401,
          origin,
        );
      }
      return response(
        { category: "invalid-configuration", message: "Discovery request is invalid." },
        400,
        origin,
      );
    }

    // Scanning the host and connecting what the scan found are the host's own
    // person's, at a window or on a device that person paired (maintainer
    // decision, 2026-11-13). The private listener forwards them, so every
    // other device session is refused here as well as at the dispatch.
    if (!boundPrincipalIsThePerson(request))
      return response(
        {
          category: "unauthorized",
          message: "Provider discovery is run only by the host's own person.",
        },
        403,
        origin,
      );
    const principal = readPrincipalRouteContext(request)?.principal;
    // A provider the scan registers or a connect creates is journaled as the
    // device that asked; a window's stays the local person's.
    const deviceActor =
      principal?.kind === "remote-device" ? [eventActorForPrincipal(principal)] : [];
    // Only the host's own window can present a native file-picker receipt.
    if (isLocate && principal?.kind === "remote-device")
      return response(
        {
          category: "unauthorized",
          message: "Locate a runtime's binary from the Octant window on this host.",
        },
        403,
        origin,
      );

    try {
      if (isScan) {
        let snapshot = await dependencies.discoveryService.scan();
        const listInstances = dependencies.listInstances;
        const createFromDiscovery = dependencies.createFromDiscovery;
        const applyProviderCommand = dependencies.applyProviderCommand;
        const binaryExists = dependencies.binaryExists ?? fileExists;
        if (listInstances !== undefined && createFromDiscovery !== undefined) {
          const result = await autoRegisterPreferredCandidates({
            snapshot,
            listInstances: () => listInstances(windowId),
            createFromDiscovery: async (candidate, options) =>
              (await createFromDiscovery(candidate, windowId, options, ...deviceActor)).instanceId,
            // Missing onboarding is fail-closed: never enable from an unwired host.
            firstRunOnboarding: (await dependencies.readFirstRunOnboarding?.()) ?? "completed",
            ...(applyProviderCommand === undefined
              ? {}
              : {
                  movedBinaries: {
                    exists: binaryExists,
                    repoint: async (instance, binaryPath) => {
                      const command = locatedBinaryCommand(instance, binaryPath);
                      if (command !== undefined)
                        await applyProviderCommand(windowId, command, ...deviceActor);
                    },
                  },
                }),
          });
          snapshot = result.snapshot;
        }
        return response(
          { kind: "scan-completed", snapshot: decodeDiscoverySnapshot(snapshot) },
          200,
          origin,
        );
      }

      if (isLocate || isUseScanned)
        return await locateBinary(body, windowId, origin, isUseScanned, ...deviceActor);

      // isConnect
      let command: DiscoveryCommand;
      try {
        command = decodeDiscoveryCommand(body);
      } catch {
        return response(
          { category: "invalid-configuration", message: "Discovery connect command is invalid." },
          400,
          origin,
        );
      }

      if (command.kind !== "connect") {
        return response(
          { category: "invalid-configuration", message: "Expected a connect command." },
          400,
          origin,
        );
      }

      if (dependencies.onConnect === undefined) {
        return response(
          { category: "unsupported", message: "Discovery connect is not available." },
          503,
          origin,
        );
      }

      const known = dependencies.discoveryService.getLastScanCandidates?.() ?? [];
      const match = known.find(
        (candidate) =>
          candidate.driverKind === command.driverKind &&
          candidate.binaryPath === command.binaryPath,
      );
      if (match === undefined) {
        return response(
          {
            category: "unknown-candidate",
            message: "Connect requires a candidate from the latest discovery scan on this host.",
          },
          400,
          origin,
        );
      }

      // Discovery manages one provider per driver family, as auto-registration
      // does: connecting a driver that already has a provider answers with that
      // provider instead of adding a second one, whatever path or address it
      // uses. It does not switch the existing provider on: discovery never
      // toggles an instance someone configured.
      const configured = (await dependencies.listInstances?.(windowId))?.find(
        (instance) => instance.driverKind === match.driverKind,
      );
      if (configured !== undefined) {
        return response({ kind: "candidate-connected", instanceId: configured.id }, 200, origin);
      }
      const result = await dependencies.onConnect(command, windowId, ...deviceActor);
      return response({ kind: "candidate-connected", instanceId: result.instanceId }, 200, origin);
    } catch {
      return response(
        { category: "unavailable", message: "Discovery service is unavailable." },
        503,
        origin,
      );
    }
  };

  /**
   * The desktop main process trades the file the native picker returned for a
   * receipt bound to the window that opened the picker. Only a caller holding
   * the desktop bridge secret, with no renderer origin, reaches this, so a
   * renderer cannot mint a receipt for a path of its own choosing.
   */
  async function issueBinaryReceipt(request: Request): Promise<Response> {
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: dependencies.desktopBridgeSecret,
      windowAuthorityStore: dependencies.windowAuthorityStore,
      now: now(),
    });
    if (
      request.method !== "POST" ||
      dependencies.desktopBridgeSecret === undefined ||
      dependencies.binaryReceipts === undefined ||
      admission.status !== "admitted"
    ) {
      return response(
        { category: "unauthorized", message: "Binary receipt request is unauthorized." },
        401,
        null,
      );
    }
    const read = await readJson(request, bodyLimit);
    if (read.kind === "too-large") {
      return response(
        { category: "invalid-configuration", message: "Request body is too large." },
        413,
        null,
      );
    }
    const value = read.kind === "ok" ? read.value : undefined;
    if (
      !isRecord(value) ||
      Object.keys(value).sort().join(",") !== "absolutePath,windowId" ||
      typeof value.absolutePath !== "string" ||
      !isAbsolute(value.absolutePath)
    ) {
      return response(
        { category: "invalid-configuration", message: "Binary receipt request is invalid." },
        400,
        null,
      );
    }
    if (!admitsWindow(admission, value.windowId)) {
      return response(
        { category: "unauthorized", message: "Binary receipt request is unauthorized." },
        401,
        null,
      );
    }
    try {
      const receipt = dependencies.binaryReceipts.issue({
        windowId: String(decodeWindowId(value.windowId)),
        absolutePath: value.absolutePath,
        now: now(),
      });
      return Response.json(receipt, { status: 201 });
    } catch {
      return response(
        { category: "invalid-configuration", message: "Binary receipt request is invalid." },
        400,
        null,
      );
    }
  }

  async function locateBinary(
    body: unknown,
    windowId: string,
    origin: string | null,
    scannedOnly: boolean,
    actor?: EventActor,
  ): Promise<Response> {
    let command: DiscoveryCommand;
    try {
      command = decodeDiscoveryCommand(body);
    } catch {
      return response(
        { category: "invalid-configuration", message: "Locate binary request is invalid." },
        400,
        origin,
      );
    }
    if (command.kind !== "locate-binary" || (scannedOnly && "receiptId" in command)) {
      return response(
        { category: "invalid-configuration", message: "Locate binary request is invalid." },
        400,
        origin,
      );
    }
    if (
      dependencies.readInstance === undefined ||
      dependencies.applyProviderCommand === undefined
    ) {
      return response(
        { category: "unsupported", message: "Locate binary is not available on this host." },
        503,
        origin,
      );
    }
    // A path reaches this route in one of two ways, and neither lets the
    // renderer name an arbitrary one: a receipt the picker issued to this
    // window (not yet used, not expired), or a path the latest scan found for
    // this runtime's driver kind. Both then take the same check and update.
    let binaryPath: string;
    let instance: ProviderInstance | undefined;
    if ("receiptId" in command) {
      if (dependencies.binaryReceipts === undefined) {
        return response(
          { category: "unsupported", message: "Locate binary is not available on this host." },
          503,
          origin,
        );
      }
      const consumed = dependencies.binaryReceipts.consume({
        receiptId: command.receiptId,
        windowId,
        now: now(),
      });
      if (consumed === undefined) {
        return response(
          {
            category: "unauthorized",
            message: "Choose the binary again; that selection is no longer valid.",
          },
          401,
          origin,
        );
      }
      binaryPath = consumed;
      instance = dependencies.readInstance(command.instanceId);
    } else {
      binaryPath = command.scannedBinaryPath;
      instance = dependencies.readInstance(command.instanceId);
      if (instance !== undefined && !wasFoundByLatestScan(instance, binaryPath)) {
        return response(
          {
            category: "unknown-candidate",
            message: "Use a binary from the latest discovery scan on this host.",
          },
          400,
          origin,
        );
      }
    }
    if (instance === undefined || !canLocateRuntimeBinary(instance.driverKind)) {
      return response(
        { category: "unsupported", message: "This provider does not run a local binary." },
        400,
        origin,
      );
    }
    const checked = await dependencies.discoveryService.checkPickedBinary(
      instance.driverKind,
      binaryPath,
    );
    if (checked.status === "refused") {
      return response({ category: "invalid-configuration", message: checked.message }, 400, origin);
    }
    const providerCommand = locatedBinaryCommand(instance, binaryPath);
    if (providerCommand === undefined) {
      return response(
        { category: "unsupported", message: "This provider does not run a local binary." },
        400,
        origin,
      );
    }
    try {
      await dependencies.applyProviderCommand(windowId, providerCommand, actor);
    } catch (error) {
      if (error instanceof ProviderServiceError) {
        return response(
          { category: "invalid-configuration", message: error.failure.message },
          400,
          origin,
        );
      }
      throw error;
    }
    return response(
      { kind: "binary-located", instanceId: instance.id, version: checked.version },
      200,
      origin,
    );
  }

  /**
   * Whether the latest scan found this path for this runtime's driver kind,
   * under either spelling it records: the launcher path it examined or the
   * canonical target.
   */
  function wasFoundByLatestScan(instance: ProviderInstance, path: string): boolean {
    return (dependencies.discoveryService.getLastScanCandidates?.() ?? []).some(
      (candidate) =>
        candidate.driverKind === instance.driverKind &&
        (candidate.binaryPath === path || candidate.discoveredPath === path),
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(
  request: Request,
  maxBytes: number,
): Promise<{ kind: "ok"; value: unknown } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "too-large" };
  if (text.length === 0) return { kind: "ok", value: {} };
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function response(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, { status, headers: corsHeaders(origin) });
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    vary: "Origin",
  });
  if (origin !== null && isAllowedOrigin(origin))
    headers.set("access-control-allow-origin", origin);
  return headers;
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const url = new URL(origin);
    return (
      origin === url.origin &&
      url.protocol === "http:" &&
      isLoopbackHostname(url.hostname) &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}
