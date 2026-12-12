import {
  decodeCodeOperationApprovalChallenge,
  decodeCodeOperationApprovalConfirmation,
  decodeCodeOperationApprovalReceipt,
  decodeCodeOperationApprovalRequest,
  type CodeOperationApprovalChallenge,
  type CodeOperationApprovalConfirmation,
  type CodeOperationApprovalReceipt,
  type CodeOperationApprovalRequest,
  type WindowId,
} from "@octant/contracts";
import { admitDesktopBroker, admitsWindow } from "./desktopBrokerAdmission";
import { isAllowedRendererOrigin, isLoopbackHostname } from "./shellRoutes";
import { authenticateRoutePrincipal, authenticateRouteWindowId } from "./principalRouteContext";
import {
  principalAccessLevel,
  principalIsDirectlyPaired,
  type ClientPrincipal,
} from "./clientPrincipal";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";
import { CodeOperationApprovalUnavailableError } from "./code/codeOperationApprovalStore";
import { androidActionActingAs } from "./androidToolchainRoutes";
import { appleActionActingAs } from "./appleToolchainRoutes";

const MAX_BODY_BYTES = 1_048_576;

export function createCodeOperationApprovalRouteHandler(options: {
  readonly desktopBridgeSecret: string | undefined;
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly prepare: (
    windowId: WindowId,
    request: CodeOperationApprovalRequest,
  ) => Promise<CodeOperationApprovalChallenge | undefined>;
  readonly confirm: (
    windowId: WindowId,
    confirmation: CodeOperationApprovalConfirmation,
  ) => Promise<CodeOperationApprovalReceipt | undefined>;
  readonly cancel?: (windowId: WindowId, confirmation: CodeOperationApprovalConfirmation) => void;
  readonly now?: () => number;
}) {
  const now = options.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const isPrepare = url.pathname === "/api/desktop/code-operation-approval-challenges";
    const isConfirm = url.pathname === "/api/desktop/code-operation-approval-confirmations";
    const isCancel = url.pathname === "/api/desktop/code-operation-approval-cancellations";
    if (!isPrepare && !isConfirm && !isCancel) return undefined;
    const admission = admitDesktopBroker({
      request,
      desktopBridgeSecret: options.desktopBridgeSecret,
      windowAuthorityStore: options.windowAuthorityStore,
      now: now(),
    });
    if (
      options.desktopBridgeSecret === undefined ||
      !isLoopbackHostname(url.hostname) ||
      admission.status !== "admitted"
    ) {
      return failure("unauthorized", 401);
    }
    if (
      request.method !== "POST" ||
      url.search !== "" ||
      request.headers.get("content-type")?.toLowerCase() !== "application/json"
    ) {
      return failure("invalid", 400);
    }
    let windowId: WindowId;
    try {
      windowId = authenticateRouteWindowId({
        request,
        store: options.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      return failure(error instanceof WindowAuthorityError ? "unauthorized" : "invalid", 401);
    }
    if (!admitsWindow(admission, windowId)) return failure("unauthorized", 401);
    try {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.byteLength > MAX_BODY_BYTES) return failure("invalid", 413);
      const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (isPrepare) {
        const challenge = await options.prepare(windowId, decodeCodeOperationApprovalRequest(body));
        return challenge === undefined
          ? failure("unauthorized", 403)
          : Response.json(decodeCodeOperationApprovalChallenge(challenge), { status: 201 });
      }
      if (isCancel) {
        if (options.cancel === undefined) return failure("unauthorized", 403);
        const confirmation = decodeCodeOperationApprovalConfirmation(body);
        options.cancel(windowId, confirmation);
        return new Response(null, { status: 204 });
      }
      const receipt = await options.confirm(
        windowId,
        decodeCodeOperationApprovalConfirmation(body),
      );
      return receipt === undefined
        ? failure("unauthorized", 403)
        : Response.json(decodeCodeOperationApprovalReceipt(receipt), { status: 201 });
    } catch (error) {
      if (error instanceof CodeOperationApprovalUnavailableError) {
        return failure("unavailable", 503);
      }
      return failure("invalid", 400);
    }
  };
}

const DEVICE_APPROVAL_STEPS: Readonly<Record<string, "prepare" | "confirm" | "cancel">> = {
  "/api/code/operation-approvals/challenges": "prepare",
  "/api/code/operation-approvals/confirmations": "confirm",
  "/api/code/operation-approvals/cancellations": "cancel",
};

/**
 * Whether a device confirms, on its own screen, an action it asked for. A
 * device the host's own person paired at Full is that person, who answers
 * every approval of a thread they can open; one paired at Approve and steer
 * confirms what its level lets it ask for. Read only changes nothing, and a
 * device only the hub introduced or an agent grant is not the person, so
 * none of them confirms. A window keeps its native confirmation.
 */
export function deviceConfirmsOwnActions(principal: ClientPrincipal): boolean {
  return principalIsDirectlyPaired(principal) && principalAccessLevel(principal) !== "read-only";
}

/**
 * The same challenge and confirmation a window's native prompt runs, asked
 * and answered by the paired browser or phone that wants the action. The
 * approval is minted for the device's own scope, so it authorizes only the
 * device's own next request for that exact effect and context. Script in the
 * device's page could answer it, which is no more than the device's level
 * already lets it do; the host still decides every action by the thread's
 * access and the device's level.
 */
export function createDeviceCodeOperationApprovalRouteHandler(options: {
  readonly windowAuthorityStore: WindowAuthorityStore;
  readonly prepare: (
    scopeId: WindowId,
    request: CodeOperationApprovalRequest,
  ) => Promise<CodeOperationApprovalChallenge | undefined>;
  readonly confirm: (
    scopeId: WindowId,
    confirmation: CodeOperationApprovalConfirmation,
  ) => Promise<CodeOperationApprovalReceipt | undefined>;
  readonly cancel?: (scopeId: WindowId, confirmation: CodeOperationApprovalConfirmation) => void;
  readonly now?: () => number;
}) {
  const now = options.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    const step = DEVICE_APPROVAL_STEPS[url.pathname];
    if (step === undefined) return undefined;
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin)) ||
      request.method !== "POST" ||
      url.search !== "" ||
      request.headers.get("content-type")?.toLowerCase() !== "application/json"
    ) {
      return failure("invalid", 400);
    }
    let scopeId: WindowId;
    let principal: ClientPrincipal;
    try {
      const context = authenticateRoutePrincipal({
        request,
        store: options.windowAuthorityStore,
        now: now(),
      });
      if (!deviceConfirmsOwnActions(context.principal)) return failure("unauthorized", 403);
      scopeId = context.scopeId;
      principal = context.principal;
    } catch (error) {
      return failure(error instanceof WindowAuthorityError ? "unauthorized" : "invalid", 401);
    }
    try {
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.byteLength > MAX_BODY_BYTES) return failure("invalid", 413);
      const body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (step === "prepare") {
        const asked = decodeCodeOperationApprovalRequest(body);
        // A device confirms a Code operation, Simulator action, or Android
        // emulator action. Raising a thread to Full access keeps its own path.
        if (
          asked.effect.kind !== "operation" &&
          asked.effect.kind !== "apple-action" &&
          asked.effect.kind !== "android-action"
        ) {
          return failure("unauthorized", 403);
        }
        // The Simulator and Android emulator routes record the device as the
        // action's actor before checking the approval, so the approval names
        // the device too; one prepared for the actor the pane sent would never match.
        const approvalRequest: CodeOperationApprovalRequest =
          asked.effect.kind === "apple-action"
            ? {
                effect: {
                  kind: "apple-action",
                  request: appleActionActingAs(asked.effect.request, principal),
                },
              }
            : asked.effect.kind === "android-action"
              ? {
                  effect: {
                    kind: "android-action",
                    request: androidActionActingAs(asked.effect.request, principal),
                  },
                }
              : asked;
        const challenge = await options.prepare(scopeId, approvalRequest);
        return challenge === undefined
          ? failure("unauthorized", 403)
          : Response.json(decodeCodeOperationApprovalChallenge(challenge), { status: 201 });
      }
      const confirmation = decodeCodeOperationApprovalConfirmation(body);
      if (step === "cancel") {
        options.cancel?.(scopeId, confirmation);
        return new Response(null, { status: 204 });
      }
      const receipt = await options.confirm(scopeId, confirmation);
      return receipt === undefined
        ? failure("unauthorized", 403)
        : Response.json(decodeCodeOperationApprovalReceipt(receipt), { status: 201 });
    } catch (error) {
      if (error instanceof CodeOperationApprovalUnavailableError) {
        return failure("unavailable", 503);
      }
      return failure("invalid", 400);
    }
  };
}

function failure(category: "invalid" | "unauthorized" | "unavailable", status: number): Response {
  return Response.json(
    {
      category,
      message:
        category === "unauthorized"
          ? "Code operation approval is unauthorized."
          : category === "unavailable"
            ? "Code operation approval is unavailable while host time recovery is required."
            : "Code operation approval request is invalid.",
    },
    { status },
  );
}
