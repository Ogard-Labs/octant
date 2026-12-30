import { describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import {
  decodeConnectorAccessRequest,
  ExtensionSnapshot as ExtensionSnapshotSchema,
} from "@octant/contracts/extension-rpc";
import type {
  ExtensionCommand,
  ExtensionCommandResult,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import {
  decodeProjectId,
  decodeToolExtensionId,
  decodeUtcTimestamp,
  decodeWindowId,
} from "@octant/contracts";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import type { WindowReach } from "@octant/domain/shell-policy";
import {
  createLocalExtensionActivationPolicy,
  ExtensionActivationService,
} from "./extensions/extensionActivationService";
import { createThreadMcpDiagnosticsReader } from "./extensions/threadMcpDiagnostics";
import { authorizeThreadMcpDiagnostics } from "./wiring/providers";
import { ConnectorAccessStore } from "./extensions/connectorAccessStore";
import { WindowAuthorityStore } from "./windowAuthorityStore";
import { createExtensionRouteHandler, type ExtensionRouteService } from "./extensionRoutes";
import { createAuthenticatedProductDispatch } from "./authenticatedProductRoutes";
import { listDefaultRemoteAuthenticatedRoutes } from "./remoteRoutePolicy";
import { ExtensionApiService } from "./extensions/extensionApiService";
import type { ExtensionLifecycleService } from "./extensions/extensionLifecycleService";
import type { ResolvedExtensionPackage } from "./extensions/packageInspector";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { AGENT_ACCESS_ORIGIN, principalActsAsHostPerson } from "./clientPrincipal";
import { LocalPluginImportReceiptStore } from "./extensions/localPluginImportReceiptStore";
import { ExtensionToolApprovalService } from "./extensions/extensionToolApprovalService";
import { UserAddedMcpServerError } from "./extensions/userAddedMcpServers";

const now = Date.parse("2026-07-28T12:00:00.000Z");
const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";
const windowId = "44000000-0000-4000-8000-000000000001";
const extensionId = "44000000-0000-4000-8000-000000000002";
const packageId = "44000000-0000-4000-8000-000000000003";
const digest = `sha256:${"a".repeat(64)}`;
const pairedDeviceId = "55000000-0000-4000-8000-000000000001";

/**
 * A request the remote gateway already authenticated as a paired device. With
 * no admission it is held to the catalogue, as a device the hub's roster
 * introduced or an agent grant's session is; `host-person` is a device the
 * host's own person paired.
 */
/** What a paired device's change, and a local window's, is journaled as. */
const pairedDevice = { kind: "remote-device", actorId: pairedDeviceId, deviceId: pairedDeviceId };
const localUser = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" };

function pairedDeviceRequest(
  path: string,
  body: unknown,
  admittedBy?: "host-person" | "hub-roster",
): Request {
  const remoteRequest = new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  bindPrincipalRouteContext(remoteRequest, {
    principal: {
      kind: "remote-device",
      hostId: "local",
      deviceId: pairedDeviceId,
      credentialGeneration: 1,
      origin: "https://remote.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "55000000-0000-4000-8000-000000000002",
      ...(admittedBy === undefined ? {} : { admittedBy }),
    } as never,
    scopeId: pairedDeviceId as never,
  });
  return remoteRequest;
}

function setup(service?: ExtensionRouteService, maxRequestBodySize = 4_096) {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: windowId as never, capability, now });
  const fallback: ExtensionRouteService = {
    snapshot: () =>
      ({
        sequence: 0,
        snapshotAt: "2026-07-28T12:00:00.000Z",
        packages: [],
        collisions: [],
      }) as unknown as ExtensionSnapshot,
    execute: async () =>
      ({
        kind: "extension-command-failed",
        failure: { category: "unavailable", message: "Extension source is unavailable." },
      }) as ExtensionCommandResult,
  };
  return createExtensionRouteHandler({
    service: service ?? fallback,
    windowAuthorityStore,
    maxRequestBodySize,
    now: () => now,
  });
}

function request(path: string, body?: unknown, headers: Record<string, string> = {}) {
  return new Request(`http://127.0.0.1${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-octant-window-capability": capability,
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("bounded authenticated extension routes", () => {
  it("accepts connection access changes only from the host person and rejects extra fields", async () => {
    const authorities = new WindowAuthorityStore();
    authorities.register({ windowId: decodeWindowId(windowId), capability, now });
    const connectorAccess = vi.fn(async () => ({
      kind: "access" as const,
      revision: 1,
      mode: "off" as const,
      needsConfirmation: false,
    }));
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() },
      windowAuthorityStore: authorities,
      connectorAccess,
      now: () => now,
    });
    const path = "/api/extensions/connector-access";
    const body = { kind: "set", extensionId, componentId: "mcp-notes", revision: 0, mode: "off" };
    expect((await handler(pairedDeviceRequest(path, body)))?.status).toBe(401);
    expect((await handler(request(path, { ...body, actor: "forged" })))?.status).toBe(400);
    expect(connectorAccess).not.toHaveBeenCalled();
    expect((await handler(request(path, body)))?.status).toBe(200);
    expect(connectorAccess).toHaveBeenCalledWith(body, localUser);
    expect((await handler(pairedDeviceRequest(path, body, "host-person")))?.status).toBe(200);
    expect(connectorAccess).toHaveBeenLastCalledWith(body, pairedDevice);
  });

  it("a restricted paired device cannot set Offer in every new thread (401, nothing journaled)", async () => {
    const authorities = new WindowAuthorityStore();
    authorities.register({ windowId: decodeWindowId(windowId), capability, now });
    const marked = new Set<string>();
    const set = vi.fn((id: string, offered: boolean) => {
      if (offered) marked.add(id);
      else marked.delete(id);
      return "recorded" as const;
    });
    const append = vi.fn();
    const access = new ConnectorAccessStore({
      journal: { append, replayAggregateType: () => [] },
      uuid: () => "44000000-0000-4000-8000-000000000009",
      now: () => decodeUtcTimestamp("2026-07-28T12:00:00.000Z"),
      readConnection: async () => ({}),
      newThreadOffers: { offered: (id) => marked.has(id), set },
    });
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() },
      windowAuthorityStore: authorities,
      connectorAccess: (request, actor) => access.execute(request, actor, async () => undefined),
      newThreadOffers: () => [...marked].map((id) => decodeToolExtensionId(id)),
      now: () => now,
    });
    const path = "/api/extensions/connector-access";
    const body = {
      kind: "set-new-thread-offer",
      extensionId,
      componentId: "mcp-notes",
      offered: true,
    };
    expect((await handler(pairedDeviceRequest(path, body)))?.status).toBe(401);
    expect((await handler(pairedDeviceRequest(path, body, "hub-roster")))?.status).toBe(401);
    expect(set).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();

    const fromWindow = await handler(request(path, body));
    expect(fromWindow?.status).toBe(200);
    await expect(fromWindow?.json()).resolves.toMatchObject({
      kind: "access",
      offeredInNewThreads: true,
    });
    expect(set).toHaveBeenCalledWith(extensionId, true, localUser);
    // The device that cannot change the mark still reads it.
    const snapshot = await handler(pairedDeviceRequest("/api/extensions/snapshot", undefined));
    await expect(snapshot?.json()).resolves.toMatchObject({ newThreadOffers: [extensionId] });
  });

  it("marks a server added by hand for every new thread and gives it nothing else", async () => {
    const marked = new Set<string>();
    const append = vi.fn();
    const access = new ConnectorAccessStore({
      journal: { append, replayAggregateType: () => [] },
      uuid: () => "44000000-0000-4000-8000-000000000009",
      now: () => decodeUtcTimestamp("2026-07-28T12:00:00.000Z"),
      readConnection: async () => undefined,
      offerable: (target) => target.componentId === "mcp-notes",
      providerDestinations: () => [{ id: "provider" as never, label: "Provider" }],
      newThreadOffers: {
        offered: (id) => marked.has(id),
        set: (id) => {
          marked.add(id);
          return "recorded";
        },
      },
    });
    const run = (value: Record<string, unknown>) =>
      access.execute(
        decodeConnectorAccessRequest({ extensionId, componentId: "mcp-notes", ...value }),
        localUser as never,
        async () => undefined,
      );
    await expect(run({ kind: "read" })).resolves.toEqual({
      kind: "access",
      revision: 0,
      needsConfirmation: false,
      offeredInNewThreads: false,
    });
    await expect(run({ kind: "set-new-thread-offer", offered: true })).resolves.toMatchObject({
      offeredInNewThreads: true,
    });
    for (const refused of [
      { kind: "set", revision: 0, mode: "allow" },
      { kind: "set", revision: 0, mode: "off" },
      {
        kind: "set-provider-destination",
        revision: 0,
        mode: "allow",
        binding: `sha256:${"a".repeat(64)}`,
        providerInstanceId: "44000000-0000-4000-8000-000000000010",
      },
      { kind: "set-new-thread-offer", componentId: "mcp-other", offered: true },
      { kind: "read", componentId: "mcp-other" },
    ])
      await expect(run(refused)).resolves.toMatchObject({ kind: "refused" });
    expect(append).not.toHaveBeenCalled();
    expect(await access.modeFor({ extensionId, componentId: "mcp-notes" })).toBeUndefined();
  });

  it("resolves a native skill-purpose receipt only for its local window, without installing or enabling", async () => {
    const authorities = new WindowAuthorityStore();
    authorities.register({ windowId: windowId as never, capability, now });
    const receipts = new LocalPluginImportReceiptStore();
    const execute = vi.fn();
    const handler = createExtensionRouteHandler({
      service: {
        snapshot: () =>
          Schema.decodeUnknownSync(ExtensionSnapshotSchema)({
            sequence: 0,
            snapshotAt: "2026-07-28T12:00:00.000Z",
            packages: [],
            collisions: [],
          }),
        execute,
      },
      windowAuthorityStore: authorities,
      localPluginImportReceipts: receipts,
      desktopBridgeSecret: "desktop-secret",
      now: () => now,
    });
    const issued = await handler(
      new Request("http://127.0.0.1/api/extensions/import-local-receipts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": "desktop-secret",
        },
        body: JSON.stringify({
          windowId,
          absolutePath: "/tmp/selected-skills",
          purpose: "skill-folder",
        }),
      }),
    );
    expect(issued?.status).toBe(201);
    const issuedBody = (await issued?.json()) as { receiptId: string };
    const body = { receiptId: issuedBody.receiptId };
    expect(
      (await handler(pairedDeviceRequest("/api/extensions/skill-folder-selection", body)))?.status,
    ).toBe(401);
    // A skill choice cannot become a Code package installation receipt.
    expect(receipts.consume({ receiptId: body.receiptId, windowId, now })).toBeUndefined();
    const resolved = await handler(request("/api/extensions/skill-folder-selection", body));
    expect(resolved?.status).toBe(200);
    expect(await resolved?.json()).toEqual({ folderPath: "/tmp/selected-skills" });
    expect((await handler(request("/api/extensions/skill-folder-selection", body)))?.status).toBe(
      400,
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(["revoked", "expired", "rotated"] as const)(
    "refuses skill selection if bound local authority is %s while reading the body",
    async (change) => {
      let currentTime = now;
      const authorities = new WindowAuthorityStore();
      authorities.register({ windowId: windowId as never, capability, now });
      const receipts = new LocalPluginImportReceiptStore({ ttlMs: 48 * 60 * 60 * 1000 });
      const issued = receipts.issue({
        windowId,
        absolutePath: "/tmp/skills",
        purpose: "skill-folder",
        now,
      });
      const handler = createExtensionRouteHandler({
        service: { snapshot: vi.fn(), execute: vi.fn() },
        windowAuthorityStore: authorities,
        localPluginImportReceipts: receipts,
        now: () => currentTime,
      });
      const read = Promise.withResolvers<ArrayBuffer>();
      const pending = request("/api/extensions/skill-folder-selection", {});
      bindPrincipalRouteContext(pending, {
        principal: { kind: "local-window", windowId, capabilityGeneration: 0 },
        scopeId: windowId as never,
      });
      pending.arrayBuffer = () => read.promise;
      const result = handler(pending);
      if (change === "revoked") authorities.revoke(windowId as never);
      else if (change === "expired") currentTime += 24 * 60 * 60 * 1000 + 1;
      else {
        authorities.revoke(windowId as never);
        authorities.register({
          windowId: windowId as never,
          capability: "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBA",
          now,
        });
      }
      read.resolve(
        new TextEncoder().encode(JSON.stringify({ receiptId: issued.receiptId })).buffer,
      );
      expect((await result)?.status).toBe(401);
      expect(
        receipts.consume({ receiptId: issued.receiptId, windowId, purpose: "skill-folder", now }),
      ).toBe("/tmp/skills");
    },
  );

  it("keeps chosen-root names and diagnostics off paired-device snapshots", async () => {
    const snapshot = Schema.decodeUnknownSync(ExtensionSnapshotSchema)({
      sequence: 0,
      snapshotAt: "2026-07-28T12:00:00.000Z",
      packages: [],
      collisions: [],
      skillRoots: [
        {
          sourceRef: "folder:opaque",
          displayName: "private-label",
          status: "missing",
          skillCount: 0,
          watching: true,
        },
      ],
    });
    const handler = setup({ snapshot: () => snapshot, execute: vi.fn() });
    expect(await (await handler(request("/api/extensions/snapshot")))?.json()).toHaveProperty(
      "skillRoots",
    );
    expect(
      await (await handler(pairedDeviceRequest("/api/extensions/snapshot", {})))?.json(),
    ).not.toHaveProperty("skillRoots");
  });
  it("accepts source-qualified skill lifecycle commands only from an authorized window", async () => {
    const observed: Array<ExtensionCommand> = [];
    const handler = setup({
      snapshot: setupSnapshot,
      execute: async (command) => {
        observed.push(command);
        return { kind: "extension-state-updated", snapshot: setupSnapshot() };
      },
    });
    const qualifiedId = `agents-skills-directory:project:fixture:qa-marker:${digest}`;
    const commands = [
      { kind: "review-skill", qualifiedId, digest },
      { kind: "trust-skill-source", qualifiedId, digest, trusted: true },
      { kind: "set-skill-desired", qualifiedId, digest, desired: true },
      { kind: "select-skill-collision", qualifiedId, name: "qa-marker" },
    ] as const;
    for (const command of commands) {
      const denied = await handler(
        request("/api/extensions/lifecycle", command, {
          "x-octant-window-capability": "invalid",
        }),
      );
      expect(denied?.status).toBe(401);
      expect(observed).not.toContainEqual(command);
      const accepted = await handler(request("/api/extensions/lifecycle", command));
      expect(accepted?.status).toBe(200);
      expect(await accepted?.json()).toMatchObject({ kind: "extension-state-updated" });
    }
    expect(observed).toEqual(commands);
    const malformed = await handler(
      request("/api/extensions/lifecycle", {
        kind: "review-skill",
        qualifiedId,
        digest: "invalid",
      }),
    );
    expect(malformed?.status).toBe(400);
    expect(observed).toEqual(commands);
  });

  it("lists and decides only window-bound extension tool approvals", async () => {
    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({ windowId: windowId as never, capability, now });
    const transfer = {
      kind: "connector-history",
      approvalId: "44000000-0000-4000-8000-000000000015",
      threadId: "44000000-0000-4000-8000-000000000011",
      providerLabel: "Team provider",
      requestedAt: "2026-08-09T06:00:00.000Z",
    };
    const list = vi.fn(
      () =>
        [
          {
            approvalId: "44000000-0000-4000-8000-000000000010",
            threadId: "44000000-0000-4000-8000-000000000011",
            packageId,
            componentId: "server",
            providerToolName: "plugin__server__read",
            mcpToolName: "read",
            inputJson: "{}",
            requestedAt: "2026-08-09T06:00:00.000Z",
          },
          transfer,
        ] as never,
    );
    const decide = vi.fn(() => true);
    const answeredElsewhere = vi.fn((_threadId: string) => undefined);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore,
      toolApprovals: { list, decide },
      answeredElsewhere,
      now: () => now,
    });

    const listed = await handler(request("/api/extensions/tool-approvals", { kind: "list" }));
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toEqual([list()[0]]);
    const extended = await handler(
      request("/api/extensions/tool-approvals?include=connector-history", { kind: "list" }),
    );
    expect(extended?.status).toBe(200);
    expect(await extended?.json()).toEqual(list());
    for (const query of ["include=unknown", "include=connector-history&include=all", "extra=1"]) {
      const refused = await handler(
        pairedDeviceRequest(`/api/extensions/tool-approvals?${query}`, { kind: "list" }),
      );
      expect(refused?.status).toBe(400);
    }
    const unexpected = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals?include=connector-history", {
        kind: "decide",
        approvalId: transfer.approvalId,
        decision: "approved",
      }),
    );
    expect(unexpected?.status).toBe(400);
    expect(decide).not.toHaveBeenCalled();
    const decided = await handler(
      request("/api/extensions/tool-approvals", {
        kind: "decide",
        approvalId: "44000000-0000-4000-8000-000000000010",
        decision: "approved",
      }),
    );
    expect(decided?.status).toBe(200);
    expect(list).toHaveBeenCalledWith({
      kind: "local-window",
      scopeId: windowId,
      actor: localUser,
    });
    expect(decide).toHaveBeenCalledWith(
      { kind: "local-window", scopeId: windowId, actor: localUser },
      {
        approvalId: "44000000-0000-4000-8000-000000000010",
        decision: "approved",
      },
    );
    // A window answering its own turn leaves the turn free to arm with no card.
    expect(answeredElsewhere).not.toHaveBeenCalled();
  });

  it("lets a local window answer a tool approval with always allow", async () => {
    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({ windowId: windowId as never, capability, now });
    const decide = vi.fn(() => false);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore,
      toolApprovals: { list: () => [], decide },
      now: () => now,
    });
    const answer = {
      kind: "decide",
      approvalId: "44000000-0000-4000-8000-000000000010",
      decision: "approved",
      remember: true,
    };

    // The host refused to remember it (no Project, say): the call is still pending.
    const refused = await handler(request("/api/extensions/tool-approvals", answer));
    expect(refused?.status).toBe(409);
    expect(await refused?.json()).toEqual({ accepted: false });
    expect(decide).toHaveBeenCalledWith(
      { kind: "local-window", scopeId: windowId, actor: localUser },
      {
        approvalId: answer.approvalId,
        decision: "approved",
        remember: true,
      },
    );

    const denied = await handler(
      request("/api/extensions/tool-approvals", { ...answer, decision: "denied" }),
    );
    expect(denied?.status).toBe(400);
    expect(decide).toHaveBeenCalledOnce();
  });

  it("lists and revokes remembered tool approvals for a local window and creates none", async () => {
    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({ windowId: windowId as never, capability, now });
    const grantId = `sha256:${"b".repeat(64)}`;
    const grant = {
      grantId,
      projectId: "44000000-0000-4000-8000-000000000020",
      extensionId,
      packageId,
      componentId: "mcp-notes",
      mcpToolName: "search",
      version: "1.0.0",
      digest,
      definitionDigest: `sha256:${"c".repeat(64)}`,
      grantedAt: "2026-10-12T10:00:00.000Z",
    };
    const list = vi.fn(() => [grant] as never);
    const revoke = vi.fn((id: string) => (id === grantId ? "revoked" : "not-found"));
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore,
      toolGrants: { list, revoke },
      now: () => now,
    });

    const listed = await handler(request("/api/extensions/tool-grants", { kind: "list" }));
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toEqual([grant]);

    const revoked = await handler(
      request("/api/extensions/tool-grants", { kind: "revoke", grantId }),
    );
    expect(revoked?.status).toBe(200);
    expect(await revoked?.json()).toEqual({ revoked: true });
    const unknown = await handler(
      request("/api/extensions/tool-grants", {
        kind: "revoke",
        grantId: `sha256:${"d".repeat(64)}`,
      }),
    );
    expect(unknown?.status).toBe(200);
    expect(await unknown?.json()).toEqual({ revoked: false });

    for (const body of [
      { kind: "record", ...grant },
      { kind: "grant", ...grant },
      { ...grant },
      { kind: "revoke", grantId, projectId: grant.projectId },
      { kind: "list", projectId: grant.projectId },
    ]) {
      const response = await handler(request("/api/extensions/tool-grants", body));
      expect(response?.status).toBe(400);
    }
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenCalledOnce();
  });

  it("refuses a paired device the remembered-approval route", async () => {
    const list = vi.fn(() => []);
    const revoke = vi.fn(() => "revoked" as const);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: new WindowAuthorityStore(),
      toolGrants: { list, revoke },
      now: () => now,
    });
    for (const body of [
      { kind: "list" },
      { kind: "revoke", grantId: `sha256:${"b".repeat(64)}` },
    ]) {
      const response = await handler(pairedDeviceRequest("/api/extensions/tool-grants", body));
      expect(response?.status).toBe(401);
    }
    expect(list).not.toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
  });

  it("lets a device the host's own person paired list and revoke remembered approvals, and remember its own turn's prompt", async () => {
    const list = vi.fn(() => []);
    const revoke = vi.fn(() => "revoked" as const);
    const approvals = new ExtensionToolApprovalService({
      uuid: () => "44000000-0000-4000-8000-000000000010",
      now: () => now,
      isPairedDeviceScope: (scope) => String(scope) === pairedDeviceId,
      threadAuthorityIsCurrent: () => true,
    });
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: new WindowAuthorityStore(),
      toolGrants: { list, revoke },
      toolApprovals: approvals,
      now: () => now,
    });
    for (const body of [
      { kind: "list" },
      { kind: "revoke", grantId: `sha256:${"b".repeat(64)}` },
    ]) {
      const response = await handler(
        pairedDeviceRequest("/api/extensions/tool-grants", body, "host-person"),
      );
      expect(response?.status).toBe(200);
    }
    expect(list).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
    // The device is who the journal names for the revocation and the grant.
    expect(revoke).toHaveBeenCalledWith(`sha256:${"b".repeat(64)}`, pairedDevice);

    const remember = vi.fn(() => true);
    const call = approvals.request({
      windowId: pairedDeviceId as never,
      threadId: "44000000-0000-4000-8000-000000000011",
      projectId: "44000000-0000-4000-8000-000000000012",
      extensionId,
      packageId,
      componentId: "server",
      serverName: "server",
      providerToolName: "plugin__server__read",
      mcpToolName: "read",
      inputJson: "{}",
      remember,
    });
    const answer = {
      kind: "decide",
      approvalId: "44000000-0000-4000-8000-000000000010",
      decision: "approved",
      remember: true,
    };
    // The same answer from a device the hub's roster introduced is refused.
    const introduced = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", answer, "hub-roster"),
    );
    expect(introduced?.status).toBe(409);
    expect(remember).not.toHaveBeenCalled();
    const remembered = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", answer, "host-person"),
    );
    expect(remembered?.status).toBe(200);
    expect(remember).toHaveBeenCalledOnce();
    expect(remember).toHaveBeenCalledWith("tool", pairedDevice);
    await expect(call).resolves.toBe(true);
  });

  it("lets an unproved device list and approve its own turn's MCP prompt once, and refuses remembering it", async () => {
    const approvals = new ExtensionToolApprovalService({
      uuid: () => "44000000-0000-4000-8000-000000000010",
      now: () => now,
      isPairedDeviceScope: (scope) => String(scope) === pairedDeviceId,
      threadAuthorityIsCurrent: () => true,
    });
    const answeredElsewhere = vi.fn((_threadId: string) => undefined);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: new WindowAuthorityStore(),
      toolApprovals: approvals,
      answeredElsewhere,
      now: () => now,
    });
    const remember = vi.fn(() => true);
    const call = approvals.request({
      windowId: pairedDeviceId as never,
      threadId: "44000000-0000-4000-8000-000000000011",
      projectId: "44000000-0000-4000-8000-000000000012",
      extensionId,
      packageId,
      componentId: "server",
      serverName: "server",
      providerToolName: "plugin__server__read",
      mcpToolName: "read",
      inputJson: "{}",
      remember,
    });

    const listed = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", { kind: "list" }),
    );
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toEqual([
      expect.objectContaining({ approvalId: "44000000-0000-4000-8000-000000000010" }),
    ]);
    const answer = {
      kind: "decide",
      approvalId: "44000000-0000-4000-8000-000000000010",
      decision: "approved",
    };
    const remembered = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", { ...answer, remember: true }),
    );
    expect(remembered?.status).toBe(409);
    expect(remember).not.toHaveBeenCalled();
    // Nobody signed in: no window capability and no paired principal.
    const anonymous = await handler(
      new Request("http://127.0.0.1/api/extensions/tool-approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(answer),
      }),
    );
    expect(anonymous?.status).toBe(401);
    const approved = await handler(pairedDeviceRequest("/api/extensions/tool-approvals", answer));
    expect(approved?.status).toBe(200);
    await expect(call).resolves.toBe(true);
    // The device's answer marks the turn it fed, so that turn's finish-wait keeps its card.
    // Nothing vouches for it as the person, so it counts as someone else.
    expect(answeredElsewhere).toHaveBeenCalledWith(
      "44000000-0000-4000-8000-000000000011",
      undefined,
    );
  });

  it("lets a device the host's own person paired answer and remember a local window's MCP prompt, which grows the grant as that device", async () => {
    const approvals = new ExtensionToolApprovalService({
      uuid: () => "44000000-0000-4000-8000-000000000010",
      now: () => now,
      isPairedDeviceScope: (scope) => String(scope) === pairedDeviceId,
      threadAuthorityIsCurrent: () => true,
      windowCanReachThread: () => false,
    });
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: new WindowAuthorityStore(),
      toolApprovals: approvals,
      now: () => now,
    });
    const remember = vi.fn(() => true);
    const call = approvals.request({
      windowId: windowId as never,
      threadId: "44000000-0000-4000-8000-000000000011",
      projectId: "44000000-0000-4000-8000-000000000012",
      extensionId,
      packageId,
      componentId: "server",
      serverName: "server",
      providerToolName: "plugin__server__read",
      mcpToolName: "read",
      inputJson: "{}",
      remember,
    });
    const answer = {
      kind: "decide",
      approvalId: "44000000-0000-4000-8000-000000000010",
      decision: "approved",
      remember: true,
      rememberScope: "server",
    };
    // A device the hub's roster introduced neither sees nor answers it.
    const hidden = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", { kind: "list" }, "hub-roster"),
    );
    expect(await hidden?.json()).toEqual([]);
    expect(
      (await handler(pairedDeviceRequest("/api/extensions/tool-approvals", answer, "hub-roster")))
        ?.status,
    ).toBe(409);
    const listed = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", { kind: "list" }, "host-person"),
    );
    expect(await listed?.json()).toHaveLength(1);
    const remembered = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", answer, "host-person"),
    );
    expect(remembered?.status).toBe(200);
    expect(remember).toHaveBeenCalledWith("server", pairedDevice);
    await expect(call).resolves.toBe(true);
  });

  it("refuses a paired device another scope's MCP prompt", async () => {
    const approvals = new ExtensionToolApprovalService({
      uuid: () => "44000000-0000-4000-8000-000000000010",
      now: () => now,
      isPairedDeviceScope: () => true,
      threadAuthorityIsCurrent: () => true,
      windowCanReachThread: () => true,
    });
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: new WindowAuthorityStore(),
      toolApprovals: approvals,
      now: () => now,
    });
    const call = approvals.request({
      windowId: windowId as never,
      threadId: "44000000-0000-4000-8000-000000000011",
      projectId: "44000000-0000-4000-8000-000000000012",
      extensionId,
      packageId,
      componentId: "server",
      serverName: "server",
      providerToolName: "plugin__server__read",
      mcpToolName: "read",
      inputJson: "{}",
    });
    const listed = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", { kind: "list" }),
    );
    expect(await listed?.json()).toEqual([]);
    const answered = await handler(
      pairedDeviceRequest("/api/extensions/tool-approvals", {
        kind: "decide",
        approvalId: "44000000-0000-4000-8000-000000000010",
        decision: "approved",
      }),
    );
    expect(answered?.status).toBe(409);
    approvals.revokeWindow(windowId as never);
    await expect(call).resolves.toBe(false);
  });

  it("imports a desktop-selected folder through a one-time window-bound receipt", async () => {
    const otherWindowId = "44000000-0000-4000-8000-000000000009";
    const otherCapability = "ZYXWVUTSRQPONMLKJIHGFEDCBAabcdefghijklmnop0";
    const windowAuthorityStore = new WindowAuthorityStore();
    windowAuthorityStore.register({ windowId: windowId as never, capability, now });
    windowAuthorityStore.register({
      windowId: otherWindowId as never,
      capability: otherCapability,
      now,
    });
    const register = vi.fn(async () => ({
      source: { kind: "local-folder", sourceRef: "local-receipt" },
      notes: [],
    }));
    const execute = vi.fn(async () => ({
      kind: "extension-command-failed",
      failure: { category: "blocked", message: "Fixture inspection." },
    }));
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute } as ExtensionRouteService,
      windowAuthorityStore,
      desktopBridgeSecret: "desktop-secret",
      localPluginFolderRegistry: { register } as never,
      localPluginImportReceipts: new LocalPluginImportReceiptStore({
        randomBytes: () => Uint8Array.from({ length: 32 }, () => 5),
      }),
      now: () => now,
    });
    const issue = await handler(
      new Request("http://127.0.0.1/api/extensions/import-local-receipts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-desktop-secret": "desktop-secret",
        },
        body: JSON.stringify({ windowId, absolutePath: "/Users/demo/hello-plugin" }),
      }),
    );
    expect(issue?.status).toBe(201);
    const issued = (await issue?.json()) as { receiptId: string };

    expect(
      (
        await handler(
          request(
            "/api/extensions/import-local",
            { receiptId: issued.receiptId },
            { "x-octant-window-capability": otherCapability },
          ),
        )
      )?.status,
    ).toBe(400);
    expect(
      (await handler(request("/api/extensions/import-local", { receiptId: issued.receiptId })))
        ?.status,
    ).toBe(200);
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith("/Users/demo/hello-plugin");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(
      (await handler(request("/api/extensions/import-local", { receiptId: issued.receiptId })))
        ?.status,
    ).toBe(400);
    expect(
      (await handler(request("/api/extensions/import-local", { absolutePath: "/tmp/bypass" })))
        ?.status,
    ).toBe(400);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it("refuses every package lifecycle command from an unproved device before it reaches the service, and admits one the host's own person paired", async () => {
    const execute = vi.fn(async (): Promise<ExtensionCommandResult> => ({
      kind: "extension-state-updated",
      snapshot: setupSnapshot(),
    }));
    const handler = setup({ snapshot: setupSnapshot, execute });
    const target = { extensionId, packageId, version: "1.0.0", digest };
    const mutation = { commandVersion: 1, extensionId, expectedStateVersion: 1 };
    for (const command of [
      { kind: "install-package", ...target },
      { kind: "update-package", ...target },
      { kind: "rollback-package", ...target },
      { kind: "uninstall-package", extensionId, packageId },
      { kind: "set-source-trust", ...mutation, trusted: true },
      { kind: "trust-new-publisher", ...mutation, publisherKey: `ed25519:${"b".repeat(64)}` },
      { kind: "forget-publisher", ...mutation, publisherKey: `ed25519:${"a".repeat(64)}` },
      { kind: "set-plugin-desired", ...mutation, desired: true },
      { kind: "set-component-desired", ...mutation, componentId: "driver", desired: true },
    ]) {
      const denied = await handler(pairedDeviceRequest("/api/extensions/lifecycle", command));
      expect(denied?.status).toBe(401);
      const introduced = await handler(
        pairedDeviceRequest("/api/extensions/lifecycle", command, "hub-roster"),
      );
      expect(introduced?.status).toBe(401);
    }
    expect(execute).not.toHaveBeenCalled();
    // A device the host's own person paired installs, trusts, and enables as
    // a local window does.
    for (const command of [
      { kind: "install-package", ...target },
      { kind: "set-source-trust", ...mutation, trusted: true },
      { kind: "set-plugin-desired", ...mutation, desired: true },
    ]) {
      const admitted = await handler(
        pairedDeviceRequest("/api/extensions/lifecycle", command, "host-person"),
      );
      expect(admitted?.status).toBe(200);
    }
    expect(execute).toHaveBeenCalledTimes(3);
    for (const call of execute.mock.calls as ReadonlyArray<ReadonlyArray<unknown>>) {
      expect(call[2]).toEqual(pairedDevice);
    }
    execute.mockClear();
    const accepted = await handler(
      request("/api/extensions/lifecycle", { kind: "install-package", ...target }),
    );
    expect(accepted?.status).toBe(200);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("refreshes folder skills for a device the host's own person paired, journaled as that device, and for no other device", async () => {
    const execute = vi.fn(async (command: ExtensionCommand): Promise<ExtensionCommandResult> => ({
      kind: "extension-command-failed",
      failure: { category: "unavailable", message: command.kind },
    }));
    const handler = setup({ snapshot: setupSnapshot, execute });
    const commands = [{ kind: "reconcile-skills" }];
    for (const command of commands) {
      for (const admittedBy of [undefined, "hub-roster"] as const) {
        const refused = await handler(
          pairedDeviceRequest("/api/extensions/skills", command, admittedBy),
        );
        expect(refused?.status).toBe(401);
      }
    }
    expect(execute).not.toHaveBeenCalled();
    for (const command of commands) {
      const admitted = await handler(
        pairedDeviceRequest("/api/extensions/skills", command, "host-person"),
      );
      expect(admitted?.status).toBe(200);
    }
    expect(execute.mock.calls.map((call) => call[0].kind)).toEqual(["reconcile-skills"]);
    for (const call of execute.mock.calls as ReadonlyArray<ReadonlyArray<unknown>>) {
      expect(call[2]).toEqual(pairedDevice);
    }
  });

  it("rejects local-folder import from a remote device before reading the host path", async () => {
    const register = vi.fn();
    const handler = createExtensionRouteHandler({
      service: {
        snapshot: setupSnapshot,
        execute: vi.fn(),
      },
      windowAuthorityStore: new WindowAuthorityStore(),
      localPluginFolderRegistry: { register } as never,
      now: () => now,
    });
    const remoteRequest = new Request("http://127.0.0.1/api/extensions/import-local", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ absolutePath: "/Users/private/plugin" }),
    });
    bindPrincipalRouteContext(remoteRequest, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: "55000000-0000-4000-8000-000000000001",
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-000000000002",
      } as never,
      scopeId: "55000000-0000-4000-8000-000000000001" as never,
    });

    const response = await handler(remoteRequest);

    expect(response?.status).toBe(401);
    expect(register).not.toHaveBeenCalled();
  });

  it("serves only authenticated loopback requests from allowed renderer origins", async () => {
    const handler = setup();
    expect((await handler(request("/api/extensions/snapshot")))?.status).toBe(200);
    expect(
      (await handler(new Request("http://127.0.0.1/api/extensions/snapshot", { method: "POST" })))
        ?.status,
    ).toBe(401);
    expect(
      (
        await handler(
          request("/api/extensions/snapshot", undefined, { origin: "https://attacker.example" }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await handler(
          new Request("http://192.0.2.1/api/extensions/snapshot", {
            method: "POST",
            headers: { "x-octant-window-capability": capability },
          }),
        )
      )?.status,
    ).toBe(400);
  });

  it("rejects oversized, malformed, excess-property, and unsupported commands", async () => {
    const handler = setup(undefined, 256);
    const oversized = await handler(
      request("/api/extensions/lifecycle", { value: "x".repeat(512) }),
    );
    expect(oversized?.status).toBe(413);
    expect((await handler(request("/api/extensions/lifecycle", "not-a-command")))?.status).toBe(
      400,
    );
    expect(
      (
        await handler(
          request("/api/extensions/lifecycle", {
            kind: "uninstall-package",
            extensionId,
            packageId,
            secret: "must-not-pass",
          }),
        )
      )?.status,
    ).toBe(400);
  });

  it("decodes inspection and lifecycle commands before dispatch", async () => {
    const observed: Array<ExtensionCommand> = [];
    const service: ExtensionRouteService = {
      snapshot: setupSnapshot,
      execute: async (command) => {
        observed.push(command);
        return {
          kind: "extension-command-failed",
          failure: { category: "unavailable", message: "Extension source is unavailable." },
        };
      },
    };
    const handler = setup(service);
    const inspect = await handler(
      request("/api/extensions/inspect", {
        kind: "inspect-package",
        source: { kind: "local-folder", sourceRef: "fixture" },
        expectedDigest: digest,
      }),
    );
    const rollback = await handler(
      request("/api/extensions/lifecycle", {
        kind: "rollback-package",
        extensionId,
        packageId,
        version: "1.0.0",
        digest,
      }),
    );
    const preview = await handler(
      request("/api/extensions/preview", {
        kind: "preview-package",
        source: { kind: "local-folder", sourceRef: "fixture" },
      }),
    );
    const skills = await handler(request("/api/extensions/skills", { kind: "reconcile-skills" }));

    expect(inspect?.status).toBe(200);
    expect(rollback?.status).toBe(200);
    expect(preview?.status).toBe(200);
    expect(observed.map((command) => command.kind)).toEqual([
      "inspect-package",
      "rollback-package",
      "preview-package",
      "reconcile-skills",
    ]);
    expect(skills?.status).toBe(200);
  });

  it("dispatches scoped state queries and every desired-state mutation only on authenticated routes", async () => {
    const observed: Array<ExtensionCommand> = [];
    const handler = setup({
      snapshot: setupSnapshot,
      execute: async (command) => {
        observed.push(command);
        return {
          kind: "extension-command-failed",
          failure: { category: "blocked", message: "Fixture response." },
        };
      },
    });
    const state = await handler(
      request("/api/extensions/state", {
        kind: "query-effective-state",
        commandVersion: 1,
        scope: {
          hostId: "local",
          mode: "code",
          projectId: null,
          threadId: null,
          providerFamily: "ollama",
        },
      }),
    );
    const commands = [
      {
        kind: "set-source-trust",
        commandVersion: 1,
        extensionId,
        trusted: true,
        expectedStateVersion: 2,
      },
      {
        kind: "set-plugin-desired",
        commandVersion: 1,
        extensionId,
        desired: true,
        expectedStateVersion: 3,
      },
      {
        kind: "set-component-desired",
        commandVersion: 1,
        extensionId,
        componentId: "instructions",
        desired: true,
        expectedStateVersion: 4,
      },
    ] as const;
    for (const command of commands) {
      expect((await handler(request("/api/extensions/lifecycle", command)))?.status).toBe(200);
    }

    expect(state?.status).toBe(200);
    expect(observed.map((command) => command.kind)).toEqual([
      "query-effective-state",
      "set-source-trust",
      "set-plugin-desired",
      "set-component-desired",
    ]);
    expect(
      (
        await handler(
          new Request("http://127.0.0.1/api/extensions/state", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              kind: "query-effective-state",
              commandVersion: 1,
              scope: {
                hostId: "local",
                mode: "code",
                projectId: null,
                threadId: null,
                providerFamily: "ollama",
              },
            }),
          }),
        )
      )?.status,
    ).toBe(401);
  });

  it("normalizes thrown failures without private paths, credentials, or raw content", async () => {
    const handler = setup({
      snapshot: setupSnapshot,
      execute: async () => {
        throw new Error("/Users/private/archive.zip token=secret raw package content");
      },
    });
    const response = await handler(
      request("/api/extensions/lifecycle", {
        kind: "uninstall-package",
        extensionId,
        packageId,
      }),
    );
    const text = await response!.text();
    expect(response?.status).toBe(500);
    expect(text).toBe(
      '{"kind":"extension-command-failed","failure":{"category":"failed","message":"Extension command failed."}}',
    );
    expect(text).not.toContain("private");
    expect(text).not.toContain("secret");
    expect(text).not.toContain("content");
  });
});

describe("extension route request abort propagation", () => {
  function noopLifecycle(): ExtensionLifecycleService {
    return {
      snapshot: setupSnapshot,
      install: async () => setupSnapshot(),
      update: async () => setupSnapshot(),
      rollback: async () => setupSnapshot(),
      disable: async () => setupSnapshot(),
      uninstall: async () => setupSnapshot(),
      reconcileStartup: async () => setupSnapshot(),
      setSourceTrust: async () => setupSnapshot(),
      setPluginDesired: async () => setupSnapshot(),
      setComponentDesired: async () => setupSnapshot(),
    } as unknown as ExtensionLifecycleService;
  }

  it("forwards HTTP Request abort signal route -> service -> resolver and returns interrupted without retaining inspection", async () => {
    const controller = new AbortController();
    let observedSignal: AbortSignal | undefined;
    const resolver = {
      resolve: async (_command: never, signal?: AbortSignal): Promise<ResolvedExtensionPackage> => {
        observedSignal = signal;
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
        // Wait for the signal to abort — event-driven, no timers.
        await new Promise<void>((_, reject) => {
          signal?.addEventListener(
            "abort",
            () => reject(new DOMException("Aborted", "AbortError")),
            { once: true },
          );
        });
        throw new DOMException("Aborted", "AbortError");
      },
    };
    const service = new ExtensionApiService({ lifecycle: noopLifecycle(), resolver });
    const handler = setup(service);

    const inspectResponsePromise = handler(
      new Request("http://127.0.0.1/api/extensions/inspect", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          kind: "inspect-package",
          source: { kind: "local-folder", sourceRef: "fixture" },
        }),
        signal: controller.signal,
      }),
    );
    controller.abort();

    const inspectResponse = await inspectResponsePromise;
    expect(inspectResponse?.status).toBe(200);
    const inspectBody = (await inspectResponse!.json()) as ExtensionCommandResult;
    expect(inspectBody).toEqual({
      kind: "extension-command-failed",
      failure: { category: "interrupted", message: "Extension inspection was interrupted." },
    });
    expect(observedSignal).toBeInstanceOf(AbortSignal);
    expect(observedSignal?.aborted).toBe(true);

    // Verify no inspection was retained: a subsequent install must require inspection.
    const installResponse = await handler(
      new Request("http://127.0.0.1/api/extensions/lifecycle", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          kind: "install-package",
          extensionId,
          packageId,
          version: "1.0.0",
          digest,
        }),
      }),
    );
    const installBody = (await installResponse!.json()) as ExtensionCommandResult;
    expect(installBody.kind).toBe("extension-command-failed");
    if (installBody.kind === "extension-command-failed") {
      expect(installBody.failure.category).toBe("stale");
    }
  });
});

describe("MCP servers added by hand", () => {
  const body = {
    name: "Docs search",
    server: { type: "stdio", command: "npx", args: ["-y", "docs-search-mcp"], env: [] },
  };

  const paperBody = {
    name: "Paper",
    localSetupId: "paper",
    server: {
      type: "streamable-http",
      url: "http://127.0.0.1:29979/mcp",
      headers: [],
    },
  };

  it("refuses a paired device and a host that cannot add one", async () => {
    const add = vi.fn();
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      userAddedMcpServers: { add } as never,
      now: () => now,
    });
    const denied = await handler(pairedDeviceRequest("/api/extensions/user-servers", body));
    expect(denied?.status).toBe(401);
    expect(add).not.toHaveBeenCalled();
    expect(
      (await handler(pairedDeviceRequest("/api/extensions/user-servers", paperBody)))?.status,
    ).toBe(401);
    expect(add).not.toHaveBeenCalled();

    const without = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      now: () => now,
    });
    expect((await without(request("/api/extensions/user-servers", body)))?.status).toBe(503);
  });

  it("refuses a command carrying headers or an address carrying environment variables before writing anything", async () => {
    const add = vi.fn();
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      userAddedMcpServers: { add } as never,
      now: () => now,
    });
    const value = [{ name: "DOCS_TOKEN", value: "local-only-value", secret: true }];
    for (const server of [
      { ...body.server, headers: value },
      { type: "streamable-http", url: "https://mcp.example/mcp", headers: [], env: value },
    ]) {
      const answered = await handler(request("/api/extensions/user-servers", { ...body, server }));
      expect(answered?.status).toBe(400);
    }
    expect(add).not.toHaveBeenCalled();
  });

  it.each([body, paperBody])(
    "writes the package, then installs, trusts and switches it on as one act: %#",
    async (setup) => {
      const source = { kind: "user-added", sourceRef: "user-docs-search" } as const;
      const add = vi.fn(async () => ({ source }));
      const observed: Array<ExtensionCommand> = [];
      let stateVersion = 1;
      const packageState = (components: ReadonlyArray<string>) => ({
        extensionId,
        packageId,
        stateVersion: stateVersion++,
        version: "1.0.0",
        digest,
        source,
        components: components.map((id) => ({
          component: { id, kind: "mcp-server", displayName: "Docs search" },
        })),
      });
      const execute = vi.fn(async (command: ExtensionCommand) => {
        observed.push(command);
        if (command.kind === "inspect-package") {
          return {
            kind: "package-inspected",
            preview: { entry: { extensionId, packageId, version: "1.0.0", digest, source } },
          } as never;
        }
        return {
          kind: "extension-state-updated",
          snapshot: { ...setupSnapshot(), packages: [packageState(["mcp-docs-search"])] },
        } as never;
      });
      const handler = createExtensionRouteHandler({
        service: { snapshot: setupSnapshot, execute } as never,
        windowAuthorityStore: registeredWindowStore(),
        userAddedMcpServers: { add } as never,
        now: () => now,
      });
      const answered = await handler(request("/api/extensions/user-servers", setup));
      expect(answered?.status).toBe(200);
      expect(add).toHaveBeenCalledWith(setup);
      // The one confirmation is the one-step install every plugin uses.
      expect(observed.map((command) => command.kind)).toEqual([
        "inspect-package",
        "install-package",
      ]);
      expect(observed[1]).toMatchObject({ trust: true, enable: true });
      expect(await answered?.json()).toMatchObject({
        kind: "extension-state-updated",
        addedPackage: { extensionId, componentId: "mcp-docs-search" },
      });

      // Add only leaves trusting and turning on as the person's own steps.
      observed.length = 0;
      const addedOnly = await handler(
        request("/api/extensions/user-servers", { ...setup, installOnly: true }),
      );
      expect(addedOnly?.status).toBe(200);
      expect(observed.map((command) => command.kind)).toEqual([
        "inspect-package",
        "install-package",
      ]);
      expect(observed[1]).not.toHaveProperty("trust");
      expect(observed[1]).not.toHaveProperty("enable");
    },
  );

  it("answers a refusal from the store with its own sentence", async () => {
    const add = vi.fn(async () => {
      throw new UserAddedMcpServerError("conflict", "A server with this name is already added.");
    });
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      userAddedMcpServers: { add } as never,
      now: () => now,
    });
    const answered = await handler(request("/api/extensions/user-servers", body));
    expect(answered?.status).toBe(200);
    expect(await answered?.json()).toMatchObject({
      failure: { category: "invalid", message: "A server with this name is already added." },
    });
  });

  it("removes the written package again when it cannot be installed, so the name stays free", async () => {
    const source = { kind: "user-added", sourceRef: "user-docs-search" } as const;
    const add = vi.fn(async () => ({ source }));
    const remove = vi.fn(async () => undefined);
    const execute = vi.fn(async (command: ExtensionCommand) =>
      command.kind === "inspect-package"
        ? ({
            kind: "package-inspected",
            preview: { entry: { extensionId, packageId, version: "1.0.0", digest, source } },
          } as never)
        : ({
            kind: "extension-command-failed",
            failure: { category: "blocked", message: "Install refused." },
          } as never),
    );
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute } as never,
      windowAuthorityStore: registeredWindowStore(),
      userAddedMcpServers: { add, remove } as never,
      now: () => now,
    });
    const answered = await handler(request("/api/extensions/user-servers", body));
    expect(answered?.status).toBe(200);
    expect(await answered?.json()).toMatchObject({
      failure: { category: "blocked", message: "Install refused." },
    });
    expect(remove).toHaveBeenCalledWith("user-docs-search");

    execute.mockRejectedValueOnce(new Error("interrupted"));
    await handler(request("/api/extensions/user-servers", body));
    expect(remove).toHaveBeenCalledTimes(2);
  });
});

describe("servers found on this computer", () => {
  const listing = {
    servers: [
      {
        id: "claude-00000000000000000000000000000001",
        origin: "claude-code",
        scope: "user",
        name: "docs",
        transport: "stdio",
        summary: "npx -y docs-mcp",
        needsValues: [],
        unsupportedPlaceholders: [],
        secretNames: ["DOCS_TOKEN"],
        alsoFound: [],
      },
    ],
    plugins: [],
    notes: [],
  };
  const found = {
    list: vi.fn(async () => listing),
    server: vi.fn((id: string) =>
      id === listing.servers[0]?.id
        ? {
            name: "docs",
            server: { type: "stdio", command: "npx", args: ["-y", "docs-mcp"], env: [] },
          }
        : undefined,
    ),
    refusal: vi.fn((): unknown => undefined),
  };

  it("lists for a local window only, and never names a path", async () => {
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      agentToolingDiscovery: found as never,
      now: () => now,
    });
    const denied = await handler(
      pairedDeviceRequest("/api/extensions/discovered", { kind: "list" }),
    );
    expect(denied?.status).toBe(401);
    const answered = await handler(request("/api/extensions/discovered", { kind: "list" }));
    expect(answered?.status).toBe(200);
    const body = await answered?.text();
    expect(JSON.parse(body ?? "")).toEqual(listing);
    expect(body).not.toContain("/Users/ada");
  });

  it("adds a found server through the same act as adding one by hand", async () => {
    const add = vi.fn(async () => ({ source: { kind: "user-added", sourceRef: "user-docs" } }));
    const execute = vi.fn(async (command: ExtensionCommand) =>
      command.kind === "inspect-package"
        ? ({
            kind: "package-inspected",
            preview: {
              entry: {
                extensionId,
                packageId,
                version: "1.0.0",
                digest,
                source: { kind: "user-added", sourceRef: "user-docs" },
              },
            },
          } as never)
        : ({ kind: "extension-state-updated", snapshot: setupSnapshot() } as never),
    );
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute } as never,
      windowAuthorityStore: registeredWindowStore(),
      agentToolingDiscovery: found as never,
      userAddedMcpServers: { add } as never,
      now: () => now,
    });
    const answered = await handler(
      request("/api/extensions/discovered", { kind: "add-server", id: listing.servers[0]?.id }),
    );
    expect(answered?.status).toBe(200);
    expect(add).toHaveBeenCalledWith({
      name: "docs",
      server: { type: "stdio", command: "npx", args: ["-y", "docs-mcp"], env: [] },
    });
    expect(execute.mock.calls.map(([command]) => command.kind)).toEqual([
      "inspect-package",
      "install-package",
    ]);
    const stale = await handler(
      request("/api/extensions/discovered", {
        kind: "add-server",
        id: "claude-00000000000000000000000000000099",
      }),
    );
    expect(stale?.status).toBe(404);
  });

  it("refuses to add a found server that still holds a placeholder, before anything is written", async () => {
    const add = vi.fn();
    const execute = vi.fn();
    found.refusal.mockReturnValueOnce({ kind: "unsupported-placeholders", names: ["API_TOKEN"] });
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute } as never,
      windowAuthorityStore: registeredWindowStore(),
      agentToolingDiscovery: found as never,
      userAddedMcpServers: { add } as never,
      now: () => now,
    });
    const answered = await handler(
      request("/api/extensions/discovered", { kind: "add-server", id: listing.servers[0]?.id }),
    );
    expect(answered?.status).toBe(400);
    expect(await answered?.json()).toMatchObject({
      failure: { category: "invalid", message: expect.stringContaining("API_TOKEN") },
    });
    expect(add).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("signing in to a hosted server from Settings", () => {
  const target = { extensionId, componentId: "mcp-docs" };
  const signIn = {
    prepareClient: vi.fn(async () => ({ kind: "signed-out" })),
    saveClient: vi.fn(async () => ({ kind: "client-configured" })),
    configureClient: vi.fn(async () => ({ kind: "signed-out" })),
    status: vi.fn(async () => ({ kind: "signed-out" })),
    begin: vi.fn(async (_e: string, _c: string, principal: string) =>
      principal === "local-window"
        ? {
            kind: "awaiting-consent",
            attemptId: "55000000-0000-4000-8000-000000000001",
            authorizationUrl: "https://auth.example/authorize?x=1",
            expiresAt: "2026-10-20T12:10:00.000Z",
          }
        : {
            kind: "refused",
            reason: "local-host-required",
            message: "Sign in from the Octant window on this host.",
          },
    ),
    poll: vi.fn(async () => ({ kind: "signed-in", issuer: "auth.example" })),
    signOut: vi.fn(async () => ({ kind: "signed-out" })),
  };

  it("authorizes explicit application setup separately and rejects remote, anonymous and secret-value requests", async () => {
    signIn.prepareClient.mockClear();
    signIn.saveClient.mockClear();
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerSignIn: signIn as never,
      now: () => now,
    });
    const setup = {
      binding: {
        resource: "https://mcp.example/mcp",
        issuer: "https://auth.example",
        tokenEndpoint: "https://auth.example/token",
        callback: "http://127.0.0.1:43125/oauth/callback",
      },
      kind: "registered",
      clientId: "owned-client",
      authentication: "client_secret_post",
      secret: { store: "onepassword", reference: "op://Private/App/client secret" },
    };
    const prepared = await handler(
      request("/api/extensions/sign-in", { kind: "prepare-client", ...target }),
    );
    expect(prepared?.status).toBe(200);
    expect(signIn.prepareClient).toHaveBeenCalledWith(extensionId, "mcp-docs", "local-window");
    const saved = await handler(
      request("/api/extensions/sign-in", { kind: "save-client", ...target, setup }),
    );
    expect(saved?.status).toBe(200);
    expect(signIn.saveClient).toHaveBeenCalledWith(extensionId, "mcp-docs", setup, "local-window");
    signIn.prepareClient.mockClear();
    signIn.saveClient.mockClear();
    for (const body of [
      { kind: "prepare-client", ...target },
      { kind: "save-client", ...target, setup },
    ]) {
      expect((await handler(pairedDeviceRequest("/api/extensions/sign-in", body)))?.status).toBe(
        401,
      );
      expect(
        (
          await handler(
            request("/api/extensions/sign-in", body, { "x-octant-window-capability": "wrong" }),
          )
        )?.status,
      ).toBe(401);
    }
    expect(
      (
        await handler(
          request("/api/extensions/sign-in", {
            kind: "save-client",
            ...target,
            setup: { ...setup, clientSecret: "do-not-dispatch" },
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (
        await handler(
          request("/api/extensions/sign-in", {
            kind: "save-client",
            ...target,
            setup: { ...setup, secret: { ...setup.secret, value: "do-not-dispatch" } },
          }),
        )
      )?.status,
    ).toBe(400);
    expect(signIn.prepareClient).not.toHaveBeenCalled();
    expect(signIn.saveClient).not.toHaveBeenCalled();
  });

  it("lets a local window begin, poll and sign out, and tells a paired device to use the host", async () => {
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerSignIn: signIn as never,
      now: () => now,
    });
    const status = await handler(request("/api/extensions/sign-in", { kind: "status", ...target }));
    expect(await status?.json()).toEqual({ kind: "signed-out" });
    expect(signIn.status).toHaveBeenCalledWith(extensionId, "mcp-docs", "local-window");
    const begun = await handler(request("/api/extensions/sign-in", { kind: "begin", ...target }));
    expect(await begun?.json()).toMatchObject({ kind: "awaiting-consent" });
    expect(signIn.begin).toHaveBeenCalledWith(
      extensionId,
      "mcp-docs",
      "local-window",
      expect.objectContaining({ kind: "local-user" }),
    );
    const polled = await handler(
      request("/api/extensions/sign-in", {
        kind: "poll",
        ...target,
        attemptId: "55000000-0000-4000-8000-000000000001",
      }),
    );
    expect(await polled?.json()).toEqual({ kind: "signed-in", issuer: "auth.example" });
    const out = await handler(request("/api/extensions/sign-in", { kind: "sign-out", ...target }));
    expect(await out?.json()).toEqual({ kind: "signed-out" });

    await handler(pairedDeviceRequest("/api/extensions/sign-in", { kind: "status", ...target }));
    expect(signIn.status).toHaveBeenLastCalledWith(extensionId, "mcp-docs", "remote-device");
    const remote = await handler(
      pairedDeviceRequest("/api/extensions/sign-in", { kind: "begin", ...target }),
    );
    expect(remote?.status).toBe(200);
    expect(await remote?.json()).toMatchObject({ kind: "refused", reason: "local-host-required" });
    expect(signIn.begin).toHaveBeenLastCalledWith(
      extensionId,
      "mcp-docs",
      "remote-device",
      expect.objectContaining({ kind: "remote-device" }),
    );
  });

  it("accepts safe registered-client setup only from an authorized local window", async () => {
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerSignIn: signIn as never,
      now: () => now,
    });
    const setup = {
      kind: "configure-client",
      ...target,
      registration: {
        kind: "registered",
        clientId: "owned-client",
        issuer: "https://auth.example",
        resource: "https://mcp.example/mcp",
        redirectPort: 43126,
      },
    };
    expect((await handler(request("/api/extensions/sign-in", setup)))?.status).toBe(200);
    expect(signIn.configureClient).toHaveBeenCalledWith(
      extensionId,
      "mcp-docs",
      setup.registration,
      "local-window",
    );
    const calls = signIn.configureClient.mock.calls.length;
    expect((await handler(pairedDeviceRequest("/api/extensions/sign-in", setup)))?.status).toBe(
      401,
    );
    expect(
      (
        await handler(
          request("/api/extensions/sign-in", {
            ...setup,
            registration: { ...setup.registration, clientSecret: "must-not-accept" },
          }),
        )
      )?.status,
    ).toBe(400);
    expect(signIn.configureClient).toHaveBeenCalledTimes(calls);
  });

  it("answers 503 on a host without the sign-in service and 400 for a malformed request", async () => {
    const without = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      now: () => now,
    });
    expect(
      (await without(request("/api/extensions/sign-in", { kind: "status", ...target })))?.status,
    ).toBe(503);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerSignIn: signIn as never,
      now: () => now,
    });
    expect(
      (await handler(request("/api/extensions/sign-in", { kind: "poll", ...target })))?.status,
    ).toBe(400);
  });

  it("admits POST /api/extensions/mcp-sign-in/relay only for a person-paired device and passes its binding on sign-in", async () => {
    const attemptId = "55000000-0000-4000-8000-000000000099";
    const relaySignIn = {
      ...signIn,
      begin: vi.fn(async () => ({
        kind: "awaiting-consent" as const,
        attemptId,
        flow: "relay" as const,
        relayable: true,
        authorizationUrl: "https://auth.example/authorize?state=abc",
        expiresAt: "2026-11-20T12:00:00.000Z",
      })),
      relay: vi.fn(async () => ({ kind: "signed-in" as const, issuer: "auth.example" })),
    };
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerSignIn: relaySignIn as never,
      now: () => now,
    });

    // Person-paired device begins with device binding and completes via relay.
    const begun = await handler(
      pairedDeviceRequest("/api/extensions/sign-in", { kind: "begin", ...target }, "host-person"),
    );
    expect(begun?.status).toBe(200);
    expect(relaySignIn.begin).toHaveBeenCalledWith(
      extensionId,
      "mcp-docs",
      "person-paired-device",
      expect.objectContaining({ kind: "remote-device", deviceId: pairedDeviceId }),
      {
        deviceId: pairedDeviceId,
        sessionId: "55000000-0000-4000-8000-000000000002",
        credentialGeneration: 1,
      },
    );

    const relayBody = {
      attemptId,
      callbackUrl: "http://127.0.0.1:43125/oauth/callback?code=abc&state=xyz",
    };
    const relayed = await handler(
      pairedDeviceRequest("/api/extensions/mcp-sign-in/relay", relayBody, "host-person"),
    );
    expect(relayed?.status).toBe(200);
    expect(await relayed?.json()).toEqual({ kind: "signed-in", issuer: "auth.example" });
    expect(relaySignIn.relay).toHaveBeenCalledWith({
      attemptId,
      callbackUrl: relayBody.callbackUrl,
      principalKind: "person-paired-device",
      device: {
        deviceId: pairedDeviceId,
        sessionId: "55000000-0000-4000-8000-000000000002",
        credentialGeneration: 1,
      },
      actor: expect.objectContaining({ kind: "remote-device", deviceId: pairedDeviceId }),
    });

    relaySignIn.relay.mockClear();

    // Unproved, restricted/unproved, agent-grant, local window, and unauthenticated callers are all refused 401.
    const agentGrantRequest = new Request("http://127.0.0.1/api/extensions/mcp-sign-in/relay", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(relayBody),
    });
    bindPrincipalRouteContext(agentGrantRequest, {
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "octant-agent-access",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-000000000002",
        admittedBy: "host-person",
      } as never,
      scopeId: pairedDeviceId as never,
    });
    for (const refusedRequest of [
      pairedDeviceRequest("/api/extensions/mcp-sign-in/relay", relayBody, "hub-roster"),
      pairedDeviceRequest("/api/extensions/mcp-sign-in/relay", relayBody),
      agentGrantRequest,
      request("/api/extensions/mcp-sign-in/relay", relayBody),
      request("/api/extensions/mcp-sign-in/relay", relayBody, {
        "x-octant-window-capability": "wrong",
      }),
    ]) {
      expect((await handler(refusedRequest))?.status).toBe(401);
    }
    expect(relaySignIn.relay).not.toHaveBeenCalled();

    // Malformed body or excess field returns 400 without calling the service.
    expect(
      (
        await handler(
          pairedDeviceRequest(
            "/api/extensions/mcp-sign-in/relay",
            { ...relayBody, verifier: "forbidden" },
            "host-person",
          ),
        )
      )?.status,
    ).toBe(400);
    expect(relaySignIn.relay).not.toHaveBeenCalled();
  });
});

describe("server connection status in Settings", () => {
  const target = { extensionId, componentId: "mcp-docs" };

  it("lists connections for a local window and a paired device, and lets only the window reconnect", async () => {
    const row = { extensionId, componentId: "mcp-docs", serverName: "Docs", state: "ready" };
    const connections = {
      list: vi.fn(async () => ({ servers: [{ ...row, summary: "node docs.js" }] as never })),
      reconnect: vi.fn(async () => ({ kind: "reconnecting" as const })),
    };
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerConnections: connections,
      now: () => now,
    });
    const listed = await handler(request("/api/extensions/connections", { kind: "list" }));
    expect(listed?.status).toBe(200);
    expect(await listed?.json()).toEqual({ servers: [{ ...row, summary: "node docs.js" }] });
    // Another person's device sees how a server is, not what this host runs.
    const paired = await handler(
      pairedDeviceRequest("/api/extensions/connections", { kind: "list" }),
    );
    expect(paired?.status).toBe(200);
    expect(await paired?.json()).toEqual({ servers: [row] });
    expect(connections.list).toHaveBeenCalledTimes(2);

    const remote = await handler(
      pairedDeviceRequest("/api/extensions/connections", { kind: "reconnect", ...target }),
    );
    expect(remote?.status).toBe(401);
    const anonymous = await handler(
      request(
        "/api/extensions/connections",
        { kind: "reconnect", ...target },
        { "x-octant-window-capability": "wrong" },
      ),
    );
    expect(anonymous?.status).toBe(401);
    expect(connections.reconnect).not.toHaveBeenCalled();

    const local = await handler(
      request("/api/extensions/connections", { kind: "reconnect", ...target }),
    );
    expect(local?.status).toBe(200);
    expect(await local?.json()).toEqual({ kind: "reconnecting" });
    expect(connections.reconnect).toHaveBeenCalledWith(extensionId, "mcp-docs", localUser);
    // The host's own person may try a server again from their paired device, recorded as it.
    const own = await handler(
      pairedDeviceRequest(
        "/api/extensions/connections",
        { kind: "reconnect", ...target },
        "host-person",
      ),
    );
    expect(own?.status).toBe(200);
    expect(connections.reconnect).toHaveBeenLastCalledWith(extensionId, "mcp-docs", pairedDevice);
  });

  it("tells only a window or a person-paired device which server a thread needs signed in", async () => {
    const forThread = vi.fn(async () => ({ servers: [] }));
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      mcpServerConnections: { list: vi.fn(), reconnect: vi.fn(), forThread } as never,
      now: () => now,
    });
    const path = "/api/extensions/connections";
    const ask = {
      kind: "thread-sign-in",
      mode: "code",
      threadId: "72000000-0000-4000-8000-00000000000b",
      selections: [],
      references: [],
    };
    for (const refused of [
      pairedDeviceRequest(path, ask, "hub-roster"),
      pairedDeviceRequest(path, ask),
      request(path, ask, { "x-octant-window-capability": "wrong" }),
    ])
      expect((await handler(refused))?.status).toBe(401);
    expect((await handler(request(path, { ...ask, callbackUrl: "http://x" })))?.status).toBe(400);
    expect(forThread).not.toHaveBeenCalled();

    expect((await handler(request(path, ask)))?.status).toBe(200);
    expect((await handler(pairedDeviceRequest(path, ask, "host-person")))?.status).toBe(200);
    expect(forThread).toHaveBeenCalledTimes(2);
    expect(forThread).toHaveBeenCalledWith(ask);
  });
});

describe("plugins pinned to a Project", () => {
  const projectId = "72000000-0000-4000-8000-00000000000a";
  const listing = {
    projects: [{ projectId, name: "Studio", type: "code" }],
    pins: [{ projectId, extensionId }],
  };
  const pins = { list: vi.fn(() => listing), set: vi.fn(() => "recorded" as const) };

  it("lets a local window pin and unpin, lists for a paired device, and refuses its pin", async () => {
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      extensionProjectPins: pins as never,
      now: () => now,
    });
    const set = await handler(
      request("/api/extensions/project-pins", {
        kind: "set",
        projectId,
        extensionId,
        pinned: true,
      }),
    );
    expect(set?.status).toBe(200);
    expect(pins.set).toHaveBeenCalledWith(projectId, extensionId, true, localUser);
    expect(await set?.json()).toEqual(listing);
    const listed = await handler(
      pairedDeviceRequest("/api/extensions/project-pins", { kind: "list" }),
    );
    expect(listed?.status).toBe(200);
    const denied = await handler(
      pairedDeviceRequest("/api/extensions/project-pins", {
        kind: "set",
        projectId,
        extensionId,
        pinned: false,
      }),
    );
    expect(denied?.status).toBe(401);
    expect(pins.set).toHaveBeenCalledTimes(1);
  });

  it("answers 400 when the store refuses the pin", async () => {
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      extensionProjectPins: { ...pins, set: vi.fn(() => "refused" as const) } as never,
      now: () => now,
    });
    const refused = await handler(
      request("/api/extensions/project-pins", {
        kind: "set",
        projectId,
        extensionId,
        pinned: true,
      }),
    );
    expect(refused?.status).toBe(400);
  });

  it("supports set-offer, enforces host-person authority through real product dispatch, and keeps thread diagnostics & proposals properly scoped", async () => {
    const threadId = "72000000-0000-4000-8000-00000000001b";
    const proposalId = "72000000-0000-4000-8000-00000000002c";
    const listingWithOverrides = {
      projects: [{ projectId, name: "Studio", type: "code" as const }],
      pins: [],
      overrides: [{ projectId, extensionId, mode: "suppress" as const }],
    };
    const setOffer = vi.fn(() => "recorded" as const);
    const setLegacy = vi.fn(() => "recorded" as const);
    const decideProposal = vi.fn(async () => ({ kind: "applied" as const, proposalId }));
    const listProposals = vi.fn(() => [
      {
        proposalId,
        threadId,
        projectId,
        projectName: "Studio",
        summary: "Use Linear only with @ in Studio?",
        reason: "Not needed here.",
        changes: [
          {
            extensionId,
            label: "Linear",
            fromMode: "inherit" as const,
            toMode: "suppress" as const,
          },
        ],
        requestedAt: "2026-07-28T12:00:00.000Z",
        expiresAt: "2026-07-28T12:15:00.000Z",
      },
    ]);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      extensionProjectPins: {
        list: () => listingWithOverrides as never,
        set: setLegacy,
        setOffer,
      },
      threadMcpDiagnostics: async ({ request: diagReq, principalContext }) => ({
        status: "ok",
        view: {
          mode: diagReq.mode,
          threadId: diagReq.threadId,
          projectId: projectId as never,
          projectName: "Studio",
          canEditProjectOverride:
            principalContext.principal.kind === "local-window" ||
            (principalContext.principal.kind === "remote-device" &&
              principalContext.principal.admittedBy === "host-person" &&
              principalContext.principal.accessLevel === undefined),
          canSignIn:
            principalContext.principal.kind === "local-window" ||
            (principalContext.principal.kind === "remote-device" &&
              principalContext.principal.admittedBy === "host-person" &&
              principalContext.principal.accessLevel === undefined),
          providerCarriesTools: "supported" as const,
          fixedToolContinuation: "not-applicable" as const,
          nextTurn: [],
        },
      }),
      connectorOfferProposals: {
        list: listProposals as never,
        decide: decideProposal as never,
      },
      now: () => now,
    });

    // Local window can set tri-state offer and list/decide proposals.
    const localOffer = await handler(
      request("/api/extensions/project-pins", {
        kind: "set-offer",
        projectId,
        extensionId,
        mode: "suppress",
      }),
    );
    expect(localOffer?.status).toBe(200);
    expect(setOffer).toHaveBeenCalledWith(projectId, extensionId, "suppress", localUser);
    expect(await localOffer?.json()).toEqual(listingWithOverrides);

    const localProposals = await handler(
      request("/api/extensions/project-offer-proposals", { kind: "list", threadId }),
    );
    expect(localProposals?.status).toBe(200);
    const localApply = await handler(
      request("/api/extensions/project-offer-proposals", {
        kind: "decide",
        proposalId,
        decision: "confirm",
      }),
    );
    expect(localApply?.status).toBe(200);
    expect(decideProposal).toHaveBeenCalledTimes(1);

    // Real authenticated product dispatch + remote route policy checks:
    const remoteRoutes = listDefaultRemoteAuthenticatedRoutes();
    expect(
      remoteRoutes.some(
        (route) =>
          route.match.path === "/api/extensions/thread-diagnostics" &&
          route.methods.includes("POST"),
      ),
    ).toBe(true);
    expect(
      remoteRoutes.some(
        (route) =>
          route.match.path === "/api/extensions/project-offer-proposals" &&
          route.methods.includes("POST"),
      ),
    ).toBe(true);

    const dispatch = createAuthenticatedProductDispatch({
      dispatch: (req) => handler(req),
    });

    const restrictedPrincipals = [
      {
        label: "read-only device",
        principal: {
          kind: "remote-device" as const,
          hostId: "local" as const,
          deviceId: pairedDeviceId as never,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "55000000-0000-4000-8000-000000000002" as never,
          admittedBy: "host-person" as const,
          accessLevel: "read-only" as const,
        },
      },
      {
        label: "approve-and-steer device",
        principal: {
          kind: "remote-device" as const,
          hostId: "local" as const,
          deviceId: pairedDeviceId as never,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "55000000-0000-4000-8000-000000000002" as never,
          admittedBy: "host-person" as const,
          accessLevel: "approve-and-steer" as const,
        },
      },
      {
        label: "hub-introduced device",
        principal: {
          kind: "remote-device" as const,
          hostId: "local" as const,
          deviceId: pairedDeviceId as never,
          credentialGeneration: 1,
          origin: "https://remote.example",
          protocolVersion: 1,
          capabilityDigest: "a".repeat(64),
          sessionId: "55000000-0000-4000-8000-000000000002" as never,
          admittedBy: "hub-roster" as const,
        },
      },
    ];

    for (const entry of restrictedPrincipals) {
      // Refused from mutating Project overrides or deciding proposals (zero writes / zero consumption).
      const deniedPin = await dispatch({
        request: new Request("https://remote.example/api/extensions/project-pins", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "set-offer", projectId, extensionId, mode: "pin" }),
        }),
        principal: entry.principal as never,
      });
      expect(deniedPin?.status, `${entry.label} project-pins`).toBe(403);

      const deniedProposal = await dispatch({
        request: new Request("https://remote.example/api/extensions/project-offer-proposals", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "decide", proposalId, decision: "confirm" }),
        }),
        principal: entry.principal as never,
      });
      expect(deniedProposal?.status, `${entry.label} proposals`).toBe(403);

      // Admitted to read-only thread diagnostics with edit/sign-in false!
      const diagResp = await dispatch({
        request: new Request("https://remote.example/api/extensions/thread-diagnostics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode: "code", threadId }),
        }),
        principal: entry.principal as never,
      });
      expect(diagResp?.status, `${entry.label} thread-diagnostics`).toBe(200);
      expect(await diagResp?.json()).toMatchObject({
        canEditProjectOverride: false,
        canSignIn: false,
      });
    }

    // Agent grant session refused from diagnostics, pins, and proposals.
    const agentGrantPrincipal = {
      kind: "remote-device" as const,
      hostId: "local" as const,
      deviceId: pairedDeviceId as never,
      credentialGeneration: 1,
      origin: AGENT_ACCESS_ORIGIN,
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "55000000-0000-4000-8000-000000000002" as never,
    };
    const agentDiag = await handler(
      (() => {
        const req = new Request("http://127.0.0.1/api/extensions/thread-diagnostics", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mode: "code", threadId }),
        });
        bindPrincipalRouteContext(req, {
          principal: agentGrantPrincipal as never,
          scopeId: pairedDeviceId as never,
        });
        return req;
      })(),
    );
    expect(agentDiag?.status).toBe(401);
    const agentPin = await dispatch({
      request: new Request("https://remote.example/api/extensions/project-pins", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "set-offer", projectId, extensionId, mode: "pin" }),
      }),
      principal: agentGrantPrincipal as never,
    });
    expect(agentPin?.status).toBe(403);
    const agentProposal = await dispatch({
      request: new Request("https://remote.example/api/extensions/project-offer-proposals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "decide", proposalId, decision: "confirm" }),
      }),
      principal: agentGrantPrincipal as never,
    });
    expect(agentProposal?.status).toBe(403);

    // Full host-person paired device passes through real dispatch for pins, proposals, and diagnostics.
    const fullPersonPrincipal = {
      kind: "remote-device" as const,
      hostId: "local" as const,
      deviceId: pairedDeviceId as never,
      credentialGeneration: 1,
      origin: "https://remote.example",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "55000000-0000-4000-8000-000000000002" as never,
      admittedBy: "host-person" as const,
    };
    const fullOffer = await dispatch({
      request: new Request("https://remote.example/api/extensions/project-pins", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "set-offer", projectId, extensionId, mode: "pin" }),
      }),
      principal: fullPersonPrincipal as never,
    });
    expect(fullOffer?.status).toBe(200);
    expect(setOffer).toHaveBeenCalledTimes(2);
    expect(setOffer).toHaveBeenLastCalledWith(projectId, extensionId, "pin", pairedDevice);
    expect(decideProposal).toHaveBeenCalledTimes(1);
  });
});

describe("extension create-skill route", () => {
  it("requires a host-person principal and validates the request", async () => {
    const createSkill = vi.fn(async () => ({
      kind: "skill-created" as const,
      skillName: "code-review",
      snapshot: setupSnapshot(),
    }));
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: registeredWindowStore(),
      createSkill,
      now: () => now,
    });

    const unauthorized = await handler(
      new Request("http://127.0.0.1:4193/api/extensions/skills/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "code-review",
          description: "Review diffs",
          instructions: "Check invariants.",
          target: { kind: "personal" },
        }),
      }),
    );
    expect(unauthorized?.status).toBe(401);
    expect(createSkill).not.toHaveBeenCalled();

    const invalid = await handler(
      request("/api/extensions/skills/create", {
        name: "Bad_Name",
        description: "Review diffs",
        instructions: "Check invariants.",
        target: { kind: "personal" },
      }),
    );
    expect(invalid?.status).toBe(400);
    expect(createSkill).not.toHaveBeenCalled();

    const ok = await handler(
      request("/api/extensions/skills/create", {
        name: "code-review",
        description: "Review diffs",
        instructions: "Check invariants.",
        target: { kind: "personal" },
      }),
    );
    expect(ok?.status).toBe(200);
    expect(createSkill).toHaveBeenCalledTimes(1);
    expect(await ok?.json()).toMatchObject({ kind: "skill-created", skillName: "code-review" });
  });

  it("refuses POST /api/extensions/project-pins with 401 and zero mutations when window authority is revoked while awaiting the body stream", async () => {
    const store = registeredWindowStore();
    const projectId = "72000000-0000-4000-8000-00000000000a";
    const setOffer = vi.fn(() => "recorded" as const);
    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: store,
      extensionProjectPins: {
        list: () => ({ projects: [], pins: [], overrides: [] }) as never,
        set: vi.fn(() => "recorded" as const),
        setOffer,
      },
      now: () => now,
    });

    let pushBody!: (text: string) => void;
    let closeBody!: () => void;
    const bodyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        pushBody = (text) => controller.enqueue(new TextEncoder().encode(text));
        closeBody = () => controller.close();
      },
    });
    const streamingReq = new Request("http://127.0.0.1/api/extensions/project-pins", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": capability,
      },
      body: bodyStream,
      duplex: "half",
    } as RequestInit);

    const pendingResponse = handler(streamingReq);
    // Revoke window authority while the body stream is still pending.
    store.revoke(decodeWindowId(windowId));
    pushBody(JSON.stringify({ kind: "set-offer", projectId, extensionId, mode: "pin" }));
    closeBody();

    const result = await pendingResponse;
    expect(result?.status).toBe(401);
    expect(setOffer).not.toHaveBeenCalled();
  });

  it("enforces real thread-read authorization across Chat, archived Code, read-only/approve-and-steer devices, and host-person windows on /api/extensions/thread-diagnostics", async () => {
    const chatThreadId = "73000000-0000-4000-8000-000000000001";
    const activeCodeThreadId = "73000000-0000-4000-8000-000000000002";
    const archivedCodeThreadId = "73000000-0000-4000-8000-000000000003";
    const activeProjectId = decodeProjectId("73000000-0000-4000-8000-00000000000a");
    const archivedProjectId = decodeProjectId("73000000-0000-4000-8000-00000000000b");
    const otherProjectId = decodeProjectId("73000000-0000-4000-8000-00000000000c");

    const store = registeredWindowStore();
    const reachByWindow = new Map<string, WindowReach>();
    const makeReach = (input: {
      readonly chatProjectId: ReturnType<typeof decodeProjectId> | null;
      readonly codeProjectId: ReturnType<typeof decodeProjectId> | null;
    }): WindowReach => ({
      contextByMode: {
        chat: {
          host: "local" as never,
          mode: "chat",
          projectId: input.chatProjectId,
          boundRoot: null,
        },
        work: { host: "local" as never, mode: "work", projectId: null, boundRoot: null },
        code: {
          host: "local" as never,
          mode: "code",
          projectId: input.codeProjectId,
          boundRoot: null,
        },
      },
      layouts: {
        chat: { kind: "pane", id: "p1" as never, surface: { kind: "welcome" } } as never,
        work: { kind: "pane", id: "p2" as never, surface: { kind: "welcome" } } as never,
        code: { kind: "pane", id: "p3" as never, surface: { kind: "welcome" } } as never,
      },
    });
    // Window holds activeProjectId in Code, and a DIFFERENT Project in Chat (no reach to null-Project Chat or archivedProjectId).
    reachByWindow.set(
      windowId,
      makeReach({ chatProjectId: otherProjectId, codeProjectId: activeProjectId }),
    );

    const providerFamily = Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible");
    const threads = {
      [chatThreadId]: {
        mode: "chat" as const,
        threadId: chatThreadId,
        lifecycle: "active",
        projectId: null,
        projectActive: true,
        version: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000099" as never,
        modelId: "model-a" as never,
        providerFamily,
        carriesTools: true as const,
        offeredExtensionIds: [],
        projectOverrides: new Map(),
      },
      [activeCodeThreadId]: {
        mode: "code" as const,
        threadId: activeCodeThreadId,
        lifecycle: "active",
        projectId: activeProjectId,
        projectName: "Active Code",
        projectActive: true,
        version: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000099" as never,
        modelId: "model-a" as never,
        providerFamily,
        carriesTools: true as const,
        offeredExtensionIds: [],
        projectOverrides: new Map(),
      },
      [archivedCodeThreadId]: {
        mode: "code" as const,
        threadId: archivedCodeThreadId,
        lifecycle: "active",
        projectId: archivedProjectId,
        projectName: "Archived Code",
        projectActive: false,
        version: 1,
        providerInstanceId: "73000000-0000-4000-8000-000000000099" as never,
        modelId: "model-a" as never,
        providerFamily,
        carriesTools: true as const,
        offeredExtensionIds: [],
        projectOverrides: new Map(),
      },
    };
    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      compatibility: () => true,
      catalogStatus: () => "available",
    });
    const realReader = createThreadMcpDiagnosticsReader({
      snapshot: () => setupSnapshot(),
      resolveEffectiveState: (snap, query) => activation.resolve(snap, query),
      readThread: (mode, id) => {
        const found = threads[id as keyof typeof threads];
        return found !== undefined && found.mode === mode ? found : undefined;
      },
      inspectScope: () => [],
      signInStatus: async () => ({ kind: "not-applicable" }),
      addedInSettings: () => false,
      readConfiguration: async () => "",
    });

    const handler = createExtensionRouteHandler({
      service: { snapshot: setupSnapshot, execute: vi.fn() } as never,
      windowAuthorityStore: store,
      now: () => now,
      threadMcpDiagnostics: async ({ request: diagRequest, principalContext }) => {
        const found = threads[diagRequest.threadId as keyof typeof threads];
        if (found === undefined || found.mode !== diagRequest.mode) {
          return { status: "not-found", message: "That thread could not be found." };
        }
        const allowed = authorizeThreadMcpDiagnostics({
          requestMode: diagRequest.mode,
          thread: found,
          principalContext,
          isWindowLive: (scopeId) =>
            store.listWindowIds(now).some((id) => String(id) === String(scopeId)),
          readWindowReach: (scopeId) => reachByWindow.get(String(scopeId)),
          isPairedDeviceScope: (scopeId) => String(scopeId) === pairedDeviceId,
        });
        if (!allowed) {
          return {
            status: "unauthorized",
            message: "Connector diagnostics for that thread are unauthorized.",
          };
        }
        const view = await realReader(diagRequest, {
          actsAsHostPerson: principalActsAsHostPerson(principalContext.principal),
        });
        return view === undefined
          ? { status: "not-found", message: "That thread could not be found." }
          : { status: "ok", view };
      },
    });
    const dispatch = createAuthenticatedProductDispatch({ dispatch: (req) => handler(req) });

    // 1. Chat with no workspace reach -> 401!
    const chatDenied = await handler(
      request("/api/extensions/thread-diagnostics", { mode: "chat", threadId: chatThreadId }),
    );
    expect(chatDenied?.status).toBe(401);

    // 2. Archived Code Project with no reach -> 401!
    const archivedDenied = await handler(
      request("/api/extensions/thread-diagnostics", {
        mode: "code",
        threadId: archivedCodeThreadId,
      }),
    );
    expect(archivedDenied?.status).toBe(401);

    // 3. Active Code read-only paired device -> 200 with read-only flags!
    const readOnlyResp = await dispatch({
      request: new Request("https://remote.example/api/extensions/thread-diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "code", threadId: activeCodeThreadId }),
      }),
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-000000000002",
        admittedBy: "host-person",
        accessLevel: "read-only",
      } as never,
    });
    expect(readOnlyResp?.status).toBe(200);
    expect(await readOnlyResp?.json()).toMatchObject({
      mode: "code",
      threadId: activeCodeThreadId,
      canEditProjectOverride: false,
      canSignIn: false,
    });

    // 4. Active Code approve-and-steer paired device -> 200 with read-only flags!
    const approveSteerResp = await dispatch({
      request: new Request("https://remote.example/api/extensions/thread-diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "code", threadId: activeCodeThreadId }),
      }),
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-000000000002",
        admittedBy: "host-person",
        accessLevel: "approve-and-steer",
      } as never,
    });
    expect(approveSteerResp?.status).toBe(200);
    expect(await approveSteerResp?.json()).toMatchObject({
      mode: "code",
      threadId: activeCodeThreadId,
      canEditProjectOverride: false,
      canSignIn: false,
    });

    // 5. Active Code host-person window with reach -> 200 with editable flags!
    const hostWindowResp = await handler(
      request("/api/extensions/thread-diagnostics", {
        mode: "code",
        threadId: activeCodeThreadId,
      }),
    );
    expect(hostWindowResp?.status).toBe(200);
    expect(await hostWindowResp?.json()).toMatchObject({
      mode: "code",
      threadId: activeCodeThreadId,
      canEditProjectOverride: true,
      canSignIn: true,
    });

    // 6. Hub-introduced device refused with 401!
    const hubResp = await dispatch({
      request: new Request("https://remote.example/api/extensions/thread-diagnostics", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "code", threadId: activeCodeThreadId }),
      }),
      principal: {
        kind: "remote-device",
        hostId: "local",
        deviceId: pairedDeviceId,
        credentialGeneration: 1,
        origin: "https://remote.example",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "55000000-0000-4000-8000-000000000002",
        admittedBy: "hub-roster",
      } as never,
    });
    expect(hubResp?.status).toBe(401);
  });
});

function registeredWindowStore(): WindowAuthorityStore {
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: windowId as never, capability, now });
  return windowAuthorityStore;
}

function setupSnapshot(): ExtensionSnapshot {
  return {
    sequence: 0 as never,
    snapshotAt: "2026-07-28T12:00:00.000Z" as never,
    packages: [],
    collisions: [],
  };
}
