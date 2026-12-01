import {
  decodeCodeOperationApprovalChallenge,
  decodeCodeOperationApprovalReceipt,
  decodeWindowId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  createCodeOperationApprovalRouteHandler,
  createDeviceCodeOperationApprovalRouteHandler,
} from "./codeOperationApprovalRoutes";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { createAppleToolchainRouteHandler } from "./appleToolchainRoutes";
import {
  CodeOperationApprovalStore,
  CodeOperationApprovalUnavailableError,
} from "./code/codeOperationApprovalStore";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const secret = "desktop-secret";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("10000000-0000-4000-8000-000000000001");
const request = {
  effect: {
    kind: "operation",
    command: {
      kind: "start-terminal",
      threadId: "20000000-0000-4000-8000-000000000001",
      checkoutId: "30000000-0000-4000-8000-000000000001",
      operationId: "40000000-0000-4000-8000-000000000001",
      terminalId: "60000000-0000-4000-8000-000000000001",
      columns: 100,
      rows: 30,
      credentialRefs: [],
    },
  },
} as const;
const receipt = decodeCodeOperationApprovalReceipt({
  approvalId: "50000000-0000-4000-8000-000000000001",
});
const challenge = decodeCodeOperationApprovalChallenge({
  challengeId: "70000000-0000-4000-8000-000000000001",
  effectDigest: "a".repeat(64),
  contextDigest: "b".repeat(64),
  projectId: "80000000-0000-4000-8000-000000000001",
  threadId: request.effect.command.threadId,
  threadTitle: "Fix login",
  checkoutId: request.effect.command.checkoutId,
  repositoryId: `repo_${"c".repeat(64)}`,
  checkoutHead: { kind: "branch", name: "feature/phase-7", oid: "d".repeat(40) },
  message: "Allow terminal access?",
  detail: "Authoritative scope",
});

function fixture() {
  const authority = new WindowAuthorityStore();
  authority.register({ windowId, capability, now: 1_000 });
  const prepare = vi.fn(async () => challenge);
  const confirm = vi.fn(async () => receipt);
  const cancel = vi.fn();
  return {
    cancel,
    prepare,
    confirm,
    handle: createCodeOperationApprovalRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: authority,
      prepare,
      confirm,
      cancel,
      now: () => 1_001,
    }),
  };
}

describe("Code operation approval route", () => {
  it("requires both native-host and exact window authority before issuing a receipt", async () => {
    const { prepare, confirm, handle } = fixture();
    const response = await handle(
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-challenges", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(request),
      }),
    );
    expect(response?.status).toBe(201);
    await expect(response?.json()).resolves.toEqual(challenge);
    expect(prepare).toHaveBeenCalledWith(windowId, request);

    const confirmation = await handle(
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-confirmations", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ challengeId: challenge.challengeId }),
      }),
    );
    await expect(confirmation?.json()).resolves.toEqual(receipt);
    expect(confirm).toHaveBeenCalledWith(windowId, { challengeId: challenge.challengeId });
  });

  it("cancels a challenge through the same native window authority", async () => {
    const { cancel, handle } = fixture();
    const response = await handle(
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-cancellations", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ challengeId: challenge.challengeId }),
      }),
    );
    expect(response?.status).toBe(204);
    expect(cancel).toHaveBeenCalledWith(windowId, { challengeId: challenge.challengeId });
  });

  it("fails closed for renderer-origin, missing host secret, invalid bodies, and denied scope", async () => {
    const { prepare, handle } = fixture();
    for (const candidate of [
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-challenges", {
        method: "POST",
        headers: {
          origin: "file://renderer",
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(request),
      }),
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-challenges", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(request),
      }),
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-challenges", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ effect: { kind: "operation", command: { kind: "observe-git" } } }),
      }),
    ]) {
      expect((await handle(candidate))?.status).not.toBe(201);
    }
    expect(prepare).not.toHaveBeenCalled();

    const denied = createCodeOperationApprovalRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: new WindowAuthorityStore(),
      prepare: vi.fn(async () => undefined),
      confirm: vi.fn(async () => undefined),
      now: () => 1_001,
    });
    expect(
      (
        await denied(
          new Request("http://127.0.0.1/api/desktop/code-operation-approval-challenges", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-octant-desktop-secret": secret,
              "x-octant-window-capability": capability,
            },
            body: JSON.stringify(request),
          }),
        )
      )?.status,
    ).toBe(401);
  });

  it("reports host-time recovery as an actionable unavailable response", async () => {
    const authority = new WindowAuthorityStore();
    authority.register({ windowId, capability, now: 1_000 });
    const handle = createCodeOperationApprovalRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: authority,
      prepare: async () => {
        throw new CodeOperationApprovalUnavailableError();
      },
      confirm: async () => receipt,
      now: () => 1_001,
    });

    const response = await handle(
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-challenges", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(request),
      }),
    );

    expect(response?.status).toBe(503);
    await expect(response?.json()).resolves.toEqual({
      category: "unavailable",
      message: "Code operation approval is unavailable while host time recovery is required.",
    });

    const confirmationHandle = createCodeOperationApprovalRouteHandler({
      desktopBridgeSecret: secret,
      windowAuthorityStore: authority,
      prepare: async () => challenge,
      confirm: async () => {
        throw new CodeOperationApprovalUnavailableError();
      },
      now: () => 1_001,
    });
    const confirmation = await confirmationHandle(
      new Request("http://127.0.0.1/api/desktop/code-operation-approval-confirmations", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": secret,
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ challengeId: challenge.challengeId }),
      }),
    );
    expect(confirmation?.status).toBe(503);
  });
});

describe("approvals a paired device confirms on its own screen", () => {
  const deviceId = "60000000-0000-4000-8000-0000000000d1";
  const device = (
    overrides: {
      readonly admittedBy?: "host-person" | "hub-roster";
      readonly accessLevel?: "full" | "approve-and-steer" | "read-only";
      readonly origin?: string;
    } = {},
  ) =>
    createRemoteDevicePrincipal({
      hostId: "local" as never,
      deviceId: deviceId as never,
      credentialGeneration: 1,
      origin: overrides.origin ?? "https://octant.invalid",
      admittedBy: overrides.admittedBy ?? "host-person",
      ...(overrides.accessLevel === undefined ? {} : { accessLevel: overrides.accessLevel }),
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "60000000-0000-4000-8000-0000000000d4" as never,
    });
  const deviceFixture = () => {
    const prepare = vi.fn(async () => challenge);
    const confirm = vi.fn(async () => receipt);
    const cancel = vi.fn();
    return {
      prepare,
      confirm,
      cancel,
      handle: createDeviceCodeOperationApprovalRouteHandler({
        windowAuthorityStore: new WindowAuthorityStore(),
        prepare,
        confirm,
        cancel,
        now: () => 1_000,
      }),
    };
  };
  const asked = (
    step: "challenges" | "confirmations" | "cancellations",
    body: unknown,
    principal?: ReturnType<typeof device>,
  ) => {
    const asking = new Request(`http://127.0.0.1/api/code/operation-approvals/${step}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (principal !== undefined) {
      bindPrincipalRouteContext(asking, { principal, scopeId: deviceId as never });
    }
    return asking;
  };

  it("lets a device the person paired at Full or Approve and steer confirm its own action, bound to that device", async () => {
    for (const accessLevel of ["full", "approve-and-steer"] as const) {
      const route = deviceFixture();
      const principal = device({ accessLevel });
      const prepared = await route.handle(asked("challenges", request, principal));
      expect(prepared?.status).toBe(201);
      expect(decodeCodeOperationApprovalChallenge(await prepared?.json())).toEqual(challenge);
      expect(route.prepare).toHaveBeenCalledWith(deviceId, request);
      const confirmed = await route.handle(
        asked("confirmations", { challengeId: challenge.challengeId }, principal),
      );
      expect(confirmed?.status).toBe(201);
      expect(await confirmed?.json()).toEqual(receipt);
      expect(route.confirm).toHaveBeenCalledWith(deviceId, {
        challengeId: challenge.challengeId,
      });
      const cancelled = await route.handle(
        asked("cancellations", { challengeId: challenge.challengeId }, principal),
      );
      expect(cancelled?.status).toBe(204);
    }
  });

  it("refuses Read only, a hub-introduced device, an agent grant and a window, before any approval is prepared", async () => {
    const route = deviceFixture();
    for (const principal of [
      device({ accessLevel: "read-only" }),
      device({ admittedBy: "hub-roster" }),
      device({ origin: AGENT_ACCESS_ORIGIN }),
    ]) {
      expect((await route.handle(asked("challenges", request, principal)))?.status).toBe(403);
      expect(
        (
          await route.handle(
            asked("confirmations", { challengeId: challenge.challengeId }, principal),
          )
        )?.status,
      ).toBe(403);
    }
    // A window holds no device session here; it keeps its native confirmation.
    expect((await route.handle(asked("challenges", request)))?.status).toBe(401);
    expect(route.prepare).not.toHaveBeenCalled();
    expect(route.confirm).not.toHaveBeenCalled();
  });

  it("runs the Simulator action a device prepared and confirmed in an Ask-first thread", async () => {
    // The real store binds the approval to the action's digest, and the
    // Simulator route records the device as the actor before it validates.
    const ids = ["70000000-0000-4000-8000-0000000000e1", "50000000-0000-4000-8000-0000000000e2"][
      Symbol.iterator
    ]();
    const store = new CodeOperationApprovalStore({
      uuid: () => ids.next().value ?? "70000000-0000-4000-8000-0000000000ef",
      now: () => 1_000,
    });
    const contextDigest = "e".repeat(64);
    const approvals = createDeviceCodeOperationApprovalRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      prepare: async (scopeId, asked) =>
        store.prepare({
          windowId: scopeId,
          effect: asked.effect,
          contextDigest,
          projectId: challenge.projectId,
          threadId: challenge.threadId,
          threadTitle: challenge.threadTitle,
          checkoutId: challenge.checkoutId,
          repositoryId: challenge.repositoryId,
          checkoutHead: challenge.checkoutHead,
          message: "Allow input to this Simulator?",
          detail: "Action: open-input",
        }),
      confirm: async (scopeId, confirmation) =>
        store.confirm({ windowId: scopeId, challengeId: confirmation.challengeId }),
      now: () => 1_000,
    });
    const authority = {
      hostId: "60000000-0000-4000-8000-0000000000e3",
      mode: "code",
      projectId: challenge.projectId,
      providerInstanceId: "60000000-0000-4000-8000-0000000000e4",
      extension: { kind: "core" },
    } as const;
    const allowInput = {
      actionId: "60000000-0000-4000-8000-0000000000e5",
      correlationId: "60000000-0000-4000-8000-0000000000e6",
      authority,
      threadId: challenge.threadId,
      checkoutId: challenge.checkoutId,
      kind: "open-input",
      simulatorId: "60000000-0000-4000-8000-0000000000e7",
      // The pane names the person, as it does at a window.
      requestedBy: { kind: "local-user", actorId: "60000000-0000-4000-8000-000000000099" },
      timeoutMs: 30_000,
      approval: { kind: "not-required" },
    } as const;
    const evidence = {
      actionId: allowInput.actionId,
      correlationId: allowInput.correlationId,
      authority,
      kind: "open-input",
      outcome: "succeeded",
      simulatorId: allowInput.simulatorId,
      requestedBy: { kind: "remote-device", actorId: deviceId, deviceId },
      diagnostics: [],
      artifacts: [],
      cleanup: "not-required",
      durationMs: 5,
      completedAt: "2026-12-01T10:00:01.000Z",
    };
    const execute = vi.fn(async (_request: unknown, context: { readonly approvalValid: boolean }) =>
      context.approvalValid ? evidence : { ...evidence, outcome: "failed" },
    );
    const simulator = createAppleToolchainRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      resolveContext: async (scopeId, scope, envelope) => ({
        authority: scope.authority,
        threadId: scope.threadId,
        checkoutId: scope.checkoutId,
        checkoutRoot: "/private/project",
        artifactRoot: "/private/artifacts",
        sourceRevision: "d".repeat(40),
        executionPolicy: "approval-gated",
        approvalValid:
          envelope.kind === "apple-action-request" &&
          envelope.request.approval.kind === "approved" &&
          (await store.validate({
            windowId: scopeId,
            effect: { kind: "apple-action", request: envelope.request },
            contextDigest,
            approvalId: envelope.request.approval.approvalId,
          })),
      }),
      service: {
        discover: vi.fn(),
        execute: execute as never,
        cancel: vi.fn(),
        refreshedSnapshot: vi.fn(),
        readScreenshotArtifact: vi.fn(),
      },
      now: () => 1_000,
      nowIso: () => "2026-12-01T10:00:00.000Z",
    });
    const principal = device({ accessLevel: "approve-and-steer" });

    const prepared = await approvals(
      asked("challenges", { effect: { kind: "apple-action", request: allowInput } }, principal),
    );
    expect(prepared?.status).toBe(201);
    const { challengeId } = decodeCodeOperationApprovalChallenge(await prepared?.json());
    const confirmed = await approvals(asked("confirmations", { challengeId }, principal));
    expect(confirmed?.status).toBe(201);
    const { approvalId } = decodeCodeOperationApprovalReceipt(await confirmed?.json());
    const running = new Request("http://127.0.0.1/api/apple/toolchain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "apple-action-request",
        request: { ...allowInput, approval: { kind: "approved", approvalId } },
      }),
    });
    bindPrincipalRouteContext(running, { principal, scopeId: deviceId as never });
    const ran = await simulator(running);

    expect(ran?.status).toBe(200);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "open-input",
        requestedBy: expect.objectContaining({ kind: "remote-device", deviceId }),
      }),
      expect.objectContaining({ approvalValid: true }),
    );
  });

  it("leaves raising a thread to Full access to its own path", async () => {
    const route = deviceFixture();
    const raise = {
      effect: {
        kind: "change-thread-full-access",
        threadId: request.effect.command.threadId,
        expectedVersion: 3,
        permissionPersistence: "current-session",
      },
    };
    expect((await route.handle(asked("challenges", raise, device())))?.status).toBe(403);
    expect(route.prepare).not.toHaveBeenCalled();
  });
});
