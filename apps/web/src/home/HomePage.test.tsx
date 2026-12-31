import {
  MAX_HOME_CARDS,
  type HomeCardCustomization,
  type HomeSections,
} from "@octant/contracts/shell";
import { homeSectionsOf } from "@octant/domain/home-sections";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { homeGreeting } from "./homeCounts";
import {
  activityView,
  homeSources,
  listedThread,
  planUsage,
  pullRequest,
  pullRequestView,
  todayAt,
  turnsReport,
} from "./sections/HomeSectionsView.test-fixtures";
import { threadRestUndoStore } from "../app/threadRestUndoStore";
import { HomePage, type HomePageProps } from "./HomePage";

const UNARRANGED: HomeCardCustomization = { order: [], visibility: [] };

/** The page's title: the greeting for the hour the test runs in. */
const greeting = (name?: string) => homeGreeting(Date.now(), name);

/** The page's own header, by its title. */
function pageHeader(title: string = greeting()): HTMLElement {
  const header = screen.getByRole("heading", { level: 1, name: title }).closest("header");
  if (header === null) throw new Error("Home has no header");
  return header;
}

function homePage(overrides: Partial<HomePageProps> = {}) {
  return (
    <HomePage
      counts={{ needYou: 0, working: 0, finished: 0 }}
      customization={UNARRANGED}
      onCustomizationChange={vi.fn()}
      onNewThread={vi.fn()}
      sources={homeSources()}
      {...overrides}
    />
  );
}

function renderHome(overrides: Partial<HomePageProps> = {}) {
  return render(homePage(overrides));
}

/** The sections drawn, in reading order: the main column, then the side column. */
function sectionOrder(): ReadonlyArray<string | undefined> {
  return [...document.querySelectorAll<HTMLElement>(".home-section[data-widget]")].map(
    (section) => section.dataset.widget,
  );
}

function sectionOf(widget: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`.home-section[data-widget="${widget}"]`);
  if (found === null) throw new Error(`Home draws no ${widget} section.`);
  return found;
}

const WEEK = { sharedRange: { kind: "this-week" }, source: "github", pins: [] } as const;

describe("the Home page", () => {
  it("greets the person by their first name over one sentence of what the window counts", () => {
    renderHome({
      counts: { needYou: 2, working: 1, finished: 0 },
      displayName: "Ada Lovelace",
    });

    const page = screen.getByRole("region", { name: "Home" });
    expect(greeting("Ada Lovelace")).toMatch(/, Ada$/);
    expect(
      within(page).getByRole("heading", { level: 1, name: greeting("Ada Lovelace") }),
    ).toBeVisible();
    expect(
      within(pageHeader(greeting("Ada Lovelace"))).getByText(
        "Two threads need you and one is working.",
      ),
    ).toBeVisible();
  });

  it("is read and not written in: New thread is the way to write, before and after there is work", async () => {
    const user = userEvent.setup();
    const onNewThread = vi.fn();
    const { rerender } = renderHome({ onNewThread });
    await user.click(within(pageHeader()).getByRole("button", { name: "New thread" }));
    expect(onNewThread).toHaveBeenCalledOnce();
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(
      homePage({
        counts: { needYou: 0, working: 1, finished: 0 },
        onNewThread,
        sources: homeSources({
          workingNow: {
            ...homeSources().workingNow,
            threads: [listedThread(1, { activity: "working" })],
          },
        }),
      }),
    );
    expect(sectionOf("working-now")).toBeVisible();
    expect(within(pageHeader()).getByRole("button", { name: "New thread" })).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says once what it will list when nothing waits, works or finished, over the drawn ground", async () => {
    const { container } = renderHome();
    await waitFor(() =>
      expect(within(pageHeader()).getByRole("button", { name: "Refresh Home" })).toHaveAttribute(
        "title",
        "Refresh Home · Updated just now",
      ),
    );
    expect(sectionOrder()).toEqual([]);
    const quiet = container.querySelector<HTMLElement>(".home-columns[data-quiet]");
    expect(within(quiet!).getByText("Nothing new right now")).toBeVisible();
    expect(
      within(quiet!).getByText(
        "Threads that need you, work or finish show here, from every Project.",
      ),
    ).toBeVisible();
    // Nothing is announced at zero, and no step is asked for on an empty day.
    expect(pageHeader()).not.toHaveTextContent(/\b0\b|\bNo threads?\b/);
    expect(container.querySelector(".home-note")).toBeNull();
  });

  it.each([
    { sidebar: "open", listedInSidebar: true },
    { sidebar: "closed", listedInSidebar: false },
  ])("says the same to everyone with the sidebar $sidebar", async ({ listedInSidebar }) => {
    renderHome({
      sources: homeSources({
        recentWork: { ...homeSources().recentWork, listedInSidebar },
      }),
    });
    expect(await screen.findByText("Nothing new right now")).toBeVisible();
    expect(screen.queryByText("Nothing here yet")).toBeNull();
  });

  it("puts what works first, then the day's and week's numbers and the limits beside it, in their period", async () => {
    const onCustomizationChange = vi.fn();
    const plan = planUsage([{ name: "Claude", windows: { five_hour: 0.6 } }]);
    render(
      <PlanUsageProvider client={plan.client} instances={plan.instances}>
        {homePage({
          counts: { needYou: 0, working: 1, finished: 0 },
          onCustomizationChange,
          sources: homeSources({
            workingNow: {
              ...homeSources().workingNow,
              threads: [listedThread(1, { activity: "working" })],
            },
            turns: {
              client: {
                diagnostics: async () =>
                  turnsReport([{ at: todayAt(9), stopReason: "end-of-turn" }]),
              },
            },
            activity: { choice: WEEK, read: async () => activityView(), onOpenThread: vi.fn() },
          }),
        })}
      </PlanUsageProvider>,
    );

    expect(await within(sectionOf("working-now")).findByText("Task 1")).toBeVisible();
    await waitFor(() => expect(sectionOrder()).toEqual(["working-now", "usage", "activity"]));
    await waitFor(() => expect(sectionOf("activity")).toHaveTextContent("1 turn today"));

    // The strip's period is chosen at its heading, beside the counts it is of.
    expect(within(pageHeader()).queryByRole("combobox")).toBeNull();
    await userEvent.click(
      within(sectionOf("activity")).getByRole("combobox", { name: "Activity timeframe" }),
    );
    await userEvent.click(await screen.findByRole("option", { name: "Today" }));
    expect(onCustomizationChange).toHaveBeenCalledWith(
      expect.objectContaining({
        activity: expect.objectContaining({ sharedRange: { kind: "today" } }),
      }),
    );
  });

  it("names no time while a read it waits on has not answered", () => {
    renderHome({
      sources: homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: () => new Promise(() => undefined),
        },
      }),
    });

    expect(
      within(pageHeader()).getByText(/^(Nothing needs you right now\.|One |Two )/),
    ).toBeVisible();
    expect(screen.queryByText(/Updated/)).toBeNull();
  });

  it("reads everything again on Refresh, the board with the rest", async () => {
    const load = vi.fn(homeSources().pullRequests.load);
    const reread = vi.fn();
    renderHome({
      sources: homeSources({
        pullRequests: { ...homeSources().pullRequests, load },
        board: { status: "ready", entries: [], reread, onOpenEntry: vi.fn() },
      }),
    });
    await waitFor(() => expect(load).toHaveBeenCalledOnce());
    await userEvent.click(within(pageHeader()).getByRole("button", { name: "Refresh Home" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(reread).toHaveBeenCalledOnce();
  });

  it("says once in its head that a refresh failed, beside the age of the rows it kept", async () => {
    // The first answer came five minutes ago by the clock the header counts on.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 5.5 * 60_000);
    try {
      const load = vi
        .fn(homeSources().pullRequests.load)
        .mockResolvedValueOnce(pullRequestView([pullRequest(1)]))
        .mockRejectedValueOnce(new Error("offline"));
      renderHome({
        sources: homeSources({ pullRequests: { ...homeSources().pullRequests, load } }),
      });
      const said = () => within(pageHeader()).getByRole("status");
      const refresh = () => within(pageHeader()).getByRole("button", { name: "Refresh Home" });
      await waitFor(() =>
        expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated 5m ago"),
      );

      clock.mockRestore();
      await userEvent.click(refresh());
      await waitFor(() => expect(said()).toHaveTextContent(/^Couldn't refresh · Updated 5m ago$/));
      expect(sectionOf("pull-requests")).toHaveTextContent("Pull request 1");
      expect(sectionOf("pull-requests")).not.toHaveTextContent(/could not/i);

      load.mockResolvedValue(pullRequestView([pullRequest(1), pullRequest(2)]));
      await userEvent.click(refresh());
      await waitFor(() => expect(said()).toBeEmptyDOMElement());
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated just now");
      expect(sectionOf("pull-requests")).toHaveTextContent("Pull request 2");
    } finally {
      clock.mockRestore();
    }
  });

  it("says it too when the host's board stops answering under rows it filled in", async () => {
    const finished = homeSources({
      finished: { ...homeSources().finished, threads: [listedThread(1)] },
    });
    const home = (status: "ready" | "failed") =>
      homePage({ sources: { ...finished, board: { ...finished.board, status } } });
    const { rerender } = render(home("ready"));
    const said = () => within(pageHeader()).getByRole("status");
    const refresh = () => within(pageHeader()).getByRole("button", { name: "Refresh Home" });
    await waitFor(() =>
      expect(refresh()).toHaveAttribute("title", "Refresh Home · Updated just now"),
    );
    expect(said()).toBeEmptyDOMElement();

    rerender(home("failed"));
    await waitFor(() => expect(said()).toHaveTextContent(/^Couldn't refresh/));
    expect(sectionOf("finished")).toHaveTextContent("Task 1");

    rerender(home("ready"));
    await waitFor(() => expect(said()).toBeEmptyDOMElement());
  });

  it("leaves a read that never answered to its own section", async () => {
    renderHome({
      sources: homeSources({
        pullRequests: {
          ...homeSources().pullRequests,
          load: () => Promise.reject(new Error("offline")),
        },
      }),
    });
    expect(await screen.findByText(/could not read/i)).toBeVisible();
    expect(within(pageHeader()).getByRole("status")).not.toHaveTextContent("Couldn't refresh");
  });

  it("holds the outline's head for the one that opens: the greeting and the same sentence", () => {
    const counts = { needYou: 1, working: 0, finished: 0 };
    const outline = render(
      <SurfaceLoading
        counts={counts}
        displayName="Ada Lovelace"
        requests={1}
        sections={[{ id: "needs-you", rows: 1 }]}
        variant="home"
      />,
    );
    const head = (root: HTMLElement) => ({
      title: root.querySelector(".oct-page-title")?.textContent,
      detail: root.querySelector(".surface-header__detail")?.textContent,
    });
    const outlined = head(outline.container);
    outline.unmount();
    const page = renderHome({ counts, displayName: "Ada Lovelace" });
    expect(outlined.title).toBe(greeting("Ada Lovelace"));
    expect(outlined.detail).toBe("One thread needs you.");
    expect(head(page.container)).toEqual(outlined);
  });

  it("draws no Back, since the rail opens it", () => {
    renderHome();
    expect(within(pageHeader()).queryByRole("button", { name: /^Back/ })).toBeNull();
  });
});

const ARRANGED: HomeCardCustomization = {
  order: [],
  visibility: [],
  sections: [
    { id: "recent-work", column: "main" },
    { id: "new-issues", column: "main" },
    { id: "activity", column: "side" },
  ],
};

const FULL: HomeSections = Array.from({ length: MAX_HOME_CARDS }, (_, index) => ({
  id: `retired-${String(index)}`,
  column: "main" as const,
}));

/** The sections the last change stored. */
function storedSections(onCustomizationChange: ReturnType<typeof vi.fn>) {
  const last = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization | undefined;
  return last?.sections;
}

function renderArranging(overrides: Partial<HomePageProps> = {}) {
  const onCustomizationChange = vi.fn();
  render(homePage({ customization: ARRANGED, onCustomizationChange, ...overrides }));
  return { onCustomizationChange, user: userEvent.setup() };
}

async function customize(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Customize Home" }));
}

async function moveSection(user: ReturnType<typeof userEvent.setup>, name: string, move: string) {
  await user.click(screen.getByRole("button", { name: `Arrange ${name}` }));
  await user.click(await screen.findByRole("menuitem", { name: move }));
}

async function openGallery(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.click(screen.getByRole("button", { name: "Add a widget" }));
  return screen.findByRole("dialog", { name: "Widgets" });
}

describe("arranging Home", () => {
  it("arranges the same page, with every section standing, and leaves by Done", async () => {
    const { user } = renderArranging();
    expect(sectionOrder()).toEqual([]);
    await customize(user);

    expect(screen.getByRole("heading", { level: 1, name: "Customize Home" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
    expect(sectionOrder()).toEqual(["recent-work", "new-issues", "activity"]);
    for (const name of ["Recent work", "New issues"]) {
      expect(screen.getByRole("button", { name: `Arrange ${name}` })).toBeVisible();
      const hide = screen.getByRole("button", { name: `Hide ${name}` });
      // The section is shown, so its eye is open; a crossed-out one says hidden.
      expect(hide.querySelector(".octant-icon-eye")).not.toBeNull();
    }

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("heading", { level: 1, name: greeting() })).toBeVisible();
    expect(screen.getByRole("button", { name: "Customize Home" })).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Add a widget" })).toBeNull();
    expect(sectionOrder()).toEqual([]);
  });

  it("stores each move and each hidden section as it happens", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);

    await moveSection(user, "New issues", "Move up");
    expect(sectionOrder()).toEqual(["new-issues", "recent-work", "activity"]);
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "new-issues", column: "main" },
      { id: "recent-work", column: "main" },
      { id: "activity", column: "side" },
    ]);

    await moveSection(user, "New issues", "Move to the side column");
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "recent-work", column: "main" },
      { id: "activity", column: "side" },
      { id: "new-issues", column: "side" },
    ]);
    // Focus goes with the section, so the next move starts from it.
    expect(screen.getByRole("button", { name: "Arrange New issues" })).toHaveFocus();
    await moveSection(user, "New issues", "Move to the main column");
    expect(sectionOrder()).toEqual(["recent-work", "new-issues", "activity"]);

    await user.click(screen.getByRole("button", { name: "Hide Recent work" }));
    expect(sectionOrder()).toEqual(["new-issues", "activity"]);
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "new-issues", column: "main" },
      { id: "activity", column: "side" },
    ]);
    expect(screen.getByRole("button", { name: "Arrange New issues" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Hide New issues" }));
    expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus();
  });

  it("offers only the moves a section can make", async () => {
    const { user } = renderArranging();
    await customize(user);
    await user.click(screen.getByRole("button", { name: "Arrange Recent work" }));
    expect(await screen.findByRole("menuitem", { name: "Move up" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "Move down" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("moves a section to the place of the one it is dropped on, in either column, or to a column's end", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const dataTransfer = { setData: vi.fn(), getData: () => "", effectAllowed: "", dropEffect: "" };
    const drag = (from: string, onto: HTMLElement) => {
      fireEvent.dragStart(sectionOf(from), { dataTransfer });
      fireEvent.dragOver(onto, { dataTransfer });
      fireEvent.drop(onto, { dataTransfer });
    };

    drag("activity", sectionOf("recent-work"));
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "activity", column: "main" },
      { id: "recent-work", column: "main" },
      { id: "new-issues", column: "main" },
    ]);

    const emptySide = screen.getByText("The side column is empty. Move a section here.");
    drag("recent-work", emptySide);
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "activity", column: "main" },
      { id: "new-issues", column: "main" },
      { id: "recent-work", column: "side" },
    ]);
  });

  it("brings back Octant's own order with Reset, which stores no order of the person's", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);

    await user.click(screen.getByRole("button", { name: "Reset" }));

    const reset = { ...ARRANGED, board: null, sections: null };
    expect(onCustomizationChange).toHaveBeenLastCalledWith(reset);
    expect(sectionOrder()).toEqual(homeSectionsOf(reset).map(({ id }) => id));
    // The button leaves with the order it undid, and must not take the focus with it.
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();

    const undo = threadRestUndoStore.current();
    expect(undo?.title).toBe("Home reset");
    act(() => undo?.undo());
    expect(onCustomizationChange).toHaveBeenLastCalledWith(ARRANGED);
    expect(sectionOrder()).toEqual(ARRANGED.sections?.map(({ id }) => id));
  });

  it("opens a grip's menu on the release, so a press that drags moves the section", async () => {
    const { user } = renderArranging();
    await customize(user);
    const grip = screen.getAllByRole("button", { name: /^Arrange / })[0] as HTMLElement;

    await user.pointer({ keys: "[MouseLeft>]", target: grip });
    expect(screen.queryByRole("menu")).toBeNull();
    await user.pointer({ keys: "[/MouseLeft]", target: grip });
    expect(await screen.findByRole("menuitem", { name: "Move down" })).toBeVisible();
  });

  it("offers no Reset on Octant's own order", async () => {
    const { user } = renderArranging({ customization: UNARRANGED });
    await customize(user);
    expect(screen.getByRole("button", { name: "Done" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reset" })).toBeNull();
  });

  it("opens a board from before Home had sections with everything the person had on it", async () => {
    const { onCustomizationChange, user } = renderArranging({
      customization: {
        ...UNARRANGED,
        board: [
          { id: "pull-requests", size: "wide" },
          { id: "today", size: "small" },
          { id: "working-now", size: "large" },
          { id: "automations", size: "small" },
        ],
      },
    });
    await customize(user);
    expect(sectionOrder()).toEqual([
      "working-now",
      "finished",
      "automations",
      "pull-requests",
      "activity",
    ]);
    // Looking at it stores nothing; the first change does.
    expect(onCustomizationChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Hide Automations" }));
    expect(storedSections(onCustomizationChange)?.map(({ id }) => id)).toEqual([
      "working-now",
      "finished",
      "pull-requests",
      "activity",
    ]);
  });

  it("lets a person remove historical plugin placements without offering to reinstall them", async () => {
    const gonePlugin = "plugin:20000000-0000-4000-8000-00000000dead:burn-down";
    const { onCustomizationChange, user } = renderArranging({
      customization: {
        ...UNARRANGED,
        sections: [
          { id: gonePlugin, column: "main" },
          { id: "retired-widget", column: "main" },
        ],
      },
    });
    // Home itself draws none of them.
    expect(sectionOrder()).toEqual([]);
    await customize(user);

    const gone = sectionOf(gonePlugin);
    expect(
      within(gone).getByRole("heading", { name: "A widget that is no longer installed" }),
    ).toBeVisible();
    expect(gone).toHaveTextContent("This widget is no longer part of Octant.");
    expect(sectionOf("retired-widget")).toHaveTextContent(
      "This widget is no longer part of Octant.",
    );
    // No id reaches the page, in its words or in a control's name.
    const page = screen.getByRole("region", { name: "Home" });
    expect(page).not.toHaveTextContent(/plugin:|retired-widget/);
    for (const control of within(page).getAllByRole("button")) {
      expect(control).not.toHaveAccessibleName(/plugin:|retired-widget/);
    }

    await user.click(within(gone).getByRole("button", { name: "Remove this widget" }));
    expect(storedSections(onCustomizationChange)).toEqual([
      { id: "retired-widget", column: "main" },
    ]);
  });

  it("chooses where the activity counts come from in their section's menu", async () => {
    const { onCustomizationChange, user } = renderArranging({
      customization: { ...ARRANGED, activity: WEEK },
      sources: homeSources({
        activity: {
          read: vi.fn(async () => {
            throw new Error("not read in this test");
          }),
          choice: WEEK,
          onOpenThread: vi.fn(),
        },
      }),
    });
    await customize(user);

    await user.click(screen.getByRole("button", { name: "Arrange Today and this week" }));
    expect(
      await screen.findByRole("menuitemradio", { name: "Your GitHub account" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("menuitemradio", { name: "Recorded by Octant" }));

    expect(onCustomizationChange).toHaveBeenLastCalledWith({
      ...ARRANGED,
      activity: { ...WEEK, source: "octant" },
    });
    // Only the activity counts have a source to choose.
    await user.click(screen.getByRole("button", { name: "Arrange Recent work" }));
    expect(await screen.findByRole("menuitem", { name: "Move down" })).toBeVisible();
    expect(screen.queryByRole("menuitemradio")).toBeNull();
  });
});

describe("Home's widget gallery", () => {
  it("puts what is not on Home first, says what each shows, and adds one at its column's end", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);

    await waitFor(() =>
      expect(within(gallery).getByRole("searchbox", { name: "Search widgets" })).toHaveFocus(),
    );
    const octant = within(gallery).getByRole("list", { name: "Octant" });
    const rows = within(octant).getAllByRole("listitem");
    const onHome = rows.map((row) => within(row).queryByText("On Home") !== null);
    expect(onHome.filter(Boolean)).toHaveLength(3);
    expect(onHome.slice(0, -3)).not.toContain(true);
    for (const row of rows) {
      expect(row.querySelector(".home-gallery__summary")?.textContent).not.toBe("");
    }

    const local = within(octant).getByRole("button", { name: "Add Local servers" });
    const next = local.closest("li")?.nextElementSibling;
    await user.click(local);
    // Its Add is gone, and focus stands on the one that took its place.
    expect(next?.querySelector("button")).toHaveFocus();
    expect(sectionOrder()).toEqual(["recent-work", "new-issues", "running-services", "activity"]);
    expect(storedSections(onCustomizationChange)?.at(2)).toEqual({
      id: "running-services",
      column: "main",
    });
    const servers = within(octant).getByText("Local servers").closest("li");
    expect(within(servers as HTMLElement).getByText("On Home")).toBeVisible();

    // Numbers stand beside the work.
    await user.click(within(octant).getByRole("button", { name: "Add Plan limits" }));
    expect(storedSections(onCustomizationChange)?.at(-1)).toEqual({ id: "usage", column: "side" });
  });

  it("searches built-in widgets without a plugin gallery", async () => {
    const { user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);
    expect(within(gallery).queryByText("From plugins")).toBeNull();

    await user.type(within(gallery).getByRole("searchbox", { name: "Search widgets" }), "servers");
    expect(within(gallery).getByRole("button", { name: "Add Local servers" })).toBeVisible();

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
    const { user } = renderArranging({ customization: { ...ARRANGED, sections: FULL } });
    await customize(user);
    const gallery = await openGallery(user);

    expect(
      within(gallery).getByText(
        `Home holds ${String(MAX_HOME_CARDS)} widgets. Hide one to add another.`,
      ),
    ).toBeVisible();
    expect(within(gallery).getByRole("button", { name: "Add Local servers" })).toBeDisabled();
  });

  it("closes by Escape and by its Close, handing focus back to Add a widget", async () => {
    const { user } = renderArranging();
    await customize(user);
    await openGallery(user);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus());

    const gallery = await openGallery(user);
    await user.click(within(gallery).getByRole("button", { name: /^Close/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a widget" })).toHaveFocus());
    // The page is still being arranged until Done.
    expect(screen.getByRole("heading", { level: 1, name: "Customize Home" })).toBeVisible();
  });

  it("creates a personal widget, shows it in Yours and on Home, and lets the person delete it", async () => {
    const { onCustomizationChange, user } = renderArranging();
    await customize(user);
    const gallery = await openGallery(user);

    await user.click(within(gallery).getByRole("button", { name: "Make a widget" }));
    const form = within(gallery).getByRole("form", { name: "Make a widget" });

    // Empty title is refused inline.
    await user.click(within(form).getByRole("button", { name: "Create & add" }));
    expect(within(form).getByText("Enter a widget title.")).toBeVisible();

    await user.type(within(form).getByLabelText("Title"), "Active work view");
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
      icon: "running",
      read: "working-threads",
    });
    expect(created?.id).toMatch(/^custom:/);
    expect(saved.sections?.at(2)).toEqual({ id: created?.id, column: "main" });
    expect(within(sectionOf(created?.id ?? "")).getByText("Active work view")).toBeVisible();

    // Deleting removes it from both Yours and Home.
    await user.click(within(yours).getByRole("button", { name: "Delete Active work view" }));
    expect(within(gallery).queryByText("Active work view")).toBeNull();
    expect(sectionOrder()).not.toContain(created?.id);
    const afterDelete = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(afterDelete.customWidgets).toEqual([]);
    expect(afterDelete.sections).toEqual(ARRANGED.sections);
  });

  it("saves a made widget to Yours and leaves a full Home as it is", async () => {
    const { onCustomizationChange, user } = renderArranging({
      customization: { ...ARRANGED, sections: FULL },
    });
    await customize(user);
    const gallery = await openGallery(user);

    await user.click(within(gallery).getByRole("button", { name: "Make a widget" }));
    const form = within(gallery).getByRole("form", { name: "Make a widget" });
    await user.type(within(form).getByLabelText("Title"), "Overflow widget");
    await user.click(within(form).getByRole("button", { name: "Create & add" }));

    expect(
      within(gallery).getByText(
        `Saved to Yours. Home holds ${String(MAX_HOME_CARDS)} widgets, so hide one to add it.`,
      ),
    ).toBeVisible();
    const yours = within(gallery).getByRole("list", { name: "Yours" });
    expect(within(yours).getByText("Overflow widget")).toBeVisible();
    expect(within(yours).getByRole("button", { name: "Add Overflow widget" })).toBeDisabled();
    const saved = onCustomizationChange.mock.lastCall?.[0] as HomeCardCustomization;
    expect(saved.sections).toHaveLength(MAX_HOME_CARDS);
    expect(saved.customWidgets).toHaveLength(1);
  });
});
