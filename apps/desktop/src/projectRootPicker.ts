import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { randomBytes as secureRandomBytes } from "node:crypto";
import { basename } from "node:path";

export type BoundProjectType = FolderBoundRoute;

export type ProjectRootPickerResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{ kind: "selected"; receiptId: string; displayName: string }>;

/**
 * Several folders chosen in one sheet, each with its own receipt. A folder the
 * host refuses to bind is named in `unavailable`, so the others still go ahead.
 */
export type ProjectRootsPickerResult =
  | Readonly<{ kind: "cancelled" }>
  | Readonly<{
      kind: "selected-several";
      folders: ReadonlyArray<Readonly<{ receiptId: string; displayName: string }>>;
      unavailable: ReadonlyArray<string>;
    }>;

/**
 * How many folders one sheet may bind at once. Each receipt lives a minute, so
 * the Projects have to be made soon after the pick; a cap keeps that in reach.
 */
export const MAX_PROJECT_ROOTS_AT_ONCE = 64;

export class ProjectRootPickerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProjectRootPickerError";
  }
}

/**
 * Marks a failure whose message is a fixed sentence about host state and holds
 * no capability material, so the person at the screen may read it. Anything
 * else that refuses a Project window keeps its message to itself: a rejection
 * raised while handling a capability can carry that capability in its text.
 */
export interface NamesItsCause {
  readonly namesItsCause: true;
}

export function namesItsCause(error: unknown): error is Error & NamesItsCause {
  return error instanceof Error && "namesItsCause" in error && error.namesItsCause === true;
}

/** The server has paused window-authority issuance until host time recovers. */
export class ProjectWindowAuthorityUnavailableError
  extends ProjectRootPickerError
  implements NamesItsCause
{
  readonly namesItsCause = true;

  constructor() {
    super("Octant cannot authorize this Project window while host time recovery is required.");
    this.name = "ProjectWindowAuthorityUnavailableError";
  }
}

interface OwnedWindowPort {
  readonly isDestroyed: () => boolean;
}

interface PickerEventPort {
  readonly sender: unknown;
}

interface DialogPort<TWindow extends OwnedWindowPort> {
  readonly showOpenDialog: (
    window: TWindow,
    options: {
      readonly properties: ReadonlyArray<"openDirectory" | "multiSelections" | "dontAddToRecent">;
    },
  ) => Promise<{ readonly canceled: boolean; readonly filePaths: readonly string[] }>;
}

interface FetchPort {
  (input: string, init: RequestInit): Promise<Response>;
}

interface ProjectRootPickerOptions<TWindow extends OwnedWindowPort> {
  /** Stable's bridge secret, or a native Nightly main's own window authority. */
  readonly brokerHeaders: () => Readonly<Record<string, string>>;
  readonly dialog: DialogPort<TWindow>;
  readonly fetch?: FetchPort;
  readonly resolveOwnedWindow: (sender: unknown) => TWindow | undefined;
  readonly serverUrl: string;
  readonly windowId: string;
}

export function createProjectRootPicker<TWindow extends OwnedWindowPort>(
  options: ProjectRootPickerOptions<TWindow>,
) {
  const fetch = options.fetch ?? globalThis.fetch;
  const requestReceipt = (projectType: BoundProjectType, path: string) =>
    safeFetch(fetch, receiptUrl(options.serverUrl), {
      method: "POST",
      headers: { "content-type": "application/json", ...options.brokerHeaders() },
      body: JSON.stringify({ windowId: options.windowId, projectType, path }),
    });
  return async (
    event: PickerEventPort,
    projectType: unknown,
    count: unknown = "one",
  ): Promise<ProjectRootPickerResult | ProjectRootsPickerResult> => {
    if (
      (projectType !== THREAD_ROUTE.folder && projectType !== THREAD_ROUTE.checkout) ||
      (count !== "one" && count !== "several")
    ) {
      throw new ProjectRootPickerError("Octant rejected an invalid Project root request.");
    }
    const window = options.resolveOwnedWindow(event.sender);
    if (window === undefined || window.isDestroyed()) {
      throw new ProjectRootPickerError("Octant rejected an unauthorized Project root request.");
    }

    let selection: { readonly canceled: boolean; readonly filePaths: readonly string[] };
    try {
      selection = await options.dialog.showOpenDialog(window, {
        properties:
          count === "several"
            ? ["openDirectory", "multiSelections", "dontAddToRecent"]
            : ["openDirectory", "dontAddToRecent"],
      });
    } catch {
      throw new ProjectRootPickerError("Octant could not open the Project root picker.");
    }
    if (selection.canceled) return Object.freeze({ kind: "cancelled" });
    if (count === "several") return await bindSeveral(projectType, selection.filePaths);
    const path = selection.filePaths.length === 1 ? selection.filePaths[0] : undefined;
    if (path === undefined || path.length === 0) {
      throw new ProjectRootPickerError("Octant did not receive a valid Project root selection.");
    }

    const response = await requestReceipt(projectType, path);
    if (await isRejectedProjectRoot(response)) {
      throw new ProjectRootPickerError("Choose an accessible directory.");
    }
    if (response.status !== 201) {
      throw new ProjectRootPickerError("Octant could not validate the selected Project root.");
    }
    const receiptId = await decodeReceiptResponse(response, projectType);
    const displayName = basename(path);
    return Object.freeze({ kind: "selected", receiptId, displayName });
  };

  async function bindSeveral(
    projectType: BoundProjectType,
    paths: readonly string[],
  ): Promise<ProjectRootsPickerResult> {
    if (paths.length === 0 || paths.some((path) => path.length === 0)) {
      throw new ProjectRootPickerError("Octant did not receive a valid Project root selection.");
    }
    if (paths.length > MAX_PROJECT_ROOTS_AT_ONCE) {
      throw new ProjectRootPickerError(
        `Choose at most ${MAX_PROJECT_ROOTS_AT_ONCE} folders at a time.`,
      );
    }
    const folders: Array<Readonly<{ receiptId: string; displayName: string }>> = [];
    const unavailable: string[] = [];
    for (const path of paths) {
      const response = await requestReceipt(projectType, path);
      if (await isRejectedProjectRoot(response)) {
        unavailable.push(basename(path));
        continue;
      }
      if (response.status !== 201) {
        throw new ProjectRootPickerError("Octant could not validate the selected Project root.");
      }
      const receiptId = await decodeReceiptResponse(response, projectType);
      folders.push(Object.freeze({ receiptId, displayName: basename(path) }));
    }
    return Object.freeze({
      kind: "selected-several",
      folders: Object.freeze(folders),
      unavailable: Object.freeze(unavailable),
    });
  }
}

export interface WindowRendererTransition {
  /** A host restart reissues the current profile without consuming a generation. */
  readonly kind: "rotate" | "resume";
  readonly generation: number;
  readonly origin: string | null;
}

interface ProjectWindowAuthorityOptions {
  readonly renderer?: WindowRendererTransition;
  readonly sameHost?: () => boolean;
  readonly uncertain?: () => void;
  /**
   * A capability the window was already built with, for the launch window
   * that loads while its host starts; registering it is what makes it valid.
   */
  readonly capability?: string;
  readonly desktopBridgeSecret: string;
  readonly fetch?: FetchPort;
  readonly randomBytes?: (size: number) => Uint8Array;
  readonly rendererIdentity?: string;
  readonly serverUrl: string;
  readonly windowId: string;
  /**
   * Whether the app is quitting at the moment of the revoke. Read per request:
   * a window the person closes on a running app is an ordinary close.
   */
  readonly appQuitting?: () => boolean;
}

export function generateProjectBridgeToken(
  randomBytes: (size: number) => Uint8Array = secureRandomBytes,
): string {
  return Buffer.from(randomBytes(32)).toString("base64url");
}

export async function confirmsWindowRenderer(
  serverUrl: string,
  proof: {
    readonly origin: string | null;
    readonly capability: string;
    readonly rendererIdentity: string;
  },
  fetch: FetchPort = globalThis.fetch,
): Promise<boolean> {
  // The shell already exists. A read proves both tokens and (for previews)
  // the exact origin without registering a workspace or exposing the secret.
  const response = await safeFetch(fetch, new URL("/api/shell/bootstrap", serverUrl).href, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(3000),
    headers: {
      "x-octant-window-capability": proof.capability,
      "x-octant-renderer-identity": proof.rendererIdentity,
      ...(proof.origin === null ? {} : { origin: proof.origin }),
    },
  });
  void response.body?.cancel().catch(() => undefined);
  return response.status === 200;
}

export async function revokeUncertainWindowRenderer(
  options: Pick<
    ProjectWindowAuthorityOptions,
    "windowId" | "desktopBridgeSecret" | "serverUrl" | "appQuitting" | "fetch"
  > & { readonly sameHost: () => boolean },
  candidate: {
    readonly capability: string;
    readonly rendererIdentity: string;
    readonly origin: string | null;
    readonly generation: number;
  },
): Promise<void> {
  const fetch = options.fetch ?? globalThis.fetch;
  if (
    !options.sameHost() ||
    !(await confirmsWindowRenderer(options.serverUrl, candidate, fetch)) ||
    !options.sameHost()
  )
    return;
  await revokeProjectWindowAuthority(options, candidate.generation);
}

async function revokeProjectWindowAuthority(
  options: Pick<
    ProjectWindowAuthorityOptions,
    "windowId" | "desktopBridgeSecret" | "serverUrl" | "appQuitting" | "fetch"
  >,
  generation: number | undefined,
): Promise<void> {
  const revoke = (body: object) =>
    safeFetch(options.fetch ?? globalThis.fetch, authorityUrl(options.serverUrl), {
      method: "DELETE",
      headers: desktopHeaders(options.desktopBridgeSecret),
      body: JSON.stringify(body),
      ...(generation === undefined
        ? {}
        : { redirect: "error", signal: AbortSignal.timeout(3_000) }),
    });
  const quitting = options.appQuitting?.() === true;
  let response = await revoke({
    windowId: options.windowId,
    ...(generation === undefined ? {} : { rendererGeneration: generation }),
    ...(quitting ? { desktopQuitAccepted: true } : {}),
  });
  // Releases predating the quit statement refuse the unknown key.
  if (generation === undefined && quitting && response.status === 400)
    response = await revoke({ windowId: options.windowId });
  if (response.status !== 204) {
    throw new ProjectRootPickerError("Octant could not revoke this Project window.");
  }
}

export async function createProjectWindowAuthority(
  options: ProjectWindowAuthorityOptions,
): Promise<{
  readonly capability: string;
  readonly rendererIdentity: string;
  readonly revoke: () => Promise<void>;
}> {
  const fetch = options.fetch ?? globalThis.fetch;
  const capability = options.capability ?? generateProjectBridgeToken(options.randomBytes);
  const rendererIdentity =
    options.rendererIdentity ?? generateProjectBridgeToken(options.randomBytes);
  const url = authorityUrl(options.serverUrl);
  const headers = desktopHeaders(options.desktopBridgeSecret);
  const renderer = options.renderer;
  const windowId = options.windowId;
  const body =
    renderer?.kind === "rotate"
      ? {
          windowId,
          expectedGeneration: renderer.generation - 1,
          newCapability: capability,
          newRendererIdentity: rendererIdentity,
          newExpectedOrigin: renderer.origin,
          previewProfile: renderer.origin !== null,
        }
      : {
          windowId,
          capability,
          rendererIdentity,
          ...(renderer === undefined
            ? {}
            : {
                rendererGeneration: renderer.generation,
                expectedOrigin: renderer.origin,
                previewProfile: renderer.origin !== null,
              }),
        };
  const send = () =>
    safeFetch(fetch, url, {
      method: renderer?.kind === "rotate" ? "PUT" : "POST",
      headers,
      body: JSON.stringify(body),
      ...(renderer === undefined ? {} : { redirect: "error", signal: AbortSignal.timeout(5_000) }),
    });
  // A lost reply is ambiguous. The host accepts only an identical retry of
  // the same transition. Never retry a refusal as a new registration.
  async function register(): Promise<number> {
    if (!renderer) return (await send()).status;
    if (options.sameHost?.() === false) throw new ProjectRootPickerError("The local host changed.");
    try {
      return (
        await send().catch((error) => {
          if (options.sameHost?.() === false) throw error;
          return send();
        })
      ).status;
    } catch (error) {
      if (options.sameHost?.() === false) throw error;
      if (
        await confirmsWindowRenderer(
          options.serverUrl,
          { capability, rendererIdentity, origin: renderer.origin },
          fetch,
        ).catch(() => false)
      )
        return 204;
      options.uncertain?.();
      throw error;
    }
  }
  const status = await register();
  if (status === 503) {
    throw new ProjectWindowAuthorityUnavailableError();
  }
  if (status !== 204) {
    throw new ProjectRootPickerError("Octant could not authorize this Project window.");
  }
  return Object.freeze({
    capability,
    rendererIdentity,
    revoke: () => revokeProjectWindowAuthority(options, renderer?.generation),
  });
}

async function safeFetch(fetch: FetchPort, input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new ProjectRootPickerError("Octant could not reach its Project authority service.");
  }
}

async function decodeReceiptResponse(
  response: Response,
  projectType: BoundProjectType,
): Promise<string> {
  let value: unknown;
  try {
    value = await response.json();
  } catch {
    throw new ProjectRootPickerError("Octant returned an invalid Project root receipt.");
  }
  if (!isRecord(value) || !hasExactKeys(value, ["expiresAt", "projectType", "receiptId"])) {
    throw new ProjectRootPickerError("Octant returned an invalid Project root receipt.");
  }
  if (
    value.projectType !== projectType ||
    typeof value.expiresAt !== "number" ||
    !Number.isSafeInteger(value.expiresAt) ||
    typeof value.receiptId !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.receiptId)
  ) {
    throw new ProjectRootPickerError("Octant returned an invalid Project root receipt.");
  }
  return value.receiptId;
}

async function isRejectedProjectRoot(response: Response): Promise<boolean> {
  if (response.status !== 400 && response.status !== 503) return false;
  try {
    const value: unknown = await response.clone().json();
    return (
      isRecord(value) &&
      value.category === "unavailable" &&
      value.message === "The selected Project root is unavailable."
    );
  } catch {
    return false;
  }
}

function desktopHeaders(secret: string): Record<string, string> {
  return {
    "content-type": "application/json",
    "x-octant-desktop-secret": secret,
  };
}

function authorityUrl(serverUrl: string): string {
  return new URL("/api/desktop/window-authorities", serverUrl).toString();
}

function receiptUrl(serverUrl: string): string {
  return new URL("/api/desktop/project-binding-receipts", serverUrl).toString();
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
