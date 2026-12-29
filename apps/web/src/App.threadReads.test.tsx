import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ZenClient } from "@octant/client-runtime/zen-client";
import { DEFAULT_ZEN_APPEARANCE, DEFAULT_ZEN_VIEWPORT } from "@octant/contracts/zen";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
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

/** Zen with one card, live on the given checkout thread. */
function zenShowing(threadId: string, title: string): ZenClient {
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
        minimized: false,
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
    expect(await screen.findByRole("region", { name: "Zen workspace" })).toBeVisible();
    await waitFor(() => expect(markedUnread()).not.toContain(String(shown.id)), { timeout: 5_000 });
    expect(screen.getByRole("region", { name: "Zen workspace" })).toBeVisible();
  });
});
