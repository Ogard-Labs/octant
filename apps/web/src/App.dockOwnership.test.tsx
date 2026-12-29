import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  checkoutShellBootstrap,
  checkoutThreadId,
  client,
  codes,
  leaveSettings,
  openSettingsFromSidebar,
  projectWindowCapability,
  projects,
  providers,
  windowId,
} from "./App.test-fixtures";

vi.mock("./checkout/xtermRuntime", () => ({
  loadPromptIconFont: async () => undefined,
  mount: (element: HTMLElement) => {
    const caret = document.createElement("textarea");
    caret.setAttribute("aria-label", "Terminal caret");
    element.append(caret);
    return {
      dispose: () => caret.remove(),
      focus: () => caret.focus(),
      setInteractive: () => undefined,
      setOutput: () => undefined,
    };
  },
}));

describe("dock tool ownership and optional-read suspension", () => {
  // Preload the lazy surfaces this flow opens so cold CI imports do not consume
  // Testing Library's wait budget; each surface still renders through its lazy boundary.
  beforeAll(async () => {
    await Promise.all([
      import("./shell/RightUtilityDock"),
      import("./dockModules/TerminalModule"),
      import("./app/ReaderPagesContainer"),
      import("./app/SettingsContainer"),
      import("./shell/SettingsView"),
    ]);
  }, 30_000);

  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("pauses optional dock capability reads while covered or hidden, resumes once, and keeps running tools and waiting approvals alive", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);

    const baseCode = codes();
    const listed = await baseCode.navigation();
    const codeApi: CheckoutThreadClient = {
      ...baseCode,
      navigation: vi.fn(async () => ({
        ...listed,
        runtime: [
          {
            threadId: checkoutThreadId,
            executing: false,
            awaitingInput: true,
            awaitingKind: "approval",
          },
        ],
      })) as never,
      executeOperation: vi.fn(async (command) =>
        command.kind === "start-terminal" || command.kind === "attach-terminal"
          ? ({
              kind: "terminal-state",
              operationId: command.operationId,
              terminalId: command.terminalId,
              state: "running",
            } as never)
          : ({ kind: "operation-accepted", operationId: command.operationId } as never),
      ),
    } as CheckoutThreadClient;

    const planClient = {
      read: vi.fn(async () => ({ plan: null, history: [] })),
    };
    const shipClient = {
      targets: vi.fn(async () => []),
      execute: vi.fn(),
    };
    const canvasClient = {
      threadReferenceCards: vi.fn(async () => ({ cards: [] })),
    };
    const agentRunClient = {
      parentSummary: vi.fn(async () => ({ entries: [] })),
      center: vi.fn(async () => ({ items: [] })),
    };

    render(
      <App
        agentRunClient={agentRunClient as never}
        canvasClient={canvasClient as never}
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        planClient={planClient as never}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
        shipClient={shipClient as never}
      />,
    );

    await screen.findByRole(
      "region",
      { name: "Workspace pane: Controller foundation" },
      { timeout: 5_000 },
    );

    // Wait for initial optional dock reads to settle once for the active thread.
    await waitFor(() => expect(planClient.read).toHaveBeenCalled(), { timeout: 5_000 });
    await waitFor(() => expect(shipClient.targets).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    await waitFor(() => expect(canvasClient.threadReferenceCards).toHaveBeenCalled(), {
      timeout: 5_000,
    });
    await waitFor(() => expect(agentRunClient.parentSummary).toHaveBeenCalled(), {
      timeout: 5_000,
    });

    // Open a Terminal in the side panel so a running tool session is attached to this thread.
    await user.click(await screen.findByRole("button", { name: "Add tool" }, { timeout: 5_000 }));
    await user.click(
      await screen.findByRole("menuitem", { name: /^Terminal/ }, { timeout: 5_000 }),
    );
    const sidePanel = await screen.findByRole(
      "complementary",
      { name: "Side panel" },
      { timeout: 5_000 },
    );
    expect(
      await within(sidePanel).findByRole(
        "region",
        { name: "Repository terminal" },
        { timeout: 5_000 },
      ),
    ).toBeVisible();

    const terminalIdsBefore = new Set(
      vi
        .mocked(codeApi.executeOperation)
        .mock.calls.map(([cmd]) => cmd)
        .filter((cmd) => cmd.kind === "start-terminal" || cmd.kind === "attach-terminal")
        .map((cmd) => ("terminalId" in cmd ? String(cmd.terminalId) : "")),
    );
    expect(terminalIdsBefore.size).toBe(1);

    const beforeCover = {
      plan: planClient.read.mock.calls.length,
      ship: shipClient.targets.mock.calls.length,
      canvas: canvasClient.threadReferenceCards.mock.calls.length,
      runs: agentRunClient.parentSummary.mock.calls.length,
    };

    // Cover the workspace with Home: optional reads pause while the running terminal
    // stays alive (no stop-terminal) and the waiting approval counts on Inbox.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" }, { timeout: 5_000 });
    expect(
      await screen.findByRole("button", { name: "Inbox, 1 waiting" }, { timeout: 5_000 }),
    ).toBeVisible();
    expect(planClient.read).toHaveBeenCalledTimes(beforeCover.plan);
    expect(shipClient.targets).toHaveBeenCalledTimes(beforeCover.ship);
    expect(canvasClient.threadReferenceCards).toHaveBeenCalledTimes(beforeCover.canvas);
    expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(beforeCover.runs);

    // Open Settings over Home, leave Settings with Back, then step Back to the thread.
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" }, { timeout: 5_000 });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("region", { name: "Home" }, { timeout: 5_000 })).toBeVisible();
    expect(planClient.read).toHaveBeenCalledTimes(beforeCover.plan);

    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull(), {
      timeout: 5_000,
    });

    // Returning to the thread resumes optional dock reads ONCE and preserves the Terminal tab.
    await waitFor(() => expect(planClient.read).toHaveBeenCalledTimes(beforeCover.plan + 1), {
      timeout: 5_000,
    });
    expect(shipClient.targets).toHaveBeenCalledTimes(beforeCover.ship + 1);
    expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(beforeCover.runs + 1);
    expect(canvasClient.threadReferenceCards.mock.calls.length).toBeGreaterThanOrEqual(
      beforeCover.canvas,
    );
    expect(
      await within(
        await screen.findByRole("complementary", { name: "Side panel" }, { timeout: 5_000 }),
      ).findByRole("region", { name: "Repository terminal" }, { timeout: 5_000 }),
    ).toBeVisible();

    const beforeHidden = {
      plan: planClient.read.mock.calls.length,
      ship: shipClient.targets.mock.calls.length,
      canvas: canvasClient.threadReferenceCards.mock.calls.length,
      runs: agentRunClient.parentSummary.mock.calls.length,
    };

    // Hiding the window pauses optional reads; becoming visible resumes once without stopping the terminal.
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      act(() => {
        fireEvent(document, new Event("visibilitychange"));
      });
      expect(planClient.read).toHaveBeenCalledTimes(beforeHidden.plan);
      expect(shipClient.targets).toHaveBeenCalledTimes(beforeHidden.ship);
      expect(canvasClient.threadReferenceCards).toHaveBeenCalledTimes(beforeHidden.canvas);
      expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(beforeHidden.runs);

      visibility.mockReturnValue("visible");
      act(() => {
        fireEvent(document, new Event("visibilitychange"));
      });
      await waitFor(() => expect(planClient.read).toHaveBeenCalledTimes(beforeHidden.plan + 1), {
        timeout: 5_000,
      });
      expect(shipClient.targets).toHaveBeenCalledTimes(beforeHidden.ship + 1);
      // Both dock capabilities (+1) and the pane's own active run monitor (+1) resume once on visibility.
      expect(agentRunClient.parentSummary).toHaveBeenCalledTimes(beforeHidden.runs + 2);
    } finally {
      visibility.mockRestore();
    }

    // Also confirm Escape from Settings does not stop the running terminal.
    await openSettingsFromSidebar(user);
    await screen.findByRole("region", { name: "Settings" }, { timeout: 5_000 });
    await leaveSettings(user);
    await waitFor(() => expect(screen.queryByRole("region", { name: "Settings" })).toBeNull(), {
      timeout: 5_000,
    });

    // Running terminal was never stopped or duplicated across coverage/Settings/visibility transitions.
    const terminalIdsAfter = new Set(
      vi
        .mocked(codeApi.executeOperation)
        .mock.calls.map(([cmd]) => cmd)
        .filter((cmd) => cmd.kind === "start-terminal" || cmd.kind === "attach-terminal")
        .map((cmd) => ("terminalId" in cmd ? String(cmd.terminalId) : "")),
    );
    expect(terminalIdsAfter).toEqual(terminalIdsBefore);
    const terminalStops = vi
      .mocked(codeApi.executeOperation)
      .mock.calls.filter(([cmd]) => cmd.kind === "stop-terminal").length;
    expect(terminalStops).toBe(0);
  });
});
