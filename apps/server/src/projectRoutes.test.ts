import {
  decodeCodeThreadId,
  decodeMemoryEntryId,
  decodeProjectId,
  decodeWindowId,
} from "@octant/contracts";
import { DeviceId, RemoteSessionId, StableHostId } from "@octant/contracts/remote-access";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { hubActScopeFromSpokeLink } from "./hub/hubActScope";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createProjectRouteHandler } from "./projectRoutes";
import { ProjectServiceError } from "./projectService";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000701");
const projectId = decodeProjectId("00000000-0000-4000-8000-000000000702");
const entryId = decodeMemoryEntryId("00000000-0000-4000-8000-000000000703");
const threadId = decodeCodeThreadId("00000000-0000-4000-8000-000000000704");
const pairedDeviceId = "00000000-0000-4000-8000-000000000705";
// What a local window's change is journaled as.
const localUser = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" };

describe("Project routes", () => {
  it("authenticates an encoded environment request and returns the strict observation", async () => {
    const observation = {
      status: "ready",
      projectId,
      projectName: "Octant",
      repositoryRoot: "/repo",
      worktreeRoot: "/repo/.agent-worktrees/issue-52",
      branch: { kind: "named", name: "feature/issue-52" },
      changes: "dirty",
      observedAt: "2026-07-16T10:00:00.000Z",
    } as const;
    const observe = vi.fn().mockResolvedValue(observation);
    const route = routeFixture({}, { observe });
    const encodedProjectId = projectId.replace("0", "%30");

    const response = await route(
      new Request(`http://127.0.0.1/api/projects/${encodedProjectId}/environment`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(observation);
    expect(observe).toHaveBeenCalledWith(windowId, projectId, expect.any(AbortSignal), false);
  });

  it("rejects malformed environment IDs, query strings, and unsupported methods", async () => {
    const observe = vi.fn();
    const route = routeFixture({}, { observe });
    const headers = { "x-octant-window-capability": capability };

    expect(
      (await route(new Request("http://127.0.0.1/api/projects/%/environment", { headers })))
        ?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request(`http://127.0.0.1/api/projects/${projectId}/environment?windowId=forged`, {
            headers,
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request(`http://127.0.0.1/api/projects/${projectId}/environment`, {
            method: "POST",
            headers,
          }),
        )
      )?.status,
    ).toBe(400);
    expect(observe).not.toHaveBeenCalled();
  });

  it("routes a thread-scoped environment request with the authenticated window", async () => {
    const observeThread = vi.fn().mockResolvedValue({ status: "unavailable" });
    const route = routeFixture({}, { observeThread });

    const response = await route(
      new Request(`http://127.0.0.1/api/projects/${projectId}/environment?threadId=${threadId}`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(response?.status).toBe(200);
    expect(observeThread).toHaveBeenCalledWith(
      windowId,
      projectId,
      threadId,
      expect.any(AbortSignal),
      false,
    );
  });

  it("routes an explicit environment refresh past the observation cache", async () => {
    const observeThread = vi.fn().mockResolvedValue({ status: "unavailable" });
    const route = routeFixture({}, { observeThread });

    const response = await route(
      new Request(
        `http://127.0.0.1/api/projects/${projectId}/environment?threadId=${threadId}&fresh=1`,
        { headers: { "x-octant-window-capability": capability } },
      ),
    );

    expect(response?.status).toBe(200);
    expect(observeThread).toHaveBeenCalledWith(
      windowId,
      projectId,
      threadId,
      expect.any(AbortSignal),
      true,
    );
  });

  it("rejects missing, forged, and expired capabilities for environment requests", async () => {
    const observe = vi.fn();
    const { route, now } = routeFixtureWithClock({}, undefined, { observe });
    const url = `http://127.0.0.1/api/projects/${projectId}/environment`;

    for (const token of [undefined, "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE"]) {
      const response = await route(
        new Request(url, {
          headers: token === undefined ? {} : { "x-octant-window-capability": token },
        }),
      );
      expect(response?.status).toBe(401);
    }
    now.value = 24 * 60 * 60 * 1_000;
    expect(
      (
        await route(
          new Request(url, {
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(401);
    expect(observe).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid", 400],
    ["not-found", 404],
    ["unavailable", 503],
  ] as const)("maps typed %s environment failures to %i", async (category, status) => {
    const observe = vi.fn().mockRejectedValue(
      new ProjectServiceError({
        category,
        message: "Environment observation failed.",
      }),
    );
    const route = routeFixture({}, { observe });

    const response = await route(
      new Request(`http://127.0.0.1/api/projects/${projectId}/environment`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );

    expect(response?.status).toBe(status);
    expect(await response?.json()).toEqual({
      category,
      message: "Environment observation failed.",
    });
  });

  it("authenticates a window capability and never accepts caller window identity", async () => {
    const executeProject = vi.fn(() => ({ kind: "chat-project-created", project: project() }));
    const route = routeFixture({ executeProject });
    const response = await route(
      new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          kind: "create-chat-project",
          hostId: "local",
          projectId,
          expectedVersion: 0,
          name: "Chat",
        }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ projectId }),
      localUser,
    );

    for (const body of [
      { kind: "create-chat-project", projectId, expectedVersion: 0, name: "Chat", windowId },
    ]) {
      const forged = await route(
        new Request("http://127.0.0.1/api/projects/commands", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": capability,
          },
          body: JSON.stringify(body),
        }),
      );
      expect(forged?.status).toBe(400);
    }
  });

  it("lets a device the host's own person paired change a Project's access grant and set its level to Full access, and refuses a hub-introduced device both", async () => {
    const executeProject = vi.fn(() => ({ kind: "code-project-access-changed" }));
    const route = routeFixture({ executeProject });
    const commands = [
      {
        kind: "change-code-project-access",
        projectId,
        expectedVersion: 0,
        codeAccessPersistence: "project-default",
      },
      {
        kind: "change-code-project-permission-mode",
        projectId,
        expectedVersion: 0,
        permissionMode: "full-access",
        strict: true,
      },
    ];
    const from = (command: unknown, admittedBy: "host-person" | "hub-roster") => {
      const remote = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: { kind: "remote-device", admittedBy, deviceId: pairedDeviceId } as never,
        scopeId: windowId,
      });
      return remote;
    };

    for (const command of commands) {
      expect((await route(from(command, "hub-roster")))?.status).toBe(403);
    }
    expect(executeProject).not.toHaveBeenCalled();
    for (const command of commands) {
      expect((await route(from(command, "host-person")))?.status).toBe(200);
    }
    expect(executeProject).toHaveBeenCalledTimes(commands.length);
    // The device is who the journal names for each change.
    for (const call of executeProject.mock.calls as ReadonlyArray<ReadonlyArray<unknown>>) {
      expect(call[2]).toEqual({
        kind: "remote-device",
        actorId: pairedDeviceId,
        deviceId: pairedDeviceId,
      });
    }
  });

  it("refuses a hub-introduced device's access-grant change while a local window keeps the route", async () => {
    const executeProject = vi.fn(() => ({ kind: "code-project-access-changed" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const command = JSON.stringify({
      kind: "change-code-project-access",
      projectId,
      expectedVersion: 0,
      codeAccessPersistence: "project-default",
    });

    const remote = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: command,
    });
    bindPrincipalRouteContext(remote, {
      principal: { kind: "remote-device" } as never,
      scopeId: windowId,
    });
    expect((await route(remote))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();

    const local = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: command,
    });
    expect((await route(local))?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "change-code-project-access" }),
      localUser,
    );
  });

  it("refuses a paired device trusting a provider's own setup in a Project while a local window keeps the route", async () => {
    const executeProject = vi.fn(() => ({ kind: "project-native-providers-changed" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const command = JSON.stringify({
      kind: "change-project-native-providers",
      projectId,
      expectedVersion: 1,
      providers: ["claude"],
    });
    const remote = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: command,
    });
    bindPrincipalRouteContext(remote, {
      principal: { kind: "remote-device" } as never,
      scopeId: windowId,
    });
    expect((await route(remote))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();

    const local = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: command,
    });
    expect((await route(local))?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "change-project-native-providers" }),
      localUser,
    );
  });

  it("refuses a paired device letting agents merge while a local window keeps the route", async () => {
    const executeProject = vi.fn(() => ({ kind: "code-project-agent-merge-changed" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const body = JSON.stringify({
      kind: "change-code-project-agent-merge",
      projectId,
      expectedVersion: 1,
      agentMerge: "enabled",
    });
    const remote = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body,
    });
    bindPrincipalRouteContext(remote, {
      principal: { kind: "remote-device" } as never,
      scopeId: windowId,
    });
    expect((await route(remote))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();

    const local = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body,
    });
    expect((await route(local))?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "change-code-project-agent-merge" }),
      localUser,
    );
  });

  it("refuses a paired device turning on a Project's own toolchain while a local window keeps the route", async () => {
    const executeProject = vi.fn(() => ({ kind: "code-project-own-toolchain-changed" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const body = JSON.stringify({
      kind: "change-code-project-own-toolchain",
      projectId,
      expectedVersion: 1,
      ownToolchain: "enabled",
    });
    const remote = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body,
    });
    bindPrincipalRouteContext(remote, {
      principal: { kind: "remote-device" } as never,
      scopeId: windowId,
    });
    expect((await route(remote))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();

    const local = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body,
    });
    expect((await route(local))?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "change-code-project-own-toolchain" }),
      localUser,
    );

    const paired = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body,
    });
    bindPrincipalRouteContext(paired, {
      principal: {
        kind: "remote-device",
        deviceId: "90000000-0000-4000-8000-000000000001",
        admittedBy: "host-person",
      } as never,
      scopeId: windowId,
    });
    expect((await route(paired))?.status).toBe(200);
  });
  it.each([
    {
      kind: "change-code-project-delegated-code",
      delegatedCode: {
        remoteName: "origin",
        baseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: "2026-11-20T10:00:00.000Z",
      },
    },
    {
      kind: "change-code-project-agent-pull-request-comments",
      agentPullRequestComments: "enabled",
    },
    { kind: "change-code-project-agent-default-branch-push", agentDefaultBranchPush: "enabled" },
    { kind: "change-project-agent-memory-writes", agentMemoryWrites: "enabled" },
    { kind: "change-project-cross-project-thread-reads", crossProjectThreadReads: "enabled" },
    { kind: "change-project-access-limit", accessLimit: "ask-first" },
    { kind: "change-project-access-limit", accessLimit: null },
    {
      kind: "change-project-image-generation-choice",
      imageGenerationChoice: {
        profileInstanceId: "a3000000-0000-4000-8000-000000000001",
        modelId: "gpt-image-2",
      },
    },
    { kind: "change-project-image-generation-choice", media: "image" },
    { kind: "change-project-image-generation-choice", media: "video" },
  ] as const)(
    "admits a person-paired device and local window on $kind while refusing hub-introduced and restricted devices",
    async (setting) => {
      const executeProject = vi.fn(() => ({ kind: "code-project-agent-merge-changed" }));
      const route = routeFixture({ executeProject });
      const headers = {
        "content-type": "application/json",
        "x-octant-window-capability": capability,
      };
      const body = JSON.stringify({ ...setting, projectId, expectedVersion: 1 });
      for (const admittedBy of [undefined, "hub-roster"] as const) {
        const remote = new Request("http://127.0.0.1/api/projects/commands", {
          method: "POST",
          headers,
          body,
        });
        bindPrincipalRouteContext(remote, {
          principal: {
            kind: "remote-device",
            ...(admittedBy === undefined ? {} : { admittedBy }),
          } as never,
          scopeId: windowId,
        });
        expect((await route(remote))?.status).toBe(403);
      }
      expect(executeProject).not.toHaveBeenCalled();

      const paired = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body,
      });
      bindPrincipalRouteContext(paired, {
        principal: {
          kind: "remote-device",
          deviceId: "90000000-0000-4000-8000-000000000001",
          admittedBy: "host-person",
        } as never,
        scopeId: windowId,
      });
      expect((await route(paired))?.status).toBe(200);

      const local = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body,
      });
      expect((await route(local))?.status).toBe(200);
      expect(executeProject).toHaveBeenCalledWith(
        windowId,
        expect.objectContaining({ kind: setting.kind }),
        localUser,
      );
    },
  );

  it.each([
    { kind: "change-code-project-agent-merge", agentMerge: "enabled" },
    {
      kind: "change-code-project-delegated-code",
      delegatedCode: {
        remoteName: "origin",
        baseBranch: "main",
        outcomeKind: "opened-pr",
        confirmedAt: "2026-11-20T10:00:00.000Z",
      },
    },
    {
      kind: "change-code-project-agent-pull-request-comments",
      agentPullRequestComments: "enabled",
    },
    { kind: "change-code-project-agent-default-branch-push", agentDefaultBranchPush: "enabled" },
    { kind: "change-project-agent-memory-writes", agentMemoryWrites: "enabled" },
    { kind: "change-project-cross-project-thread-reads", crossProjectThreadReads: "enabled" },
    { kind: "change-project-access-limit", accessLimit: "ask-first" },
    { kind: "change-project-access-limit", accessLimit: null },
  ] as const)(
    "lets a device the host's own person paired turn on $kind, journaled with the device as actor",
    async (setting) => {
      const executeProject = vi.fn(() => ({ kind: "project-agent-memory-writes-changed" }));
      const route = routeFixture({ executeProject });
      const deviceId = "55000000-0000-4000-8000-000000000001";
      const remote = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...setting, projectId, expectedVersion: 1 }),
      });
      bindPrincipalRouteContext(remote, {
        principal: {
          kind: "remote-device",
          hostId: "11111111-1111-4111-8111-111111111111",
          deviceId,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "55000000-0000-4000-8000-0000000000aa",
          admittedBy: "host-person",
        } as never,
        scopeId: deviceId as never,
      });
      expect((await route(remote))?.status).toBe(200);
      expect(executeProject).toHaveBeenCalledWith(
        deviceId,
        expect.objectContaining({ kind: setting.kind }),
        { kind: "remote-device", actorId: deviceId, deviceId },
      );
    },
  );

  it("refuses a paired device's desktop recipe change while a local window keeps the route", async () => {
    const executeProject = vi.fn(() => ({ kind: "code-project-desktop-recipe-changed" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const recipe = {
      providerId: "host-local",
      screen: { width: 1280, height: 800 },
      network: "none",
      leaseMinutes: 30,
      maximumLeaseMinutes: 240,
      idleMinutes: 15,
    };
    const command = JSON.stringify({
      kind: "change-code-project-desktop-recipe",
      projectId,
      expectedVersion: 1,
      recipe,
    });

    // A paired device is refused before the service runs, so a key it sends
    // never reaches the credential store, and the refusal does not echo it.
    const key = "e2b_paired-device-key-never-stored";
    for (const body of [
      command,
      JSON.stringify({
        kind: "change-code-project-desktop-recipe",
        projectId,
        expectedVersion: 1,
        recipe: { ...recipe, providerId: "e2b" },
        key: { action: "enter", key },
      }),
    ]) {
      const remote = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body,
      });
      bindPrincipalRouteContext(remote, {
        principal: { kind: "remote-device" } as never,
        scopeId: windowId,
      });
      const refused = await route(remote);
      expect(refused?.status).toBe(403);
      expect(await refused?.text()).not.toContain(key);
    }
    expect(executeProject).not.toHaveBeenCalled();

    const local = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: command,
    });
    expect((await route(local))?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({ kind: "change-code-project-desktop-recipe" }),
      localUser,
    );

    const pairedDeviceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const hostPersonPaired = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: command,
    });
    bindPrincipalRouteContext(hostPersonPaired, {
      principal: {
        kind: "remote-device",
        hostId: "11111111-1111-4111-8111-111111111111",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-0000000000bb",
        admittedBy: "host-person",
      } as never,
      scopeId: windowId,
    });
    expect((await route(hostPersonPaired))?.status).toBe(200);
    expect(executeProject).toHaveBeenLastCalledWith(
      windowId,
      expect.objectContaining({ kind: "change-code-project-desktop-recipe" }),
      { kind: "remote-device", actorId: pairedDeviceId, deviceId: pairedDeviceId },
    );

    const workCommand = JSON.stringify({
      kind: "change-work-project-desktop-recipe",
      projectId,
      expectedVersion: 1,
      recipe,
    });
    const restrictedWork = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: workCommand,
    });
    bindPrincipalRouteContext(restrictedWork, {
      principal: {
        kind: "remote-device",
        hostId: "11111111-1111-4111-8111-111111111111",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-0000000000bc",
        admittedBy: "hub",
      } as never,
      scopeId: windowId,
    });
    expect((await route(restrictedWork))?.status).toBe(403);
    const localWork = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: workCommand,
    });
    executeProject.mockReturnValueOnce({ kind: "work-project-desktop-recipe-changed" } as never);
    expect((await route(localWork))?.status).toBe(200);
  });

  it("refuses a paired device setting a Work Project's Developer tools or actions while a local window keeps both", async () => {
    const executeProject = vi.fn(() => ({ kind: "work-project-developer-tools-changed" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const commands = [
      { kind: "change-work-project-developer-tools", projectId, expectedVersion: 1, enabled: true },
      { kind: "change-work-project-actions", projectId, expectedVersion: 1, actions: [] },
    ];
    for (const command of commands) {
      const remote = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: { kind: "remote-device" } as never,
        scopeId: windowId,
      });
      expect((await route(remote))?.status).toBe(403);
    }
    expect(executeProject).not.toHaveBeenCalled();

    for (const command of commands) {
      const local = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body: JSON.stringify(command),
      });
      expect((await route(local))?.status).toBe(200);
    }
    expect(executeProject).toHaveBeenCalledTimes(2);
  });

  it("admits scratch folder create and promote for a local window and a host-person paired device, while refusing restricted, hub-introduced, and agent-grant callers", async () => {
    const executeProject = vi.fn(() => ({ kind: "scratch-project-created" }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const commands = [
      {
        kind: "create-scratch-project",
        projectId,
        expectedVersion: 0,
        hostId: "local",
        title: "Plan the trip",
      },
      {
        kind: "create-scratch-project",
        projectId,
        expectedVersion: 0,
        hostId: "local",
        title: "Prototype",
        projectType: "code",
      },
      { kind: "promote-scratch-project", projectId, expectedVersion: 1, name: "Trip" },
    ];
    const remotePrincipal = (overrides: {
      readonly admittedBy?: "host-person" | "hub-roster";
      readonly accessLevel?: "full" | "approve-and-steer" | "read-only";
      readonly origin?: string;
    }) =>
      createRemoteDevicePrincipal({
        hostId: "11111111-1111-4111-8111-111111111111" as never,
        deviceId: pairedDeviceId as never,
        credentialGeneration: 1,
        origin: overrides.origin ?? "https://phone.example",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "22222222-2222-4222-8222-222222222222" as never,
        ...(overrides.admittedBy === undefined ? {} : { admittedBy: overrides.admittedBy }),
        ...(overrides.accessLevel === undefined ? {} : { accessLevel: overrides.accessLevel }),
      });

    const refusedPrincipals = [
      remotePrincipal({ admittedBy: "host-person", accessLevel: "read-only" }),
      remotePrincipal({ admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      remotePrincipal({ admittedBy: "hub-roster" }),
      remotePrincipal({}),
      remotePrincipal({ admittedBy: "host-person", origin: AGENT_ACCESS_ORIGIN }),
    ];
    for (const command of commands) {
      for (const principal of refusedPrincipals) {
        const remote = new Request("http://127.0.0.1/api/projects/commands", {
          method: "POST",
          headers,
          body: JSON.stringify(command),
        });
        bindPrincipalRouteContext(remote, { principal, scopeId: windowId });
        expect((await route(remote))?.status).toBe(403);
      }
    }
    expect(executeProject).not.toHaveBeenCalled();

    for (const command of commands) {
      const paired = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(paired, {
        principal: remotePrincipal({ admittedBy: "host-person", accessLevel: "full" }),
        scopeId: windowId,
      });
      expect((await route(paired))?.status).toBe(200);
      expect(executeProject).toHaveBeenLastCalledWith(
        windowId,
        command,
        { kind: "remote-device", actorId: pairedDeviceId, deviceId: pairedDeviceId },
        { actsAsHostPerson: true, admissionCurrent: expect.any(Function) },
      );
    }

    for (const command of commands) {
      const local = new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body: JSON.stringify(command),
      });
      expect((await route(local))?.status).toBe(200);
    }
    expect(executeProject).toHaveBeenCalledTimes(commands.length * 2);
  });

  it("keeps scratch bindings in bootstrap for thread history but out of Project search", async () => {
    const normal = { ...project(), type: "code", origin: "default-folder" };
    const active = [
      normal,
      { id: "work-scratch", type: "work", origin: "scratch" },
      { id: "code-scratch", type: "code", origin: "scratch" },
    ];
    const route = routeFixture({
      bootstrap: async () => ({ active, archived: [], availability: [], memory: [] }),
      search: async () => active,
    });
    const read = async (path: string) => {
      const result = await route(
        new Request(`http://127.0.0.1/api/projects/${path}`, {
          headers: { "x-octant-window-capability": capability },
        }),
      );
      return result?.json();
    };
    expect(await read("bootstrap")).toMatchObject({ active });
    expect(await read("search?q=")).toEqual([normal]);
  });

  it("refuses a restricted device clearing Strict even on a hidden Code scratch Project", async () => {
    const executeProject = vi.fn();
    const route = routeFixture({
      executeProject,
      search: async () => [{ id: projectId, type: "code", origin: "scratch", defaultStrict: true }],
    });
    const request = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers: { "content-type": "application/json", "x-octant-window-capability": capability },
      body: JSON.stringify({
        kind: "change-code-project-permission-mode",
        projectId,
        expectedVersion: 1,
        permissionMode: "ask-first",
      }),
    });
    bindPrincipalRouteContext(request, {
      principal: { kind: "remote-device", admittedBy: "hub-roster" } as never,
      scopeId: windowId,
    });
    expect((await route(request))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();
  });

  it("rejects missing, forged, and expired capabilities", async () => {
    const { route, now } = routeFixtureWithClock();
    for (const token of [undefined, "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE"]) {
      const response = await route(
        new Request("http://127.0.0.1/api/projects/bootstrap", {
          headers: token === undefined ? {} : { "x-octant-window-capability": token },
        }),
      );
      expect(response?.status).toBe(401);
    }
    now.value = 24 * 60 * 60 * 1_000;
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/projects/bootstrap", {
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(401);
  });

  it("fails closed on origin, methods, query injection, and malformed JSON", async () => {
    const route = routeFixture({});
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/projects/bootstrap", {
            headers: {
              origin: "https://evil.example",
              "x-octant-window-capability": capability,
            },
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/projects/bootstrap?windowId=x", {
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/projects/search", {
            method: "POST",
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/projects/commands", {
            method: "POST",
            headers: { "x-octant-window-capability": capability },
            body: "{",
          }),
        )
      )?.status,
    ).toBe(400);
  });

  it("maps typed service conflicts without exposing internal details", async () => {
    const route = routeFixture({
      executeProject: vi.fn(() => {
        throw new ProjectServiceError({
          category: "conflict",
          message: "Project changed; reload and retry.",
          currentVersion: 3 as never,
        });
      }),
    });
    const response = await route(
      new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          kind: "create-chat-project",
          hostId: "local",
          projectId,
          expectedVersion: 0,
          name: "Chat",
        }),
      }),
    );
    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({
      category: "conflict",
      message: "Project changed; reload and retry.",
      currentVersion: 3,
    });
  });

  it("rejects oversized JSON before invoking the Project service", async () => {
    const executeProject = vi.fn();
    const { route } = routeFixtureWithClock({ executeProject }, 32);
    const response = await route(
      new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          kind: "create-chat-project",
          projectId,
          expectedVersion: 0,
          name: "This body exceeds the configured limit",
        }),
      }),
    );
    expect(response?.status).toBe(413);
    expect(await response?.json()).toEqual({
      category: "invalid",
      message: "Request body is too large.",
    });
    expect(executeProject).not.toHaveBeenCalled();
  });

  it("authenticates memory reads and commands without accepting caller authority", async () => {
    const memory = vi.fn(() => ({ projectId, active: [], history: [] }));
    const executeMemory = vi.fn(() => ({ kind: "memory-entry-created", entry: memoryEntry() }));
    const route = routeFixture({ memory, executeMemory });
    const read = await route(
      new Request(`http://127.0.0.1/api/projects/${projectId}/memory`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(read?.status).toBe(200);
    expect(memory).toHaveBeenCalledWith(projectId);

    const command = {
      kind: "create-memory-entry",
      projectId,
      entryId,
      memoryKind: "fact",
      content: "Explicit",
      expectedVersion: 0,
    };
    const write = await route(
      new Request("http://127.0.0.1/api/projects/memory/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify(command),
      }),
    );
    expect(write?.status).toBe(200);
    expect(executeMemory).toHaveBeenCalledWith(command, localUser);

    const forged = await route(
      new Request("http://127.0.0.1/api/projects/memory/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({ ...command, windowId }),
      }),
    );
    expect(forged?.status).toBe(400);
    expect(executeMemory).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed memory paths, query injection, methods, and forged transfer content", async () => {
    const executeMemory = vi.fn();
    const memory = vi.fn();
    const route = routeFixture({ executeMemory, memory });
    const headers = { "x-octant-window-capability": capability };
    expect(
      (await route(new Request("http://127.0.0.1/api/projects/not-a-uuid/memory", { headers })))
        ?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request(`http://127.0.0.1/api/projects/${projectId}/memory?windowId=x`, { headers }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await route(
          new Request(`http://127.0.0.1/api/projects/${projectId}/memory`, {
            method: "POST",
            headers,
          }),
        )
      )?.status,
    ).toBe(400);
    const forged = await route(
      new Request("http://127.0.0.1/api/projects/memory/commands", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          kind: "transfer-memory-entry",
          sourceProjectId: projectId,
          sourceEntryId: entryId,
          destinationProjectId: projectId,
          destinationEntryId: decodeMemoryEntryId("00000000-0000-4000-8000-000000000704"),
          expectedVersion: 0,
          content: "forged",
        }),
      }),
    );
    expect(forged?.status).toBe(400);
    expect(memory).not.toHaveBeenCalled();
    expect(executeMemory).not.toHaveBeenCalled();
  });
});

describe("Project memory proposal routes", () => {
  const headers = { "x-octant-window-capability": capability };
  const proposalId = "00000000-0000-4000-8000-000000000705";

  it("lists and answers only the authenticated window's proposals", async () => {
    const list = vi.fn(() => []);
    const decide = vi.fn(async () => ({ kind: "project-memory-proposal-declined" }));
    const { route } = routeFixtureWithClock({}, undefined, {}, { list, decide });

    const listed = await route(
      new Request("http://127.0.0.1/api/projects/memory/proposals", { headers }),
    );
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toEqual({ kind: "project-memory-proposal-list", proposals: [] });
    expect(list).toHaveBeenCalledWith(windowId);

    const answered = await route(
      new Request("http://127.0.0.1/api/projects/memory/proposals/decide", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ proposalId, decision: "decline" }),
      }),
    );
    expect(answered?.status).toBe(200);
    expect(await answered?.json()).toEqual({ kind: "project-memory-proposal-declined" });
    expect(decide).toHaveBeenCalledWith(
      windowId,
      { proposalId, decision: "decline" },
      expect.objectContaining({ kind: "local-user" }),
    );
  });

  it("refuses an unauthenticated, forged, or malformed answer before it reaches a proposal", async () => {
    const decide = vi.fn();
    const { route } = routeFixtureWithClock({}, undefined, {}, { list: vi.fn(() => []), decide });
    const post = (body: unknown, requestHeaders: Record<string, string>) =>
      route(
        new Request("http://127.0.0.1/api/projects/memory/proposals/decide", {
          method: "POST",
          headers: { ...requestHeaders, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    expect((await post({ proposalId, decision: "confirm" }, {}))?.status).toBe(401);
    expect((await post({ proposalId, decision: "confirm", windowId }, headers))?.status).toBe(400);
    expect((await post({ proposalId, decision: "always" }, headers))?.status).toBe(400);
    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/projects/memory/proposals/decide", { headers }),
        )
      )?.status,
    ).toBe(400);
    expect(decide).not.toHaveBeenCalled();
  });

  it("admits a host-person-paired Full device with device actor attribution and refuses restricted, guest, and agent-grant principals", async () => {
    const list = vi.fn(() => []);
    const decide = vi.fn(async () => ({ kind: "project-memory-proposal-declined" }));
    const { route } = routeFixtureWithClock({}, undefined, {}, { list, decide });
    const deviceScope = decodeWindowId(pairedDeviceId);

    const makeRemote = (
      path: string,
      principal: ReturnType<typeof createRemoteDevicePrincipal>,
      body?: unknown,
    ) => {
      const req = new Request(`http://127.0.0.1${path}`, {
        method: body === undefined ? "GET" : "POST",
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      });
      bindPrincipalRouteContext(req, { principal, scopeId: deviceScope });
      return req;
    };

    const fullPrincipal = createRemoteDevicePrincipal({
      deviceId: Schema.decodeUnknownSync(DeviceId)(pairedDeviceId),
      hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-000000000799"),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)("00000000-0000-4000-8000-000000000798"),
      credentialGeneration: 1,
      origin: "https://paired.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      admittedBy: "host-person",
    });
    const listed = await route(makeRemote("/api/projects/memory/proposals", fullPrincipal));
    expect(listed?.status).toBe(200);
    expect(list).toHaveBeenCalledWith(deviceScope);

    const decided = await route(
      makeRemote("/api/projects/memory/proposals/decide", fullPrincipal, {
        proposalId,
        decision: "confirm",
      }),
    );
    expect(decided?.status).toBe(200);
    expect(decide).toHaveBeenCalledWith(
      deviceScope,
      { proposalId, decision: "confirm" },
      { kind: "remote-device", actorId: pairedDeviceId, deviceId: pairedDeviceId },
    );

    const refusedPrincipals = [
      createRemoteDevicePrincipal({
        ...fullPrincipal,
        accessLevel: "read-only",
      }),
      createRemoteDevicePrincipal({
        ...fullPrincipal,
        accessLevel: "approve-and-steer",
      }),
      createRemoteDevicePrincipal({
        ...fullPrincipal,
        admittedBy: "hub-roster",
      }),
      createRemoteDevicePrincipal({
        ...fullPrincipal,
        origin: AGENT_ACCESS_ORIGIN,
      }),
    ];
    list.mockClear();
    decide.mockClear();
    for (const principal of refusedPrincipals) {
      expect((await route(makeRemote("/api/projects/memory/proposals", principal)))?.status).toBe(
        403,
      );
      expect(
        (
          await route(
            makeRemote("/api/projects/memory/proposals/decide", principal, {
              proposalId,
              decision: "confirm",
            }),
          )
        )?.status,
      ).toBe(403);
    }
    expect(list).not.toHaveBeenCalled();
    expect(decide).not.toHaveBeenCalled();
  });
});

describe("Project icon route", () => {
  const bytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const found = {
    status: "found",
    bytes,
    mediaType: "image/svg+xml",
    etag: '"2a-1f"',
  } as const;
  const iconUrl = `http://127.0.0.1/api/projects/${projectId}/icon`;
  const headers = { "x-octant-window-capability": capability };

  function iconRoute(result: unknown) {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const read = vi.fn().mockResolvedValue(result);
    const route = createProjectRouteHandler({
      service: {} as never,
      environmentService: {} as never,
      windowAuthorityStore: store,
      icons: { read },
      now: () => 1,
    });
    return { route, read };
  }

  it("serves the icon bytes with headers that keep an SVG from running", async () => {
    const { route, read } = iconRoute(found);

    const response = await route(new Request(iconUrl, { headers }));

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/svg+xml");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response?.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(response?.headers.get("etag")).toBe('"2a-1f"');
    expect(new Uint8Array(await (response as Response).arrayBuffer())).toEqual(bytes);
    expect(response?.headers.get("vary")).toContain("accept");
    expect(read).toHaveBeenCalledWith(
      windowId,
      projectId,
      new Set(["image/svg+xml", "image/png", "image/x-icon"]),
    );
  });

  it("asks only for the types the request says it draws", async () => {
    const { route, read } = iconRoute({ status: "none" });

    const response = await route(
      new Request(iconUrl, { headers: { ...headers, accept: "image/png, image/x-icon" } }),
    );

    expect(response?.status).toBe(404);
    expect(response?.headers.get("vary")).toContain("accept");
    expect(read).toHaveBeenCalledWith(windowId, projectId, new Set(["image/png", "image/x-icon"]));
  });

  it("answers not modified when the person's copy is current", async () => {
    const { route } = iconRoute(found);

    const response = await route(
      new Request(iconUrl, { headers: { ...headers, "if-none-match": '"2a-1f"' } }),
    );

    expect(response?.status).toBe(304);
    expect(await response?.text()).toBe("");
  });

  it("answers a plain 404 when the Project has no icon", async () => {
    const { route } = iconRoute({ status: "none" });

    const response = await route(new Request(iconUrl, { headers }));

    expect(response?.status).toBe(404);
    expect(await response?.json()).toMatchObject({ category: "not-found" });
  });

  it("refuses a request without a window credential and reads nothing", async () => {
    const { route, read } = iconRoute(found);

    const response = await route(new Request(iconUrl));

    expect(response?.status).toBe(401);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses a query string and a malformed Project id", async () => {
    const { route, read } = iconRoute(found);

    expect((await route(new Request(`${iconUrl}?windowId=forged`, { headers })))?.status).toBe(400);
    expect(
      (await route(new Request("http://127.0.0.1/api/projects/%/icon", { headers })))?.status,
    ).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("Project icon change route", () => {
  const iconUrl = `http://127.0.0.1/api/projects/${projectId}/icon`;
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  function changeRoute(options: { reachable?: boolean; refuse?: boolean } = {}) {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const write = vi.fn(async () =>
      options.refuse === true
        ? ({ status: "refused", reason: "not-an-image", message: "Not an image." } as const)
        : ({ status: "stored" } as const),
    );
    const remove = vi.fn(async () => undefined);
    const route = createProjectRouteHandler({
      service: {
        bootstrap: async () => ({
          active: options.reachable === false ? [] : [{ id: projectId }],
        }),
      } as never,
      environmentService: {} as never,
      windowAuthorityStore: store,
      customIcons: { write, remove },
      now: () => 1,
    });
    return { route, write, remove };
  }

  const authed = { "x-octant-window-capability": capability };

  it("copies the image a window on this host sends for a Project it can reach", async () => {
    const { route, write } = changeRoute();

    const response = await route(
      new Request(iconUrl, {
        method: "PUT",
        headers: { ...authed, "content-type": "image/png" },
        body: png,
      }),
    );

    expect(response?.status).toBe(204);
    expect(write).toHaveBeenCalledWith(projectId, png, "image/png");
  });

  it("answers the refusal's message when the file is not an acceptable icon", async () => {
    const { route } = changeRoute({ refuse: true });

    const response = await route(
      new Request(iconUrl, {
        method: "PUT",
        headers: { ...authed, "content-type": "image/png" },
        body: png,
      }),
    );

    expect(response?.status).toBe(400);
    expect(await response?.json()).toMatchObject({ message: "Not an image." });
  });

  it("refuses an image that declares more than 256 KB before reading it", async () => {
    const { route, write } = changeRoute();

    const response = await route(
      new Request(iconUrl, {
        method: "PUT",
        headers: { ...authed, "content-type": "image/png", "content-length": "300000" },
        body: png,
      }),
    );

    expect(response?.status).toBe(413);
    expect(write).not.toHaveBeenCalled();
  });

  it("refuses a window that cannot reach the Project and a request without a credential", async () => {
    const stranger = changeRoute({ reachable: false });
    const anonymous = changeRoute();

    const unreachable = await stranger.route(
      new Request(iconUrl, {
        method: "PUT",
        headers: { ...authed, "content-type": "image/png" },
        body: png,
      }),
    );
    const unauthenticated = await anonymous.route(
      new Request(iconUrl, { method: "PUT", headers: { "content-type": "image/png" }, body: png }),
    );

    expect(unreachable?.status).toBe(404);
    expect(unauthenticated?.status).toBe(401);
    expect(stranger.write).not.toHaveBeenCalled();
    expect(anonymous.write).not.toHaveBeenCalled();
  });

  it("drops the chosen icon with a DELETE", async () => {
    const { route, remove } = changeRoute();

    const response = await route(new Request(iconUrl, { method: "DELETE", headers: authed }));

    expect(response?.status).toBe(204);
    expect(remove).toHaveBeenCalledWith(projectId);
  });

  it("serves which icon it is so the page can offer the folder's own", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createProjectRouteHandler({
      service: {} as never,
      environmentService: {} as never,
      windowAuthorityStore: store,
      icons: {
        read: async () => ({
          status: "found",
          bytes: png,
          mediaType: "image/png",
          etag: '"1-1"',
          source: "custom",
          foundAvailable: false,
        }),
      },
      now: () => 1,
    });

    const response = await route(new Request(iconUrl, { headers: authed }));

    expect(response?.headers.get("x-octant-project-icon-source")).toBe("custom");
    expect(response?.headers.get("x-octant-project-icon-found")).toBe("0");
  });

  it("scans and imports provider folders only for a local window and refuses invalid requests", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const folderId = "11111111-1111-4111-8111-111111111111";
    const scan = vi.fn(async () => ({
      status: "ready" as const,
      groups: [],
      requireGitRepository: true,
      stoppedEarly: false,
      scannedAt: "2026-11-21T10:00:00.000Z" as never,
    }));
    const importFolders = vi.fn(async () => ({
      status: "completed" as const,
      results: [
        {
          folderId: folderId as never,
          status: "created" as const,
          projectId,
          name: "widget",
        },
      ],
    }));
    const route = createProjectRouteHandler({
      service: {} as never,
      environmentService: {} as never,
      windowAuthorityStore: store,
      providerFolderScan: { scan, importFolders },
      now: () => 1,
    });

    const scanResponse = await route(
      new Request("http://127.0.0.1:43120/api/projects/provider-folders/scan", {
        method: "POST",
        headers: authed,
      }),
    );
    expect(scanResponse?.status).toBe(200);
    expect(scan).toHaveBeenCalledWith(windowId, expect.any(AbortSignal));

    const invalidImport = await route(
      new Request("http://127.0.0.1:43120/api/projects/provider-folders/import", {
        method: "POST",
        headers: { ...authed, "content-type": "application/json" },
        body: JSON.stringify({ folderIds: [] }),
      }),
    );
    expect(invalidImport?.status).toBe(400);

    const validImport = await route(
      new Request("http://127.0.0.1:43120/api/projects/provider-folders/import", {
        method: "POST",
        headers: { ...authed, "content-type": "application/json" },
        body: JSON.stringify({ folderIds: [folderId] }),
      }),
    );
    expect(validImport?.status).toBe(200);
    expect(importFolders).toHaveBeenCalledWith(
      windowId,
      { folderIds: [folderId] },
      expect.objectContaining({ kind: "local-user" }),
    );

    const remoteRequest = new Request("http://127.0.0.1:43120/api/projects/provider-folders/scan", {
      method: "POST",
      headers: authed,
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: {
        kind: "remote-device",
        deviceId: "99999999-9999-4999-8999-999999999999" as never,
        sessionId: "remote-session",
        trust: "paired",
        scopes: ["control"],
      } as never,
      scopeId: windowId,
    });
    const remoteResponse = await route(remoteRequest);
    expect(remoteResponse?.status).toBe(403);
  });

  it("lists to a hub-introduced device only the Code Projects the member's Act item names", async () => {
    const named = decodeProjectId("00000000-0000-4000-8000-000000000710");
    const unnamed = decodeProjectId("00000000-0000-4000-8000-000000000711");
    const chat = decodeProjectId("00000000-0000-4000-8000-000000000712");
    const summary = (id: typeof named, type: "code" | "chat") => ({ id, type, name: String(id) });
    const projects = [summary(named, "code"), summary(unnamed, "code"), summary(chat, "chat")];
    const available = (id: typeof named) => ({
      projectId: id,
      observedAt: "2026-11-22T00:00:00.000Z",
      status: "available",
    });
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createProjectRouteHandler({
      service: {
        bootstrap: vi.fn(() => ({
          active: projects,
          archived: [],
          availability: [available(named), available(unnamed), available(chat)],
          memory: [],
        })),
        search: vi.fn(() => projects),
      } as never,
      environmentService: {} as never,
      windowAuthorityStore: store,
      now: () => 1,
      hubActScope: () =>
        hubActScopeFromSpokeLink({
          status: () =>
            ({
              membership: "member",
              grant: { items: ["roster", "introduce", "act"], actProjects: [named] },
            }) as never,
        }),
    });
    const from = (path: string, admittedBy: "hub-roster" | "host-person") => {
      const remote = new Request(`http://127.0.0.1${path}`, {
        headers: { "x-octant-window-capability": capability },
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: pairedDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "00000000-0000-4000-8000-000000000713" as never,
          admittedBy,
        }),
        scopeId: windowId,
      });
      return remote;
    };
    const ids = (values: ReadonlyArray<{ readonly id?: unknown; readonly projectId?: unknown }>) =>
      values.map((value) => String(value.id ?? value.projectId));

    const bootstrap = await (await route(from("/api/projects/bootstrap", "hub-roster")))?.json();
    expect(ids(bootstrap.active)).toEqual([String(named), String(chat)]);
    expect(ids(bootstrap.availability)).toEqual([String(named), String(chat)]);
    const search = await (await route(from("/api/projects/search?q=", "hub-roster")))?.json();
    expect(ids(search)).toEqual([String(named), String(chat)]);
    // A device the member's own person paired is that person and reads every Project.
    const paired = await (await route(from("/api/projects/bootstrap", "host-person")))?.json();
    expect(ids(paired.active)).toEqual(ids(projects));
  });

  it("keeps GitHub login discovery and changes local, with a fresh admission for the write", async () => {
    const profile = { host: "github.com", login: "work" };
    const choices = { status: "ready", profiles: [profile] };
    const githubLogins = vi.fn(async () => choices);
    const executeProject = vi.fn(async () => ({
      kind: "code-project-github-profile-changed",
      project: project(),
    }));
    const route = routeFixture({ githubLogins, executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const command = {
      kind: "change-code-project-github-profile",
      projectId,
      expectedVersion: 1,
      githubProfile: profile,
    };
    const read = () =>
      new Request("http://127.0.0.1/api/projects/" + projectId + "/github-logins", { headers });
    const save = (body: unknown) =>
      new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    for (const request of [read(), save(command)]) {
      bindPrincipalRouteContext(request, {
        principal: { kind: "remote-device" } as never,
        scopeId: windowId,
      });
      expect((await route(request))?.status).toBe(403);
    }
    expect(githubLogins).not.toHaveBeenCalled();
    expect(executeProject).not.toHaveBeenCalled();
    expect(await (await route(read()))?.json()).toEqual(choices);
    expect(
      (await route(save({ ...command, githubProfile: { ...profile, token: "never" } })))?.status,
    ).toBe(400);
    expect(executeProject).not.toHaveBeenCalled();
    expect((await route(save(command)))?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      command,
      localUser,
      expect.objectContaining({ admissionCurrent: expect.any(Function) }),
    );
  });

  it("refuses Project hook edits from a device paired by the host's own person", async () => {
    const executeProject = vi.fn();
    const route = routeFixture({ executeProject });
    const request = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "set-project-hooks", projectId, expectedVersion: 1, hooks: [] }),
    });
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: pairedDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000714" as never,
        admittedBy: "host-person",
      }),
      scopeId: windowId,
    });
    expect((await route(request))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();
  });

  it("admits a person-paired device and local window on change-project-linear-target while refusing hub-introduced and restricted devices", async () => {
    const executeProject = vi.fn(() => ({
      kind: "project-linear-target-changed",
      project: project(),
    }));
    const route = routeFixture({ executeProject });
    const headers = {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
    };
    const commandBody = JSON.stringify({
      kind: "change-project-linear-target",
      projectId,
      expectedVersion: 1,
      linearTarget: { teamId: "team-1", teamKey: "ENG", teamName: "Engineering" },
    });

    const hubIntroduced = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: commandBody,
    });
    bindPrincipalRouteContext(hubIntroduced, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: pairedDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000714" as never,
        admittedBy: "hub-roster",
      }),
      scopeId: windowId,
    });
    expect((await route(hubIntroduced))?.status).toBe(403);

    const restricted = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: commandBody,
    });
    bindPrincipalRouteContext(restricted, {
      principal: { kind: "remote-device" } as never,
      scopeId: windowId,
    });
    expect((await route(restricted))?.status).toBe(403);
    expect(executeProject).not.toHaveBeenCalled();

    const personPaired = new Request("http://127.0.0.1/api/projects/commands", {
      method: "POST",
      headers,
      body: commandBody,
    });
    bindPrincipalRouteContext(personPaired, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: pairedDeviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "00000000-0000-4000-8000-000000000715" as never,
        admittedBy: "host-person",
      }),
      scopeId: windowId,
    });
    expect((await route(personPaired))?.status).toBe(200);

    const localResponse = await route(
      new Request("http://127.0.0.1/api/projects/commands", {
        method: "POST",
        headers,
        body: commandBody,
      }),
    );
    expect(localResponse?.status).toBe(200);
    expect(executeProject).toHaveBeenCalledWith(
      windowId,
      expect.objectContaining({
        kind: "change-project-linear-target",
        projectId,
      }),
      localUser,
    );
  });

  it("authenticates project repository discovery requests and rejects unauthenticated or malformed calls", async () => {
    const discovered = {
      projectId,
      repositories: [],
      workspaceFolders: [],
      truncated: false,
    };
    const listRepositories = vi.fn().mockResolvedValue(discovered);
    const { route } = routeFixtureWithClock({}, undefined, {}, undefined, listRepositories);

    const unauthorized = await route(
      new Request(`http://127.0.0.1/api/projects/${projectId}/repositories`),
    );
    expect(unauthorized?.status).toBe(401);

    const invalid = await route(
      new Request("http://127.0.0.1/api/projects/not-a-uuid/repositories", {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(invalid?.status).toBe(400);

    const response = await route(
      new Request(`http://127.0.0.1/api/projects/${projectId}/repositories`, {
        headers: { "x-octant-window-capability": capability },
      }),
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(discovered);
    expect(listRepositories).toHaveBeenCalledWith(windowId, projectId, expect.any(AbortSignal));
  });
});

function routeFixture(
  overrides: Record<string, unknown>,
  environmentOverrides: Record<string, unknown> = {},
) {
  return routeFixtureWithClock(overrides, undefined, environmentOverrides).route;
}

function routeFixtureWithClock(
  overrides: Record<string, unknown> = {},
  maxRequestBodySize?: number,
  environmentOverrides: Record<string, unknown> = {},
  memoryProposals?: Record<string, unknown>,
  listRepositories?: (
    windowId: unknown,
    projectId: unknown,
    signal?: AbortSignal,
  ) => Promise<unknown>,
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const now = { value: 1 };
  const service = {
    bootstrap: vi.fn(() => ({ active: [], archived: [], availability: [], memory: [] })),
    search: vi.fn(() => []),
    executeProject: vi.fn(() => ({ kind: "chat-project-created", project: project() })),
    memory: vi.fn(() => ({ projectId, active: [], history: [] })),
    executeMemory: vi.fn(() => ({ kind: "memory-entry-created", entry: memoryEntry() })),
    ...overrides,
  } as never;
  const environmentService = {
    observe: vi.fn(),
    ...environmentOverrides,
  } as never;
  return {
    route: createProjectRouteHandler({
      service,
      environmentService,
      windowAuthorityStore: store,
      now: () => now.value,
      ...(maxRequestBodySize === undefined ? {} : { maxRequestBodySize }),
      ...(memoryProposals === undefined ? {} : { memoryProposals: memoryProposals as never }),
      ...(listRepositories === undefined ? {} : { listRepositories: listRepositories as never }),
    }),
    now,
  };
}

function memoryEntry() {
  return {
    id: entryId,
    projectId,
    kind: "fact",
    content: "Explicit",
    provenance: { kind: "user-authored" },
    author: {
      kind: "local-user",
      actorId: "00000000-0000-4000-8000-000000000001",
    },
    status: "active",
    version: 1,
    createdAt: "2026-07-14T10:00:00.000Z",
    updatedAt: "2026-07-14T10:00:00.000Z",
  };
}

function project() {
  return {
    id: projectId,
    type: "chat",
    name: "Chat",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: "2026-07-14T10:00:00.000Z",
    updatedAt: "2026-07-14T10:00:00.000Z",
  };
}
