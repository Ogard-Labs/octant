import { decodeAutomationThreadDefinitionDraft } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  automationAuthorityProfileChoices,
  automationDraftOfDefinition,
  automationExecutionProfileChoices,
  automationProjectChoices,
  automationRunLevelChoices,
  automationStoredRunLevel,
} from "./automationEditorForm";
import {
  automationFolderlessDraftFixture,
  automationDefinitionFixture,
  automationFolderDraftFixture,
} from "./automationFixtures";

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
