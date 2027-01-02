import {
  CheckoutDraftComputerContext,
  AddRepositoryToComputerContext,
  type OpenRepositoryBootstrap,
} from "../projects/addRepositoryToComputerContext";
import { decodeProjectId } from "@octant/contracts/projects";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { decodeHostId, LOCAL_HOST_ID, type HostIdentity } from "@octant/contracts/host";
import { decodeThreadId, decodeImageGenerationScopeId, decodeVideoJobId } from "@octant/contracts";
import { createArchivedWorktreesClient } from "@octant/client-runtime/archived-worktrees-client";
import { createPairedThreadSecretsClient } from "@octant/client-runtime/paired-thread-secrets-client";
import { useContext, type ContextType } from "react";
import { ComposerStashScopeContext } from "../composer/ComposerStashControls";
import { OctantHarnessOffContext } from "../providers/octantHarnessOff";
import type { RemoteCheckoutSurfaceProps } from "../remote/RemoteWorkspace";
import { GATEWAY, GATEWAY_SEEN } from "../settings/harness/harness.test-support";
import { VideoClientContext } from "../video/ThreadVideoClips";
import { HOST_ID, ORIGIN, readyPairedBridge } from "./pairedComputerTestBridge.test-support";

const surfaces: RemoteCheckoutSurfaceProps[] = [];
const videoClients: Array<ContextType<typeof VideoClientContext>> = [];
const draftScopes: Array<ContextType<typeof ComposerStashScopeContext>> = [];
const harnessReadings: Array<ContextType<typeof OctantHarnessOffContext>> = [];
vi.mock("../remote/RemoteWorkspace", () => ({
  RemoteCheckoutSurface: (props: RemoteCheckoutSurfaceProps) => {
    surfaces.push(props);
    videoClients.push(useContext(VideoClientContext));
    draftScopes.push(useContext(ComposerStashScopeContext));
    harnessReadings.push(useContext(OctantHarnessOffContext));
    return <p>Paired computer's Code</p>;
  },
}));

const { PairedComputerCheckoutSurface } = await import("./PairedComputerCheckoutSurface");

const LAPTOP = decodeHostId(HOST_ID);
const hosts: ReadonlyArray<HostIdentity> = [
  { hostId: LOCAL_HOST_ID, displayName: "This Mac", health: "healthy", capabilities: ["code"] },
  { hostId: LAPTOP, displayName: "Laptop", health: "healthy", capabilities: ["code"] },
];

async function surfaceFor(
  actsAsHostPerson: boolean,
  sent: URL[] = [],
  handleProductRequest?: Parameters<typeof readyPairedBridge>[1] extends infer O
    ? O extends { readonly handleProductRequest?: infer H }
      ? H
      : never
    : never,
) {
  surfaces.length = 0;
  videoClients.length = 0;
  draftScopes.length = 0;
  harnessReadings.length = 0;
  const bridge = await readyPairedBridge(sent, {
    actsAsHostPerson,
    ...(handleProductRequest === undefined ? {} : { handleProductRequest }),
  });
  const thisComputer = { list: vi.fn(), clipUrl: vi.fn() };
  render(
    <VideoClientContext.Provider value={thisComputer}>
      <PairedComputerCheckoutSurface
        bridge={bridge}
        hosts={hosts}
        selectedHostId={LAPTOP}
        onSelectHost={() => undefined}
      />
    </VideoClientContext.Provider>,
  );
  return thisComputer;
}

describe("a paired computer's Code start screen", () => {
  it("offers the start form once that computer says this device acts as its person", async () => {
    await surfaceFor(true);
    await waitFor(() => expect(surfaces.at(-1)?.actsAsHostPerson).toBe(true));
    const latest = surfaces.at(-1);
    // Threads are followed by short reads, and the page's address, which names
    // a thread on this computer, never opens one on the other.
    expect(latest?.clients.browserAutomation?.pairedControl).toBeDefined();
    expect(latest?.clients.code.threadEvents).toBe("poll");
    expect(latest?.followsContinuationLink).toBe(false);
    expect(latest?.connected).toBe(true);
  });

  it("forwards the paired computer's read-only grant to the thread surface", async () => {
    surfaces.length = 0;
    const bridge = await readyPairedBridge([], {
      actsAsHostPerson: false,
      accessLevel: "read-only",
    });
    render(
      <PairedComputerCheckoutSurface
        bridge={bridge}
        hosts={hosts}
        selectedHostId={LAPTOP}
        onSelectHost={() => undefined}
      />,
    );
    await waitFor(() => expect(surfaces.at(-1)?.readOnly).toBe(true));
  });

  it("keeps a desktop draft aimed at the paired computer when cloning from its start form", async () => {
    surfaces.length = 0;
    const bridge = await readyPairedBridge([], { actsAsHostPerson: true });
    const select = vi.fn();
    const open = vi.fn<OpenRepositoryBootstrap>();
    const pairing = {
      pairWithPairingCode: vi.fn(),
      listPairedComputers: vi.fn(),
      forgetPairedComputer: vi.fn(),
      settlePairedComputer: vi.fn(),
      requestPairedComputer: vi.fn(),
    };
    render(
      <CheckoutDraftComputerContext.Provider value={{ pairing, select }}>
        <AddRepositoryToComputerContext.Provider value={open}>
          <PairedComputerCheckoutSurface
            bridge={bridge}
            hosts={hosts}
            selectedHostId={LAPTOP}
            onSelectHost={vi.fn()}
            selectProjectRequest={{ fromDraft: true, sequence: 1 }}
          />
        </AddRepositoryToComputerContext.Provider>
      </CheckoutDraftComputerContext.Provider>,
    );
    await waitFor(() => expect(surfaces.at(-1)?.onCloneFromThisComputer).toBeDefined());
    surfaces.at(-1)?.onCloneFromThisComputer?.();
    const target = open.mock.calls[0]?.[0];
    if (typeof target !== "object" || !target.onAdded) throw Error("Missing clone choice");
    expect(target.destinationHostId).toBe(LAPTOP);
    expect(target.projectId).toBeUndefined();
    expect(select).not.toHaveBeenCalled();
    const id = decodeProjectId("80000000-0000-4000-8000-000000000003");
    target.onAdded(id);
    expect(select).toHaveBeenCalledWith(LAPTOP, id);
  });
  it("shows the threads without a start form to a device that computer restricts", async () => {
    await surfaceFor(false);
    await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
    // Give the standing read time to answer; it must stay restricted.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(surfaces.every((props) => props.actsAsHostPerson === false)).toBe(true);
    expect(videoClients.every((client) => client === undefined)).toBe(true);
    expect(draftScopes.at(-1)).toMatchObject({ host: HOST_ID, reconcilePurges: undefined });
  });

  it("lists and opens video clips through the paired computer's session", async () => {
    const scopeId = decodeImageGenerationScopeId("d4000000-0000-4000-8000-000000000002");
    const jobId = decodeVideoJobId("d4000000-0000-4000-8000-000000000003");
    const sent: URL[] = [];
    const thisComputer = await surfaceFor(true, sent);
    await waitFor(() => expect(surfaces.at(-1)?.actsAsHostPerson).toBe(true));
    const paired = videoClients.at(-1);

    await expect(paired?.list({ threadKind: "thread.checkout", scopeId })).resolves.toEqual({
      jobs: [],
    });
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:paired-clip");
    try {
      await expect(paired?.clipUrl(jobId)).resolves.toMatchObject({ url: "blob:paired-clip" });
      expect(createObjectURL).toHaveBeenCalledOnce();
      const clip = createObjectURL.mock.calls[0]?.[0];
      if (clip === undefined || !("arrayBuffer" in clip))
        throw new Error("The player did not receive a clip blob.");
      expect(new Uint8Array(await clip.arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
    } finally {
      createObjectURL.mockRestore();
    }
    const videoRequests = sent.filter((url) => url.pathname.startsWith("/api/video/"));
    expect(videoRequests.map((url) => [url.origin, url.pathname])).toEqual([
      [ORIGIN, "/api/video/jobs"],
      [ORIGIN, "/api/video/clip"],
      [ORIGIN, "/api/video/clip"],
      [ORIGIN, "/api/video/clip"],
    ]);
    expect(videoRequests[0]?.searchParams.get("scopeId")).toBe(String(scopeId));
    expect(thisComputer.list).not.toHaveBeenCalled();
    expect(thisComputer.clipUrl).not.toHaveBeenCalled();
  });

  it("lists a thread's MCP tool approvals on that computer, so one Needs you opens can be answered there", async () => {
    const sent: URL[] = [];
    await surfaceFor(true, sent);
    await waitFor(() => expect(surfaces.at(-1)?.actsAsHostPerson).toBe(true));
    const client = surfaces.at(-1)?.extensionClient;
    expect(client?.toolGrantsAvailable).toBe(true);
    await client?.listToolApprovals().catch(() => undefined);
    expect(sent.some((url) => url.pathname === "/api/extensions/tool-approvals")).toBe(true);
  });

  it("restores a cleaned-up worktree through the paired computer's session, for the person's own device only", async () => {
    const threadId = decodeThreadId("a1b2c3d4-0000-4000-8000-000000000001");
    const staleThreadId = decodeThreadId("a1b2c3d4-0000-4000-8000-000000000002");
    const sent: URL[] = [];
    await surfaceFor(true, sent, ({ method, path, body }) => {
      if (method !== "POST" || path !== "/api/code/cleaned-up-worktrees/restore") return undefined;
      const parsed =
        typeof body === "object" && body !== null
          ? (body as { readonly threadId?: string })
          : undefined;
      if (parsed?.threadId === String(staleThreadId)) {
        return Response.json(
          {
            kind: "cleaned-up-worktree-refused",
            reason: "branch-changed",
            message: "The branch moved since cleanup.",
          },
          { status: 409 },
        );
      }
      return Response.json({ kind: "cleaned-up-worktree-restored", threadId });
    });
    await waitFor(() => expect(surfaces.at(-1)?.actsAsHostPerson).toBe(true));
    const port = surfaces.at(-1)?.worktreePort;
    expect(port).toBeDefined();
    if (port === undefined) throw new Error("no worktree port");

    const client = createArchivedWorktreesClient(port);
    await expect(client.restore(threadId)).resolves.toEqual({
      kind: "cleaned-up-worktree-restored",
      threadId,
    });
    await expect(client.restore(staleThreadId)).resolves.toEqual({
      kind: "cleaned-up-worktree-refused",
      reason: "branch-changed",
      message: "The branch moved since cleanup.",
    });
    const restore = sent.find((url) => url.pathname === "/api/code/cleaned-up-worktrees/restore");
    expect(restore?.origin).toBe(ORIGIN);

    await surfaceFor(false);
    await waitFor(() => expect(surfaces.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(surfaces.every((props) => props.worktreePort === undefined)).toBe(true);
  });

  it("lists and answers a thread's secret cards through the paired computer's session", async () => {
    const threadId = "a1b2c3d4-0000-4000-8000-000000000011";
    const sent: URL[] = [];
    await surfaceFor(true, sent, ({ method, path, body }) => {
      if (method !== "POST" || path !== "/api/thread-secrets/paired") return undefined;
      const parsed =
        typeof body === "object" && body !== null
          ? (body as { readonly kind?: string })
          : undefined;
      return parsed?.kind === "list"
        ? Response.json({ requests: [], active: [] })
        : Response.json({ status: "accepted" });
    });
    await waitFor(() => expect(surfaces.at(-1)?.actsAsHostPerson).toBe(true));
    const secretsPort = surfaces.at(-1)?.clients.threadSecrets;
    expect(secretsPort).toBeDefined();
    if (secretsPort === undefined) throw new Error("no thread secrets port");

    const secrets = createPairedThreadSecretsClient(secretsPort);
    await expect(secrets.read(threadId)).resolves.toEqual({ requests: [], active: [] });
    await expect(
      secrets.answer(threadId, {
        id: "a1b2c3d4-0000-4000-8000-000000000015",
        action: "decline",
      }),
    ).resolves.toEqual({ status: "accepted" });
    expect(
      sent.filter((url) => url.pathname === "/api/thread-secrets/paired").map((url) => url.origin),
    ).toEqual([ORIGIN, ORIGIN]);
  });

  it("tells its threads which accounts Octant Harness keeps back on that computer, by its name", async () => {
    await surfaceFor(true, [], ({ path }) =>
      path === "/api/providers/bootstrap"
        ? Response.json({
            instances: [GATEWAY],
            defaults: { permissionPersistence: "current-session", version: 0 },
            observedStates: [{ ...GATEWAY_SEEN, threadsOff: "octant-harness-off" }],
            threadsOffInstanceIds: [GATEWAY.id],
          })
        : undefined,
    );
    await waitFor(() =>
      expect(harnessReadings.at(-1)).toEqual({
        accounts: new Set([String(GATEWAY.id)]),
        computer: "Laptop",
        readAgain: expect.any(Function),
      }),
    );
  });

  it("reads confirmed purges from a computer that paired this device at Full", async () => {
    vi.stubGlobal("indexedDB", {});
    try {
      const sent: URL[] = [];
      await surfaceFor(true, sent);
      await waitFor(() =>
        expect(sent.some((url) => url.pathname === "/api/host-control/thread-retention")).toBe(
          true,
        ),
      );
      expect(draftScopes.at(-1)).toMatchObject({
        host: HOST_ID,
        reconcilePurges: expect.any(Function),
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
