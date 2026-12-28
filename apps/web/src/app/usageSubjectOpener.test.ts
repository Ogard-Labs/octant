import { describe, expect, it, vi } from "vitest";
import { openUsageSubject, type UsageSubjectOpeners } from "./usageSubjectOpener";

const THREAD = "77000000-0000-4000-8000-0000000000d1";
const PROJECT = "77000000-0000-4000-8000-0000000000f1";

function openers(overrides: Partial<UsageSubjectOpeners> = {}) {
  return {
    selectThread: vi.fn(),
    openArchivedThread: vi.fn(),
    listedFolderlessThreadIds: new Set<string>(),
    folderlessThreadRow: () => undefined,
    ...overrides,
  } satisfies UsageSubjectOpeners;
}

describe("opening a thread from a Usage row", () => {
  it("opens an archived Chat thread the sidebar does not list, by id with its Project", () => {
    const deps = openers({
      folderlessThreadRow: () => ({ title: "Archived conversation", projectId: PROJECT }),
    });

    expect(openUsageSubject("thread.text", THREAD, deps)).toBe(true);

    expect(deps.selectThread).not.toHaveBeenCalled();
    expect(deps.openArchivedThread).toHaveBeenCalledWith({
      id: THREAD,
      title: "Archived conversation",
      projectId: PROJECT,
    });
  });

  it("opens a thread with no known row under a plain title", () => {
    const deps = openers();
    openUsageSubject("thread.text", THREAD, deps);
    expect(deps.openArchivedThread).toHaveBeenCalledWith({
      id: THREAD,
      title: "Thread",
      projectId: undefined,
    });
  });

  it("selects a Chat thread the sidebar lists, so its snooze is acknowledged", () => {
    const deps = openers({ listedFolderlessThreadIds: new Set([THREAD]) });
    openUsageSubject("thread.text", THREAD, deps);
    expect(deps.selectThread).toHaveBeenCalledWith("chat", THREAD);
    expect(deps.openArchivedThread).not.toHaveBeenCalled();
  });

  it("leaves a subject that is not a thread alone", () => {
    const deps = openers();
    expect(openUsageSubject("provider", THREAD, deps)).toBe(false);
    expect(deps.openArchivedThread).not.toHaveBeenCalled();
  });
});
