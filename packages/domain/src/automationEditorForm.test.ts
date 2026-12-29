import { decodeAutomationThreadDefinitionDraft } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  automationAuthorityProfileChoices,
  automationDraftOfDefinition,
  automationExecutionProfileChoices,
  automationModelChoices,
  automationProfilesForModel,
  automationProjectChoices,
  automationRunLevelChoices,
  automationStoredRunLevel,
} from "./automationEditorForm";
import {
  automationFolderlessDraftFixture,
  automationDefinitionFixture,
  automationFolderDraftFixture,
} from "./automationFixtures";
import { HOST_AUTOMATION_PROFILE } from "./automationProfile";

const definition = automationDefinitionFixture();
const empty = { projects: [], executionProfiles: [], authorityProfiles: [] };

describe("what the automation editor offers", () => {
  it("keeps an edited automation's own Project and profiles when the catalog lost them", () => {
    expect(automationProjectChoices(empty, definition, definition.mode)).toMatchObject([
      { name: "Current Project", projectId: definition.projectId },
    ]);
    expect(
      automationExecutionProfileChoices(empty, definition, {
        hostId: String(definition.hostId),
        mode: definition.mode,
        projectId: String(definition.projectId),
      }),
    ).toMatchObject([{ label: "Current execution profile" }]);
    expect(automationAuthorityProfileChoices(empty, definition, definition.mode)).toMatchObject([
      { label: "Current authority profile" },
    ]);
  });

  it("offers nothing of the old choices once the mode or Project changed", () => {
    expect(automationProjectChoices(empty, definition, "code")).toEqual([]);
    expect(
      automationExecutionProfileChoices(empty, definition, {
        hostId: String(definition.hostId),
        mode: definition.mode,
        projectId: "another-project",
      }),
    ).toEqual([]);
    expect(automationAuthorityProfileChoices(empty, definition, "chat")).toEqual([]);
  });

  it("offers a Chat automation only a profile without a folder, shell or Git", () => {
    const options = [
      { label: "Work", receipt: automationFolderDraftFixture().authorityProfile },
      { label: "Chat", receipt: automationFolderlessDraftFixture().authorityProfile },
    ];
    const labels = (mode: "chat" | "work") =>
      automationAuthorityProfileChoices({ authorityProfiles: options }, undefined, mode).map(
        (option) => option.label,
      );
    expect(labels("chat")).toEqual(["Chat"]);
    expect(labels("work")).toEqual(["Work"]);
  });

  it("follows the thread by default inside one, and never offers the Project's access there", () => {
    const inThread = automationRunLevelChoices("same-thread", "project");
    expect(inThread.shown).toBe("thread");
    expect(inThread.options.some((option) => option.id === "project")).toBe(false);
    expect(automationRunLevelChoices("new-thread", undefined).shown).toBe("ask-first");
    expect(automationRunLevelChoices("new-thread", "full-access").shown).toBe("full-access");
  });

  it("reads a stored Project level as the Project's access", () => {
    expect(automationStoredRunLevel({ ...definition, projectLevel: "opted-in" })).toBe("project");
  });

  it("gives an update the definition back without the fields the host owns", () => {
    const draft = automationDraftOfDefinition(definition);
    expect(decodeAutomationThreadDefinitionDraft(draft)).toEqual(draft);
    expect(draft).not.toHaveProperty("version");
    expect(draft).not.toHaveProperty("lifecycle");
  });
});

describe("the profile behind a chosen model", () => {
  const draft = automationFolderDraftFixture();
  const place = {
    hostId: String(draft.hostId),
    mode: draft.mode,
    projectId: String(draft.projectId),
  };
  const model = {
    providerInstanceId: "bb000000-0000-4000-8000-0000000000c1",
    modelId: "any-model",
  };
  const profile = (profileId: string, modelConstraints?: ReadonlyArray<string>) => ({
    execution: {
      label: profileId,
      receipt: { ...draft.executionProfile, profileId: profileId as never },
      ...(modelConstraints === undefined ? {} : { modelConstraints }),
    },
    authority: {
      label: profileId,
      receipt: { ...draft.authorityProfile, profileId: profileId as never },
    },
  });
  const catalogOf = (...profiles: ReadonlyArray<ReturnType<typeof profile>>) => ({
    executionProfiles: profiles.map((entry) => entry.execution),
    authorityProfiles: profiles.map((entry) => entry.authority),
  });
  const saved = profile("aa000000-0000-4000-8000-0000000000e1");
  const host = profile(String(HOST_AUTOMATION_PROFILE.id));

  it("uses the host's own profile for a new automation, both receipts from the one profile", () => {
    const picked = automationProfilesForModel(catalogOf(saved, host), undefined, {
      ...place,
      model,
    });
    expect(picked?.executionProfile).toMatchObject({
      profileId: HOST_AUTOMATION_PROFILE.id,
      ...model,
    });
    expect(picked?.authorityProfile.profileId).toBe(HOST_AUTOMATION_PROFILE.id);
    expect(picked?.authorityProfile.effective.executionPolicy).toBe("approval-gated");
  });

  it("keeps an edited automation on its own profile while that allows the model", () => {
    const own = profile(String(definition.executionProfile.profileId), ["any-model"]);
    const pick = (modelId: string) =>
      automationProfilesForModel(catalogOf(host, own), definition, {
        ...place,
        model: { ...model, modelId },
      })?.executionProfile.profileId;
    expect(pick("any-model")).toBe(definition.executionProfile.profileId);
    expect(pick("another-model")).toBe(HOST_AUTOMATION_PROFILE.id);
  });

  it("keeps the saved model in view when the computer cannot offer it now", () => {
    const own = {
      providerInstanceId: String(definition.executionProfile.providerInstanceId),
      modelId: String(definition.executionProfile.modelId),
    };
    const offered = automationModelChoices(
      {
        ...catalogOf(host),
        models: [{ ...model, mode: draft.mode, onServer: false, label: "Any model" }],
      },
      definition,
      { ...place, onServer: false, picked: undefined },
    );
    expect(offered.shown).toEqual(own);
    expect(offered.options.map((option) => option.label)).toEqual([
      `${own.modelId} · not available now`,
      "Any model",
    ]);
  });

  it("offers a server Project only the models a server can run", () => {
    const models = [
      { ...model, mode: draft.mode, onServer: false, label: "Here" },
      { ...model, modelId: "far", mode: draft.mode, onServer: true, label: "There" },
    ];
    const labels = (onServer: boolean) =>
      automationModelChoices({ ...catalogOf(host), models }, undefined, {
        ...place,
        onServer,
        picked: undefined,
      }).options.map((option) => option.label);
    expect(labels(false)).toEqual(["Here"]);
    expect(labels(true)).toEqual(["There"]);
  });
});
