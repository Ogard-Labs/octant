import { createDefaultDeviceKeyStore, createRemoteSessionBridge } from "@octant/client-runtime";
import { decodeCodeThreadId } from "@octant/contracts/code";
import { describe, expect, it, vi } from "vitest";
import { ORIGIN, readyPairedBridge } from "../host/pairedComputerTestBridge.test-support";
import { createArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import {
  canvasClientFor,
  createRemoteProductClients,
  remoteProductPort,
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
      "networkAccess",
      "setNetworkAccess",
      "renewNetworkPage",
      "exportOffers",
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
});
