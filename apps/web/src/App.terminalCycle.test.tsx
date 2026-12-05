import type { CodeClient } from "@octant/client-runtime/code-client";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  client,
  codeShellBootstrap,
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
vi.mock("./code/xtermRuntime", () => ({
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
  function runningShells(): CodeClient {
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
    } as CodeClient;
  }

  const shownTerminal = (): HTMLElement =>
    within(screen.getByRole("complementary", { name: "Right Utility Dock" })).getByRole("region", {
      name: "Repository terminal",
    });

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
        codeClient={runningShells()}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(codeShellBootstrap())}
      />,
    );
    // The first shell opens from the side panel's +, which a wide window shows.
    await user.click(await screen.findByRole("button", { name: "Open a tool" }));
    await user.click(await screen.findByRole("menuitem", { name: /^Terminal/ }));
    // The terminal pane and its engine are loaded on first use.
    await waitFor(() => expect(shownTerminal()).toBeVisible(), { timeout: 5_000 });
    act(() => within(shownTerminal()).getByRole("textbox", { name: "Terminal caret" }).focus());

    // One terminal: the chord changes nothing.
    press("ArrowDown");
    expect(within(shownTerminal()).getByRole("textbox", { name: "Terminal caret" })).toHaveFocus();

    // Another shell opens from the panel's +, as a tab of its own.
    await user.click(screen.getByRole("button", { name: "Open a tool" }));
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
});
