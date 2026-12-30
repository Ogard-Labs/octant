import { describe, expect, it, vi } from "vitest";
import {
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
) =>
  createThreadModelRule({
    readThread: () => input.thread as never,
    readProject: () => input.project as never,
    projectAllows: () => input.projectAllows ?? true,
    slot,
  })("thread", model);
const inProject = { thread: { projectId: "project" }, project: { type: "code" } };

describe("whether a thread's text may go to a model", () => {
  it("asks the thread's own Project first, then the Projects its coordinator spans", () => {
    const assignment = vi.fn(() => "Project 2 refuses it.");
    expect(rule({ ...inProject, projectAllows: false }, { assignment })).toEqual({
      rule: "project",
      message: PROJECT_MODEL_REFUSAL,
    });
    expect(assignment).not.toHaveBeenCalled();
    expect(rule(inProject, { assignment })).toEqual({
      rule: "assignment",
      message: "Project 2 refuses it.",
    });
    expect(assignment).toHaveBeenCalledWith("thread", model);
    expect(rule(inProject, { assignment: () => undefined })).toBeUndefined();
    expect(rule(inProject)).toBeUndefined();
  });

  it("holds no Chat, memory Project or server Project to a provider rule", () => {
    expect(rule({ thread: {}, projectAllows: false })).toBeUndefined();
    expect(rule({ ...inProject, project: { type: "chat" }, projectAllows: false })).toBeUndefined();
    expect(
      rule({ thread: inProject.thread }, { isServerProject: (id) => id === "project" }),
    ).toBeUndefined();
  });

  it("refuses a thread or Project it cannot read", () => {
    expect(rule({ project: inProject.project })?.rule).toBe("project");
    expect(rule({ thread: inProject.thread })?.rule).toBe("project");
  });
});
