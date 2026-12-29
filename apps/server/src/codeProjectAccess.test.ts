import { decodeProjectId, decodeWindowId } from "@octant/contracts";
import { defaultWindowWorkspace, contextKeyForProject } from "@octant/domain";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { Schema } from "effect";
import { DeviceId, StableHostId, RemoteSessionId } from "@octant/contracts/remote-access";
import { describe, expect, it } from "vitest";
import { createAuthenticatedProductDispatch } from "./authenticatedProductRoutes";
import { resolvePrincipalRouteContext } from "./principalRouteContext";
import { CodeProjectAccess } from "./codeProjectAccess";
import { ROUTINE_HOST_SCOPE_ID } from "./routineHostScope";

const scopeId = decodeWindowId("00000000-0000-4000-8000-00000000c001");
const projectId = decodeProjectId("00000000-0000-4000-8000-00000000c010");
const principal = {
  kind: "remote-device" as const,
  deviceId: Schema.decodeUnknownSync(DeviceId)(String(scopeId)),
  hostId: Schema.decodeUnknownSync(StableHostId)("00000000-0000-4000-8000-00000000c002"),
  credentialGeneration: 1,
  origin: "https://octant.example",
  protocolVersion: 1,
  capabilityDigest: "b".repeat(64),
  sessionId: Schema.decodeUnknownSync(RemoteSessionId)("00000000-0000-4000-8000-00000000c003"),
};

it("allows an authenticated device to reach an active checkout Project without a desktop workspace", async () => {
  const access = new CodeProjectAccess({
    readWorkspace: () => undefined,
    hasActiveCheckoutProject: (id) => id === projectId,
    isWindowLive: () => true,
  });
  const dispatch = createAuthenticatedProductDispatch({
    dispatch: (_request, context) =>
      access.run(context, async () => {
        await Promise.resolve();
        return Response.json({ allowed: access.canAccessProject(scopeId, projectId) });
      }),
  });
  const response = await dispatch({
    principal,
    request: new Request("https://octant.example/api/code/bootstrap"),
  });
  expect(await response?.json()).toEqual({ allowed: true });
  expect(access.canAccessProject(scopeId, projectId)).toBe(false);
});

describe("remote Code authority lifetime", () => {
  it("refuses other scopes, inactive Projects, cancelled requests, and deferred work after dispatch", async () => {
    let active = true;
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: () => active,
      isWindowLive: () => true,
    });
    const controller = new AbortController();
    const context = resolvePrincipalRouteContext({
      request: new Request("https://octant.example/api/code/bootstrap"),
      principal,
      abortSignal: controller.signal,
    });
    let release = () => {};
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    let deferred: Promise<boolean> | undefined;
    await access.run(context, async () => {
      expect(
        access.canAccessProject(decodeWindowId("00000000-0000-4000-8000-00000000c004"), projectId),
      ).toBe(false);
      active = false;
      expect(access.canAccessProject(scopeId, projectId)).toBe(false);
      active = true;
      controller.abort();
      expect(access.canAccessProject(scopeId, projectId)).toBe(false);
    });
    const freshContext = resolvePrincipalRouteContext({
      request: new Request("https://octant.example/api/code/bootstrap"),
      principal,
    });
    await access.run(freshContext, async () => {
      expect(access.canAccessProject(scopeId, projectId)).toBe(true);
      deferred = waiting.then(() => access.canAccessProject(scopeId, projectId));
    });
    release();
    expect(await deferred).toBe(false);
  });
});

it("keeps concurrent local window checks isolated from a pending remote request", async () => {
  const workspace = defaultWindowWorkspace(scopeId);
  const otherProject = decodeProjectId("00000000-0000-4000-8000-00000000c011");
  const access = new CodeProjectAccess({
    readWorkspace: () => ({
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, projectId, "/repo"),
      },
    }),
    hasActiveCheckoutProject: () => true,
    isWindowLive: () => true,
  });
  const context = resolvePrincipalRouteContext({
    request: new Request("https://octant.example/api/code/bootstrap"),
    principal,
  });
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const remote = access.run(context, async () => {
    expect(access.canAccessProject(scopeId, otherProject)).toBe(true);
    await waiting;
    expect(access.canAccessProject(scopeId, otherProject)).toBe(true);
  });
  expect(access.canAccessProject(scopeId, projectId)).toBe(true);
  expect(access.canAccessProject(scopeId, otherProject)).toBe(false);
  release();
  await remote;
  expect(access.canAccessProject(scopeId, otherProject)).toBe(false);
});

it("lets a routine reach its active checkout Project with no window bound to it, and nothing inactive", async () => {
  const inactive = decodeProjectId("00000000-0000-4000-8000-00000000c012");
  const access = new CodeProjectAccess({
    readWorkspace: () => undefined,
    hasActiveCheckoutProject: (id) => id === projectId,
    isWindowLive: () => true,
  });
  expect(access.canAccessProject(ROUTINE_HOST_SCOPE_ID, projectId)).toBe(true);
  expect(access.canAccessProject(ROUTINE_HOST_SCOPE_ID, inactive)).toBe(false);
  // A routine started from a person's run-now request still runs as the host.
  const context = resolvePrincipalRouteContext({
    request: new Request("https://octant.example/api/automations/run"),
    principal,
  });
  await access.run(context, async () => {
    expect(access.canAccessProject(ROUTINE_HOST_SCOPE_ID, projectId)).toBe(true);
  });
  // Any other unbound scope still reaches nothing.
  expect(access.canAccessProject(scopeId, projectId)).toBe(false);
});

it("judges work that outlives its request on the window's standing binding, never on the request", async () => {
  const otherProject = decodeProjectId("00000000-0000-4000-8000-00000000c013");
  const workspace = defaultWindowWorkspace(scopeId);
  const access = new CodeProjectAccess({
    readWorkspace: () => ({
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, projectId, "/repo"),
      },
    }),
    hasActiveCheckoutProject: () => true,
    isWindowLive: () => true,
  });
  const context = resolvePrincipalRouteContext({
    request: new Request("https://octant.example/api/code/execute"),
    principal,
  });
  let release = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  let deferred: Promise<ReadonlyArray<boolean>> | undefined;
  await access.run(context, async () => {
    deferred = waiting.then(() => [
      access.canAccessProject(scopeId, projectId),
      access.standingAuthority(projectId, () => access.canAccessProject(scopeId, projectId)),
      // The device's request reached any active Project; standing does not.
      access.standingAuthority(otherProject, () => access.canAccessProject(scopeId, otherProject)),
    ]);
  });
  release();
  expect(await deferred).toEqual([false, true, false]);
});

it("refuses a closed window on its standing authority until the same window is live again, and leaves a routine alone", () => {
  const workspace = defaultWindowWorkspace(scopeId);
  let live = true;
  const access = new CodeProjectAccess({
    readWorkspace: () => ({
      ...workspace,
      contextByMode: {
        ...workspace.contextByMode,
        code: contextKeyForProject("code", LOCAL_HOST_ID, projectId, "/repo"),
      },
    }),
    hasActiveCheckoutProject: () => true,
    isWindowLive: () => live,
  });
  const standing = () =>
    access.standingAuthority(projectId, () => access.canAccessProject(scopeId, projectId));
  expect(standing()).toBe(true);
  // Closing revokes the window; its persisted workspace stays behind.
  live = false;
  expect(standing()).toBe(false);
  expect(
    access.standingAuthority(projectId, () =>
      access.canAccessProject(ROUTINE_HOST_SCOPE_ID, projectId),
    ),
  ).toBe(true);
  // The primary window reopens under the same id.
  live = true;
  expect(standing()).toBe(true);
});

describe("a turn's standing authority", () => {
  it("reaches only the turn's own Project, even when the window reaches another", () => {
    const workspace = defaultWindowWorkspace(scopeId);
    const paneProject = decodeProjectId("00000000-0000-4000-8000-00000000c011");
    const access = new CodeProjectAccess({
      // The window reaches the other pane's Project, as a window holding
      // threads of two Projects side by side does.
      readWorkspace: () => ({
        ...workspace,
        contextByMode: {
          ...workspace.contextByMode,
          code: contextKeyForProject("code", LOCAL_HOST_ID, paneProject, "/other"),
        },
      }),
      hasActiveCheckoutProject: () => true,
      isWindowLive: () => true,
    });
    expect(access.canAccessProject(scopeId, paneProject)).toBe(true);
    expect(
      access.standingAuthority(projectId, () => access.canAccessProject(scopeId, paneProject)),
    ).toBe(false);
    expect(
      access.standingAuthority(paneProject, () => access.canAccessProject(scopeId, paneProject)),
    ).toBe(true);
  });
});

describe("retained Code admission for a held stream", () => {
  it("lets a device's stream keep asking after its request returned, until the connection ends or the Project goes", async () => {
    let active = true;
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: () => active,
      isWindowLive: () => true,
    });
    const connection = new AbortController();
    const context = resolvePrincipalRouteContext({
      request: new Request("https://octant.example/api/code/terminals/live"),
      principal,
      abortSignal: connection.signal,
    });
    let retained: ((id: typeof projectId) => boolean) | undefined;
    await access.run(context, async () => {
      retained = access.retain(scopeId);
    });

    // The request has returned, so a plain check is deferred work and refused.
    expect(access.canAccessProject(scopeId, projectId)).toBe(false);
    expect(retained?.(projectId)).toBe(true);
    active = false;
    expect(retained?.(projectId)).toBe(false);
    active = true;
    connection.abort();
    expect(retained?.(projectId)).toBe(false);
  });

  it("keeps nothing for a scope no request admitted", async () => {
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: () => true,
      isWindowLive: () => true,
    });
    expect(access.retain(scopeId)).toBeUndefined();
    const context = resolvePrincipalRouteContext({
      request: new Request("https://octant.example/api/code/terminals/live"),
      principal,
    });
    await access.run(context, async () => {
      expect(access.retain(decodeWindowId("00000000-0000-4000-8000-00000000c004"))).toBeUndefined();
    });
  });
});

describe("the reads of an answer that stays open", () => {
  const openAnswer = async (options: { readonly hasActiveCheckoutProject: () => boolean }) => {
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: options.hasActiveCheckoutProject,
      isWindowLive: () => true,
    });
    const connection = new AbortController();
    const context = resolvePrincipalRouteContext({
      request: new Request("https://octant.example/api/code/operations/events"),
      principal,
      abortSignal: connection.signal,
    });
    const read = await access.run(context, async () => access.retainReads(scopeId));
    if (read === undefined) throw new Error("The request admitted this device.");
    return { access, connection, read };
  };

  it("are admitted after the request returned, until the connection ends or the Project goes", async () => {
    let active = true;
    const { access, connection, read } = await openAnswer({
      hasActiveCheckoutProject: () => active,
    });
    const other = decodeWindowId("00000000-0000-4000-8000-00000000c004");
    const reaches = (scope = scopeId) =>
      read(async () => {
        // A service checks again after it has waited for something.
        await Promise.resolve();
        return access.canAccessProject(scope, projectId);
      });

    expect(access.canAccessProject(scopeId, projectId)).toBe(false);
    expect(await reaches()).toBe(true);
    expect(await reaches(other)).toBe(false);
    active = false;
    expect(await reaches()).toBe(false);
    active = true;
    connection.abort();
    expect(await reaches()).toBe(false);
  });

  it("admit nothing a read leaves running, and no other answer", async () => {
    const { access, read } = await openAnswer({ hasActiveCheckoutProject: () => true });
    let deferred = () => true;
    let finish = () => {};
    const leftBehind = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let later: Promise<boolean> | undefined;
    await read(async () => {
      deferred = () => access.canAccessProject(scopeId, projectId);
      later = leftBehind.then(() => access.canAccessProject(scopeId, projectId));
      // A read is no request, so nothing more can be kept from it.
      expect(access.retain(scopeId)).toBeUndefined();
      expect(access.retainReads(scopeId)).toBeUndefined();
    });
    finish();
    expect(await later).toBe(false);
    expect(deferred()).toBe(false);
    await expect(read(() => Promise.reject(new Error("gone")))).rejects.toThrow("gone");
    expect(access.canAccessProject(scopeId, projectId)).toBe(false);
  });

  it("are kept for no scope that no request admitted", () => {
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: () => true,
      isWindowLive: () => true,
    });
    expect(access.retainReads(scopeId)).toBeUndefined();
  });
});

describe("a paired device's queued message", () => {
  it("is admitted while the device stays paired and the Project active, and holds nothing once its dispatch returns", async () => {
    let paired = true;
    let active = true;
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: () => active,
      isWindowLive: () => false,
      isPairedDevice: (id) => paired && String(id) === String(scopeId),
    });
    const other = decodeWindowId("00000000-0000-4000-8000-00000000c004");
    let deferred = () => true;
    await access.runQueuedDeviceDispatch(scopeId, async () => {
      await Promise.resolve();
      expect(access.canAccessProject(scopeId, projectId)).toBe(true);
      expect(access.canAccessProject(other, projectId)).toBe(false);
      // A tool call of the turn is judged on the device's standing reach,
      // which is none, exactly as for a turn the device sent itself.
      expect(
        access.standingAuthority(projectId, () => access.canAccessProject(scopeId, projectId)),
      ).toBe(false);
      // Nothing is kept for a stream: a queued dispatch has no connection.
      expect(access.retain(scopeId)).toBeUndefined();
      active = false;
      expect(access.canAccessProject(scopeId, projectId)).toBe(false);
      active = true;
      paired = false;
      expect(access.canAccessProject(scopeId, projectId)).toBe(false);
      paired = true;
      deferred = () => access.canAccessProject(scopeId, projectId);
    });
    expect(deferred()).toBe(false);
    expect(access.canAccessProject(scopeId, projectId)).toBe(false);
  });

  it("gives a scope that is not a paired device no admission", async () => {
    const access = new CodeProjectAccess({
      readWorkspace: () => undefined,
      hasActiveCheckoutProject: () => true,
      isWindowLive: () => true,
    });
    await access.runQueuedDeviceDispatch(scopeId, async () => {
      expect(access.canAccessProject(scopeId, projectId)).toBe(false);
    });
  });
});
