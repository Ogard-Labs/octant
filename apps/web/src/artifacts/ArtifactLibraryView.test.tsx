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

function view(
  overrides: Partial<Parameters<typeof ArtifactLibraryView>[0]> = {},
  options: { readonly canCreate?: boolean } = {},
) {
  const onFiltersChange = vi.fn();
  const onOpen = vi.fn();
  const onCreate = vi.fn();
  const onViewChange = vi.fn();
  render(
    <ArtifactLibraryView
      busy={false}
      filters={INITIAL_ARTIFACT_FILTERS}
      listing={listing}
      observedAt="2026-08-18T09:00:00.000Z"
      view="gallery"
      {...(options.canCreate === false ? {} : { onCreate })}
      onFiltersChange={onFiltersChange}
      onOpen={onOpen}
      onViewChange={onViewChange}
      {...overrides}
    />,
  );
  return { onFiltersChange, onOpen, onCreate, onViewChange };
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
    expect(within(card).getByText("Storefront · Chart")).toBeInTheDocument();
    expect(within(card).getByText("Shared")).toBeInTheDocument();
    expect(within(card).getByText("Edited 3 hours ago")).toBeInTheDocument();
    expect(
      within(screen.getByRole("button", { name: /^Schema map/ })).getByText("Private"),
    ).toBeInTheDocument();
  });

  it("draws the host's preview rather than deriving a second one", () => {
    view({ filters: { tab: "all", query: "" } });

    expect(document.querySelector(".artifact-card__preview-svg svg")).not.toBeNull();
    // An artifact the host could not draw says what kind it is instead of
    // showing a broken picture.
    expect(
      screen.getByText("Diagram", { selector: ".artifact-card__preview-fallback" }),
    ).toBeInTheDocument();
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
      within(await screen.findByRole("group", { name: "Mode" })).getByRole("menuitemradio", {
        name: "Code",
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

  it("names no Project for a Canvas a Chat thread owns, and files it under No Project", () => {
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
    expect(within(group).getByText("No Project · Document")).toBeInTheDocument();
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

  it("hides the create action on a host that cannot start a thread", () => {
    view({}, { canCreate: false });

    expect(screen.queryByRole("button", { name: "New artifact" })).not.toBeInTheDocument();
  });

  it("asks an agent for a new look or template from the header, where the window offers one", async () => {
    const user = userEvent.setup();
    const onNewLook = vi.fn();
    const onNewTemplate = vi.fn();
    view({ onNewLook, onNewTemplate });

    await user.click(screen.getByRole("button", { name: "New look…" }));
    expect(onNewLook).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "New template…" }));
    expect(onNewTemplate).toHaveBeenCalledOnce();
  });

  it("offers the header's other ways to start from one menu, for a header too narrow for them", async () => {
    const user = userEvent.setup();
    const onNewLook = vi.fn();
    const onNewTemplate = vi.fn();
    view({ onNewLook, onNewTemplate });

    await user.click(screen.getByRole("button", { name: "More ways to start" }));
    expect(await screen.findByRole("menuitem", { name: "New look…" })).toBeVisible();
    await user.click(screen.getByRole("menuitem", { name: "New template…" }));
    expect(onNewTemplate).toHaveBeenCalledOnce();
    expect(onNewLook).not.toHaveBeenCalled();
  });

  it("offers no generator where the window has none", () => {
    view();

    expect(screen.queryByRole("button", { name: "New look…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New template…" })).not.toBeInTheDocument();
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
    expect(document.querySelector(".artifact-table-row")).not.toBeNull();
    expect(document.querySelector(".artifact-card")).toBeNull();
  });

  it("shows the list view as a table with a column head and each artifact's facts in its columns", () => {
    renderView("list", { tab: "all", query: "" });

    const head = document.querySelector(".artifact-table__head");
    expect(head?.textContent).toBe("NameTagsSharedEdited");

    const row = screen.getByRole("button", { name: "Launch plan" }).closest("li");
    expect(row).not.toBeNull();
    const cells = within(row as HTMLElement);
    expect(cells.getByText(/Storefront/)).toBeInTheDocument();
    expect(cells.getByText("Launch")).toBeInTheDocument();
    expect(cells.getByText("Shared")).toBeInTheDocument();
    // Under the Edited head the cell does not say the word again for the eye,
    // and the exact time is on hover.
    expect(cells.getByText("3h ago").tagName).toBe("TIME");
    expect(cells.getByText("3h ago")).toHaveAttribute("title");
    expect(screen.getByRole("button", { name: "Launch plan" })).toHaveAccessibleDescription(
      /Storefront.*Shared.*Edited 3h ago/,
    );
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

  it("adds a tag from the card and the row alike", async () => {
    const user = userEvent.setup();
    const onTagAdd = vi.fn();
    view({ filters: { tab: "all", query: "" }, onTagAdd });

    await user.click(screen.getAllByRole("button", { name: /^More actions for / })[0]!);
    await user.click(await screen.findByRole("menuitem", { name: "Add tag…" }));
    await user.type(screen.getByLabelText("Tag name"), "Q4");
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(onTagAdd).toHaveBeenCalledWith("10000000-0000-4000-8000-00000000000a", "Q4");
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
    expect(screen.getByText("Written on MacBook Air")).toBeTruthy();
    const fromElsewhere = screen.getByRole("region", { name: "From your other computers" });
    expect(within(fromElsewhere).getByText("Written on Mac mini")).toBeTruthy();
    expect(within(fromElsewhere).getAllByText("Field notes · Document")).toHaveLength(2);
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
    expect(await screen.findByRole("menuitemradio", { name: "Spreadsheet" })).toBeInTheDocument();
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

  it("offers a Design Studio launcher in the Artifacts header when available", async () => {
    const user = userEvent.setup();
    const onNewDesign = vi.fn();
    view({ onNewDesign });

    await user.click(screen.getByTestId("artifact-library-new-design"));
    expect(onNewDesign).toHaveBeenCalledTimes(1);

    cleanup();
    view();
    expect(screen.queryByTestId("artifact-library-new-design")).toBeNull();
  });

  it("starts a blank document, sheet, or presentation from the Artifacts header", async () => {
    const user = userEvent.setup();
    const onQuickStart = vi.fn();
    view({ onQuickStart });

    await user.click(screen.getByRole("button", { name: "Quick start" }));
    expect(await screen.findByRole("menuitem", { name: "New document" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "New presentation" })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "New sheet" }));
    expect(onQuickStart).toHaveBeenCalledWith(
      expect.objectContaining({ templateId: "quick-start-sheet", untitled: "Untitled sheet" }),
    );

    cleanup();
    view();
    expect(screen.queryByRole("button", { name: "Quick start" })).toBeNull();
  });
});
