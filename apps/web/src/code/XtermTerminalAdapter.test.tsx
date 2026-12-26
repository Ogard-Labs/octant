import { act, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { useViewMenuCommands } from "../shell/useViewMenuCommands";
import { TerminalShellContext, TerminalSlot } from "../shell/terminalSlot";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { TerminalDisplayMaskContext } from "./terminalDisplayMask";
import {
  XtermTerminalAdapter,
  type TerminalOutputSink,
  type XtermAdapterRuntime,
  type XtermAdapterSession,
} from "./XtermTerminalAdapter";

/** The cycle a shell's terminals share, standing in for the real walk. */
const shared = vi.hoisted(() => ({ cycle: vi.fn(), register: vi.fn(() => () => undefined) }));
vi.mock("../shell/terminalCycle", () => ({ terminalCycleFor: () => shared }));

describe("XtermTerminalAdapter", () => {
  describe("leaving the terminal from the keyboard", () => {
    async function mountBetweenControls(slot?: string, around?: ReactNode, inPane = true) {
      const mount = vi.fn<XtermAdapterRuntime["mount"]>(() => session());
      const onData = vi.fn();
      // A pane closes a tab but has none to split: it acts on Close alone.
      const onCommand = vi.fn((command: string) => command !== "terminal-split-down");
      const loadRuntime = vi.fn(async () => ({ mount }));
      const controls = (
        <>
          <button type="button">Before</button>
          <XtermTerminalAdapter
            ariaLabel="Repository terminal"
            interactive
            loadRuntime={loadRuntime}
            {...(inPane ? { onCommand } : {})}
            onData={onData}
            onResize={vi.fn()}
            output=""
          />
          <button type="button">After</button>
          {around}
        </>
      );
      render(
        <TerminalShellContext.Provider value={{ current: undefined }}>
          <TerminalSlot slot={slot}>{controls}</TerminalSlot>
        </TerminalShellContext.Provider>,
      );
      await act(async () => void (await loadRuntime.mock.results[0]?.value));
      const interceptKey = mount.mock.calls[0]![1].interceptKey!;
      return { interceptKey, onData, onCommand };
    }
    const press = (key: string, init: KeyboardEventInit = {}) =>
      new KeyboardEvent("keydown", { key, cancelable: true, ...init });

    it("moves focus to the next control on the chord and to the previous one with Shift", async () => {
      const { interceptKey, onData } = await mountBetweenControls();
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      const next = press("Escape", { ctrlKey: true });
      expect(interceptKey(next)).toBe(true);
      expect(next.defaultPrevented).toBe(true);
      expect(screen.getByRole("button", { name: "After" })).toHaveFocus();

      terminal.focus();
      expect(interceptKey(press("Escape", { ctrlKey: true, shiftKey: true }))).toBe(true);
      expect(screen.getByRole("button", { name: "Before" })).toHaveFocus();
      expect(onData).not.toHaveBeenCalled();
    });

    it("claims the terminal cycle chords and asks for the next terminal, not a way out", async () => {
      const { interceptKey, onData } = await mountBetweenControls("dock:terminal");
      await waitFor(() => expect(shared.register).toHaveBeenCalled());
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      const next = press("ArrowDown", { ctrlKey: true, shiftKey: true });
      expect(interceptKey(next)).toBe(true);
      expect(next.defaultPrevented).toBe(true);
      expect(interceptKey(press("ArrowUp", { ctrlKey: true, shiftKey: true }))).toBe(true);
      expect(
        interceptKey(
          new KeyboardEvent("keyup", { key: "ArrowDown", ctrlKey: true, shiftKey: true }),
        ),
      ).toBe(true);

      expect(shared.cycle.mock.calls).toEqual([
        ["dock:terminal", "next"],
        ["dock:terminal", "previous"],
      ]);
      expect(terminal).toHaveFocus();
      expect(onData).not.toHaveBeenCalled();
    });

    it("keeps the cycle chord from the shell where there is nothing to cycle", async () => {
      const { interceptKey } = await mountBetweenControls();
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      expect(interceptKey(press("ArrowDown", { ctrlKey: true, shiftKey: true }))).toBe(true);
      expect(terminal).toHaveFocus();
    });

    it("claims the chord's release too, without moving focus a second time", async () => {
      const { interceptKey } = await mountBetweenControls();
      screen.getByRole("button", { name: "After" }).focus();

      const release = new KeyboardEvent("keyup", { key: "Escape", ctrlKey: true });
      expect(interceptKey(release)).toBe(true);
      expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
    });

    it("leaves Tab, Shift+Tab and a bare Escape to the shell", async () => {
      const { interceptKey } = await mountBetweenControls();
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      for (const event of [
        press("Tab"),
        press("Tab", { shiftKey: true }),
        press("Escape"),
        press("F6"),
        press("`", { ctrlKey: true }),
      ]) {
        expect(interceptKey(event)).toBe(false);
        expect(event.defaultPrevented).toBe(false);
      }
      expect(terminal).toHaveFocus();
    });

    it("names a chord a global action holds elsewhere, since in the terminal it leaves", async () => {
      localStorage.setItem(
        "octant.keybindings.v1",
        JSON.stringify({ "terminal-focus-next": "Mod+K", "terminal-focus-previous": "Mod+K" }),
      );
      try {
        const { interceptKey } = await mountBetweenControls();
        const terminal = screen.getByRole("region", { name: "Repository terminal" });
        const hint = terminal.getAttribute("aria-describedby");
        const text = document.getElementById(hint ?? "")?.textContent ?? "";

        // The second terminal command on the chord does not run, so it is not named.
        expect(text).toBe("Ctrl+K leaves the terminal");
        terminal.focus();
        expect(interceptKey(press("k", { ctrlKey: true }))).toBe(true);
        expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
      } finally {
        localStorage.removeItem("octant.keybindings.v1");
      }
    });

    it("still names the previous-control chord when the next-control chord moved", async () => {
      localStorage.setItem(
        "octant.keybindings.v1",
        JSON.stringify({ "terminal-focus-next": "Mod+K" }),
      );
      try {
        await mountBetweenControls();
        const terminal = screen.getByRole("region", { name: "Repository terminal" });
        const text =
          document.getElementById(terminal.getAttribute("aria-describedby") ?? "")?.textContent ??
          "";

        expect(text).toBe("Ctrl+K leaves the terminal · Ctrl+Shift+Escape goes back");
      } finally {
        localStorage.removeItem("octant.keybindings.v1");
      }
    });

    it("Mod+Shift+F in a focused terminal on Windows opens the terminal's find bar, not repository search", async () => {
      const { interceptKey, onData } = await mountBetweenControls();
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      // Control+F is the shell's (forward one character) off Apple hardware.
      expect(interceptKey(press("f", { ctrlKey: true }))).toBe(false);
      const find = press("F", { ctrlKey: true, shiftKey: true });
      // The window listener that runs repository search skips a prevented press.
      expect(interceptKey(find)).toBe(true);
      expect(find.defaultPrevented).toBe(true);
      const field = await screen.findByRole("textbox", { name: "Find in terminal" });
      expect(field).toHaveFocus();
      expect(onData).not.toHaveBeenCalled();
    });

    it("on Windows, Control+Alt+Shift+D in a focused terminal splits it down", async () => {
      const { interceptKey, onData, onCommand } = await mountBetweenControls();
      onCommand.mockImplementation(() => true);
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      // Control+D is the shell's end of input off Apple hardware.
      expect(interceptKey(press("d", { ctrlKey: true }))).toBe(false);
      const down = press("D", { ctrlKey: true, altKey: true, shiftKey: true });
      expect(interceptKey(down)).toBe(true);
      expect(down.defaultPrevented).toBe(true);
      expect(onCommand).toHaveBeenCalledExactlyOnceWith("terminal-split-down");
      expect(interceptKey(press("D", { ctrlKey: true, shiftKey: true }))).toBe(true);
      expect(onCommand).toHaveBeenLastCalledWith("terminal-split-right");
      expect(onData).not.toHaveBeenCalled();
    });

    it("splits once for a held chord and claims its repeats, which do nothing", async () => {
      const { interceptKey, onData, onCommand } = await mountBetweenControls();
      onCommand.mockImplementation(() => true);
      screen.getByRole("region", { name: "Repository terminal" }).focus();

      const chord = { ctrlKey: true, shiftKey: true } as const;
      expect(interceptKey(press("D", chord))).toBe(true);
      for (let repeat = 0; repeat < 3; repeat += 1) {
        const again = press("D", { ...chord, repeat: true });
        expect(interceptKey(again)).toBe(true);
        expect(again.defaultPrevented).toBe(true);
      }
      expect(onCommand).toHaveBeenCalledExactlyOnceWith("terminal-split-right");
      expect(onData).not.toHaveBeenCalled();
    });

    it("claims the repeats of a chord held down in the terminal it moved focus from", async () => {
      const { interceptKey, onData, onCommand } = await mountBetweenControls();
      onCommand.mockImplementation(() => true);
      screen.getByRole("region", { name: "Repository terminal" }).focus();

      // The split the press opened took focus while the keys were still held.
      const again = press("D", { ctrlKey: true, shiftKey: true, repeat: true });
      expect(interceptKey(again)).toBe(true);
      expect(again.defaultPrevented).toBe(true);
      expect(onCommand).not.toHaveBeenCalled();
      expect(onData).not.toHaveBeenCalled();
    });

    it("leaves a chord its pane cannot act on to the shell, with its keyup", async () => {
      const { interceptKey, onCommand } = await mountBetweenControls();
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      const down = press("D", { ctrlKey: true, altKey: true, shiftKey: true });
      expect(interceptKey(down)).toBe(false);
      expect(down.defaultPrevented).toBe(false);
      expect(onCommand).toHaveBeenCalledExactlyOnceWith("terminal-split-down");
      expect(
        interceptKey(
          new KeyboardEvent("keyup", { key: "D", ctrlKey: true, altKey: true, shiftKey: true }),
        ),
      ).toBe(false);
      const close = press("W", { ctrlKey: true, shiftKey: true });
      expect(interceptKey(close)).toBe(true);
      expect(close.defaultPrevented).toBe(true);
    });

    it("on Windows, a terminal with no tab to close leaves Control+Shift+W unclaimed", async () => {
      const { interceptKey, onData } = await mountBetweenControls(undefined, undefined, false);
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      // Claiming the chord here would swallow it with nothing to close.
      const close = press("W", { ctrlKey: true, shiftKey: true });
      expect(interceptKey(close)).toBe(false);
      expect(close.defaultPrevented).toBe(false);
      expect(onData).not.toHaveBeenCalled();
    });

    it("Control+J in a focused terminal on Windows hides it and sends nothing to the shell", async () => {
      const toggleTerminal = vi.fn();
      function ViewMenu() {
        useViewMenuCommands(undefined, {
          toggleSidebar: vi.fn(),
          toggleTerminal,
          toggleEnvironment: vi.fn(),
        });
        return null;
      }
      const { interceptKey, onData, onCommand } = await mountBetweenControls(
        undefined,
        <ViewMenu />,
      );
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      terminal.focus();

      const toggle = new KeyboardEvent("keydown", {
        key: "j",
        code: "KeyJ",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      // Claimed from the shell, where Control+J runs the typed line, and left
      // for the window's listener, which runs the toggle once.
      expect(interceptKey(toggle)).toBe(true);
      terminal.dispatchEvent(toggle);
      expect(toggleTerminal).toHaveBeenCalledOnce();
      expect(onCommand).not.toHaveBeenCalled();
      expect(onData).not.toHaveBeenCalled();
    });

    it("tells keyboard users the chord while the terminal holds the keyboard", async () => {
      await mountBetweenControls();
      const terminal = screen.getByRole("region", { name: "Repository terminal" });
      const hint = screen.getByText(/leaves the terminal/);

      expect(terminal).toHaveAccessibleDescription(hint.textContent ?? "");
      expect(hint).toHaveAttribute("data-visible", "false");
      act(() => terminal.focus());
      expect(hint).toHaveAttribute("data-visible", "true");
      act(() => screen.getByRole("button", { name: "After" }).focus());
      expect(hint).toHaveAttribute("data-visible", "false");
    });
  });

  it("renders an actionable unavailable state when the runtime cannot load", async () => {
    render(
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive={false}
        loadRuntime={vi.fn(async () => {
          throw new Error("chunk unavailable");
        })}
        onData={vi.fn()}
        onResize={vi.fn()}
        output=""
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the terminal.");
  });

  it("mounts with the latest replay and interaction state when the runtime resolves late", async () => {
    const runtime = deferred<XtermAdapterRuntime>();
    const mount = vi.fn<XtermAdapterRuntime["mount"]>(() => session());
    const props = {
      ariaLabel: "Repository terminal",
      loadRuntime: vi.fn(() => runtime.promise),
      onData: vi.fn(),
      onResize: vi.fn(),
    } as const;
    const { rerender } = render(
      <XtermTerminalAdapter {...props} interactive={false} output="stale" />,
    );

    rerender(<XtermTerminalAdapter {...props} interactive output="latest" />);
    await act(async () => runtime.resolve({ mount }));

    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ interactive: true, output: "latest" }),
    );
  });

  it("applies the latest display scope before replay and switches it without remounting", async () => {
    const runtime = deferred<XtermAdapterRuntime>();
    const setDisplayMask = vi.fn();
    const mount = vi.fn<XtermAdapterRuntime["mount"]>(() => ({ ...session(), setDisplayMask }));
    const output = "user@machine\r\n";
    const terminal = (
      <XtermTerminalAdapter
        ariaLabel="Demo Person terminal"
        interactive
        loadRuntime={() => runtime.promise}
        onData={vi.fn()}
        onResize={vi.fn()}
        output={output}
        startingDirectory="/Users/owner/repo"
      />
    );
    const view = (enabled: boolean) => (
      <TerminalDisplayMaskContext value={{ enabled, identities: ["Demo Person"] }}>
        {terminal}
      </TerminalDisplayMaskContext>
    );
    const { rerender, container } = render(view(false));
    rerender(view(true));
    await act(async () => runtime.resolve({ mount }));

    expect(mount.mock.calls[0]?.[1]).toMatchObject({
      displayMask: { enabled: true, identities: ["Demo Person"] },
      output,
    });
    expect(screen.getByRole("region", { name: "•••• terminal" })).toBeInTheDocument();
    expect(screen.getByTitle("Started in /Users/••••/repo")).toHaveTextContent("/Users/••••/repo");
    expect(container.innerHTML).not.toMatch(/owner|Demo Person/);
    rerender(view(false));
    expect(setDisplayMask).toHaveBeenLastCalledWith({
      enabled: false,
      identities: ["Demo Person"],
    });
    expect(screen.getByTitle("Started in /Users/owner/repo")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Demo Person terminal" })).toBeInTheDocument();
    expect(mount).toHaveBeenCalledOnce();
  });

  it("treats output queued before mount as history even if the host saw it live", async () => {
    const runtime = deferred<XtermAdapterRuntime>();
    const appendOutput = vi.fn();
    let sink: TerminalOutputSink | undefined;
    render(
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive
        loadRuntime={() => runtime.promise}
        onData={vi.fn()}
        onOutputSink={(value) => {
          sink = value;
        }}
        onResize={vi.fn()}
        output=""
      />,
    );
    sink?.append("before", "live");
    await act(async () => runtime.resolve({ mount: () => ({ ...session(), appendOutput }) }));
    sink?.append("after", "live");
    expect(appendOutput.mock.calls).toEqual([
      ["before", "history"],
      ["after", "live"],
    ]);
  });

  it("mounts a renderer-only terminal, updates replay and interaction, focuses, and disposes", async () => {
    const session: XtermAdapterSession = {
      dispose: vi.fn(),
      focus: vi.fn(),
      setInteractive: vi.fn(),
      setOutput: vi.fn(),
    };
    const mount = vi.fn<XtermAdapterRuntime["mount"]>(() => session);
    const runtime: XtermAdapterRuntime = { mount };
    const loadRuntime = vi.fn(async () => runtime);
    const onData = vi.fn();
    const onResize = vi.fn();
    const { rerender, unmount } = render(
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive={false}
        loadRuntime={loadRuntime}
        onData={onData}
        onResize={onResize}
        output="first"
      />,
    );

    await act(async () => void (await loadRuntime.mock.results[0]?.value));
    expect(runtime.mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        interactive: false,
        onData: expect.any(Function),
        onResize: expect.any(Function),
        output: "first",
      }),
    );
    mount.mock.calls[0]![1].onData("input");
    mount.mock.calls[0]![1].onResize(120, 40);
    expect(onData).toHaveBeenCalledWith("input");
    expect(onResize).toHaveBeenCalledWith(120, 40);

    screen.getByRole("region", { name: "Repository terminal" }).focus();
    expect(session.focus).toHaveBeenCalledOnce();
    rerender(
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive
        loadRuntime={loadRuntime}
        onData={onData}
        onResize={onResize}
        output="second"
      />,
    );
    expect(session.setOutput).toHaveBeenLastCalledWith("second");
    expect(session.setInteractive).toHaveBeenLastCalledWith(true);

    unmount();
    expect(session.dispose).toHaveBeenCalledOnce();
  });

  it("passes and updates the independent terminal typography projection", async () => {
    const session: XtermAdapterSession = {
      dispose: vi.fn(),
      focus: vi.fn(),
      setInteractive: vi.fn(),
      setOutput: vi.fn(),
      setTypography: vi.fn(),
    };
    const mount = vi.fn<XtermAdapterRuntime["mount"]>(() => session);
    const loadRuntime = vi.fn(async () => ({ mount }));
    const first = {
      fontFamily: "JetBrains Mono",
      fontSize: 12,
      fontWeight: 300,
      lineHeight: 1.3,
      fontLigatures: true,
    } as const;
    const second = { ...first, fontSize: 13 };
    const { rerender } = render(
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive
        loadRuntime={loadRuntime}
        onData={vi.fn()}
        onResize={vi.fn()}
        output="first"
        typography={first}
      />,
    );
    await act(async () => void (await loadRuntime.mock.results[0]?.value));
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ typography: first }),
    );
    rerender(
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive
        loadRuntime={loadRuntime}
        onData={vi.fn()}
        onResize={vi.fn()}
        output="first"
        typography={second}
      />,
    );
    expect(session.setTypography).toHaveBeenLastCalledWith(second);
  });

  it("repaints an open terminal when the app's theme or increased contrast changes", async () => {
    const live: XtermAdapterSession = { ...session(), setColors: vi.fn() };
    const mount = vi.fn<XtermAdapterRuntime["mount"]>(() => live);
    const loadRuntime = vi.fn(async () => ({ mount }));
    const terminal = (
      <XtermTerminalAdapter
        ariaLabel="Repository terminal"
        interactive
        loadRuntime={loadRuntime}
        onData={vi.fn()}
        onResize={vi.fn()}
        output=""
      />
    );
    const { rerender } = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light" }}>
        {terminal}
      </ThemeSettingsProvider>,
    );
    await act(async () => void (await loadRuntime.mock.results[0]?.value));
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        colors: expect.objectContaining({
          palette: expect.objectContaining({ background: "#ffffff", foreground: "#2a2d35" }),
        }),
      }),
    );

    rerender(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
        {terminal}
      </ThemeSettingsProvider>,
    );
    expect(live.setColors).toHaveBeenLastCalledWith(
      expect.objectContaining({
        minimumContrastRatio: 4.5,
        palette: expect.objectContaining({ background: "#141519", foreground: "#e3e5ea" }),
      }),
    );

    rerender(
      <ThemeSettingsProvider
        settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark", increasedContrast: true }}
      >
        {terminal}
      </ThemeSettingsProvider>,
    );
    expect(live.setColors).toHaveBeenLastCalledWith(
      expect.objectContaining({
        minimumContrastRatio: 7,
        palette: expect.objectContaining({ foreground: "#ffffff" }),
      }),
    );
    expect(mount).toHaveBeenCalledOnce();
  });
});

function session(): XtermAdapterSession {
  return {
    dispose: vi.fn(),
    focus: vi.fn(),
    setInteractive: vi.fn(),
    setOutput: vi.fn(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
