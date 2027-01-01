import { decodeDiagnosticFailureCode, decodeUtcTimestamp } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  endedForLevelChange,
  folderlessAttemptFailureSentence,
  reviewVerdictWords,
  deniedCallReason,
  deniedCallSentence,
  STOPPED_BY_ANOTHER,
  stoppedByAccount,
  stoppedByPerson,
  toolCallDenied,
  toolCallStopped,
  TURN_ENDED_FOR_LEVEL,
  turnDurationLabel,
  turnWorkedFor,
  withoutPersonStop,
} from "./turnOutcomeWords";

const decidedAt = decodeUtcTimestamp("2026-11-14T12:00:00.000Z");

describe("How long a turn ran", () => {
  it("keeps the seconds of a long turn and counts hours in minutes", () => {
    expect(turnDurationLabel(12)).toBe("12s");
    expect(turnDurationLabel(65)).toBe("1m 5s");
    expect(turnDurationLabel(7_380)).toBe("2h 3m");
  });

  it("says it only for a completed turn that took a second or more", () => {
    const start = "2026-11-14T12:00:00.000Z";
    expect(turnWorkedFor("completed", start, "2026-11-14T12:01:05.900Z")).toBe("Worked for 1m 5s");
    expect(turnWorkedFor("completed", start, "2026-11-14T12:02:00.000Z")).toBe("Worked for 2m");
    expect(turnWorkedFor("completed", start, "2026-11-14T12:12:40.000Z")).toBe("Worked for 12m");
    expect(turnWorkedFor("completed", start, "2026-11-14T13:00:20.000Z")).toBe("Worked for 1h");
    expect(turnWorkedFor("completed", start, "2026-11-14T13:05:00.000Z")).toBe("Worked for 1h 5m");
    expect(turnWorkedFor("completed", start, "2026-11-14T12:00:00.900Z")).toBeUndefined();
    expect(turnWorkedFor("failed", start, "2026-11-14T12:01:05.900Z")).toBeUndefined();
    expect(turnWorkedFor("completed", start, "not a date")).toBeUndefined();
  });
});

describe("Why a folderless attempt failed", () => {
  it("prefers the host's own words, then the process's, then the code's sentence", () => {
    const diagnostic = {
      stage: "launch",
      kind: "exited",
      stderrContext: "Provider authentication is required.",
    } as const;
    const failure = { code: decodeDiagnosticFailureCode("rate-limited") };
    expect(
      folderlessAttemptFailureSentence({
        ...failure,
        diagnostic,
        message: "This folder is missing.",
      }),
    ).toBe("This folder is missing.");
    expect(folderlessAttemptFailureSentence({ ...failure, diagnostic })).toBe(
      "Provider authentication is required.",
    );
    expect(folderlessAttemptFailureSentence(failure)).toBe(
      "The provider is rate-limited; retry shortly.",
    );
  });

  it("still says so for a code nobody wrote a sentence for", () => {
    expect(
      folderlessAttemptFailureSentence({ code: decodeDiagnosticFailureCode("some-new-slug") }),
    ).toBe("The turn failed.");
  });
});

describe("What the person stopped", () => {
  it("reads a turn they stopped, and leaves out the sentence its heading says", () => {
    const text = "Code turn was cancelled. The provider may still be working.";
    expect(stoppedByPerson({ status: "interrupted", text })).toBe(true);
    expect(withoutPersonStop(text)).toBe("The provider may still be working.");
    expect(
      stoppedByPerson({
        status: "interrupted",
        text: "The provider attempt was stopped by force.",
      }),
    ).toBe(true);
  });

  it("reads the record of their Stop, whatever reason the host gave, and a Stop before the provider ran", () => {
    const text = "Some of the reply could not be saved.";
    expect(stoppedByPerson({ status: "interrupted", stopRequested: true, text })).toBe(true);
    expect(withoutPersonStop(text)).toBe(text);
    const early = "Code turn was cancelled before provider launch.";
    expect(stoppedByPerson({ status: "interrupted", text: early })).toBe(true);
    expect(withoutPersonStop(early)).toBe("");
    // A Stop asked for as the turn finished or failed did not end it.
    expect(stoppedByPerson({ status: "completed", stopRequested: true, text: "" })).toBe(false);
    expect(stoppedByPerson({ status: "failed", stopRequested: true, text: "" })).toBe(false);
  });

  it.each([
    "Turn was cancelled.",
    "Turn was cancelled before provider launch.",
    "Turn was cancelled during provider acquisition.",
    "Turn was cancelled before provider send.",
    "Code turn was cancelled.",
    "Code turn was cancelled before provider launch.",
    "Code turn was cancelled during provider acquisition.",
    "Code turn was cancelled before provider send.",
    "The provider attempt was stopped by force.",
  ])("recognizes a saved Stop and keeps any remaining explanation for %s", (message) => {
    const text = `${message}\n  More information.`;
    expect(stoppedByPerson({ status: "interrupted", text })).toBe(true);
    expect(withoutPersonStop(text)).toBe("More information.");
    expect(withoutPersonStop(`Earlier: ${message}`)).toBe(`Earlier: ${message}`);
  });

  it("does not take an agent's or the host's Stop for theirs, though a Stop is on record", () => {
    const text = `${STOPPED_BY_ANOTHER} The end of the reply could not be saved.`;
    expect(stoppedByPerson({ status: "interrupted", text })).toBe(false);
    expect(stoppedByPerson({ status: "interrupted", stopRequested: true, text })).toBe(false);
    expect(withoutPersonStop(text)).toBe(text);
  });

  it("does not take another interruption or a failure for a stop", () => {
    expect(stoppedByPerson({ status: "interrupted", text: "Octant restarted." })).toBe(false);
    expect(stoppedByPerson({ status: "failed", text: "Code turn was cancelled." })).toBe(false);
  });

  it("tells a call that Stop ended from one that failed", () => {
    const summary = "App-managed action was cancelled.";
    expect(toolCallStopped({ state: "failed", summary })).toBe(true);
    expect(toolCallStopped({ state: "failed", summary: "exit 1" })).toBe(false);
    expect(toolCallStopped({ state: "failed" })).toBe(false);
    expect(toolCallStopped({ state: "completed", summary })).toBe(false);
  });

  it("tells a call that was denied from one that failed, and keeps the reason given", () => {
    expect(deniedCallSentence()).toBe("Denied, so it did not run.");
    expect(deniedCallSentence("  ")).toBe("Denied, so it did not run.");
    const summary = deniedCallSentence("Use the staging\n database.");
    expect(summary).toBe("Denied, so it did not run. Reason: Use the staging database.");
    expect(toolCallDenied({ state: "failed", summary })).toBe(true);
    expect(toolCallDenied({ state: "failed", summary: "Tool failed." })).toBe(false);
    expect(toolCallDenied({ state: "failed" })).toBe(false);
    expect(toolCallDenied({ state: "completed", summary })).toBe(false);
    expect(deniedCallReason(summary)).toBe("Use the staging database.");
    expect(deniedCallReason(deniedCallSentence())).toBeUndefined();
    expect(deniedCallReason(deniedCallSentence("é".repeat(300)))).toBe(`${"é".repeat(239)}…`);
  });
});

describe("A reviewer's verdict", () => {
  it("is named as the reviewer that gave it", () => {
    const shield = {
      reviewer: "octant-shield",
      stage: "deny-rule",
      reason: "It deletes files outside the Project.",
      latencyMs: 4,
      decidedAt,
    } as const;
    expect(reviewVerdictWords({ ...shield, verdict: "allow" })).toBe("Octant Shield allowed");
    expect(reviewVerdictWords({ ...shield, verdict: "ask" })).toBe("Octant Shield asked you");
    expect(reviewVerdictWords({ ...shield, verdict: "deny" })).toBe("Octant Shield denied");
    expect(reviewVerdictWords({ reviewer: "provider", verdict: "deny", decidedAt })).toBe(
      "Denied by the provider's review",
    );
  });
});

describe("a turn the person's yes ended", () => {
  it("is told apart from a turn that was cut off", () => {
    for (const text of Object.values(TURN_ENDED_FOR_LEVEL)) {
      expect(endedForLevelChange({ status: "interrupted", text: `${text} Part was lost.` })).toBe(
        true,
      );
      expect(endedForLevelChange({ status: "failed", text })).toBe(false);
    }
    expect(endedForLevelChange({ status: "interrupted", text: "The host stopped." })).toBe(false);
    expect(endedForLevelChange({ status: "interrupted", text: undefined })).toBe(false);
  });
});

describe("A turn the account stopped", () => {
  it("knows a billing problem and a missing sign-in from any other failure", () => {
    expect(stoppedByAccount("Claude reported a billing problem on this account.")).toBe(true);
    expect(stoppedByAccount("Claude authentication is required.")).toBe(true);
    expect(stoppedByAccount("Claude execution failed.")).toBe(false);
  });
});
