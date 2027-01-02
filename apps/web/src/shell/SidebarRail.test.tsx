import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NavigatorAvatarContext } from "../bots/BotAvatar";
import { railProjectStates, resolveRailPins, savedRailPins, SidebarRail } from "./SidebarRail";

describe("railProjectStates", () => {
  it("gives each Project the state that needs a person most", () => {
    const states = railProjectStates([
      { projectId: "a", state: "asks" },
      { projectId: "a", state: "working" },
      { projectId: "b", state: "working" },
      { projectId: "b", state: "done" },
      { projectId: "c", state: "working" },
      { projectId: "d", state: undefined },
      { state: "asks" },
    ]);
    expect([...states]).toEqual([
      ["a", "asks"],
      ["b", "done"],
      ["c", "working"],
    ]);
  });
});

describe("SidebarRail", () => {
  it("marks a Project whose thread asks and says so beside its name", () => {
    const project = { id: "p1", active: false, onOpen: vi.fn() };
    render(
      <SidebarRail
        destinations={[]}
        onOpenSettings={vi.fn()}
        projects={[
          { ...project, name: "octant", state: "asks" },
          { ...project, id: "p2", name: "guide" },
        ]}
      />,
    );
    const asks = screen.getByRole("button", { name: "octant, a thread asks you" });
    expect(asks.querySelector("[data-state]")).toHaveAttribute("data-state", "asks");
    expect(screen.getByRole("button", { name: "guide" }).querySelector("[data-state]")).toBeNull();
  });

  it("names each icon beside the rail when the pointer rests on it", async () => {
    const user = userEvent.setup();
    render(
      <SidebarRail
        destinations={[{ id: "thread-board", label: "Board", onSelect: vi.fn(), active: false }]}
        onOpenSettings={vi.fn()}
        projects={[{ id: "p1", name: "octant", active: false, onOpen: vi.fn() }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: "Board" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Board");

    await user.hover(screen.getByRole("button", { name: "octant" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("octant");
  });

  it("leaves Home's name out while the list it floats stands where the name would", async () => {
    const user = userEvent.setup();
    const rail = (open: boolean) => (
      <SidebarRail
        destinations={[{ id: "thread-board", label: "Board", onSelect: vi.fn(), active: false }]}
        home={{
          onOpen: vi.fn(),
          active: false,
          peek: { open, onPointerEnter: vi.fn(), onPointerLeave: vi.fn() },
        }}
        onOpenSettings={vi.fn()}
        projects={[]}
      />
    );
    const { rerender } = render(rail(true));

    await user.hover(screen.getByRole("button", { name: "Home" }));
    await user.hover(screen.getByRole("button", { name: "Board" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Board");
    await user.hover(screen.getByRole("button", { name: "Home" }));
    await waitFor(() => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument());

    await user.unhover(screen.getByRole("button", { name: "Home" }));
    rerender(rail(false));
    await user.hover(screen.getByRole("button", { name: "Home" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Home");
  });

  it("anchors Navigator in the lower rail above the account control and reports its activity", async () => {
    const onToggle = vi.fn();
    const quietActivity = { asks: 0, replying: false, failed: false, unread: false };
    const rail = (activity = quietActivity, open = false, avatar: "scout" | null = null) => (
      <NavigatorAvatarContext value={{ avatar, avatarColor: "teal" }}>
        <SidebarRail
          destinations={[]}
          home={{ onOpen: vi.fn(), active: true }}
          navigator={{ onToggle, open, activity }}
          onOpenSettings={vi.fn()}
          placement="beside"
          projects={[]}
        />
      </NavigatorAvatarContext>
    );
    const { rerender } = render(rail());

    const home = screen.getByRole("button", { name: "Home" });
    const quiet = screen.getByRole("button", { name: "Navigator" });
    const settings = screen.getByRole("button", { name: "Settings" });
    // Home leads the rail; Navigator sits in the lower foot above Settings/account.
    expect(home.compareDocumentPosition(quiet) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(quiet.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(quiet.closest(".sidebar-rail__foot")).not.toBeNull();
    expect(quiet.querySelector(".octant-icon-bot-sparkle")).toBeInTheDocument();
    expect(quiet).not.toHaveAttribute("aria-current");
    await userEvent.click(quiet);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(rail({ ...quietActivity, asks: 2, replying: true }, true, "scout"));
    const asking = screen.getByRole("button", { name: "Navigator, 2 waiting for you" });
    await act(() => vi.dynamicImportSettled());
    expect(asking.querySelector('[data-bot-avatar="scout"] path')).toBeInTheDocument();
    expect(asking.querySelector("svg")?.style.color).toContain("--octant-palette-teal");
    // A dot says that it asks; how many is in the name and the tooltip alone.
    expect(asking).toHaveTextContent("");
    expect(asking.querySelector(".bot-status-mark")).toHaveAttribute("data-tone", "accent");
    expect(asking).toHaveAttribute("aria-expanded", "true");
    expect(asking).not.toHaveAttribute("aria-current");
    expect(screen.getAllByRole("button", { current: "page" })).toEqual([home]);

    home.focus();
    await userEvent.tab();
    expect(asking).toHaveFocus();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Navigator, 2 waiting for you");
    rerender(rail({ ...quietActivity, replying: true }));
    expect(screen.getByRole("button", { name: "Navigator, replying" })).toBeInTheDocument();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Navigator, replying");
    rerender(rail({ ...quietActivity, unread: true }));
    expect(screen.getByRole("button", { name: "Navigator, new reply" })).toBeInTheDocument();
  });

  it("draws no mode switch in either sidebar state", () => {
    const rail = (placement: "collapsed" | "beside") => (
      <SidebarRail
        destinations={[]}
        home={{ onOpen: vi.fn(), active: false }}
        onOpenSettings={vi.fn()}
        placement={placement}
        projects={[]}
      />
    );
    const { rerender } = render(rail("beside"));
    for (const placement of ["beside", "collapsed"] as const) {
      rerender(rail(placement));
      expect(screen.queryByRole("group", { name: "Workspace mode" }), placement).toBeNull();
      expect(screen.queryByRole("button", { name: "Code" }), placement).toBeNull();
      expect(screen.getByRole("button", { name: "Home" })).toBeInTheDocument();
    }
  });

  it("leads the rail with Home and keeps one rail in both sidebar states", () => {
    const place = (name: string) => ({
      id: name.toLowerCase(),
      name,
      active: false,
      onOpen: vi.fn(),
    });
    const rail = (placement: "collapsed" | "beside") => (
      <SidebarRail
        destinations={[
          { id: "inbox", label: "Inbox", onSelect: vi.fn(), active: false, count: 3 },
          { id: "todos", label: "Notebook", onSelect: vi.fn(), active: false },
          { id: "thread-board", label: "Board", onSelect: vi.fn(), active: false },
        ]}
        home={{ onOpen: vi.fn(), active: false }}
        more={<button type="button">More</button>}
        navigator={{
          onToggle: vi.fn(),
          open: false,
          activity: { asks: 0, replying: false, failed: false, unread: false },
        }}
        onOpenProjects={vi.fn()}
        onOpenSettings={vi.fn()}
        pinnedProjects={[place("Harbor")]}
        placement={placement}
        projects={[place("Alpha"), place("Beta")]}
      />
    );
    /** What stands in the scrollable rail from the top, with a rule written as a dash. */
    const column = () =>
      [
        ...document.querySelectorAll(".sidebar-rail__scroll :is(button, .sidebar-rail__divider)"),
      ].map((item) =>
        item.tagName === "BUTTON" ? (item.getAttribute("aria-label") ?? item.textContent) : "-",
      );
    const foot = () =>
      [...document.querySelectorAll(".sidebar-rail__foot :is(button, .sidebar-rail__divider)")].map(
        (item) =>
          item.tagName === "BUTTON" ? (item.getAttribute("aria-label") ?? item.textContent) : "-",
      );
    const shared = [
      "Home",
      "Inbox, 3 waiting",
      "Notebook",
      "Board",
      "-",
      "Projects",
      "More",
      "-",
      "Harbor",
    ];

    const { rerender } = render(rail("beside"));
    // New thread and Search are the list's, or the window's while it is hidden.
    expect(column()).toEqual(shared);
    expect(foot()).toEqual(["Navigator", "-", "Settings"]);
    rerender(rail("collapsed"));
    // Hiding the sidebar moves nothing: the other Projects follow. The mode
    // switch is the window's, in its own row.
    expect(column()).toEqual([...shared, "Alpha", "Beta"]);
    expect(foot()).toEqual(["Navigator", "-", "Settings"]);
  });

  it("draws no rule where nothing stands on one side of it", () => {
    render(
      <SidebarRail
        destinations={[]}
        home={{ onOpen: vi.fn(), active: false }}
        onOpenSettings={vi.fn()}
        placement="beside"
        projects={[]}
      />,
    );

    expect(document.querySelector(".sidebar-rail__divider")).toBeNull();
  });

  it("draws a place's count as a neutral badge, with no destination hue", () => {
    render(
      <SidebarRail
        destinations={[{ id: "inbox", label: "Inbox", onSelect: vi.fn(), active: false, count: 3 }]}
        onOpenSettings={vi.fn()}
        projects={[]}
      />,
    );

    const inbox = screen.getByRole("button", { name: "Inbox, 3 waiting" });
    expect(inbox.querySelector(".sidebar-rail__badge")).toHaveTextContent("3");
    expect(document.querySelector("[data-tile]")).toBeNull();
  });

  it("names the number of open to-dos without marking them as new", () => {
    const rail = (count: number) => (
      <SidebarRail
        destinations={[{ id: "todos", label: "Notebook", onSelect: vi.fn(), active: false, count }]}
        onOpenSettings={vi.fn()}
        projects={[]}
      />
    );
    const { rerender } = render(rail(3));

    expect(
      screen
        .getByRole("button", { name: "Notebook, 3 open to-dos" })
        .querySelector(".sidebar-rail__badge"),
    ).toBeNull();
    rerender(rail(1));
    expect(screen.getByRole("button", { name: "Notebook, 1 open to-do" })).toBeVisible();
  });

  it("keeps every destination one drawing at 16, selected or not", () => {
    const props = {
      onOpenSettings: vi.fn(),
      projects: [],
    };
    const glyph = (name: string) => {
      const svg = screen.getByRole("button", { name }).querySelector("svg");
      const box = (side: "width" | "height") =>
        svg?.style[side] ? svg.style[side].replace("px", "") : svg?.getAttribute(side);
      return {
        size: [box("width"), box("height")],
        style: svg?.getAttribute("style") ?? null,
        paths: [...(svg?.querySelectorAll("path") ?? [])].map((path) => path.getAttribute("d")),
      };
    };
    const destinations = (boardActive: boolean) => [
      { id: "thread-board" as const, label: "Board", onSelect: vi.fn(), active: boardActive },
      { id: "pull-requests" as const, label: "Pull requests", onSelect: vi.fn(), active: false },
    ];

    const { rerender } = render(
      <SidebarRail
        {...props}
        destinations={destinations(false)}
        home={{ onOpen: vi.fn(), active: true }}
      />,
    );
    const homeSelected = glyph("Home");
    const boardAtRest = glyph("Board");
    expect(homeSelected.size).toEqual(["16", "16"]);
    expect(homeSelected.style).toBeNull();
    expect(boardAtRest.size).toEqual(["16", "16"]);
    expect(boardAtRest.style).toBeNull();
    expect(glyph("Pull requests").size).toEqual(["16", "16"]);

    rerender(
      <SidebarRail
        {...props}
        destinations={destinations(true)}
        home={{ onOpen: vi.fn(), active: false }}
      />,
    );
    // The face and the strong ink say which place is open; the drawing never moves.
    expect(glyph("Home").paths).toEqual(homeSelected.paths);
    expect(glyph("Board").paths).toEqual(boardAtRest.paths);
    expect(glyph("Board").size).toEqual(["16", "16"]);
  });

  describe("pinned Projects", () => {
    const project = (id: string, name: string, onOpen = vi.fn()) => ({
      id,
      name,
      active: false,
      onOpen,
    });
    const rail = (props: {
      placement?: "collapsed" | "beside";
      projects?: ReadonlyArray<ReturnType<typeof project>>;
      pinned?: ReadonlyArray<ReturnType<typeof project>>;
      onUnpin?: (id: string) => void;
    }) => (
      <SidebarRail
        destinations={[]}
        onOpenSettings={vi.fn()}
        {...(props.onUnpin === undefined ? {} : { onUnpinProject: props.onUnpin })}
        {...(props.placement === undefined ? {} : { placement: props.placement })}
        {...(props.pinned === undefined ? {} : { pinnedProjects: props.pinned })}
        projects={props.projects ?? []}
      />
    );

    it("shows a pinned Project as a tile in both placements and opens it", async () => {
      const user = userEvent.setup();
      const onOpen = vi.fn();
      const pinned = [project("p1", "Harbor", onOpen)];
      const { rerender } = render(rail({ placement: "beside", pinned }));
      const tile = screen.getByRole("button", { name: "Harbor" });
      await user.click(tile);
      expect(onOpen).toHaveBeenCalledOnce();
      expect(tile.querySelector(".project-mark")).not.toBeNull();
      rerender(rail({ placement: "collapsed", pinned }));
      expect(screen.getByRole("button", { name: "Harbor" })).toBeInTheDocument();
    });

    it("marks one place: a Project's page is its tile, or Projects where the rail draws no tile", () => {
      const current = () =>
        [...document.querySelectorAll('[aria-current="page"]')].map((button) =>
          button.getAttribute("aria-label"),
        );
      const page = (active: boolean) => (
        <SidebarRail
          destinations={[]}
          onOpenProjects={vi.fn()}
          onOpenSettings={vi.fn()}
          pinnedProjects={[{ ...project("p1", "Harbor"), active }]}
          placement="beside"
          projects={[]}
          projectsActive
        />
      );
      const { rerender } = render(page(true));
      expect(current()).toEqual(["Harbor"]);
      rerender(page(false));
      expect(current()).toEqual(["Projects"]);
    });

    it("lists the pinned Projects first in the collapsed rail without repeating one", () => {
      render(
        rail({
          projects: [project("a", "Alpha"), project("b", "Beta"), project("c", "Gamma")],
          pinned: [project("c", "Gamma")],
        }),
      );
      const names = screen
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
        .filter((name) => ["Alpha", "Beta", "Gamma"].includes(name ?? ""));
      expect(names).toEqual(["Gamma", "Alpha", "Beta"]);
    });

    it("keeps the rail to six Project tiles so Settings stays in the window", () => {
      const many = Array.from({ length: 10 }, (_, index) => project(`p${index}`, `Pin ${index}`));
      render(rail({ projects: [project("z", "Zed")], pinned: many }));
      expect(screen.getAllByRole("button", { name: /^Pin \d$/ })).toHaveLength(6);
      expect(screen.queryByRole("button", { name: "Zed" })).toBeNull();
      expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
    });

    it("unpins a Project from the tile's context menu", async () => {
      const user = userEvent.setup();
      const onUnpin = vi.fn();
      render(rail({ pinned: [project("p1", "Harbor")], onUnpin }));
      fireEvent.contextMenu(screen.getByRole("button", { name: "Harbor" }));
      await user.click(await screen.findByRole("menuitem", { name: "Unpin from rail" }));
      expect(onUnpin).toHaveBeenCalledWith("p1");
    });

    it("draws nothing for a pin whose Project is gone and drops it on the next save", () => {
      const existing = [project("a", "Alpha")];
      expect(resolveRailPins(["gone", "a"], existing).map((entry) => entry.id)).toEqual(["a"]);
      expect(savedRailPins(["gone", "a"], new Set(["a", "b"]), "b", true)).toEqual(["a", "b"]);
      expect(savedRailPins(["a", "b"], new Set(["a", "b"]), "a", false)).toEqual(["b"]);
    });
  });
});
