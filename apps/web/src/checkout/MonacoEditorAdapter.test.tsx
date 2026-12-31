import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { describe, expect, it, vi } from "vitest";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import {
  MonacoEditorAdapter,
  type MonacoAdapterRuntime,
  type MonacoAdapterSession,
} from "./MonacoEditorAdapter";

describe("MonacoEditorAdapter", () => {
  it("navigates the project outline directly and invalidates it when the draft changes", async () => {
    const revealRange = vi.fn();
    const intelligence = vi.fn(
      async () =>
        ({
          status: "intelligence",
          feature: "symbols",
          items: [
            {
              label: "projectSymbol",
              range: { start: { line: 2, character: 3 }, end: { line: 2, character: 8 } },
            },
          ],
          truncated: false,
        }) as never,
    );
    const props = {
      ariaLabel: "Sample editor",
      language: "typescript",
      modelUri: "octant-code://checkout/file",
      onChange: vi.fn(),
      readOnly: false,
      loadRuntime: async () => ({ mount: () => ({ ...session(), revealRange }) }),
      languageBridge: { definitions: async () => [], open: vi.fn(), intelligence },
    };
    const view = render(<MonacoEditorAdapter {...props} value="const value = 1" />);
    fireEvent.click(screen.getByRole("button", { name: "Outline" }));
    fireEvent.click(await screen.findByRole("button", { name: "projectSymbol" }));
    expect(revealRange).toHaveBeenCalledWith({
      startLineNumber: 3,
      startColumn: 4,
      endLineNumber: 3,
      endColumn: 9,
    });
    view.rerender(<MonacoEditorAdapter {...props} value="changed" />);
    expect(screen.queryByRole("button", { name: "projectSymbol" })).not.toBeInTheDocument();
  });
  it("uses the same format-before-save path for an external Save button and the keyboard", async () => {
    localStorage.setItem("octant.editor-preferences.v1", JSON.stringify({ formatOnSave: true }));
    const order: string[] = [];
    let save: (() => Promise<void>) | undefined;
    const props = {
      ariaLabel: "Sample editor",
      language: "typescript",
      modelUri: "octant-code://checkout/file",
      onChange: vi.fn(),
      readOnly: false,
      value: "draft",
      loadRuntime: async () => ({
        mount: () => ({
          ...session(),
          command: async () => {
            order.push("format");
          },
        }),
      }),
      onSave: async () => {
        order.push("save");
      },
      onReadySave: (callback: (() => Promise<void>) | undefined) => {
        save = callback;
      },
    };
    const view = render(<MonacoEditorAdapter {...props} />);
    await act(async () => undefined);
    await act(async () => {
      await save?.();
    });
    expect(order).toEqual(["format", "save"]);
    await act(async () => {
      fireEvent.keyDown(screen.getByRole("region", { name: "Sample editor" }), {
        key: "s",
        ctrlKey: true,
      });
    });
    expect(order).toEqual(["format", "save", "format", "save"]);
    view.rerender(<MonacoEditorAdapter {...props} readOnly />);
    await act(async () => {
      await save?.();
    });
    expect(order).toHaveLength(4);
    localStorage.removeItem("octant.editor-preferences.v1");
  });

  it("renders an actionable unavailable state when the runtime cannot load", async () => {
    render(
      <MonacoEditorAdapter
        ariaLabel="README.md editor"
        language="markdown"
        loadRuntime={vi.fn(async () => {
          throw new Error("chunk unavailable");
        })}
        modelUri="octant-code://checkout-opaque/file-opaque"
        onChange={vi.fn()}
        readOnly
        value=""
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the editor.");
  });

  it("mounts with the latest controlled state when the runtime resolves late", async () => {
    const runtime = deferred<MonacoAdapterRuntime>();
    const mount = vi.fn<MonacoAdapterRuntime["mount"]>(() => session());
    const props = {
      ariaLabel: "README.md editor",
      language: "markdown",
      loadRuntime: vi.fn(() => runtime.promise),
      modelUri: "octant-code://checkout-opaque/file-opaque",
      onChange: vi.fn(),
    } as const;
    const { rerender } = render(<MonacoEditorAdapter {...props} readOnly={false} value="stale" />);

    rerender(<MonacoEditorAdapter {...props} readOnly value="latest" />);
    await act(async () => runtime.resolve({ mount }));

    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ readOnly: true, value: "latest" }),
    );
  });

  it("mounts one opaque model session, updates controlled state, focuses, and disposes", async () => {
    const session: MonacoAdapterSession = {
      dispose: vi.fn(),
      focus: vi.fn(),
      setReadOnly: vi.fn(),
      setValue: vi.fn(),
    };
    const mount = vi.fn<MonacoAdapterRuntime["mount"]>(() => session);
    const runtime: MonacoAdapterRuntime = { mount };
    const loadRuntime = vi.fn(async () => runtime);
    const onChange = vi.fn();
    const { rerender, unmount } = render(
      <MonacoEditorAdapter
        ariaLabel="README.md editor"
        language="markdown"
        loadRuntime={loadRuntime}
        modelUri="octant-code://checkout-opaque/file-opaque"
        onChange={onChange}
        readOnly={false}
        value="first"
      />,
    );

    await act(async () => void (await loadRuntime.mock.results[0]?.value));
    expect(runtime.mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        language: "markdown",
        modelUri: "octant-code://checkout-opaque/file-opaque",
        onChange: expect.any(Function),
        readOnly: false,
        value: "first",
      }),
    );
    mount.mock.calls[0]![1].onChange("changed");
    expect(onChange).toHaveBeenCalledWith("changed");

    screen.getByRole("region", { name: "README.md editor" }).focus();
    expect(session.focus).toHaveBeenCalledOnce();
    rerender(
      <MonacoEditorAdapter
        ariaLabel="README.md editor"
        language="markdown"
        loadRuntime={loadRuntime}
        modelUri="octant-code://checkout-opaque/file-opaque"
        onChange={onChange}
        readOnly
        value="second"
      />,
    );
    expect(session.setValue).toHaveBeenLastCalledWith("second");
    expect(session.setReadOnly).toHaveBeenLastCalledWith(true);

    unmount();
    expect(session.dispose).toHaveBeenCalledOnce();
  });

  it("marks the changed lines once the editor is there, and closes whatever the marking answers", async () => {
    // The editor answers with its marks' own names, which React would call as a
    // clean-up: the whole window went down when the file closed.
    const setChangedLines = vi.fn((_lines: ReadonlyArray<unknown>) => ["mark-1"]);
    const props = {
      ariaLabel: "Sample editor",
      language: "typescript",
      modelUri: "octant-code://checkout/file",
      onChange: vi.fn(),
      readOnly: false,
      value: "one\ntwo\nthree\n",
      loadRuntime: async () => ({ mount: () => ({ ...session(), setChangedLines }) }),
    };
    const lines = [{ start: 2, end: 3 }];
    const view = render(<MonacoEditorAdapter {...props} changedLines={lines} />);
    await waitFor(() => expect(setChangedLines).toHaveBeenLastCalledWith(lines));
    view.rerender(<MonacoEditorAdapter {...props} changedLines={undefined} />);
    expect(setChangedLines).toHaveBeenLastCalledWith([]);
    expect(() => view.unmount()).not.toThrow();
  });

  it("passes and updates the independent editor typography projection", async () => {
    const session: MonacoAdapterSession = {
      dispose: vi.fn(),
      focus: vi.fn(),
      setReadOnly: vi.fn(),
      setTypography: vi.fn(),
      setValue: vi.fn(),
    };
    const mount = vi.fn<MonacoAdapterRuntime["mount"]>(() => session);
    const loadRuntime = vi.fn(async () => ({ mount }));
    const first = {
      fontFamily: "Source Code Pro",
      fontSize: 15,
      fontWeight: 500,
      lineHeight: 1.8,
      fontLigatures: false,
    } as const;
    const second = { ...first, fontSize: 16 };
    const { rerender } = render(
      <MonacoEditorAdapter
        ariaLabel="README.md editor"
        language="markdown"
        loadRuntime={loadRuntime}
        modelUri="octant-code://checkout-opaque/file-opaque"
        onChange={vi.fn()}
        readOnly
        typography={first}
        value="first"
      />,
    );
    await act(async () => void (await loadRuntime.mock.results[0]?.value));
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({ typography: first }),
    );
    rerender(
      <MonacoEditorAdapter
        ariaLabel="README.md editor"
        language="markdown"
        loadRuntime={loadRuntime}
        modelUri="octant-code://checkout-opaque/file-opaque"
        onChange={vi.fn()}
        readOnly
        typography={second}
        value="first"
      />,
    );
    expect(session.setTypography).toHaveBeenLastCalledWith(second);
  });

  it("follows the app's light or dark theme, including a switch while the editor is open", async () => {
    const live: MonacoAdapterSession = { ...session(), setColors: vi.fn() };
    const mount = vi.fn<MonacoAdapterRuntime["mount"]>(() => live);
    const loadRuntime = vi.fn(async () => ({ mount }));
    const editor = (
      <MonacoEditorAdapter
        ariaLabel="README.md editor"
        language="markdown"
        loadRuntime={loadRuntime}
        modelUri="octant-code://checkout-opaque/file-opaque"
        onChange={vi.fn()}
        readOnly
        value="first"
      />
    );
    const { rerender } = render(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "light" }}>
        {editor}
      </ThemeSettingsProvider>,
    );
    await act(async () => void (await loadRuntime.mock.results[0]?.value));
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      expect.objectContaining({
        colors: expect.objectContaining({ mode: "light", background: "#fdfcf9" }),
      }),
    );

    rerender(
      <ThemeSettingsProvider settings={{ ...DEFAULT_THEME_SETTINGS, mode: "dark" }}>
        {editor}
      </ThemeSettingsProvider>,
    );
    expect(live.setColors).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "dark", background: "#131417" }),
    );
    expect(mount).toHaveBeenCalledOnce();
  });
});

function session(): MonacoAdapterSession {
  return {
    dispose: vi.fn(),
    focus: vi.fn(),
    setReadOnly: vi.fn(),
    setValue: vi.fn(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}
