import type {
  ArtifactLibraryEntry,
  ArtifactLibraryQuery,
  ArtifactLibrarySyncedEntry,
} from "@octant/contracts/artifact-library";
import { describe, expect, it } from "vitest";
import {
  artifactEditedAgo,
  artifactKindForBlocks,
  artifactTagRoster,
  foldClaudePublishes,
  selectArtifactLibraryEntries,
  selectClaudeLibraryEntries,
  selectSyncedArtifactLibraryEntries,
} from "./artifactLibraryPolicy";

function entry(overrides: Partial<ArtifactLibraryEntry>): ArtifactLibraryEntry {
  return {
    canvasId: "10000000-0000-4000-8000-000000000001",
    projectId: "20000000-0000-4000-8000-000000000001",
    projectName: "Storefront",
    mode: "work",
    kind: "document",
    title: "Launch plan",
    versionCount: 2,
    currentVersionId: "30000000-0000-4000-8000-000000000001",
    currentSequence: 2,
    updatedAt: "2026-08-18T09:00:00.000Z",
    shared: false,
    ...overrides,
  } as ArtifactLibraryEntry;
}

function query(overrides: Partial<ArtifactLibraryQuery> = {}): ArtifactLibraryQuery {
  return { tab: "all", ...overrides } as ArtifactLibraryQuery;
}

describe("reading what an artifact is", () => {
  it("calls a page of diagrams a diagram", () => {
    expect(artifactKindForBlocks([{ kind: "heading" }, { kind: "diagram" }])).toBe("diagram");
  });

  it("calls a page of prose with one diagram in it a document", () => {
    expect(
      artifactKindForBlocks([
        { kind: "rich-text" },
        { kind: "rich-text" },
        { kind: "callout" },
        { kind: "diagram" },
      ]),
    ).toBe("document");
  });

  it("refuses to pick a character when two are evenly matched", () => {
    expect(
      artifactKindForBlocks([
        { kind: "chart" },
        { kind: "chart" },
        { kind: "table" },
        { kind: "table" },
      ]),
    ).toBe("mixed");
  });

  it("calls an animation a video, and keeps a running prototype a prototype", () => {
    expect(
      artifactKindForBlocks([{ kind: "design", runsScript: true, motion: { seconds: 8 } }]),
    ).toBe("video");
    expect(artifactKindForBlocks([{ kind: "design", runsScript: true }])).toBe("prototype");
  });

  it("treats a page of headings and links as a document rather than as nothing", () => {
    expect(
      artifactKindForBlocks([{ kind: "heading" }, { kind: "link" }, { kind: "divider" }]),
    ).toBe("document");
  });

  it("classifies design, mockup, running prototypes, flows, decks, dashboards, plans, spreadsheets, and media distinctly", () => {
    expect(artifactKindForBlocks([{ kind: "mockup" }])).toBe("design");
    expect(artifactKindForBlocks([{ kind: "design" }])).toBe("design");
    expect(artifactKindForBlocks([{ kind: "design", runsScript: true }])).toBe("prototype");
    expect(artifactKindForBlocks([{ kind: "flow" }])).toBe("prototype");
    expect(artifactKindForBlocks([{ kind: "deck" }])).toBe("deck");
    expect(artifactKindForBlocks([{ kind: "dashboard" }])).toBe("dashboard");
    expect(artifactKindForBlocks([{ kind: "plan" }])).toBe("plan");
    expect(artifactKindForBlocks([{ kind: "spreadsheet" }])).toBe("spreadsheet");
    expect(artifactKindForBlocks([{ kind: "image" }])).toBe("image");
    expect(artifactKindForBlocks([{ kind: "video" }])).toBe("video");
    expect(artifactKindForBlocks([{ kind: "mockup" }, { kind: "deck" }])).toBe("mixed");
  });
});

describe("selecting the artifacts a library query asks for", () => {
  const entries = [
    entry({ canvasId: "10000000-0000-4000-8000-00000000000a" as never, title: "Launch plan" }),
    entry({
      canvasId: "10000000-0000-4000-8000-00000000000b" as never,
      title: "Schema map",
      kind: "diagram",
      mode: "code",
      projectId: "20000000-0000-4000-8000-000000000002" as never,
      projectName: "Octant",
      shared: true,
      updatedAt: "2026-08-18T10:00:00.000Z" as never,
    }),
  ] as ReadonlyArray<ArtifactLibraryEntry>;

  it("lists the most recently edited artifact first", () => {
    expect(selectArtifactLibraryEntries(entries, query()).map((found) => found.title)).toEqual([
      "Schema map",
      "Launch plan",
    ]);
  });

  it("shows a shared artifact in All as well as in Shared", () => {
    expect(selectArtifactLibraryEntries(entries, query({ tab: "shared" }))).toHaveLength(1);
    expect(selectArtifactLibraryEntries(entries, query({ tab: "all" }))).toHaveLength(2);
  });

  it("finds an artifact by the Project it was made in, not only by its title", () => {
    expect(
      selectArtifactLibraryEntries(entries, query({ query: "octant" })).map((found) => found.title),
    ).toEqual(["Schema map"]);
  });

  it("narrows by kind and by mode independently", () => {
    expect(selectArtifactLibraryEntries(entries, query({ kind: "diagram" }))).toHaveLength(1);
    expect(selectArtifactLibraryEntries(entries, query({ mode: "work" }))).toHaveLength(1);
    expect(selectArtifactLibraryEntries(entries, query({ kind: "diagram", mode: "work" }))).toEqual(
      [],
    );
  });

  it("keeps the order stable when two artifacts were edited in the same instant", () => {
    const sameInstant = [
      entry({ canvasId: "10000000-0000-4000-8000-00000000000d" as never, title: "Zeta" }),
      entry({ canvasId: "10000000-0000-4000-8000-00000000000c" as never, title: "Alpha" }),
    ] as ReadonlyArray<ArtifactLibraryEntry>;

    expect(selectArtifactLibraryEntries(sameInstant, query()).map((found) => found.title)).toEqual([
      "Alpha",
      "Zeta",
    ]);
  });

  it("matches a tag exactly, and only where the artifact carries it", () => {
    const tagged = [
      entry({ canvasId: "10000000-0000-4000-8000-00000000000d" as never, tags: ["Q4", "Launch"] }),
      entry({ canvasId: "10000000-0000-4000-8000-00000000000c" as never, tags: ["q4"] }),
      entry({ canvasId: "10000000-0000-4000-8000-00000000000e" as never }),
    ] as ReadonlyArray<ArtifactLibraryEntry>;

    expect(selectArtifactLibraryEntries(tagged, query({ tag: "Q4" }))).toHaveLength(1);
    expect(selectArtifactLibraryEntries(tagged, query({ tag: "q4" }))).toHaveLength(1);
    expect(selectArtifactLibraryEntries(tagged, query({ tag: "Absent" }))).toEqual([]);
  });

  it("keeps a Project filter a Project question, so a thread-owned entry matches none", () => {
    // A thread-owned entry omits the Project fields entirely: with
    // exactOptionalPropertyTypes, absence is not an explicit undefined.
    const {
      projectId: _drop,
      projectName: _name,
      ...threadOwned
    } = entry({
      canvasId: "10000000-0000-4000-8000-00000000000c" as never,
      mode: "chat",
      title: "Trip notes",
    });
    const withThreadOwned = [
      entry({ canvasId: "10000000-0000-4000-8000-00000000000d" as never }),
      threadOwned,
    ] as ReadonlyArray<ArtifactLibraryEntry>;

    expect(
      selectArtifactLibraryEntries(
        withThreadOwned,
        query({ projectId: "20000000-0000-4000-8000-000000000001" as never }),
      ),
    ).toHaveLength(1);
  });

  it("still finds a thread-owned entry by its title", () => {
    const {
      projectId: _drop,
      projectName: _name,
      ...threadOwned
    } = entry({
      canvasId: "10000000-0000-4000-8000-00000000000c" as never,
      mode: "chat",
      title: "Trip notes",
    });

    expect(
      selectArtifactLibraryEntries(
        [threadOwned] as ReadonlyArray<ArtifactLibraryEntry>,
        query({ query: "trip" }),
      ),
    ).toHaveLength(1);
  });

  it("counts each tag once per artifact that carries it, alphabetically", () => {
    const tagged = [
      entry({ canvasId: "10000000-0000-4000-8000-00000000000d" as never, tags: ["Q4", "Launch"] }),
      entry({ canvasId: "10000000-0000-4000-8000-00000000000c" as never, tags: ["Q4"] }),
    ] as ReadonlyArray<ArtifactLibraryEntry>;

    expect(artifactTagRoster(tagged)).toEqual([
      { name: "Launch", artifactCount: 1 },
      { name: "Q4", artifactCount: 2 },
    ]);
    expect(artifactTagRoster([entry({})])).toEqual([]);
  });
});

describe("saying how long ago an artifact was edited", () => {
  it.each([
    ["2026-08-18T08:59:40.000Z", "Edited just now"],
    ["2026-08-18T08:45:00.000Z", "Edited 15 minutes ago"],
    ["2026-08-18T06:00:00.000Z", "Edited 3 hours ago"],
    ["2026-08-15T09:00:00.000Z", "Edited 3 days ago"],
    ["2026-06-18T09:00:00.000Z", "Edited 2 months ago"],
    ["2024-08-18T09:00:00.000Z", "Edited 2 years ago"],
  ])("describes %s as %s", (updatedAt, expected) => {
    expect(artifactEditedAgo(updatedAt, "2026-08-18T09:00:00.000Z")).toBe(expected);
  });
});

describe("choosing synced artifacts for a library query", () => {
  const synced = {
    canvasId: "10000000-0000-4000-8000-00000000000c",
    projectName: "Launch",
    computerName: "Studio Mac",
    mode: "work",
    kind: "document",
    title: "Pricing notes",
    versionCount: 1,
    headCount: 1,
    status: "current",
    updatedAt: "2026-08-18T09:00:00.000Z",
  } as unknown as ArtifactLibrarySyncedEntry;

  it("matches mode, kind, and text, including the computer's name", () => {
    expect(selectSyncedArtifactLibraryEntries([synced], query())).toEqual([synced]);
    expect(selectSyncedArtifactLibraryEntries([synced], query({ query: "studio" }))).toEqual([
      synced,
    ]);
    expect(selectSyncedArtifactLibraryEntries([synced], query({ query: "budget" }))).toEqual([]);
    expect(selectSyncedArtifactLibraryEntries([synced], query({ kind: "diagram" }))).toEqual([]);
    expect(selectSyncedArtifactLibraryEntries([synced], query({ mode: "chat" }))).toEqual([]);
  });

  it("matches nothing on the Shared tab or under a Project filter", () => {
    expect(selectSyncedArtifactLibraryEntries([synced], query({ tab: "shared" }))).toEqual([]);
    expect(
      selectSyncedArtifactLibraryEntries(
        [synced],
        query({ projectId: "20000000-0000-4000-8000-000000000001" as never }),
      ),
    ).toEqual([]);
  });

  it("matches nothing under a tag filter, because this host holds none to tag", () => {
    expect(selectSyncedArtifactLibraryEntries([synced], query({ tag: "Launch" }))).toEqual([]);
  });
});

describe("Claude pages in the library", () => {
  const base = {
    url: "https://claude.ai/artifact/deck",
    projectId: "20000000-0000-4000-8000-000000000001" as never,
    projectName: "Storefront",
    mode: "code" as const,
    threadId: "70000000-0000-4000-8000-000000000002",
  };

  it("folds an update into the page it updates and keeps the type and title an earlier publish gave it", () => {
    const [deck] = foldClaudePublishes([
      {
        ...base,
        title: "Pitch",
        artifactType: "Slides",
        account: "claude-work",
        toolCallId: "first",
        publishedAt: "2026-08-18T08:00:00.000Z" as never,
        sequence: 1,
      },
      {
        ...base,
        account: "claude-personal",
        toolCallId: "update",
        publishedAt: "2026-08-18T09:00:00.000Z" as never,
        sequence: 2,
      },
    ]);
    expect(deck).toMatchObject({
      title: "Pitch",
      artifactType: "Slides",
      account: "claude-personal",
      toolCallId: "update",
      versionCount: 2,
    });
  });

  it("shows the update that came last in its thread when a publish and its update share one time", () => {
    const sameTurn = "2026-08-18T08:00:00.000Z" as never;
    const [deck] = foldClaudePublishes([
      { ...base, title: "Draft", toolCallId: "z-publish", publishedAt: sameTurn, sequence: 1 },
      { ...base, title: "Final", toolCallId: "a-update", publishedAt: sameTurn, sequence: 2 },
    ]);
    expect(deck).toMatchObject({ title: "Final", toolCallId: "a-update", versionCount: 2 });
  });

  it("reads a publish that named no type as a plain page", () => {
    const [page] = foldClaudePublishes([
      {
        ...base,
        toolCallId: "only",
        publishedAt: "2026-08-18T08:00:00.000Z" as never,
        sequence: 1,
      },
    ]);
    expect(page).toMatchObject({ title: "Published page", artifactType: "Page" });
    const pages = page === undefined ? [] : [page];
    expect(selectClaudeLibraryEntries(pages, { tab: "shared" })).toEqual([]);
    expect(selectClaudeLibraryEntries(pages, { tab: "all", claudeType: "Page" })).toEqual(pages);
  });
});
