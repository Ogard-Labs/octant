import { expect, it, vi } from "vitest";
import { threadPaneActions } from "./threadPaneActions";

const threadId = "00000000-0000-4000-8000-000000000803";
const projectId = "00000000-0000-4000-8000-000000000804";

function windowActions() {
  const controller = {
    openThread: vi.fn(async () => true),
    pinInPane: vi.fn(async () => undefined),
  };
  const closeWorkspaceReaders = vi.fn();
  const wakeIfDue = { chat: vi.fn(), code: vi.fn(), work: vi.fn() };
  const readIfInFront = { chat: vi.fn(), code: vi.fn(), work: vi.fn() };
  const actions = threadPaneActions({
    controller,
    wakeIfDue,
    readIfInFront,
    closeWorkspaceReaders,
    rows: {
      chat: [{ threadId, title: "Chat" }],
      code: [{ threadId, title: "Code", projectId }],
      work: [{ threadId, title: "Work", projectId }],
    },
  });
  return { actions, controller, wakeIfDue, readIfInFront, closeWorkspaceReaders };
}

it("routes equal thread ids by mode and only leaves the current page after finding the row", () => {
  const { actions, controller, wakeIfDue, closeWorkspaceReaders } = windowActions();
  actions.selectThread("work", "removed");
  expect(wakeIfDue.work).not.toHaveBeenCalled();
  expect(closeWorkspaceReaders).not.toHaveBeenCalled();
  actions.selectThread("work", threadId);
  expect(wakeIfDue.work).toHaveBeenCalledWith(threadId);
  expect(controller.openThread).toHaveBeenCalledTimes(1);
  actions.selectThread("chat", threadId);
  actions.selectThread("code", threadId);
  expect(controller.openThread.mock.calls).toEqual([
    ["work", { id: threadId, title: "Work", projectId }],
    ["chat", { id: threadId, title: "Chat", projectId: undefined }],
    ["code", { id: threadId, title: "Code", projectId }],
  ]);
  expect(closeWorkspaceReaders).toHaveBeenCalledTimes(3);
});

it("reads the selected thread, in case it is the one in front and was marked unread there", () => {
  const { actions, readIfInFront } = windowActions();
  actions.selectThread("work", threadId);
  expect(readIfInFront.work).toHaveBeenCalledWith(threadId);
  expect(readIfInFront.code).not.toHaveBeenCalled();
});

it("pins the matching Project in a split without waking or reading it or closing a reader", () => {
  const { actions, controller, wakeIfDue, readIfInFront, closeWorkspaceReaders } = windowActions();
  actions.pinThreadInPane("code", threadId);
  expect(controller.pinInPane).toHaveBeenCalledWith(
    expect.objectContaining({ kind: "thread", mode: "code", threadId, title: "Code" }),
    projectId,
  );
  expect(wakeIfDue.code).not.toHaveBeenCalled();
  expect(readIfInFront.code).not.toHaveBeenCalled();
  expect(closeWorkspaceReaders).not.toHaveBeenCalled();
});
