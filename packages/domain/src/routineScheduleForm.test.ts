import {
  AUTOMATION_WEBHOOK_INTEGRATION_ID,
  decodeAutomationTrigger,
  type AutomationEventSourceChoice,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { automationTriggerIssues } from "./automationCenterModel";
import { localInputFromUtcInstant } from "./localDateTime";
import {
  initialRoutineScheduleState,
  routineEventFieldNote,
  routineEventFieldShown,
  routineEventOwnItem,
  routineEventSourceKey,
  routineMissedRunOptions,
  routineMissedRunsApply,
  routineScheduleFormValue,
  routineScheduleKindOptions,
  routineWaitingEventsPlaceholder,
  ROUTINE_OWN_ITEM_FIELDS,
  withRoutineEventSource,
} from "./routineScheduleForm";

const webhook = {
  integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID,
  sourceId: "deliveries",
  label: "Webhook",
  fields: [
    {
      id: "path",
      label: "Path",
      required: true,
      options: [
        { value: "build", label: "Build", note: { text: "Set a secret.", untilFilled: "secret" } },
      ],
    },
  ],
} as unknown as AutomationEventSourceChoice;

describe("the schedule form", () => {
  it("reads a weekly schedule back as the trigger it came from", () => {
    const state = initialRoutineScheduleState({
      kind: "weekly-local",
      weekdays: [1, 3],
      localTime: "07:30",
      timeZone: "Europe/Oslo",
    } as never);
    expect(routineScheduleFormValue(state)).toEqual({
      kind: "weekly-local",
      weekdays: [1, 3],
      localTime: "07:30",
      timeZone: "Europe/Oslo",
    });
  });

  it("turns the person's own clock into the instant a one-time run starts", () => {
    const at = "2026-09-01T07:00:00.000Z";
    const state = initialRoutineScheduleState({ kind: "once", scheduledAt: at } as never);
    expect(state.onceLocal).toBe(localInputFromUtcInstant(at));
    expect(routineScheduleFormValue(state)).toEqual({ kind: "once", scheduledAt: at });
  });

  it("reports an unset time instead of inventing one", () => {
    const value = routineScheduleFormValue(initialRoutineScheduleState(undefined));
    expect(automationTriggerIssues(value)).toEqual(["Choose a valid start time."]);
  });

  it("offers file and event starts only where they are allowed", () => {
    expect(
      routineScheduleKindOptions({ fileArrivals: false, integrationEvents: false }).map(
        (option) => option.id,
      ),
    ).toEqual(["once", "interval", "weekly-local"]);
    expect(
      routineScheduleKindOptions({ fileArrivals: true, integrationEvents: true }).map(
        (option) => option.id,
      ),
    ).toEqual(["once", "interval", "weekly-local", "file-arrival", "integration-event"]);
  });

  it("words the missed-run choice for files as what a gap leaves behind", () => {
    expect(routineMissedRunOptions("file-arrival")[0]?.label).toBe(
      "Skip net changes after a coverage gap",
    );
    expect(routineMissedRunOptions("once")[0]?.label).toBe("Skip missed runs");
  });
});

describe("Missed runs", () => {
  it("decides nothing for a webhook, whose deliveries wait, and something for every other start", () => {
    const kind = "integration-event";
    expect(routineMissedRunsApply({ kind, integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID })).toBe(
      false,
    );
    expect(routineMissedRunsApply({ kind, integrationId: "octant.github" })).toBe(true);
    // A form keeps the last source while another kind of start is chosen.
    expect(
      routineMissedRunsApply({ kind: "once", integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID }),
    ).toBe(true);
    expect(routineMissedRunsApply({ kind: "file-arrival" })).toBe(true);
  });
});

describe("the event source fields", () => {
  it("drops the last source's filters and takes the new source's limits", () => {
    const before = {
      ...initialRoutineScheduleState(undefined),
      eventFilters: { label: "bug" },
      sourceIdentity: "old",
    };
    const picked = withRoutineEventSource(before, webhook);
    expect(picked).toMatchObject({
      integrationId: AUTOMATION_WEBHOOK_INTEGRATION_ID,
      sourceId: "deliveries",
      sourceLabel: "Webhook",
      sourceIdentity: "",
      eventFilters: {},
      automaticStartLimit: "8",
    });
    expect(routineEventSourceKey(picked)).toBe(routineEventSourceKey(webhook));
    expect(
      withRoutineEventSource(before, { ...webhook, readsBack: true } as never).automaticStartLimit,
    ).toBe("");
  });

  it.each([
    ["octant.github", { repository: "owner/name ", kind: "issues" }],
    ["octant.gitlab", { project: " group/name", "hold-own-merge-requests": "yes" }],
    ["octant.linear", { team: "OCT" }],
    [
      AUTOMATION_WEBHOOK_INTEGRATION_ID,
      {
        endpoint: "deploys",
        "when-1": "  body.action   is opened,reopened ",
        "when-2": "body.labels[0].name contains bug",
        "when-7": "headers.X-GitHub-Event exists",
      },
    ],
  ])("stores what %s had when the person changes nothing", (integrationId, filters) => {
    const trigger = decodeAutomationTrigger({
      kind: "integration-event",
      integrationId,
      sourceId: "events",
      filters,
      pollMinutes: 5,
    });
    const form = initialRoutineScheduleState(trigger);
    expect(routineScheduleFormValue(form)).toEqual(trigger);
    // A change of something else leaves the filters as they were too.
    expect(routineScheduleFormValue({ ...form, pollMinutes: "7" })).toEqual({
      ...trigger,
      pollMinutes: 7,
    });
  });

  it("stores the conditions the person changed, and drops them with the source", () => {
    const form = {
      ...withRoutineEventSource(initialRoutineScheduleState(undefined), webhook),
      kind: "integration-event" as const,
      eventFilters: { path: "build", "when-1": "body.action is opened" },
      conditionEdits: {
        "when-2": { kind: "parts", field: "body.ref", comparison: "exists", value: "" },
      } as const,
    };
    expect(routineScheduleFormValue(form)).toMatchObject({
      filters: { path: "build", "when-1": "body.action is opened", "when-2": "body.ref exists" },
    });
    expect(withRoutineEventSource(form, webhook)).toMatchObject({
      eventFilters: {},
      conditionEdits: {},
    });
  });

  it("shows a webhook condition once the one before it is filled", () => {
    expect(routineEventFieldShown(webhook, "when-1", {})).toBe(true);
    expect(routineEventFieldShown(webhook, "when-2", {})).toBe(false);
    expect(routineEventFieldShown(webhook, "when-2", { "when-1": "a = b" })).toBe(true);
    expect(routineEventFieldShown({ integrationId: "github" } as never, "when-2", {})).toBe(true);
  });

  it("keeps an option's note until the field it asks for is filled", () => {
    const [field] = webhook.fields;
    if (field === undefined) throw new Error("The fixture has a field.");
    expect(routineEventFieldNote(field, { path: "build" })).toBe("Set a secret.");
    expect(routineEventFieldNote(field, { path: "build", secret: "x" })).toBeUndefined();
    expect(routineEventFieldNote(field, {})).toBeUndefined();
  });

  it("knows what a run can open at the source it watches", () => {
    const watching = (field: string) => ({
      ...webhook,
      fields: [{ id: field, label: "Hold its own", required: false }],
    });
    for (const [item, field] of Object.entries(ROUTINE_OWN_ITEM_FIELDS))
      if (item !== "issue")
        expect(routineEventOwnItem(watching(field), { kind: "pull-requests" })).toBe(item);
    const github = watching("hold-own-pull-requests");
    expect(routineEventOwnItem(github, { kind: "pull-requests" })).toBe("pull-request");
    expect(routineEventOwnItem(github, { kind: "issues" })).toBe("issue");
    expect(routineEventOwnItem(github, {})).toBeUndefined();
    expect(routineEventOwnItem(watching("hold-own-merge-requests"), {})).toBe("merge-request");
    expect(routineEventOwnItem(webhook, { kind: "issues" })).toBeUndefined();
    expect(routineEventOwnItem(undefined, {})).toBeUndefined();
  });

  it("names no waiting limit until the source is known", () => {
    expect(routineWaitingEventsPlaceholder(undefined)).toBe("");
    expect(routineWaitingEventsPlaceholder(webhook)).toBe("32");
  });
});
