import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { ProjectSidebarSection } from "./ProjectSidebarSection";

const projectA = {
  id: "11111111-1111-4111-8111-111111111111" as ProjectId,
  name: "Storefront",
  pinned: false,
  type: "code",
} as ProjectSummary;
const projectB = {
  id: "22222222-2222-4222-8222-222222222222" as ProjectId,
  name: "Payments",
  pinned: false,
  type: "code",
} as ProjectSummary;

const inA = (
  threadId: string,
  title: string,
  rest: Partial<ThreadNavigationItem> = {},
): ThreadNavigationItem => ({
  projectId: String(projectA.id),
  threadId,
  title,
  updatedAt: "2026-08-14T12:00:00.000Z",
  ...rest,
});

/** Two threads in every group the list can have, so each heading's count is its own. */
const everyGroup: ReadonlyArray<ThreadNavigationItem> = [
  inA("pinned-1", "Keep the plan", { pinned: true }),
  inA("pinned-2", "Keep the notes", { pinned: true }),
  inA("needs-1", "Approve the migration", { activity: "attention" }),
  inA("needs-2", "Pick a region", { activity: "attention" }),
  inA("working-1", "Round the prices", { activity: "working" }),
  inA("working-2", "Update the logos", { activity: "working" }),
  inA("finished-1", "Fix the footer", { unread: true }),
  inA("finished-2", "Trim the images", { unread: true }),
  inA("rest-1", "Draft the changelog"),
  inA("rest-2", "Estimate the rebrand"),
  inA("snoozed-1", "Wait for the vendor", {
    shelf: "snoozed",
    snooze: { until: "2026-09-14T12:00:00.000Z", at: "2026-08-13T12:00:00.000Z" },
  }),
  inA("settled-1", "Ship the banner", {
    shelf: "completed",
    completedAt: "2026-08-13T12:00:00.000Z",
  }),
];

/** Each heading's words, its count, and a thread that stands under it. */
const headings = [
  ["Needs you", 2, "Pick a region"],
  ["Finished", 2, "Trim the images"],
  ["Earlier", 2, "Estimate the rebrand"],
  ["Working", 2, "Update the logos"],
  ["Snoozed", 1, "Wait for the vendor"],
  ["Settled", 1, "Ship the banner"],
] as const;

function sidebar(props: Partial<ComponentProps<typeof ProjectSidebarSection>> = {}) {
  return (
    <ProjectSidebarSection
      activityMode="code"
      archivedProjects={[]}
      availabilityByProject={new Map()}
      now={new Date("2026-08-14T15:00:00.000Z")}
      onArchive={vi.fn()}
      onMove={vi.fn()}
      onProjectOpen={vi.fn()}
      onReorder={vi.fn()}
      onRestore={vi.fn()}
      onSelectThread={vi.fn()}
      projects={[projectA, projectB]}
      statusHeadings
      threads={everyGroup}
      {...props}
    />
  );
}

const heading = (label: string, count: number) =>
  screen.getByRole("button", { name: `${label} ${String(count)}` });
/** Folds or opens every group from the list's menu, which says which of the two it does. */
async function foldAll(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole("button", { name: /^List options/ }));
  await user.click(await screen.findByRole("menuitem", { name: label }, { timeout: 5_000 }));
}
const row = (title: string) => screen.queryByRole("button", { name: new RegExp(title) });

function chooseProjectTree(): void {
  window.localStorage.setItem("octant.sidebar.activity-view.v1.code", "off");
}

/** Keeps a filter on what threads are doing, as the filter menu saves it. */
function filterOn(statuses: ReadonlyArray<string>): void {
  window.localStorage.setItem(
    "octant.thread.checkout.project-view-preferences.v1",
    JSON.stringify({
      filters: {
        lifecycle: "active",
        environmentIds: [],
        showEmptyProjects: true,
        grouping: "project",
        sorting: "recency",
        activity: "all",
        statuses,
      },
    }),
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("folding the groups of the thread list", () => {
  it("lists the states in order, with Working, Snoozed and Settled at the foot, each heading a fold button that names its region", () => {
    render(sidebar());
    const shown = screen
      .getAllByRole("heading", { level: 2 })
      .map((element) => element.textContent)
      .filter((text) => headings.some(([label]) => text?.startsWith(label)));
    expect(shown).toEqual(headings.map(([label, count]) => `${label} ${String(count)}`));
    // The pinned rows lead the list with no heading over them, and nothing folds them.
    expect(screen.queryByRole("heading", { name: /^Pinned/ })).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Pinned" })).getAllByRole("button", {
        name: /, Pinned/,
      }),
    ).toHaveLength(2);
    for (const [label, count] of headings) {
      const button = heading(label, count);
      const region = document.getElementById(button.getAttribute("aria-controls") ?? "");
      expect(region, label).not.toBeNull();
      expect(screen.getByRole("region", { name: label })).toContainElement(region);
    }
  });

  it.each(headings)("folds and opens %s from its heading, which keeps its count", async (...at) => {
    const [label, count, title] = at;
    const user = userEvent.setup();
    render(sidebar());
    const button = heading(label, count);
    const startsFolded = label === "Snoozed" || label === "Settled";
    expect(button).toHaveAttribute("aria-expanded", startsFolded ? "false" : "true");
    if (startsFolded) {
      expect(row(title)).toBeNull();
      await user.click(button);
    }
    expect(row(title)).toBeVisible();

    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAccessibleName(`${label} ${String(count)}`);
    expect(row(title)).toBeNull();
    // Only that group folded.
    for (const [other, otherCount] of headings) {
      if (other === label || other === "Snoozed" || other === "Settled") continue;
      expect(heading(other, otherCount), other).toHaveAttribute("aria-expanded", "true");
    }
  });

  it("marks only the headings of a state with that state's tone, folded or open", async () => {
    const user = userEvent.setup();
    render(sidebar());
    const tone = (label: string, count: number) =>
      heading(label, count).querySelector("[data-tone]")?.getAttribute("data-tone") ?? null;
    const tones = () => headings.map(([label, count]) => [label, tone(label, count)]);
    const open = tones();
    expect(Object.fromEntries(open)).toMatchObject({
      Earlier: null,
      // Its rows carry the moving dot, and nothing but running work is under it.
      Working: null,
      Snoozed: null,
      Settled: null,
    });
    expect(tone("Needs you", 2)).not.toBeNull();
    expect(tone("Finished", 2)).not.toBeNull();
    await foldAll(user, "Collapse all");
    expect(tones()).toEqual(open);
  });

  it("says on a folded Earlier what the threads in it are doing, and nothing while they show", async () => {
    const user = userEvent.setup();
    render(
      sidebar({
        threads: [
          inA("finished-1", "Fix the footer", { unread: true }),
          inA("rest-1", "Draft the changelog", { latestTurnFailed: true }),
        ],
      }),
    );
    expect(screen.queryByRole("img", { name: /Needs you|Working|Failed/ })).toBeNull();
    await user.click(heading("Earlier", 1));
    const earlier = screen.getByRole("button", { name: "Earlier Failed 1" });
    expect(earlier.querySelector(".status-mark")).toHaveAttribute("data-tone", "negative");
    // A state heading already says its state.
    await user.click(heading("Finished", 1));
    expect(heading("Finished", 1)).toHaveAttribute("aria-expanded", "false");
  });

  it("toggles with Enter and Space, folds with Left and unfolds with Right", async () => {
    const user = userEvent.setup();
    render(sidebar());
    const button = heading("Earlier", 2);
    const expanded = () => button.getAttribute("aria-expanded");
    button.focus();
    await user.keyboard("{Enter}");
    expect(expanded()).toBe("false");
    await user.keyboard(" ");
    expect(expanded()).toBe("true");
    await user.keyboard("{ArrowRight}");
    expect(expanded()).toBe("true");
    await user.keyboard("{ArrowLeft}");
    expect(expanded()).toBe("false");
    await user.keyboard("{ArrowLeft}");
    expect(expanded()).toBe("false");
    await user.keyboard("{ArrowRight}");
    expect(expanded()).toBe("true");
    expect(button).toHaveFocus();
  });

  it("moves focus to the heading when the group it was in folds", () => {
    render(sidebar());
    const inside = row("Trim the images");
    act(() => inside?.focus());
    expect(inside).toHaveFocus();
    // A pointer press can leave focus where it was; the fold must not lose it.
    fireEvent.click(heading("Finished", 2));
    expect(heading("Finished", 2)).toHaveFocus();
  });

  it("leaves focus alone when another group folds", () => {
    render(sidebar());
    act(() => row("Trim the images")?.focus());
    fireEvent.click(heading("Earlier", 2));
    expect(row("Trim the images")).toHaveFocus();
  });

  it("does not open a folded group for a thread that moves into it", async () => {
    const user = userEvent.setup();
    const { rerender } = render(sidebar());
    await user.click(heading("Needs you", 2));
    rerender(
      sidebar({
        threads: everyGroup.map((thread) =>
          thread.threadId === "working-1" ? { ...thread, activity: "attention" } : thread,
        ),
      }),
    );
    expect(heading("Needs you", 3)).toHaveAttribute("aria-expanded", "false");
    expect(row("Round the prices")).toBeNull();
  });

  it("collapses every group from the list's tools and says which it will do next", async () => {
    const user = userEvent.setup();
    render(sidebar({ activeThreadId: "rest-1" }));
    await foldAll(user, "Collapse all");
    for (const [label, count] of headings) {
      expect(heading(label, count), label).toHaveAttribute("aria-expanded", "false");
    }
    // The thread the window has open keeps its row.
    expect(row("Draft the changelog")).toBeVisible();
    expect(row("Estimate the rebrand")).toBeNull();

    await foldAll(user, "Expand all");
    for (const [label, count] of headings) {
      expect(heading(label, count), label).toHaveAttribute("aria-expanded", "true");
    }
    await user.click(screen.getByRole("button", { name: /^List options/ }));
    expect(await screen.findByRole("menuitem", { name: "Collapse all" })).toBeVisible();
  });

  it("shows every match of a filter whatever is folded, and puts the folds back when it goes", async () => {
    const user = userEvent.setup();
    const first = render(sidebar({ projectViewsEnabled: true }));
    await user.click(heading("Needs you", 2));
    expect(row("Pick a region")).toBeNull();
    first.unmount();

    filterOn(["attention"]);
    const filtered = render(sidebar({ projectViewsEnabled: true }));
    expect(heading("Needs you", 2)).toHaveAttribute("aria-expanded", "true");
    expect(row("Pick a region")).toBeVisible();
    filtered.unmount();

    window.localStorage.removeItem("octant.thread.checkout.project-view-preferences.v1");
    render(sidebar({ projectViewsEnabled: true }));
    expect(heading("Needs you", 2)).toHaveAttribute("aria-expanded", "false");
  });

  it("opens every heading when the kept folds cannot be read", () => {
    window.localStorage.setItem("octant.sidebar.folds.v1.code.status", "{broken");
    render(sidebar());
    for (const [label, count] of headings.slice(0, 4)) {
      expect(heading(label, count), label).toHaveAttribute("aria-expanded", "true");
    }
    expect(heading("Snoozed", 1)).toHaveAttribute("aria-expanded", "false");
  });

  it("answers an ask to show a group once, so a sidebar hidden and shown again keeps the fold made since", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    const user = userEvent.setup();
    const listRequest = { view: "completed", sequence: 1 } as const;
    const first = render(sidebar({ listRequest }));
    expect(heading("Settled", 1)).toHaveAttribute("aria-expanded", "true");
    await user.click(heading("Settled", 1));
    first.unmount();

    render(sidebar({ listRequest }));
    expect(heading("Settled", 1)).toHaveAttribute("aria-expanded", "false");
  });

  it("draws no caption over a list with nothing pinned or in any state", async () => {
    const user = userEvent.setup();
    render(sidebar({ threads: [inA("rest-1", "Draft the changelog")] }));
    expect(row("Draft the changelog")).toBeVisible();
    expect(screen.queryByRole("heading", { name: /Earlier|Pinned|Working/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^List options/ }));
    await screen.findByRole("group", { name: "Show threads as" }, { timeout: 5_000 });
    expect(screen.queryByRole("menuitem", { name: "Collapse all" })).toBeNull();
  });
});

describe("folding the groups of the Project tree", () => {
  const threads: ReadonlyArray<ThreadNavigationItem> = [
    inA("a-1", "Approve the migration", { activity: "attention" }),
    inA("a-2", "Round the prices", { activity: "working" }),
    inA("a-3", "Fix the footer", { unread: true }),
    { ...inA("b-1", "Reconcile the ledger"), projectId: String(projectB.id) },
    {
      threadId: "loose-1",
      title: "Compare the vendors",
      updatedAt: "2026-08-14T12:00:00.000Z",
    },
    inA("settled-1", "Ship the banner", {
      shelf: "completed",
      completedAt: "2026-08-13T12:00:00.000Z",
    }),
  ];

  beforeEach(chooseProjectTree);

  it("remembers a folded Project and No Project after a restart, whatever the Project is called by then", async () => {
    const user = userEvent.setup();
    const first = render(sidebar({ threads }));
    await user.click(screen.getByRole("button", { name: "Collapse Storefront" }));
    await user.click(screen.getByRole("button", { name: /^Collapse (No Project|Recents)/ }));
    first.unmount();
    window.sessionStorage.clear();

    render(sidebar({ threads, projects: [{ ...projectA, name: "Shop" }, projectB] }));
    expect(screen.getByRole("button", { name: "Expand Shop" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(row("Round the prices")).toBeNull();
    expect(screen.getByRole("button", { name: /^Expand (No Project|Recents)/ })).toBeVisible();
    expect(row("Compare the vendors")).toBeNull();
    expect(row("Reconcile the ledger")).toBeVisible();
  });

  it("still says on a folded Project that a thread in it needs the person, is working or has finished", async () => {
    const user = userEvent.setup();
    render(sidebar({ threads }));
    await user.click(screen.getByRole("button", { name: "Collapse Storefront" }));
    const projectRow = screen
      .getByRole("button", { name: "Expand Storefront" })
      .closest<HTMLElement>(".project-row");
    if (projectRow === null) throw new Error("The Project has no row.");
    expect(projectRow).toHaveTextContent("3");
    const marks = within(projectRow)
      .getAllByRole("img", { name: /^Storefront:/ })
      .map((mark) => mark.getAttribute("aria-label"));
    expect(marks.join(" ")).toMatch(/Needs you/);
    expect(marks.join(" ")).toMatch(/Working/);
    expect(marks.join(" ")).toMatch(/Finished/);
    // Each in its own state's tone, and drawn, not only named.
    expect(
      [...projectRow.querySelectorAll(".project-row__marks .status-mark")].map((mark) => [
        mark.getAttribute("data-tone"),
        mark.querySelector("svg") !== null,
      ]),
    ).toEqual([
      ["held", true],
      ["progress", true],
      ["positive", true],
    ]);
  });

  it("keeps the open thread's row under its folded Project", async () => {
    const user = userEvent.setup();
    render(sidebar({ threads, activeThreadId: "a-2" }));
    await user.click(screen.getByRole("button", { name: "Collapse Storefront" }));
    expect(row("Round the prices")).toBeVisible();
    expect(row("Fix the footer")).toBeNull();
  });

  it("says how many threads a Project and No Project hold, which their rows show", () => {
    render(sidebar({ threads }));
    expect(screen.getByRole("button", { name: "Collapse Storefront" })).toHaveAccessibleDescription(
      "3",
    );
    expect(
      screen.getByRole("button", { name: /^Collapse (No Project|Recents)/ }),
    ).toHaveAccessibleDescription("1");
  });

  it("folds a Project with Left, unfolds it with Right, and takes the focus from the rows it hides", () => {
    render(sidebar({ threads }));
    act(() => row("Fix the footer")?.focus());
    fireEvent.click(screen.getByRole("button", { name: "Collapse Storefront" }));
    const folded = screen.getByRole("button", { name: "Expand Storefront" });
    expect(folded).toHaveFocus();
    fireEvent.keyDown(folded, { key: "ArrowRight" });
    const open = screen.getByRole("button", { name: "Collapse Storefront" });
    fireEvent.keyDown(open, { key: "ArrowLeft" });
    expect(screen.getByRole("button", { name: "Expand Storefront" })).toBeVisible();
  });

  it("collapses and expands the Projects, No Project and the shelves together", async () => {
    const user = userEvent.setup();
    render(sidebar({ threads }));
    await foldAll(user, "Collapse all");
    for (const title of ["Round the prices", "Reconcile the ledger", "Compare the vendors"]) {
      expect(row(title), title).toBeNull();
    }
    await foldAll(user, "Expand all");
    for (const title of [
      "Round the prices",
      "Reconcile the ledger",
      "Compare the vendors",
      "Ship the banner",
    ]) {
      expect(row(title), title).toBeVisible();
    }
  });

  it("keeps a Project folded that was unfolded to show all its threads, when a thread of another kind has been open since", async () => {
    const user = userEvent.setup();
    const expandProjectThreadsRequest = { projectId: projectA.id, sequence: 1 };
    const { rerender } = render(sidebar({ threads, expandProjectThreadsRequest }));
    await user.click(screen.getByRole("button", { name: "Collapse Storefront" }));
    // The window asks this only while a text thread is in front.
    rerender(sidebar({ threads }));
    rerender(sidebar({ threads, expandProjectThreadsRequest }));
    const folded = screen.getByRole("button", { name: "Expand Storefront" });
    expect(folded).toHaveFocus();
  });

  it("keeps the tree's folds apart from the state list's", async () => {
    const user = userEvent.setup();
    const first = render(sidebar({ threads }));
    await user.click(screen.getByRole("button", { name: "Settled 1" }));
    expect(row("Ship the banner")).toBeVisible();
    first.unmount();
    window.localStorage.setItem("octant.sidebar.activity-view.v1.code", "status");
    render(sidebar({ threads }));
    expect(screen.getByRole("button", { name: "Settled 1" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});
