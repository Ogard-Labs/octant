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
import { CodeOperationApprovalUnavailableError } from "./code/codeOperationApprovalStore";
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
