import { describe, expect, it, vi } from "vitest";
import { decodeProjectId, decodeWindowId, type WindowId } from "@octant/contracts";
import { ROUTINE_HOST_SCOPE_ID } from "./routineHostScope";
import {
  askedInWindow,
  ASSIGNMENT_MODEL_REFUSAL,
  createThreadModelRule,
  PROJECT_MODEL_REFUSAL,
  type ThreadModel,
  type ThreadModelRuleSlot,
} from "./threadModelRule";

const model = { providerInstanceId: "account", modelId: "model" } as unknown as ThreadModel;
const rule = (
  input: {
    readonly thread?: { readonly projectId?: string } | undefined;
    readonly project?: { readonly type: string } | undefined;
    readonly projectAllows?: boolean;
  },
  slot: ThreadModelRuleSlot = {},
  shownIn?: WindowId,
) =>
  createThreadModelRule({
    readThread: () => input.thread as never,
    readProject: () => input.project as never,
    projectAllows: () => input.projectAllows ?? true,
    slot,
  })("thread", model, shownIn);
const refusing = {
  projectId: decodeProjectId("40000000-0000-4000-8000-000000000002"),
  named: "Project 2 refuses it.",
};
const inProject = { thread: { projectId: "project" }, project: { type: "code" } };

describe("whether a thread's text may go to a model", () => {
  it("asks the thread's own Project and the Projects its coordinator spans, and names both answers", () => {
    const assignment = vi.fn(() => refusing);
    // Its own Project's words come first, and the other answer is never lost.
    expect(rule({ ...inProject, projectAllows: false }, { assignment })).toEqual({
      message: PROJECT_MODEL_REFUSAL,
      assignment: ASSIGNMENT_MODEL_REFUSAL,
    });
    expect(rule({ ...inProject, projectAllows: false }, { assignment: () => undefined })).toEqual({
      message: PROJECT_MODEL_REFUSAL,
    });
    expect(rule(inProject, { assignment })).toEqual({
      message: ASSIGNMENT_MODEL_REFUSAL,
      assignment: ASSIGNMENT_MODEL_REFUSAL,
    });
    expect(assignment).toHaveBeenCalledWith("thread", model);
    expect(rule(inProject, { assignment: () => undefined })).toBeUndefined();
    expect(rule(inProject)).toBeUndefined();
  });

  it("names a coordinator's other Project only in a window that may see it", () => {
    const window = decodeWindowId("10000000-0000-4000-8000-000000000001");
    const showsProject = vi.fn((id: WindowId) => id === window);
    const slot = { assignment: () => refusing, showsProject };
    expect(rule(inProject, slot, window)?.message).toBe("Project 2 refuses it.");
    expect(showsProject).toHaveBeenCalledWith(window, refusing.projectId);
    for (const answer of [
      rule(inProject, slot),
      rule(inProject, slot, decodeWindowId("10000000-0000-4000-8000-000000000002")),
      rule(inProject, { assignment: () => refusing }, window),
    ])
      expect(answer).toEqual({
        message: ASSIGNMENT_MODEL_REFUSAL,
        assignment: ASSIGNMENT_MODEL_REFUSAL,
      });
    expect(ASSIGNMENT_MODEL_REFUSAL).not.toContain("Project 2");
  });

  it("counts a window as a person's only when they act there themselves", () => {
    const window = decodeWindowId("10000000-0000-4000-8000-000000000001");
    expect(askedInWindow(window)).toBe(window);
    expect(askedInWindow(window, {})).toBe(window);
    for (const by of [
      { sender: { kind: "thread" } },
      { routineRun: {} },
      { coordinatorScopeOrigin: undefined },
      { coordinatorScopeOrigin: {} },
    ])
      expect(askedInWindow(window, by)).toBeUndefined();
    expect(askedInWindow(ROUTINE_HOST_SCOPE_ID)).toBeUndefined();
  });

  it("holds no Chat, memory Project or server Project to a provider rule", () => {
    expect(rule({ thread: {}, projectAllows: false })).toBeUndefined();
    expect(rule({ ...inProject, project: { type: "chat" }, projectAllows: false })).toBeUndefined();
    expect(
      rule({ thread: inProject.thread }, { isServerProject: (id) => id === "project" }),
    ).toBeUndefined();
  });

  it("refuses a thread or Project it cannot read", () => {
    expect(rule({ project: inProject.project })?.message).toBe(PROJECT_MODEL_REFUSAL);
    expect(rule({ thread: inProject.thread })?.message).toBe(PROJECT_MODEL_REFUSAL);
  });
});
