import type { ProjectId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { GuardrailDefaults } from "../checkout/GuardrailLevelIndicator";
import { draftFolderMode } from "./draftFolderThreadAccess";

const projectId = "80000000-0000-4000-8000-000000000001" as ProjectId;
const defaults: GuardrailDefaults = {
  code: "ask-first",
  work: "auto",
  projectModes: new Map([[projectId, undefined]]),
  projectLimits: new Map([[projectId, "ask-first"]]),
};

describe("the level a new folder thread's composer shows", () => {
  it("keeps a pick and a default to the Project's highest level", () => {
    const at = (picked: Parameters<typeof draftFolderMode>[0]["picked"]) =>
      draftFolderMode({ picked, defaults, projectId, onServer: false });
    expect(at(undefined)).toBe("ask-first");
    expect(at("full-access")).toBe("ask-first");
    expect(at("plan")).toBe("plan");
  });

  it("leaves a pick alone without a limit, in no Project and in one on a server", () => {
    const pick = { picked: "full-access", defaults } as const;
    expect(
      draftFolderMode({
        ...pick,
        defaults: { ...defaults, projectLimits: new Map() },
        projectId,
        onServer: false,
      }),
    ).toBe("full-access");
    expect(draftFolderMode({ ...pick, projectId: undefined, onServer: false })).toBe("full-access");
    expect(draftFolderMode({ ...pick, projectId, onServer: true })).toBe("full-access");
  });
});
