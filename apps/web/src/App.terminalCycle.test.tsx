import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  client,
  checkoutThreadId,
  checkoutShellBootstrap,
  codes,
  projectWindowCapability,
  projects,
  providers,
  windowId,
} from "./App.test-fixtures";

type Intercept = (event: KeyboardEvent) => boolean;
const engine = vi.hoisted(() => ({
  interceptors: new WeakMap<Element, (event: KeyboardEvent) => boolean>(),
}));

// The terminal engine draws on a canvas, so a caret of its own stands in for
// it. Everything above the engine is the shell's own.
vi.mock("./checkout/xtermRuntime", () => ({
  loadPromptIconFont: async () => undefined,
  mount: (element: HTMLElement, options: { readonly interceptKey?: Intercept }) => {
    const caret = document.createElement("textarea");
    caret.setAttribute("aria-label", "Terminal caret");
    element.append(caret);
    if (options.interceptKey !== undefined) {
      engine.interceptors.set(element, options.interceptKey);
    }
    return {
      dispose: () => caret.remove(),
      focus: () => caret.focus(),
      setInteractive: () => undefined,
      setOutput: () => undefined,
    };
  },
}));

/**
 * Cycling terminals rendered through the whole shell: every Terminal is a tab
 * of the side panel and one is in front, so moving to another means bringing
 * its tab forward and waiting for it to attach before the caret can go there.
 */
describe("cycling terminals from the keyboard in the shell", () => {
  function runningShells(): CheckoutThreadClient {
    return {
      ...codes(),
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
  }

  const shownTerminal = (): HTMLElement =>
    within(screen.getByRole("complementary", { name: "Side panel" })).getByRole("region", {
      name: "Repository terminal",
    });

  // The shell frame can appear before the first thread has mounted its tool bar.
  async function openFirstTerminal(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole("button", { name: "Add tool" }, { timeout: 5_000 }));
    await user.click(await screen.findByRole("menuitem", { name: /^Terminal/ }));
  }

  const panelTabs = (): HTMLElement => screen.getByRole("tablist", { name: "Side panel" });
  const sessionTab = (name: string): HTMLElement => within(panelTabs()).getByRole("tab", { name });
  const sessionTabs = (): ReadonlyArray<HTMLElement> =>
    within(panelTabs())
      .getAllByRole("tab")
      .filter((tab) => (tab.textContent ?? "").startsWith("Terminal"));

  function press(key: "ArrowDown" | "ArrowUp"): void {
    const terminal = document.activeElement?.closest("section");
    const intercept = terminal == null ? undefined : engine.interceptors.get(terminal);
    if (intercept === undefined) throw new Error("No terminal holds the keyboard");
    act(() => {
      intercept(
        new KeyboardEvent("keydown", { key, ctrlKey: true, shiftKey: true, cancelable: true }),
      );
    });
  }

  async function caretInShownSession(name: string): Promise<void> {
    await waitFor(() => {
      expect(sessionTab(name)).toHaveAttribute("aria-selected", "true");
      expect(
        within(shownTerminal()).getByRole("textbox", { name: "Terminal caret" }),
      ).toHaveFocus();
    });
  }

  it("brings the next session forward with the caret in it, and wraps back", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <App
        checkoutThreadClient={runningShells()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await openFirstTerminal(user);
    // The terminal pane and its engine are loaded on first use.
    await waitFor(() => expect(shownTerminal()).toBeVisible(), { timeout: 5_000 });
    act(() => within(shownTerminal()).getByRole("textbox", { name: "Terminal caret" }).focus());

    // One terminal: the chord changes nothing.
    press("ArrowDown");
    expect(within(shownTerminal()).getByRole("textbox", { name: "Terminal caret" })).toHaveFocus();

    // Another shell opens from the panel's +, as a tab of its own.
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Terminal/ }));
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    const [first, second] = sessionTabs().map((tab) => tab.textContent ?? "");
    await waitFor(() => expect(shownTerminal()).toBeVisible());
    act(() => within(shownTerminal()).getByRole("textbox", { name: "Terminal caret" }).focus());

    press("ArrowDown");
    await caretInShownSession(first!);
    press("ArrowDown");
    await caretInShownSession(second!);
    press("ArrowUp");
    await caretInShownSession(first!);
  });

  it("gives every Terminal after the thread's own a shell of its own, ended when its tab closes", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const codeApi = runningShells();
    const commands = () =>
      vi
        .mocked(codeApi.executeOperation)
        .mock.calls.map(([command]) => command)
        .filter((command) => command.kind.endsWith("-terminal"));
    const reached = (kind: string) =>
      new Set(
        commands()
          .filter((command) => command.kind === kind)
          .map((command) => ("terminalId" in command ? String(command.terminalId) : "")),
      );
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await openFirstTerminal(user);
    // The terminal pane and its engine are loaded on first use.
    await waitFor(() => expect(shownTerminal()).toBeVisible(), { timeout: 15_000 });
    // The first is the thread's own Terminal, the thread's shell.
    await waitFor(() =>
      expect(reached("attach-terminal")).toEqual(new Set([String(checkoutThreadId)])),
    );

    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Terminal/ }));
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    // The next is a new shell, not a second view of the first.
    await waitFor(() => expect(reached("attach-terminal").size).toBe(2));
    const [added] = [...reached("attach-terminal")].filter((id) => id !== String(checkoutThreadId));
    expect(added).toBeDefined();

    // Closing the added tab ends its shell; closing the thread's own leaves the
    // thread's shell running, as moving it to the bottom panel does.
    const addedLabel = sessionTabs()[1]?.textContent ?? "";
    await user.click(within(panelTabs()).getByRole("button", { name: `Close ${addedLabel}` }));
    await waitFor(() => expect(reached("stop-terminal")).toEqual(new Set([added])));
    await waitFor(() => expect(sessionTabs()).toHaveLength(1));
    const ownLabel = sessionTabs()[0]?.textContent ?? "";
    await user.click(within(panelTabs()).getByRole("button", { name: `Close ${ownLabel}` }));
    // The last tool to close takes the panel with it.
    await waitFor(() => expect(screen.queryByRole("tablist", { name: "Side panel" })).toBeNull());
    expect(reached("stop-terminal")).toEqual(new Set([added]));
  }, 30_000);

  /** Two Terminals, the second added from the +, on a host that refuses every stop. */
  async function addedTerminalWhoseStopIsRefused(failure: {
    readonly category: string;
    readonly message: string;
  }) {
    window.localStorage.clear();
    const user = userEvent.setup();
    const running = runningShells();
    const codeApi = {
      ...running,
      executeOperation: vi.fn(
        async (command: Parameters<CheckoutThreadClient["executeOperation"]>[0]) =>
          command.kind === "stop-terminal"
            ? ({ kind: "operation-failed", operationId: command.operationId, failure } as never)
            : running.executeOperation(command),
      ),
    } as CheckoutThreadClient;
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await openFirstTerminal(user);
    await waitFor(() => expect(shownTerminal()).toBeVisible(), { timeout: 15_000 });
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Terminal/ }));
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    const addedId = sessionTabs()[1]?.getAttribute("data-panel-tab");
    const addedLabel = sessionTabs()[1]?.textContent ?? "";
    await user.click(within(panelTabs()).getByRole("button", { name: `Close ${addedLabel}` }));
    return { addedId };
  }

  it("brings an added Terminal's tab back, and says why, when Plan refuses to stop its shell", async () => {
    const { addedId } = await addedTerminalWhoseStopIsRefused({
      category: "unauthorized",
      message: "Operation is unauthorized.",
    });
    // A close after Plan can stop the shell, so its tab stays the way to reach it.
    const said = await screen.findByText(/so its tab is open again/);
    expect(said.parentElement).toHaveTextContent(
      "Couldn't stop the Terminal's shell. Operation is unauthorized, so",
    );
    await waitFor(() =>
      expect(sessionTabs().map((tab) => tab.getAttribute("data-panel-tab"))).toContain(addedId),
    );
  }, 30_000);

  it("keeps an added Terminal's tab closed, and says its shell may run on, when no close can stop it", async () => {
    // The shell is held under a checkout the thread has left, which no close
    // from this window reaches: a tab that came back could never be closed.
    const { addedId } = await addedTerminalWhoseStopIsRefused({
      category: "invalid",
      message: "Thread or checkout is invalid.",
    });
    const said = await screen.findByText(/so it may still be running/);
    expect(said.parentElement).toHaveTextContent(
      "Couldn't stop the Terminal's shell. Thread or checkout is invalid, so",
    );
    expect(sessionTabs().map((tab) => tab.getAttribute("data-panel-tab"))).not.toContain(addedId);
  }, 30_000);

  it("preserves open Terminal tabs and active selection across covering and uncovering Home without spawning a duplicate session or stopping shells", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const runningTerminalIds = new Set<string>();
    const codeApi: CheckoutThreadClient = {
      ...codes(),
      executeOperation: vi.fn(async (command) => {
        if (command.kind === "start-terminal") {
          runningTerminalIds.add(String(command.terminalId));
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: command.terminalId,
            state: "running",
          } as never;
        }
        if (command.kind === "attach-terminal") {
          return {
            kind: "terminal-state",
            operationId: command.operationId,
            terminalId: command.terminalId,
            state: runningTerminalIds.has(String(command.terminalId)) ? "running" : "unavailable",
          } as never;
        }
        return { kind: "operation-accepted", operationId: command.operationId } as never;
      }),
    } as CheckoutThreadClient;
    const terminalCommandsOf = (kind: "start-terminal" | "attach-terminal" | "stop-terminal") =>
      vi
        .mocked(codeApi.executeOperation)
        .mock.calls.map(([command]) => command)
        .filter((command) => command.kind === kind);
    const terminalIdsOf = (kind: "start-terminal" | "attach-terminal" | "stop-terminal") =>
      new Set(
        terminalCommandsOf(kind).map((command) =>
          "terminalId" in command ? String(command.terminalId) : "",
        ),
      );
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await openFirstTerminal(user);
    await waitFor(() => expect(shownTerminal()).toBeVisible(), { timeout: 15_000 });
    await waitFor(() => expect(terminalCommandsOf("start-terminal")).toHaveLength(1));
    expect(terminalIdsOf("start-terminal")).toEqual(new Set([String(checkoutThreadId)]));

    // Open a second Terminal tab so selection restoration is observable.
    await user.click(screen.getByRole("button", { name: "Add tool" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Terminal/ }));
    await waitFor(() => expect(sessionTabs()).toHaveLength(2));
    await waitFor(() => expect(terminalCommandsOf("start-terminal")).toHaveLength(2));
    const sessionsBeforeCover = terminalIdsOf("start-terminal");
    expect(sessionsBeforeCover.size).toBe(2);
    const selectedBeforeCover = sessionTabs()
      .find((tab) => tab.getAttribute("aria-selected") === "true")
      ?.getAttribute("data-panel-tab");
    expect(selectedBeforeCover).toBeTruthy();

    // Cover the workspace with Home, then step Back to the thread.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Home" })).toBeNull());
    await waitFor(() => expect(shownTerminal()).toBeVisible());

    // Same two tabs, same selected tab, exact start-terminal count (2), zero stops,
    // independently of legitimate attach-terminal reattachments.
    expect(sessionTabs()).toHaveLength(2);
    expect(
      sessionTabs()
        .find((tab) => tab.getAttribute("aria-selected") === "true")
        ?.getAttribute("data-panel-tab"),
    ).toBe(selectedBeforeCover);
    expect(terminalCommandsOf("start-terminal")).toHaveLength(2);
    expect(terminalIdsOf("start-terminal")).toEqual(sessionsBeforeCover);
    expect(terminalIdsOf("attach-terminal")).toEqual(sessionsBeforeCover);
    expect(terminalCommandsOf("stop-terminal")).toHaveLength(0);
  }, 30_000);
});
