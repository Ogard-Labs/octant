import type { ArtifactLibraryListing } from "@octant/contracts/artifact-library";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ArtifactLibraryView } from "./ArtifactLibraryView";
import { INITIAL_ARTIFACT_FILTERS, type ArtifactLibraryFilters } from "./useArtifactLibrary";

const listing = {
  kind: "artifact-library-listing",
  entries: [
    {
      canvasId: "10000000-0000-4000-8000-00000000000a",
      projectId: "20000000-0000-4000-8000-000000000001",
      projectName: "Storefront",
      mode: "work",
      kind: "chart",
      title: "Launch plan",
      versionCount: 3,
      currentVersionId: "30000000-0000-4000-8000-000000000001",
      currentSequence: 3,
      updatedAt: "2026-08-18T06:00:00.000Z",
      shared: true,
      tags: ["Launch"],
      preview: { format: "svg", markup: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    },
    {
      canvasId: "10000000-0000-4000-8000-00000000000b",
      projectId: "20000000-0000-4000-8000-000000000002",
      projectName: "Octant",
      mode: "code",
      kind: "diagram",
      title: "Schema map",
      versionCount: 1,
      currentVersionId: "30000000-0000-4000-8000-000000000002",
      currentSequence: 1,
      updatedAt: "2026-08-15T09:00:00.000Z",
      shared: false,
    },
  ],
  projects: [
    {
      projectId: "20000000-0000-4000-8000-000000000002",
      name: "Octant",
      mode: "code",
      artifactCount: 1,
    },
    {
      projectId: "20000000-0000-4000-8000-000000000001",
      name: "Storefront",
      mode: "work",
      artifactCount: 1,
    },
  ],
  tags: [{ name: "Launch", artifactCount: 1 }],
  matchCount: 2,
  truncated: false,
  generatedAt: "2026-08-18T09:00:00.000Z",
} as unknown as ArtifactLibraryListing;

function view(overrides: Partial<Parameters<typeof ArtifactLibraryView>[0]> = {}) {
  const onFiltersChange = vi.fn();
  const onOpen = vi.fn();
  const onViewChange = vi.fn();
  render(
    <ArtifactLibraryView
      busy={false}
      filters={INITIAL_ARTIFACT_FILTERS}
      listing={listing}
      observedAt="2026-08-18T09:00:00.000Z"
      view="gallery"
      onFiltersChange={onFiltersChange}
      onOpen={onOpen}
      onViewChange={onViewChange}
      {...overrides}
    />,
  );
  return { onFiltersChange, onOpen, onViewChange };
}

describe("the artifact gallery", () => {
  it("opens grouped by Project, with the flat All one click away", () => {
    expect(INITIAL_ARTIFACT_FILTERS.tab).toBe("by-project");
    view();

    expect(screen.getByRole("region", { name: "Storefront" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Octant" })).toBeInTheDocument();
  });

  it("shows every artifact with its Project, kind, share state, and when it was edited", () => {
    view({ filters: { tab: "all", query: "" } });

    const card = screen.getByRole("button", { name: /^Launch plan/ });
    expect(within(card).getByText("Storefront").parentElement).toHaveTextContent(
      "Storefront · Chart · Edited 3h ago",
    );
    expect(within(card).getByText("3h ago")).toHaveAttribute("title");
    // Shared is said as soon as anybody else can open it; until then nothing is.
    expect(within(card).getByText("Shared")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Schema map/ })).not.toHaveTextContent(
      /shared|private/i,
    );
  });

  it("leaves the Project off the tiles and rows under the Project's own heading", async () => {
    view();
    const group = screen.getByRole("region", { name: "Storefront" });
    expect(within(group).getByRole("button", { name: /^Launch plan/ })).not.toHaveTextContent(
      "Storefront",
    );
  });

  it("draws the host's preview rather than deriving a second one", () => {
    view({ filters: { tab: "all", query: "" } });

    expect(document.querySelector(".artifact-preview svg")).not.toBeNull();
    // An artifact the host could not draw shows its kind drawn instead of a
    // broken picture, and says the kind in words.
    const undrawn = screen.getByRole("button", { name: /^Schema map/ });
    expect(undrawn.querySelector(".artifact-card__picture > svg.miniature")).not.toBeNull();
    expect(undrawn).toHaveTextContent("· Diagram");
  });

  it("asks the host for the arrangement the user picked rather than filtering what it has", async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = view();

    // Show rides in the Filter menu: a row of tabs of its own put the table a
    // row lower than on Agents and Automations.
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(
      within(await screen.findByRole("group", { name: "Show" })).getByRole("menuitemradio", {
        name: "Shared",
      }),
    );

    expect(onFiltersChange).toHaveBeenCalledWith({ tab: "shared", query: "" });
  });

  it("sends every filter from one Filter menu, and clears one by removing it", async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = view({
      filters: { tab: "all", query: "", kind: "chart" } as ArtifactLibraryFilters,
    });

    await user.click(screen.getByRole("button", { name: "Filter, 1 active" }));
    await user.click(
      within(await screen.findByRole("group", { name: "Threads" })).getByRole("menuitemradio", {
        name: "General threads",
      }),
    );
    expect(onFiltersChange).toHaveBeenCalledWith({
      tab: "all",
      query: "",
      kind: "chart",
      mode: "code",
    });

    await user.click(screen.getByRole("menuitemradio", { name: "Any kind" }));
    // Cleared, not set to undefined: the query the host decodes has no room for
    // a field that is explicitly absent.
    expect(onFiltersChange).toHaveBeenLastCalledWith({ tab: "all", query: "" });
  });

  it("counts the active filters on the Filter button and resets them all, keeping search and tab", async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = view({
      filters: {
        tab: "all",
        query: "plan",
        kind: "chart",
        mode: "code",
      } as ArtifactLibraryFilters,
    });

    expect(screen.getByRole("button", { name: "Filter, 2 active" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Filter, 2 active" }));
    await user.click(await screen.findByRole("menuitem", { name: "Reset filters" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ tab: "all", query: "plan" });
  });

  it("filters by the person's tags and clears the choice the same way", async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = view({ filters: { tab: "all", query: "" } });

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Launch (1)" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      tab: "all",
      query: "",
      tag: "Launch",
    });
  });

  it("offers each Project with how many artifacts it holds", async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole("button", { name: "Filter" }));
    expect(
      await screen.findByRole("menuitemradio", { name: "Storefront (1)" }),
    ).toBeInTheDocument();
  });

  it("groups by Project only on the tab that asks for it", () => {
    view();

    expect(screen.getByRole("region", { name: "Storefront" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Octant" })).toBeInTheDocument();
  });

  it("leaves the flat All tab flat", () => {
    view({ filters: { tab: "all", query: "" } });

    expect(screen.queryByRole("region", { name: "Storefront" })).not.toBeInTheDocument();
  });

  it("groups by tag, and gathers what carries none at the end", () => {
    view({ filters: { tab: "by-tag", query: "" } });

    const launch = screen.getByRole("region", { name: "Launch" });
    expect(within(launch).getByRole("button", { name: /^Launch plan/ })).toBeInTheDocument();
    const none = screen.getByRole("region", { name: "No tags" });
    expect(within(none).getByRole("button", { name: /^Schema map/ })).toBeInTheDocument();
  });

  it("names no Project for a Canvas a text thread owns, and files it under No Project", () => {
    const threadOwned = {
      ...listing,
      entries: [
        {
          canvasId: "10000000-0000-4000-8000-00000000000e",
          mode: "chat",
          kind: "document",
          title: "Trip notes",
          versionCount: 1,
          currentVersionId: "30000000-0000-4000-8000-00000000000e",
          currentSequence: 1,
          updatedAt: "2026-08-18T08:00:00.000Z",
          shared: false,
        },
      ],
      matchCount: 1,
    } as unknown as ArtifactLibraryListing;
    view({ listing: threadOwned });

    const group = screen.getByRole("region", { name: "No Project" });
    expect(within(group).getByRole("button", { name: /^Trip notes/ })).toHaveTextContent(
      "Document · Edited 1h ago",
    );
  });

  it("opens the artifact the user picked", async () => {
    const user = userEvent.setup();
    const { onOpen } = view({ filters: { tab: "all", query: "" } });

    await user.click(screen.getByRole("button", { name: /^Launch plan/ }));

    expect(onOpen).toHaveBeenCalledWith(listing.entries[0]);
  });

  it("says how much it is not showing when the host cut the list", () => {
    view({
      filters: { tab: "all", query: "" },
      listing: { ...listing, matchCount: 500, truncated: true } as ArtifactLibraryListing,
    });

    expect(screen.getByText(/Showing 2 of 500/)).toBeInTheDocument();
  });

  it("shows only the empty line before anything is made, with no filters to frame it", () => {
    view({
      filters: { tab: "by-project", query: "" },
      listing: { ...listing, entries: [], matchCount: 0 } as ArtifactLibraryListing,
    });

    expect(screen.getByRole("status")).toHaveClass("surface-empty");
    expect(screen.queryByLabelText("Search artifacts")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Artifact groups" })).not.toBeInTheDocument();
  });

  it("draws a tile for each thing that can be started before anything is made", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    const onOpenImageStudio = vi.fn();
    const onFromTemplate = vi.fn();
    view({
      filters: { tab: "by-project", query: "" },
      listing: { ...listing, entries: [], matchCount: 0 } as ArtifactLibraryListing,
      onFromTemplate,
      onNewLook: vi.fn(),
      onOpenImageStudio,
      onStart,
    });

    const starts = screen.getByRole("region", { name: "No artifacts yet" });
    const tiles = within(starts).getAllByRole("button");
    expect(tiles.map((tile) => tile.querySelector(".picture-tile__name")?.textContent)).toEqual([
      "Document",
      "Sheet",
      "Presentation",
      "Design",
      "Image",
      "From a template…",
    ]);
    for (const tile of tiles) expect(tile.querySelector("svg.miniature")).not.toBeNull();

    await user.click(within(starts).getByRole("button", { name: /^Presentation/ }));
    expect(onStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ templateId: "quick-start-presentation" }),
    );
    await user.click(within(starts).getByRole("button", { name: /^Image/ }));
    expect(onOpenImageStudio).toHaveBeenCalledOnce();
    await user.click(within(starts).getByRole("button", { name: /^From a template/ }));
    expect(onFromTemplate).toHaveBeenCalledOnce();
  });

  it("keeps the filters over an empty result, as the way out of it", () => {
    view({
      filters: { tab: "all", query: "nothing matches" },
      listing: { ...listing, entries: [], matchCount: 0 } as ArtifactLibraryListing,
    });

    expect(screen.getByRole("status")).toHaveClass("surface-empty");
    expect(screen.getByLabelText("Search artifacts")).toBeVisible();
    // The one no-match line, with the way back as a link.
    expect(screen.getByRole("status")).toHaveTextContent("No artifacts match.");
    expect(screen.getByRole("button", { name: "Clear search" })).toHaveAttribute(
      "data-variant",
      "link",
    );
  });

  it("uses the shared empty state and offers a way back when nothing is shared", async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = view({
      filters: { tab: "shared", query: "" },
      listing: { ...listing, entries: [], matchCount: 0 } as ArtifactLibraryListing,
    });

    const title = screen.getByText("Nothing is shared right now");
    expect(title.closest("[role='status']")).toHaveClass("surface-empty");
    expect(screen.getByText("Artifacts you share will appear here.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "View all artifacts" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith({ tab: "all", query: "" });
  });

  it("starts anything the window can make from the header's one New menu", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    const onOpenImageStudio = vi.fn();
    const onFromTemplate = vi.fn();
    const onNewLook = vi.fn();
    view({ onFromTemplate, onNewLook, onOpenImageStudio, onStart });
    const open = () => user.click(screen.getByRole("button", { name: "New" }));

    await open();
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Document",
      "Sheet",
      "Presentation",
      "Design",
      "Image",
      "From a template…",
      "New look…",
    ]);
    await user.click(screen.getByRole("menuitem", { name: "Sheet" }));
    expect(onStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ templateId: "quick-start-sheet", untitled: "Untitled sheet" }),
    );
    // New makes a design; the palette's Design Studio returns to the last one.
    await open();
    await user.click(await screen.findByRole("menuitem", { name: "Design" }));
    expect(onStart).toHaveBeenLastCalledWith({
      templateId: "design-studio",
      title: "New design",
      untitled: "Untitled design",
    });
    await open();
    await user.click(await screen.findByRole("menuitem", { name: "New look…" }));
    expect(onNewLook).toHaveBeenCalledOnce();
  });

  it("offers only what the window can start, and no New button where it can start nothing", async () => {
    const user = userEvent.setup();
    view({ onStart: vi.fn() });
    await user.click(screen.getByRole("button", { name: "New" }));
    expect(await screen.findByRole("menuitem", { name: "Document" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Image" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "New look…" })).toBeNull();

    cleanup();
    view();
    expect(screen.queryByRole("button", { name: "New" })).toBeNull();
  });
});

describe("choosing how the page reads", () => {
  // The view is the window's own state, so the harness holds it the way the
  // surface does: the toggle re-renders through onViewChange.
  function renderView(initial: "gallery" | "list", filters: ArtifactLibraryFilters) {
    const onViewChange = vi.fn();
    function Harness() {
      const [view, setView] = useState(initial);
      return (
        <ArtifactLibraryView
          busy={false}
          filters={filters}
          listing={listing}
          observedAt="2026-08-18T09:00:00.000Z"
          view={view}
          onViewChange={(next) => {
            onViewChange(next);
            setView(next);
          }}
          onFiltersChange={vi.fn()}
          onOpen={vi.fn()}
        />
      );
    }
    render(<Harness />);
    return { onViewChange };
  }

  it("switches to compact rows and says so to the window, not the host", async () => {
    const user = userEvent.setup();
    const { onViewChange } = renderView("gallery", { tab: "all", query: "" });

    await user.click(screen.getByRole("button", { name: "List" }));

    expect(onViewChange).toHaveBeenCalledWith("list");
    expect(document.querySelector(".artifact-row")).not.toBeNull();
    expect(document.querySelector(".artifact-card")).toBeNull();
  });

  it("shows each artifact's facts in the list's columns, and nothing where there is nothing to say", () => {
    renderView("list", { tab: "all", query: "" });

    const row = screen.getByRole("button", { name: "Launch plan" }).closest("li");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText("Storefront")).toBeInTheDocument();
    expect(cells.getByText("Chart")).toBeInTheDocument();
    expect(cells.getByText("Launch")).toBeInTheDocument();
    expect(cells.getByText("Shared")).toBeInTheDocument();
    expect(row?.querySelector(".artifact-kind svg")).not.toBeNull();
    expect(cells.getByText("3h ago").tagName).toBe("TIME");
    expect(cells.getByText("3h ago")).toHaveAttribute("title");
    expect(screen.getByRole("button", { name: "Launch plan" })).toHaveAccessibleDescription(
      /Storefront.*Chart.*Shared.*Edited 3h ago/,
    );

    // A row with no tags that nobody else can open keeps both columns empty, so
    // its age still stands under the others'.
    const bare = screen.getByRole("button", { name: "Schema map" }).closest("li");
    expect(bare?.querySelector(".artifact-row__tags")).toBeEmptyDOMElement();
    expect(bare?.querySelector(".artifact-row__share")).toBeEmptyDOMElement();
  });

  it("adds a tag from a row's menu", async () => {
    const user = userEvent.setup();
    const onTagAdd = vi.fn();
    view({ filters: { tab: "all", query: "" }, onTagAdd, view: "list" });

    await user.click(screen.getByRole("button", { name: "More actions for Schema map" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add tag…" }));
    await user.type(screen.getByLabelText("Tag name"), "Q4{Enter}");

    expect(onTagAdd).toHaveBeenCalledWith("10000000-0000-4000-8000-00000000000b", "Q4");
  });

  it("keeps grouped sections in the list view too", async () => {
    const user = userEvent.setup();
    renderView("gallery", { tab: "by-project", query: "" });
    await user.click(screen.getByRole("button", { name: "List" }));

    const group = screen.getByRole("region", { name: "Storefront" });
    expect(within(group).getByRole("button", { name: /^Launch plan/ })).toBeInTheDocument();
  });

  it("returns to the gallery of preview cards", async () => {
    const user = userEvent.setup();
    const { onViewChange } = renderView("list", { tab: "all", query: "" });

    await user.click(screen.getByRole("button", { name: "Grid" }));

    expect(onViewChange).toHaveBeenCalledWith("gallery");
    expect(document.querySelector(".artifact-card")).not.toBeNull();
  });
});

describe("the person's own tags", () => {
  it("shows the tags an artifact carries and removes one on its chip", async () => {
    const user = userEvent.setup();
    const onTagRemove = vi.fn();
    view({
      filters: { tab: "all", query: "" },
      onTagRemove,
    });

    await user.click(screen.getByRole("button", { name: "Remove tag Launch" }));

    expect(onTagRemove).toHaveBeenCalledWith("10000000-0000-4000-8000-00000000000a", "Launch");
  });

  it("adds a tag from a tile's menu", async () => {
    const user = userEvent.setup();
    const onTagAdd = vi.fn();
    view({ filters: { tab: "all", query: "" }, onTagAdd });

    await user.click(screen.getAllByRole("button", { name: /^More actions for / })[0]!);
    await user.click(await screen.findByRole("menuitem", { name: "Add tag…" }));
    await user.type(screen.getByLabelText("Tag name"), "Q4");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(onTagAdd).toHaveBeenCalledWith("10000000-0000-4000-8000-00000000000a", "Q4");
  });

  it("shows a row's first tag and counts the rest, which open from the count", async () => {
    const user = userEvent.setup();
    const onTagRemove = vi.fn();
    const [first] = listing.entries;
    if (first === undefined) throw new Error("The listing has no first entry.");
    view({
      filters: { tab: "all", query: "" },
      listing: { ...listing, entries: [{ ...first, tags: ["Finance", "Launch", "Q3"] }] },
      onTagRemove,
      view: "list",
    });

    expect(screen.getByText("Finance")).toBeVisible();
    expect(screen.queryByText("Launch")).toBeNull();
    await user.click(screen.getByRole("button", { name: "2 more: Launch, Q3" }));
    await user.click(await screen.findByRole("button", { name: "Remove tag Q3" }));
    expect(onTagRemove).toHaveBeenCalledWith(first.canvasId, "Q3");
  });

  it("offers no way to change a tag where the surface cannot", () => {
    view({ filters: { tab: "all", query: "" } });

    expect(screen.queryByRole("button", { name: /^Tag$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^More actions for / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove tag/ })).not.toBeInTheDocument();
    expect(screen.getByText("Launch")).toBeInTheDocument();
  });
});

describe("artifacts synced across this person's computers", () => {
  const syncedListing = {
    ...listing,
    entries: [
      {
        ...listing.entries[0],
        writtenOn: "Studio Mac",
        syncStatus: "two-versions",
      },
      { ...listing.entries[1], writtenOn: "MacBook Air" },
    ],
    synced: [
      {
        canvasId: "10000000-0000-4000-8000-00000000000c",
        projectName: "Field notes",
        computerName: "Studio Mac",
        mode: "work",
        kind: "document",
        title: "Pricing notes",
        versionCount: 2,
        headCount: 1,
        status: "deleted",
        deletedOn: "Studio Mac",
        updatedAt: "2026-08-18T08:00:00.000Z",
      },
      {
        canvasId: "10000000-0000-4000-8000-00000000000d",
        projectName: "Field notes",
        computerName: "Mac mini",
        mode: "work",
        kind: "document",
        title: "Interview log",
        versionCount: 1,
        headCount: 1,
        status: "current",
        updatedAt: "2026-08-18T07:00:00.000Z",
      },
    ],
  } as unknown as ArtifactLibraryListing;

  it("names the computer that wrote each card's version", () => {
    view({
      listing: syncedListing,
      filters: { tab: "all", query: "" },
      onSync: vi.fn(),
      onRestore: vi.fn(),
    });
    expect(screen.getByRole("button", { name: /on MacBook Air$/ })).toBeTruthy();
    const fromElsewhere = screen.getByRole("region", { name: "From your other computers" });
    expect(within(fromElsewhere).getByText(/on Mac mini$/)).toBeTruthy();
    expect(within(fromElsewhere).getAllByText(/^Field notes · Document/)).toHaveLength(2);
  });

  it("shows Two versions with a way to choose, and Deleted on a computer with Restore", async () => {
    const onSync = vi.fn();
    const onRestore = vi.fn();
    view({
      listing: syncedListing,
      filters: { tab: "all", query: "" },
      onSync,
      onRestore,
    });

    expect(screen.getByText("Two versions")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: "Choose between the two versions of Launch plan" }),
    );
    expect(onSync).toHaveBeenCalledWith("10000000-0000-4000-8000-00000000000a");

    expect(screen.getByText("Deleted on Studio Mac")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Restore Pricing notes" }));
    expect(onRestore).toHaveBeenCalledWith("10000000-0000-4000-8000-00000000000c");

    // A current artifact says nothing about sync beyond who wrote it.
    expect(screen.queryByRole("button", { name: "Restore Interview log" })).toBeNull();
    expect(screen.getAllByText(/^Two versions$/)).toHaveLength(1);
  });

  it("shows nothing about other computers on a host without artifact sync", () => {
    view({ listing: syncedListing, filters: { tab: "all", query: "" } });
    expect(screen.queryByRole("region", { name: "From your other computers" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Choose between/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Versions of/ })).toBeNull();
  });
});

describe("Claude pages in the artifact library", () => {
  const withClaude = {
    ...listing,
    claude: [
      {
        url: "https://claude.ai/artifact/hero",
        title: "Hero",
        artifactType: "Design",
        account: "claude-work",
        accountName: "Claude (work)",
        projectId: "20000000-0000-4000-8000-000000000001",
        projectName: "Storefront",
        mode: "work",
        threadId: "70000000-0000-4000-8000-000000000002",
        threadTitle: "Landing page",
        toolCallId: "call-2",
        versionCount: 2,
        publishedAt: "2026-08-18T08:00:00.000Z",
        snapshot: "html",
      },
    ],
    claudeMatchCount: 1,
    claudeTypes: ["Design"],
    claudeAccounts: [{ account: "claude-work", name: "Claude (work)", pageCount: 1 }],
  } as unknown as ArtifactLibraryListing;

  it("lists a page published to claude.ai with its type, account, thread and versions, and shows its snapshot on request", async () => {
    const user = userEvent.setup();
    const onLoadSnapshot = vi.fn(async () => ({
      kind: "claude-snapshot" as const,
      snapshot: { format: "markdown" as const, content: "Hero copy" },
    }));
    view({ listing: withClaude, claudePageActions: { onLoadSnapshot } });

    const page = screen.getByRole("listitem", { name: "Claude page: Hero" });
    expect(page).toHaveTextContent("Design");
    expect(page).toHaveTextContent("Published by Claude (work)");
    expect(page).toHaveTextContent("Landing page · Storefront");
    expect(page).toHaveTextContent("2 versions");
    expect(within(page).getByRole("link")).toHaveAttribute(
      "href",
      "https://claude.ai/artifact/hero",
    );

    await user.click(within(page).getByRole("button", { name: "Show snapshot" }));
    expect(onLoadSnapshot).toHaveBeenCalledWith(expect.objectContaining({ toolCallId: "call-2" }));
    expect(await within(page).findByText("Hero copy")).toBeInTheDocument();
  });

  it("copies an HTML snapshot into a Canvas under the title the person confirms, and reports what was taken out", async () => {
    const user = userEvent.setup();
    const onCopyToCanvas = vi.fn(async () => ({
      kind: "imported" as const,
      card: { title: "Hero landing" },
      frame: "static" as const,
      dropped: [{ kind: "script-file" as const, count: 1, examples: ["https://cdn.example/x.js"] }],
    }));
    view({
      listing: withClaude,
      claudePageActions: { onCopyToCanvas: onCopyToCanvas as never },
    });

    const page = screen.getByRole("listitem", { name: "Claude page: Hero" });
    await user.click(within(page).getByRole("button", { name: "Copy into Artifacts" }));
    const form = within(page).getByRole("form", { name: "Copy into Artifacts" });
    expect(form).toHaveTextContent("A new artifact in Storefront");
    const title = within(form).getByLabelText("Artifact title");
    expect(title).toHaveValue("Hero");
    await user.clear(title);
    await user.type(title, "Hero landing");
    await user.click(within(form).getByRole("button", { name: "Copy" }));

    expect(onCopyToCanvas).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: "call-2" }),
      "Hero landing",
    );
    expect(
      await within(page).findByText("“Hero landing” is now an artifact in Storefront"),
    ).toBeInTheDocument();
    expect(within(page).getByText("1 script file")).toBeInTheDocument();
  });

  it("offers no Copy into Artifacts for a Markdown snapshot or where the snapshot cannot be read", () => {
    const markdown = {
      ...withClaude,
      claude: withClaude.claude?.map((entry) => ({ ...entry, snapshot: "markdown" as const })),
    } as ArtifactLibraryListing;
    view({
      listing: markdown,
      claudePageActions: { onCopyToCanvas: vi.fn() },
    });
    expect(screen.queryByRole("button", { name: "Copy into Artifacts" })).toBeNull();
    cleanup();
    view({ listing: withClaude, claudePageActions: {} });
    expect(screen.queryByRole("button", { name: "Copy into Artifacts" })).toBeNull();
  });

  it("filters by source, Claude type and account, a Claude type replacing an artifact kind", async () => {
    const user = userEvent.setup();
    const { onFiltersChange } = view({
      listing: withClaude,
      filters: { tab: "all", query: "", kind: "chart" },
    });

    // One Filter menu holds every choice and stays open between picks.
    await user.click(screen.getByRole("button", { name: "Filter, 1 active" }));
    expect(await screen.findByRole("menuitemradio", { name: "Sheet" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Presentation" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Design" })).toBeInTheDocument();
    expect(screen.getByRole("menuitemradio", { name: "Prototype" })).toBeInTheDocument();
    await user.click(await screen.findByRole("menuitemradio", { name: "Design (Claude)" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith({
      tab: "all",
      query: "",
      claudeType: "Design",
    });

    await user.click(screen.getByRole("menuitemradio", { name: "Claude hosted artifacts" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(expect.objectContaining({ source: "claude" }));

    await user.click(screen.getByRole("menuitemradio", { name: "Claude (work) (1)" }));
    expect(onFiltersChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ account: "claude-work" }),
    );
  });
});
