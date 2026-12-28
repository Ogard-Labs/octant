import { describe, expect, it } from "vitest";
import {
  connectLibraryCodeWords,
  connectLibraryRefusalWords,
  connectLibraryStandingWords,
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
