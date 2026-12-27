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
