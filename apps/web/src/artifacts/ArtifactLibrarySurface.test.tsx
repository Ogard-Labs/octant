import type { ArtifactLibraryListing } from "@octant/contracts/artifact-library";
import type { ArtifactMirrorSettings } from "@octant/contracts/artifact-mirror";
import type { CanvasTagCommandResult } from "@octant/contracts/canvas-tags";
import type { CanvasExportOfferList } from "@octant/contracts/canvas-export";
import { decodeCanvasVersionId } from "@octant/contracts/canvas";
import { CanvasClientFailure } from "@octant/client-runtime/canvas-client";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INITIAL_ARTIFACT_FILTERS } from "./useArtifactLibrary";
import { askForExportOnOpen, useExportOnOpen } from "../canvas/canvasExportOnOpen";
import { copyPath, folderCopyFixture, savedCopyHistory } from "../canvas/folderCopyFixture";

const exportOffers = vi.fn<(canvasId: string) => Promise<CanvasExportOfferList>>();

const prepareExport = vi.fn();
const decideExport = vi.fn();
const exportHistory = vi.fn();

const changeTag = vi.fn<(command: unknown) => Promise<CanvasTagCommandResult>>();

const refreshLibrary = vi.fn();

/** What the host answers in place of the filled listing and the mirror it never sent. */
const shown = vi.hoisted((): { listing?: unknown; mirror?: unknown } => ({}));

vi.mock("@octant/client-runtime/canvas-client", async (importOriginal) => ({
  CanvasClientFailure: (
    await importOriginal<typeof import("@octant/client-runtime/canvas-client")>()
  ).CanvasClientFailure,
  createCanvasClient: () => ({
    ...folderCopyFixture(),
    exportOffers,
    exportHistory,
    prepareExport,
    decideExport,
  }),
}));

vi.mock("@octant/client-runtime/artifact-library-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime/artifact-library-client")>()),
  // The real client takes (options, command); only the command is asserted.
  changeArtifactTag: (options: unknown, command: unknown) => changeTag(command),
}));

vi.mock("./useArtifactLibrary", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./useArtifactLibrary")>()),
  useArtifactLibrary: () => ({
    listing: shown.listing ?? listing,
    filters: INITIAL_ARTIFACT_FILTERS,
    setFilters: vi.fn(),
    busy: false,
    message: undefined,
    refresh: refreshLibrary,
  }),
}));

vi.mock("./useArtifactMirror", () => ({
  useArtifactMirror: () => ({
    settings: shown.mirror,
    projects: [],
    busy: false,
    message: undefined,
    changeAutoCommit: vi.fn(),
    changeDestination: vi.fn(),
    chooseFolderAgain: vi.fn(),
  }),
}));

import { ArtifactLibrarySurface } from "./ArtifactLibrarySurface";

const firstCanvasId = "10000000-0000-4000-8000-00000000000a";
const secondCanvasId = "10000000-0000-4000-8000-00000000000b";
const deletedCanvasId = "10000000-0000-4000-8000-00000000000c";
const syncedCanvasId = "10000000-0000-4000-8000-00000000000d";

function entry(canvasId: string, title: string) {
  return {
    canvasId,
    projectId: "20000000-0000-4000-8000-000000000001",
    projectName: "Storefront",
    mode: "work",
    kind: "document",
    title,
    versionCount: 1,
    currentVersionId: "30000000-0000-4000-8000-000000000001",
    currentSequence: 1,
    updatedAt: "2026-08-18T06:00:00.000Z",
    shared: false,
    // The person's own filing on the first artifact, so a remove path exists
    // without the add having to run first.
    ...(canvasId === firstCanvasId ? { tags: ["Q4"] } : {}),
  };
}

const listing = {
  kind: "artifact-library-listing",
  entries: [entry(firstCanvasId, "Launch plan"), entry(secondCanvasId, "Schema map")],
  synced: [
    {
      canvasId: deletedCanvasId,
      projectName: "Field notes",
      computerName: "Studio Mac",
      mode: "work",
      kind: "document",
      title: "Pricing notes",
      versionCount: 1,
      headCount: 1,
      status: "deleted",
      deletedOn: "Studio Mac",
      updatedAt: "2026-08-18T08:00:00.000Z",
    },
    {
      canvasId: syncedCanvasId,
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
  projects: [],
  matchCount: 2,
  truncated: false,
  generatedAt: "2026-08-18T09:00:00.000Z",
} as unknown as ArtifactLibraryListing;

function offersFor(
  canvasId: string,
  label: string,
  formats: ReadonlyArray<string> = ["markdown"],
): CanvasExportOfferList {
  return {
    schemaVersion: 1,
    kind: "canvas-export-offers",
    canvasId,
    versionId: "30000000-0000-4000-8000-000000000001",
    sequence: 1,
    targets: [{ targetId: "reading-copy", label, formats, status: "ready" }],
  } as unknown as CanvasExportOfferList;
}

describe("ArtifactLibrarySurface export", () => {
  afterEach(() => {
    delete shown.listing;
  });

  beforeEach(() => {
    refreshLibrary.mockClear();
    exportOffers.mockReset();
    exportHistory.mockReset().mockImplementation(async (canvasId, scope) => ({
      canvasId,
      scope,
      currentSequence: 1,
      entries: [],
    }));
    prepareExport.mockReset();
    decideExport.mockReset();
  });

  it("sends the workspace theme when a picture export of an artifact is reviewed", async () => {
    exportOffers.mockResolvedValue(offersFor(firstCanvasId, "Pictures", ["png"]));
    prepareExport.mockResolvedValue({ kind: "refused", code: "refused", message: "Not now." });
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        onOpen={vi.fn()}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );

    await user.click(
      screen.getAllByRole("button", { name: /^More actions for / })[0] as HTMLElement,
    );
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    await user.click(await screen.findByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /^Pictures/ }));
    await user.click(await screen.findByRole("button", { name: "Review export" }));

    await waitFor(() => expect(prepareExport).toHaveBeenCalledTimes(1));
    expect(exportHistory).toHaveBeenCalledWith(firstCanvasId, "all");
    expect(prepareExport.mock.calls[0]?.[0]).toMatchObject({
      format: "png",
      frameTheme: { scheme: expect.stringMatching(/^(light|dark)$/) },
    });
  });

  it("opens an artifact of a Project that is not in front, to export it there", async () => {
    exportOffers.mockRejectedValue(new CanvasClientFailure("Not available.", 403));
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        onOpen={onOpen}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await user.click(screen.getByRole("button", { name: "More actions for Launch plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    await waitFor(() =>
      expect(onOpen).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ canvasId: firstCanvasId }),
      ),
    );
    expect(renderHook(() => useExportOnOpen(firstCanvasId)).result.current).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => askForExportOnOpen(undefined));
  });

  it("says what went wrong when the destinations cannot be read, and tries again", async () => {
    exportOffers
      .mockRejectedValueOnce(new CanvasClientFailure("Down.", 500))
      .mockResolvedValue(offersFor(firstCanvasId, "Pictures", ["png"]));
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        onOpen={onOpen}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await user.click(screen.getByRole("button", { name: "More actions for Launch plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export" });
    expect(dialog).toHaveTextContent("Octant couldn’t read where this artifact can go.");
    expect(within(dialog).getByRole("button", { name: "Close" })).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("combobox", { name: "Destination" })).toBeVisible();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("refreshes only the open artifact's export history and keeps the reviewed selection", async () => {
    const user = userEvent.setup();
    const offers = offersFor(firstCanvasId, "Reading copy", ["markdown", "html"]);
    exportOffers.mockResolvedValue(offers);
    const delayed = Promise.withResolvers<ReturnType<typeof savedCopyHistory>>();
    exportHistory
      .mockResolvedValueOnce(savedCopyHistory(firstCanvasId, 1))
      .mockReturnValueOnce(delayed.promise)
      .mockResolvedValue(savedCopyHistory(firstCanvasId, 3));
    prepareExport.mockResolvedValue({ kind: "refused", code: "refused", message: "Not now." });
    const revisions = new Map<string, { versionId: string }>();
    const view = () => (
      <ArtifactLibrarySurface
        canvasRevisionsById={new Map(revisions)}
        onOpen={vi.fn()}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />
    );
    const { rerender } = render(view());
    await user.click(screen.getByRole("button", { name: "More actions for Launch plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    expect(await screen.findByText(/Last saved locally.*Version 1/)).toBeVisible();
    await user.click(screen.getByText("Export history"));
    expect(screen.getByText(copyPath)).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Destination" }));
    await user.click(await screen.findByRole("option", { name: /^Reading copy/ }));
    await user.click(screen.getByRole("combobox", { name: "Format" }));
    await user.click(await screen.findByRole("option", { name: "HTML" }));

    revisions.set(secondCanvasId, { versionId: crypto.randomUUID() });
    rerender(view());
    expect(exportHistory).toHaveBeenCalledOnce();
    shown.listing = {
      ...listing,
      entries: listing.entries.map((item) =>
        item.canvasId === firstCanvasId
          ? { ...item, currentSequence: 2, currentVersionId: crypto.randomUUID() }
          : item,
      ),
    };
    rerender(view());
    await waitFor(() => expect(exportHistory).toHaveBeenCalledTimes(2));
    // A settled turn can move the head again without a new library listing.
    revisions.set(firstCanvasId, { versionId: crypto.randomUUID() });
    rerender(view());
    expect(await screen.findByText(/Version 3 is newer/)).toBeVisible();
    await act(async () => delayed.resolve(savedCopyHistory(firstCanvasId, 2)));
    expect(screen.getByText(/Version 3 is newer/)).toBeVisible();
    expect(screen.getByText(copyPath)).toBeVisible();
    expect(exportHistory).toHaveBeenLastCalledWith(firstCanvasId, "all");
    expect(refreshLibrary).not.toHaveBeenCalled();
    expect(exportOffers).toHaveBeenCalledOnce();
    expect(prepareExport).not.toHaveBeenCalled();
    expect(decideExport).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(prepareExport).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ versionId: offers.versionId, expectedSequence: 1, format: "html" }),
    );
  });

  async function chooseFolderWithPendingOffers(status: "ready" | "not-connected") {
    const publisher = offersFor(firstCanvasId, "Publisher");
    const folder = (await folderCopyFixture().exportOffers()).targets[0];
    if (!folder) throw new Error("Expected a folder offer.");
    const refreshed = Promise.withResolvers<CanvasExportOfferList>();
    const offers = {
      ...publisher,
      targets: [...publisher.targets, { ...folder, status }],
    };
    exportOffers.mockResolvedValueOnce(offers).mockReturnValueOnce(refreshed.promise);
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        onOpen={vi.fn()}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await user.click(screen.getByRole("button", { name: "More actions for Launch plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    await user.click(await screen.findByRole("button", { name: "Choose folder…" }));
    await user.click(await screen.findByRole("button", { name: "Studio sync" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));
    await waitFor(() => expect(exportOffers).toHaveBeenCalledTimes(2));
    return { user, publisher, folder, offers, refreshed };
  }

  it("reads history again when a folder refresh sees a new version before the listing", async () => {
    exportHistory
      .mockResolvedValueOnce(savedCopyHistory(firstCanvasId, 1))
      .mockResolvedValueOnce(savedCopyHistory(firstCanvasId, 2));
    const { offers, refreshed } = await chooseFolderWithPendingOffers("ready");
    await act(async () =>
      refreshed.resolve({
        ...offers,
        versionId: decodeCanvasVersionId(crypto.randomUUID()),
        sequence: 2,
      }),
    );
    expect(await screen.findByText(/Version 2 is newer/)).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Destination" })).toHaveTextContent(
      "A folder on this computer",
    );
    expect(prepareExport).not.toHaveBeenCalled();
    expect(decideExport).not.toHaveBeenCalled();
  });

  it("keeps a selected folder when it becomes unavailable and a publisher is ready", async () => {
    const { publisher, folder, refreshed } = await chooseFolderWithPendingOffers("not-connected");
    await act(async () => {
      refreshed.resolve({
        ...publisher,
        targets: [
          ...publisher.targets,
          { ...folder, status: "refused", message: "Folder unavailable." },
        ],
      });
    });
    expect(
      await screen.findByText("Folder unavailable.", { selector: ".artifact-line__detail" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Review export" })).toBeDisabled();
    expect(prepareExport).not.toHaveBeenCalled();
  });

  it("blocks form submission against stale offers when the folder refresh fails", async () => {
    const { refreshed } = await chooseFolderWithPendingOffers("ready");
    const form = screen.getByRole<HTMLButtonElement>("button", { name: "Review export" }).form;
    if (!form) throw new Error("Expected the export form.");
    fireEvent.submit(form);
    await act(async () => refreshed.reject(new Error("Offline")));
    expect(prepareExport).not.toHaveBeenCalled();
    expect(decideExport).not.toHaveBeenCalled();
  });

  it("waits for refreshed destinations before reviewing a copy and showing its saved path", async () => {
    const { user, refreshed, offers } = await chooseFolderWithPendingOffers("ready");
    const approval = await folderCopyFixture().prepareExport();
    if (approval.kind !== "approval") throw new Error("Expected a folder approval.");
    const card = { ...approval.card, canvasId: offers.canvasId, versionId: offers.versionId };
    prepareExport.mockResolvedValue({ kind: "approval", card });
    decideExport.mockResolvedValue({
      kind: "exported",
      record: { ...card, outcome: { kind: "receipt", receipt: { kind: "path", path: copyPath } } },
    });

    // The old offers still list the folder as ready until the new request settles.
    expect(screen.getByRole("button", { name: "Review export" })).toBeDisabled();
    expect(prepareExport).not.toHaveBeenCalled();
    await act(async () => refreshed.resolve(offers));
    await user.click(screen.getByRole("button", { name: "Review export" }));
    await user.click(await screen.findByRole("button", { name: "Save a copy" }));
    expect(await screen.findByText(/Saved locally/)).toHaveTextContent(copyPath);
    expect(screen.getByRole("button", { name: "Copy path" })).toBeVisible();
  });

  it("shows the destinations of the artifact asked about last when an older answer arrives late", async () => {
    const resolvers = new Map<string, (offers: CanvasExportOfferList) => void>();
    exportOffers.mockImplementation(
      (canvasId) =>
        new Promise((resolve) => {
          resolvers.set(canvasId, resolve);
        }),
    );
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        onOpen={vi.fn()}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );

    const menus = screen.getAllByRole("button", { name: /^More actions for / });
    await user.click(menus[0] as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    await user.click(menus[1] as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    await waitFor(() => expect(resolvers.size).toBe(2));

    await act(async () => {
      resolvers.get(secondCanvasId)?.(offersFor(secondCanvasId, "Second copy"));
    });
    await screen.findAllByText(/^Second copy/);
    await act(async () => {
      resolvers.get(firstCanvasId)?.(offersFor(firstCanvasId, "First copy"));
    });

    expect(screen.queryByText(/^First copy/)).toBeNull();
    expect(screen.getAllByText(/^Second copy/).length).toBeGreaterThan(0);
  });
});

describe("ArtifactLibrarySurface tags", () => {
  beforeEach(() => {
    changeTag.mockReset();
    refreshLibrary.mockClear();
  });

  function surface() {
    render(
      <ArtifactLibrarySurface
        onOpen={vi.fn()}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
  }

  /** The card that opens an artifact, found by the artifact it opens. */
  function cardOf(title: string) {
    const open = screen.getByRole("button", { name: new RegExp(`^${title}`) });
    const card = open.closest("li");
    if (card === null) throw new Error(`expected a card for ${title}`);
    return card;
  }

  it("sends the tag the person typed to the host and refreshes the listing", async () => {
    changeTag.mockResolvedValue({
      kind: "accepted",
      canvasId: firstCanvasId as never,
      sequence: 2,
      tags: ["Q4", "Launch"],
    });
    const user = userEvent.setup();
    surface();

    const card = cardOf("Launch plan");
    await user.click(within(card).getByRole("button", { name: "More actions for Launch plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add tag…" }));
    await user.type(within(card).getByLabelText("Tag name"), "Launch");
    await user.click(within(card).getByRole("button", { name: "Add" }));

    expect(changeTag).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-tag-add",
        canvasId: firstCanvasId,
        tag: "Launch",
        issuedAt: expect.any(String),
      }),
    );
    await waitFor(() => expect(refreshLibrary).toHaveBeenCalled());
  });

  it("removes a tag through its chip and refreshes the listing", async () => {
    changeTag.mockResolvedValue({
      kind: "accepted",
      canvasId: firstCanvasId as never,
      sequence: 2,
      tags: [],
    });
    const user = userEvent.setup();
    surface();

    await user.click(screen.getByRole("button", { name: "Remove tag Q4" }));

    expect(changeTag).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "canvas-tag-remove",
        canvasId: firstCanvasId,
        tag: "Q4",
        issuedAt: expect.any(String),
      }),
    );
    await waitFor(() => expect(refreshLibrary).toHaveBeenCalled());
  });

  it("shows the host's refusal beside the page rather than as a failure", async () => {
    changeTag.mockResolvedValue({
      kind: "denied",
      denialCode: "duplicate-tag",
      message: "Artifact already carries this tag.",
    });
    const user = userEvent.setup();
    surface();

    const card = cardOf("Launch plan");
    await user.click(within(card).getByRole("button", { name: "More actions for Launch plan" }));
    await user.click(await screen.findByRole("menuitem", { name: "Add tag…" }));
    await user.type(within(card).getByLabelText("Tag name"), "Launch");
    await user.click(within(card).getByRole("button", { name: "Add" }));

    const refusal = await screen.findByText("Artifact already carries this tag.");
    expect(refusal.closest("[role='status']")).not.toBeNull();
    expect(refreshLibrary).not.toHaveBeenCalled();
  });
});

describe("ArtifactLibrarySurface synced artifacts", () => {
  it("restores a deleted artifact from its card and says what happened", async () => {
    const execute = vi.fn(async () => ({
      kind: "artifact-synced-published" as const,
      canvasId: deletedCanvasId as never,
      versionId: "30000000-0000-4000-8000-0000000000ff" as never,
      published: false,
    }));
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        execute={execute}
        onOpen={vi.fn()}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Restore Pricing notes" }));
    expect(execute).toHaveBeenCalledWith(expect.anything(), {
      kind: "restore",
      canvasId: deletedCanvasId,
    });
    expect(
      await screen.findByText(
        "Done here. It goes to your other computers once the store can be reached.",
      ),
    ).toBeTruthy();
  });

  it("opens a synced artifact in the thread chosen and shows it", async () => {
    const opened = entry(syncedCanvasId, "Interview log");
    const execute = vi.fn(async (_options: unknown, command: { kind: string }) =>
      command.kind === "detail"
        ? ({
            kind: "artifact-synced-detail",
            canvasId: syncedCanvasId,
            title: "Interview log",
            projectName: "Field notes",
            mode: "work",
            status: "current",
            openHere: false,
            versions: [],
            threads: [
              {
                threadId: "40000000-0000-4000-8000-000000000001",
                mode: "work",
                projectId: "50000000-0000-4000-8000-000000000001",
                projectName: "Storefront",
                title: "Research",
              },
            ],
          } as never)
        : ({ kind: "artifact-synced-opened", entry: opened } as never),
    );
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(
      <ArtifactLibrarySurface
        execute={execute}
        onOpen={onOpen}
        serverUrl="http://127.0.0.1:1"
        windowCapability="capability"
      />,
    );
    await user.click(screen.getByRole("button", { name: "Interview log, from Mac mini" }));
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(execute).toHaveBeenLastCalledWith(expect.anything(), {
      kind: "open",
      canvasId: syncedCanvasId,
      threadId: "40000000-0000-4000-8000-000000000001",
    });
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith(opened));
  });
});

describe("ArtifactLibrarySurface file mirroring", () => {
  const nothingMade = {
    ...listing,
    entries: [],
    synced: [],
    matchCount: 0,
  } satisfies ArtifactLibraryListing;

  function mirror(overrides: Partial<Record<keyof ArtifactMirrorSettings, unknown>>) {
    return {
      kind: "artifact-mirror-settings",
      fallback: { kind: "global-folder", canonicalRoot: "/Users/person/Octant/Artifacts" },
      overrides: [],
      autoCommit: false,
      version: 0,
      updatedAt: "2026-08-18T10:00:00.000Z",
      ...overrides,
    };
  }

  function configure() {
    render(<ArtifactLibrarySurface onOpen={vi.fn()} serverUrl="http://127.0.0.1:1" />);
    return screen.queryByRole("button", { name: "Configure file mirroring" });
  }

  afterEach(() => {
    delete shown.listing;
    delete shown.mirror;
  });

  it("leaves mirroring out of an empty library while the host stands on its own default folder", () => {
    shown.listing = nothingMade;
    shown.mirror = mirror({});
    expect(configure()).toBeNull();
  });

  it("offers mirroring once something is made, whoever chose the folder", () => {
    shown.mirror = mirror({});
    expect(configure()).not.toBeNull();
  });

  it("keeps a folder somebody chose in reach of an empty library", () => {
    shown.listing = nothingMade;
    shown.mirror = mirror({ version: 1 });
    expect(configure()).not.toBeNull();
  });

  it("keeps a mirror chosen for one Project in reach of an empty library", () => {
    shown.listing = nothingMade;
    shown.mirror = mirror({
      fallback: { kind: "internal-only" },
      overrides: [
        {
          projectId: "20000000-0000-4000-8000-000000000001",
          destination: { kind: "project-repository", relativeDirectory: "docs/artifacts" },
        },
      ],
      version: 2,
    });
    expect(configure()).not.toBeNull();
  });
});
