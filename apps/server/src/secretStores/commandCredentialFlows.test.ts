import { randomUUID, randomBytes } from "node:crypto";
import { Schema } from "effect";
import { afterEach, describe, it, expect, vi } from "vitest";
import { decodeWindowId, type EventActor } from "@octant/contracts";
import { DeviceId, StableHostId, RemoteSessionId } from "@octant/contracts/remote-access";
import {
  decodeCommandCredentialDefinition,
  type CommandCredentialJournalRecord,
} from "@octant/contracts/command-credentials";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "../clientPrincipal";
import { WindowAuthorityStore } from "../windowAuthorityStore";
import { bindPrincipalRouteContext } from "../principalRouteContext";
import { commandCredentialRoutes } from "./commandCredentialRoutes";
import { createCredentialTool, type CredentialToolSource } from "../credentials/credentialTool";
import { savedCredentialCommands } from "./commandCredentialTools";
import { CommandCredentialBindings } from "./commandCredentialBindings";
const services: CommandCredentialBindings[] = [];
afterEach(() => {
  for (const service of services.splice(0)) service.close();
});
/** A host with no registered credential operation. */
const nothingRegistered: CredentialToolSource<never> = {
  offered: false,
  list: () => [],
  use: async () => ({ result: { status: "unexpected" }, isError: true }),
  close: async () => undefined,
};
function credentialTool(input: {
  readonly service: CommandCredentialBindings;
  readonly window: string;
  readonly thread: string;
  readonly project: string;
  readonly current?: () => boolean;
}) {
  return createCredentialTool({
    registered: nothingRegistered,
    saved: savedCredentialCommands({
      service: input.service,
      windowId: input.window,
      threadId: input.thread,
      projectId: input.project,
      current: input.current ?? (() => true),
    }),
  });
}
async function fixture() {
  const store = new WindowAuthorityStore();
  const window = decodeWindowId(randomUUID());
  const token = randomBytes(32).toString("base64url");
  store.register({ windowId: window, capability: token, now: Date.now() });
  const project = randomUUID();
  const thread = randomUUID();
  let full = true;
  const execute = vi.fn(
    async (
      _binding: unknown,
      _context: unknown,
      _signal: AbortSignal,
      current: () => boolean,
      started: () => void,
    ) => {
      if (!current())
        return {
          status: "refused" as const,
          effect: "none" as const,
          output: "",
          truncated: false,
        };
      started();
      return {
        status: "exited" as const,
        effect: "completed" as const,
        exitCode: 0,
        output: "fixed-recipient-output",
        truncated: false,
      };
    },
  );
  const service = new CommandCredentialBindings({
    now: () => performance.now(),
    uuid: randomUUID,
    canConfigure: (w, p) =>
      w === String(window) && p === project && store.listWindowIds().includes(window),
    context: async (w, t) =>
      w === String(window) && t === thread
        ? {
            windowId: w,
            threadId: t,
            projectId: project,
            root: "/fixture",
            authorityKey: "one",
            executionPolicy: full ? "full-access" : "plan",
            current: () => store.listWindowIds().includes(window),
            revalidate: async () => true,
          }
        : undefined,
    pin: async (executable) => ({
      executable,
      digest: "a".repeat(64),
      credentialExecutable: "/usr/local/bin/op",
      credentialExecutableDigest: "b".repeat(64),
      credentialVersion: "2.33.0",
    }),
    execute,
    record: () => undefined,
    records: [],
  });
  services.push(service);
  const definition = decodeCommandCredentialDefinition({
    label: "Fixture command",
    projectId: project,
    executable: "/usr/bin/client",
    args: ["status"],
    directory: "",
    accountId: "a".repeat(26),
    environment: [
      { name: "API_TOKEN", vaultId: "v".repeat(26), itemId: "i".repeat(26), fieldId: "credential" },
    ],
    timeoutMs: 1000,
  });
  const saved = await service.save(window, definition);
  if (saved.kind !== "command-credential-view" || !saved.bindings[0])
    throw Error("Expected saved binding");
  const binding = saved.bindings[0];
  const route = commandCredentialRoutes(service, store);
  const request = (body?: unknown, capability = token) =>
    new Request("http://127.0.0.1/api/secret-stores/command-bindings", {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-octant-window-capability": capability, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return {
    service,
    execute,
    store,
    window,
    thread,
    project,
    binding,
    route,
    request,
    narrow: () => {
      full = false;
    },
  };
}
describe("person and provider command authorization", () => {
  it("requires a current local or Full host-person-paired principal, rejects restricted/guest/forged fields, and keeps other Project bindings private", async () => {
    const f = await fixture();
    expect((await f.route(f.request(undefined, "wrong")))?.status).toBe(401);
    const remote = f.request();
    bindPrincipalRouteContext(remote, {
      scopeId: f.window,
      principal: {
        kind: "remote-device",
        deviceId: Schema.decodeUnknownSync(DeviceId)(randomUUID()),
        hostId: Schema.decodeUnknownSync(StableHostId)(randomUUID()),
        sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "fixture",
      },
    });
    expect((await f.route(remote))?.status).toBe(403);
    expect(
      (
        await f.route(
          f.request({
            kind: "review",
            bindingId: f.binding.bindingId,
            threadId: f.thread,
            operationId: randomUUID(),
            windowId: f.window,
          }),
        )
      )?.status,
    ).toBe(400);
    const other = new Request(
      `http://127.0.0.1/api/secret-stores/command-bindings?projectId=${randomUUID()}`,
      { headers: f.request().headers },
    );
    expect(await (await f.route(other))?.json()).toMatchObject({
      bindings: [],
      requests: [],
      receipts: [],
    });
    const review = await f.service.review(
      f.window,
      randomUUID(),
      f.binding.bindingId,
      randomUUID(),
    );
    expect(review).toMatchObject({ reason: "unauthorized" });
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("is offered for a saved command alone and lists it without its account or vault references", async () => {
    const f = await fixture();
    const tool = credentialTool(f);
    expect(tool.definitions.map((d) => d.name)).toEqual(["octant_credential"]);
    expect(tool.definitions[0]?.inputSchema).toMatchObject({
      properties: { operation: { enum: ["help", "list", "run-saved"] } },
    });
    const listed = await tool.execute({
      name: "octant_credential",
      inputJson: '{"operation":"list"}',
    });
    expect(listed).toEqual({
      isError: false,
      result: {
        operations: [],
        savedCommands: [
          {
            id: f.binding.bindingId,
            label: "Fixture command",
            executable: "/usr/bin/client",
            args: ["status"],
            directory: "",
          },
        ],
      },
    });
    expect(JSON.stringify(listed)).not.toContain("v".repeat(26));
    expect(
      await tool.execute({
        name: "octant_command",
        inputJson: JSON.stringify({ operation: "run", bindingId: f.binding.bindingId }),
      }),
    ).toMatchObject({ isError: true });
    expect(
      await tool.execute({
        name: "octant_credential",
        inputJson: '{"operation":"request","id":"linear-account-check"}',
      }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("is not offered when nothing is registered and no command is saved for this Project", async () => {
    const f = await fixture();
    const tool = credentialTool({ ...f, project: randomUUID() });
    expect(tool.definitions).toEqual([]);
    expect(
      await tool.execute({
        name: "octant_credential",
        inputJson: JSON.stringify({ operation: "run-saved", id: f.binding.bindingId }),
      }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("is not offered in Plan and refuses run-saved without opening a review once Plan begins", async () => {
    const f = await fixture();
    expect(credentialTool({ ...f, current: () => false }).definitions).toEqual([]);
    let current = true;
    const tool = credentialTool({ ...f, current: () => current });
    expect(tool.definitions.map((d) => d.name)).toEqual(["octant_credential"]);
    current = false;
    for (const inputJson of [
      JSON.stringify({ operation: "run-saved", id: f.binding.bindingId }),
      '{"operation":"list"}',
    ]) {
      expect(await tool.execute({ name: "octant_credential", inputJson })).toMatchObject({
        result: { status: "refused" },
        isError: true,
      });
    }
    const view = f.service.view(f.window);
    expect(view.kind === "command-credential-view" ? view.requests : undefined).toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
  });
  it("uses the same human review for a provider-selected binding and refuses Plan for the person too", async () => {
    const f = await fixture();
    const tool = credentialTool(f);
    const running = tool.execute({
      name: "octant_credential",
      inputJson: JSON.stringify({ operation: "run-saved", id: f.binding.bindingId }),
    });
    await vi.waitFor(() => {
      const view = f.service.view(f.window);
      expect(view.kind === "command-credential-view" ? view.requests.length : 0).toBe(1);
    });
    expect(f.execute).not.toHaveBeenCalled();
    const view = f.service.view(f.window);
    if (view.kind !== "command-credential-view" || !view.requests[0])
      throw Error("Expected human review");
    const reply = await f.route(
      f.request({ kind: "approve", requestId: view.requests[0].requestId }),
    );
    expect(await reply?.json()).toMatchObject({ status: "exited", effect: "completed" });
    expect(await running).toMatchObject({
      result: { status: "exited", output: "fixed-recipient-output" },
      isError: false,
    });
    expect(f.execute).toHaveBeenCalledOnce();
    await tool.close?.();
    f.narrow();
    expect(
      await f.service.review(f.window, f.thread, f.binding.bindingId, randomUUID()),
    ).toMatchObject({ reason: "posture-unsupported" });
  });
  it("cancels a pending provider request when its tool lifetime ends", async () => {
    const f = await fixture();
    const tool = credentialTool(f);
    const pending = tool.execute({
      name: "octant_credential",
      inputJson: JSON.stringify({ operation: "run-saved", id: f.binding.bindingId }),
    });
    await vi.waitFor(() => {
      const view = f.service.view(f.window);
      expect(view.kind === "command-credential-view" ? view.requests.length : 0).toBe(1);
    });
    await tool.close?.();
    expect(await pending).toMatchObject({ result: { status: "cancelled", effect: "none" } });
    expect(f.execute).not.toHaveBeenCalled();
  });

  it("admits a host-person-paired Full device to view, review, approve, and deny saved command runs with device actor journal attribution while keeping binding save/remove local-only", async () => {
    const store = new WindowAuthorityStore();
    const localWindow = decodeWindowId(randomUUID());
    store.register({
      windowId: localWindow,
      capability: randomBytes(32).toString("base64url"),
      now: Date.now(),
    });
    const deviceId = randomUUID();
    const deviceScope = decodeWindowId(deviceId);
    const project = randomUUID();
    const thread = randomUUID();
    let deviceCurrent = true;
    const journaled: Array<{
      readonly record: CommandCredentialJournalRecord;
      readonly actor: EventActor | undefined;
    }> = [];
    const execute = vi.fn(
      async (
        _binding: unknown,
        _context: unknown,
        _signal: AbortSignal,
        current: () => boolean,
        started: () => void,
      ) => {
        if (!current())
          return {
            status: "refused" as const,
            effect: "none" as const,
            output: "",
            truncated: false,
          };
        started();
        return {
          status: "exited" as const,
          effect: "completed" as const,
          exitCode: 0,
          output: "masked-output-only",
          truncated: false,
        };
      },
    );
    const service = new CommandCredentialBindings({
      now: () => performance.now(),
      uuid: randomUUID,
      canConfigure: (w, p) => w === String(localWindow) && p === project,
      canRun: (w, p) =>
        p === project &&
        (w === String(localWindow) || (deviceCurrent && w === String(deviceScope))),
      context: async (w, t) =>
        (w === String(localWindow) || (deviceCurrent && w === String(deviceScope))) && t === thread
          ? {
              windowId: w,
              threadId: t,
              projectId: project,
              root: "/fixture",
              authorityKey: "one",
              executionPolicy: "approval-gated",
              current: () => w === String(localWindow) || deviceCurrent,
              revalidate: async () => true,
            }
          : undefined,
      pin: async (executable) => ({
        executable,
        digest: "a".repeat(64),
        credentialExecutable: "/usr/local/bin/op",
        credentialExecutableDigest: "b".repeat(64),
        credentialVersion: "2.33.0",
      }),
      execute,
      record: (record, actor) => {
        journaled.push({ record, actor });
      },
      records: [],
    });
    services.push(service);
    const definition = decodeCommandCredentialDefinition({
      label: "Deploy check",
      projectId: project,
      executable: "/usr/bin/client",
      args: ["status"],
      directory: "",
      accountId: "a".repeat(26),
      environment: [
        {
          name: "API_TOKEN",
          vaultId: "v".repeat(26),
          itemId: "i".repeat(26),
          fieldId: "credential",
        },
      ],
      timeoutMs: 1000,
    });
    const saved = await service.save(localWindow, definition);
    if (saved.kind !== "command-credential-view" || !saved.bindings[0])
      throw Error("Expected saved binding");
    const binding = saved.bindings[0];

    const route = commandCredentialRoutes(service, store, undefined, {
      sessionCurrent: () => deviceCurrent,
    });
    const fullPrincipal = createRemoteDevicePrincipal({
      deviceId: Schema.decodeUnknownSync(DeviceId)(deviceId),
      hostId: Schema.decodeUnknownSync(StableHostId)(randomUUID()),
      sessionId: Schema.decodeUnknownSync(RemoteSessionId)(randomUUID()),
      credentialGeneration: 1,
      origin: "https://paired.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      admittedBy: "host-person",
    });
    const sendRemote = (
      principal: ReturnType<typeof createRemoteDevicePrincipal>,
      body?: unknown,
    ) => {
      const req = new Request(
        `http://127.0.0.1/api/secret-stores/command-bindings${body === undefined ? `?projectId=${project}&threadId=${thread}` : ""}`,
        {
          method: body === undefined ? "GET" : "POST",
          ...(body === undefined
            ? {}
            : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        },
      );
      bindPrincipalRouteContext(req, { principal, scopeId: deviceScope });
      return route(req);
    };

    // Host-person-paired Full device sees saved bindings for the Project.
    const viewed = await sendRemote(fullPrincipal);
    expect(viewed?.status).toBe(200);
    expect(await viewed?.json()).toMatchObject({
      kind: "command-credential-view",
      bindings: [{ bindingId: binding.bindingId }],
      requests: [],
    });

    // Saving or removing bindings stays strictly local-window only.
    expect((await sendRemote(fullPrincipal, { kind: "save", definition }))?.status).toBe(403);
    expect(
      (
        await sendRemote(fullPrincipal, {
          kind: "remove",
          bindingId: binding.bindingId,
          expectedRevision: binding.revision,
        })
      )?.status,
    ).toBe(403);

    // Restricted, read-only, guest, and agent-grant devices are refused 403.
    const refusedPrincipals = [
      createRemoteDevicePrincipal({ ...fullPrincipal, accessLevel: "read-only" }),
      createRemoteDevicePrincipal({ ...fullPrincipal, accessLevel: "approve-and-steer" }),
      createRemoteDevicePrincipal({ ...fullPrincipal, admittedBy: "hub-roster" }),
      createRemoteDevicePrincipal({ ...fullPrincipal, origin: AGENT_ACCESS_ORIGIN }),
    ];
    for (const principal of refusedPrincipals) {
      expect((await sendRemote(principal))?.status).toBe(403);
      expect(
        (
          await sendRemote(principal, {
            kind: "review",
            bindingId: binding.bindingId,
            threadId: thread,
            operationId: randomUUID(),
          })
        )?.status,
      ).toBe(403);
    }

    // Host-person-paired Full device reviews and approves a run, journaling the device actor.
    const reviewed = await sendRemote(fullPrincipal, {
      kind: "review",
      bindingId: binding.bindingId,
      threadId: thread,
      operationId: randomUUID(),
    });
    expect(reviewed?.status).toBe(200);
    const reviewBody = await reviewed?.json();
    const requestId = reviewBody?.requests?.[0]?.requestId;
    expect(typeof requestId).toBe("string");

    const approved = await sendRemote(fullPrincipal, { kind: "approve", requestId });
    expect(approved?.status).toBe(200);
    expect(await approved?.json()).toMatchObject({
      kind: "command-credential-receipt",
      status: "exited",
      effect: "completed",
      output: "masked-output-only",
    });
    expect(execute).toHaveBeenCalledOnce();
    const runRecords = journaled.flatMap((entry) =>
      entry.record.name === "command-binding.run"
        ? [{ record: entry.record, actor: entry.actor }]
        : [],
    );
    expect(runRecords.map((entry) => entry.record.status)).toEqual([
      "approved",
      "started",
      "exited",
    ]);
    for (const entry of runRecords) {
      expect(entry.actor).toEqual({
        kind: "remote-device",
        actorId: deviceId,
        deviceId,
      });
    }

    // Host-person-paired Full device can deny a second request and records the device actor.
    const secondReview = await sendRemote(fullPrincipal, {
      kind: "review",
      bindingId: binding.bindingId,
      threadId: thread,
      operationId: randomUUID(),
    });
    const secondRequestId = (await secondReview?.json())?.requests?.[0]?.requestId;
    const denied = await sendRemote(fullPrincipal, { kind: "deny", requestId: secondRequestId });
    expect(denied?.status).toBe(200);
    expect(await denied?.json()).toMatchObject({ status: "denied", effect: "none" });
    expect(journaled.at(-1)).toMatchObject({
      record: { name: "command-binding.run", status: "denied" },
      actor: { kind: "remote-device", actorId: deviceId, deviceId },
    });

    // Revoking or signing out the device stops further reads and approvals with 401.
    deviceCurrent = false;
    expect((await sendRemote(fullPrincipal))?.status).toBe(401);
    expect((await sendRemote(fullPrincipal, { kind: "approve", requestId }))?.status).toBe(401);
  });
});
