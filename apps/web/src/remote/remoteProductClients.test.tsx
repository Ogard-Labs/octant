import { createDefaultDeviceKeyStore, createRemoteSessionBridge } from "@octant/client-runtime";
import { decodeCodeThreadId } from "@octant/contracts/code";
import { decodeProviderInstanceId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { ORIGIN, readyPairedBridge } from "../host/pairedComputerTestBridge.test-support";
import { createArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import {
  canvasClientFor,
  createRemoteDiscoveryClient,
  createRemoteProductClients,
  createRemoteProviderClient,
  createRemoteProviderDeviceSignIn,
  externalContentClientFor,
  remoteProductPort,
  replicaMembershipClientFor,
  toolCallRecordsClientFor,
} from "./remoteProductClients";

describe("remote product clients", () => {
  it("lets a paired browser read a person's saved decision answers and never write them", () => {
    const bridge = createRemoteSessionBridge({
      fetch: vi.fn(),
      deviceKeyStore: createDefaultDeviceKeyStore(),
    });
    const { canvas } = createRemoteProductClients(bridge);
    expect(canvas.choiceAnswers).toBeTypeOf("function");
    expect(canvas).not.toHaveProperty("reviseChoiceAnswers");
    expect(canvas).not.toHaveProperty("comment");
  });

  it("polls paired Code events without losing the thread cursor", async () => {
    const sent: URL[] = [];
    const bridge = await readyPairedBridge(sent);
    expect(createRemoteProductClients(bridge).code.threadEvents).toBeUndefined();

    const clients = createRemoteProductClients(bridge, { threadEvents: "poll" });
    const thread = decodeCodeThreadId("a1b2c3d4-0000-4000-8000-000000000001");
    for await (const frame of clients.code.subscribe(thread, 4, new AbortController().signal)) {
      void frame;
    }

    const read = sent.find((url) => url.pathname === `/api/code/threads/${thread}/events`);
    expect(read?.origin).toBe(ORIGIN);
    expect(read?.searchParams.get("wait")).toBe("0");
    expect(read?.searchParams.get("afterSequence")).toBe("4");
    expect(clients.code.threadEvents).toBe("poll");
  });

  it("builds the restore client from the session's port, and not with the shell's clients", async () => {
    const sent: URL[] = [];
    const bridge = await readyPairedBridge(sent);
    const thread = decodeCodeThreadId("a1b2c3d4-0000-4000-8000-000000000001");
    expect(createRemoteProductClients(bridge)).not.toHaveProperty("worktrees");
    await createArchivedWorktreesClient(remoteProductPort(bridge))
      .restore(thread)
      .catch(() => undefined);
    const restore = sent.find((url) => url.pathname === "/api/code/cleaned-up-worktrees/restore");
    expect(restore?.origin).toBe(ORIGIN);
  });

  it("offers a paired browser a server Project's preview and vitals, with no port forward onto the host's loopback", async () => {
    const sent: URL[] = [];
    const bridge = await readyPairedBridge(sent);
    const { serverProjects, terminalSessions } = createRemoteProductClients(bridge);
    expect(serverProjects?.previewCommand).toBeTypeOf("function");
    expect(serverProjects?.resources).toBeTypeOf("function");
    expect(serverProjects).not.toHaveProperty("forwardCommand");
    expect(serverProjects).not.toHaveProperty("forwardRead");
    expect(terminalSessions?.list).toBeTypeOf("function");
    expect(terminalSessions?.history).toBeTypeOf("function");

    await serverProjects?.resources?.("80000000-0000-4000-8000-000000000099");
    await terminalSessions?.list("80000000-0000-4000-8000-000000000001" as never).catch(() => {});
    await terminalSessions?.history("80000000-0000-4000-8000-000000000002").catch(() => {});

    const resources = sent.find((url) => url.pathname === "/api/server-projects/resources");
    expect(resources?.origin).toBe(ORIGIN);
    expect(resources?.searchParams.get("projectId")).toBe("80000000-0000-4000-8000-000000000099");
    expect(sent.find((url) => url.pathname === "/api/terminal-sessions/list")?.origin).toBe(ORIGIN);
    expect(sent.find((url) => url.pathname === "/api/terminal-sessions/history")?.origin).toBe(
      ORIGIN,
    );
  });

  describe("the Canvas controls only the host's own person has", () => {
    const personControls = [
      "create",
      "importHtml",
      "recipes",
      "networkAccess",
      "setNetworkAccess",
      "renewNetworkPage",
      "exportOffers",
      "exportHistory",
      "prepareExport",
      "decideExport",
      "dismissExportNotice",
      "revokePublicShare",
      "publicLinkSettings",
      "setPublicLinkSettings",
      "comments",
      "comment",
      "listDesignSystems",
      "applyDesignSystem",
    ] as const;
    const clients = () =>
      createRemoteProductClients(
        createRemoteSessionBridge({
          fetch: vi.fn(),
          deviceKeyStore: createDefaultDeviceKeyStore(),
        }),
      );

    it("gives a person-paired browser the network switch, public links, export approval, comments and design-system switch", () => {
      const canvas = canvasClientFor(clients(), true);
      for (const control of personControls) expect(canvas[control]).toBeTypeOf("function");
    });

    it("never gives a person-paired browser the host's native folder picker", () => {
      const canvas = canvasClientFor(clients(), true);
      expect(canvas).not.toHaveProperty("chooseExportFolder");
      expect(canvas).not.toHaveProperty("exportFolder");
    });

    it("offers a hub-introduced, restricted or read-only browser none of them", () => {
      const canvas = canvasClientFor(clients(), false);
      for (const control of personControls) expect(canvas).not.toHaveProperty(control);
    });
  });

  it("exposes replica membership and tool-call records clients only for host-person sessions", async () => {
    const sent: URL[] = [];
    const bridge = await readyPairedBridge(sent);
    const clients = createRemoteProductClients(bridge);

    expect(replicaMembershipClientFor(clients, false)).toBeUndefined();
    expect(toolCallRecordsClientFor(clients, false)).toBeUndefined();

    const membership = replicaMembershipClientFor(clients, true);
    expect(membership).toBeDefined();
    await membership?.read().catch(() => undefined);
    expect(sent.some((url) => url.pathname === "/api/replica-membership/state")).toBe(true);

    const records = toolCallRecordsClientFor(clients, true);
    expect(records).toBeDefined();
    await records
      ?.readToolCallRecords({
        mode: "work",
        threadId: "a1b2c3d4-0000-4000-8000-000000000001",
        turnId: "a1b2c3d4-0000-4000-8000-000000000002",
      })
      .catch(() => undefined);
    expect(sent.some((url) => url.pathname === "/api/threads/tool-call-records")).toBe(true);
  });

  it("sends paired organization device-code sign-in requests over the paired provider routes and never desktop routes", async () => {
    const sent: URL[] = [];
    const bridge = await readyPairedBridge(sent);
    const deviceSignIn = createRemoteProviderDeviceSignIn(bridge);

    await deviceSignIn({
      kind: "begin",
      instance: "00000000-0000-4000-8000-000000000912",
      acknowledgeTerms: false,
    }).catch(() => undefined);
    await deviceSignIn({
      kind: "poll",
      instance: "00000000-0000-4000-8000-000000000912",
      attemptId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    }).catch(() => undefined);

    const paths = sent.map((url) => url.pathname);
    expect(paths).toContain("/api/providers/device-sign-in/begin");
    expect(paths).toContain("/api/providers/device-sign-in/poll");
    expect(paths.some((path) => path.startsWith("/api/desktop/"))).toBe(false);
  });

  it("loads allowed agent choices through the paired host's authenticated session", async () => {
    const sent: URL[] = [];
    const requests: unknown[] = [];
    const catalog = { computers: [], projects: [], targets: [] };
    const bridge = await readyPairedBridge(sent, {
      actsAsHostPerson: true,
      accessLevel: "full",
      handleProductRequest: ({ path, body }) => {
        if (path !== "/api/thread-mentions/agents") return undefined;
        requests.push(body);
        return Response.json(catalog);
      },
    });
    const request = { mode: "work", threadId: "a1b2c3d4-0000-4000-8000-000000000001" } as const;
    expect(await createRemoteProviderClient(bridge).readAgentMentions?.(request)).toEqual(catalog);
    expect(requests).toEqual([request]);
    expect(sent.find((url) => url.pathname === "/api/thread-mentions/agents")?.origin).toBe(ORIGIN);
  });

  it("probes remote providers via probe-provider command instead of the local-only probe path", async () => {
    const sent: URL[] = [];
    const seenBodies: unknown[] = [];
    const bridge = await readyPairedBridge(sent, {
      actsAsHostPerson: true,
      accessLevel: "full",
      handleProductRequest: ({ path, body }) => {
        if (path === "/api/providers/commands") {
          seenBodies.push(body);
          return Response.json({ kind: "provider-created" });
        }
        if (path === "/api/providers/discovery/scan") {
          return Response.json({
            kind: "scan-completed",
            snapshot: { scannedAt: "2026-12-16T00:00:00.000Z", candidates: [] },
          });
        }
        return undefined;
      },
    });
    const instanceId = decodeProviderInstanceId("00000000-0000-4000-8000-000000000913");
    await createRemoteProviderClient(bridge)
      .probe(instanceId)
      .catch(() => undefined);
    await createRemoteDiscoveryClient(bridge)
      .scan()
      .catch(() => undefined);

    const paths = sent.map((url) => url.pathname);
    expect(paths).toContain("/api/providers/commands");
    expect(paths).toContain("/api/providers/discovery/scan");
    expect(paths.some((path) => path.endsWith("/probe"))).toBe(false);
    expect(seenBodies).toContainEqual({ kind: "probe-provider", instanceId });
    bridge.disconnect();
  });

  describe("the thread outside-content mark over a paired session", () => {
    const threadId = "40000000-0000-4000-8000-000000000001";
    const markedState = {
      threadId,
      externalContentIngested: true,
      version: 3,
      ingestionCount: 2,
      sources: [
        {
          sourceLabel: "web-fetch",
          ingestionCount: 2,
          firstIngestedAt: "2026-10-12T10:00:00.000Z",
          lastIngestedAt: "2026-10-12T10:05:00.000Z",
        },
      ],
    };
    const clearedState = {
      threadId,
      externalContentIngested: false,
      version: 4,
      ingestionCount: 0,
      sources: [],
    };

    it("enables reading and clearing only for host-person-paired sessions and sends nothing otherwise", async () => {
      const sent: URL[] = [];
      const bodies: unknown[] = [];
      const bridge = await readyPairedBridge(sent, {
        actsAsHostPerson: true,
        wrapFetch: (inner) => async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input));
          if (url.pathname === "/api/thread-external-content") {
            const raw =
              typeof init?.body === "string"
                ? init.body
                : init?.body !== undefined && init.body !== null
                  ? await new Response(init.body).text()
                  : input instanceof Request
                    ? await input.clone().text()
                    : "";
            const parsed: unknown = JSON.parse(raw);
            bodies.push(parsed);
            return typeof parsed === "object" &&
              parsed !== null &&
              "kind" in parsed &&
              parsed.kind === "clear"
              ? Response.json({ kind: "cleared", state: clearedState })
              : Response.json(markedState);
          }
          return inner(input, init);
        },
      });
      const clients = createRemoteProductClients(bridge);

      // The ungated base client and any non-host-person session stay unavailable and make no calls.
      expect(clients.externalContent?.externalContentAvailable).toBe(false);
      const restricted = externalContentClientFor(clients, false);
      expect(restricted?.externalContentAvailable).toBe(false);
      await expect(
        restricted?.readExternalContent({ mode: "code", threadId }),
      ).rejects.toMatchObject({ category: "unavailable" });
      await expect(
        restricted?.clearExternalContent({ mode: "code", threadId, expectedVersion: 3 }),
      ).rejects.toMatchObject({ category: "unavailable" });
      expect(sent.filter((url) => url.pathname === "/api/thread-external-content")).toEqual([]);

      // A host-person-paired session reads and clears over the paired origin.
      const hostPerson = externalContentClientFor(clients, true);
      expect(hostPerson?.externalContentAvailable).toBe(true);
      await expect(hostPerson?.readExternalContent({ mode: "code", threadId })).resolves.toEqual(
        markedState,
      );
      await expect(
        hostPerson?.clearExternalContent({ mode: "code", threadId, expectedVersion: 3 }),
      ).resolves.toEqual({ kind: "cleared", state: clearedState });

      const calls = sent.filter((url) => url.pathname === "/api/thread-external-content");
      expect(calls).toHaveLength(2);
      for (const call of calls) expect(call.origin).toBe(ORIGIN);
      expect(bodies).toEqual([
        { kind: "read", mode: "code", threadId },
        { kind: "clear", mode: "code", threadId, expectedVersion: 3 },
      ]);
    });
  });
});
