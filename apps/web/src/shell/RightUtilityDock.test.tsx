import { MAX_CONTEXT_SIDEBAR_WIDTH } from "@octant/contracts/shell";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { FLEXIBLE_DOCK_MIN_WIDTH, RIGHT_UTILITY_DOCK_SURFACES } from "./rightUtilityDockModel";
import { setEnvironmentCardHost } from "./environmentCardHost";
import { writeEnvironmentPinned } from "./environmentPinned";
import { RightUtilityDock, type RightUtilityDockProps } from "./RightUtilityDock";
import { BehindSettings } from "./SettingsStage";
import { quietPanel } from "./sidePanel.test-support";

function dockSurface(
  id: (typeof RIGHT_UTILITY_DOCK_SURFACES)[number]["id"],
): (typeof RIGHT_UTILITY_DOCK_SURFACES)[number] {
  const found = RIGHT_UTILITY_DOCK_SURFACES.find((surface) => surface.id === id);
  if (found === undefined) throw new Error(`Missing ${id} dock surface.`);
  return found;
}

const browser = dockSurface("browser");

function props(overrides: Partial<RightUtilityDockProps> = {}): RightUtilityDockProps {
  return {
    activeTabId: "browser",
    isNarrow: false,
    onClose: vi.fn(),
    onCloseTab: vi.fn(),
    onCancelWidthPreview: vi.fn(),
    onCommitWidth: vi.fn(),
    onPreviewWidth: vi.fn(),
    onSelectSurface: vi.fn(),
    open: true,
    panel: quietPanel(),
    sideChat: <p>Thread side chat</p>,
    resolution: {
      kind: "surface",
      surface: browser,
    },
    tabs: [browser],
    width: 360,
    ...overrides,
  };
}

describe("RightUtilityDock", () => {
  it("does not mark the whole dock no-drag, so the window's drag layer reaches over its header", () => {
    render(<RightUtilityDock {...props()} />);
    const dock = screen.getByRole("complementary", { name: "Side panel" });
    // A no-drag ancestor overrides every drag region inside it.
    expect(dock).not.toHaveClass("window-no-drag");
    // The window's one drag layer reaches over the dock; no drag region of its own.
    expect(dock.querySelector(".window-drag-region")).toBeNull();
  });

  it("renders one opaque docked landmark with bounded pointer and keyboard resize", () => {
    const handlers = props({ width: 600 });
    render(<RightUtilityDock {...handlers} />);

    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    const splitter = screen.getByRole("separator", { name: "Resize utility dock" });
    expect(splitter).toHaveAttribute("aria-valuemin", String(FLEXIBLE_DOCK_MIN_WIDTH));
    expect(splitter).toHaveAttribute("aria-valuemax", String(MAX_CONTEXT_SIDEBAR_WIDTH));
    expect(splitter).toHaveAttribute("aria-valuetext", "600 px");

    fireEvent.keyDown(splitter, { key: "ArrowLeft", shiftKey: true });
    expect(handlers.onPreviewWidth).toHaveBeenCalledWith(632);
    expect(handlers.onCommitWidth).toHaveBeenCalledWith(632);

    Object.assign(splitter, {
      hasPointerCapture: vi.fn(() => true),
      releasePointerCapture: vi.fn(),
      setPointerCapture: vi.fn(),
    });
    fireEvent.pointerDown(splitter, { button: 0, clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(splitter, { clientX: -500, pointerId: 1 });
    fireEvent.pointerUp(splitter, { clientX: -500, pointerId: 1 });
    expect(handlers.onPreviewWidth).toHaveBeenLastCalledWith(MAX_CONTEXT_SIDEBAR_WIDTH);
    expect(handlers.onCommitWidth).toHaveBeenLastCalledWith(MAX_CONTEXT_SIDEBAR_WIDTH);
  });

  it("draws no resize handle for a column of fixed tools, whatever width was stored", () => {
    const vitals = dockSurface("vitals");
    render(
      <RightUtilityDock
        {...props({
          resolution: { kind: "surface", surface: vitals },
          tabs: [vitals],
        })}
      />,
    );
    expect(screen.queryByRole("separator", { name: "Resize utility dock" })).toBeNull();
  });

  it("shows a tool of fixed width opened alone: its surface takes the dock's own column, not the absent handle's", () => {
    // With no handle the surface was the dock's first child, and the grid put
    // it in the handle's column: Tests, Run and debug or Vitals opened alone
    // drew 0px wide, and showed only once the Browser opened beside it.
    const vitals = dockSurface("vitals");
    render(
      <RightUtilityDock
        {...props({ resolution: { kind: "surface", surface: vitals }, tabs: [vitals] })}
      />,
    );
    const dock = screen.getByRole("complementary", { name: "Side panel" });
    expect(dock.firstElementChild).toHaveClass("right-utility-dock__surface");
    const sheet = readFileSync(resolve(import.meta.dirname, "../styles/dock.css"), "utf8");
    const surface = /\n\.right-utility-dock__surface \{([^}]*)\}/.exec(sheet)?.[1] ?? "";
    expect(surface).toContain("grid-column: -2 / -1;");
  });

  it("keeps the resize handle when a flexible tool is open beside a fixed one", () => {
    const vitals = dockSurface("vitals");
    render(<RightUtilityDock {...props({ tabs: [vitals, browser] })} />);
    expect(screen.getByRole("separator", { name: "Resize utility dock" })).toBeVisible();
  });

  it("cancels dock preview on lost capture without changing the committed width", () => {
    const handlers = props();
    render(<RightUtilityDock {...handlers} />);
    const splitter = screen.getByRole("separator", { name: "Resize utility dock" });
    Object.assign(splitter, { setPointerCapture: vi.fn() });

    fireEvent.pointerDown(splitter, { button: 0, clientX: 500, pointerId: 2 });
    fireEvent.pointerMove(splitter, { clientX: 460, pointerId: 2 });
    fireEvent.lostPointerCapture(splitter, { pointerId: 2 });

    expect(handlers.onPreviewWidth).toHaveBeenLastCalledWith(360);
    expect(handlers.onCancelWidthPreview).toHaveBeenCalledOnce();
    expect(handlers.onCommitWidth).not.toHaveBeenCalled();
  });

  it("docks the narrow sheet as the one side panel landmark, with no backdrop, and gives the keyboard back to its opener", async () => {
    const user = userEvent.setup();
    const opener = createRef<HTMLButtonElement>();
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <button onClick={() => undefined} ref={opener} type="button">
          Open utility dock
        </button>
        <RightUtilityDock {...props({ isNarrow: true, onClose, restoreFocus: opener })} />
      </>,
    );

    const sheet = screen.getByRole("complementary", { name: "Side panel" });
    expect(sheet).toHaveAttribute("id", "right-utility-dock");
    expect(sheet).toHaveAttribute("data-sheet", "true");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.querySelector(".octant-dialog__backdrop")).toBeNull();
    expect(screen.queryByRole("separator", { name: "Resize utility dock" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Close side panel" })).toHaveFocus(),
    );

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    rerender(
      <>
        <button onClick={() => undefined} ref={opener} type="button">
          Open utility dock
        </button>
        <RightUtilityDock
          {...props({
            isNarrow: true,
            onClose,
            open: false,
            resolution: { kind: "closed", reason: "no-surface" },
            restoreFocus: opener,
          })}
        />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Open utility dock" })).toHaveFocus(),
    );
  });

  it("leaves the thread beside the narrow sheet answering: nothing is inert, and Escape there does not close the sheet", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <>
        <textarea aria-label="Message" />
        <RightUtilityDock {...props({ isNarrow: true, onClose })} />
      </>,
    );
    const composer = screen.getByRole("textbox", { name: "Message" });
    expect(composer.closest("[inert]")).toBeNull();
    expect(composer).not.toHaveAttribute("aria-hidden");
    await user.click(composer);
    await user.type(composer, "still typing");
    expect(composer).toHaveValue("still typing");
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeVisible();
  });

  it("keeps the dock open but empties it when the active pane holds no thread", () => {
    const { rerender } = render(<RightUtilityDock {...props({ browser: <p>Live Browser</p> })} />);
    expect(screen.getByText("Live Browser")).toBeVisible();

    rerender(
      <RightUtilityDock
        {...props({
          browser: <p>Live Browser</p>,
          resolution: {
            kind: "unavailable",
            reason: "thread-required",
            surface: browser,
          },
        })}
      />,
    );
    expect(screen.queryByText("Live Browser")).toBeNull();
    expect(screen.getByRole("complementary", { name: "Side panel" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Browser can't open here" })).toBeVisible();
  });

  it("tears the dock down entirely only when the sidebar toggle closes", () => {
    const { rerender } = render(<RightUtilityDock {...props({ browser: <p>Live Browser</p> })} />);
    expect(screen.getByText("Live Browser")).toBeVisible();

    rerender(<RightUtilityDock {...props({ open: false })} />);
    expect(screen.queryByText("Live Browser")).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Side panel" })).toBeNull();
  });

  it("announces the width it is drawn at and the ceiling for the columns shown", () => {
    const innerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    const bounds = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(() => DOMRect.fromRect({ x: 0, y: 0, width: 500, height: 800 }));
    const client = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockImplementation(() => 1180);
    try {
      const { unmount } = render(
        <div>
          <RightUtilityDock {...props({ width: 530 })} />
        </div>,
      );
      let splitter = screen.getByRole("separator", { name: "Resize utility dock" });
      expect(splitter).toHaveAttribute("aria-valuenow", "500");
      expect(splitter).toHaveAttribute("aria-valuetext", "500 px");
      expect(splitter).toHaveAttribute("aria-valuemax", "590");
      unmount();

      render(
        <div>
          <RightUtilityDock
            {...props({
              activeTabId: "browser",
              panel: quietPanel({ split: { start: "browser", end: "terminal", share: 0.5 } }),
              tabs: [browser, dockSurface("terminal")],
              width: 530,
            })}
          />
        </div>,
      );
      splitter = screen.getByRole("separator", { name: "Resize utility dock" });
      // The thread keeps its 560px beside the two sides of a split too; only
      // the half-of-the-workspace stop is lifted for them.
      expect(splitter).toHaveAttribute("aria-valuemax", "620");
    } finally {
      client.mockRestore();
      bounds.mockRestore();
      if (innerWidth !== undefined) Object.defineProperty(window, "innerWidth", innerWidth);
    }
  });
});

describe("RightUtilityDock beside the Environment card", () => {
  const environment = dockSurface("environment");

  /** The shell's place for the card, standing where the stage's corner is. */
  function withCardPlace() {
    const place = document.createElement("div");
    place.className = "shell-frame__environment";
    document.body.append(place);
    act(() => setEnvironmentCardHost(place));
    return () => {
      act(() => setEnvironmentCardHost(null));
      place.remove();
    };
  }

  it("reserves no tool width or resize handle when only Environment is open", () => {
    const release = withCardPlace();
    render(
      <RightUtilityDock
        {...props({
          activeTabId: "environment",
          resolution: { kind: "surface", surface: environment },
          tabs: [environment],
        })}
      />,
    );
    const dock = screen.getByRole("complementary", { name: "Side panel" });
    expect(dock).toHaveAttribute("data-dock-card-only", "true");
    expect(screen.queryByRole("separator", { name: "Resize utility dock" })).toBeNull();
    const card = screen.getByRole("region", { name: "Environment" });
    expect(dock.contains(card)).toBe(false);
    expect(card.closest(".shell-frame__environment")).not.toBeNull();
    release();
  });

  it("draws the panel, + and all, beside the card alone once its toggle asks for it", () => {
    const release = withCardPlace();
    render(
      <RightUtilityDock
        {...props({
          activeTabId: "environment",
          panel: quietPanel({
            asked: true,
            add: {
              tools: [
                {
                  id: "terminal",
                  label: "Terminal",
                  pressed: false,
                  open: false,
                  press: { kind: "open" },
                  tabIds: [],
                  menu: [],
                },
              ],
              onChoose: () => undefined,
            },
          }),
          resolution: { kind: "surface", surface: environment },
          tabs: [environment],
        })}
      />,
    );
    // The stylesheet hides a dock marked card-only, so the mark must go with the ask.
    const dock = screen.getByRole("complementary", { name: "Side panel" });
    expect(dock).not.toHaveAttribute("data-dock-card-only");
    expect(screen.getByRole("separator", { name: "Resize utility dock" }).parentElement).toBe(dock);
    expect(within(dock).getByRole("tablist", { name: "Side panel" })).toBeInTheDocument();
    expect(within(dock).getByRole("button", { name: "Add tool" })).toBeInTheDocument();
    expect(dock.contains(screen.getByRole("region", { name: "Environment" }))).toBe(false);
    release();
  });

  it("lends space only to a pinned Environment, keeping the Browser beside a readable thread", () => {
    const client = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1270);
    try {
      const view = (inspect: boolean) => (
        <div className="workspace-layer">
          <RightUtilityDock {...props({ tabs: inspect ? [browser, environment] : [browser] })} />
        </div>
      );
      const { container, rerender } = render(view(true));
      const handle = screen.getByRole("separator", { name: "Resize utility dock" });
      // One line under the thread's header asks for no width.
      expect(handle).toHaveAttribute("aria-valuemax", "635");
      act(() => writeEnvironmentPinned(true));
      expect(handle).toHaveAttribute("aria-valuemax", "450");
      expect(container.firstElementChild).toHaveStyle({ "--octant-inspection-min": "820px" });
      rerender(view(false));
      expect(handle).toHaveAttribute("aria-valuemax", "635");
      expect(container.firstElementChild).not.toHaveStyle({ "--octant-inspection-min": "820px" });
    } finally {
      act(() => writeEnvironmentPinned(false));
      client.mockRestore();
    }
  });

  function threadPane() {
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    const width = vi.spyOn(pane, "getBoundingClientRect");
    act(() => setEnvironmentCardHost(host));
    return {
      host,
      width,
      release: () => {
        act(() => setEnvironmentCardHost(null));
        pane.remove();
      },
    };
  }

  it.each([false, true])(
    "leaves the screen with its card under Settings, and keeps what was typed in both (narrow: %s)",
    async (isNarrow) => {
      const user = userEvent.setup();
      const release = withCardPlace();
      const files = dockSurface("files");
      const view = (covered: boolean, inspect: boolean) => (
        <BehindSettings covered={covered}>
          <RightUtilityDock
            {...props({
              activeTabId: "files",
              isNarrow,
              renderTab: (tab) => (
                <input aria-label={tab.surface.id === "environment" ? "Name" : "Find file"} />
              ),
              resolution: { kind: "surface", surface: files },
              tabs: inspect ? [files, environment] : [files],
            })}
          />
        </BehindSettings>
      );
      const { rerender } = render(view(false, false));
      const search = screen.getByLabelText("Find file");
      await user.type(search, "Thread.tsx");
      rerender(view(true, false));
      expect(search).not.toBeVisible();
      rerender(view(false, false));
      expect(screen.getByLabelText("Find file")).toBe(search);
      expect(search).toBeVisible();
      expect(search).toHaveValue("Thread.tsx");

      rerender(view(false, true));
      const name = await screen.findByLabelText("Name");
      await user.type(name, "Nightly check");
      rerender(view(true, true));
      expect(name).not.toBeVisible();
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      rerender(view(false, true));
      expect(screen.getByLabelText("Name")).toBe(name);
      expect(name).toBeVisible();
      expect(name).toHaveValue("Nightly check");
      release();
    },
  );

  it("returns to the same Files view after inspecting Environment from a narrow sheet", async () => {
    const user = userEvent.setup();
    const { width, release } = threadPane();
    width.mockReturnValue(new DOMRect(0, 0, 560, 640));
    const files = dockSurface("files");
    const onCloseTab = vi.fn();
    const onClose = vi.fn();
    const view = (inspect: boolean) => (
      <RightUtilityDock
        {...props({
          activeTabId: "files",
          files: <input aria-label="Find file" />,
          isNarrow: true,
          onClose,
          onCloseTab,
          resolution: { kind: "surface", surface: files },
          tabs: inspect ? [files, environment] : [files],
        })}
      />
    );
    try {
      const { rerender } = render(view(false));
      // The sheet's listener can be back on the document before Escape reaches it.
      onCloseTab.mockImplementation(() => rerender(view(false)));
      const sheet = () => {
        const element = document.getElementById("right-utility-dock");
        if (element === null) throw new Error("The sheet is gone.");
        return element;
      };
      const search = within(sheet()).getByLabelText("Find file");
      await user.type(search, "Thread.tsx");
      rerender(view(true));
      await waitFor(() => expect(sheet()).not.toBeVisible());
      expect(search).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close Environment" })).toHaveFocus();
      await user.keyboard("{Escape}");
      expect(onCloseTab).toHaveBeenCalledWith("environment");
      expect(onClose).not.toHaveBeenCalled();
      await waitFor(() => expect(sheet()).toBeVisible());
      await waitFor(() => expect(sheet().contains(document.activeElement)).toBe(true));
      expect(within(sheet()).getByLabelText("Find file")).toBe(search);
      expect(search).toHaveValue("Thread.tsx");
      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledOnce();
    } finally {
      release();
    }
  });

  it("uses empty tool space first, then stands as one line beside a tool and never covers it", async () => {
    const user = userEvent.setup();
    const { host, width, release } = threadPane();
    width.mockReturnValue(new DOMRect(0, 0, 900, 640));
    const onCloseTab = vi.fn();
    const view = (tools: boolean, inspect: boolean, narrow = false) => (
      <RightUtilityDock
        {...props({
          activeTabId: tools ? "browser" : "environment",
          tabs: [...(tools ? [browser] : []), ...(inspect ? [environment] : [])],
          isNarrow: narrow,
          panel: quietPanel({ asked: true }),
          onCloseTab,
          browser: <input aria-label="Running page" defaultValue="Initial" />,
        })}
      />
    );
    try {
      const { rerender } = render(view(false, true));
      const dock = screen.getByRole("complementary", { name: "Side panel" });
      const inspector = () => screen.getByRole("region", { name: "Environment" });
      expect(dock.contains(inspector())).toBe(true);
      expect(inspector()).toHaveAttribute("data-placement", "tools");
      rerender(view(true, true));
      const line = () => within(host).getByRole("button", { name: "Environment" });
      expect(line()).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      const page = screen.getByLabelText("Running page");
      await user.type(page, " input");
      rerender(view(true, false));
      expect(within(host).queryByRole("button", { name: "Environment" })).toBeNull();
      // Also where the thread has no column to spare: the tool stays in view.
      width.mockReturnValue(new DOMRect(0, 0, 560, 640));
      rerender(view(true, true));
      expect(page).toBeVisible();
      expect(page).toHaveFocus();
      await user.click(line());
      expect(host.contains(inspector())).toBe(true);
      expect(page).toBeVisible();
      await user.click(within(inspector()).getByRole("button", { name: "Close details" }));
      expect(onCloseTab).not.toHaveBeenCalled();
      expect(line()).toHaveFocus();
      expect(screen.queryByRole("region", { name: "Environment" })).toBeNull();
      rerender(view(true, false));
      expect(screen.getByLabelText("Running page")).toBe(page);
      expect(page).toHaveValue("Initial input");
      rerender(view(true, true));
      rerender(view(true, true, true));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(within(inspector()).getByRole("button", { name: "Close Environment" })).toHaveFocus();
      expect(screen.getByLabelText("Running page")).toBe(page);
    } finally {
      release();
    }
  });

  it("reserves exactly the panel's width beside a tool, with the handle on the dock's own edge", () => {
    const release = withCardPlace();
    render(
      <RightUtilityDock
        {...props({
          activeTabId: "browser",
          resolution: { kind: "surface", surface: browser },
          tabs: [environment, browser],
        })}
      />,
    );
    const dock = screen.getByRole("complementary", { name: "Side panel" });
    expect(dock).not.toHaveAttribute("data-dock-card-only");
    const splitter = screen.getByRole("separator", { name: "Resize utility dock" });
    expect(splitter.parentElement).toBe(dock);
    expect(dock.querySelector(".dock-tool-column")).toBeNull();
    // The card stands over the stage, not in the dock's column.
    expect(dock.contains(screen.getByRole("region", { name: "Environment" }))).toBe(false);
    release();
  });
});
