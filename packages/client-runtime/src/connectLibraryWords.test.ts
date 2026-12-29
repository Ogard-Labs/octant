import { describe, expect, it } from "vitest";
import {
  connectLibraryArtifactName,
  connectLibraryCodeWords,
  connectLibraryDeletionAsks,
  connectLibraryDeletionWords,
  connectLibraryNotHereWords,
  connectLibraryNothingListed,
  connectLibraryOtherRoom,
  connectLibraryRefusalWords,
  connectLibraryRoomWords,
  connectLibraryStandingWords,
  connectLibraryVersionsWords,
  connectLibraryWaitsFor,
} from "./connectLibraryWords";

const STUDIO = { member: "aa".repeat(32), standing: "needs-keys" } as never;

describe("how the artifacts on Octant Connect stand", () => {
  it("names the computer that it waits for", () => {
    const status = { standing: "needs-keys", waiting: 0, computers: [STUDIO] } as const;
    expect(connectLibraryWaitsFor(status)).toBe(STUDIO);
    expect(connectLibraryStandingWords(status, "Studio").detail).toBe(
      "Waiting for Studio to let this computer read what is there. Open Octant on it.",
    );
    expect(connectLibraryStandingWords(status).detail).toContain("another of your computers");
    const isWell = { standing: "in-step", computers: [{ ...status, standing: "in-step" }] };
    expect(connectLibraryWaitsFor(isWell as never)).toBeUndefined();
  });

  it("says how far reading has come, and how much waits to be sent", () => {
    const reading = { standing: "reading", waiting: 0 } as const;
    expect(connectLibraryStandingWords(reading).detail).toBe(
      "Reading what your other computers sent.",
    );
    expect(
      connectLibraryStandingWords({ ...reading, reading: { done: 12, total: 340 } }).detail,
    ).toBe("Reading what your other computers sent, 12 of 340.");
    const sending = { standing: "sending", waiting: 1 } as const;
    expect(connectLibraryStandingWords(sending).detail).toBe("Sending 1 change.");
    expect(connectLibraryStandingWords({ ...sending, waiting: 1_204 }).detail).toBe(
      "Sending 1,204 changes.",
    );
  });

  it("says why nothing syncs, in the words of the refusal", () => {
    expect(
      connectLibraryStandingWords({ standing: "trouble", waiting: 0, problem: "clock-differs" }),
    ).toMatchObject({ tone: "held", detail: connectLibraryRefusalWords("clock-differs") });
    expect(
      connectLibraryStandingWords({ standing: "trouble", waiting: 1, problem: "clock-differs" })
        .detail,
    ).toBe(`${connectLibraryRefusalWords("clock-differs")} 1 change waits on this computer.`);
    // What goes wrong on this computer is not laid on Octant Connect.
    expect(
      connectLibraryStandingWords({ standing: "trouble", waiting: 2, problem: "library-failed" }),
    ).toEqual({
      tone: "held",
      state: "Not syncing",
      detail:
        "Something went wrong on this computer. Check that its disk has room, and restart Octant if this stays. 2 changes wait on this computer.",
    });
    // Signing in has another sentence for the same kind.
    expect(connectLibraryRefusalWords("not-offered")).toContain("does not keep artifacts");
  });
});

describe("pictures, videos and fonts that are not where they should be", () => {
  const MB = 1024 ** 2;
  const said = (
    enclosures: Parameters<typeof connectLibraryStandingWords>[0]["enclosures"],
    standing: "in-step" | "sending" | "full" = "in-step",
    waiting = 0,
  ) => connectLibraryStandingWords({ standing, waiting, ...(enclosures && { enclosures }) });

  it("says that all is well only when they are there too", () => {
    expect(said(undefined)).toMatchObject({ tone: "well", state: "Up to date" });
    expect(said({ toCome: { things: 5, bytes: 300 * MB } })).toEqual({
      tone: "going",
      state: "Receiving",
      detail:
        "Changes to artifacts are here. 5 pictures, videos and fonts (300.0 MB) are still to come from your other computers, which send while Octant is open on them.",
    });
    expect(said({ toCome: { things: 1, bytes: 3 * MB } }).detail).toContain(
      "1 picture, video or font (3.0 MB) is still to come",
    );
  });

  it("says what a person has to make room for, and where", () => {
    expect(said({ withoutRoom: { things: 5, bytes: 300 * MB } })).toEqual({
      tone: "held",
      state: "No room left",
      detail:
        "Changes to artifacts are sent. 5 pictures, videos and fonts (300.0 MB) wait on this computer until there is room on Octant Connect.",
    });
    expect(said({ toCome: { things: 2, bytes: 2_000 * MB }, isDiskFull: true })).toMatchObject({
      tone: "held",
      detail:
        "This computer has too little free space for 2 pictures, videos and fonts (2.0 GB) that your other computers sent.",
    });
    const unkept = { things: 1, bytes: 3 * MB };
    expect(said({ unkept })).toEqual({
      tone: "held",
      state: "Disk nearly full",
      detail: "This computer has too little free space to send 1 picture, video or font (3.0 MB).",
    });
    const toCome = { things: 2, bytes: 2_000 * MB };
    expect(said({ toCome, isDiskFull: true, unkept }).detail).toBe(
      "This computer has too little free space for 2 pictures, videos and fonts (2.0 GB) that your other computers sent, and to send 1 picture, video or font (3.0 MB).",
    );
    const full = said({ withoutRoom: { things: 1, bytes: 40 * 1024 } }, "full", 3);
    expect(full.detail).toBe(
      "3 changes wait on this computer until there is room on Octant Connect. So does 1 picture, video or font (40 KB).",
    );
  });

  it("counts them after the changes that go first", () => {
    const toSend = { things: 1_204, bytes: 90 * MB };
    expect(said({ toSend }, "sending").detail).toBe(
      "Sending 1,204 pictures, videos and fonts (90.0 MB).",
    );
    expect(said({ toSend }, "sending", 3).detail).toBe(
      "Sending 3 changes, and then 1,204 pictures, videos and fonts (90.0 MB).",
    );
    expect(said(undefined, "sending").detail).toBe("Sending what is on this computer.");
  });
});

it("says how much waits while nothing new is let in", () => {
  const detail = (standing: "full" | "paused", waiting: number) =>
    connectLibraryStandingWords({ standing, waiting }).detail;
  expect(detail("full", 0)).toBe(
    "New changes wait on this computer until there is room on Octant Connect.",
  );
  expect(detail("full", 1_204)).toBe(
    "1,204 changes wait on this computer until there is room on Octant Connect.",
  );
  expect(detail("paused", 3)).toMatch(/right now\. 3 changes wait on this computer\.$/);
});

it("says how much waits for whatever else stands in the way", () => {
  const standings = [
    "reading",
    "signed-out",
    "trouble",
    "needs-digits",
    "needs-keys",
    "needs-list",
    "missing",
  ] as const;
  for (const standing of standings) {
    const detail = (waiting: number) => connectLibraryStandingWords({ standing, waiting }).detail;
    expect(detail(3)).toBe(`${detail(0)} 3 changes wait on this computer.`);
  }
});

describe("a recovery code", () => {
  const day = () => "22 December";
  it("is well while it would bring back what is here", () => {
    const code = { kind: "stands", on: "Studio", at: "2026-12-22T12:00:00.000Z" } as never;
    expect(
      connectLibraryCodeWords({ ...(code as object), reaches: true } as never, {
        alone: false,
        day,
      }),
    ).toEqual({
      ok: true,
      state: "In use",
      detail: "Made on Studio, 22 December.",
    });
    expect(
      connectLibraryCodeWords({ ...(code as object), reaches: false } as never, {
        alone: false,
        day,
      }),
    ).toMatchObject({
      ok: false,
      state: "Out of date",
      detail: expect.stringContaining("Make a new one."),
    });
  });

  it("is not called one that is in use before the service has it", () => {
    expect(connectLibraryCodeWords({ kind: "waits" }, { alone: true, day })).toMatchObject({
      ok: false,
      state: "Not in use yet",
    });
  });

  it("says that this computer is the only way in while there is none", () => {
    expect(connectLibraryCodeWords({ kind: "none" }, { alone: true, day }).detail).toMatch(
      /^This computer is the only way in\./,
    );
    expect(
      connectLibraryCodeWords({ kind: "none", gone: "taken-off" }, { alone: false, day }).detail,
    ).toBe(
      "The last code went with a computer that you took off. If you lose all your computers, nobody can open your artifacts there.",
    );
  });
});

describe("room on Octant Connect", () => {
  const MB = 1024 ** 2;
  const space = { bytes: 82 * MB, mostBytes: 100 * MB };

  it("is nothing to speak of before four fifths of it is used", () => {
    expect(connectLibraryRoomWords(space)).toBeUndefined();
  });

  it("says how much is left, and what happens when it is used up", () => {
    const low = connectLibraryRoomWords({ ...space, level: "low" });
    expect(low?.state).toBe("Nearly full");
    expect(low?.detail).toBe(
      "18.0 MB is left for your artifacts. After that, new versions wait on the computer that made them.",
    );
    const full = connectLibraryRoomWords({ ...space, bytes: 101 * MB, level: "full" });
    expect(full?.state).toBe("Full");
    expect(full?.detail).toContain("Delete an artifact from Octant Connect to make room.");
    expect(full?.title).not.toBe(low?.title);
  });

  const canvasId = "10000000-0000-4000-8000-000000000001" as never;
  const launch = { canvasId, title: "Launch review", versions: 3, mark: "m", bytes: 14.2 * MB };

  it("calls an artifact by its title, and says why one has none", () => {
    expect(connectLibraryArtifactName(launch)).toBe("Launch review");
    const { title: _, ...unnamed } = launch;
    expect(connectLibraryArtifactName(unnamed)).toBe("Not on this computer");
    expect(connectLibraryArtifactName({ ...unnamed, isPurged: true })).toBe(
      "Deleted for good on this computer",
    );
    expect(connectLibraryVersionsWords(launch)).toBe("3 versions");
    expect(connectLibraryVersionsWords({ ...launch, versions: 1 })).toBe("1 version");
  });

  it("says what goes and what stays before an artifact is deleted from there", () => {
    const { detail, title } = connectLibraryDeletionAsks(launch);
    expect(title).toBe("Delete “Launch review” from Octant Connect?");
    expect(detail).toBe(
      "All 3 versions there go, with their comments and what they show, which makes 14.2 MB of room. Your computers keep what they have and show it as deleted. Restoring or changing it sends it again. Backups of Octant Connect may keep it a while longer, still locked.",
    );
    const { title: _, ...unnamed } = launch;
    const last = connectLibraryDeletionAsks({ ...unnamed, isPurged: true, versions: 1 });
    expect(last.title).toBe("Delete this artifact from Octant Connect?");
    expect(last.detail).toContain("The one version there goes, with its comments");
    expect(last.detail).toContain(
      "It is not on this computer. Your other computers keep what they have",
    );
    expect(connectLibraryDeletionAsks({ ...launch, versions: 0 }).detail).toContain(
      "What is there of it goes",
    );
  });

  it("promises no room where what says that it was deleted takes as much", () => {
    for (const bytes of [100, 4096]) {
      expect(connectLibraryDeletionAsks({ ...launch, bytes }).detail).not.toContain("room");
    }
    expect(connectLibraryDeletionAsks({ ...launch, bytes: 8192 }).detail).toContain(
      "which makes 4 KB of room",
    );
  });

  it("says what became of it, and names it", () => {
    expect(connectLibraryDeletionWords("done", launch)).toEqual({
      tone: "well",
      detail: "“Launch review” is deleted from Octant Connect.",
    });
    expect(connectLibraryDeletionWords("waits", {}).detail).toBe(
      "The artifact is deleted as soon as Octant Connect answers. Until then it still takes up room there.",
    );
    expect(connectLibraryDeletionWords("partly", launch)).toEqual({
      tone: "held",
      detail:
        "Some of “Launch review” is still there. Another computer sent that, and only “Delete everything” on that computer removes it.",
    });
  });

  it("adds up what is no artifact on the list, and leaves out what is nothing", () => {
    const room = { artifacts: [launch], ownBytes: 24 * 1024, goingBytes: 0, shutBytes: 0 };
    expect(connectLibraryOtherRoom(room)).toEqual([
      { label: "Keys, and notes about what was deleted", bytes: 24 * 1024 },
    ]);
    const others = { artifacts: 1, bytes: 4096 };
    const some = { goingBytes: 1, keptBytes: 2, shutBytes: 3 };
    const all = connectLibraryOtherRoom({ ...room, ...some, others });
    expect(all.map(({ bytes }) => bytes)).toEqual([4096, 1, 2, 3, 24 * 1024]);
    expect(all[0]?.label).toBe("1 smaller artifact");
    expect(all[1]?.label).toBe("Deleted, but still there");
    expect(all[2]?.label).toContain("only the computer that sent it");
    const many = connectLibraryOtherRoom({ ...room, others: { ...others, artifacts: 1_204 } });
    expect(many[0]?.label).toBe("1,204 smaller artifacts");
  });

  it("does not say that nothing is there where this computer cannot read it", () => {
    const none = { artifacts: [], ownBytes: 0, goingBytes: 0, shutBytes: 0 };
    expect(connectLibraryNothingListed(none)).toContain("None of your artifacts");
    expect(connectLibraryNothingListed({ ...none, shutBytes: 4096 })).toContain("cannot read");
  });
});

describe("what a person may lose with everything there", () => {
  const LOST = "Whatever is on none of your computers is lost.";
  const library = {
    standing: "in-step",
    offered: true,
    waiting: 0,
    space: { bytes: 5 * 1024 ** 2, mostBytes: 100 * 1024 ** 2 },
    computers: [{ standing: "in-step" }, { standing: "none" }],
    code: { kind: "none" },
    earlier: 0,
  };
  const says = (change: object) => connectLibraryNotHereWords({ ...library, ...change } as never);

  it("is nothing where this computer has all of it, or nothing is kept there", () => {
    for (const standing of ["in-step", "sending", "full", "paused"]) {
      expect(says({ standing })).toBeUndefined();
    }
    expect(says({ standing: "off", offered: false })).toBeUndefined();
    expect(says({ standing: "off", space: { ...library.space, bytes: 0 } })).toBeUndefined();
  });

  it("is said where sync is off here", () => {
    expect(says({ standing: "off" })).toBe(
      `5.0 MB of artifacts is kept there, and artifact sync is off on this computer. ${LOST}`,
    );
  });

  it.each([
    ["it still reads what others sent", { standing: "reading" }],
    ["it has no keys yet", { standing: "needs-keys" }],
    ["rows of an earlier list are there", { earlier: 2 }],
    ["pictures are still on their way", { enclosures: { toCome: { count: 1, bytes: 9 } } }],
    [
      "changes of another computer are missing",
      { computers: [{ standing: "in-step", missing: 3 }] },
    ],
    ["another computer waits for keys", { computers: [{ standing: "needs-keys" }] }],
  ])("is said while %s", (_why, change) => {
    expect(says(change)).toBe(
      `5.0 MB of artifacts is kept there, and this computer may not have all of it. ${LOST}`,
    );
  });

  it("is said where this computer cannot tell", () => {
    const words = `Octant cannot tell whether this computer has every artifact that is kept there. ${LOST}`;
    expect(says({ space: undefined })).toBe(words);
    expect(connectLibraryNotHereWords(undefined)).toBe(words);
  });
});
