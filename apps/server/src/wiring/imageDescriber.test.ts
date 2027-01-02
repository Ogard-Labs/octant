import { describe, expect, it, vi } from "vitest";
import type { Project, ProjectId, WindowId } from "@octant/contracts";
import { defaultWindowWorkspace } from "@octant/domain/shell-policy";
import type { ThreadModelRule } from "../threadModelRule";
import { createHostImageDescriber, windowSeesProject } from "./imageDescriber";

const windowId = "00000000-0000-4000-8000-000000000611" as WindowId;
const held = "00000000-0000-4000-8000-0000000000c1" as ProjectId;
const other = "00000000-0000-4000-8000-0000000000c2" as ProjectId;

describe("who may ask whether Sees images works for a Project", () => {
  it("admits a window that holds the memory Project as its Chat context and refuses one that does not", () => {
    const base = defaultWindowWorkspace(windowId);
    const workspace = {
      ...base,
      contextByMode: {
        ...base.contextByMode,
        chat: { ...base.contextByMode.chat, projectId: held },
      },
    };
    const sources = {
      readProject: (id: ProjectId) =>
        ({ id, type: "chat", lifecycle: "active" }) as unknown as Project,
      readWorkspace: () => workspace,
    };
    expect(windowSeesProject(sources, windowId, held)).toBe(true);
    expect(windowSeesProject(sources, windowId, other)).toBe(false);
    expect(windowSeesProject({ ...sources, readWorkspace: () => undefined }, windowId, held)).toBe(
      false,
    );
  });
});

describe("which model may see a thread's image", () => {
  const project = { id: held, type: "code", lifecycle: "active" } as unknown as Project;
  const reader = { hostId: held, providerInstanceId: other, modelId: "sees" };
  const observed = {
    readiness: "ready",
    capabilities: { nativeAttachments: "supported" },
    models: [{ id: "sees", displayName: "Sees", inputModalities: ["text", "image"] }],
  };
  const describer = (threadModelRule: ThreadModelRule, projectAllows = true) =>
    createHostImageDescriber({
      persistence: {
        readProject: () => project,
        readProviderInstance: () => ({ id: other, enabled: true, driverKind: "codex" }),
        readProviderCatalog: () => ({ models: observed.models }),
      },
      providerRuntimeRegistry: { observedState: () => observed },
      nativeHarnessRoutingStore: {
        host: () => ({
          configuration: {
            slots: [{ id: "vision", candidates: [reader] }],
            jobSlots: [{ job: "image-understanding", slotId: "vision" }],
          },
        }),
        projectOverride: () => undefined,
      },
      providerAvailabilityMarks: { read: () => undefined },
      providerUsageLimitsService: { snapshot: () => ({ entries: [] }) },
      isProjectPolicyTargetAllowed: () => projectAllows,
      threadModelRule,
      configuredDriverOptions: () => ({}),
      providerDataDirectory: "/data",
    } as never);

  it("asks the thread's rule for the image of a thread, and the Project's alone while there is none", () => {
    const refuses = vi.fn<ThreadModelRule>(() => ({
      message: "Not there.",
      assignment: "Not there.",
    }));
    const asked = { projectId: held, threadModel: "Text only" };
    expect(describer(refuses).available({ ...asked, threadId: "thread" }).kind).toBe("refused");
    expect(refuses).toHaveBeenCalledWith("thread", {
      providerInstanceId: other,
      modelId: "sees",
    });
    expect(describer(refuses).available(asked).kind).toBe("available");
    expect(describer(() => undefined).available({ ...asked, threadId: "thread" }).kind).toBe(
      "available",
    );
    expect(describer(() => undefined, false).available(asked).kind).toBe("refused");
  });

  it("sends no image of a thread to a model its rule refuses", async () => {
    const outcome = await describer(() => ({
      message: "Not there.",
      assignment: "Not there.",
    })).describe({
      scope: { threadId: "thread", threadType: "thread.checkout" },
      projectId: held,
      threadModel: "Text only",
      image: { name: "a.png", mediaType: "image/png", bytes: new Uint8Array([1]) },
    } as never);
    expect(outcome.kind).toBe("refused");
  });
});
