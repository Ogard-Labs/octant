import type { MobileAutomationCatalog } from "@octant/client-runtime/mobile-automations-client";
import {
  automationCheckoutDraftFixture,
  automationDefinitionFixture,
  automationFolderDraftFixture,
} from "@octant/domain/automation-fixtures";
import { draftRoutineFromRequest } from "@octant/domain/routine-request-draft";
import { changeWebhookCondition } from "@octant/domain/webhook-condition-form";
import { describe, expect, it } from "vitest";
import {
  automationEditorOffer,
  automationEditorResult,
  automationEditorStateOf,
  dateOfLocalTime,
  localTimeOfDate,
  matchingTimeZones,
  newAutomationEditorState,
  withAutomationComputer,
  withAutomationMode,
  withAutomationProject,
  withDescribedAutomation,
  type AutomationEditorState,
} from "./automationEditorState";

const NOW = new Date("2026-08-10T12:00:00.000Z");
const CONTEXT = { now: NOW, timeZone: "Europe/Oslo" };
const ACTOR = "aa000000-0000-4000-8000-0000000000b0";
const NEW_ID = "aa000000-0000-4000-8000-0000000000c0";

const work = automationFolderDraftFixture();
const code = automationCheckoutDraftFixture();
const option = (draft: typeof work, name: string) =>
  ({
    projectId: draft.projectId,
    name,
    mode: draft.mode,
    projectVersion: draft.projectVersion,
    binding: draft.binding,
  }) as MobileAutomationCatalog["editor"]["projects"][number];
const model = (mode: "work" | "code", modelId: string, onHarness = false) => ({
  mode,
  providerInstanceId: String(work.executionProfile.providerInstanceId),
  modelId,
  label: modelId,
  provider: "Account",
  driverKind: "codex",
  onHarness,
});
const catalog = (held?: ReadonlyArray<string>): MobileAutomationCatalog =>
  ({
    editor: {
      hosts: [{ hostId: "local", label: "Studio" }],
      projects: [option(work, "Website"), option(code, "Octant")],
      executionProfiles: [
        { label: "Standard", receipt: work.executionProfile },
        { label: "Code", receipt: code.executionProfile },
      ],
      authorityProfiles: [{ label: "Standard", receipt: work.authorityProfile }],
      actorId: ACTOR,
    },
    models: [model("work", "approved-model"), model("work", "other-model"), model("code", "c")],
    modelsByProfile: new Map(
      held === undefined ? [] : [[String(work.executionProfile.profileId), held]],
    ),
  }) as unknown as MobileAutomationCatalog;

const filled = (fields: Partial<AutomationEditorState> = {}): AutomationEditorState => ({
  ...withAutomationProject(newAutomationEditorState(CONTEXT), option(work, "Website")),
  displayName: "Weekly summary",
  taskPrompt: "Summarize the open work.",
  runConfirmed: true,
  ...fields,
});
const save = (state: AutomationEditorState, from = catalog()) =>
  automationEditorResult(
    state,
    automationEditorOffer(state, from, [], undefined),
    from,
    undefined,
    {
      now: NOW.toISOString(),
      generateId: () => NEW_ID,
    },
  );

describe("the phone's automation form", () => {
  it("fills what the person has not picked with what the computer offers", () => {
    const offer = automationEditorOffer(filled(), catalog(), [], undefined);
    expect(offer.profile?.label).toBe("Standard");
    expect(offer.authority?.label).toBe("Standard");
    expect(offer.model?.modelId).toBe("approved-model");
    expect(offer.models.map((entry) => entry.modelId)).toEqual(["approved-model", "other-model"]);
  });

  it("offers only the models a profile is held to", () => {
    const offer = automationEditorOffer(filled(), catalog(["other-model"]), [], undefined);
    expect(offer.models.map((entry) => entry.modelId)).toEqual(["other-model"]);
  });

  it("builds the definition with the model the person chose", () => {
    const result = save(
      filled({
        model: {
          providerInstanceId: String(work.executionProfile.providerInstanceId),
          modelId: "other-model",
        },
      }),
    );
    expect(result).toMatchObject({
      kind: "valid",
      targetThreadId: undefined,
      draft: {
        displayName: "Weekly summary",
        executionProfile: { modelId: "other-model" },
        deliveryTarget: { confirmed: true, confirmedBy: ACTOR, revision: 1 },
      },
    });
  });

  it("does not save before the settings are confirmed for every run", () => {
    expect(save(filled({ runConfirmed: false }))).toEqual({
      kind: "invalid",
      issues: ["Confirm the run settings before saving."],
    });
    expect(save(newAutomationEditorState(CONTEXT)).kind).toBe("invalid");
  });

  it("asks which thread when each run continues in one", () => {
    const result = save(filled({ targetPolicy: "same-thread" }));
    expect(result.kind).toBe("invalid");
    expect(save(filled({ targetPolicy: "same-thread", targetThreadId: NEW_ID }))).toMatchObject({
      kind: "valid",
      targetThreadId: NEW_ID,
    });
  });

  it("opens an existing automation as it is, and asks for the confirmation again", () => {
    const initial = automationDefinitionFixture();
    const state = automationEditorStateOf(initial, CONTEXT);
    expect(state).toMatchObject({
      displayName: initial.displayName,
      taskPrompt: initial.taskPrompt,
      projectId: String(initial.projectId),
      runConfirmed: false,
    });
    const from = catalog();
    const confirmed = { ...state, runConfirmed: true };
    expect(
      automationEditorResult(
        confirmed,
        automationEditorOffer(confirmed, from, [], initial),
        from,
        initial,
        { now: NOW.toISOString(), generateId: () => NEW_ID },
      ),
    ).toMatchObject({
      kind: "valid",
      draft: { trigger: initial.trigger, deliveryTarget: { revision: 2 } },
    });
  });

  it("keeps the wait an automation was set up with when its name is changed", () => {
    const initial = automationDefinitionFixture({
      trigger: {
        kind: "thread-finished",
        targetThreadId: "aa000000-0000-4000-8000-0000000000d1",
        targetMode: "work",
        targetProjectId: "aa000000-0000-4000-8000-0000000000d2",
        condition: "turn-finished",
        armedAt: "2026-08-10T09:00:00.000Z",
        expiresAt: "2026-08-17T09:00:00.000Z",
        baselineTurnId: "turn-1",
      } as never,
      nextDueAt: null,
    });
    const state = {
      ...automationEditorStateOf(initial, CONTEXT),
      displayName: "Renamed",
      runConfirmed: true,
    };
    const from = catalog();
    expect(
      automationEditorResult(
        state,
        automationEditorOffer(state, from, [], initial),
        from,
        initial,
        { now: NOW.toISOString(), generateId: () => NEW_ID },
      ),
    ).toMatchObject({
      kind: "valid",
      draft: { displayName: "Renamed", trigger: initial.trigger },
    });
  });

  it("saves a webhook's conditions as the text they were, whatever this version reads in them", () => {
    const filters = {
      endpoint: "aa000000-0000-4000-8000-0000000000d0",
      "when-1": "body.action  is  opened,reopened",
      "when-2": "body.count greater-than 4",
      "when-3": "body.ref starts-with refs/heads/",
    };
    const trigger = {
      kind: "integration-event" as const,
      integrationId: "octant.webhooks",
      sourceId: "deliveries",
      sourceIdentity: "c".repeat(64),
      filters,
      pollMinutes: 5,
      automaticStartLimit: 8,
    };
    const opened = automationEditorStateOf(automationDefinitionFixture({ trigger }), CONTEXT);
    const triggerOf = (form: AutomationEditorState["trigger"]) => save(filled({ trigger: form }));
    expect(triggerOf(opened.trigger)).toMatchObject({ draft: { trigger: { filters } } });

    // A condition begun and not finished is named by its place, beside whatever else is missing.
    const added = changeWebhookCondition(opened.trigger, "when-4", {
      kind: "parts",
      field: "body.sender.login",
      comparison: "is-not",
      value: "",
    });
    expect(triggerOf(added)).toEqual({
      kind: "invalid",
      issues: ["Condition 4: Enter a value, or choose “is present”."],
    });
    // One that is too long is all that is wrong, not the source it belongs to.
    expect(
      triggerOf(
        changeWebhookCondition(opened.trigger, "when-4", {
          kind: "parts",
          field: "body.repository.full_name",
          comparison: "is",
          value: "acme/some-repository, ".repeat(11),
        }),
      ),
    ).toEqual({
      kind: "invalid",
      issues: ["Condition 4: This condition is too long. Keep it to 256 characters."],
    });
    expect(
      triggerOf(
        changeWebhookCondition(added, "when-4", {
          kind: "parts",
          field: "body.sender.login",
          comparison: "is-not",
          value: "octant-bot",
        }),
      ),
    ).toMatchObject({
      draft: {
        trigger: { filters: { ...filters, "when-4": "body.sender.login is-not octant-bot" } },
      },
    });
  });

  it("drops the choices that belonged to another mode", () => {
    expect(withAutomationMode(filled(), "code", undefined)).toMatchObject({
      mode: "code",
      projectId: "",
      model: undefined,
      displayName: "Weekly summary",
    });
  });

  it("keeps the words and schedule when another computer is picked", () => {
    const state = filled();
    expect(withAutomationComputer(state)).toMatchObject({
      displayName: state.displayName,
      taskPrompt: state.taskPrompt,
      trigger: state.trigger,
      projectId: "",
      runConfirmed: false,
    });
  });

  it("reads a sentence into the name, task and schedule and leaves the rest", () => {
    const draft = draftRoutineFromRequest("Every weekday at 9:00 summarize the open work", {
      now: NOW.toISOString(),
      timeZone: "Europe/Oslo",
    });
    const state = withDescribedAutomation(filled(), draft, CONTEXT);
    expect(state.trigger).toMatchObject({ kind: "weekly-local", localTime: "09:00" });
    expect(state.taskPrompt).toBe(draft.prompt);
    expect(state.projectId).toBe(String(work.projectId));
  });

  it("reads and writes a time of day without moving it", () => {
    expect(localTimeOfDate(dateOfLocalTime("07:05"))).toBe("07:05");
  });

  it("finds a time zone by its city, and takes one typed in full", () => {
    const zones = ["Europe/Oslo", "America/New_York"];
    expect(matchingTimeZones("new york", zones, () => true)).toEqual(["America/New_York"]);
    expect(matchingTimeZones("Asia/Tokyo", zones, () => true)).toEqual(["Asia/Tokyo"]);
    expect(matchingTimeZones("Asia/Nowhere", zones, () => false)).toEqual([]);
  });
});
