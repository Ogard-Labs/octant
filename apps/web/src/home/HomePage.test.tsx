import { MAX_HOME_CARDS, type HomeCardCustomization } from "@octant/contracts/shell";
import { homeBoardOf } from "@octant/domain/home-board";
import type { HomeWidget } from "@octant/plugin-host/home-widgets";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { PluginHomeWidgetsContext, type PluginHomeWidgets } from "../theme/pluginGrounds";
import {
  activityView,
  boardSources,
  listedThread,
  todayAt,
  turnsReport,
} from "./board/HomeBoard.test-fixtures";
import { HomePage, type HomePageProps } from "./HomePage";

const RECENT_WORK_ONLY: HomeCardCustomization = {
  order: [],
  visibility: [],
  board: [{ id: "recent-work", size: "small" }],
};

/** The page's own header. */
function pageHeader(): HTMLElement {
  const header = screen.getByRole("heading", { level: 1, name: "Home" }).closest("header");
  if (header === null) throw new Error("Home has no header");
  return header;
}

function renderHome(overrides: Partial<HomePageProps> = {}) {
  const onClose = vi.fn();
  render(
    <HomePage
      counts={{ needYou: 0, working: 0 }}
      customization={RECENT_WORK_ONLY}
      onClose={onClose}
      onCustomizationChange={vi.fn()}
      pullRequestsPart={false}
      sources={boardSources()}
      {...overrides}
    />,
  );
  return { onClose };
}

const today = () =>
  new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(
    new Date(),
  );

describe("the Home page", () => {
  it("puts decisions and work before the default summaries and opens New thread without saving a board", async () => {
    const onNewThread = vi.fn();
    const onCustomizationChange = vi.fn();
    renderHome({
      customization: { order: [], visibility: [] },
      onNewThread,
      onCustomizationChange,
      sources: boardSources({
        recentWork: { ...boardSources().recentWork, threads: [listedThread(1)] },
      }),
    });

    expect(boardOrder()).toEqual([
      "needs-you",
      "recent-work",
      "pull-requests",
      "new-issues",
      "usage",
      "today",
      "activity",
    ]);
    expect(screen.queryByText(/threads need you/)).toBeNull();
    expect(screen.queryByText("Nothing is working right now.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
    expect(onCustomizationChange).not.toHaveBeenCalled();
  });

  it("names both disabled sources once on the overview", () => {
    renderHome({
      customization: { order: [], visibility: [] },
      sources: boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          availability: { status: "unavailable", sentence: "GitHub is off." },
        },
      }),
    });
    expect(screen.getByText("GitHub and Linear are off.")).toBeVisible();
    expect(screen.queryByText("GitHub is off.")).toBeNull();
  });

  it("counts the listed work and a single turn beside the activity timeframe without an hourly chart", async () => {
    const onCustomizationChange = vi.fn();
    renderHome({
      customization: { order: [], visibility: [] },
      onCustomizationChange,
      sources: boardSources({
        workingNow: {
          ...boardSources().workingNow,
          threads: [listedThread(1, { activity: "working" })],
        },
        turns: {
          client: {
            diagnostics: async () => turnsReport([{ at: todayAt(9), stopReason: "end-of-turn" }]),
          },
        },
        activity: {
          choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
          read: async () => activityView(),
          onOpenThread: vi.fn(),
        },
      }),
    });
    expect(boardOrder().slice(0, 3)).toEqual(["needs-you", "working-now", "pull-requests"]);
    expect(screen.queryByText("Nothing to continue yet.")).toBeNull();
    expect(await within(tileOf("today")).findByText("Turns")).toBeVisible();
    expect(tileOf("today")).toHaveTextContent(/Turns\s*1/);
    expect(within(tileOf("today")).queryByText("Working now")).toBeNull();
    const working = within(tileOf("working-now")).getByRole("heading", { level: 2 });
    expect(within(working).getByRole("button", { name: /Working now/ })).toHaveTextContent(
      /Working now\s*1/,
    );
    expect(screen.queryByText("See all")).toBeNull();
    expect(within(tileOf("today")).queryByRole("table")).toBeNull();
    // The timeframe is the board's, in the header: as This week's heading it
    // was a menu among headings that open a page.
    expect(within(tileOf("activity")).queryByRole("combobox")).toBeNull();
    const timeframe = within(pageHeader()).getByRole("combobox", {
      name: "Activity timeframe",
    });
    await userEvent.click(timeframe);
    await userEvent.click(await screen.findByRole("option", { name: "Today" }));
    expect(onCustomizationChange).toHaveBeenCalledWith(
      expect.objectContaining({
        activity: expect.objectContaining({ sharedRange: { kind: "today" } }),
      }),
    );
  });

  it("omits the thread totals while the overview loads", () => {
    render(
      <SurfaceLoading
        counts={{ needYou: 0, working: 0 }}
        overview
        placements={homeBoardOf({ order: [], visibility: [] })}
        pullRequests
        timeframe
        variant="board"
      />,
    );
    expect(screen.queryByText(/threads need you/)).toBeNull();
    expect(boardOrder().slice(0, 4)).toEqual([
      "needs-you",
      "working-now",
      "recent-work",
      "pull-requests",
    ]);
  });

  it("titles the page Home with today's date, and says just now once its reads have answered", async () => {
    renderHome();
    const page = screen.getByRole("region", { name: "Home" });
    expect(within(page).getByRole("heading", { level: 1, name: "Home" })).toBeVisible();

    expect(await within(page).findByText(`${today()} · Updated just now`)).toBeVisible();
  });

  it("names no time while a read it waits on has not answered", () => {
    renderHome({
      customization: { ...RECENT_WORK_ONLY, board: [{ id: "pull-requests", size: "wide" }] },
      sources: boardSources({
        pullRequests: {
          ...boardSources().pullRequests,
          load: () => new Promise(() => undefined),
        },
      }),
    });

    expect(screen.getByText(today())).toBeVisible();
    expect(screen.queryByText(/Updated/)).toBeNull();
  });

  it("puts the timeframe and Refresh at the header's end wherever the host reads activity", () => {
    const read = vi.fn(async () => {
      throw new Error("not read in this test");
    });
    renderHome({
      sources: boardSources({
        mode: "chat",
        activity: {
          read,
          choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
          onOpenThread: vi.fn(),
        },
      }),
    });
    const header = pageHeader();
    expect(within(header).getByRole("combobox", { name: "Activity timeframe" })).toBeVisible();
    expect(within(header).getByRole("button", { name: "Refresh Home" })).toBeVisible();
    // The week's figures are a widget on the board now, not a panel under it.
    expect(screen.queryByRole("region", { name: "Activity" })).toBeNull();
  });

  it("offers no timeframe where the host cannot read activity", () => {
    renderHome();
    const header = pageHeader();
    expect(within(header).queryByRole("combobox", { name: "Activity timeframe" })).toBeNull();
    expect(within(header).getByRole("button", { name: "Refresh Home" })).toBeVisible();
  });

  it("holds a place in the loading outline for each control its header draws", () => {
    const actions = (root: ParentNode) =>
      root.querySelector(".surface-header__actions")?.children.length;
    for (const timeframe of [false, true]) {
      const outline = render(
        <SurfaceLoading
          counts={{ needYou: 0, working: 0 }}
          placements={[]}
          pullRequests={false}
          timeframe={timeframe}
          variant="board"
        />,
      );
      const outlined = actions(outline.container);
      outline.unmount();
      const page = render(
        <HomePage
          counts={{ needYou: 0, working: 0 }}
          customization={RECENT_WORK_ONLY}
          onClose={vi.fn()}
          onCustomizationChange={vi.fn()}
          onNewThread={vi.fn()}
          pullRequestsPart={false}
          sources={boardSources(
            timeframe
              ? {
                  activity: {
                    read: vi.fn(async () => {
                      throw new Error("not read in this test");
                    }),
                    choice: { sharedRange: { kind: "this-week" }, source: "github", pins: [] },
                    onOpenThread: vi.fn(),
                  },
                }
              : {},
          )}
        />,
      );
      expect(actions(page.container), `timeframe ${String(timeframe)}`).toBe(outlined);
      page.unmount();
    }
  });

  it("leaves for the workspace by its Back", async () => {
    const user = userEvent.setup();
    const { onClose } = renderHome();
    await user.click(screen.getByRole("button", { name: "Back to workspace" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

const ARRANGED: HomeCardCustomization = {
  order: [],
  visibility: [],
  board: [
    { id: "recent-work", size: "small" },
    { id: "new-issues", size: "small" },
    { id: "activity", size: "wide" },
  ],
};

const ERROR_BUDGET: HomeWidget = {
  id: "plugin:20000000-0000-4000-8000-000000000099:error-budget",
  displayName: "Error budget",
  section: "plugins",
  pluginName: "Errors plugin",
  declaration: {
    glyph: "chart",
    sizes: ["small", "wide"],
    defaultSize: "small",
    read: "recent-threads",
    view: { piece: "list" },
  },
};

/** The widget ids on the board, in reading order. */
function boardOrder(): ReadonlyArray<string | undefined> {
  return [...document.querySelectorAll<HTMLElement>(".home-tile[data-widget]")].map(
    (tile) => tile.dataset.widget,
  );
}

function tileOf(widget: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`.home-tile[data-widget="${widget}"]`);
  if (found === null) throw new Error(`No ${widget} tile on the board.`);
  return found;
}

/** The board the last change stored. */
function storedBoard(onCustomizationChange: ReturnType<typeof vi.fn>) {
  const last = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization | undefined;
  return last?.board;
}

function renderArranging(
  overrides: Partial<HomePageProps> = {},
  plugins: PluginHomeWidgets = { status: "read", widgets: [] },
) {
  const onCustomizationChange = vi.fn();
  render(
    <PluginHomeWidgetsContext.Provider value={plugins}>
      <HomePage
        counts={{ needYou: 0, working: 0 }}
        customization={ARRANGED}
        onClose={vi.fn()}
        onCustomizationChange={onCustomizationChange}
        pullRequestsPart={false}
        sources={boardSources()}
        {...overrides}
      />
    </PluginHomeWidgetsContext.Provider>,
  );
  return { onCustomizationChange, user: userEvent.setup() };
}

async function customize(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Customize Home" }));
}

async function resizeTile(
  user: ReturnType<typeof userEvent.setup>,
  id: string,
  name: string,
  size: string,
) {
  await user.click(
    within(tileOf(id)).getByRole("button", { name: new RegExp(`^Size of ${name}:`) }),
  );
  await user.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${size}`) }));
}

async function openGallery(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Add a widget" }));
  return screen.getByRole("region", { name: "Widgets" });
}

describe("arranging Home", () => {
  it("gives each tile the sizes its widget offers and Remove, groups Add with Done, and leaves by Done", async () => {
    const { user } = renderArranging();
    await customize(user);

    expect(screen.getByRole("heading", { level: 1, name: "Customize Home" })).toBeVisible();
    await user.click(
      within(tileOf("recent-work")).getByRole("button", { name: "Size of Recent work: Small" }),
    );
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual([
      "Small · 1 × 1",
      "Wide · 2 × 1",
      "Large · 2 × 2",
    ]);
    expect(screen.getByRole("menuitemradio", { name: /^Small/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull());
    // This week offers no Small tile: its four figures need two columns.
    await user.click(
      within(tileOf("activity")).getByRole("button", { name: "Size of This week: Wide" }),
    );
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual([
      "Wide · 2 × 1",
      "Large · 2 × 2",
    ]);
    await user.keyboard("{Escape}");
    expect(
      within(tileOf("new-issues")).getByRole("button", { name: "Remove New issues" }),
    ).toBeVisible();
    const add = screen.getByRole("button", { name: "Add a widget" });
    expect(add).toBeVisible();
    add.focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add a widget" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Size of Recent work/ })).toBeNull();
  });

  it("stores each new size, removal and move as the board as it happens", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);

    await resizeTile(user, "recent-work", "Recent work", "Wide");
    expect(tileOf("recent-work")).toHaveAttribute("data-size", "wide");
    expect(within(tileOf("recent-work")).getByRole("status")).toHaveTextContent("Wide · 2 × 1");
    expect(storedBoard(onCustomizationChange)).toEqual([
      { id: "recent-work", size: "wide" },
      { id: "new-issues", size: "small" },
      { id: "activity", size: "wide" },
    ]);

    await user.click(screen.getByRole("button", { name: "Remove New issues" }));
    expect(boardOrder()).toEqual(["recent-work", "activity"]);
    expect(storedBoard(onCustomizationChange)).toEqual([
      { id: "recent-work", size: "wide" },
      { id: "activity", size: "wide" },
    ]);

    await user.click(screen.getByRole("button", { name: "Arrange This week" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move earlier" }));
    expect(boardOrder()).toEqual(["activity", "recent-work"]);
    expect(storedBoard(onCustomizationChange)).toEqual([
      { id: "activity", size: "wide" },
      { id: "recent-work", size: "wide" },
    ]);
  });

  it("moves a tile to the place of the tile it is dropped on", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const dataTransfer = { setData: vi.fn(), getData: () => "", effectAllowed: "", dropEffect: "" };

    fireEvent.dragStart(tileOf("activity"), { dataTransfer });
    fireEvent.dragOver(tileOf("recent-work"), { dataTransfer });
    fireEvent.drop(tileOf("recent-work"), { dataTransfer });

    expect(boardOrder()).toEqual(["activity", "recent-work", "new-issues"]);
    expect(storedBoard(onCustomizationChange)?.map((placement) => placement.id)).toEqual([
      "activity",
      "recent-work",
      "new-issues",
    ]);
  });

  it("brings back Octant's board with Reset, which stores no board of the person's", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);

    await user.click(screen.getByRole("button", { name: "Reset" }));

    expect(onCustomizationChange).toHaveBeenLastCalledWith({ ...ARRANGED, board: null });
    expect(boardOrder()).toEqual(
      homeBoardOf({ ...ARRANGED, board: null }).map((placement) => placement.id),
    );
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("offers no Reset on Octant's own board", async () => {
    const { user } = renderArranging({ customization: { ...ARRANGED, board: null } });
    await customize(user);
    expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("chooses where This week's figures come from in its menu", async () => {
    const choice = { sharedRange: { kind: "this-week" }, source: "github", pins: [] } as const;
    const { onCustomizationChange, user } = renderArranging({
      customization: { ...ARRANGED, activity: choice },
      sources: boardSources({
        activity: {
          read: vi.fn(async () => {
            throw new Error("not read in this test");
          }),
          choice,
          onOpenThread: vi.fn(),
        },
      }),
    });
    await customize(user);

    await user.click(screen.getByRole("button", { name: "Arrange This week" }));
    expect(
      await screen.findByRole("menuitemradio", { name: "Your GitHub account" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Recorded by Octant" }));

    expect(onCustomizationChange).toHaveBeenLastCalledWith({
      ...ARRANGED,
      activity: { ...choice, source: "octant" },
    });
    // Only This week has a source to choose.
    await user.click(screen.getByRole("button", { name: "Arrange Recent work" }));
    expect(await screen.findByRole("menuitem", { name: "Move later" })).toBeVisible();
    expect(screen.queryByRole("menuitemradio")).toBeNull();
  });
});

describe("Home's widget gallery", () => {
  it("adds a widget at the board's end in the size it starts at, and says which are on Home already", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    await resizeTile(user, "recent-work", "Recent work", "Wide");
    const gallery = await openGallery(user);

    expect(within(gallery).getByRole("searchbox", { name: "Search widgets" })).toHaveFocus();
    const octant = within(gallery).getByRole("list", { name: "Octant" });
    const recent = within(octant).getByText("Recent work").closest("li");
    expect(recent).not.toBeNull();
    expect(within(recent as HTMLElement).getByText("On Home")).toBeVisible();
    expect(within(recent as HTMLElement).getByRole("img", { name: "Wide · 2 × 1" })).toBeVisible();

    await user.click(within(octant).getByRole("button", { name: "Add Local servers" }));

    expect(boardOrder()).toEqual(["recent-work", "new-issues", "activity", "running-services"]);
    expect(storedBoard(onCustomizationChange)?.at(-1)).toEqual({
      id: "running-services",
      size: "small",
    });
    const servers = within(octant).getByText("Local servers").closest("li");
    expect(within(servers as HTMLElement).getByText("On Home")).toBeVisible();
  });

  it("lists plugins' widgets with their plugin's name and finds a widget by either name", async () => {
    const { user } = renderArranging({}, { status: "read", widgets: [ERROR_BUDGET] });
    await customize(user);
    const gallery = await openGallery(user);

    const plugins = within(gallery).getByRole("list", { name: "From plugins" });
    expect(within(plugins).getByText("Error budget")).toBeVisible();
    expect(within(plugins).getByText("Errors plugin")).toBeVisible();

    await user.type(within(gallery).getByRole("searchbox", { name: "Search widgets" }), "errors");
    expect(within(gallery).queryByRole("list", { name: "Octant" })).toBeNull();
    expect(within(gallery).getByRole("button", { name: "Add Error budget" })).toBeVisible();

    await user.clear(within(gallery).getByRole("searchbox", { name: "Search widgets" }));
    await user.type(within(gallery).getByRole("searchbox", { name: "Search widgets" }), "zzz");
    expect(within(gallery).getByText("No widgets match.")).toBeVisible();

    // The way back empties the field and leaves focus in it.
    await user.click(within(gallery).getByRole("button", { name: "Clear search" }));
    const search = within(gallery).getByRole("searchbox", { name: "Search widgets" });
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(within(gallery).getByRole("list", { name: "Octant" })).toBeVisible();
  });

  it("refuses another widget once Home holds as many as it can", async () => {
    const full: HomeCardCustomization = {
      ...ARRANGED,
      board: Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
        id: `retired-${String(index)}`,
        size: "small" as const,
      })),
    };
    const { user } = renderArranging({ customization: full });
    await customize(user);
    const gallery = await openGallery(user);

    expect(
      within(gallery).getByText(
        `Home holds ${String(MAX_HOME_CARDS)} widgets. Remove one to add another.`,
      ),
    ).toBeVisible();
    expect(within(gallery).getByRole("button", { name: "Add Local servers" })).toBeDisabled();
  });

  it("closes by Escape from inside and by Done, handing focus back to Add a widget", async () => {
    const { user } = renderArranging();
    await customize(user);
    await openGallery(user);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Widgets" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus();

    await openGallery(user);
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Close widgets" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("region", { name: "Widgets" })).toBeNull();
    expect(screen.getByRole("button", { name: "Customize Home" })).toHaveFocus();
  });

  it("creates a personal widget via Make a widget, shows it in Yours and on Home, and lets the person delete it", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);

    await user.click(within(gallery).getByRole("button", { name: "Make a widget" }));
    const form = within(gallery).getByRole("form", { name: "Make a widget" });

    // Empty title is refused inline.
    await user.click(within(form).getByRole("button", { name: "Create & add" }));
    expect(within(form).getByText("Enter a widget title.")).toBeVisible();

    await user.type(within(form).getByLabelText("Title"), "Active work view");
    await user.click(within(form).getByRole("button", { name: "Wide" }));
    expect(within(form).getByRole("img", { name: "Wide · 2 × 1" })).toBeVisible();
    await user.click(within(form).getByRole("button", { name: "Pin" }));
    await user.click(within(form).getByRole("button", { name: "Create & add" }));

    const yours = within(gallery).getByRole("list", { name: "Yours" });
    expect(within(yours).getByText("Active work view")).toBeVisible();
    expect(within(yours).getByText("On Home")).toBeVisible();

    const saved = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(saved.customWidgets).toHaveLength(1);
    const created = saved.customWidgets?.[0];
    expect(created).toMatchObject({
      kind: "read",
      title: "Active work view",
      icon: "pin",
      read: "working-threads",
      defaultSize: "wide",
    });
    expect(created?.id).toMatch(/^custom:/);
    expect(boardOrder().at(-1)).toBe(created?.id);
    expect(tileOf(created?.id ?? "")).toHaveAttribute("data-size", "wide");
    expect(within(tileOf(created?.id ?? "")).getByText("Active work view")).toBeVisible();

    // Deleting removes it from both Yours and the board.
    await user.click(within(yours).getByRole("button", { name: "Delete Active work view" }));
    expect(within(gallery).queryByText("Active work view")).toBeNull();
    expect(boardOrder()).not.toContain(created?.id);
    const afterDelete = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(afterDelete.customWidgets).toEqual([]);
  });

  it("saves a made widget to Yours without exceeding 32 tiles when the board is full", async () => {
    const full: HomeCardCustomization = {
      ...ARRANGED,
      board: Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
        id: `retired-${String(index)}`,
        size: "small" as const,
      })),
    };
    const { onCustomizationChange, user } = renderArranging({ customization: full });
    await customize(user);
    const gallery = await openGallery(user);

    await user.click(within(gallery).getByRole("button", { name: "Make a widget" }));
    const form = within(gallery).getByRole("form", { name: "Make a widget" });
    await user.type(within(form).getByLabelText("Title"), "Overflow widget");
    await user.click(within(form).getByRole("button", { name: "Create & add" }));

    expect(
      within(gallery).getByText(
        `Saved to Yours. Home holds ${String(MAX_HOME_CARDS)} widgets — remove one to add it.`,
      ),
    ).toBeVisible();
    const yours = within(gallery).getByRole("list", { name: "Yours" });
    expect(within(yours).getByText("Overflow widget")).toBeVisible();
    expect(within(yours).getByRole("button", { name: "Add Overflow widget" })).toBeDisabled();
    const saved = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(saved.board).toHaveLength(MAX_HOME_CARDS);
    expect(saved.customWidgets).toHaveLength(1);
  });
});
