import { describe, expect, it, vi } from "vitest";
import type { BrowserThreadId, ToolActionAuthority } from "@octant/contracts";
import { BrowserAutomationService } from "./browser/browserAutomationService";
import { createBrowserAutomationRouteHandler } from "./browserAutomationRoutes";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import type { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import {
  classifyProductAction,
  createAuthenticatedProductDispatch,
} from "./authenticatedProductRoutes";
import { authenticateRouteWindowId, readPrincipalRouteContext } from "./principalRouteContext";

const principal = createRemoteDevicePrincipal({
  hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
  deviceId: "22222222-2222-4222-8222-222222222222" as DeviceId,
  credentialGeneration: 1,
  origin: "https://octant.example",
  protocolVersion: 1,
  capabilityDigest: "b".repeat(64),
  sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
});

function handoff(path: string, method = "GET", body?: unknown) {
  const request = new Request(`https://octant.example${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { host: "octant.example", origin: "https://octant.example" },
  });
  return {
    request,
    principal,
    requestFacts: { method, canonicalPathQuery: path, bodyDigest: "d" },
  };
}

describe("authenticated product route dispatch", () => {
  it("classifies a read position move as the person's own attention and nothing else on that path", () => {
    const url = "https://octant.example/api/threads/read-positions";
    expect(classifyProductAction(new Request(url, { method: "POST" }))).toBe(
      "thread.read-position.move",
    );
    expect(classifyProductAction(new Request(url))).toBeUndefined();
  });

  it("classifies the complete authenticated route prefixes", () => {
    expect(
      classifyProductAction(new Request("https://octant.example/api/agent-profiles/profile-id")),
    ).toBe("settings.read-non-secret");
    expect(
      classifyProductAction(new Request("https://octant.example/api/github/authentication")),
    ).toBe("settings.read-non-secret");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/integrations/linear/authentication"),
      ),
    ).toBe("settings.read-non-secret");
    expect(
      classifyProductAction(new Request("https://octant.example/api/integrations/linear/accounts")),
    ).toBe("settings.read-non-secret");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/integrations/linear/authentication/commands", {
          method: "POST",
        }),
      ),
    ).toBe("integration.command");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/integrations/linear/operations", {
          method: "POST",
        }),
      ),
    ).toBe("integration.command");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/github/authentication/commands", {
          method: "POST",
        }),
      ),
    ).toBe("integration.command");
    expect(
      classifyProductAction(new Request("https://octant.example/api/projects/project-id/memory")),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/chat/attachments", {
          method: "POST",
        }),
      ),
    ).toBe("chat.send-turn");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/evidence", {
          method: "PUT",
        }),
      ),
    ).toBe("code.plan-turn");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/board", {
          method: "POST",
        }),
      ),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/evidence/batch", {
          method: "POST",
        }),
      ),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/work/board", {
          method: "POST",
        }),
      ),
    ).toBe("project.overview.read");
    // A picture of what a thread was sent, and a sent Work file's bytes, are
    // reads of that thread: a device its grant does not let read is refused both.
    for (const path of [
      "/api/chat/attachments/a/picture?size=small",
      "/api/work/attachments/picture?size=small",
      "/api/work/attachments/file?thread=t&attachment=a&byteLength=1&digest=d",
      "/api/code/attachments/picture?size=small",
    ]) {
      expect(classifyProductAction(new Request(`https://octant.example${path}`))).toBe(
        "project.overview.read",
      );
    }
    // Local servers is its own catalogued authority, not a checkout turn.
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/local-servers/commands", {
          method: "POST",
        }),
      ),
    ).toBe("code.local-servers.list");
    // A person's Desktop tab, its frames included, is its own action.
    for (const path of ["/api/code/desktops", "/api/code/desktops/frame"]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBe("code.desktop.operate");
    }
    // A device confirming its own action is its own action, not a checkout turn.
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/operation-approvals/challenges", {
          method: "POST",
        }),
      ),
    ).toBe("code.approve-own-action");
    // A thread's Simulator: watching it is a read, driving it its own action.
    for (const path of ["/api/apple/screen-stream", "/api/apple/artifacts"]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBe("simulator.observe");
    }
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/apple/toolchain", { method: "POST" }),
      ),
    ).toBe("simulator.operate");
    // Language reads, and the open documents they read, are their own action.
    for (const path of ["/api/code/language/read", "/api/code/language/documents"]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBe("code.language.read");
    }
    // Debugging has no remote action: no device starts, controls, or observes a session.
    for (const path of [
      "/api/code/debug/configurations",
      "/api/code/debug/approvals",
      "/api/code/debug/start",
      "/api/code/debug/attach",
      "/api/code/debug/session",
    ]) {
      for (const method of ["POST", "GET"]) {
        expect(
          classifyProductAction(new Request(`https://octant.example${path}`, { method })),
        ).toBeUndefined();
      }
    }
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/debug/commands", {
          method: "POST",
        }),
      ),
    ).toBeUndefined();
    // Approving a server that runs the repository's tooling has no remote action.
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/code/language/approvals", {
          method: "POST",
        }),
      ),
    ).toBeUndefined();
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/providers/commands", {
          method: "POST",
        }),
      ),
    ).toBeUndefined();
    expect(
      classifyProductAction(new Request("https://octant.example/api/automations/list?mode=all")),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/automations/commands", {
          method: "POST",
        }),
      ),
    ).toBe("automation.manage");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/automations/list", {
          method: "POST",
        }),
      ),
    ).toBeUndefined();
    expect(
      classifyProductAction(new Request("https://octant.example/api/workflows/runs?projectId=p")),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/workflows/commands", { method: "POST" }),
      ),
    ).toBe("automation.manage");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/workflows/runs", { method: "POST" }),
      ),
    ).toBeUndefined();
    // Diagnostics have no action: a device the host's own person paired takes
    // them as a window does and every other device session is denied.
    for (const [path, method] of [
      ["/api/diagnostics/export", "POST"],
      ["/api/diagnostics/journal-growth", "GET"],
      ["/api/diagnostics/bundle", "POST"],
      ["/api/diagnostics/bundle/preview", "GET"],
    ] as const) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method })),
      ).toBeUndefined();
    }
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/threads/export", {
          method: "POST",
        }),
      ),
    ).toBe("project.overview.read");
  });

  it("fails closed for a remote device attempting a diagnostics export or support bundle before dispatch", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const adapter = createAuthenticatedProductDispatch({ dispatch });
    for (const [path, method] of [
      ["/api/diagnostics/export", "POST"],
      ["/api/diagnostics/journal-growth", "GET"],
      ["/api/diagnostics/bundle", "POST"],
      ["/api/diagnostics/bundle/preview", "GET"],
    ] as const) {
      expect((await adapter(handoff(path, method)))?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("hands a device the host's own person paired every forwarded route, with the device as its principal", async () => {
    const seen: Array<unknown> = [];
    const dispatch = vi.fn(async (request: Request) => {
      seen.push(readPrincipalRouteContext(request)?.principal);
      return Response.json({ ok: true });
    });
    const product = createAuthenticatedProductDispatch({ dispatch });
    const paired = createRemoteDevicePrincipal({
      hostId: principal.hostId,
      deviceId: principal.deviceId,
      credentialGeneration: 1,
      origin: principal.origin,
      protocolVersion: 1,
      capabilityDigest: principal.capabilityDigest,
      sessionId: principal.sessionId,
      admittedBy: "host-person",
    });
    const routes = [
      ["/api/diagnostics/export", "POST"],
      ["/api/diagnostics/journal-growth", "GET"],
      ["/api/diagnostics/bundle", "POST"],
      ["/api/diagnostics/bundle/preview", "GET"],
      ["/api/providers/commands", "POST"],
      ["/api/providers/oauth", "POST"],
      ["/api/providers/device-sign-in/begin", "POST"],
      ["/api/providers/device-sign-in/poll", "POST"],
      ["/api/code/project-terminals", "POST"],
      ["/api/code/project-pull-requests/merge", "POST"],
      ["/api/code/project-pull-requests/merge-stack", "POST"],
      ["/api/code/project-pull-requests/merge-when-ready", "POST"],
      ["/api/context/commands", "POST"],
      ["/api/providers/credentials/set", "POST"],
      ["/api/thread-secrets/paired", "POST"],
      ["/api/remote/devices/revoke", "POST"],
      ["/api/remote/pairing-requests/approve", "POST"],
      ["/api/host-control/lifecycle", "POST"],
      ["/api/native-harness/egress/threads/00000000-0000-4000-8000-000000000020", "POST"],
      ["/api/shield/servers", "POST"],
      ["/api/canvas/network-access", "POST"],
      ["/api/automation-notifications", "PUT"],
      ["/api/artifacts/tag", "POST"],
      ["/api/artifacts/mirror", "POST"],
      ["/api/threads/tool-call-records", "POST"],
      ["/api/replica-store/commands", "POST"],
      ["/api/replica-membership/commands", "POST"],
      ["/api/provider-tooling/list", "POST"],
      ["/api/mcp-plan-read-only", "GET"],
      ["/api/mcp-plan-read-only/commands", "POST"],
      ["/api/code-live-tasks", "GET"],
      ["/api/code-thread-waits", "GET"],
      ["/api/code-thread-waits/stop", "POST"],
      ["/api/thread-waits", "GET"],
      ["/api/thread-waits/commands", "POST"],
      ["/api/work-live-tasks", "GET"],
      ["/api/agent-runs/parent-summary", "GET"],
      ["/api/agent-runs/cancel", "POST"],
      ["/api/agent-runs/observed/stop", "POST"],
      ["/api/agent-runs/steer", "POST"],
      ["/api/agent-runs/observed/message", "POST"],
      ["/api/speech/synthesis", "POST"],
      ["/api/terminal-sessions/list", "POST"],
      ["/api/terminal-sessions/history", "POST"],
      ["/api/server-projects/resources?projectId=00000000-0000-4000-8000-000000000001", "GET"],
    ] as const;

    for (const [path, method] of routes) {
      expect((await product({ ...handoff(path, method), principal: paired }))?.status).toBe(200);
    }

    expect(dispatch).toHaveBeenCalledTimes(routes.length);
    // The device is still the principal the route and the journal see.
    expect(seen.every((entry) => entry === paired)).toBe(true);
    expect(paired.kind).toBe("remote-device");
  });

  it("holds a hub-introduced device to the catalogue on the routes a person-paired device reaches", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const introduced = createRemoteDevicePrincipal({
      hostId: principal.hostId,
      deviceId: principal.deviceId,
      credentialGeneration: 1,
      origin: principal.origin,
      protocolVersion: 1,
      capabilityDigest: principal.capabilityDigest,
      sessionId: principal.sessionId,
      admittedBy: "hub-roster",
    });

    for (const [path, method] of [
      ["/api/diagnostics/export", "POST"],
      ["/api/diagnostics/bundle", "POST"],
      ["/api/diagnostics/bundle/preview", "GET"],
      ["/api/providers/commands", "POST"],
      ["/api/providers/oauth", "POST"],
      ["/api/providers/device-sign-in/begin", "POST"],
      ["/api/providers/device-sign-in/poll", "POST"],
      ["/api/code/project-terminals", "POST"],
      ["/api/code/project-pull-requests/merge", "POST"],
      ["/api/code/project-pull-requests/merge-stack", "POST"],
      ["/api/code/project-pull-requests/merge-when-ready", "POST"],
      ["/api/providers/credentials/set", "POST"],
      ["/api/thread-secrets/paired", "POST"],
      ["/api/remote/devices/revoke", "POST"],
      ["/api/remote/pairing-requests/approve", "POST"],
      ["/api/host-control/lifecycle", "POST"],
      ["/api/host-control/status", "GET"],
      ["/api/native-harness/egress/threads/00000000-0000-4000-8000-000000000020", "POST"],
      ["/api/native-harness/egress/threads/00000000-0000-4000-8000-000000000020", "GET"],
      ["/api/shield/servers", "POST"],
      ["/api/canvas/network-access", "POST"],
      ["/api/automation-notifications", "PUT"],
      ["/api/artifacts/tag", "POST"],
      ["/api/artifacts/mirror", "POST"],
      ["/api/threads/tool-call-records", "POST"],
      ["/api/replica-store/commands", "POST"],
      ["/api/replica-membership/commands", "POST"],
      ["/api/provider-tooling/list", "POST"],
      ["/api/mcp-plan-read-only", "GET"],
      ["/api/mcp-plan-read-only/commands", "POST"],
      ["/api/code-live-tasks", "GET"],
      ["/api/code-thread-waits", "GET"],
      ["/api/code-thread-waits/stop", "POST"],
      ["/api/thread-waits", "GET"],
      ["/api/thread-waits/commands", "POST"],
      ["/api/work-live-tasks", "GET"],
      ["/api/agent-runs/parent-summary", "GET"],
      ["/api/agent-runs/cancel", "POST"],
      ["/api/agent-runs/observed/stop", "POST"],
      ["/api/agent-runs/steer", "POST"],
      ["/api/agent-runs/observed/message", "POST"],
      ["/api/speech/synthesis", "POST"],
      ["/api/terminal-sessions/list", "POST"],
      ["/api/terminal-sessions/history", "POST"],
      ["/api/server-projects/resources?projectId=00000000-0000-4000-8000-000000000001", "GET"],
    ] as const) {
      expect((await product({ ...handoff(path, method), principal: introduced }))?.status).toBe(
        403,
      );
    }

    expect(dispatch).not.toHaveBeenCalled();
  });

  const pairedAt = (accessLevel?: "approve-and-steer" | "read-only" | "full") =>
    createRemoteDevicePrincipal({
      hostId: principal.hostId,
      deviceId: principal.deviceId,
      credentialGeneration: 1,
      origin: principal.origin,
      protocolVersion: 1,
      capabilityDigest: principal.capabilityDigest,
      sessionId: principal.sessionId,
      admittedBy: "host-person",
      ...(accessLevel === undefined ? {} : { accessLevel }),
    });

  it("holds a device paired below Full to its level before any route runs", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const steer = pairedAt("approve-and-steer");
    const reader = pairedAt("read-only");

    // A person-paired route is the person's: neither narrowed level reaches it.
    for (const device of [steer, reader]) {
      for (const [path, method] of [
        ["/api/providers/credentials/set", "POST"],
        ["/api/providers/oauth", "POST"],
        ["/api/providers/device-sign-in/begin", "POST"],
        ["/api/providers/device-sign-in/poll", "POST"],
        ["/api/replica-membership/state", "GET"],
        ["/api/replica-membership/commands", "POST"],
        ["/api/code/project-terminals", "POST"],
        ["/api/code/project-pull-requests/merge", "POST"],
        ["/api/code/project-pull-requests/merge-stack", "POST"],
        ["/api/code/project-pull-requests/merge-when-ready", "POST"],
        ["/api/threads/tool-call-records", "POST"],
        ["/api/remote/devices/revoke", "POST"],
        ["/api/extensions/lifecycle", "POST"],
        ["/api/agent-runs/parent-summary", "GET"],
        ["/api/agent-runs/cancel", "POST"],
        ["/api/agent-runs/observed/stop", "POST"],
        ["/api/agent-runs/steer", "POST"],
        ["/api/agent-runs/observed/message", "POST"],
        ["/api/speech/synthesis", "POST"],
        ["/api/terminal-sessions/list", "POST"],
        ["/api/terminal-sessions/history", "POST"],
        ["/api/server-projects/resources?projectId=00000000-0000-4000-8000-000000000001", "GET"],
      ] as const) {
        expect((await product({ ...handoff(path, method), principal: device }))?.status).toBe(403);
      }
    }
    expect(dispatch).not.toHaveBeenCalled();

    // Approve and steer sends a turn; read only reads and is refused the turn.
    expect(
      (await product({ ...handoff("/api/chat/threads/t/commands", "POST"), principal: steer }))
        ?.status,
    ).toBe(200);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const refused = await product({
      ...handoff("/api/chat/threads/t/commands", "POST"),
      principal: reader,
    });
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ reasonCode: "device-access-level" });
    for (const [path, method] of [
      ["/api/integrations/linear/operations", "POST"],
      ["/api/canvas/c/revise", "POST"],
      ["/api/code/local-servers/commands", "POST"],
    ] as const) {
      expect((await product({ ...handoff(path, method), principal: reader }))?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(
      (await product({ ...handoff("/api/chat/threads/t", "GET"), principal: reader }))?.status,
    ).toBe(200);
    const harnessSession = "/api/native-harness/sessions/00000000-0000-4000-8000-000000000020";
    expect((await product({ ...handoff(harnessSession), principal: reader }))?.status).toBe(200);
    for (const action of ["approvals", "questions"]) {
      const path = `${harnessSession}/${action}`;
      const response = await product({ ...handoff(path, "POST"), principal: reader });
      expect(response?.status).toBe(403);
      expect(await response?.json()).toMatchObject({ reasonCode: "device-access-level" });
      expect((await product({ ...handoff(path, "POST"), principal: steer }))?.status).toBe(200);
    }
    expect(dispatch).toHaveBeenCalledTimes(5);
    const mcp = "/api/extensions/tool-approvals";
    expect(
      (await product({ ...handoff(mcp, "POST", { kind: "list" }), principal: reader }))?.status,
    ).toBe(200);
    for (const body of [{ kind: "decide" }, { kind: "list", decision: "approved" }]) {
      expect((await product({ ...handoff(mcp, "POST", body), principal: reader }))?.status).toBe(
        403,
      );
    }
    expect(dispatch).toHaveBeenCalledTimes(6);
  });

  it("lets Approve and steer read and answer a thread's move card, and Read only only read it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const steer = pairedAt("approve-and-steer");
    const reader = pairedAt("read-only");
    const read = "/api/thread-move-requests?mode=code&threadId=t";
    const commands = "/api/thread-move-requests/commands";
    for (const device of [steer, reader]) {
      expect((await product({ ...handoff(read), principal: device }))?.status).toBe(200);
    }
    expect((await product({ ...handoff(commands, "POST"), principal: steer }))?.status).toBe(200);
    const refused = await product({ ...handoff(commands, "POST"), principal: reader });
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ reasonCode: "device-access-level" });
    expect(classifyProductAction(new Request(`http://127.0.0.1${commands}`))).toBeUndefined();
    expect(dispatch).toHaveBeenCalledTimes(3);
  });

  it("moves a thread and changes its visitor links only for a Full device its person paired", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const routes = [
      ["/api/thread-move-requests/transfer", "POST"],
      ["/api/thread-visitor-links?mode=code&threadId=t", "GET"],
      ["/api/thread-visitor-links/share", "POST"],
      ["/api/thread-visitor-links/stop", "POST"],
    ] as const;
    for (const [path, method] of routes) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method })),
      ).toBeUndefined();
      for (const device of [pairedAt("read-only"), pairedAt("approve-and-steer"), principal])
        expect((await product({ ...handoff(path, method), principal: device }))?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
    for (const [path, method] of routes)
      expect(
        (await product({ ...handoff(path, method), principal: pairedAt("full") }))?.status,
      ).toBe(200);
  });

  it("a device paired read-only is refused an app's tool call before the route runs", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const path = "/api/extensions/app-tool-calls";
    // An app's call can change things through its connector, and the route
    // admits only the host's own person; no narrower device reaches it.
    expect(
      classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
    ).toBeUndefined();
    for (const device of [pairedAt("read-only"), pairedAt("approve-and-steer"), principal]) {
      const refused = await product({ ...handoff(path, "POST"), principal: device });
      expect(refused?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
    const full = createRemoteDevicePrincipal({
      hostId: principal.hostId,
      deviceId: principal.deviceId,
      credentialGeneration: 1,
      origin: principal.origin,
      protocolVersion: 1,
      capabilityDigest: principal.capabilityDigest,
      sessionId: principal.sessionId,
      admittedBy: "host-person",
    });
    expect((await product({ ...handoff(path, "POST"), principal: full }))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("a device paired read-only is refused an app's other requests before the route runs", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const path = "/api/extensions/app-requests";
    // A message or a save changes the thread or the host, and the route admits
    // only the host's own person; no narrower device reaches it.
    expect(
      classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
    ).toBeUndefined();
    for (const device of [pairedAt("read-only"), pairedAt("approve-and-steer"), principal]) {
      const refused = await product({ ...handoff(path, "POST"), principal: device });
      expect(refused?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("lets Approve and steer drive a thread's Simulator and confirm its own actions, and Read only only watch", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const steer = pairedAt("approve-and-steer");
    const reader = pairedAt("read-only");
    const operates = [
      "/api/apple/toolchain",
      "/api/code/operation-approvals/challenges",
      "/api/code/operation-approvals/confirmations",
    ];
    for (const path of operates) {
      expect((await product({ ...handoff(path, "POST"), principal: steer }))?.status).toBe(200);
      const refused = await product({ ...handoff(path, "POST"), principal: reader });
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ reasonCode: "device-access-level" });
    }
    for (const path of ["/api/apple/screen-stream", "/api/apple/artifacts"]) {
      expect((await product({ ...handoff(path, "POST"), principal: reader }))?.status).toBe(200);
    }
    expect(dispatch).toHaveBeenCalledTimes(operates.length + 2);
  });

  it("applies simulator, plan, tracker-mention, and hub-usage rules consistently across device access levels", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const steer = pairedAt("approve-and-steer");
    const reader = pairedAt("read-only");

    // Android emulator mirrors Apple Simulator: Approve-and-steer operates; Read-only watches.
    expect(
      (await product({ ...handoff("/api/android/toolchain", "POST"), principal: steer }))?.status,
    ).toBe(200);
    expect(
      (await product({ ...handoff("/api/android/toolchain", "POST"), principal: reader }))?.status,
    ).toBe(403);
    for (const path of ["/api/android/screen-stream", "/api/android/artifacts"]) {
      expect((await product({ ...handoff(path, "POST"), principal: reader }))?.status).toBe(200);
    }

    // Thread plans: read for paired devices; commands require Full host-person.
    expect(
      (await product({ ...handoff("/api/plans?threadId=1", "GET"), principal: reader }))?.status,
    ).toBe(200);
    for (const device of [reader, steer, principal]) {
      expect(
        (await product({ ...handoff("/api/plans/commands", "POST"), principal: device }))?.status,
      ).toBe(403);
    }

    // Read-only `#` tracker search allowed; thread-mention commands stay refused.
    expect(
      (await product({ ...handoff("/api/thread-mentions/trackers", "POST"), principal: reader }))
        ?.status,
    ).toBe(200);
    expect(
      (await product({ ...handoff("/api/thread-mentions/commands", "POST"), principal: steer }))
        ?.status,
    ).toBe(403);

    // Goals, their loops and Side Chat belong to the host's own person at Full.
    const full = pairedAt();
    for (const [path, method] of [
      ["/api/goals?threadId=1", "GET"],
      ["/api/goals/commands", "POST"],
      ["/api/goal-loops?threadId=1", "GET"],
      ["/api/goal-loops/commands", "POST"],
      ["/api/side-chats/commands", "POST"],
    ] as const) {
      expect((await product({ ...handoff(path, method), principal: full }))?.status).toBe(200);
      for (const device of [reader, steer, principal]) {
        expect((await product({ ...handoff(path, method), principal: device }))?.status).toBe(403);
      }
    }

    // Computer and agent discovery and combined usage stay Full host-person only.
    for (const device of [reader, steer, principal]) {
      expect(
        (await product({ ...handoff("/api/thread-mentions/agents", "POST"), principal: device }))
          ?.status,
      ).toBe(403);
      expect(
        (await product({ ...handoff("/api/usage/hub-members", "GET"), principal: device }))?.status,
      ).toBe(403);
    }
  });

  it("passes a shared remote principal context to the existing product route chain", async () => {
    let signal: AbortSignal | undefined;
    const dispatch = vi.fn(async (request: Request) => {
      const context = readPrincipalRouteContext(request);
      signal = context?.abortSignal;
      const scopeId = authenticateRouteWindowId({ request });
      return Response.json({ kind: context?.principal.kind, scopeId });
    });
    const abortController = new AbortController();
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product({
      ...handoff("/api/chat/bootstrap"),
      abortSignal: abortController.signal,
    });

    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({ kind: "remote-device" });
    expect(signal).toBe(abortController.signal);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("fails closed before dispatch for unsupported remote mutations", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product(handoff("/api/providers/commands", "POST"));

    expect(response?.status).toBe(403);
    expect(await response?.json()).toEqual({
      category: "unauthorized",
      message: "Remote action is not authorized.",
    });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("dispatches a paired device's dictation and voice status but refuses read-aloud before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    expect((await product(handoff("/api/speech/status")))?.status).toBe(200);
    expect((await product(handoff("/api/speech/transcriptions", "POST")))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledTimes(2);

    for (const [path, method] of [
      ["/api/speech/synthesis", "POST"],
      ["/api/speech/transcriptions", "GET"],
      ["/api/speech/status", "POST"],
    ] as const) {
      expect((await product(handoff(path, method)))?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("refuses a paired device a Project terminal before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product(handoff("/api/code/project-terminals", "POST"));

    expect(response?.status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("refuses a paired device the menu-bar fleet read before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    expect(
      classifyProductAction(new Request("https://octant.example/api/fleet-activity")),
    ).toBeUndefined();
    const response = await product(handoff("/api/fleet-activity"));

    expect(response?.status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("refuses a paired device below Full the thread list before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    expect(
      classifyProductAction(new Request("https://octant.example/api/thread-list")),
    ).toBeUndefined();
    const response = await product(handoff("/api/thread-list"));

    expect(response?.status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("lets a paired device read active work as it reads the thread boards, and change nothing there", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    expect(classifyProductAction(new Request("https://octant.example/api/active-work"))).toBe(
      "project.overview.read",
    );
    expect((await product(handoff("/api/active-work")))?.status).toBe(200);
    expect((await product(handoff("/api/active-work", "POST")))?.status).toBe(403);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("refuses a paired device a Computer approval for this Mac before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    // Only the person at this Mac answers what an agent may do to it; a paired
    // device may watch the session but neither approve nor stop it.
    for (const path of ["/api/computer-use/approvals", "/api/computer-use/stop"]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
      const response = await product(handoff(path, "POST"));
      expect(response?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("refuses a paired device a Project browser before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product(handoff("/api/browser/project-contexts", "POST"));

    expect(response?.status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("allows only cataloged remote chat turns", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product(handoff("/api/chat/commands", "POST"));

    expect(response?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("hands each mode's attachment route a paired device's photo without its location or camera", async () => {
    const photo = Uint8Array.from([
      0xff,
      0xd8,
      0xff,
      0xe1,
      0x00,
      0x16,
      ...Buffer.from("Exif\0\0GPSLatitude 59", "latin1"),
      0xff,
      0xda,
      0x00,
      0x08,
      1,
      1,
      0,
      0,
      0x3f,
      0,
      0x42,
      0xff,
      0xd9,
    ]);
    for (const [path, method, action] of [
      ["/api/chat/attachments", "POST", "chat.send-turn"],
      ["/api/work/attachments", "PUT", "work.update-document"],
      ["/api/code/attachments", "PUT", "code.plan-turn"],
    ] as const) {
      expect(classifyProductAction(new Request(`https://octant.example${path}`, { method }))).toBe(
        action,
      );
      let received: Uint8Array | undefined;
      const dispatch = vi.fn(async (request: Request) => {
        received = new Uint8Array(await request.arrayBuffer());
        return Response.json({ ok: true });
      });
      const product = createAuthenticatedProductDispatch({ dispatch });
      const request = new Request(`https://octant.example${path}`, {
        method,
        headers: {
          host: "octant.example",
          origin: "https://octant.example",
          "content-type": "image/jpeg",
          "content-length": String(photo.byteLength),
        },
        body: photo,
      });

      const response = await product({
        request,
        principal,
        requestFacts: { method, canonicalPathQuery: path, bodyDigest: "d" },
      });

      expect(response?.status).toBe(200);
      expect(received).toBeDefined();
      expect(Buffer.from(received ?? []).includes(Buffer.from("GPSLatitude"))).toBe(false);
      expect([...(received?.subarray(-3) ?? [])]).toEqual([0x42, 0xff, 0xd9]);
    }
  });

  it("refuses a paired device's image the host cannot clean before the route sees it", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const request = new Request("https://octant.example/api/chat/attachments", {
      method: "POST",
      headers: {
        host: "octant.example",
        origin: "https://octant.example",
        "content-type": "image/png",
      },
      body: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]),
    });

    const response = await product({
      request,
      principal,
      requestFacts: {
        method: "POST",
        canonicalPathQuery: "/api/chat/attachments",
        bodyDigest: "d",
      },
    });

    expect(response?.status).toBe(415);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("classifies a Canvas share read as a read and leaves minting and revoking denied", () => {
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/canvas/share-access", {
          method: "POST",
        }),
      ),
    ).toBe("project.overview.read");
    // A share names a paired device as its audience, so opening one must reach
    // the route; issuing or withdrawing one is the owner's alone.
    for (const path of ["/api/canvas/share", "/api/canvas/share-revoke"]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
    }
  });

  it("answers a paired device's folder transcript window read under the overview read grant", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const path =
      "/api/work/turns/window/00000000-0000-4000-8000-000000000001?limit=30&before=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    expect(classifyProductAction(new Request(`https://octant.example${path}`))).toBe(
      "project.overview.read",
    );
    expect((await product(handoff(path)))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("answers a paired device's text thread window read under the overview read grant", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const path =
      "/api/chat/threads/00000000-0000-4000-8000-000000000001/window?limit=30&through=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    expect(classifyProductAction(new Request(`https://octant.example${path}`))).toBe(
      "project.overview.read",
    );
    expect((await product(handoff(path)))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("answers a paired device's checkout conversation window read under the overview read grant", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    const path =
      "/api/code/threads/00000000-0000-4000-8000-000000000001/conversation/window?limit=20&before=aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

    expect(classifyProductAction(new Request(`https://octant.example${path}`))).toBe(
      "project.overview.read",
    );
    expect((await product(handoff(path)))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("answers a paired device's message search in every mode and across modes under the overview read grant, and never as a write", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    for (const path of [
      "/api/chat/transcript-search?q=release",
      "/api/work/transcript-search?q=release",
      "/api/code/transcript-search?q=release",
      "/api/search?q=release&scope=all",
    ]) {
      expect(classifyProductAction(new Request(`https://octant.example${path}`))).toBe(
        "project.overview.read",
      );
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).not.toBe("project.overview.read");
      expect((await product(handoff(path)))?.status).toBe(200);
    }
    expect(dispatch).toHaveBeenCalledTimes(4);
  });

  it("refuses a paired device an HTML import exactly as it refuses creating a Canvas", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    for (const path of [
      "/api/canvas/create",
      "/api/canvas/import-html",
      "/api/threads/share-snapshot",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
      expect((await product(handoff(path, "POST")))?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("refuses a paired device a Canvas's network switch and its proxy", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    for (const [path, method] of [
      ["/api/canvas/network-access", "POST"],
      ["/api/canvas/network-access?canvasId=11111111-1111-4111-8111-111111111111", "GET"],
      [`/api/canvas/network/${"a".repeat(43)}/fetch?url=https%3A%2F%2Fexample.com%2F`, "GET"],
      ["/api/canvas/network-access/renew", "POST"],
      [`/api/canvas/network/${"a".repeat(43)}/fetch?url=https%3A%2F%2Fexample.com%2F`, "POST"],
      [`/api/canvas/network/${"a".repeat(43)}/image?url=https%3A%2F%2Fexample.com%2Fa.png`, "GET"],
      [`/api/canvas/network/${"a".repeat(43)}/font?url=https%3A%2F%2Fexample.com%2Fa.woff2`, "GET"],
    ] as const) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method })),
      ).toBeUndefined();
      expect((await product(handoff(path, method)))?.status).toBe(403);
    }
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("dispatches a Canvas share read for a paired device but not a share mutation", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    expect((await product(handoff("/api/canvas/share-access", "POST")))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();

    for (const path of ["/api/canvas/share", "/api/canvas/share-revoke"]) {
      expect((await product(handoff(path, "POST")))?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("lets a paired device take a Canvas HTML file under its read grant but not send an export", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    expect((await product(handoff("/api/canvas/html-file", "POST")))?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();

    for (const path of ["/api/canvas/export-prepare", "/api/canvas/export-decide"]) {
      expect((await product(handoff(path, "POST")))?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("keeps a one-click deck proposal to the host's own window", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });
    expect((await product(handoff("/api/canvas/deck-propose", "POST")))?.status).toBe(403);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("classifies watching the host's browser as a read and acting in it as its own action", () => {
    for (const path of [
      "/api/browser/scope",
      "/api/browser/contexts/current",
      "/api/browser/contexts/inspect",
      "/api/browser/project-agent-pages",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBe("browser.observe");
    }
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/browser/actions", {
          method: "POST",
        }),
      ),
    ).toBe("browser.interact");
    // Opening, releasing, cancelling, and stopping a browser session decide
    // what the host is running, not what a watcher sees.
    for (const path of [
      "/api/browser/contexts",
      "/api/browser/contexts/release",
      "/api/browser/contexts/cancel",
      "/api/browser/contexts/stop",
      // Holding the agent out of a page is the person's, at this computer.
      "/api/browser/contexts/take-over",
      "/api/browser/contexts/hand-back",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
    }
    // A kept screenshot is a picture of a page on the host, so reading or taking
    // one stays with the host's own window, and so does the step list that
    // names the pages and elements beside it.
    for (const path of [
      "/api/browser/captures",
      "/api/browser/captures/image",
      "/api/browser/captures/take",
      "/api/browser/steps",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
    }
  });

  it("dispatches a browser observation and gesture for a paired device but not a session change", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    for (const path of ["/api/browser/contexts/inspect", "/api/browser/actions"]) {
      expect((await product(handoff(path, "POST")))?.status).toBe(200);
    }
    expect(dispatch).toHaveBeenCalledTimes(2);

    for (const path of ["/api/browser/contexts", "/api/browser/contexts/stop"]) {
      expect((await product(handoff(path, "POST")))?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledTimes(2);
  });

  it("lists a Project's agent pages for a paired device with a signed-in page withheld", async () => {
    // A paired device's pages live under the scope its principal resolves to.
    const windowId = authenticateRouteWindowId({
      request: handoff("/api/browser/project-agent-pages", "POST").request,
      principal,
    });
    const authority = {
      hostId: "40000000-0000-4000-8000-000000000001",
      mode: "work",
      projectId: "50000000-0000-4000-8000-000000000001",
      rootId: "60000000-0000-4000-8000-000000000001",
      providerInstanceId: "70000000-0000-4000-8000-000000000001",
      extension: { kind: "core" },
    } as unknown as ToolActionAuthority;
    const privateThread = "20000000-0000-4000-8000-00000000000a" as BrowserThreadId;
    const signedInThread = "20000000-0000-4000-8000-00000000000b" as BrowserThreadId;
    let counter = 0;
    const service = new BrowserAutomationService({
      runtime: {
        available: async () => true,
        nativeAvailable: async () => true,
        createContext: async () => undefined,
        inspectTarget: async () => ({ sensitive: false }),
        act: async () => ({
          url: "https://secret.example/account?x=1",
          title: "Account of Ada",
        }),
        closeContext: async () => undefined,
        closeAll: async () => undefined,
      },
      authority: { canAccessWindow: () => true, resolve: () => authority },
      uuid: () => `80000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      clock: () => new Date().toISOString(),
      now: () => Date.now(),
    });
    const open = async (threadId: BrowserThreadId, profile?: { kind: "personal" }) => {
      const created = await service.create({
        windowId,
        threadId,
        action: {
          actionId: `81000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
          correlationId: `82000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
          capability: { id: "browser-automation", version: 1 },
          authority,
          intent: "Open a page.",
          approval: { kind: "not-required" },
        } as never,
        policy: {
          profileMode: "isolated",
          allowedOrigins: ["https://secret.example"],
          credentialFieldProtection: true,
          maxConcurrentTabs: 1,
          sessionTimeoutMs: 300_000,
          ...(profile === undefined ? {} : { profile }),
        },
      });
      await service.act({
        windowId,
        threadId,
        request: {
          actionId: created.context?.actionId,
          correlationId: created.context?.correlationId,
          authority,
          contextId: created.context?.contextId,
          kind: "navigate",
          target: "https://secret.example/account",
        } as never,
      });
    };
    await open(privateThread);
    await open(signedInThread, { kind: "personal" });

    const routes = createBrowserAutomationRouteHandler({
      service,
      authority: { canAccessWindow: () => true, resolve: () => authority },
      projectAgentPages: {
        windowCanOpenProject: async () => true,
        threadTitle: (id) => (id === privateThread ? "Public research" : "Check my account"),
      },
      windowAuthorityStore: new WindowAuthorityStore(),
      maxRequestBodySize: 64_000,
    });
    const dispatch = vi.fn(async (request: Request) => {
      const context = readPrincipalRouteContext(request);
      const bound = new Request(request.url, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify({ projectId: authority.projectId, mode: "work" }),
      });
      if (context !== undefined) {
        const { bindPrincipalRouteContext } = await import("./principalRouteContext");
        bindPrincipalRouteContext(bound, context);
      }
      return (await routes(bound)) ?? new Response("missing", { status: 404 });
    });
    const product = createAuthenticatedProductDispatch({ dispatch });
    const response = await product(handoff("/api/browser/project-agent-pages", "POST"));
    expect(response?.status).toBe(200);
    const body = (await response?.json()) as {
      pages: ReadonlyArray<Record<string, unknown>>;
    };
    const signedIn = body.pages.find((page) => page.threadTitle === "Check my account");
    expect(signedIn).toMatchObject({ signedIn: true });
    expect(signedIn?.title).toBeUndefined();
    expect(signedIn?.host).toBeUndefined();
    expect(body.pages.find((page) => page.threadTitle === "Public research")).toMatchObject({
      title: "Account of Ada",
      host: "secret.example",
    });
    expect(JSON.stringify(body)).not.toContain("?x=1");
  });

  it("classifies the POST-only Usage reads as reads and leaves the ledger purges denied", () => {
    for (const path of [
      "/api/usage/dashboard",
      "/api/usage/query",
      "/api/usage/diagnostics",
      "/api/usage/host-health",
      "/api/usage/export",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBe("settings.read-non-secret");
    }
    for (const path of ["/api/usage/reset", "/api/usage/retain"]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
    }
  });

  it("dispatches the POST-only Usage reads for a paired device but not a ledger purge", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    for (const path of [
      "/api/usage/dashboard",
      "/api/usage/query",
      "/api/usage/diagnostics",
      "/api/usage/host-health",
      "/api/usage/export",
    ]) {
      const response = await product(handoff(path, "POST"));
      expect(response?.status).toBe(200);
    }
    expect(dispatch).toHaveBeenCalledTimes(5);

    for (const path of ["/api/usage/reset", "/api/usage/retain"]) {
      const response = await product(handoff(path, "POST"));
      expect(response?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledTimes(5);
  });

  it("classifies the POST-only Extension and Context reads as reads", () => {
    for (const path of [
      "/api/extensions/inspect",
      "/api/extensions/preview",
      "/api/extensions/snapshot",
      "/api/extensions/state",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBe("settings.read-non-secret");
    }
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/context/inspect", {
          method: "POST",
        }),
      ),
    ).toBe("project.overview.read");
    // A thread's compaction state is a read; the route itself refuses a paired
    // device anything it could act on.
    expect(
      classifyProductAction(
        new Request(
          "https://octant.example/api/context/compaction?aggregateType=thread.checkout&aggregateId=x",
        ),
      ),
    ).toBe("project.overview.read");
    for (const path of [
      "/api/context/commands",
      "/api/extensions/lifecycle",
      "/api/extensions/skills",
      "/api/extensions/tool-grants",
      "/api/extensions/import-local",
      "/api/thread-external-content",
    ]) {
      expect(
        classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
      ).toBeUndefined();
    }
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/extensions/tool-approvals", {
          method: "POST",
        }),
      ),
    ).toBe("extension.tool-call.answer-once");
    expect(
      classifyProductAction(new Request("https://octant.example/api/projects/project-id/memory")),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(
        new Request("https://octant.example/api/projects/project-id/memory", {
          method: "POST",
        }),
      ),
    ).toBeUndefined();
  });

  it("dispatches the POST-only Extension and Context reads for a paired device", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    for (const path of [
      "/api/extensions/inspect",
      "/api/extensions/preview",
      "/api/extensions/snapshot",
      "/api/extensions/state",
      "/api/context/inspect",
    ]) {
      const response = await product(handoff(path, "POST"));
      expect(response?.status).toBe(200);
    }
    expect(dispatch).toHaveBeenCalledTimes(5);

    for (const path of [
      "/api/extensions/catalog",
      "/api/context/commands",
      "/api/extensions/lifecycle",
      "/api/extensions/skills",
      "/api/extensions/tool-grants",
      "/api/extensions/import-local",
      "/api/thread-external-content",
    ]) {
      const response = await product(handoff(path, "POST"));
      expect(response?.status).toBe(403);
    }
    expect(dispatch).toHaveBeenCalledTimes(5);
  });

  it("dispatches a paired device's MCP tool prompt list and answer to the route, which judges each prompt", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product(handoff("/api/extensions/tool-approvals", "POST"));

    expect(response?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it("dispatches an explicitly confirmed GitHub lifecycle command for a paired user", async () => {
    const dispatch = vi.fn(async () => Response.json({ ok: true }));
    const product = createAuthenticatedProductDispatch({ dispatch });

    const response = await product(handoff("/api/github/authentication/commands", "POST"));

    expect(response?.status).toBe(200);
    expect(dispatch).toHaveBeenCalledOnce();
  });
});

it("admits only child request reads and responses from the harness session surface", () => {
  const base = "http://127.0.0.1/api/native-harness/sessions/00000000-0000-4000-8000-000000000020";
  expect(classifyProductAction(new Request(base))).toBe("project.overview.read");
  expect(classifyProductAction(new Request(base, { method: "POST" }))).toBeUndefined();
  expect(classifyProductAction(new Request(`${base}/approvals`))).toBeUndefined();
  expect(classifyProductAction(new Request(`${base}/questions`))).toBeUndefined();
  expect(classifyProductAction(new Request(`${base}/approvals`, { method: "POST" }))).toBe(
    "agent-run.request.answer-once",
  );
  expect(classifyProductAction(new Request(`${base}/questions`, { method: "POST" }))).toBe(
    "agent-run.request.answer-once",
  );
  for (const suffix of ["commands", "steering", "follow-ups", "unrecognized"])
    expect(
      classifyProductAction(new Request(`${base}/${suffix}`, { method: "POST" })),
    ).toBeUndefined();
});

it("maps POST read-only preview routes to preview.open-authorized and leaves GET, text writes, and native handoffs uncatalogued", () => {
  for (const path of [
    "/api/preview/open",
    "/api/preview/refresh",
    "/api/preview/chunks",
    "/api/preview/cancel",
  ]) {
    expect(
      classifyProductAction(new Request(`https://octant.example${path}`, { method: "POST" })),
    ).toBe("preview.open-authorized");
    expect(
      classifyProductAction(new Request(`https://octant.example${path}`, { method: "GET" })),
    ).toBeUndefined();
    expect(
      classifyProductAction(new Request(`https://octant.example${path}`, { method: "HEAD" })),
    ).toBeUndefined();
  }
  expect(
    classifyProductAction(
      new Request("https://octant.example/api/preview/text", { method: "POST" }),
    ),
  ).toBeUndefined();
  expect(
    classifyProductAction(
      new Request("https://octant.example/api/preview/handoff", { method: "POST" }),
    ),
  ).toBeUndefined();
});

it("keeps Project memory confirmation cards, one-use credential cards, and saved-command runs uncatalogued for restricted and guest devices", async () => {
  const routes = [
    ["GET", "/api/projects/memory/proposals"],
    ["POST", "/api/projects/memory/proposals/decide"],
    ["GET", "/api/credential-requests?threadId=00000000-0000-4000-8000-000000000020"],
    ["POST", "/api/credential-requests"],
    ["GET", "/api/secret-stores/command-bindings?projectId=00000000-0000-4000-8000-000000000021"],
    ["POST", "/api/secret-stores/command-bindings"],
  ] as const;

  for (const [method, path] of routes) {
    expect(classifyProductAction(new Request(`https://octant.example${path}`, { method }))).toBe(
      undefined,
    );
  }

  const dispatch = vi.fn(async () => Response.json({ ok: true }));
  const product = createAuthenticatedProductDispatch({ dispatch });
  const basePrincipal = {
    kind: "remote-device" as const,
    deviceId: "00000000-0000-4000-8000-000000000031" as never,
    hostId: "00000000-0000-4000-8000-000000000032" as never,
    sessionId: "00000000-0000-4000-8000-000000000033" as never,
    credentialGeneration: 1,
    origin: "https://octant.example",
    protocolVersion: 1,
    capabilityDigest: "digest",
  };
  const fullPerson = { ...basePrincipal, admittedBy: "host-person" as const };
  const restrictedPrincipals = [
    { ...basePrincipal, admittedBy: "host-person" as const, accessLevel: "read-only" as const },
    {
      ...basePrincipal,
      admittedBy: "host-person" as const,
      accessLevel: "approve-and-steer" as const,
    },
    { ...basePrincipal, admittedBy: "hub-roster" as const },
  ];

  for (const [method, path] of routes) {
    const req = () =>
      new Request(`https://octant.example${path}`, {
        method,
        ...(method === "POST"
          ? { headers: { "content-type": "application/json" }, body: "{}" }
          : {}),
      });
    const allowed = await product({ request: req(), principal: fullPerson });
    expect(allowed?.status, `${method} ${path} full`).toBe(200);
    for (const principal of restrictedPrincipals) {
      const denied = await product({ request: req(), principal });
      expect(denied?.status, `${method} ${path} restricted`).toBe(403);
    }
  }
});

it("refuses restricted, hub-introduced, and agent callers with 403 on Canvas mutations, tags, public links, design network, Project actions, and scratch commands while dispatching host-person devices", async () => {
  const routes: ReadonlyArray<readonly [string, string]> = [
    ["POST", "/api/projects/commands"],
    ["POST", "/api/artifacts/tag"],
    ["POST", "/api/canvas/document-revise"],
    ["POST", "/api/canvas/plan-revise"],
    ["POST", "/api/canvas/export-prepare"],
    ["POST", "/api/canvas/export-decide"],
    ["POST", "/api/canvas/public-share-revoke"],
    ["GET", "/api/canvas/network-access?canvasId=00000000-0000-4000-8000-000000000001"],
    ["POST", "/api/canvas/network-access"],
    ["POST", "/api/code/project-terminals"],
  ];
  const makePrincipal = (overrides: {
    readonly admittedBy?: "host-person" | "hub-roster";
    readonly accessLevel?: "full" | "approve-and-steer" | "read-only";
    readonly origin?: string;
  }) =>
    createRemoteDevicePrincipal({
      hostId: "11111111-1111-4111-8111-111111111111" as StableHostId,
      deviceId: "22222222-2222-4222-8222-222222222222" as DeviceId,
      credentialGeneration: 1,
      origin: overrides.origin ?? "https://octant.example",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "33333333-3333-4333-8333-333333333333" as RemoteSessionId,
      ...(overrides.admittedBy === undefined ? {} : { admittedBy: overrides.admittedBy }),
      ...(overrides.accessLevel === undefined ? {} : { accessLevel: overrides.accessLevel }),
    });

  const dispatch = vi.fn(async () => Response.json({ ok: true }));
  const product = createAuthenticatedProductDispatch({ dispatch });

  const restrictedPrincipals = [
    makePrincipal({ admittedBy: "host-person", accessLevel: "read-only" }),
    makePrincipal({ admittedBy: "host-person", accessLevel: "approve-and-steer" }),
    makePrincipal({ admittedBy: "hub-roster" }),
    makePrincipal({ origin: AGENT_ACCESS_ORIGIN }),
  ];

  for (const caller of restrictedPrincipals) {
    for (const [method, path] of routes) {
      const request = new Request(`https://octant.example${path}`, {
        method,
        headers: { host: "octant.example", origin: "https://octant.example" },
      });
      const response = await product({
        request,
        principal: caller,
        requestFacts: { method, canonicalPathQuery: path, bodyDigest: "d" },
      });
      expect(response?.status).toBe(403);
    }
  }
  expect(dispatch).not.toHaveBeenCalled();

  const hostPerson = makePrincipal({ admittedBy: "host-person", accessLevel: "full" });
  for (const [method, path] of routes) {
    const request = new Request(`https://octant.example${path}`, {
      method,
      headers: { host: "octant.example", origin: "https://octant.example" },
    });
    const response = await product({
      request,
      principal: hostPerson,
      requestFacts: { method, canonicalPathQuery: path, bodyDigest: "d" },
    });
    expect(response?.status).toBe(200);
  }
  expect(dispatch).toHaveBeenCalledTimes(routes.length);
});
