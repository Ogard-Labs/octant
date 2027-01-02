import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  HARNESS_CARD_NAME,
  accountMenuName,
  assertFixedFolderStageReceipt,
  codeFolderDialogReady,
  controlName,
  endpointContinueReady,
  endpointNextReady,
  hasNamedControl,
  newThreadEntryReady,
  noProjectPickerReady,
  ownedProjectBindingEvidence,
  projectFolderOptionShown,
  settingsBackReady,
  waitForStartupControls,
  windowButtonsOnly,
} from "./smoke-packaged-browser-owner-native";

// The macOS job builds several Swift helpers at once, and on 2026-12-15 a cold
// typecheck of this controller ran past 30 s there while they compiled.
const SWIFT_COMPILE_TIMEOUT_MS = 120_000;
// Typecheck, compile, and run, each at its own limit.
const SWIFT_HARNESS_TEST_TIMEOUT_MS = 2 * SWIFT_COMPILE_TIMEOUT_MS + 30_000;

// Compiles the Swift controller's pure helpers, everything above its entry
// point, with a harness body that prints "ok" when its expectations hold.
const runSwiftHelperHarness = async (body: string): Promise<string> => {
  const swiftSource = fileURLToPath(new URL("./packaged-browser-owner-ax.swift", import.meta.url));
  const directory = await mkdtemp(join(tmpdir(), "octant-ax-helper-test."));
  try {
    // Verify the unmodified production Swift controller still typechecks cleanly.
    execFileSync("/usr/bin/xcrun", ["swiftc", "-typecheck", swiftSource], {
      stdio: "pipe",
      timeout: SWIFT_COMPILE_TIMEOUT_MS,
    });
    const fullSource = await readFile(swiftSource, "utf8");
    const entryOffset = fullSource.indexOf("// Owned-runner native UI QA.");
    expect(entryOffset).toBeGreaterThan(0);
    const harnessPath = join(directory, "main.swift");
    const binaryPath = join(directory, "ax-helper-tests");
    await writeFile(
      harnessPath,
      `${fullSource.slice(0, entryOffset)}\n${String.raw`
func expect(_ condition: Bool, _ message: String) {
    if !condition {
        fputs("FAIL: \(message)\n", stderr)
        exit(1)
    }
}
`}\n${body}\nprint("ok")\n`,
      "utf8",
    );
    execFileSync("/usr/bin/xcrun", ["swiftc", harnessPath, "-o", binaryPath], {
      stdio: "pipe",
      timeout: SWIFT_COMPILE_TIMEOUT_MS,
    });
    return execFileSync(binaryPath, [], { encoding: "utf8", timeout: 10_000 }).trim();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const pickerGoReceipt = (overrides?: Readonly<Record<string, unknown>>): string =>
  JSON.stringify({
    capturedPid: 4242,
    capturedIdentityMatched: true,
    directoryLabelsRead: false,
    readErrors: 2,
    nativeErrors: [
      { stage: "picker-focus", status: -25202 },
      { stage: "focus-ancestor-parent", status: -25202 },
    ],
    fixedFolder: {
      status: "completed",
      goDispatched: true,
      postGoOriginalChooserObserved: true,
      postGoPollAttempts: 3,
      postGoTransientInvalidElementErrors: 2,
      fixtureIdentityMatched: true,
      rawValueCaptured: false,
      codeSigningVerified: true,
      fixedOwnedFieldValueCompared: true,
      fixedOwnedFieldValueMatched: true,
      ...overrides,
    },
  });

describe("packaged Browser owner native smoke", () => {
  it("leaves Settings by its one Back button", () => {
    const settings = "AXHeading | Settings |  | \nAXButton | Models |  | ";
    for (const row of ["AXButton | Back |  | ", "AXButton | Back | Back | "]) {
      expect(settingsBackReady(`${settings}\n${row}`)).toBe(true);
      expect(settingsBackReady(`${row}\n${row}`)).toBe(false);
    }
    expect(settingsBackReady(settings)).toBe(false);
    expect(settingsBackReady("AXButton | Back to threads |  | ")).toBe(false);
  });

  it("finds the one New thread button in either Electron shape", () => {
    for (const row of ["AXButton |  | New thread | ", "AXButton | New thread | New thread | "]) {
      expect(newThreadEntryReady(`${row}\nAXButton | Home | Home | `)).toBe(true);
      expect(newThreadEntryReady(`${row}\nAXButton | New coordinator |  | `)).toBe(true);
      expect(newThreadEntryReady(`${row}\n${row}`)).toBe(false);
    }
  });

  it("requires the exact New thread button", () => {
    expect(newThreadEntryReady("AXButton | Work |  | ")).toBe(false);
    expect(newThreadEntryReady("AXButton |  | New thread options | ")).toBe(false);
    expect(newThreadEntryReady("AXPopUpButton |  | New thread | ")).toBe(false);
    expect(newThreadEntryReady("AXButton | New chat | New thread | ")).toBe(false);
  });

  it("finds the account menu whether its name is read as the description alone or as the title too", () => {
    const name = "Account menu, Set your name";
    // Electron 43 left the title empty; Electron 45 repeats the name there.
    expect(accountMenuName(`AXButton | Home | Home | \nAXPopUpButton |  | ${name} | `)).toBe(name);
    expect(accountMenuName(`AXButton | Home | Home | \nAXPopUpButton | ${name} | ${name} | `)).toBe(
      name,
    );
  });

  it("does not take another pop-up or a button with a different title for the account menu", () => {
    expect(accountMenuName("AXPopUpButton | More destinations | More destinations | ")).toBe(
      undefined,
    );
    expect(accountMenuName("AXButton |  | Account menu, Set your name | ")).toBe(undefined);
    expect(accountMenuName("AXPopUpButton | Settings | Account menu, Set your name | ")).toBe(
      undefined,
    );
  });

  const windowRows = Array<string>(3).fill("AXButton |  |  | ").join("\n");
  it("recognizes only the three anonymous window buttons as a missing renderer", () => {
    expect(windowButtonsOnly(windowRows)).toBe(true);
    expect(accountMenuName(windowRows)).toBeUndefined();
    expect(windowButtonsOnly("")).toBe(false);
    expect(windowButtonsOnly(`${windowRows}\nAXButton | Skip setup |  | `)).toBe(false);
    expect(windowButtonsOnly(`${windowRows}\nAXPopUpButton |  | Account menu, Ada | `)).toBe(false);
    expect(windowButtonsOnly(windowRows.replace("AXButton |  |", "AXButton | Home |"))).toBe(false);
  });

  it.each([
    ["onboarding", "AXButton | Skip setup |  | "],
    ["restarted-window", "AXPopUpButton |  | Account menu, Ada | "],
  ] as const)(
    "requests AX again only for a stable window without %s controls",
    async (stage, control) => {
      const initialize = vi.fn(async () => "initialized");
      const wait = vi.fn(
        async (name: string, ready: (s: string) => boolean, bound: number, settleMs: number) => {
          expect(name).toBe(stage);
          expect(settleMs).toBe(500);
          expect(bound).toBeLessThanOrEqual(45_000);
          expect(ready("")).toBe(false);
          expect(ready(control)).toBe(true);
          if (ready(windowRows)) return windowRows;
          expect(initialize).toHaveBeenCalledOnce();
          return control;
        },
      );
      await waitForStartupControls(stage, wait, initialize);
      expect(wait).toHaveBeenCalledTimes(2);
      expect(initialize).toHaveBeenCalledOnce();
    },
  );

  it("leaves a ready renderer alone and fails if the window buttons persist after recovery", async () => {
    const initialize = vi.fn(async () => "initialized");
    await waitForStartupControls(
      "onboarding",
      async () => "AXButton | Skip setup |  | ",
      initialize,
    );
    expect(initialize).not.toHaveBeenCalled();
    await expect(
      waitForStartupControls(
        "onboarding",
        async (_, ready) => {
          if (ready(windowRows)) return windowRows;
          throw Error("Native onboarding did not settle.");
        },
        initialize,
      ),
    ).rejects.toThrow("Native onboarding did not settle.");
    expect(initialize).toHaveBeenCalledOnce();
  });

  it("reads one name from a row whether it is the title, the description, or both", () => {
    // A name from content is the title; an aria-label was the description alone
    // in Electron 43 and is both in Electron 45.
    expect(controlName("AXButton | Choose a folder |  | ")).toBe("Choose a folder");
    expect(controlName("AXButton |  | New thread | ")).toBe("New thread");
    expect(controlName("AXButton | New thread | New thread | ")).toBe("New thread");
    expect(controlName("AXButton |  |  | ")).toBe(undefined);
    expect(controlName("AXPopUpButton | Settings | Account menu, Set your name | ")).toBe(
      undefined,
    );
  });

  it("finds a named control only under its own role and exact name, in either shape", () => {
    for (const row of [
      "AXButton | New thread |  | ",
      "AXButton |  | New thread | ",
      "AXButton | New thread | New thread | ",
    ])
      expect(hasNamedControl(`AXButton | Home |  | \n${row}`, "AXButton", "New thread")).toBe(true);
    expect(hasNamedControl("AXCheckBox | New thread |  | ", "AXButton", "New thread")).toBe(false);
    expect(hasNamedControl("AXButton | New thread options |  | ", "AXButton", "New thread")).toBe(
      false,
    );
    // The endpoint fields' row title is their associated label.
    expect(hasNamedControl("AXTextField | Name |  | ", "AXTextField", "Name")).toBe(true);
    expect(hasNamedControl("AXTextField | Name | Name | ", "AXTextField", "Name")).toBe(true);
  });

  it("sees the endpoint's single ready Continue button whether its name is the title or the description", () => {
    for (const row of [
      "AXButton | Continue |  |  | readiness:true",
      "AXButton |  | Continue |  | readiness:true",
      "AXButton | Continue | Continue |  | readiness:true",
    ]) {
      expect(endpointContinueReady(`AXButton | Back |  | \n${row}`)).toBe(true);
      expect(endpointContinueReady(row.replace("readiness:true", "readiness:unknown"))).toBe(false);
      expect(endpointContinueReady(`${row}\n${row}`)).toBe(false);
    }
    expect(
      endpointContinueReady("AXButton | Continue and verify tools |  |  | readiness:true"),
    ).toBe(false);
  });

  it("sees Add provider's Next only once it is the single enabled one", () => {
    expect(
      endpointNextReady("AXButton | Cancel |  | \nAXButton | Next |  |  | readiness:true"),
    ).toBe(true);
    expect(endpointNextReady("AXButton | Next |  |  | readiness:false")).toBe(false);
    expect(endpointNextReady("AXButton | Next |  |  | readiness:unknown")).toBe(false);
    expect(endpointNextReady("AXButton | Next | ")).toBe(false);
    expect(endpointNextReady("AXButton | Continue |  |  | readiness:true")).toBe(false);
  });

  it("waits for Code's single No Project picker, which Chat's start has without an access level", () => {
    const access = "AXPopUpButton |  | Access: Ask first | ";
    for (const row of [
      "AXPopUpButton |  | Project: No Project | ",
      "AXPopUpButton | Project: No Project | Project: No Project | ",
    ]) {
      expect(noProjectPickerReady(`${row}\nAXButton | Create thread |  | `)).toBe(false);
      expect(noProjectPickerReady(`${row}\nAXButton |  | Access: Ask first | `)).toBe(false);
      expect(noProjectPickerReady(`${row}\n${access}`)).toBe(true);
      expect(noProjectPickerReady(`${row}\n${access}\n${access}`)).toBe(false);
      expect(noProjectPickerReady(`${row}\n${row}\n${access}`)).toBe(false);
      expect(noProjectPickerReady(`${row}\n${access}\nAXPopUpButton |  | Project: Alpha | `)).toBe(
        false,
      );
    }
  });

  it("rejects other Project states, wrong roles and conflicting picker names", () => {
    for (const row of [
      "AXPopUpButton | More destinations | More destinations | ",
      "AXPopUpButton | Project: Alpha | Project: Alpha | ",
      "AXPopUpButton |  | Project: No project | ",
      "AXPopUpButton |  | Project: Choose a Project | ",
      "AXButton | Project: No Project | Project: No Project | ",
      "AXPopUpButton | Project | Project: No Project | ",
    ])
      expect(noProjectPickerReady(`${row}\nAXPopUpButton |  | Access: Ask first | `)).toBe(false);
  });

  it("sees the Project menu's create row as a menu item on Electron 43 and as static text on Electron 45", () => {
    const option = "Add Project from folder…";
    const picker = "AXPopUpButton | Project: No Project | Project: No Project | ";
    expect(projectFolderOptionShown(`${picker}\nAXMenuItem | ${option} |  | `)).toBe(true);
    expect(projectFolderOptionShown(`${picker}\nAXStaticText | ${option} |  | `)).toBe(true);
    expect(projectFolderOptionShown(`AXButton | ${option} |  | `)).toBe(false);
    expect(projectFolderOptionShown(picker)).toBe(false);
  });

  it("requires the Code folder dialog before requesting the native chooser", () => {
    const fields = "AXTextField | Project name |  | \nAXButton | Choose a folder |  | ";
    const git = "AXCheckBox | Initialize as a Git repository |  | ";
    expect(codeFolderDialogReady(fields)).toBe(false);
    expect(codeFolderDialogReady(git)).toBe(false);
    expect(codeFolderDialogReady(`${fields}\n${git}`)).toBe(true);
  });

  it("waits for exactly one checkout Project with the owned name and root and omits raw values", () => {
    const root = "/fixture/home/owned-browser-project";
    const row = {
      project_type: "code",
      project_name: "owned-browser-project",
      root,
      global_sequence: 42,
    };
    expect(ownedProjectBindingEvidence([], root)).toBeUndefined();
    expect(ownedProjectBindingEvidence([row], root)).toEqual({
      projectType: "code",
      exactOwnedRootMatched: true,
      expectedNameMatched: true,
      eventCount: 1,
      globalSequence: 42,
      journalReadOnly: true,
      rawValueCaptured: false,
    });
    for (const rows of [
      [row, row],
      [{ ...row, project_type: "work" }],
      [{ ...row, project_name: "other" }],
      [{ ...row, root: `${root}/other` }],
      [{ ...row, global_sequence: 0 }],
    ])
      expect(() => ownedProjectBindingEvidence(rows, root)).toThrow("no effect replay");
  });

  it.runIf(process.platform === "darwin")(
    "reveals New thread, reads the create row once in either Electron and clicks Add Project without AXPress",
    async () => {
      expect(
        await runSwiftHelperHarness(String.raw`
expect(revealTitles.contains("New thread"), "the sidebar's New thread button must be revealable")
expect(revealTitles.contains("Choose a folder"), "the Code folder button must be revealable")
expect(revealTitles.isSuperset(of: ["Add provider", ${JSON.stringify(HARNESS_CARD_NAME)}]),
    "Add provider and its Octant Harness card must be revealable")
expect(revealTitles.isDisjoint(with: ["Work", "In a folder", "New thread options"]),
    "the former mode controls and the options menu must stay out of the reveal list")

let option = "Add Project from folder…"
var valueReads = 0
func counted(_ text: String) -> String { valueReads += 1; return text }

// Electron 43 exposed a list box option as AXMenuItem; Electron 45 as AXStaticText.
for role in ["AXMenuItem", "AXStaticText"] {
    expect(isListBoxOptionNamed(option, role: role, insideListBox: true, insideMatchedOption: false,
        title: "", description: "", value: counted(option)), "\(role) option inside a list box should match")
    // Its text child repeats the name and must not be a second match.
    expect(!isListBoxOptionNamed(option, role: "AXStaticText", insideListBox: true, insideMatchedOption: true,
        title: "", description: "", value: counted(option)), "text inside a matched \(role) option must not match again")
}
expect(!isListBoxOptionNamed(option, role: "AXStaticText", insideListBox: true, insideMatchedOption: false,
    title: "", description: "", value: counted("No Project")), "another option must not match")
expect(!isListBoxOptionNamed(option, role: "AXButton", insideListBox: true, insideMatchedOption: false,
    title: "", description: "", value: counted(option)), "a button is not a list box option")
expect(!isListBoxOptionNamed(option, role: "AXMenuItem", insideListBox: true, insideMatchedOption: false,
    title: "Settings", description: "", value: counted(option)), "a titled menu item is not the option")

// Static text outside a list box is never read.
valueReads = 0
expect(!isListBoxOptionNamed(option, role: "AXStaticText", insideListBox: false, insideMatchedOption: false,
    title: "", description: "", value: counted(option)), "static text outside a list box must not match")
expect(valueReads == 0, "static text outside a list box must not be read")

// Electron 43 listed AXPress first; Electron 45 does not list it at all.
expect(fixedFolderButtonActionable(enabled: true, actionNames: ["AXPress", "AXShowMenu", "AXScrollToVisible"]),
    "Electron 43 button should be actionable")
expect(fixedFolderButtonActionable(enabled: true, actionNames: ["AXShowMenu", "AXScrollToVisible"]),
    "Electron 45 button without AXPress should be actionable")
expect(!fixedFolderButtonActionable(enabled: false, actionNames: ["AXPress"]), "a disabled button must refuse")
expect(!fixedFolderButtonActionable(enabled: true, actionNames: nil), "unreadable action names must refuse")
expect(!fixedFolderButtonActionable(enabled: true, actionNames: Array(repeating: "AXShowMenu", count: 33)),
    "too many action names must refuse")

expect(controlName(title: "Continue", description: "") == "Continue", "name from content")
expect(controlName(title: "", description: "Continue") == "Continue", "Electron 43 aria-label")
expect(controlName(title: "Continue", description: "Continue") == "Continue", "Electron 45 aria-label")
expect(controlName(title: "Continue", description: "Close") == nil, "two different texts name nothing")
`),
      ).toBe("ok");
    },
    SWIFT_HARNESS_TEST_TIMEOUT_MS,
  );

  it("accepts a post-Return folder receipt that completed after transient invalid-element reads", () => {
    expect(() =>
      assertFixedFolderStageReceipt("picker-go-owned-location", 4242, pickerGoReceipt()),
    ).not.toThrow();
  });

  it("refuses a post-Return folder receipt that stopped unconfirmed or never observed the chooser sheet", () => {
    expect(() =>
      assertFixedFolderStageReceipt(
        "picker-go-owned-location",
        4242,
        pickerGoReceipt({ status: "go-dispatched-shape-unconfirmed" }),
      ),
    ).toThrow("Owned-folder command refused or remained uncertain; no replay.");
    expect(() =>
      assertFixedFolderStageReceipt(
        "picker-go-owned-location",
        4242,
        pickerGoReceipt({ postGoOriginalChooserObserved: false }),
      ),
    ).toThrow("Post-Return poll did not observe the original chooser sheet; no replay.");
    expect(() =>
      assertFixedFolderStageReceipt("picker-go-owned-location", 9999, pickerGoReceipt()),
    ).toThrow("Owned-folder command lost its captured process; no replay.");
  });

  it.runIf(process.platform === "darwin")(
    "tolerates transient -25202 reads in the Swift post-Return poll without resending Return and stops on other errors, identity loss, or deadline",
    async () => {
      expect(
        await runSwiftHelperHarness(String.raw`
// 1. Error classification admits only -25202 with intact log capacity.
expect(
    postGoOnlyInvalidElementErrors(
        errorsAdded: 1,
        recordedStatuses: [AXError.invalidUIElement.rawValue],
        logCapacityReached: false
    ),
    "single -25202 should be classified as transient"
)
expect(
    postGoOnlyInvalidElementErrors(
        errorsAdded: 2,
        recordedStatuses: [-25202, -25202, -25202],
        logCapacityReached: false
    ),
    "multiple -25202 statuses in one read step should be classified as transient"
)
expect(
    !postGoOnlyInvalidElementErrors(
        errorsAdded: 1,
        recordedStatuses: [AXError.cannotComplete.rawValue],
        logCapacityReached: false
    ),
    "non-invalid-element error (-25204) must fail closed"
)
expect(
    !postGoOnlyInvalidElementErrors(
        errorsAdded: 2,
        recordedStatuses: [-25202, AXError.apiDisabled.rawValue],
        logCapacityReached: false
    ),
    "mixed -25202 and another error must fail closed"
)
expect(
    !postGoOnlyInvalidElementErrors(
        errorsAdded: 1,
        recordedStatuses: [AXError.success.rawValue],
        logCapacityReached: false
    ),
    "node-limit/non-element status 0 must fail closed"
)
expect(
    !postGoOnlyInvalidElementErrors(
        errorsAdded: 1,
        recordedStatuses: [-25202],
        logCapacityReached: true
    ),
    "log capacity exhaustion must fail closed"
)
expect(
    !postGoOnlyInvalidElementErrors(
        errorsAdded: 2,
        recordedStatuses: [-25202],
        logCapacityReached: false
    ),
    "fewer recorded statuses than errors added must fail closed"
)

// 2. Poll tolerates transient -25202 and pending reads until the original sheet settles.
do {
    let steps: [PostGoPollStep] = [.transientInvalidElement, .pending, .transientInvalidElement, .completed]
    var index = 0
    var pauses = 0
    let outcome = pollPostGoObservation(
        hasTimeRemaining: { true },
        identitiesValid: { true },
        readStep: {
            let step = steps[index]
            index += 1
            return step
        },
        pause: { pauses += 1 }
    )
    expect(outcome == PostGoPollOutcome(completed: true, attempts: 4, transientInvalidElementCount: 2, stoppedOnNonTransientError: false), "expected completion after transient -25202 reads")
    expect(pauses == 3, "expected one pause per non-terminal read")
}

// 3. Poll stops immediately on a non-transient error without sleeping or polling further.
do {
    let steps: [PostGoPollStep] = [.transientInvalidElement, .failed, .completed]
    var index = 0
    var pauses = 0
    let outcome = pollPostGoObservation(
        hasTimeRemaining: { true },
        identitiesValid: { true },
        readStep: {
            let step = steps[index]
            index += 1
            return step
        },
        pause: { pauses += 1 }
    )
    expect(outcome == PostGoPollOutcome(completed: false, attempts: 2, transientInvalidElementCount: 1, stoppedOnNonTransientError: true), "expected immediate stop on non-transient error")
    expect(pauses == 1, "must not pause after non-transient failure")
}

// 4. Poll stops when the deadline expires even if every read hits -25202.
do {
    var ticksRemaining = 3
    var pauses = 0
    let outcome = pollPostGoObservation(
        hasTimeRemaining: { ticksRemaining > 0 },
        identitiesValid: { true },
        readStep: {
            ticksRemaining -= 1
            return .transientInvalidElement
        },
        pause: { pauses += 1 }
    )
    expect(outcome == PostGoPollOutcome(completed: false, attempts: 3, transientInvalidElementCount: 3, stoppedOnNonTransientError: false), "expected deadline expiry to leave poll unconfirmed")
    expect(pauses == 2, "must not pause after deadline expires")
}

// 5. Poll stops immediately when process or fixture identity drifts, even if a later check would pass.
do {
    var identityChecks = 0
    var pauses = 0
    let outcome = pollPostGoObservation(
        hasTimeRemaining: { true },
        identitiesValid: {
            identityChecks += 1
            return identityChecks != 2
        },
        readStep: {
            return .transientInvalidElement
        },
        pause: { pauses += 1 }
    )
    expect(outcome == PostGoPollOutcome(completed: false, attempts: 1, transientInvalidElementCount: 1, stoppedOnNonTransientError: false), "expected identity loss to stop poll immediately without re-polling")
    expect(pauses == 0, "must not pause after identity loss")
    expect(identityChecks == 2, "must not re-check identity after a post-read failure")
}

`),
      ).toBe("ok");
    },
    SWIFT_HARNESS_TEST_TIMEOUT_MS,
  );
});
