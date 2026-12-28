import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { AGENT_ACCESS_ORIGIN } from "./clientPrincipal";
import {
  decodeThreadWithFolderGrant,
  decodeThreadId,
  decodeProjectId,
  decodeWindowId,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { createFolderThreadRouteHandler } from "./folderThreadRoutes";
import type { HubGrant } from "@octant/contracts";
import type { ThreadReadState } from "@octant/domain/thread-read-policy";
import { hubActScopeFromSpokeLink, type HubActScopePort } from "./hub/hubActScope";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const windowId = decodeWindowId("73000000-0000-4000-8000-000000000001");
const projectId = decodeProjectId("73000000-0000-4000-8000-000000000002");
const threadId = decodeThreadId("73000000-0000-4000-8000-000000000003");
const now = "2026-07-26T22:00:00.000Z";

describe("Folder thread routes", () => {
  it("returns only a changed live step, then reports a thread leaving navigation", async () => {
    const other = { ...thread(), id: decodeThreadId("73000000-0000-4000-8000-000000000005") };
    let tool = "Read";
    let present = true;
    const route = routeFixture({
      navigation: async () => ({
        threads: present ? [other, thread()] : [other],
        runtime: present ? [{ threadId, executing: true, liveStep: { kind: "tool", tool } }] : [],
      }),
    });
    const read = async (changes: string) => {
      const response = await route(request(`/api/work/navigation?changes=${changes}`));
      expect(response?.status).toBe(200);
      return (await response?.json()) as { readonly cursor: string };
    };
    const first = await read("start");
    expect(first).toMatchObject({ kind: "full", value: { threads: [other, thread()] } });
    tool = "Edit";
    const step = await read(first.cursor);
    expect(step).toMatchObject({
      kind: "delta",
      base: first.cursor,
      value: { threads: [], runtime: [{ threadId, liveStep: { tool } }] },
    });
    present = false;
    expect(await read(step.cursor)).toMatchObject({
      kind: "delta",
      value: { threads: [], runtime: [] },
      removed: { threads: [threadId], runtime: [threadId] },
    });
  });

  it("returns an authenticated folder thread bootstrap", async () => {
    const bootstrap = vi.fn(async () => ({ threads: [thread()], runtime: [] }));
    const route = routeFixture({ bootstrap });

    const response = await route(request("/api/work/threads/bootstrap"));

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ threads: [thread()], runtime: [] });
    expect(bootstrap).toHaveBeenCalledWith(windowId);
  });

  it("adds the host person's read position to Work bootstrap rows for their own window and gives a hub guest neither field", async () => {
    const runtime = [{ threadId, executing: false }];
    const activity = [{ threadId, lastSequence: 9 }];
    const bootstrap = vi.fn(async () => ({ threads: [thread()], runtime, activity }));
    let lookups = 0;
    const route = routeFixture({ bootstrap }, undefined, () => {
      lookups += 1;
      return new Map([[threadId, { readThrough: 5, markedUnread: true }]]);
    });

    const own = await route(request("/api/work/threads/bootstrap"));
    expect(await own?.json()).toMatchObject({
      runtime: [{ threadId, readThrough: 5, markedUnread: true }],
      activity: [{ threadId, lastSequence: 9, readThrough: 5, markedUnread: true }],
    });
    // One lookup serves both lists: each lookup is a query.
    expect(lookups).toBe(1);

    const guest = request("/api/work/threads/bootstrap");
    bindPrincipalRouteContext(guest, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "73000000-0000-4000-8000-000000000030" as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "73000000-0000-4000-8000-000000000031" as never,
        admittedBy: "hub-roster",
      }),
      scopeId: "73000000-0000-4000-8000-000000000030" as never,
    });
    const refused = await (await route(guest))?.json();
    expect(refused.runtime[0]).not.toHaveProperty("readThrough");
    expect(refused.runtime[0]).not.toHaveProperty("markedUnread");
    expect(refused.activity[0]).not.toHaveProperty("readThrough");
    // A caller that gets no read state runs no lookup.
    expect(lookups).toBe(1);
  });

  it("returns projection-only Work navigation for the authenticated window", async () => {
    const navigation = vi.fn(async () => ({ threads: [thread()], runtime: [] }));
    const route = routeFixture({ navigation });

    const response = await route(request("/api/work/navigation"));

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ threads: [thread()], runtime: [] });
    expect(navigation).toHaveBeenCalledWith(windowId);
  });

  it("answers Work settings to a window and a paired device without the thread list, and refuses a query", async () => {
    const settings = {
      defaultAccess: "ask-first",
      version: 2,
      updatedAt: "2026-07-19T12:00:00.000Z",
    };
    const bootstrap = vi.fn();
    const readSettings = vi.fn(() => settings);
    const route = routeFixture({ settings: readSettings, bootstrap });
    const deviceId = "73000000-0000-4000-8000-000000000050";
    const remote = request("/api/work/settings");
    bindPrincipalRouteContext(remote, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: deviceId as never,
        credentialGeneration: 1,
        origin: "https://octant.invalid",
        admittedBy: "host-person",
        accessLevel: "read-only",
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "73000000-0000-4000-8000-000000000051" as never,
      }),
      scopeId: deviceId as never,
      abortSignal: new AbortController().signal,
    });

    for (const asked of [request("/api/work/settings"), remote]) {
      const response = await route(asked);
      expect(response?.status).toBe(200);
      expect(await response?.json()).toEqual(settings);
    }
    expect((await route(request("/api/work/settings?include=threads")))?.status).toBe(400);
    expect((await route(new Request("http://127.0.0.1/api/work/settings")))?.status).toBe(401);
    expect(readSettings).toHaveBeenCalledTimes(2);
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("pages archived folder threads through the archive read and refuses a limit above 100 or a stray query", async () => {
    const archivedThreads = vi.fn(async () => ({ threads: [thread()], nextCursor: "next" }));
    const route = routeFixture({ archivedThreads });

    const page = await route(request("/api/work/threads/archived?limit=100&before=cursor-1"));
    const defaulted = await route(request("/api/work/threads/archived"));

    expect(page?.status).toBe(200);
    expect(await page?.json()).toMatchObject({ nextCursor: "next" });
    expect(archivedThreads).toHaveBeenNthCalledWith(1, windowId, {
      limit: 100,
      before: "cursor-1",
    });
    expect(defaulted?.status).toBe(200);
    expect(archivedThreads).toHaveBeenNthCalledWith(2, windowId, { limit: 50 });
    for (const refused of [
      "/api/work/threads/archived?limit=101",
      "/api/work/threads/archived?limit=0",
      "/api/work/threads/archived?extra=1",
    ]) {
      expect((await route(request(refused)))?.status).toBe(400);
    }
    expect(archivedThreads).toHaveBeenCalledTimes(2);
  });

  it("answers one folder thread by id and refuses a query on it", async () => {
    const read = vi.fn(async () => thread());
    const route = routeFixture({ thread: read });
    const id = String(thread().id);

    const response = await route(request(`/api/work/threads/${id}`));
    const refused = await route(request(`/api/work/threads/${id}?x=1`));

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ thread: thread() });
    expect(read).toHaveBeenCalledWith(windowId, id);
    expect(refused?.status).toBe(400);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("executes folder thread commands for an authenticated window", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created", thread: thread() }));
    const route = routeFixture({ execute });
    const command = {
      kind: THREAD_COMMAND.folder.create,
      threadId,
      projectId,
      title: "Draft brief",
      providerInstanceId: "73000000-0000-4000-8000-000000000004",
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: "72000000-0000-4000-8000-000000000008",
    };

    const response = await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({ kind: "thread-created", thread: thread() });
    expect(execute).toHaveBeenCalledWith(windowId, command, {
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    });
  });

  it("refuses a paired device turning on Claude artifacts for a thread, and lets it choose Canvas", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000020";
    const fromDevice = (documentDelivery: "canvas" | "native-artifacts") => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.folder.changeDocumentDelivery,
          threadId,
          expectedVersion: 1,
          documentDelivery,
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000021" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    const refused = await route(fromDevice("native-artifacts"));
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice("canvas")))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("lets a hub-introduced device start a folder thread only in a Project the member's Act item names", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created", thread: thread() }));
    const grant: { current: HubGrant } = {
      current: { items: ["act"], actProjects: [projectId as never] },
    };
    const route = routeFixture(
      { execute },
      hubActScopeFromSpokeLink({
        status: () => ({ membership: "member", grant: grant.current }) as never,
      }),
    );
    const remoteDeviceId = "73000000-0000-4000-8000-000000000030";
    const create = {
      kind: THREAD_COMMAND.folder.create,
      threadId,
      projectId,
      title: "Draft brief",
      providerInstanceId: "73000000-0000-4000-8000-000000000004",
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: "72000000-0000-4000-8000-000000000008",
    };
    const fromIntroduced = (command: Record<string, unknown> = create) => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000031" as never,
          admittedBy: "hub-roster",
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    expect((await route(fromIntroduced()))?.status).toBe(200);
    // A fork lands in its source's Project, which the route does not read, so
    // even with Act naming a Project a fork from such a device is refused.
    const forked = await route(
      fromIntroduced({
        kind: THREAD_COMMAND.folder.fork,
        threadId: "73000000-0000-4000-8000-000000000040",
        sourceThreadId: threadId,
        throughRequestId: "73000000-0000-4000-8000-000000000041",
        title: "Draft brief, again",
      }),
    );
    expect(forked?.status).toBe(403);
    expect(await forked?.json()).toMatchObject({
      message:
        "A device the hub introduced cannot fork a thread on this computer while it is in a hub.",
    });
    grant.current = { items: ["act"], actProjects: [] };
    const refused = await route(fromIntroduced());
    expect(refused?.status).toBe(403);
    expect(await refused?.json()).toMatchObject({
      message:
        "This computer's Act item for its hub does not name this Project, so a device the hub introduced cannot start threads in it here.",
    });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("lets a device the host's own person paired raise a folder thread and the Work default to Full access, and an agent grant's session what its own guard admitted", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000020";
    const from = (
      command: Record<string, unknown>,
      principal: { readonly origin: string; readonly admittedBy?: "host-person" | "hub-roster" },
    ) => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000021" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const raiseThread = {
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId,
      expectedVersion: 1,
      access: "full-access",
    };
    const raiseDefault = {
      kind: THREAD_COMMAND.folder.updateSettings,
      expectedVersion: 1,
      defaultAccess: "full-access",
    };
    const paired = { origin: "https://octant.invalid", admittedBy: "host-person" } as const;

    expect((await route(from(raiseThread, paired)))?.status).toBe(200);
    expect((await route(from(raiseDefault, paired)))?.status).toBe(200);
    expect((await route(from(raiseThread, { origin: AGENT_ACCESS_ORIGIN })))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(3);
    // The device is who the journal names; a local window's change stays the local user's.
    expect(execute).toHaveBeenNthCalledWith(1, remoteDeviceId, expect.anything(), {
      actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId },
    });
    await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(raiseThread),
      }),
    );
    expect(execute).toHaveBeenNthCalledWith(4, expect.anything(), expect.anything(), {
      actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
    });
    execute.mockClear();
    expect((await route(from(raiseThread, paired)))?.status).toBe(200);
    expect((await route(from(raiseDefault, paired)))?.status).toBe(200);
    expect((await route(from(raiseThread, { origin: AGENT_ACCESS_ORIGIN })))?.status).toBe(200);

    expect(
      (
        await route(
          from(raiseThread, { origin: "https://octant.invalid", admittedBy: "hub-roster" }),
        )
      )?.status,
    ).toBe(403);
    expect(execute).toHaveBeenCalledTimes(3);
    // The per-run flag is the person's own on `octant agent`: no device and
    // no agent grant sets it, while a local window may.
    const runFlag = { ...raiseThread, fullAccessRunFlag: true };
    expect((await route(from(runFlag, paired)))?.status).toBe(403);
    expect((await route(from(runFlag, { origin: AGENT_ACCESS_ORIGIN })))?.status).toBe(403);
    const createRunFlag = {
      kind: THREAD_COMMAND.folder.create,
      threadId,
      projectId,
      title: "Draft brief",
      providerInstanceId: "73000000-0000-4000-8000-000000000004",
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: "72000000-0000-4000-8000-000000000008",
      access: "full-access",
      fullAccessRunFlag: true,
    };
    expect((await route(from(createRunFlag, paired)))?.status).toBe(403);
    expect(execute).toHaveBeenCalledTimes(3);
    const local = await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(runFlag),
      }),
    );
    expect(local?.status).toBe(200);
    const localCreate = await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(createRunFlag),
      }),
    );
    expect(localCreate?.status).toBe(200);
    expect(execute).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: THREAD_COMMAND.folder.create, fullAccessRunFlag: true }),
      { actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" } },
    );
  });

  it("takes the model a thread's agents run on only from the person, at a change and at a start", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000020";
    const post = (command: Record<string, unknown>) =>
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
    const from = (
      command: Record<string, unknown>,
      principal: { readonly origin: string; readonly admittedBy?: "host-person" | "hub-roster" },
    ) => {
      const remote = post(command);
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000021" as never,
          ...principal,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const create = {
      kind: THREAD_COMMAND.folder.create,
      threadId,
      projectId,
      title: "Draft brief",
      providerInstanceId: "73000000-0000-4000-8000-000000000004",
      modelId: "model-a",
      hostId: "local",
      bindingRevisionId: "72000000-0000-4000-8000-000000000008",
    };
    const commands = [
      {
        kind: THREAD_COMMAND.folder.setHelperModel,
        threadId,
        expectedVersion: 1,
        helperModel: { kind: "thread-model" },
      },
      // Returning to Use Settings is the person's change too.
      { kind: THREAD_COMMAND.folder.setHelperModel, threadId, expectedVersion: 1 },
      { ...create, helperModel: { kind: "thread-model" } },
    ];
    for (const command of commands) {
      for (const principal of [
        { origin: "https://octant.invalid", admittedBy: "hub-roster" },
        { origin: "https://octant.invalid" },
        { origin: AGENT_ACCESS_ORIGIN },
      ] as const) {
        const refused = await route(from(command, principal));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toEqual({
          category: "unauthorized",
          message:
            "Only you, from a window or a device you paired, can choose the model a thread's agents run on.",
        });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    for (const command of commands) {
      for (const person of [
        post(command),
        from(command, { origin: "https://octant.invalid", admittedBy: "host-person" }),
      ]) {
        expect((await route(person))?.status).toBe(200);
        expect(execute).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({ kind: command.kind }),
          expect.objectContaining({ fromPerson: true }),
        );
      }
    }
    // Only a command that sets the choice carries the mark.
    expect((await route(post(create)))?.status).toBe(200);
    expect((execute.mock.lastCall as ReadonlyArray<unknown> | undefined)?.[2]).not.toHaveProperty(
      "fromPerson",
    );
  });

  it("refuses a hub-introduced device raising a folder thread or the Work default to Full access, and lets it lower one", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000020";
    const fromDevice = (command: Record<string, unknown>) => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000021" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const access = (level: string) => ({
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId,
      expectedVersion: 1,
      access: level,
    });

    for (const raise of [
      access("full-access"),
      {
        kind: THREAD_COMMAND.folder.create,
        threadId,
        projectId: thread().projectId,
        title: "New",
        providerInstanceId: thread().providerInstanceId,
        modelId: thread().modelId,
        bindingRevisionId: "72000000-0000-4000-8000-000000000008",
        hostId: "local",
        access: "full-access",
      },
      {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 1,
        defaultAccess: "full-access",
      },
    ]) {
      const refused = await route(fromDevice(raise));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice(access("ask-first"))))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();

    const local = await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(access("full-access")),
      }),
    );
    expect(local?.status).toBe(200);
  });

  it("refuses a hub-introduced device turning Strict off for a folder thread or as Work's default, and lets it turn Strict on", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000030";
    const fromDevice = (command: Record<string, unknown>) => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000031" as never,
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    const strict = (value: boolean | null) => ({
      kind: THREAD_COMMAND.folder.changeAccess,
      threadId,
      expectedVersion: 1,
      access: "ask-first",
      strict: value,
    });

    for (const loosen of [
      strict(false),
      strict(null),
      {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 1,
        defaultAccess: "ask-first",
        defaultStrict: false,
      },
    ]) {
      const refused = await route(fromDevice(loosen));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice(strict(true))))?.status).toBe(200);
    expect(execute).toHaveBeenCalledOnce();
  });

  it("lets a device the host's own person paired change Strict, restart continuation and account choices, as that device, and refuses any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000040";
    const commands = [
      {
        kind: THREAD_COMMAND.folder.changeAccess,
        threadId,
        expectedVersion: 1,
        access: "ask-first",
        strict: false,
      },
      {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 1,
        defaultAccess: "ask-first",
        defaultStrict: false,
      },
      {
        kind: THREAD_COMMAND.folder.setRestartContinuation,
        threadId,
        expectedVersion: 1,
        continueAfterRestart: false,
      },
      {
        kind: THREAD_COMMAND.folder.updateSettings,
        expectedVersion: 1,
        defaultAccess: "ask-first",
        restartContinuation: false,
      },
      {
        kind: THREAD_COMMAND.folder.moveAccount,
        threadId,
        expectedVersion: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000042",
      },
      {
        kind: THREAD_COMMAND.folder.setUsageLimitHandoff,
        threadId,
        expectedVersion: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000042",
      },
    ];
    const from = (command: unknown, admittedBy?: "host-person" | "hub-roster") => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000041" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const command of commands) {
      for (const restricted of [undefined, "hub-roster"] as const) {
        const refused = await route(from(command, restricted));
        expect(refused?.status).toBe(403);
        expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
      }
    }
    expect(execute).not.toHaveBeenCalled();

    for (const command of commands) {
      expect((await route(from(command, "host-person")))?.status).toBe(200);
      expect(execute).toHaveBeenLastCalledWith(
        remoteDeviceId,
        expect.objectContaining({ kind: command.kind }),
        { actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId } },
      );
    }
    expect(execute).toHaveBeenCalledTimes(commands.length);
  });

  it("lets a device the host's own person paired change Wake when a message arrives for a folder thread, as that device, and refuses any other device", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-updated", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000040";
    const command = {
      kind: THREAD_COMMAND.folder.setMessageWake,
      threadId,
      expectedVersion: 1,
      wake: true,
    };
    const from = (admittedBy?: "host-person" | "hub-roster") => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000041" as never,
          ...(admittedBy === undefined ? {} : { admittedBy }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };
    for (const restricted of [undefined, "hub-roster"] as const) {
      const refused = await route(from(restricted));
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(from("host-person")))?.status).toBe(200);
    expect(execute).toHaveBeenLastCalledWith(
      remoteDeviceId,
      expect.objectContaining({ kind: THREAD_COMMAND.folder.setMessageWake }),
      { actor: { kind: "remote-device", actorId: remoteDeviceId, deviceId: remoteDeviceId } },
    );

    const local = await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(command),
      }),
    );
    expect(local?.status).toBe(200);
  });

  it("refuses a paired device starting a thread from a terminal session on this host", async () => {
    const execute = vi.fn(async () => ({ kind: "thread-created", thread: thread() }));
    const route = routeFixture({ execute });
    const remoteDeviceId = "73000000-0000-4000-8000-000000000030";
    const fromDevice = (
      withSession: boolean,
      options?: {
        readonly admittedBy?: "host-person" | "hub-roster";
        readonly accessLevel?: "approve-and-steer" | "read-only";
      },
    ) => {
      const remote = request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.folder.create,
          threadId,
          projectId,
          title: "Draft brief",
          providerInstanceId: "73000000-0000-4000-8000-000000000004",
          modelId: "model-a",
          hostId: "local",
          bindingRevisionId: "72000000-0000-4000-8000-000000000008",
          ...(withSession
            ? {
                terminalSession: {
                  provider: "claude",
                  sessionId: "0b4c1f2e-1111-4111-8111-111111111111",
                },
              }
            : {}),
        }),
      });
      bindPrincipalRouteContext(remote, {
        principal: createRemoteDevicePrincipal({
          hostId: "local" as never,
          deviceId: remoteDeviceId as never,
          credentialGeneration: 1,
          origin: "https://octant.invalid",
          protocolVersion: 1,
          capabilityDigest: "b".repeat(64),
          sessionId: "73000000-0000-4000-8000-000000000031" as never,
          ...(options?.admittedBy === undefined ? {} : { admittedBy: options.admittedBy }),
          ...(options?.accessLevel === undefined ? {} : { accessLevel: options.accessLevel }),
        }),
        scopeId: remoteDeviceId as never,
      });
      return remote;
    };

    for (const denied of [
      fromDevice(true),
      fromDevice(true, { admittedBy: "hub-roster" }),
      fromDevice(true, { admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      fromDevice(true, { admittedBy: "host-person", accessLevel: "read-only" }),
    ]) {
      const refused = await route(denied);
      expect(refused?.status).toBe(403);
      expect(await refused?.json()).toMatchObject({ category: "unauthorized" });
    }
    expect(execute).not.toHaveBeenCalled();

    expect((await route(fromDevice(true, { admittedBy: "host-person" })))?.status).toBe(200);
    expect((await route(fromDevice(false)))?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("answers Work message search for the authenticated window and refuses any other query key, method, or a missing capability", async () => {
    const payload = {
      query: "release",
      hits: [
        {
          threadId,
          turnId: "73000000-0000-4000-8000-000000000009",
          title: "Draft brief",
          lifecycle: "active",
          projectId,
          snippet: "the release date",
          matchRanges: [{ start: 4, end: 11 }],
        },
      ],
      truncated: false,
    };
    const searchTranscript = vi.fn(async () => payload);
    const route = routeFixture({ searchTranscript });

    const response = await route(request("/api/work/transcript-search?q=release"));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(payload);
    expect(searchTranscript).toHaveBeenCalledWith(windowId, "release");

    expect((await route(request("/api/work/transcript-search?q=a&scope=all")))?.status).toBe(400);
    expect(
      (await route(request("/api/work/transcript-search?q=a", { method: "POST" })))?.status,
    ).toBe(400);
    expect(
      (await route(new Request("http://127.0.0.1/api/work/transcript-search?q=a")))?.status,
    ).toBe(401);
    expect(searchTranscript).toHaveBeenCalledOnce();
  });

  it("answers unavailable for Work message search on a host that keeps none", async () => {
    const response = await routeFixture({})(request("/api/work/transcript-search?q=release"));
    expect(response?.status).toBe(503);
    expect(await response?.json()).toMatchObject({ category: "unavailable" });
  });

  it("rejects missing capability and caller-supplied window identity", async () => {
    const route = routeFixture({});

    expect((await route(new Request("http://127.0.0.1/api/work/threads/bootstrap")))?.status).toBe(
      401,
    );
    expect((await route(new Request("http://127.0.0.1/api/work/navigation")))?.status).toBe(401);

    expect(
      (
        await route(
          request(`/api/work/navigation?windowId=${encodeURIComponent(String(windowId))}`),
        )
      )?.status,
    ).toBe(400);

    expect(
      (
        await route(
          request(`/api/work/threads/bootstrap?windowId=${encodeURIComponent(String(windowId))}`),
        )
      )?.status,
    ).toBe(400);

    expect(
      (
        await route(
          request("/api/work/threads/commands", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              kind: THREAD_COMMAND.folder.rename,
              threadId,
              expectedVersion: 1,
              title: "Renamed",
              windowId,
            }),
          }),
        )
      )?.status,
    ).toBe(400);
  });

  it("queries the folder thread Board for an authenticated window", async () => {
    const view = {
      version: 1,
      query: { version: 1, statuses: ["ready", "in-progress", "waiting", "done"] },
      cards: [],
      generatedAt: now,
    };
    const queryBoard = vi.fn(() => view);
    const route = routeFixture({ queryBoard });

    expect(
      (
        await route(
          new Request("http://127.0.0.1/api/work/board", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ version: 1 }),
          }),
        )
      )?.status,
    ).toBe(401);

    const response = await route(
      request("/api/work/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1, statuses: ["waiting"] }),
      }),
    );

    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual(view);
    expect(queryBoard).toHaveBeenCalledWith(windowId, { version: 1, statuses: ["waiting"] });
  });

  it("rejects an invalid Work board query and caller-supplied window identity", async () => {
    const queryBoard = vi.fn(() => ({
      version: 1,
      query: { version: 1 },
      cards: [],
      generatedAt: now,
    }));
    const route = routeFixture({ queryBoard });

    expect(
      (
        await route(
          request("/api/work/board", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ version: 1, statuses: ["blocked"] }),
          }),
        )
      )?.status,
    ).toBe(400);
    expect(queryBoard).not.toHaveBeenCalled();

    expect(
      (
        await route(
          request("/api/work/board", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ version: 1, windowId }),
          }),
        )
      )?.status,
    ).toBe(400);
    expect(queryBoard).not.toHaveBeenCalled();
  });

  it("reports the board unavailable when no board service is mounted", async () => {
    const route = routeFixture({});
    const response = await route(
      request("/api/work/board", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: 1 }),
      }),
    );
    expect(response?.status).toBe(503);
  });

  it("maps folder thread failures to typed HTTP responses", async () => {
    const execute = vi.fn(async () => {
      throw {
        failure: {
          category: "stale",
          message: "Thread changed. Reload and try again.",
        },
      };
    });
    const route = routeFixture({ execute });

    const response = await route(
      request("/api/work/threads/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: THREAD_COMMAND.folder.changeLifecycle,
          threadId,
          expectedVersion: 1,
          lifecycle: "archived",
        }),
      }),
    );

    expect(response?.status).toBe(409);
    expect(await response?.json()).toEqual({
      category: "stale",
      message: "Thread changed. Reload and try again.",
    });
  });

  it("serves Work coordinator reads and person-only designation and proposal routes, refusing agent and remote-device principals", async () => {
    const proposalId = "73000000-0000-4000-8000-000000000099";
    const readCoordinator = vi.fn(() => ({
      designation: { kind: "none" as const, projectId, updatedAt: now },
      designationVersion: 0,
      proposals: [],
    }));
    const executeCoordinator = vi.fn(() => ({
      status: "designated" as const,
      designation: {
        kind: "designated" as const,
        projectId,
        coordinatorThreadId: threadId,
        designatedAt: now,
      },
      designationVersion: 1,
    }));
    const executeCoordinatorProposal = vi.fn(async () => ({
      status: "declined" as const,
      proposal: {
        id: proposalId,
        projectId,
        coordinatorThreadId: threadId,
        title: "Draft brief",
        intent: "Write brief",
        status: "declined" as const,
        proposedAt: now,
        resolvedAt: now,
      },
    }));
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: 0 });
    const route = createFolderThreadRouteHandler({
      service: {
        bootstrap: vi.fn(async () => ({ threads: [], runtime: [] })),
        navigation: vi.fn(async () => ({ threads: [], runtime: [] })),
        execute: vi.fn(async () => ({ kind: "thread-updated", thread: thread() })),
        readCoordinator,
        executeCoordinator,
        executeCoordinatorProposal,
      } as never,
      windowAuthorityStore: store,
      now: () => 1,
    });

    const getRes = await route(request(`/api/work/coordinator/${projectId}`));
    expect(getRes?.status).toBe(200);
    expect(readCoordinator).toHaveBeenCalledWith(windowId, projectId);

    const designateRes = await route(
      request("/api/work/coordinator/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "designate-work-coordinator-thread",
          projectId,
          threadId,
          expectedVersion: 0,
        }),
      }),
    );
    expect(designateRes?.status).toBe(200);
    expect(executeCoordinator).toHaveBeenCalledOnce();

    // Rejects client-supplied windowId.
    const spoofedRes = await route(
      request("/api/work/coordinator/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "designate-work-coordinator-thread",
          projectId,
          threadId,
          expectedVersion: 0,
          windowId,
        }),
      }),
    );
    expect(spoofedRes?.status).toBe(400);

    // Refuses an agent principal trying to designate a coordinator.
    const agentReq = request("/api/work/coordinator/commands", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: "designate-work-coordinator-thread",
        projectId,
        threadId,
        expectedVersion: 0,
      }),
    });
    bindPrincipalRouteContext(agentReq, {
      principal: createRemoteDevicePrincipal({
        hostId: "local" as never,
        deviceId: "73000000-0000-4000-8000-000000000020" as never,
        credentialGeneration: 1,
        origin: AGENT_ACCESS_ORIGIN,
        protocolVersion: 1,
        capabilityDigest: "b".repeat(64),
        sessionId: "73000000-0000-4000-8000-000000000021" as never,
      }),
      scopeId: "73000000-0000-4000-8000-000000000020" as never,
    });
    expect((await route(agentReq))?.status).toBe(403);

    // Person can decline a proposal.
    const declineRes = await route(
      request("/api/work/coordinator/proposals/commands", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "decline-work-coordinator-proposal",
          proposalId,
          expectedVersion: 1,
        }),
      }),
    );
    expect(declineRes?.status).toBe(200);
    expect(executeCoordinatorProposal).toHaveBeenCalledOnce();
  });
});

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("x-octant-window-capability")) {
    headers.set("x-octant-window-capability", capability);
  }
  return new Request(`http://127.0.0.1${path}`, { ...init, headers });
}

function routeFixture(
  overrides: Record<string, unknown>,
  hubActScope?: HubActScopePort,
  readPositions?: (mode: string) => ReadonlyMap<string, ThreadReadState>,
) {
  const store = new WindowAuthorityStore();
  store.register({ windowId, capability, now: 0 });
  const service = {
    bootstrap: vi.fn(async () => ({ threads: [], runtime: [] })),
    navigation: vi.fn(async () => ({ threads: [], runtime: [] })),
    execute: vi.fn(async () => ({ kind: "thread-created", thread: thread() })),
    ...overrides,
  } as never;
  return createFolderThreadRouteHandler({
    service,
    windowAuthorityStore: store,
    now: () => 1,
    ...(hubActScope === undefined ? {} : { hubActScope: () => hubActScope }),
    ...(readPositions === undefined ? {} : { readPositions: readPositions as never }),
  });
}

function thread() {
  return decodeThreadWithFolderGrant({
    id: threadId,
    projectId,
    title: "Draft brief",
    lifecycle: "active",
    providerInstanceId: "73000000-0000-4000-8000-000000000004",
    modelId: "model-a",
    version: 1,
    createdAt: now,
    updatedAt: now,
  });
}
