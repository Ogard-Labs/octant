import { decodeAutomationThreadFinishedTrigger } from "@octant/contracts/automation";
import { describe, expect, it } from "vitest";
import {
  automationAuthoritySummary,
  automationBlockReasonLabel,
  automationLifecycleLabel,
  automationModeLabel,
  automationNextRunLabel,
  automationRunStatusLabel,
  automationRunThreadTarget,
  automationTriggerSummary,
  buildAutomationDraft,
  formatCoordinatorPlaybookChoiceLabel,
  resolveAutomationPlaybookTarget,
  type AutomationCoordinatorOption,
  type AutomationDraftFormInput,
} from "./automationCenterModel";
import {
  AUTOMATION_UI_TEST_DUE,
  AUTOMATION_UI_TEST_IDS,
  AUTOMATION_UI_TEST_NOW,
  automationFolderlessDraftFixture,
  automationDefinitionFixture,
  automationRunFixture,
} from "./automationFixtures";

const definition = automationDefinitionFixture();

it("names the scope of automation settings without asking people to choose a mode", () => {
  expect((["chat", "work", "code"] as const).map(automationModeLabel)).toEqual([
    "Text conversations",
    "Folder threads",
    "General threads",
  ]);
});

function validFormInput(): AutomationDraftFormInput {
  return {
    displayName: "Weekly summary",
    taskPrompt: "Summarize the Project's open work.",
    hostId: "local",
    mode: "work",
    project: {
      projectId: definition.projectId,
      name: "Docs Project",
      mode: "work",
      projectVersion: definition.projectVersion,
      binding: definition.binding,
    },
    executionProfile: definition.executionProfile,
    authorityProfile: definition.authorityProfile,
    trigger: { kind: "once", scheduledAt: AUTOMATION_UI_TEST_DUE },
    missedRunPolicy: "skip",
    runConfirmed: true,
    actorId: AUTOMATION_UI_TEST_IDS.actor,
    now: AUTOMATION_UI_TEST_NOW,
    generateId: () => AUTOMATION_UI_TEST_IDS.deliveryTargetRevision,
  };
}

describe("automationCenterModel labels", () => {
  it("names every definition lifecycle in plain text", () => {
    expect(automationLifecycleLabel("enabled")).toBe("Enabled");
    expect(automationLifecycleLabel("paused")).toBe("Paused");
    expect(automationLifecycleLabel("exhausted")).toBe("Completed schedule");
    expect(automationLifecycleLabel("archived")).toBe("Archived");
  });

  it("names every run lifecycle in plain text", () => {
    expect(automationRunStatusLabel("queued")).toBe("Queued");
    expect(automationRunStatusLabel("dispatching")).toBe("Starting");
    expect(automationRunStatusLabel("recovering-dispatch")).toBe("Recovering");
    expect(automationRunStatusLabel("running")).toBe("Working");
    expect(automationRunStatusLabel("waiting")).toBe("Needs you");
    expect(automationRunStatusLabel("completed")).toBe("Finished");
    expect(automationRunStatusLabel("failed")).toBe("Failed");
    expect(automationRunStatusLabel("cancelled")).toBe("Cancelled");
    expect(automationRunStatusLabel("interrupted")).toBe("Interrupted");
    expect(automationRunStatusLabel("skipped")).toBe("Skipped");
  });

  it("formats next run instants and names the unscheduled state", () => {
    expect(automationNextRunLabel(null)).toBe("Not scheduled");
    expect(automationNextRunLabel(AUTOMATION_UI_TEST_DUE, { timeZone: "UTC" })).toBe(
      "Sep 1, 2026, 9:00",
    );
  });

  it("distinguishes a thread settling from a single turn finishing", () => {
    const trigger = decodeAutomationThreadFinishedTrigger({
      kind: "thread-finished",
      condition: "done",
      targetThreadId: AUTOMATION_UI_TEST_IDS.thread,
      targetProjectId: AUTOMATION_UI_TEST_IDS.project,
      targetMode: "work",
      armedAt: AUTOMATION_UI_TEST_NOW,
      expiresAt: AUTOMATION_UI_TEST_DUE,
    });
    expect(automationTriggerSummary(trigger)).toBe("When the thread is settled");
    expect(
      automationTriggerSummary(
        decodeAutomationThreadFinishedTrigger({
          ...trigger,
          targetMemberId: "studio",
          targetMemberName: "Studio",
        }),
      ),
    ).toBe("When the thread on Studio is settled");
    expect(automationTriggerSummary({ ...trigger, condition: "turn-finished" })).toBe(
      "When the thread finishes its turn",
    );
  });

  it("summarizes each trigger kind including timezone facts", () => {
    expect(
      automationTriggerSummary({ kind: "once", scheduledAt: AUTOMATION_UI_TEST_DUE } as never, {
        timeZone: "UTC",
      }),
    ).toBe("Once at Sep 1, 2026, 9:00");
    expect(
      automationTriggerSummary(
        { kind: "interval", anchorAt: AUTOMATION_UI_TEST_DUE, intervalMinutes: 120 } as never,
        { timeZone: "UTC" },
      ),
    ).toBe("Every 2 hours from Sep 1, 2026, 9:00");
    expect(
      automationTriggerSummary(
        { kind: "interval", anchorAt: AUTOMATION_UI_TEST_DUE, intervalMinutes: 1 } as never,
        { timeZone: "UTC" },
      ),
    ).toBe("Every minute from Sep 1, 2026, 9:00");
    expect(
      automationTriggerSummary(
        {
          kind: "weekly-local",
          weekdays: [1, 3],
          localTime: "09:30",
          timeZone: "Europe/Oslo",
        } as never,
        { timeZone: "UTC" },
      ),
    ).toBe("Weekly on Mon, Wed at 9:30 (Europe/Oslo)");
  });

  it("says what starts an event or file automation, and when it stops, in one sentence", () => {
    const event = {
      kind: "integration-event",
      integrationId: "webhook",
      sourceId: "deliveries",
      sourceLabel: "Webhook",
      filters: {},
      pollMinutes: 5,
    };
    expect(automationTriggerSummary({ ...event, automaticStartLimit: 8 } as never)).toBe(
      "Starts from Webhook, checked every 5 minutes, and stops after 8 runs",
    );
    expect(automationTriggerSummary({ ...event, pollMinutes: 1 } as never)).toBe(
      "Starts from Webhook, checked every minute, with no limit on runs",
    );
    expect(
      automationTriggerSummary({
        kind: "file-arrival",
        directory: "Inbox",
        automaticStartLimit: 1,
      } as never),
    ).toBe("Starts from new files in Inbox and stops after 1 run");
    // The Project's own folder is stored as "." and said in words.
    expect(
      automationTriggerSummary({
        kind: "file-arrival",
        directory: ".",
        automaticStartLimit: 8,
      } as never),
    ).toBe("Starts from new files in the Project folder and stops after 8 runs");
  });

  it("names typed block reasons as recoverable plain text", () => {
    expect(automationBlockReasonLabel("missed-run-cap-exceeded")).toBe(
      "Paused automatically: too many missed runs. Resume after reviewing the schedule.",
    );
    expect(automationBlockReasonLabel("authority-mismatch")).toBe(
      "The authority profile no longer matches. Edit and resume to revalidate.",
    );
    expect(automationBlockReasonLabel("automation-recursion")).toBe(
      "Automation-created work cannot manage automations.",
    );
  });

  it("summarizes effective authority as named text without secrets", () => {
    const summary = automationAuthoritySummary(definition.authorityProfile);
    // How long an approval lasts is the run's own thread's or the computer's to say.
    expect(summary).toBe("Ask first · filesystem, shell, git, tools");
    expect(summary).not.toContain("digest");
  });

  it("calls the agents a run may start agents", () => {
    const { effective } = definition.authorityProfile;
    const profile = {
      ...definition.authorityProfile,
      effective: { ...effective, subagents: true },
    };
    expect(automationAuthoritySummary(profile)).toBe(
      "Ask first · filesystem, shell, git, tools, agents",
    );
  });
});

describe("automationRunThreadTarget", () => {
  it("returns the ordinary-thread target only after the thread exists", () => {
    const waiting = automationRunFixture(definition, { lifecycle: "waiting" });
    expect(automationRunThreadTarget(waiting)).toEqual({
      mode: "work",
      threadId: AUTOMATION_UI_TEST_IDS.thread,
    });
    const completed = automationRunFixture(definition, { lifecycle: "completed" });
    expect(automationRunThreadTarget(completed)).toEqual({
      mode: "work",
      threadId: AUTOMATION_UI_TEST_IDS.thread,
    });
  });

  it("returns no target for a pre-thread run so failures stay on the Automation run", () => {
    const failed = automationRunFixture(definition, { lifecycle: "failed" });
    expect(automationRunThreadTarget(failed)).toBeUndefined();
    const queued = automationRunFixture(definition, { lifecycle: "queued" });
    expect(automationRunThreadTarget(queued)).toBeUndefined();
  });
});

describe("buildAutomationDraft", () => {
  it("keeps the level choice in the draft: the Project's, or a named level, one at most", () => {
    const named = buildAutomationDraft({ ...validFormInput(), runLevel: "auto" });
    expect(named).toMatchObject({ kind: "valid", draft: { runLevel: "auto" } });
    const project = buildAutomationDraft({ ...validFormInput(), runLevel: "project" });
    expect(project.kind === "valid" && project.draft).toMatchObject({ projectLevel: "opted-in" });
    expect(project.kind === "valid" && project.draft.runLevel).toBeUndefined();
  });

  it("keeps a routine's target unless the person changes Each run, and offers Follow the thread as its level", () => {
    const weekly = {
      kind: "weekly-local",
      weekdays: [1],
      localTime: "09:00",
      timeZone: "UTC",
    } as const;
    const inThread = buildAutomationDraft({
      ...validFormInput(),
      trigger: weekly,
      targetPolicy: "same-thread",
      runLevel: "thread",
    });
    expect(inThread).toMatchObject({
      kind: "valid",
      draft: { targetPolicy: "same-thread", missedRunPolicy: "skip" },
    });
    expect(inThread.kind === "valid" && inThread.draft.runLevel).toBeUndefined();
    expect(inThread.kind === "valid" && inThread.draft.projectLevel).toBeUndefined();
    // A one-time routine in its thread is a follow-up, which runs once however late.
    expect(
      buildAutomationDraft({ ...validFormInput(), targetPolicy: "same-thread" }),
    ).toMatchObject({ kind: "valid", draft: { missedRunPolicy: "run-once" } });
    expect(buildAutomationDraft(validFormInput())).toMatchObject({
      kind: "valid",
      draft: { targetPolicy: "new-thread" },
    });
  });

  it("keeps an edited wait on another thread, which runs once in its own thread", () => {
    const trigger: AutomationDraftFormInput["trigger"] = {
      kind: "thread-finished",
      targetThreadId: "aa000000-0000-4000-8000-0000000000d1",
      targetMode: "work",
      targetProjectId: "aa000000-0000-4000-8000-0000000000d2",
      condition: "turn-finished",
      armedAt: "2026-08-10T09:00:00.000Z",
      expiresAt: "2026-08-17T09:00:00.000Z",
      baselineTurnId: "turn-1",
    } as never;
    expect(
      buildAutomationDraft({ ...validFormInput(), trigger, targetPolicy: "same-thread" }),
    ).toMatchObject({ kind: "valid", draft: { trigger, missedRunPolicy: "run-once" } });
    expect(buildAutomationDraft({ ...validFormInput(), trigger })).toMatchObject({
      kind: "valid",
      draft: { trigger, targetPolicy: "new-thread" },
    });
  });

  it("builds a Chat routine from Chat's authority and drops any level", () => {
    const chat = automationFolderlessDraftFixture();
    const input: AutomationDraftFormInput = {
      ...validFormInput(),
      mode: "chat",
      project: {
        projectId: chat.projectId,
        name: "Briefings",
        mode: "chat",
        projectVersion: chat.projectVersion,
        binding: chat.binding,
      },
      executionProfile: chat.executionProfile,
      authorityProfile: chat.authorityProfile,
      runLevel: "full-access",
    };
    const built = buildAutomationDraft(input);
    expect(built.kind).toBe("valid");
    expect(built.kind === "valid" && built.draft.runLevel).toBeUndefined();
    expect(built.kind === "valid" && built.draft.projectLevel).toBeUndefined();

    // A profile that grants the folder would widen what Chat holds.
    expect(
      buildAutomationDraft({ ...input, authorityProfile: definition.authorityProfile }).kind,
    ).toBe("invalid");
  });

  it("builds a strict contract-valid draft with a fresh confirmation of the run settings", () => {
    const result = buildAutomationDraft(validFormInput());
    expect(result.kind).toBe("valid");
    if (result.kind !== "valid") return;
    expect(result.draft.displayName).toBe("Weekly summary");
    expect(result.draft.deliveryTarget.confirmed).toBe(true);
    expect(result.draft.deliveryTarget.summary).toBe("Each run starts a new thread.");
    expect(result.draft.deliveryTarget.confirmedBy).toBe(AUTOMATION_UI_TEST_IDS.actor);
    expect(result.draft.deliveryTarget.confirmedAt).toBe(AUTOMATION_UI_TEST_NOW);
    expect(result.draft.deliveryTarget.revision).toBe(1);
    expect(result.draft.trigger).toEqual({ kind: "once", scheduledAt: AUTOMATION_UI_TEST_DUE });
    expect(result.draft.targetPolicy).toBe("new-thread");
  });

  it("increments the run confirmation revision when editing", () => {
    const result = buildAutomationDraft({
      ...validFormInput(),
      previousConfirmationRevision: 3,
      targetPolicy: "same-thread",
    });
    expect(result.kind).toBe("valid");
    if (result.kind !== "valid") return;
    expect(result.draft.deliveryTarget.revision).toBe(4);
    expect(result.draft.deliveryTarget.summary).toBe("Each run continues in the selected thread.");
  });

  it("refuses a Work routine under a profile without the shell and Git every folder turn holds", () => {
    const input = validFormInput();
    const authority = input.authorityProfile;
    if (authority === undefined) throw new Error("fixture has an authority profile");
    const result = buildAutomationDraft({
      ...input,
      authorityProfile: {
        ...authority,
        requested: { ...authority.requested, shell: false, git: false },
        effective: { ...authority.effective, shell: false, git: false },
      },
    });
    expect(result.kind).toBe("invalid");
  });

  it("refuses to build without an explicit run confirmation", () => {
    const result = buildAutomationDraft({ ...validFormInput(), runConfirmed: false });
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues).toContain("Confirm the run settings before saving.");
  });

  it("requires name, prompt, Project, and both profiles", () => {
    const result = buildAutomationDraft({
      ...validFormInput(),
      displayName: "  ",
      taskPrompt: "",
      project: undefined,
      executionProfile: undefined,
      authorityProfile: undefined,
    });
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues).toContain("Name the automation.");
    expect(result.issues).toContain("Describe the task for each run.");
    expect(result.issues).toContain("Choose the exact Project.");
    expect(result.issues).toContain("Choose an execution profile.");
    expect(result.issues).toContain("Choose an authority profile.");
  });

  it("saves a routine with a Full access profile as it is, never downgraded", () => {
    const input = validFormInput();
    const fullAccess = {
      ...definition.authorityProfile,
      requested: { ...definition.authorityProfile.requested, executionPolicy: "full-access" },
      effective: { ...definition.authorityProfile.effective, executionPolicy: "full-access" },
    };
    const result = buildAutomationDraft({
      ...input,
      executionProfile: { ...input.executionProfile, executionPolicy: "full-access" } as never,
      authorityProfile: fullAccess as never,
    });
    expect(result).toMatchObject({
      kind: "valid",
      draft: {
        executionProfile: { executionPolicy: "full-access" },
        authorityProfile: { effective: { executionPolicy: "full-access" } },
      },
    });
  });

  it("accepts a repeat interval of one minute", () => {
    const result = buildAutomationDraft({
      ...validFormInput(),
      trigger: { kind: "interval", anchorAt: AUTOMATION_UI_TEST_DUE, intervalMinutes: 1 },
    });
    expect(result.kind).toBe("valid");
  });

  it("rejects trigger values the contract would refuse", () => {
    const result = buildAutomationDraft({
      ...validFormInput(),
      trigger: { kind: "interval", anchorAt: AUTOMATION_UI_TEST_DUE, intervalMinutes: 0 },
    });
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues).toContain("Repeat intervals run from 1 minute to 30 days.");
  });

  it("rejects a weekly trigger without weekdays or with an unknown timezone", () => {
    const noDays = buildAutomationDraft({
      ...validFormInput(),
      trigger: { kind: "weekly-local", weekdays: [], localTime: "09:30", timeZone: "Europe/Oslo" },
    });
    expect(noDays.kind).toBe("invalid");
    if (noDays.kind !== "invalid") return;
    expect(noDays.issues).toContain("Choose at least one weekday.");

    const badZone = buildAutomationDraft({
      ...validFormInput(),
      trigger: {
        kind: "weekly-local",
        weekdays: [1],
        localTime: "09:30",
        timeZone: "Not/AZone",
      },
    });
    expect(badZone.kind).toBe("invalid");
    if (badZone.kind !== "invalid") return;
    expect(badZone.issues).toContain("Choose a valid IANA timezone.");
  });

  it("surfaces a mode mismatch between Project and profiles as a named issue", () => {
    const input = validFormInput();
    const result = buildAutomationDraft({
      ...input,
      executionProfile: { ...input.executionProfile!, mode: "code" } as never,
    });
    expect(result.kind).toBe("invalid");
    if (result.kind !== "invalid") return;
    expect(result.issues).toContain(
      "Choose matching settings for the same computer, Project and thread.",
    );
  });

  it("resolves a linked same-thread Code routine strictly by host, Project and origin thread IDs without name fallback", () => {
    const projectA = "10000000-0000-4000-8000-000000000001";
    const projectB = "10000000-0000-4000-8000-000000000002";
    const coordA: AutomationCoordinatorOption = {
      hostId: "local",
      projectId: projectA,
      projectName: "Octant",
      threadId: "aaaaaaaa-0000-4000-8000-000000000001",
      title: "Release lead",
    };
    const coordB: AutomationCoordinatorOption = {
      hostId: "local",
      projectId: projectB,
      projectName: "Octant",
      threadId: "bbbbbbbb-0000-4000-8000-000000000002",
      title: "Release lead",
    };
    const coordinators = [coordA, coordB];

    // Identically named Projects and coordinators resolve strictly by ID tuple.
    expect(
      resolveAutomationPlaybookTarget(
        {
          hostId: "local",
          mode: "code",
          projectId: projectB,
          targetPolicy: "same-thread",
          originThreadId: coordB.threadId,
        },
        coordinators,
      ),
    ).toEqual(coordB);

    // Missing origin, mismatched Project, mismatched host, new-thread, or non-Code never fall back.
    expect(
      resolveAutomationPlaybookTarget(
        {
          hostId: "local",
          mode: "code",
          projectId: projectA,
          targetPolicy: "same-thread",
          originThreadId: undefined,
        },
        coordinators,
      ),
    ).toBeUndefined();
    expect(
      resolveAutomationPlaybookTarget(
        {
          hostId: "local",
          mode: "code",
          projectId: projectA,
          targetPolicy: "same-thread",
          originThreadId: coordB.threadId,
        },
        coordinators,
      ),
    ).toBeUndefined();
    expect(
      resolveAutomationPlaybookTarget(
        {
          hostId: "remote-host",
          mode: "code",
          projectId: projectA,
          targetPolicy: "same-thread",
          originThreadId: coordA.threadId,
        },
        coordinators,
      ),
    ).toBeUndefined();
    expect(
      resolveAutomationPlaybookTarget(
        {
          hostId: "local",
          mode: "code",
          projectId: projectA,
          targetPolicy: "new-thread",
          originThreadId: coordA.threadId,
        },
        coordinators,
      ),
    ).toBeUndefined();
    expect(
      resolveAutomationPlaybookTarget(
        {
          hostId: "local",
          mode: "work",
          projectId: projectA,
          targetPolicy: "same-thread",
          originThreadId: coordA.threadId,
        },
        coordinators,
      ),
    ).toBeUndefined();

    // Disambiguation appends short ID only when Project + title collide.
    expect(formatCoordinatorPlaybookChoiceLabel(coordA, coordinators)).toBe(
      "Octant · Release lead (aaaaaaaa)",
    );
    expect(formatCoordinatorPlaybookChoiceLabel(coordB, coordinators)).toBe(
      "Octant · Release lead (bbbbbbbb)",
    );
    expect(formatCoordinatorPlaybookChoiceLabel(coordA, [coordA])).toBe("Octant · Release lead");

    // Colliding 8-char thread ID prefixes escalate to a longer distinguishing suffix.
    const collidingPrefixA: AutomationCoordinatorOption = {
      hostId: "local",
      projectId: projectA,
      projectName: "Octant",
      threadId: "10000000-0000-4000-8000-000000000001",
      title: "Release lead",
    };
    const collidingPrefixB: AutomationCoordinatorOption = {
      hostId: "local",
      projectId: projectA,
      projectName: "Octant",
      threadId: "10000000-0000-4000-8000-000000000002",
      title: "Release lead",
    };
    const prefixPair = [collidingPrefixA, collidingPrefixB];
    const labelA = formatCoordinatorPlaybookChoiceLabel(collidingPrefixA, prefixPair);
    const labelB = formatCoordinatorPlaybookChoiceLabel(collidingPrefixB, prefixPair);
    expect(labelA).toBe("Octant · Release lead (10000000…00000001)");
    expect(labelB).toBe("Octant · Release lead (10000000…00000002)");
    expect(labelA).not.toBe(labelB);

    // Colliding first and last 8 chars escalate to the full thread ID.
    const collidingAffixA: AutomationCoordinatorOption = {
      ...collidingPrefixA,
      threadId: "10000000-1111-4000-8000-000000000001",
    };
    const collidingAffixB: AutomationCoordinatorOption = {
      ...collidingPrefixA,
      threadId: "10000000-2222-4000-8000-000000000001",
    };
    expect(
      formatCoordinatorPlaybookChoiceLabel(collidingAffixA, [collidingAffixA, collidingAffixB]),
    ).toBe("Octant · Release lead (10000000-1111-4000-8000-000000000001)");
    expect(
      formatCoordinatorPlaybookChoiceLabel(collidingAffixB, [collidingAffixA, collidingAffixB]),
    ).toBe("Octant · Release lead (10000000-2222-4000-8000-000000000001)");

    // Even identical thread IDs across different Projects or hosts remain distinct.
    const sameThreadDifferentProject: AutomationCoordinatorOption = {
      ...collidingPrefixA,
      projectId: projectB,
    };
    const sameThreadPair = [collidingPrefixA, sameThreadDifferentProject];
    expect(formatCoordinatorPlaybookChoiceLabel(collidingPrefixA, sameThreadPair)).not.toBe(
      formatCoordinatorPlaybookChoiceLabel(sameThreadDifferentProject, sameThreadPair),
    );
  });
});
