import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { DEFAULT_ZEN_APPEARANCE, DEFAULT_ZEN_VIEWPORT } from "@octant/contracts/zen";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  bootstrap as shellBootstrap,
  chats,
  client,
  checkoutShellBootstrap,
  checkoutThreadRows,
  codes,
  projectWindowCapability,
  projects,
  providers,
  windowId,
} from "./App.test-fixtures";
import { decision } from "./decisions/decisions.test-fixtures";
import { writeInAppNotices } from "./notifications/desktopNotificationMode";

/** Two checkout threads, the first open in the pane, each with activity to have read. */
async function twoThreads(): Promise<CheckoutThreadClient> {
  const base = codes();
  const threads = (await checkoutThreadRows(base, 2))();
  const activity = threads.map((thread) => ({ threadId: thread.id, lastSequence: 4 }));
  const { bootstrap } = base;
  return {
    ...base,
    bootstrap: vi.fn(async () => ({ ...(await bootstrap()), threads, activity }) as never),
    navigation: vi.fn(async () => ({ threads, activity }) as never),
  };
}

/** Zen with one card on the given checkout thread, live unless it is folded. */
function zenShowing(threadId: string, title: string, minimized = false): ZenClient {
  const at = "2026-07-26T12:00:00.000Z";
  const sourceContext = {
    hostId: "local-host",
    mode: "code",
    projectId: null,
    threadKind: "code",
    threadId,
  };
  const space = {
    zoneId: "zen-zone-1",
    windowId,
    version: 1,
    elements: [
      {
        elementId: "00000000-0000-4000-8000-000000000921",
        kind: "thread",
        sourceContext,
        geometry: { x: 40, y: 40, width: 480, height: 360 },
        zIndex: 1,
        minimized,
        locked: false,
      },
    ],
    viewport: DEFAULT_ZEN_VIEWPORT,
    appearance: DEFAULT_ZEN_APPEARANCE,
    active: true,
    barCollapsed: false,
    layout: "arrange",
    assistant: null,
    research: null,
    createdAt: at,
    updatedAt: at,
  };
  const entry = {
    catalogRef: `code:${threadId}`,
    hostId: "local-host",
    hostLabel: "This Mac",
    mode: "code",
    projectId: null,
    projectLabel: "Unfiled",
    threadId,
    title,
    status: "active",
    recentActivityAt: at,
    providerInstanceId: "50000000-0000-4000-8000-000000000001",
    modelId: "model-a",
    sourceContext,
  };
  return {
    bootstrap: vi.fn(async () => ({ space, focusZone: null, windowId })),
    command: vi.fn(async () => ({ result: "mutation", space })),
    searchThreads: vi.fn(async () => ({ query: "", entries: [entry] })),
  } as never;
}

/** The checkout threads this window keeps as marked unread. */
function markedUnread(): ReadonlyArray<string> {
  const kept = JSON.parse(localStorage.getItem("octant.thread.checkout.readCursors.v2") ?? "{}");
  return Object.values(kept.hosts ?? {}).flatMap(
    (host) => (host as { readonly markedUnread?: ReadonlyArray<string> }).markedUnread ?? [],
  );
}

/** The desk once it stands, which waits for a part of the app that loads when first asked for. */
const zenDesk = () => screen.findByRole("region", { name: "Zen workspace" }, { timeout: 10_000 });

describe("reads behind a page", () => {
  afterEach(() => {
    writeInAppNotices(false);
    vi.restoreAllMocks();
  });

  it("keeps the thread under Home unread when the person opens another one from there", async () => {
    const user = userEvent.setup();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    writeInAppNotices(true);
    const checkoutThreadClient = await twoThreads();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={checkoutThreadClient}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const sidebar = await screen.findByRole("navigation", { name: "Projects" });
    const row = (name: RegExp) => within(sidebar).getByRole("button", { name });
    await waitFor(() => expect(row(/^Synthetic thread 1,/)).toBeVisible());
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" }, { timeout: 10_000 });
    await user.pointer({ target: row(/^Controller foundation,/), keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Mark as unread" }));
    await waitFor(() => expect(row(/^Controller foundation,.*Finished/)).toBeVisible());
    const notice = await screen.findByRole("button", { name: "Open thread" });

    const reads = vi.mocked(checkoutThreadClient.navigation).mock.calls.length;
    await user.click(row(/^Synthetic thread 1,/));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    // Opening a thread asks the host how far it has come, then reads it.
    await waitFor(() =>
      expect(vi.mocked(checkoutThreadClient.navigation).mock.calls.length).toBeGreaterThan(reads),
    );
    await waitFor(() => expect(row(/^Synthetic thread 1,/)).toHaveAttribute("aria-current"));

    expect(row(/^Controller foundation,.*Finished/)).toBeVisible();
    // Nor is its notice answered: nobody has looked at it.
    expect(notice).toBeVisible();
  });

  it("keeps the thread covered by Inbox unread when another thread opens from the sidebar", async () => {
    const user = userEvent.setup();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    writeInAppNotices(true);
    const checkoutThreadClient = await twoThreads();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={checkoutThreadClient}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const sidebar = await screen.findByRole("navigation", { name: "Projects" });
    const row = (name: RegExp) => within(sidebar).getByRole("button", { name });
    await waitFor(() => expect(row(/^Synthetic thread 1,/)).toBeVisible());

    await user.click(screen.getByRole("button", { name: /^Inbox/ }));
    await screen.findByRole("heading", { level: 1, name: "Inbox" });
    await user.pointer({ target: row(/^Controller foundation,/), keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Mark as unread" }));
    await waitFor(() => expect(row(/^Controller foundation,.*Finished/)).toBeVisible());

    await user.click(row(/^Synthetic thread 1,/));
    await waitFor(() =>
      expect(screen.queryByRole("heading", { level: 1, name: "Inbox" })).toBeNull(),
    );
    await waitFor(() => expect(row(/^Synthetic thread 1,/)).toHaveAttribute("aria-current"));

    expect(row(/^Controller foundation,.*Finished/)).toBeVisible();
  });

  it("clears Finished when the thread already in front is opened from its row", async () => {
    const user = userEvent.setup();
    const checkoutThreadClient = await twoThreads();
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={checkoutThreadClient}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    const sidebar = await screen.findByRole("navigation", { name: "Projects" });
    const row = (name: RegExp) => within(sidebar).getByRole("button", { name });
    await waitFor(() => expect(row(/^Controller foundation,/)).toHaveAttribute("aria-current"));
    await user.pointer({ target: row(/^Controller foundation,/), keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Mark as unread" }));
    await waitFor(() => expect(row(/^Controller foundation,.*Finished/)).toBeVisible());

    await user.click(row(/^Controller foundation,/));
    await waitFor(() => expect(markedUnread()).toEqual([]));
    expect(
      within(sidebar).queryByRole("button", { name: /^Controller foundation,.*Finished/ }),
    ).toBeNull();
  });

  it("reads the thread a Zen card shows, while Zen covers the panes", async () => {
    const user = userEvent.setup();
    const checkoutThreadClient = await twoThreads();
    const { checkouts, threads } = await checkoutThreadClient.bootstrap();
    const shown = threads[1];
    if (shown === undefined) throw new Error("There is no second thread.");
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={{
          ...checkoutThreadClient,
          thread: vi.fn(
            async (threadId) =>
              ({
                checkout: checkouts[0],
                lastSequence: 4,
                thread: threads.find(({ id }) => id === threadId),
              }) as never,
          ),
        }}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
        zenClient={zenShowing(String(shown.id), shown.title)}
      />,
    );
    const sidebar = await screen.findByRole("navigation", { name: "Projects" });
    const row = await within(sidebar).findByRole("button", { name: /^Synthetic thread 1,/ });
    await user.pointer({ target: row, keys: "[MouseRight]" });
    await user.click(await screen.findByRole("menuitem", { name: "Mark as unread" }));
    expect(markedUnread()).toContain(String(shown.id));

    fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
    expect(await zenDesk()).toBeVisible();
    await waitFor(() => expect(markedUnread()).not.toContain(String(shown.id)), { timeout: 5_000 });
    expect(screen.getByRole("region", { name: "Zen workspace" })).toBeVisible();
  });
});

describe("a thread on the Zen desk that waits for an answer", () => {
  it("draws a tool that waits in its card, over the window's own connection", async () => {
    const checkoutThreadClient = await twoThreads();
    const { checkouts, threads } = await checkoutThreadClient.bootstrap();
    const shown = threads[1];
    if (shown === undefined) throw new Error("There is no second thread.");
    const approval = {
      approvalId: "00000000-0000-4000-8000-000000000931",
      threadId: shown.id,
      projectId: shown.projectId,
      extensionId: "00000000-0000-4000-8000-000000000932",
      packageId: "00000000-0000-4000-8000-000000000933",
      componentId: "files-server",
      serverName: "files",
      providerToolName: "plugin__files__read",
      mcpToolName: "read_file",
      inputJson: "{}",
      requestedAt: "2026-12-28T09:00:00.000Z",
      rememberable: true,
      answerCovers: "server",
    };
    const decideToolApproval = vi.fn(async () => true);
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={{
          ...checkoutThreadClient,
          thread: async () => ({ checkout: checkouts[0], lastSequence: 4, thread: shown }) as never,
        }}
        extensionClient={
          {
            toolGrantsAvailable: true,
            snapshot: async () => ({ packages: [] }),
            listToolApprovals: async () => [approval],
            decideToolApproval,
          } as never
        }
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
        zenClient={zenShowing(String(shown.id), shown.title)}
      />,
    );
    await screen.findByRole("navigation", { name: "Projects" });
    fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
    const desk = await zenDesk();
    const request = await within(desk).findByRole(
      "group",
      { name: "Extension tool approval" },
      { timeout: 10_000 },
    );
    await userEvent.click(within(request).getByRole("button", { name: "Deny" }));
    expect(decideToolApproval).toHaveBeenCalledExactlyOnceWith({
      approvalId: approval.approvalId,
      decision: "denied",
    });
  });

  it("reads each other kind of request over the connections a pane reads it over", async () => {
    const checkoutThreadClient = await twoThreads();
    const { checkouts, threads } = await checkoutThreadClient.bootstrap();
    const shown = threads[1];
    if (shown === undefined) throw new Error("There is no second thread.");
    // No pane of this window shows a thread, so the card alone reads these.
    const kinds = [
      "/api/agent-runs/parent-summary",
      "/api/automations/proposals",
      "/api/browser/approvals",
      "/api/offers",
    ];
    const read = new Set<string>();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      read.add(new URL(input instanceof Request ? input.url : input).pathname);
      return new Response("not found", { status: 404 });
    });
    const projectClient = projects();
    // What a subagent asks is in the agent's own session, and brings its list.
    const session = vi.fn(async () => ({
      session: { id: "00000000-0000-4000-8000-000000000941", mode: "code", status: "running" },
      questions: [],
      approvals: [{ id: "00000000-0000-4000-8000-000000000942", status: "pending", source: {} }],
    }));
    try {
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={{
            ...checkoutThreadClient,
            thread: async () =>
              ({ checkout: checkouts[0], lastSequence: 4, thread: shown }) as never,
          }}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          nativeHarnessClient={{ routing: () => new Promise(() => {}), session } as never}
          projectClient={projectClient}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(shellBootstrap())}
          zenClient={zenShowing(String(shown.id), shown.title)}
        />,
      );
      await screen.findByRole("navigation", { name: "Projects" });
      expect(kinds.filter((path) => read.has(path))).toEqual([]);
      expect(projectClient.listMemoryProposals).not.toHaveBeenCalled();
      fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
      await zenDesk();
      await waitFor(() => expect(kinds.filter((path) => read.has(path))).toEqual(kinds), {
        timeout: 10_000,
      });
      await waitFor(() => expect(projectClient.listMemoryProposals).toHaveBeenCalled());
      expect(session).toHaveBeenCalledWith(String(shown.id));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says so on a folded card, from the list the window reads as the desk opens", async () => {
    const checkoutThreadClient = await twoThreads();
    const shown = (await checkoutThreadClient.bootstrap()).threads[1];
    if (shown === undefined) throw new Error("There is no second thread.");
    // The host lists what a thread waits with once the window shows that thread,
    // and the thread's own state says nothing of a tool.
    let deskInFront = false;
    let reads = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      if (!String(input).includes("/api/pending-requests"))
        return new Response("not found", { status: 404 });
      reads += 1;
      const ask = {
        kind: "tool-approval",
        askId: "00000000-0000-4000-8000-000000000931",
        mode: "code",
        projectId: shown.projectId,
        threadId: shown.id,
        threadTitle: shown.title,
        requestedAt: "2026-12-28T09:00:00.000Z",
        text: "Allow read_file from files?",
      };
      return Response.json({ requests: [], truncated: false, asks: deskInFront ? [ask] : [] });
    });
    try {
      render(
        <App
          folderlessThreadClient={chats()}
          checkoutThreadClient={checkoutThreadClient}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(checkoutShellBootstrap())}
          zenClient={zenShowing(String(shown.id), shown.title, true)}
        />,
      );
      await screen.findByRole("navigation", { name: "Projects" });
      await waitFor(() => expect(reads).toBeGreaterThan(0));
      deskInFront = true;
      fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
      const desk = await zenDesk();
      const card = await within(desk).findByRole("group", { name: shown.title });
      expect(await within(card).findByText("Needs you", {}, { timeout: 5_000 })).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** A desk with one folded card that remembers whether it is in front, as the host does. */
async function rememberingDesk(
  thread: { readonly id: unknown; readonly title: string },
  /** What the host waits for before it takes that the desk is closed. */
  closing: () => Promise<void> = async () => {},
) {
  const { searchThreads, bootstrap } = zenShowing(String(thread.id), thread.title, true);
  let desk = await bootstrap();
  const inFront = () => desk.space?.active === true;
  const take = (active: boolean) => {
    if (desk.space === null) throw new Error("There is no desk.");
    const space = { ...desk.space, active, version: desk.space.version + 1 };
    desk = { ...desk, space: space as never };
    return space;
  };
  take(false);
  const zenClient = {
    searchThreads,
    bootstrap: async () => desk,
    command: async (command: { readonly active?: boolean }) => {
      if (command.active === false) await closing();
      return { result: "mutation", space: take(command.active ?? inFront()) };
    },
  } as never as ZenClient;
  return { inFront, zenClient };
}

describe("the Inbox behind the Zen desk", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The app with that desk, a host that lists what `listed` says, and the Inbox open. */
  async function openInbox(zenClient: ZenClient, listed: () => ReadonlyArray<typeof decision>) {
    const read = vi.fn(() => Response.json({ requests: listed(), truncated: false, asks: [] }));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
      String(input).includes("/api/pending-requests")
        ? read()
        : new Response("not found", { status: 404 }),
    );
    render(
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={await twoThreads()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
        zenClient={zenClient}
      />,
    );
    await screen.findByRole("navigation", { name: "Projects" });
    await userEvent.click(await screen.findByRole("button", { name: /^Inbox/ }));
    return read;
  }
  const press = () => fireEvent.keyDown(window, { key: "e", ctrlKey: true, altKey: true });
  const deskShown = () => screen.queryByRole("region", { name: "Zen workspace" });
  // The desk hides what stands behind it from assistive technology.
  const answerField = () =>
    screen.queryByRole("textbox", { name: "Your own answer", hidden: true });

  it("keeps an answer half written there while the desk opens and closes", async () => {
    const shown = (await (await twoThreads()).bootstrap()).threads[1];
    if (shown === undefined) throw new Error("There is no second thread.");
    const { zenClient } = await rememberingDesk(shown);
    const read = await openInbox(zenClient, () => [decision]);
    await waitFor(() => expect(answerField()).not.toBeNull(), { timeout: 10_000 });
    const answer = screen.getByRole("textbox", { name: "Your own answer" });
    await userEvent.type(answer, "Use a different branch");
    answer.blur();

    const before = read.mock.calls.length;
    press();
    await zenDesk();
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(before));
    const during = read.mock.calls.length;
    press();
    await waitFor(() => expect(deskShown()).toBeNull());
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(during));
    expect(answerField()).toBe(answer);
    expect(answer).toHaveValue("Use a different branch");
  });

  it("lets a request go that the window no longer reaches, once the host has closed the desk", async () => {
    const shown = (await (await twoThreads()).bootstrap()).threads[1];
    if (shown === undefined) throw new Error("There is no second thread.");
    let close = () => {};
    const { inFront, zenClient } = await rememberingDesk(
      shown,
      () =>
        new Promise((resolve) => {
          close = resolve;
        }),
    );
    // The host lists what the desk's thread waits with while the desk is open.
    const read = await openInbox(zenClient, () => (inFront() ? [decision] : []));
    press();
    await zenDesk();
    await waitFor(() => expect(answerField()).not.toBeNull(), { timeout: 10_000 });

    const during = read.mock.calls.length;
    press();
    await waitFor(() => expect(deskShown()).toBeNull());
    await waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(during));
    expect(inFront()).toBe(true);
    close();
    await waitFor(() => expect(answerField()).toBeNull(), { timeout: 5_000 });
  });
});
