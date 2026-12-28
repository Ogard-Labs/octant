import { DockBarTestHost } from "../shell/dockBarHost.test-support";
import { SidePanelPanes } from "../shell/SidePanelPanes";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { XtermAdapterRuntime } from "./XtermTerminalAdapter";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { CodeTerminalPane } from "./CodeTerminalPane";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { workspaceSurfaceTitle } from "../shell/workspaceTabLifecycle";
import { useRunningPrograms } from "./terminalRunningPrograms";
import { publishRunningProgram } from "./terminalShellPrograms";
import { TerminalSettings } from "./TerminalSettings";
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { checkoutThreadClient, ids, scope, terminalResult } from "./CodeDeliveryPane.test-fixtures";
import { MarkdownFileActionsContext } from "../markdown/markdownLinkActions";
import { TerminalEditorContext } from "./terminalEditor";

// The terminal pane's own rules load with the pane, beside the shared pane rules.
const codeStyles = ["src/styles/code.css", "src/checkout/code-terminal-pane.css"]
  .map((path) => readFileSync(resolve(process.cwd(), path), "utf8"))
  .join("\n");

describe("CodeTerminalPane", () => {
  it("lets the emulator fill the pane without a second terminal toolbar", () => {
    expect(codeStyles).not.toContain(".code-terminal-pane .code-delivery-pane__toolbar {");
    expect(codeStyles).toContain(
      ".code-terminal-pane__context-menu {\n  display: block;\n  width: 100%;\n  height: 100%;",
    );
    expect(codeStyles).toContain(
      '.code-terminal-pane > :is([aria-label="Repository terminal"], [aria-label="Project terminal"]) {\n  min-height: 0;',
    );
    expect(codeStyles).not.toContain(
      '.code-terminal-pane > :is([aria-label="Repository terminal"], [aria-label="Project terminal"]) {\n  min-height: 0;\n  flex: 1;\n  padding: var(--oct-space-3)',
    );
    expect(codeStyles).toContain("overflow: hidden;");
  });

  it("gives the emulator a box its padding is not part of, so no line or row runs into it", () => {
    // The engine fits its columns and rows to the box's computed width and
    // height, which hold the padding when the box is sized to its border.
    const box = codeStyles.match(
      /\n\.code-terminal-pane > :is\(\[aria-label="Repository terminal"\][^{]*\{[^}]+\}/,
    )?.[0];
    expect(box).toContain("box-sizing: content-box;");
    expect(box).toContain("flex: 1;");
  });

  it("puts the terminal canvas directly under the tool tabs and groups secondary actions", async () => {
    const onAddSelectionToThread = vi.fn();
    const onOpenAnotherTerminal = vi.fn();
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={xtermRuntime("selected output").loadRuntime}
        onAddSelectionToThread={onAddSelectionToThread}
        onOpenAnotherTerminal={onOpenAnotherTerminal}
        result={terminalResult}
        scope={scope}
      />,
    );

    expect(screen.queryByRole("heading", { name: "Repository terminal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop terminal" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More terminal actions" })).toBeVisible();
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    expect(await screen.findByRole("menuitem", { name: "Add selection to thread" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "New terminal" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Stop terminal" })).toBeVisible();
  });

  it("draws no tile bar in the side panel, and offers its actions on the terminal's context menu instead", async () => {
    render(
      <SidePanelPanes
        focusedTabId="terminal"
        onFocusPane={() => {}}
        onResizeSplit={() => {}}
        renderPane={(tabId) => ({
          key: tabId,
          label: "Terminal",
          surface: "terminal",
          bodyClassName: "right-utility-dock__tool",
          inset: false,
          children: (
            <CodeTerminalPane
              client={checkoutThreadClient({ evidence: "ready" })}
              createOperationId={() => ids.operation as never}
              executionPolicy="full-access"
              loadRuntime={xtermRuntime().loadRuntime}
              result={terminalResult}
              scope={scope}
            />
          ),
        })}
        share={1}
        shownTabIds={["terminal"]}
      />,
    );
    const bar = document.querySelector(".dock-tile__bar");
    expect(bar).not.toHaveAttribute("data-has-controls");
    expect(screen.queryByRole("button", { name: "More terminal actions" })).toBeNull();
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    expect(await screen.findByRole("menuitem", { name: "Stop terminal" })).toBeVisible();
  });

  it("lists the terminal's actions in the bar, changes the list with the state and floats no menu over the output", async () => {
    const props = {
      client: checkoutThreadClient({ evidence: "ready" }),
      createOperationId: () => ids.operation as never,
      executionPolicy: "full-access" as const,
      loadRuntime: xtermRuntime().loadRuntime,
      scope,
    };
    const { rerender } = render(
      <DockBarTestHost placement="side" toolLabel="Terminal">
        <CodeTerminalPane {...props} result={terminalResult} />
      </DockBarTestHost>,
    );
    const bar = within(screen.getByTestId("bar"));
    expect(document.querySelector(".code-terminal-pane__actions-menu")).toBeNull();
    fireEvent.click(bar.getByRole("button", { name: "More terminal actions" }));
    expect(await screen.findByRole("menuitem", { name: "Stop terminal" })).toBeVisible();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    rerender(
      <DockBarTestHost placement="side" toolLabel="Terminal">
        <CodeTerminalPane
          {...props}
          restart={{
            columns: 120,
            createTerminalId: () => ids.terminal as never,
            credentialRefs: [],
            rows: 40,
          }}
          result={{ ...terminalResult, state: "interrupted" }}
        />
      </DockBarTestHost>,
    );
    fireEvent.click(
      within(screen.getByTestId("bar")).getByRole("button", { name: "More terminal actions" }),
    );
    expect(await screen.findByRole("menuitem", { name: "Restart terminal" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Stop terminal" })).toBeNull();
  });

  it("floats the actions menu over the output where no bar hosts it", () => {
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={xtermRuntime().loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    expect(document.querySelector(".code-terminal-pane__actions-menu")).not.toBeNull();
  });

  it("find moves to the next match and reports the count", async () => {
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    // Three matches; each step moves the current one on and wraps.
    let current = -1;
    runtime.find.mockImplementation((query: string, direction: string) => {
      if (query === "") return;
      current =
        direction === "previous"
          ? (current + 2) % 3
          : direction === "next"
            ? (current + 1) % 3
            : Math.max(current, 0);
      runtime.options?.onFindResults?.({ index: current, count: 3 });
    });
    act(() => {
      runtime.options?.interceptKey?.(
        new KeyboardEvent("keydown", { key: "F", ctrlKey: true, shiftKey: true, cancelable: true }),
      );
    });

    const field = await screen.findByRole("textbox", { name: "Find in terminal" });
    fireEvent.change(field, { target: { value: "error" } });
    expect(await screen.findByText("1 of 3")).toBeVisible();
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText("2 of 3")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Previous match" }));
    expect(await screen.findByText("1 of 3")).toBeVisible();
    expect(runtime.find.mock.calls.map(([, direction]) => direction)).toEqual([
      "same",
      "next",
      "previous",
    ]);

    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    expect(runtime.endFind).toHaveBeenCalledOnce();
  });

  it("Mod+click on a path in a checkout thread's terminal opens the Open in editor, and a plain click opens the Files tab", async () => {
    const runtime = xtermRuntime();
    const openCitedFile = vi.fn();
    const editor = vi.fn(async () => undefined);
    render(
      <TerminalEditorContext value={editor}>
        <MarkdownFileActionsContext.Provider value={{ openCitedFile }}>
          <CodeTerminalPane
            client={checkoutThreadClient({ evidence: "ready" })}
            createOperationId={() => ids.operation as never}
            executionPolicy="full-access"
            loadRuntime={runtime.loadRuntime}
            result={terminalResult}
            scope={scope}
          />
        </MarkdownFileActionsContext.Provider>
      </TerminalEditorContext>,
    );
    await waitFor(() => expect(runtime.options?.onLink).toBeDefined());
    const file = { path: "src/app.ts", line: 4, column: 2 };

    act(() => runtime.options?.onLink?.({ kind: "path", file }, false));
    expect(openCitedFile).toHaveBeenCalledExactlyOnceWith(file);
    expect(editor).not.toHaveBeenCalled();

    await act(async () => runtime.options?.onLink?.({ kind: "path", file }, true));
    expect(editor).toHaveBeenCalledExactlyOnceWith(
      { kind: "thread.checkout", threadId: String(scope.threadId) },
      file,
    );
    expect(openCitedFile).toHaveBeenCalledOnce();
  });

  it("Mod+click on a path in a server thread's terminal opens its Files tab, as the desktop's editor cannot reach the server's files", async () => {
    const runtime = xtermRuntime();
    const openCitedFile = vi.fn();
    const editor = vi.fn(async () => undefined);
    render(
      <TerminalEditorContext value={editor}>
        <MarkdownFileActionsContext.Provider value={{ openCitedFile }}>
          <CodeTerminalPane
            client={checkoutThreadClient({ evidence: "ready" })}
            createOperationId={() => ids.operation as never}
            executionPolicy="full-access"
            loadRuntime={runtime.loadRuntime}
            onServer
            result={terminalResult}
            scope={scope}
          />
        </MarkdownFileActionsContext.Provider>
      </TerminalEditorContext>,
    );
    await waitFor(() => expect(runtime.options?.onLink).toBeDefined());
    const file = { path: "src/app.ts", line: 4 };

    await act(async () => runtime.options?.onLink?.({ kind: "path", file }, true));
    expect(openCitedFile).toHaveBeenCalledExactlyOnceWith(file);
    expect(editor).not.toHaveBeenCalled();
  });

  it("opens a relative path from the thread's working directory, where its shell starts, and an absolute one as printed", async () => {
    const runtime = xtermRuntime();
    const openCitedFile = vi.fn();
    render(
      <MarkdownFileActionsContext.Provider value={{ openCitedFile }}>
        <CodeTerminalPane
          client={checkoutThreadClient({ evidence: "ready" })}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          loadRuntime={runtime.loadRuntime}
          result={terminalResult}
          scope={scope}
          startsIn="packages/app"
        />
      </MarkdownFileActionsContext.Provider>,
    );
    await waitFor(() => expect(runtime.options?.onLink).toBeDefined());

    act(() =>
      runtime.options?.onLink?.({ kind: "path", file: { path: "src/app.ts", line: 4 } }, false),
    );
    act(() => runtime.options?.onLink?.({ kind: "path", file: { path: "/etc/hosts" } }, false));
    expect(openCitedFile.mock.calls).toEqual([
      [{ path: "packages/app/src/app.ts", line: 4 }],
      [{ path: "/etc/hosts" }],
    ]);
  });

  it("after a reload opens a relative path from the extra folder the host says the shell started in", async () => {
    const runtime = xtermRuntime();
    const openCitedFile = vi.fn();
    render(
      <MarkdownFileActionsContext.Provider value={{ openCitedFile }}>
        <CodeTerminalPane
          client={checkoutThreadClient({ evidence: "ready" })}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          loadRuntime={runtime.loadRuntime}
          result={{ ...terminalResult, startedIn: "/Users/me/notes" }}
          scope={scope}
          startsIn="packages/app"
        />
      </MarkdownFileActionsContext.Provider>,
    );
    await waitFor(() => expect(runtime.options?.onLink).toBeDefined());

    expect(screen.getByText("/Users/me/notes")).toBeVisible();
    expect(screen.queryByText("packages/app")).toBeNull();
    act(() => runtime.options?.onLink?.({ kind: "path", file: { path: "todo.md" } }, false));
    expect(openCitedFile).toHaveBeenCalledExactlyOnceWith({ path: "/Users/me/notes/todo.md" });
  });

  it("says in one line why a path opened nothing where the terminal has no file view", async () => {
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options?.onLink).toBeDefined());

    await act(async () =>
      runtime.options?.onLink?.({ kind: "path", file: { path: "src/app.ts" } }, false),
    );
    expect(await screen.findByText("Octant has no file view for this terminal.")).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("loads authoritative replay and routes input and resize through checkoutThreadClient", async () => {
    const client = checkoutThreadClient({ evidence: "ready\n" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.options?.output).toBe("ready\n"));
    runtime.options?.onData("bun test\r");
    runtime.options?.onResize(120, 40);

    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(2));
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: "write-terminal", data: "bun test\r" }),
    );
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: "resize-terminal", columns: 120, rows: 40 }),
    );
  });

  it("cancels a pending resize when the terminal returns to its last sent dimensions", async () => {
    const client = checkoutThreadClient({ evidence: "ready\n" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.options?.output).toBe("ready\n"));
    runtime.options?.onResize(120, 40);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(1));

    // Resize away and back within the debounce window: the stale 100x30 resize must not fire.
    runtime.options?.onResize(100, 30);
    runtime.options?.onResize(120, 40);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(client.executeOperation).toHaveBeenCalledTimes(1);
  });

  it("makes Plan replay read-only and shows truncation and exit evidence", async () => {
    const client = checkoutThreadClient({ evidence: "older output" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        loadRuntime={runtime.loadRuntime}
        result={{
          ...terminalResult,
          state: "exited",
          exitCode: 2,
          transcript: { ...terminalResult.transcript!, truncated: true },
        }}
        scope={scope}
      />,
    );

    expect(await screen.findByText(/output is truncated/i)).toBeVisible();
    expect(screen.getByText(/Exited with code 2/i)).toBeVisible();
    expect(screen.queryByRole("button", { name: /restart|stop/i })).not.toBeInTheDocument();
    await waitFor(() => expect(runtime.options?.interactive).toBe(false));
    runtime.options?.onData("ignored");
    fireEvent.click(screen.getByRole("region", { name: "Repository terminal" }));
    expect(client.executeOperation).not.toHaveBeenCalled();
  });

  it("offers Change access beside the Plan-mode notice and opens the Access menu without changing mode", async () => {
    const client = checkoutThreadClient({ evidence: "older output" });
    const runtime = xtermRuntime();
    const onOpenModeMenu = vi.fn();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        loadRuntime={runtime.loadRuntime}
        onOpenModeMenu={onOpenModeMenu}
        result={terminalResult}
        scope={scope}
      />,
    );

    expect(await screen.findByText("Plan access keeps terminal replay read-only.")).toBeVisible();
    const changeMode = screen.getByRole("button", { name: "Change access" });
    expect(changeMode).toBeVisible();
    fireEvent.click(changeMode);
    expect(onOpenModeMenu).toHaveBeenCalledOnce();
    expect(client.executeOperation).not.toHaveBeenCalled();
  });

  it("keeps a running terminal interactive for input and resize", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("pwd\r");
    runtime.options?.onResize(120, 40);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(2));
  });

  it("keeps the terminal adapter mounted when an authoritative resize result arrives", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...terminalResult,
      operationId: "70000000-0000-4000-8000-000000000002",
    });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onResize(120, 40);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(client.operationContent).toHaveBeenCalledOnce();
    expect(runtime.loadRuntime).toHaveBeenCalledOnce();
  });

  it("coalesces adjacent printable keystrokes into one terminal write", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("p");
    runtime.options?.onData("w");
    runtime.options?.onData("d");
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
    expect(client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "write-terminal", data: "pwd" }),
    );
  });

  it("keeps printable keystrokes that arrive during an in-flight write as one follow-up write", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    let resolveFirst: ((value: typeof terminalResult) => void) | undefined;
    (client.executeOperation as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(terminalResult);
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("a");
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
    runtime.options?.onData("b");
    runtime.options?.onData("c");
    runtime.options?.onData("d");
    expect(client.executeOperation).toHaveBeenCalledOnce();
    resolveFirst?.(terminalResult);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(2));
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: "write-terminal", data: "a" }),
    );
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: "write-terminal", data: "bcd" }),
    );
  });

  it("does not merge a newline, paste, or control key into a printable burst", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("e");
    runtime.options?.onData("c");
    runtime.options?.onData("h");
    runtime.options?.onData("o");
    runtime.options?.onData("\r");
    runtime.options?.onData("y");
    runtime.options?.onData("pasted");
    runtime.options?.onData("z");
    runtime.options?.onData("\u0003");
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(6));
    expect(terminalWriteData(client)).toEqual(["echo", "\r", "y", "pasted", "z", "\u0003"]);
  });

  it("flushes coalesced keystrokes before a resize", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("l");
    runtime.options?.onData("s");
    runtime.options?.onResize(120, 40);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(2));
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: "write-terminal", data: "ls" }),
    );
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: "resize-terminal", columns: 120, rows: 40 }),
    );
  });

  it("preserves a hundred printable characters without loss, reordering, or duplication", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    const typed = Array.from({ length: 100 }, (_, index) =>
      "abcdefghijklmnopqrstuvwxyz".charAt(index % 26),
    ).join("");
    for (const key of typed) runtime.options?.onData(key);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
    expect(terminalWriteData(client).join("")).toBe(typed);
  });

  it("keeps buffered input bound to the terminal that received it", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    let resolveFirst: ((value: typeof terminalResult) => void) | undefined;
    (client.executeOperation as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(
        () =>
          new Promise<typeof terminalResult>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue(terminalResult);
    const runtime = xtermRuntime();
    const { rerender } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("a");
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
    rerender(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={runtime.loadRuntime}
        result={{ ...terminalResult, terminalId: "80000000-0000-4000-8000-000000000002" as never }}
        scope={scope}
      />,
    );
    runtime.options?.onData("b");
    runtime.options?.onData("c");
    resolveFirst?.(terminalResult);
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledTimes(2));
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: "write-terminal", data: "a", terminalId: ids.terminal }),
    );
    expect(client.executeOperation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        kind: "write-terminal",
        data: "bc",
        terminalId: "80000000-0000-4000-8000-000000000002",
      }),
    );
  });

  it("turns a disconnected input command into an actionable pane error", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("transport closed"),
    );
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("input");
    expect(await screen.findByRole("alert")).toHaveTextContent(/terminal command failed/i);
  });

  it("names the transport failure and the lost keystroke when a terminal write is refused", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(
      new CheckoutThreadClientFailure({
        category: "disconnected",
        message: "Octant Code service is unavailable.",
      }),
    );
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    runtime.options?.onData("x");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Octant Code service is unavailable\..*Retype the last keystroke/s,
    );
  });

  it("does not reload cumulative terminal replay from input command results", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(new TextEncoder().encode("before\n"))
      .mockResolvedValueOnce(new TextEncoder().encode("after\n"));
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...terminalResult,
      operationId: "70000000-0000-4000-8000-000000000002",
      transcript: {
        ...terminalResult.transcript!,
        contentId: "30000000-0000-4000-8000-000000000002",
      },
    });
    const runtime = xtermRuntime();
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.options?.output).toBe("before\n"));
    runtime.options?.onData("echo after\r");
    await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
    expect(client.operationContent).toHaveBeenCalledOnce();
    expect(runtime.setOutput).not.toHaveBeenCalledWith("after\n");
    expect(runtime.loadRuntime).toHaveBeenCalledOnce();
  });

  it("streams asynchronous terminal output without requiring a second command", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(new TextEncoder().encode("ready\n"))
      .mockResolvedValueOnce(new TextEncoder().encode("TERMINAL_OK\n"));
    async function* outputFrames(signal: AbortSignal) {
      yield {
        threadId: ids.thread,
        operationId: ids.operation,
        cursor: 2,
        occurredAt: "2026-08-06T00:00:00.000Z",
        event: {
          kind: "terminal-output",
          terminalId: ids.terminal,
          content: {
            contentId: "30000000-0000-4000-8000-000000000002",
            digest: "d".repeat(64),
            byteLength: 18,
          },
        },
      } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    (client.subscribeOperation as ReturnType<typeof vi.fn>).mockImplementation(
      (_threadId, _operationId, _cursor, signal) => outputFrames(signal),
    );
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.setOutput).toHaveBeenCalledWith("ready\nTERMINAL_OK\n"));
    expect(client.executeOperation).not.toHaveBeenCalled();
    unmount();
  });

  it("uses text inlined in the stream instead of reading each chunk again", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      new TextEncoder().encode("ready\n"),
    );
    async function* outputFrames(signal: AbortSignal) {
      yield { ...terminalOutputFrame(2), displayText: "TERMINAL_OK\n" } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    (client.subscribeOperation as ReturnType<typeof vi.fn>).mockImplementation(
      (_threadId, _operationId, _cursor, signal) => outputFrames(signal),
    );
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.setOutput).toHaveBeenCalledWith("ready\nTERMINAL_OK\n"));
    expect(client.operationContent).toHaveBeenCalledOnce();
    unmount();
  });

  it("loads replay before subscribing so a slower baseline cannot overwrite live output", async () => {
    const client = checkoutThreadClient();
    let resolveReplay: ((value: Uint8Array) => void) | undefined;
    (client.operationContent as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(
        () =>
          new Promise<Uint8Array>((resolve) => {
            resolveReplay = resolve;
          }),
      )
      .mockResolvedValueOnce(new TextEncoder().encode("TERMINAL_OK\n"));
    async function* outputFrames(signal: AbortSignal) {
      yield terminalOutputFrame(2);
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    (client.subscribeOperation as ReturnType<typeof vi.fn>).mockImplementation(
      (_threadId, _operationId, _cursor, signal) => outputFrames(signal),
    );
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(client.operationContent).toHaveBeenCalledOnce());
    expect(client.subscribeOperation).not.toHaveBeenCalled();
    resolveReplay?.(new TextEncoder().encode("ready\n"));
    await waitFor(() => expect(runtime.setOutput).toHaveBeenLastCalledWith("ready\nTERMINAL_OK\n"));
    unmount();
  });

  it("keeps accumulated live output when the terminal exits naturally", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(new TextEncoder().encode("ready\n"))
      .mockResolvedValueOnce(new TextEncoder().encode("TERMINAL_OK\n"));
    async function* outputFrames() {
      yield terminalOutputFrame(2);
      yield {
        threadId: ids.thread,
        operationId: ids.operation,
        cursor: 3,
        occurredAt: "2026-08-06T00:00:01.000Z",
        event: {
          kind: "terminal-state-changed",
          terminalId: ids.terminal,
          state: "exited",
          exitCode: 0,
        },
      } as never;
    }
    (client.subscribeOperation as ReturnType<typeof vi.fn>).mockImplementation(() =>
      outputFrames(),
    );
    const runtime = xtermRuntime();

    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    expect(await screen.findByText("Exited with code 0")).toBeVisible();
    await waitFor(() => expect(runtime.setOutput).toHaveBeenLastCalledWith("ready\nTERMINAL_OK\n"));
    expect(client.operationContent).toHaveBeenCalledTimes(2);
  });

  it("paints output from the live stream without reading the journal", async () => {
    const client = checkoutThreadClient({ evidence: "ready\n" });
    const frames = [{ text: "TERMINAL_OK\n", replace: false, characters: 18, state: "running" }];
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
      _request: unknown,
      signal: AbortSignal,
    ) {
      for (const frame of frames) yield { terminalId: ids.terminal, ...frame } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.setOutput).toHaveBeenCalledWith("ready\nTERMINAL_OK\n"));
    // It continues the replay the pane already holds, so scrollback is not replaced.
    expect(client.watchTerminal).toHaveBeenCalledWith(
      {
        threadId: scope.threadId,
        checkoutId: scope.checkoutId,
        terminalId: ids.terminal,
        operationId: terminalResult.operationId,
        afterCharacters: 6,
        // A window that cannot continue is replayed the lines it keeps.
        replayLines: 10_000,
      },
      expect.any(AbortSignal),
    );
    expect(client.subscribeOperation).not.toHaveBeenCalled();
    unmount();
  });

  it.each([
    { startedHere: true, openings: ["opening\n"] },
    { startedHere: false, openings: [] },
  ])(
    "draws a shell it started as an opening once and anything else as a replay (started here: $startedHere)",
    async ({ startedHere, openings }) => {
      const client = checkoutThreadClient({ evidence: "" });
      // A first frame, then the same shell's history again after a dropped stream.
      const frames = [
        { text: "opening\n", replace: true, characters: 8, state: "running" },
        { text: "opening\nmore\n", replace: true, characters: 13, state: "running" },
      ];
      (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
        _request: unknown,
        signal: AbortSignal,
      ) {
        for (const frame of frames) yield { terminalId: ids.terminal, ...frame } as never;
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      });
      // A new shell has no transcript yet; its output comes from the stream.
      const { transcript: _transcript, ...newShell } = terminalResult;
      const drawn: Array<{ readonly text: string; readonly opening: boolean }> = [];
      const runtime: XtermAdapterRuntime = {
        mount: () => ({
          dispose: vi.fn(),
          focus: vi.fn(),
          readSelection: () => "",
          replaceOutput: (text, opening) => drawn.push({ text, opening: opening === true }),
          setInteractive: vi.fn(),
          setOutput: vi.fn(),
        }),
      };

      const openingDrawn = vi.fn();

      const { unmount } = render(
        <CodeTerminalPane
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          loadRuntime={async () => runtime}
          onOpeningDrawn={openingDrawn}
          result={newShell}
          scope={scope}
          startedHere={startedHere}
        />,
      );

      await waitFor(() => expect(drawn.map((write) => write.text)).toContain("opening\nmore\n"));
      expect(drawn.filter((write) => write.opening).map((write) => write.text)).toEqual(openings);
      // The view that started it hears the opening is spent, so a pane it
      // mounts again for the same shell draws the history as a replay.
      expect(openingDrawn).toHaveBeenCalledTimes(openings.length);
      unmount();
    },
  );

  it("asks for the current output when the replay it holds was truncated by the host", async () => {
    const client = checkoutThreadClient({ evidence: "tail only\n" });
    const requests: unknown[] = [];
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
      request: unknown,
      signal: AbortSignal,
    ) {
      requests.push(request);
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={{
          ...terminalResult,
          transcript: { ...terminalResult.transcript!, truncated: true },
        }}
        scope={scope}
      />,
    );

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).not.toHaveProperty("afterCharacters");
    unmount();
  });

  it("resumes a dropped live stream from the last offset it received", async () => {
    const client = checkoutThreadClient({ evidence: "" });
    const requests: unknown[] = [];
    let attempt = 0;
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
      request: unknown,
      signal: AbortSignal,
    ) {
      requests.push(request);
      attempt += 1;
      if (attempt === 1) {
        yield {
          terminalId: ids.terminal,
          text: "one\n",
          replace: true,
          characters: 4,
          state: "running",
        } as never;
        return;
      }
      yield {
        terminalId: ids.terminal,
        text: "two\n",
        replace: false,
        characters: 8,
        state: "running",
      } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.setOutput).toHaveBeenCalledWith("one\ntwo\n"));
    expect(requests[0]).toMatchObject({ afterCharacters: 0 });
    expect(requests[1]).toMatchObject({ afterCharacters: 4 });
    unmount();
  });

  it("keeps a split copy across a program update but breaks it on empty reconnect history", async () => {
    const client = checkoutThreadClient({ evidence: "" });
    const mounted = Promise.withResolvers<void>();
    const appendOutput = vi.fn();
    const prefix = "\u001b]52;c;YQ==";
    const suffix = "\u0007";
    const frame = { terminalId: ids.terminal, replace: false, state: "running" };
    const update = { ...frame, text: "", characters: prefix.length, runningProgram: "vim" };
    let first = true;
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
      _request: unknown,
      signal: AbortSignal,
    ) {
      await mounted.promise;
      if (first) {
        first = false;
        yield { ...frame, text: prefix, live: true, characters: prefix.length };
        yield update;
        yield { ...frame, text: suffix, live: true, characters: prefix.length + 1 };
        yield { ...frame, text: prefix, live: true, characters: prefix.length * 2 + 1 };
        return;
      }
      yield { ...update, characters: prefix.length * 2 + 1 };
      yield { ...frame, text: suffix, live: true, characters: prefix.length * 2 + 2 };
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });
    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={async () => ({
          mount: () => {
            mounted.resolve();
            return {
              appendOutput,
              dispose: vi.fn(),
              focus: vi.fn(),
              setInteractive: vi.fn(),
              setOutput: vi.fn(),
            };
          },
        })}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(client.watchTerminal).toHaveBeenCalledTimes(2));
    expect(appendOutput.mock.calls).toEqual([
      [prefix, "live"],
      [suffix, "live"],
      [prefix, "live"],
      ["", "history"],
      [suffix, "live"],
    ]);
    unmount();
  });

  it("reads the journal once the host refuses the live stream, without showing a byte twice", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(new TextEncoder().encode("ready\n"))
      .mockResolvedValueOnce(new TextEncoder().encode("TERMINAL_OK\n"));
    let attempt = 0;
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* () {
      attempt += 1;
      // The stream delivers a frame, drops, and the host then refuses it.
      if (attempt === 1) {
        yield {
          terminalId: ids.terminal,
          text: "live\n",
          replace: true,
          characters: 5,
          state: "running",
        } as never;
        return;
      }
      throw new CheckoutThreadClientFailure({ category: "unauthorized", message: "Refused." });
    });
    (client.subscribeOperation as ReturnType<typeof vi.fn>).mockImplementationOnce(() =>
      (async function* () {
        yield terminalOutputFrame(2);
      })(),
    );
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.setOutput).toHaveBeenLastCalledWith("ready\nTERMINAL_OK\n"));
    unmount();
  });

  it("shows the shell's exit from the live stream and stops reading", async () => {
    const client = checkoutThreadClient({ evidence: "" });
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* () {
      yield {
        terminalId: ids.terminal,
        text: "bye\n",
        replace: true,
        characters: 4,
        state: "running",
      } as never;
      yield {
        terminalId: ids.terminal,
        text: "",
        replace: false,
        characters: 4,
        state: "exited",
        exitCode: 2,
      } as never;
    });
    const runtime = xtermRuntime();

    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    expect(await screen.findByText("Exited with code 2")).toBeVisible();
    expect(runtime.setOutput).toHaveBeenLastCalledWith("bye\n");
    expect(client.subscribeOperation).not.toHaveBeenCalled();
  });

  it("replays a terminal-output frame when its content fetch fails transiently", async () => {
    const client = checkoutThreadClient();
    (client.operationContent as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(new TextEncoder().encode("ready\n"))
      .mockRejectedValueOnce(new Error("temporary content failure"))
      .mockResolvedValueOnce(new TextEncoder().encode("TERMINAL_OK\n"));
    async function* outputFrames(signal: AbortSignal) {
      yield terminalOutputFrame(2);
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    (client.subscribeOperation as ReturnType<typeof vi.fn>).mockImplementation(
      (_threadId, _operationId, _cursor, signal) => outputFrames(signal),
    );
    const runtime = xtermRuntime();

    const { unmount } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(client.subscribeOperation).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(runtime.setOutput).toHaveBeenLastCalledWith("ready\nTERMINAL_OK\n"));
    unmount();
  });

  it("streams live chunks directly to the terminal sink without re-rendering CodeTerminalPane", async () => {
    const client = checkoutThreadClient({ evidence: "" });
    const appendOutput = vi.fn();
    const replaceOutput = vi.fn();
    const setOutput = vi.fn();
    const loadRuntime = vi.fn(async (): Promise<XtermAdapterRuntime> => ({
      mount: () => ({
        appendOutput,
        dispose: vi.fn(),
        focus: vi.fn(),
        readSelection: () => "",
        replaceOutput,
        setInteractive: vi.fn(),
        setOutput,
      }),
    }));

    let releaseChunks: (() => void) | undefined;
    const chunksGate = new Promise<void>((resolve) => {
      releaseChunks = resolve;
    });
    let totalCharacters = 6;
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
      _request: unknown,
      signal: AbortSignal,
    ) {
      yield {
        terminalId: ids.terminal,
        text: "start\n",
        replace: true,
        characters: totalCharacters,
        state: "running",
      } as never;
      await chunksGate;
      // An older host can append catch-up without marking it as new output.
      totalCharacters += "history\n".length;
      yield {
        terminalId: ids.terminal,
        text: "history\n",
        replace: false,
        characters: totalCharacters,
        state: "running",
      } as never;
      for (let index = 1; index <= 50; index += 1) {
        const chunk = `chunk-${index}\n`;
        totalCharacters += chunk.length;
        yield {
          terminalId: ids.terminal,
          text: chunk,
          replace: false,
          live: true,
          characters: totalCharacters,
          state: "running",
        } as never;
        await Promise.resolve();
      }
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    });

    let commits = 0;
    const { unmount } = render(
      <Profiler
        id="terminal-pane"
        onRender={() => {
          commits += 1;
        }}
      >
        <CodeTerminalPane
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          loadRuntime={loadRuntime}
          result={terminalResult}
          scope={scope}
        />
      </Profiler>,
    );

    await waitFor(() => expect(replaceOutput).toHaveBeenCalledWith("start\n", false));
    const commitsBeforeStream = commits;
    releaseChunks?.();

    await waitFor(() => expect(appendOutput).toHaveBeenCalledTimes(51));
    expect(appendOutput).toHaveBeenNthCalledWith(1, "history\n", "history");
    expect(appendOutput).toHaveBeenNthCalledWith(2, "chunk-1\n", "live");
    expect(appendOutput).toHaveBeenNthCalledWith(51, "chunk-50\n", "live");
    expect(setOutput).not.toHaveBeenCalled();
    expect(commits).toBe(commitsBeforeStream);
    unmount();
  });

  it("stops running terminals and explicitly restarts terminal results", async () => {
    const client = checkoutThreadClient();
    const operationIds = [
      "70000000-0000-4000-8000-000000000002",
      "70000000-0000-4000-8000-000000000003",
    ];
    const { rerender } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => operationIds.shift() as never}
        executionPolicy="full-access"
        restart={{
          columns: 120,
          createTerminalId: () => "80000000-0000-4000-8000-000000000002" as never,
          credentialRefs: ["OCTANT_TEST_TOKEN"],
          rows: 40,
        }}
        result={terminalResult}
        scope={scope}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop terminal" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "stop-terminal", terminalId: ids.terminal }),
      ),
    );

    rerender(
      <CodeTerminalPane
        client={client}
        createOperationId={() => operationIds.shift() as never}
        executionPolicy="full-access"
        restart={{
          columns: 120,
          createTerminalId: () => "80000000-0000-4000-8000-000000000002" as never,
          credentialRefs: ["OCTANT_TEST_TOKEN"],
          rows: 40,
        }}
        result={{ ...terminalResult, state: "interrupted" }}
        scope={scope}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Restart terminal" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith({
        kind: "start-terminal",
        operationId: "70000000-0000-4000-8000-000000000003",
        terminalId: "80000000-0000-4000-8000-000000000002",
        columns: 120,
        rows: 40,
        credentialRefs: ["OCTANT_TEST_TOKEN"],
        ...scope,
      }),
    );
  });

  it("offers a shell a host restart ended back in one click as a fresh start the host may refuse", async () => {
    const client = checkoutThreadClient();
    vi.mocked(client.executeOperation).mockResolvedValueOnce({
      kind: "operation-failed",
      operationId: "70000000-0000-4000-8000-000000000004",
      failure: { category: "unauthorized", message: "This thread cannot start a terminal now." },
    } as never);
    const restart = {
      columns: 100,
      createTerminalId: () => "80000000-0000-4000-8000-000000000004" as never,
      credentialRefs: [],
      rows: 30,
    };
    const interrupted = {
      ...terminalResult,
      state: "interrupted",
      browserGrant: { status: "granted" },
    } as never;
    const { rerender } = render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => "70000000-0000-4000-8000-000000000004" as never}
        executionPolicy="approval-gated"
        restart={restart}
        result={interrupted}
        scope={scope}
      />,
    );

    expect(screen.getByText("Interrupted · explicit restart required")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Restart terminal" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith({
        kind: "start-terminal",
        operationId: "70000000-0000-4000-8000-000000000004",
        terminalId: "80000000-0000-4000-8000-000000000004",
        columns: 100,
        rows: 30,
        credentialRefs: [],
        ...scope,
      }),
    );
    expect(await screen.findByText("This thread cannot start a terminal now.")).toBeVisible();

    rerender(
      <CodeTerminalPane
        client={client}
        createOperationId={() => "70000000-0000-4000-8000-000000000005" as never}
        executionPolicy="plan"
        restart={restart}
        result={interrupted}
        scope={scope}
      />,
    );
    expect(screen.queryByRole("button", { name: "Restart terminal" })).not.toBeInTheDocument();
  });

  it("restarts the terminal in one of the Project's extra folders the person picks", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    const operationIds = [
      "70000000-0000-4000-8000-000000000002",
      "70000000-0000-4000-8000-000000000003",
    ];
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => operationIds.shift() as never}
        executionPolicy="full-access"
        restart={{
          columns: 120,
          createTerminalId: () => "80000000-0000-4000-8000-000000000002" as never,
          credentialRefs: [],
          folders: ["/Users/me/notes"],
          rows: 40,
        }}
        result={terminalResult}
        scope={scope}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Restart in notes" }));
    expect(client.executeOperation).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "stop-terminal" }),
    );
    expect(await screen.findByText(/Restarting stops this shell/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Stop and restart here" }));

    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith({
        kind: "start-terminal",
        operationId: "70000000-0000-4000-8000-000000000003",
        terminalId: "80000000-0000-4000-8000-000000000002",
        columns: 120,
        rows: 40,
        credentialRefs: [],
        folder: "/Users/me/notes",
        ...scope,
      }),
    );
    expect(client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "stop-terminal", terminalId: ids.terminal }),
    );
  });

  it("offers no folder pick when the Project has no extra folder", async () => {
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        restart={{
          columns: 120,
          createTerminalId: () => "80000000-0000-4000-8000-000000000002" as never,
          credentialRefs: [],
          rows: 40,
        }}
        result={terminalResult}
        scope={scope}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    await screen.findByRole("menuitem", { name: "Stop terminal" });
    expect(screen.queryByRole("menuitem", { name: /Restart in/ })).not.toBeInTheDocument();
  });

  it("adds the text selected in the terminal to the chat, fenced", async () => {
    const onAddSelectionToThread = vi.fn();
    const runtime = xtermRuntime("error: missing token\n");
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        onAddSelectionToThread={onAddSelectionToThread}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.options).toBeDefined());
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add selection to thread" }));

    expect(onAddSelectionToThread).toHaveBeenCalledWith("error: missing token\n");
  });

  it("says nothing is selected instead of adding an empty block to the chat", async () => {
    const onAddSelectionToThread = vi.fn();
    const runtime = xtermRuntime("   ");
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={runtime.loadRuntime}
        onAddSelectionToThread={onAddSelectionToThread}
        result={terminalResult}
        scope={scope}
      />,
    );

    await waitFor(() => expect(runtime.options).toBeDefined());
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add selection to thread" }));

    expect(onAddSelectionToThread).not.toHaveBeenCalled();
    expect(await screen.findByText(/Select terminal output first/i)).toBeVisible();
  });

  it("opens another terminal without disturbing this one", async () => {
    const onOpenAnotherTerminal = vi.fn();
    const client = checkoutThreadClient({ evidence: "ready" });
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={xtermRuntime().loadRuntime}
        onOpenAnotherTerminal={onOpenAnotherTerminal}
        result={terminalResult}
        scope={scope}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "New terminal" }));

    expect(onOpenAnotherTerminal).toHaveBeenCalledTimes(1);
    expect(client.executeOperation).not.toHaveBeenCalled();
  });

  it("offers to open the thread's provider in a terminal of its own, next to New terminal", async () => {
    const open = vi.fn();
    const client = checkoutThreadClient({ evidence: "ready" });
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={xtermRuntime().loadRuntime}
        onOpenAnotherTerminal={vi.fn()}
        onOpenProviderTerminal={{ name: "Claude Code", open }}
        result={terminalResult}
        scope={scope}
      />,
    );

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    expect(await screen.findByRole("menuitem", { name: "New terminal" })).toBeVisible();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open Claude Code terminal" }));

    expect(open).toHaveBeenCalledTimes(1);
    expect(client.executeOperation).not.toHaveBeenCalled();
  });

  it("says a provider's own session stays outside the thread's record and restarts the provider, not a shell", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={xtermRuntime().loadRuntime}
        providerProgramName="Codex"
        restart={{
          columns: 100,
          createTerminalId: () => ids.terminal as never,
          credentialRefs: [],
          program: "provider",
          rows: 30,
        }}
        result={{ ...terminalResult, state: "exited", exitCode: 0 }}
        scope={scope}
      />,
    );

    expect(screen.getByText(/outside this thread's record and usage/)).toBeVisible();
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Restart terminal" }));
    await waitFor(() =>
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "start-terminal", program: "provider" }),
      ),
    );
  });
});

describe("CodeTerminalPane running program", () => {
  const tab = {
    kind: "code-terminal",
    id: "90000000-0000-4000-8000-0000000000aa",
    mode: "code",
    title: "Terminal 2",
    threadId: ids.thread,
  } as unknown as WorkspaceTab;

  function TabLabel() {
    const programs = useRunningPrograms();
    return <span data-testid="tab-label">{workspaceSurfaceTitle(tab, undefined, programs)}</span>;
  }

  /** A live stream the test feeds one frame at a time. */
  function liveClient() {
    const client = checkoutThreadClient();
    const queued: Array<Record<string, unknown>> = [];
    let wake: (() => void) | undefined;
    (client.watchTerminal as ReturnType<typeof vi.fn>).mockImplementation(async function* (
      _request: unknown,
      signal: AbortSignal,
    ) {
      let characters = 0;
      while (!signal.aborted) {
        const next = queued.shift();
        if (next === undefined) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          continue;
        }
        characters += 1;
        yield {
          terminalId: ids.terminal,
          text: "x",
          replace: false,
          characters,
          state: "running",
          ...next,
        } as never;
      }
    });
    return {
      client,
      send(frame: Record<string, unknown>) {
        queued.push(frame);
        wake?.();
      },
    };
  }

  function pane(client: ReturnType<typeof checkoutThreadClient>) {
    return (
      <>
        <CodeTerminalPane
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          loadRuntime={xtermRuntime().loadRuntime}
          onRunningProgram={(program) => publishRunningProgram(String(tab.id), program)}
          result={terminalResult}
          scope={scope}
        />
        <TabLabel />
      </>
    );
  }

  async function chooseStop() {
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop terminal" }));
  }

  const stopSent = (client: ReturnType<typeof checkoutThreadClient>) =>
    (client.executeOperation as ReturnType<typeof vi.fn>).mock.calls.some(
      ([command]) => (command as { kind: string }).kind === "stop-terminal",
    );

  it("a tab is labelled with the running program and returns to its plain label at the prompt", async () => {
    const live = liveClient();
    const { unmount } = render(pane(live.client));
    expect(screen.getByTestId("tab-label")).toHaveTextContent("Terminal 2");

    live.send({ runningProgram: "vim" });
    await waitFor(() => expect(screen.getByTestId("tab-label")).toHaveTextContent("vim"));
    expect(screen.getByRole("status")).toHaveTextContent("Running: vim");

    live.send({});
    await waitFor(() => expect(screen.getByTestId("tab-label")).toHaveTextContent("Terminal 2"));
    unmount();
  });

  it("stopping a busy terminal asks first and names the program", async () => {
    const live = liveClient();
    const { unmount } = render(pane(live.client));
    live.send({ runningProgram: "npm" });
    await waitFor(() => expect(screen.getByTestId("tab-label")).toHaveTextContent("npm"));

    await chooseStop();
    const dialog = await screen.findByRole("dialog", { name: "Stop terminal while npm runs?" });
    expect(within(dialog).getByText(/This stops npm/)).toBeVisible();
    // It names the page the switch is on, whichever page that is.
    const page = octantSettingsRegistry.sections.find((section) =>
      section.settings.some((setting) => String(setting.id) === "terminal-confirm-stop"),
    );
    expect(dialog).toHaveTextContent(`under Settings › ${String(page?.label)}.`);
    expect(stopSent(live.client)).toBe(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(stopSent(live.client)).toBe(false);

    await chooseStop();
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Stop terminal" }),
    );
    await waitFor(() => expect(stopSent(live.client)).toBe(true));
    unmount();
  });

  it("closing a busy split asks, stops its shell and clears the program its tab named", async () => {
    const live = liveClient();
    // The host answers the stop with the shell it ended.
    (live.client.executeOperation as ReturnType<typeof vi.fn>).mockImplementation(
      async (command: { readonly operationId: string }) =>
        ({ ...terminalResult, operationId: command.operationId, state: "exited" }) as never,
    );
    const named = vi.fn();
    const onCloseSplit = vi.fn();
    const { unmount } = render(
      <CodeTerminalPane
        client={live.client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        loadRuntime={xtermRuntime().loadRuntime}
        onCloseSplit={onCloseSplit}
        onRunningProgram={named}
        result={terminalResult}
        scope={scope}
      />,
    );
    live.send({ runningProgram: "vim" });
    await waitFor(() => expect(named).toHaveBeenLastCalledWith("vim"));

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Close split" }));
    fireEvent.click(
      within(
        await screen.findByRole("dialog", { name: "Close terminal while vim runs?" }),
      ).getByRole("button", { name: "Close terminal" }),
    );

    await waitFor(() => expect(onCloseSplit).toHaveBeenCalledOnce());
    expect(stopSent(live.client)).toBe(true);
    expect(named).toHaveBeenLastCalledWith(undefined);
    unmount();
  });

  it("in Plan, a split's close chord does nothing and goes on", async () => {
    const runtime = xtermRuntime();
    const onCloseSplit = vi.fn();
    render(
      <CodeTerminalPane
        client={checkoutThreadClient({ evidence: "ready" })}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        loadRuntime={runtime.loadRuntime}
        onCloseSplit={onCloseSplit}
        result={terminalResult}
        scope={scope}
      />,
    );
    await waitFor(() => expect(runtime.options?.interceptKey).toBeDefined());

    const close = new KeyboardEvent("keydown", {
      key: "W",
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    expect(runtime.options?.interceptKey?.(close)).toBe(false);
    expect(onCloseSplit).not.toHaveBeenCalled();
  });

  it("stopping an idle terminal does not ask", async () => {
    const live = liveClient();
    const { unmount } = render(pane(live.client));
    live.send({});
    await waitFor(() => expect(live.client.watchTerminal).toHaveBeenCalled());

    await chooseStop();
    await waitFor(() => expect(stopSent(live.client)).toBe(true));
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();
  });

  it("with the question turned off, stopping a busy terminal does not ask", async () => {
    const settings = render(<TerminalSettings focusedSetting={undefined} />);
    const question = screen.getByRole("switch", { name: "Ask before stopping a busy terminal" });
    expect(question).toBeChecked();
    fireEvent.click(question);
    expect(question).not.toBeChecked();
    settings.unmount();
    try {
      const live = liveClient();
      const { unmount } = render(pane(live.client));
      live.send({ runningProgram: "cargo" });
      await waitFor(() => expect(screen.getByTestId("tab-label")).toHaveTextContent("cargo"));

      await chooseStop();
      await waitFor(() => expect(stopSent(live.client)).toBe(true));
      expect(screen.queryByRole("dialog")).toBeNull();
      unmount();
    } finally {
      // The setting is this client's own; put it back for the tests after.
      const restore = render(<TerminalSettings focusedSetting={undefined} />);
      fireEvent.click(screen.getByRole("switch", { name: "Ask before stopping a busy terminal" }));
      restore.unmount();
    }
  });
});

describe("CodeTerminalPane Browser switch", () => {
  const restart = {
    columns: 100,
    createTerminalId: () => ids.terminal as never,
    credentialRefs: [],
    rows: 30,
  };
  const granted = {
    status: "granted",
    grantId: "90000000-0000-4000-8000-000000000001",
    threadId: ids.thread,
    terminalId: ids.terminal,
    issuedAt: "2026-10-14T09:00:00.000Z",
  } as const;

  function renderSwitch(
    client: ReturnType<typeof checkoutThreadClient>,
    overrides: Partial<Parameters<typeof CodeTerminalPane>[0]> = {},
  ) {
    let next = 0;
    return render(
      <CodeTerminalPane
        client={client}
        createOperationId={() => `70000000-0000-4000-8000-00000000010${next++}` as never}
        executionPolicy="approval-gated"
        loadRuntime={xtermRuntime().loadRuntime}
        offerBrowserGrant
        restart={restart}
        result={terminalResult}
        scope={scope}
        {...overrides}
      />,
    );
  }

  it("restarts the terminal with the Browser only after the person agrees, and shows it on from the host's answer", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    vi.mocked(client.executeOperation).mockImplementation(async (command) => {
      if (command.kind === "stop-terminal") {
        return {
          ...terminalResult,
          operationId: command.operationId,
          state: "interrupted",
        } as never;
      }
      if (command.kind === "start-terminal") {
        return {
          kind: "terminal-state",
          operationId: command.operationId,
          terminalId: command.terminalId,
          state: "running",
          browserGrant: granted,
        } as never;
      }
      return { kind: "operation-accepted", operationId: command.operationId } as never;
    });
    renderSwitch(client);
    expect(screen.queryByRole("status", { name: /Browser on/ })).not.toBeInTheDocument();

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Let this terminal use the Browser…" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Let this terminal use the Browser?",
    });
    expect(dialog).toHaveTextContent("The terminal restarts, so anything running in it stops.");
    expect(dialog).toHaveTextContent(
      "The Octant app for macOS adds octant to this terminal's PATH",
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(client.executeOperation).not.toHaveBeenCalled();

    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Let this terminal use the Browser…" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Restart with the Browser" }));

    expect(await screen.findByText("Browser on")).toBeVisible();
    expect(screen.getByText(/If this window changes Project, start the CLI again/)).toBeVisible();
    const commands = vi.mocked(client.executeOperation).mock.calls.map(([command]) => command);
    expect(commands.map((command) => command.kind)).toEqual(["stop-terminal", "start-terminal"]);
    expect(commands[1]).toMatchObject({
      kind: "start-terminal",
      terminalId: ids.terminal,
      browserGrant: "on",
    });
  });

  it("shows a grant the host reports and switches it off without restarting the shell", async () => {
    const client = checkoutThreadClient({ evidence: "ready" });
    vi.mocked(client.executeOperation).mockImplementation(
      async (command) =>
        ({
          kind: "terminal-state",
          operationId: command.operationId,
          terminalId: ids.terminal,
          state: "running",
          browserGrant: {
            ...granted,
            status: "revoked",
            reason: "switched-off",
            revokedAt: "2026-10-14T09:05:00.000Z",
          },
        }) as never,
    );
    renderSwitch(client, { result: { ...terminalResult, browserGrant: granted as never } });

    expect(screen.getByText("Browser on")).toBeVisible();
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    expect(
      screen.queryByRole("menuitem", { name: "Let this terminal use the Browser…" }),
    ).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Switch the Browser off" }));

    expect(await screen.findByText(/Browser off for this terminal/)).toHaveTextContent(
      "start the CLI again",
    );
    expect(screen.queryByText("Browser on")).not.toBeInTheDocument();
    expect(client.executeOperation).toHaveBeenCalledOnce();
    expect(client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "revoke-terminal-browser-grant",
        terminalId: ids.terminal,
      }),
    );
  });

  it.each([
    [
      "not-local-window",
      "Only the person at a window on this computer can let a terminal use the Browser.",
    ],
    [
      "thread-not-active",
      "This thread is archived or settled, so its terminal cannot use the Browser.",
    ],
  ] as const)(
    "says why the host refused with %s, and does not pretend the terminal has the Browser",
    async (reason, sentence) => {
      const client = checkoutThreadClient({ evidence: "ready" });
      vi.mocked(client.executeOperation).mockImplementation(
        async (command) =>
          (command.kind === "start-terminal"
            ? {
                kind: "terminal-state",
                operationId: command.operationId,
                terminalId: command.terminalId,
                state: "unavailable",
                browserGrant: { status: "refused", reason },
              }
            : {
                ...terminalResult,
                operationId: command.operationId,
                state: "interrupted",
              }) as never,
      );
      renderSwitch(client);

      fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
      fireEvent.click(
        await screen.findByRole("menuitem", { name: "Let this terminal use the Browser…" }),
      );
      fireEvent.click(await screen.findByRole("button", { name: "Restart with the Browser" }));

      // Under load the live stream's own "Reconnecting…" alert can stand
      // first, so the refusal is looked for among every alert.
      await waitFor(() =>
        expect(
          screen.getAllByRole("alert").some((alert) => alert.textContent?.includes(sentence)),
        ).toBe(true),
      );
      expect(screen.queryByText("Browser on")).not.toBeInTheDocument();
      expect(screen.getByText("Unavailable")).toBeVisible();
    },
  );

  it("offers no Browser in Plan or on a terminal this window cannot restart", async () => {
    const plan = renderSwitch(checkoutThreadClient(), {
      executionPolicy: "plan",
      onOpenAnotherTerminal: vi.fn(),
    });
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    expect(await screen.findByRole("menuitem", { name: "New terminal" })).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Let this terminal use the Browser…" }),
    ).not.toBeInTheDocument();
    plan.unmount();

    render(
      <CodeTerminalPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        loadRuntime={xtermRuntime().loadRuntime}
        offerBrowserGrant
        result={terminalResult}
        scope={scope}
      />,
    );
    fireEvent.contextMenu(screen.getByRole("region", { name: "Terminal pane" }));
    expect(await screen.findByRole("menuitem", { name: "Stop terminal" })).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Let this terminal use the Browser…" }),
    ).not.toBeInTheDocument();
  });
});

function terminalWriteData(client: ReturnType<typeof checkoutThreadClient>): readonly string[] {
  return (client.executeOperation as ReturnType<typeof vi.fn>).mock.calls.flatMap((call) => {
    const command = call[0] as { readonly kind?: string; readonly data?: string };
    return command.kind === "write-terminal" && command.data !== undefined ? [command.data] : [];
  });
}

function xtermRuntime(selection = "") {
  let options: Parameters<XtermAdapterRuntime["mount"]>[1] | undefined;
  const setOutput = vi.fn();
  const find = vi.fn();
  const endFind = vi.fn();
  const loadRuntime = vi.fn(async (): Promise<XtermAdapterRuntime> => ({
    mount: (_element, value) => {
      options = value;
      return {
        dispose: vi.fn(),
        endFind,
        find,
        focus: vi.fn(),
        readSelection: () => selection,
        setInteractive: vi.fn(),
        setOutput,
      };
    },
  }));
  return {
    endFind,
    find,
    loadRuntime,
    setOutput,
    get options() {
      return options;
    },
  };
}

function terminalOutputFrame(cursor: number) {
  return {
    threadId: ids.thread,
    operationId: ids.operation,
    cursor,
    occurredAt: "2026-08-06T00:00:00.000Z",
    event: {
      kind: "terminal-output",
      terminalId: ids.terminal,
      content: {
        contentId: "30000000-0000-4000-8000-000000000002",
        digest: "d".repeat(64),
        byteLength: 12,
      },
    },
  } as const;
}
