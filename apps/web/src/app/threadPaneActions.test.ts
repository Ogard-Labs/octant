import { expect, it, vi } from "vitest";
import { threadPaneActions } from "./threadPaneActions";

const threadId = "00000000-0000-4000-8000-000000000803";
const projectId = "00000000-0000-4000-8000-000000000804";

function windowActions() {
  const controller = {
    openChatThread: vi.fn(async () => true),
    openCodeThread: vi.fn(async () => undefined),
    openWorkThread: vi.fn(async () => undefined),
    pinInPane: vi.fn(async () => undefined),
  };
  const closeWorkspaceReaders = vi.fn();
  const wakeIfDue = { chat: vi.fn(), code: vi.fn(), work: vi.fn() };
  const actions = threadPaneActions({
    controller,
    wakeIfDue,
    closeWorkspaceReaders,
    rows: {
      chat: [{ threadId, title: "Chat" }],
      code: [{ threadId, title: "Code", projectId }],
      work: [{ threadId, title: "Work", projectId }],
    },
  });
  return { actions, controller, wakeIfDue, closeWorkspaceReaders };
}

it("routes equal thread ids by mode and only leaves the current page after finding the row", () => {
  const { actions, controller, wakeIfDue, closeWorkspaceReaders } = windowActions();
  actions.selectWorkThread("removed");
  expect(wakeIfDue.work).not.toHaveBeenCalled();
  expect(closeWorkspaceReaders).not.toHaveBeenCalled();
  actions.selectWorkThread(threadId);
  expect(wakeIfDue.work).toHaveBeenCalledWith(threadId);
  expect(controller.openWorkThread).toHaveBeenCalledWith(threadId, "Work", undefined, projectId);
  expect(controller.openChatThread).not.toHaveBeenCalled();
  actions.selectChatThread(threadId);
  expect(controller.openChatThread).toHaveBeenCalledWith(threadId, "Chat", undefined);
  actions.selectCodeThread(threadId);
  expect(controller.openCodeThread).toHaveBeenCalledWith(threadId, "Code", undefined, projectId);
  expect(closeWorkspaceReaders).toHaveBeenCalledTimes(3);
});

it("pins the matching Project in a split without waking it or closing a reader", () => {
  const { actions, controller, wakeIfDue, closeWorkspaceReaders } = windowActions();
  actions.pinCodeThreadInPane(threadId);
  expect(controller.pinInPane).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "code-overview", mode: "code", threadId, title: "Code" }),
    projectId,
  );
  expect(wakeIfDue.code).not.toHaveBeenCalled();
  expect(closeWorkspaceReaders).not.toHaveBeenCalled();
});
