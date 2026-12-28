import { lstat, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type {
  CodeCheckoutIdentity,
  CodeFileReference,
  ThreadWithCheckout,
} from "@octant/contracts";
import { admitDesktopBroker, admitsWindow } from "./desktopBrokerAdmission";
import type { WindowAuthorityStore } from "./windowAuthorityStore";

/**
 * Resolves a candidate file inside an authorized root to its canonical host
 * path, failing closed if traversal, a symlink, or a non-file target escapes
 * the root.
 */
export async function resolveConfinedDesktopFilePath(input: {
  readonly rootPath: string;
  readonly relativePath: string;
  readonly isConfined: (root: string, candidate: string) => boolean;
}): Promise<string | undefined> {
  try {
    const canonicalRoot = await realpath(input.rootPath);
    const candidate = resolve(canonicalRoot, input.relativePath);
    if (!input.isConfined(canonicalRoot, candidate)) return undefined;
    const file = await realpath(candidate);
    if (!input.isConfined(canonicalRoot, file)) return undefined;
    const metadata = await lstat(file);
    if (!metadata.isFile()) return undefined;
    return file;
  } catch {
    return undefined;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface TargetRequest {
  readonly windowId: string;
  readonly threadId: string;
  readonly checkoutId: string;
  readonly fileId: string;
  readonly defaultApplication?: boolean;
}

interface CheckoutTargetRequest {
  readonly windowId: string;
  readonly threadId: string;
}

export function isCodeCheckoutOpenTargetCurrent(input: {
  readonly thread: Pick<ThreadWithCheckout, "checkoutId" | "lifecycle">;
  readonly checkout: Pick<CodeCheckoutIdentity, "id" | "availability">;
}): boolean {
  return (
    input.thread.lifecycle === "active" &&
    input.checkout.availability === "available" &&
    String(input.thread.checkoutId) === String(input.checkout.id)
  );
}

export function isCodeExternalEditorTargetCurrent(input: {
  readonly thread: Pick<ThreadWithCheckout, "id" | "checkoutId" | "lifecycle">;
  readonly checkout: Pick<CodeCheckoutIdentity, "id" | "availability">;
  readonly reference: Pick<
    CodeFileReference,
    "id" | "threadId" | "checkoutId" | "relativePath" | "state"
  >;
}): boolean {
  const { thread, checkout, reference } = input;
  return (
    thread.lifecycle === "active" &&
    checkout.availability === "available" &&
    String(thread.checkoutId) === String(checkout.id) &&
    String(reference.threadId) === String(thread.id) &&
    String(reference.checkoutId) === String(checkout.id) &&
    reference.relativePath !== undefined &&
    (reference.state === "available" ||
      reference.state === "read-only" ||
      reference.state === "completed")
  );
}

export function createCodeExternalEditorRouteHandler(options: {
  readonly desktopBridgeSecret: string | undefined;
  /** Admits a native window's main for its own window; absent, only Stable's main. */
  readonly windowAuthorityStore?: WindowAuthorityStore;
  readonly now?: () => number;
  readonly resolve: (input: TargetRequest) => Promise<
    | {
        readonly file: string;
        readonly editor?: {
          readonly executable: string;
          readonly arguments: ReadonlyArray<string>;
        };
      }
    | undefined
  >;
}) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/desktop/code-external-editor-target") return undefined;
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: options.desktopBridgeSecret,
      ...(options.windowAuthorityStore === undefined
        ? {}
        : { windowAuthorityStore: options.windowAuthorityStore }),
      now: (options.now ?? Date.now)(),
    });
    if (
      options.desktopBridgeSecret === undefined ||
      url.hostname !== "127.0.0.1" ||
      admission.status !== "admitted"
    )
      return failure("unauthorized", 401);
    if (request.method !== "POST" || url.search !== "") return failure("invalid", 400);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return failure("invalid", 400);
    }
    if (
      !record(body) ||
      (!exact(body, ["windowId", "threadId", "checkoutId", "fileId", "line", "column"]) &&
        !exact(body, [
          "windowId",
          "threadId",
          "checkoutId",
          "fileId",
          "line",
          "column",
          "defaultApplication",
        ]))
    ) {
      return failure("invalid", 400);
    }
    if ("defaultApplication" in body && typeof body.defaultApplication !== "boolean") {
      return failure("invalid", 400);
    }
    for (const key of ["windowId", "threadId", "checkoutId", "fileId"] as const) {
      if (typeof body[key] !== "string" || !UUID.test(body[key])) return failure("invalid", 400);
    }
    if (!admitsWindow(admission, body.windowId)) return failure("unauthorized", 401);
    if (!positive(body.line) || !positive(body.column)) return failure("invalid", 400);

    const defaultApplication =
      "defaultApplication" in body ? (body.defaultApplication as boolean) : undefined;
    let target:
      | {
          readonly file: string;
          readonly editor?: {
            readonly executable: string;
            readonly arguments: ReadonlyArray<string>;
          };
        }
      | undefined;
    try {
      target = await options.resolve({
        windowId: body.windowId as string,
        threadId: body.threadId as string,
        checkoutId: body.checkoutId as string,
        fileId: body.fileId as string,
        ...(defaultApplication === undefined ? {} : { defaultApplication }),
      });
    } catch {
      return failure("unavailable", 503);
    }
    if (target === undefined) return failure("unavailable", 404);
    if (defaultApplication !== true && target.editor === undefined) {
      return failure("unavailable", 404);
    }
    return Response.json({
      file: target.file,
      ...(defaultApplication === true || target.editor === undefined
        ? {}
        : { editor: target.editor }),
      line: body.line,
      column: body.column,
    });
  };
}

export function createCodeCheckoutOpenRouteHandler(options: {
  readonly desktopBridgeSecret: string | undefined;
  /** Admits a native window's main for its own window; absent, only Stable's main. */
  readonly windowAuthorityStore?: WindowAuthorityStore;
  readonly now?: () => number;
  readonly resolve: (
    input: CheckoutTargetRequest,
  ) => Promise<{ readonly checkoutRoot: string } | undefined>;
}) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/desktop/code-checkout-open-target") return undefined;
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: options.desktopBridgeSecret,
      ...(options.windowAuthorityStore === undefined
        ? {}
        : { windowAuthorityStore: options.windowAuthorityStore }),
      now: (options.now ?? Date.now)(),
    });
    if (
      options.desktopBridgeSecret === undefined ||
      url.hostname !== "127.0.0.1" ||
      admission.status !== "admitted"
    ) {
      return failure("unauthorized", 401);
    }
    if (request.method !== "POST" || url.search !== "") return failure("invalid", 400);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return failure("invalid", 400);
    }
    if (!record(body) || !exact(body, ["windowId", "threadId"])) return failure("invalid", 400);
    for (const key of ["windowId", "threadId"] as const) {
      if (typeof body[key] !== "string" || !UUID.test(body[key])) return failure("invalid", 400);
    }
    if (!admitsWindow(admission, body.windowId)) return failure("unauthorized", 401);
    try {
      const target = await options.resolve({
        windowId: body.windowId as string,
        threadId: body.threadId as string,
      });
      return target === undefined
        ? failure("unavailable", 404)
        : Response.json({ checkoutRoot: target.checkoutRoot });
    } catch {
      return failure("unavailable", 503);
    }
  };
}

/**
 * Who printed a path a terminal link names: a checkout thread's terminal, or a
 * local Project's terminal (named, so the host knows the folder it started
 * in; the Project's main folder when it is not).
 */
export type TerminalPathPlaceRequest =
  | { readonly windowId: string; readonly threadId: string; readonly path: string }
  | {
      readonly windowId: string;
      readonly projectId: string;
      readonly terminalId?: string;
      readonly path: string;
    };

/** The host's answer for a printed path: its real path, or why it opens nothing. */
export type TerminalPathTargetAnswer =
  | { readonly status: "resolved"; readonly path: string; readonly kind: "file" | "folder" }
  | { readonly status: "refused"; readonly reason: "missing" | "outside-folder" };

const MAX_PRINTED_PATH_LENGTH = 4_096;

/**
 * Resolves a path a terminal printed for the desktop to open in the person's
 * editor. Only the desktop's own main reaches this route, on behalf of a
 * window it holds, so no agent, helper, plugin or paired device can ask it.
 * The host decides where the path may lead (Strict keeps it inside the bound
 * folders); the desktop opens only the real path answered here.
 */
export function createTerminalPathTargetRouteHandler(options: {
  readonly desktopBridgeSecret: string | undefined;
  readonly windowAuthorityStore?: WindowAuthorityStore;
  readonly now?: () => number;
  readonly resolve: (
    input: TerminalPathPlaceRequest,
  ) => Promise<TerminalPathTargetAnswer | undefined>;
}) {
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (url.pathname !== "/api/desktop/terminal-path-target") return undefined;
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: options.desktopBridgeSecret,
      ...(options.windowAuthorityStore === undefined
        ? {}
        : { windowAuthorityStore: options.windowAuthorityStore }),
      now: (options.now ?? Date.now)(),
    });
    if (
      options.desktopBridgeSecret === undefined ||
      url.hostname !== "127.0.0.1" ||
      admission.status !== "admitted"
    ) {
      return failure("unauthorized", 401);
    }
    if (request.method !== "POST" || url.search !== "") return failure("invalid", 400);
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return failure("invalid", 400);
    }
    if (!record(body)) return failure("invalid", 400);
    const subject = exact(body, ["windowId", "threadId", "path"])
      ? "threadId"
      : exact(body, ["windowId", "projectId", "path"]) ||
          exact(body, ["windowId", "projectId", "terminalId", "path"])
        ? "projectId"
        : undefined;
    if (subject === undefined) return failure("invalid", 400);
    for (const key of ["windowId", subject] as const) {
      if (typeof body[key] !== "string" || !UUID.test(body[key])) return failure("invalid", 400);
    }
    if (
      "terminalId" in body &&
      (typeof body.terminalId !== "string" || !UUID.test(body.terminalId))
    )
      return failure("invalid", 400);
    const path = body.path;
    if (
      typeof path !== "string" ||
      path === "" ||
      path.length > MAX_PRINTED_PATH_LENGTH ||
      path.includes("\0")
    )
      return failure("invalid", 400);
    if (!admitsWindow(admission, body.windowId)) return failure("unauthorized", 401);
    try {
      const windowId = body.windowId as string;
      const answer = await options.resolve(
        subject === "threadId"
          ? { windowId, threadId: body.threadId as string, path }
          : {
              windowId,
              projectId: body.projectId as string,
              ...(typeof body.terminalId === "string" ? { terminalId: body.terminalId } : {}),
              path,
            },
      );
      return answer === undefined ? failure("unavailable", 404) : Response.json(answer);
    } catch {
      return failure("unavailable", 503);
    }
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function exact(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function failure(category: string, status: number): Response {
  return Response.json({ category, message: "External editor target is unavailable." }, { status });
}
