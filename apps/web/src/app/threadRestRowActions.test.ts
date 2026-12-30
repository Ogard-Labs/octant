import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeAggregateVersion } from "@octant/contracts";
import { INDEFINITE_SNOOZE_UNTIL } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { couldNot } from "../shell/windowNotice";
import type { ShellActions } from "./shellActions";
import {
  restoreArchivedThread,
  runAsOneThreadRestBatch,
  threadRestRowActions,
  type ThreadRestUndoNotice,
  type ThreadRestOutcome,
} from "./threadRestRowActions";
import { threadRestUndoStore } from "./threadRestUndoStore";
import { inverseThreadRestChange } from "./threadRestRun";

const CODE_ID = "00000000-0000-4000-8000-0000000000c1";
const WORK_ID = "00000000-0000-4000-8000-0000000000d1";
const CHAT_ID = "00000000-0000-4000-8000-0000000000e1";

function shellActions() {
  // The notices the window's Undo store shows, in the order it shows them.
  const offered: ThreadRestUndoNotice[] = [];
  stopWatching = threadRestUndoStore.subscribe(() => {
    const notice = threadRestUndoStore.current();
    if (notice !== undefined) offered.push(notice);
  });
  const accepted = { status: "ok", version: decodeAggregateVersion(4) } as const;
  return {
    offered,
    archiveFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    restoreFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    archiveCheckoutThread: vi.fn(async (_id: string): Promise<ThreadRestOutcome> => accepted),
    restoreCheckoutThread: vi.fn(async (_id: string): Promise<ThreadRestOutcome> => accepted),
    completeFolderlessThread: vi.fn<ShellActions["completeFolderlessThread"]>(async () => accepted),
    reopenFolderlessThread: vi.fn<ShellActions["reopenFolderlessThread"]>(async () => accepted),
    snoozeFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    wakeFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    completeCheckoutThread: vi.fn(async (_id: string): Promise<ThreadRestOutcome> => accepted),
    reopenCheckoutThread: vi.fn(
      async (
        _id: string,
        _options?: { readonly undoesSettle?: true },
      ): Promise<ThreadRestOutcome> => accepted,
    ),
    snoozeCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    wakeCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    setCheckoutThreadPin: vi.fn(
      async (_id: string, _pinned: boolean): Promise<ThreadRestOutcome> => accepted,
    ),
    setFolderlessThreadPin: vi.fn(
      async (_id: string, _pinned: boolean): Promise<ThreadRestOutcome> => accepted,
    ),
    setCheckoutThreadAutoSettle: vi.fn(async () => ({ status: "ok" as const })),
    setFolderlessThreadAutoSettle: vi.fn(async () => ({ status: "ok" as const })),
    restoreCheckoutThreadDoneMark: vi.fn(async (): Promise<ThreadRestOutcome> => accepted),
    tryWorkRestCommand: vi.fn<ShellActions["tryWorkRestCommand"]>(async () => accepted),
    setWindowNotice: vi.fn(),
    threadInFront: vi.fn((): string | undefined => undefined),
    threadRestRow: vi.fn(
      (
        _mode: string,
        _id: string,
      ): {
        title: string;
        awaitingKind?: "approval" | "user-input";
        askEndsOnArchive?: true;
        snooze?: { until: string; at: string };
        markedDone?: boolean;
        workDone?: boolean;
        completedAt?: string;
        pinned?: boolean;
      } => ({
        title: "Controller foundation",
      }),
    ),
  };
}

let stopWatching = () => {};
afterEach(() => {
  stopWatching();
  threadRestUndoStore.dismiss();
  vi.useRealTimers();
});

describe("Undo after a sidebar state change", () => {
  it("Undo within five seconds sends the inverse command and shows a refusal", async () => {
    const shell = shellActions();
    threadRestRowActions(shell).code.onCompleteThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]).toMatchObject({ title: "Settled", detail: "Controller foundation" });

    shell.reopenCheckoutThread.mockResolvedValue({
      status: "refused",
      message: "This thread is waiting on you.",
    });
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("undo “Settled”", "This thread is waiting on you."),
      ),
    );
    // One reopen, refused in the host's own words: nothing is sent again.
    expect(shell.reopenCheckoutThread.mock.calls).toEqual([
      [CODE_ID, { undoesSettle: true, expectedVersion: 4 }],
    ]);
    // An Undo is itself a person's command, not a change that offers another Undo.
    expect(shell.offered).toHaveLength(1);
  });

  it("asks the host to leave the row's age alone when it undoes a Settle, in every mode, and not for an Un-settle", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    actions.code.onCompleteThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.reopenCheckoutThread).toHaveBeenCalledWith(CODE_ID, {
        undoesSettle: true,
        expectedVersion: 4,
      }),
    );
    actions.chat.onCompleteThread?.(CHAT_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));
    shell.offered[1]?.undo();
    await vi.waitFor(() =>
      expect(shell.reopenFolderlessThread).toHaveBeenCalledWith(CHAT_ID, {
        undoesSettle: true,
        expectedVersion: 4,
      }),
    );
    actions.work.onCompleteThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(3));
    shell.offered[2]?.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    const undo = shell.tryWorkRestCommand.mock.calls[1]?.[1];
    const recorded = { settledFrom: { at: "2026-12-21T10:00:00.000Z", activityAt: "x" } };
    expect(undo?.(3 as never, recorded as never)).toMatchObject({
      kind: THREAD_COMMAND.folder.reopen,
      undoesSettle: true,
    });
    // A host that predates the mark recorded no Settle for it, and would refuse the field.
    expect(undo?.(3 as never, {} as never)).not.toHaveProperty("undoesSettle");

    actions.code.onReopenThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.reopenCheckoutThread).toHaveBeenCalledTimes(2));
    expect(shell.reopenCheckoutThread.mock.calls[1]).toEqual([CODE_ID]);
  });

  it.each([
    ["a stale version", "This thread changed in another window. Try again."],
    ["a forbidden answer", "This device may not change that thread."],
    ["a lost answer", "This computer could not change this thread."],
  ])(
    "sends the Undo's reopen once after %s, and shows that refusal's own words",
    async (_case, message) => {
      const shell = shellActions();
      threadRestRowActions(shell).work.onCompleteThread?.(WORK_ID);
      await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
      shell.tryWorkRestCommand.mockResolvedValueOnce({ status: "refused", message });
      shell.offered[0]?.undo();
      await vi.waitFor(() =>
        expect(shell.setWindowNotice).toHaveBeenCalledWith(couldNot("undo “Settled”", message)),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      // The settle, then the one reopen: a refused Undo is never sent again plain.
      expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2);
    },
  );

  it("offers no Undo for a change the host refused", async () => {
    const shell = shellActions();
    shell.completeCheckoutThread.mockResolvedValueOnce({ status: "refused", message: "Not done." });
    threadRestRowActions(shell).code.onCompleteThread?.(CODE_ID);
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("settle the thread", "Not done."),
      ),
    );
    expect(shell.offered).toHaveLength(0);
  });

  it("names a refused wait for checks as a person would say it", async () => {
    const target = {
      projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
      forge: "github",
      host: "github.com",
      repositoryOwner: "example",
      repositoryName: "app",
      number: 12,
      headSha: "a".repeat(40),
    } as const;
    const expectedVersion = decodeAggregateVersion(8);
    const shell = shellActions();
    const { code } = threadRestRowActions({
      ...shell,
      loadPendingChecks: async () => [{ target, expectedVersion }],
      threadRestRow: () => ({ title: "Release", checkWaitSupported: true }),
      snoozeCheckoutThread: async () => ({ status: "refused", message: "Checks passed." }),
    });
    code.checkChoicesFor?.(CODE_ID)?.choose(CODE_ID, { target, expectedVersion });
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("snooze the thread until checks finish", "Checks passed."),
      ),
    );
  });

  it("sends each mode's own inverse, with Work through its versioned command", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    actions.code.onPinThread?.(CODE_ID, true);
    actions.work.onCompleteThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));
    for (const notice of shell.offered) notice.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    expect(shell.setCheckoutThreadPin.mock.calls).toEqual([
      [CODE_ID, true],
      [CODE_ID, false, 4],
    ]);
    const built = (shell.tryWorkRestCommand.mock.calls as unknown[][]).map(
      (call) =>
        (call[1] as (version: number, thread: { title: string }) => { kind: string })(3, {
          title: "T",
        }).kind,
    );
    expect(built).toEqual([THREAD_COMMAND.folder.complete, THREAD_COMMAND.folder.reopen]);
  });

  it("re-snoozes a woken thread only while its old wake time is still ahead", () => {
    const now = new Date("2026-11-26T10:00:00.000Z");
    const asleep = { title: "T", snooze: { until: "2026-11-26T12:00:00.000Z", at: "x" } };
    expect(inverseThreadRestChange({ kind: "wake" }, asleep, now)).toEqual([
      { kind: "snooze", until: "2026-11-26T12:00:00.000Z" },
    ]);
    const indefinite = { title: "T", snooze: { until: INDEFINITE_SNOOZE_UNTIL, at: "x" } };
    expect(inverseThreadRestChange({ kind: "wake" }, indefinite, now)).toEqual([
      { kind: "snooze", until: INDEFINITE_SNOOZE_UNTIL },
    ]);
    const passed = { title: "T", snooze: { until: "2026-11-26T09:00:00.000Z", at: "x" } };
    expect(inverseThreadRestChange({ kind: "wake" }, passed, now)).toMatchObject({ kind: "none" });
  });

  it.each(["wake", "snooze"] as const)(
    "does not undo a timed Code %s against another window’s replacement",
    async (change) => {
      const shell = shellActions();
      const version = decodeAggregateVersion(8);
      const until = "2099-01-01T00:00:00.000Z";
      const wakeCheckoutThread = vi.fn<ShellActions["wakeCheckoutThread"]>(async () => ({
        status: "ok",
        version,
      }));
      const snoozeCheckoutThread = vi.fn<ShellActions["snoozeCheckoutThread"]>(async () => ({
        status: "ok",
        version,
      }));
      const actions = threadRestRowActions({
        ...shell,
        wakeCheckoutThread,
        snoozeCheckoutThread,
        threadRestRow: () => ({
          title: "Release",
          snooze: { at: "2026-11-26T09:00:00.000Z", until },
        }),
      }).code;
      if (change === "wake") actions.onWakeThread?.(CODE_ID);
      else actions.onSnoozeThread?.(CODE_ID, until);
      await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
      shell.offered[0]?.undo();
      await vi.waitFor(() => {
        if (change === "wake")
          expect(snoozeCheckoutThread).toHaveBeenCalledWith(CODE_ID, until, version);
        else expect(wakeCheckoutThread).toHaveBeenCalledWith(CODE_ID, version);
      });
    },
  );

  it("sends each selected Wake against the row version gathered before the batch", async () => {
    const shell = shellActions();
    const version = decodeAggregateVersion(7);
    const other = "00000000-0000-4000-8000-0000000000c2";
    let observed = version;
    const wakeCheckoutThread = vi.fn<ShellActions["wakeCheckoutThread"]>(async () => {
      observed = decodeAggregateVersion(8);
      return { status: "ok", version: observed };
    });
    const actions = threadRestRowActions({
      ...shell,
      wakeCheckoutThread,
      threadRestRow: () => ({ title: "Build", codeVersion: observed }),
    }).code;
    runAsOneThreadRestBatch(() => {
      actions.onWakeThread?.(CODE_ID);
      actions.onWakeThread?.(other);
    });
    await vi.waitFor(() => expect(wakeCheckoutThread).toHaveBeenCalledTimes(2));
    expect(wakeCheckoutThread.mock.calls).toEqual([
      [CODE_ID, version],
      [other, version],
    ]);
  });

  const checkTarget = {
    projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
    forge: "github",
    host: "github.com",
    repositoryOwner: "example",
    repositoryName: "app",
    number: 12,
    headSha: "a".repeat(40),
  } as const;

  it("uses the version that opened Snooze and refuses Undo without a confirmed version", async () => {
    const shell = shellActions();
    const opened = decodeAggregateVersion(7);
    const refreshed = { target: checkTarget, expectedVersion: decodeAggregateVersion(8) };
    const actions = threadRestRowActions({
      ...shell,
      loadPendingChecks: async () => [refreshed],
      threadRestRow: () => ({ title: "Release", checkWaitSupported: true, codeVersion: opened }),
    });
    actions.code.checkChoicesFor?.(CODE_ID)?.choose(CODE_ID, refreshed);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.snoozeCheckoutThread).toHaveBeenCalledWith(CODE_ID, checkTarget, opened);
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot(
          "undo “Snoozed until checks finish”",
          "The computer didn’t confirm the thread version. Check the list.",
        ),
      ),
    );
    expect(shell.wakeCheckoutThread).not.toHaveBeenCalled();
  });

  it("binds Undo to the accepted version and restores a check wait only for the original head", async () => {
    const target = checkTarget;
    const version = decodeAggregateVersion(8);
    const shell = shellActions();
    const before = {
      title: "Release",
      snooze: {
        at: "2026-11-26T09:00:00.000Z",
        until: INDEFINITE_SNOOZE_UNTIL,
        checkWaitGeneration: "generation",
      },
      checkWaitSupported: true,
      checkWait: { generation: "generation", outcome: "waiting", target },
    } as const;
    const actions = threadRestRowActions({
      ...shell,
      loadPendingChecks: async () => [{ target, expectedVersion: version }],
      threadRestRow: () => before,
      wakeCheckoutThread: async () => ({ status: "ok", version }),
    });
    actions.code.onWakeThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.snoozeCheckoutThread).toHaveBeenCalledWith(CODE_ID, target, version),
    );
    const stale = { ...before, checkWait: { ...before.checkWait, generation: "older" } };
    expect(inverseThreadRestChange({ kind: "wake" }, stale, new Date())).toMatchObject({
      kind: "none",
    });
    const timed = { ...stale, snooze: { at: before.snooze.at, until: "2099-01-01T00:00:00.000Z" } };
    expect(inverseThreadRestChange({ kind: "wake" }, timed, new Date())).toEqual([
      { kind: "snooze", until: timed.snooze.until },
    ]);
    expect(actions.chat.checkChoicesFor).toBeUndefined();
    expect(actions.work.checkChoicesFor).toBeUndefined();
    expect(
      inverseThreadRestChange(
        { kind: "wake" },
        { title: before.title, snooze: before.snooze },
        new Date(),
      ),
    ).toMatchObject({ kind: "none" });
    expect(
      inverseThreadRestChange(
        { kind: "wake" },
        { ...before, checkWait: { generation: "generation", target, outcome: "closed" } },
        new Date(),
      ),
    ).toMatchObject({ kind: "none" });
  });

  it("marks a reopened thread Done again when it was marked Done", () => {
    const now = new Date();
    expect(
      inverseThreadRestChange({ kind: "reopen" }, { title: "T", markedDone: true }, now),
    ).toEqual([{ kind: "restore-done" }]);
    expect(inverseThreadRestChange({ kind: "reopen" }, { title: "T" }, now)).toEqual([
      { kind: "settle" },
    ]);
  });

  it("only restores an older checkout thread's Done mark on Undo of Reopen", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockReturnValue({ title: "Draft", markedDone: true, pinned: true });
    shell.reopenCheckoutThread.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(8),
    });
    shell.restoreCheckoutThreadDoneMark.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(9),
    });
    threadRestRowActions(shell).code.onReopenThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.restoreCheckoutThreadDoneMark).not.toHaveBeenCalled();
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setCheckoutThreadPin).toHaveBeenCalledWith(CODE_ID, true, 9),
    );
    expect(shell.restoreCheckoutThreadDoneMark).toHaveBeenCalledWith(CODE_ID, 8);
    expect(shell.completeCheckoutThread).not.toHaveBeenCalled();
  });

  it("restores the pin after undoing Reopen settles a pinned text thread", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockReturnValue({
      title: "Draft",
      pinned: true,
      completedAt: "2026-11-25T10:00:00.000Z",
    });
    shell.reopenFolderlessThread.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(10),
    });
    shell.completeFolderlessThread.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(11),
    });
    threadRestRowActions(shell).chat.onReopenThread?.(CHAT_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setFolderlessThreadPin).toHaveBeenCalledWith(CHAT_ID, true, 11),
    );
    expect(shell.completeFolderlessThread).toHaveBeenCalledWith(CHAT_ID, 10);
  });

  it("stops Undo of Reopen when another device changes the folder thread", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockReturnValue({
      title: "Report",
      pinned: true,
      completedAt: "2026-11-25T10:00:00.000Z",
    });
    shell.tryWorkRestCommand
      .mockResolvedValueOnce({ status: "ok", version: decodeAggregateVersion(7) })
      .mockResolvedValueOnce({ status: "refused", message: "Stale." });
    threadRestRowActions(shell).work.onReopenThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(couldNot("undo “Reopened”", "Stale.")),
    );
    expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2);
    expect(
      shell.tryWorkRestCommand.mock.calls[1]?.[1](decodeAggregateVersion(8), {} as never),
    ).toMatchObject({
      kind: THREAD_COMMAND.folder.complete,
      expectedVersion: 7,
    });
  });

  it("shows the host's sentence when a pin is refused, and offers no Undo", async () => {
    const shell = shellActions();
    shell.setCheckoutThreadPin.mockResolvedValueOnce({
      status: "refused",
      message: "This thread changed in another window.",
    });
    threadRestRowActions(shell).code.onPinThread?.(CODE_ID, true);
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("pin the thread", "This thread changed in another window."),
      ),
    );
    expect(shell.offered).toHaveLength(0);
  });

  it("binds pin Undo to the version each host command returned and skips an unchanged pin", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    shell.setFolderlessThreadPin.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(11),
      wasPinned: false,
    });
    shell.setCheckoutThreadPin.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(21),
      wasPinned: true,
    });
    shell.tryWorkRestCommand.mockResolvedValueOnce({
      status: "ok",
      version: decodeAggregateVersion(31),
      wasPinned: false,
    });
    runAsOneThreadRestBatch(() => {
      actions.chat.onPinThread?.(CHAT_ID, true);
      actions.code.onPinThread?.(CODE_ID, true);
      actions.work.onPinThread?.(WORK_ID, true);
    });
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]?.title).toBe("Pinned 2");
    expect(shell.offered[0]?.detail).toContain("inactivity");
    shell.setFolderlessThreadPin.mockResolvedValueOnce({
      status: "refused",
      message: "Access revoked.",
    });
    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    expect(shell.setFolderlessThreadPin).toHaveBeenLastCalledWith(CHAT_ID, false, 11);
    expect(shell.setCheckoutThreadPin).toHaveBeenCalledTimes(1);
    expect(
      shell.tryWorkRestCommand.mock.calls[1]?.[1](decodeAggregateVersion(33), {} as never),
    ).toMatchObject({ expectedVersion: 31, pinned: false });
    expect(shell.setWindowNotice).toHaveBeenCalledWith(
      couldNot("undo “Pinned”", "Controller foundation: Access revoked."),
    );
  });

  it("stops a Settle Undo if the window switches computers during reopen", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockReturnValue({ title: "Draft", pinned: true });
    shell.reopenCheckoutThread.mockImplementationOnce(async () => {
      threadRestUndoStore.retire();
      return { status: "ok", version: decodeAggregateVersion(12) };
    });
    threadRestRowActions(shell).code.onCompleteThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.reopenCheckoutThread).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shell.setCheckoutThreadPin).not.toHaveBeenCalled();
  });

  it("uses the confirmed pin before a Settle, then the reopen version, and explains a partial Undo", async () => {
    const shell = shellActions();
    shell.tryWorkRestCommand
      .mockResolvedValueOnce({ status: "ok", version: decodeAggregateVersion(11), wasPinned: true })
      .mockResolvedValueOnce({ status: "ok", version: decodeAggregateVersion(12) })
      .mockResolvedValueOnce({ status: "refused", message: "Stale." });
    threadRestRowActions(shell).work.onCompleteThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("undo “Settled”", "Reopened, but could not pin. Stale."),
      ),
    );
    const sent = shell.tryWorkRestCommand.mock.calls
      .slice(1)
      .map(([, build]) => build(decodeAggregateVersion(20), {} as never));
    expect(sent).toMatchObject([
      { kind: THREAD_COMMAND.folder.reopen, expectedVersion: 11 },
      { kind: THREAD_COMMAND.folder.pin, expectedVersion: 12 },
    ]);
  });

  it("pins a Chat and a folder thread through their own commands, with no refusal, and Undo unpins them", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    actions.chat.onPinThread?.(CHAT_ID, true);
    actions.work.onPinThread?.(WORK_ID, true);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));
    expect(shell.offered.map((notice) => notice.title)).toEqual(["Pinned", "Pinned"]);
    expect(shell.setWindowNotice).not.toHaveBeenCalled();

    for (const notice of shell.offered) notice.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    expect(shell.setFolderlessThreadPin.mock.calls).toEqual([
      [CHAT_ID, true],
      [CHAT_ID, false, 4],
    ]);
    const built = shell.tryWorkRestCommand.mock.calls.map((call) =>
      call[1](4 as never, { title: "Quarterly report" } as never),
    );
    expect(built).toEqual([
      { kind: THREAD_COMMAND.folder.pin, threadId: WORK_ID, expectedVersion: 4, pinned: true },
      { kind: THREAD_COMMAND.folder.pin, threadId: WORK_ID, expectedVersion: 4, pinned: false },
    ]);
    expect(shell.setWindowNotice).not.toHaveBeenCalled();
  });

  it("puts a Chat and a folder thread's pin back when their Settle is undone", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockReturnValue({ title: "Quarterly report", pinned: true });
    const actions = threadRestRowActions(shell);
    actions.chat.onCompleteThread?.(CHAT_ID);
    actions.work.onCompleteThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));

    for (const notice of shell.offered) notice.undo();
    await vi.waitFor(() =>
      expect(shell.setFolderlessThreadPin).toHaveBeenCalledWith(CHAT_ID, true, 4),
    );
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(3));
    // Reopen first: the pin goes back onto a thread that is in play again.
    expect(shell.reopenFolderlessThread.mock.invocationCallOrder[0]).toBeLessThan(
      shell.setFolderlessThreadPin.mock.invocationCallOrder[0] ?? 0,
    );
    const built = shell.tryWorkRestCommand.mock.calls.map(
      (call) => call[1](4 as never, { title: "Quarterly report" } as never).kind,
    );
    expect(built).toEqual([
      THREAD_COMMAND.folder.complete,
      THREAD_COMMAND.folder.reopen,
      THREAD_COMMAND.folder.pin,
    ]);
    expect(shell.setWindowNotice).not.toHaveBeenCalled();
  });

  it("shows the host's sentence when a Chat or Work pin is refused, and offers no Undo", async () => {
    const shell = shellActions();
    shell.setFolderlessThreadPin.mockResolvedValueOnce({
      status: "refused",
      message: "Chat thread changed; reload and retry.",
    });
    shell.tryWorkRestCommand.mockResolvedValueOnce({
      status: "refused",
      message: "Work Project is unavailable for this window.",
    });
    const actions = threadRestRowActions(shell);
    actions.chat.onPinThread?.(CHAT_ID, true);
    actions.work.onPinThread?.(WORK_ID, true);
    await vi.waitFor(() =>
      expect(shell.setWindowNotice.mock.calls).toEqual(
        expect.arrayContaining([
          [couldNot("pin the thread", "Chat thread changed; reload and retry.")],
          [couldNot("pin the thread", "Work Project is unavailable for this window.")],
        ]),
      ),
    );
    expect(shell.offered).toHaveLength(0);
  });

  it("marks a reopened folder thread Done again on Undo", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockReturnValue({ title: "Quarterly report", workDone: true });
    threadRestRowActions(shell).work.onReopenThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    const undo = shell.tryWorkRestCommand.mock.calls[1]?.[1];
    expect(undo?.(7 as never, { title: "Quarterly report" } as never)).toEqual({
      kind: THREAD_COMMAND.folder.confirmCompletion,
      threadId: WORK_ID,
      expectedVersion: 4,
      deliveryTarget: "Quarterly report",
    });
  });

  it("keeps the newer change's Undo when an older change's reply arrives after it", async () => {
    const shell = shellActions();
    let answerFirst: (value: { readonly status: "ok" }) => void = () => {};
    shell.completeCheckoutThread.mockReturnValueOnce(
      new Promise((resolve) => {
        answerFirst = resolve;
      }),
    );
    const actions = threadRestRowActions(shell);
    actions.code.onCompleteThread?.(CODE_ID);
    actions.code.onPinThread?.(CODE_ID, true);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    answerFirst({ status: "ok" });
    await vi.waitFor(() => expect(shell.completeCheckoutThread).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The settle was asked for first, so its later reply does not replace the
    // pin's Undo.
    expect(shell.offered.map((notice) => notice.title)).toEqual(["Pinned"]);
    expect(threadRestUndoStore.current()?.title).toBe("Pinned");
  });
});

describe("Undo after one change to several selected threads", () => {
  const ids = [1, 2, 3, 4, 5].map((n) => `00000000-0000-4000-8000-0000000000e${String(n)}`);
  const refusedId = ids[2] as string;
  const pinnedId = ids[3] as string;

  it("settles the threads the host accepts, names the one it refuses, and Undo reopens only the accepted ones and puts the pin back", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockImplementation((_mode, id) => ({
      title: `Thread ${id.slice(-1)}`,
      ...(id === pinnedId ? { pinned: true } : {}),
    }));
    shell.completeCheckoutThread.mockImplementation(async (id: string) =>
      id === refusedId
        ? { status: "refused" as const, message: "It is waiting on you." }
        : { status: "ok" as const, version: decodeAggregateVersion(3) },
    );
    const code = threadRestRowActions(shell).code;
    runAsOneThreadRestBatch(() => {
      for (const id of ids) code.onCompleteThread?.(id);
    });
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    // Each thread was sent its own command, in the order they were chosen.
    expect(shell.completeCheckoutThread.mock.calls.map(([id]) => id)).toEqual(ids);
    expect(shell.offered[0]).toMatchObject({ title: "Settled 4 · 1 refused" });
    expect(shell.offered[0]?.detail).toContain("Thread 3: It is waiting on you.");

    shell.offered[0]?.undo();
    await vi.waitFor(() =>
      expect(shell.setCheckoutThreadPin).toHaveBeenCalledWith(pinnedId, true, 4),
    );
    expect(shell.reopenCheckoutThread.mock.calls.map(([id]) => id)).toEqual(
      ids.filter((id) => id !== refusedId),
    );
    // A thread's pin goes back only after its own reopen.
    const reopened = shell.reopenCheckoutThread.mock.calls.findIndex(([id]) => id === pinnedId);
    expect(shell.reopenCheckoutThread.mock.invocationCallOrder[reopened]).toBeLessThan(
      shell.setCheckoutThreadPin.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("pins a Code, a Chat and a folder thread chosen together, each through its own command, and one Undo unpins all three", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    runAsOneThreadRestBatch(() => {
      actions.code.onPinThread?.(CODE_ID, true);
      actions.chat.onPinThread?.(CHAT_ID, true);
      actions.work.onPinThread?.(WORK_ID, true);
    });
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]).toMatchObject({
      title: "Pinned 3",
      detail: "Pinned threads won’t settle from inactivity.",
    });
    expect(shell.setWindowNotice).not.toHaveBeenCalled();

    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    expect(shell.setCheckoutThreadPin.mock.calls).toEqual([
      [CODE_ID, true],
      [CODE_ID, false, 4],
    ]);
    expect(shell.setFolderlessThreadPin.mock.calls).toEqual([
      [CHAT_ID, true],
      [CHAT_ID, false, 4],
    ]);
    const built = shell.tryWorkRestCommand.mock.calls.map((call) =>
      call[1](4 as never, { title: "Quarterly report" } as never),
    );
    expect(built).toEqual([
      { kind: THREAD_COMMAND.folder.pin, threadId: WORK_ID, expectedVersion: 4, pinned: true },
      { kind: THREAD_COMMAND.folder.pin, threadId: WORK_ID, expectedVersion: 4, pinned: false },
    ]);
    expect(shell.setWindowNotice).not.toHaveBeenCalled();
  });

  it("shows the refusals and no Undo when the host refuses every thread", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockImplementation((_mode, id) => ({ title: `Thread ${id.slice(-1)}` }));
    shell.completeCheckoutThread.mockResolvedValue({ status: "refused", message: "Not now." });
    const code = threadRestRowActions(shell).code;
    runAsOneThreadRestBatch(() => {
      for (const id of ids.slice(0, 2)) code.onCompleteThread?.(id);
    });
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("settle 2 threads", "Thread 1: Not now. Thread 2: Not now."),
      ),
    );
    expect(shell.offered).toHaveLength(0);
  });
});

describe("Archive and Restore", () => {
  it("archives a thread of each mode through its own command, and Undo restores each", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    actions.code.onArchiveThread?.(CODE_ID);
    actions.chat.onArchiveThread?.(CHAT_ID);
    actions.work.onArchiveThread?.(WORK_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(3));
    expect(shell.offered.map((notice) => notice.title)).toEqual([
      "Archived",
      "Archived",
      "Archived",
    ]);
    expect(shell.archiveCheckoutThread).toHaveBeenCalledWith(CODE_ID);
    expect(shell.archiveFolderlessThread).toHaveBeenCalledWith(CHAT_ID);

    for (const notice of shell.offered) notice.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(2));
    expect(shell.restoreCheckoutThread).toHaveBeenCalledWith(CODE_ID);
    expect(shell.restoreFolderlessThread).toHaveBeenCalledWith(CHAT_ID);
    const built = shell.tryWorkRestCommand.mock.calls.map((call) =>
      call[1](4 as never, { title: "Quarterly report" } as never),
    );
    expect(built).toEqual([
      {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: WORK_ID,
        expectedVersion: 4,
        lifecycle: "archived",
      },
      {
        kind: THREAD_COMMAND.folder.changeLifecycle,
        threadId: WORK_ID,
        expectedVersion: 4,
        lifecycle: "active",
      },
    ]);
    expect(shell.setWindowNotice).not.toHaveBeenCalled();
  });

  it("says when an archived thread was waiting for an answer, alone and in a selection", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockImplementation((_mode, id) => ({
      title: "Rename the store",
      ...(id === CODE_ID ? { awaitingKind: "user-input" as const } : {}),
    }));
    const { code, chat } = threadRestRowActions(shell);
    code.onArchiveThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]?.detail).toBe(
      "Rename the store was waiting for your answer. Restore it to answer.",
    );
    chat.onArchiveThread?.(CHAT_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));
    expect(shell.offered[1]?.detail).toBe("Rename the store");
    runAsOneThreadRestBatch(() => {
      code.onArchiveThread?.(CODE_ID);
      chat.onArchiveThread?.(CHAT_ID);
    });
    await vi.waitFor(() => expect(shell.offered).toHaveLength(3));
    expect(shell.offered[2]).toMatchObject({
      title: "Archived 2",
      detail: "One was waiting for your answer. Restore it to answer.",
    });
  });

  it("says a question Octant asked was withdrawn, and promises no answer for it", async () => {
    const shell = shellActions();
    shell.threadRestRow.mockImplementation((_mode, id) => ({
      title: "Rename the store",
      awaitingKind: "approval" as const,
      ...(id === CODE_ID ? { askEndsOnArchive: true as const } : {}),
    }));
    const { code, chat } = threadRestRowActions(shell);
    code.onArchiveThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]?.detail).toBe(
      "Rename the store was waiting for your answer. Its question was withdrawn.",
    );
    runAsOneThreadRestBatch(() => {
      code.onArchiveThread?.(CODE_ID);
      chat.onArchiveThread?.(CHAT_ID);
    });
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));
    expect(shell.offered[1]?.detail).toBe(
      "One was waiting for your answer. Restore it to answer. One had a question for you, which was withdrawn.",
    );
  });

  it("leaves the way back to the thread's own composer when it archives the thread in front", async () => {
    const shell = shellActions();
    const actions = threadRestRowActions(shell);
    shell.threadInFront.mockReturnValue(CODE_ID);
    actions.code.onArchiveThread?.(CODE_ID);
    await vi.waitFor(() => expect(shell.archiveCheckoutThread).toHaveBeenCalledWith(CODE_ID));
    // Any other thread, and any other change, still says so with its Undo.
    actions.chat.onArchiveThread?.(CHAT_ID);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]?.title).toBe("Archived");
    actions.code.onPinThread?.(CODE_ID, true);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(2));
    expect(shell.offered[1]?.title).toBe("Pinned");
    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.restoreFolderlessThread).toHaveBeenCalledWith(CHAT_ID));
    expect(shell.restoreCheckoutThread).not.toHaveBeenCalled();
  });

  it("restores an archived thread named by its caller, offers Undo, and says the host accepted it", async () => {
    const shell = shellActions();
    // An archived thread has no row to read.
    shell.threadRestRow.mockReturnValue(undefined as never);
    const onUndone = vi.fn();
    await expect(
      restoreArchivedThread(
        shell,
        { mode: "code", threadId: CODE_ID, title: "Old work" },
        onUndone,
      ),
    ).resolves.toBe(true);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]).toMatchObject({ title: "Restored", detail: "Old work" });

    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.archiveCheckoutThread).toHaveBeenCalledWith(CODE_ID));
    // The caller hears that the thread is archived again, so its page can list it.
    await vi.waitFor(() => expect(onUndone).toHaveBeenCalledOnce());
  });

  it("shows the host's sentence when Restore is refused, and offers no Undo", async () => {
    const shell = shellActions();
    shell.restoreFolderlessThread.mockResolvedValueOnce({
      status: "refused",
      message: "This thread is not archived.",
    } as never);
    await expect(
      restoreArchivedThread(shell, { mode: "chat", threadId: CHAT_ID, title: "Notes" }),
    ).resolves.toBe(false);
    expect(shell.setWindowNotice).toHaveBeenCalledWith(
      couldNot("restore the thread", "This thread is not archived."),
    );
    expect(shell.offered).toHaveLength(0);
  });

  it("marks a Work task Done again when its Archive or its Restore is undone", () => {
    const now = new Date();
    const done = { title: "Quarterly report", workDone: true };
    // The host clears the Done mark on Restore, so it goes back after it.
    expect(inverseThreadRestChange({ kind: "archive" }, done, now)).toEqual([
      { kind: "restore" },
      { kind: "restore-done" },
    ]);
    expect(inverseThreadRestChange({ kind: "restore" }, done, now)).toEqual([
      { kind: "restore-done" },
      { kind: "archive" },
    ]);
    expect(inverseThreadRestChange({ kind: "archive" }, { title: "T" }, now)).toEqual([
      { kind: "restore" },
    ]);
    expect(inverseThreadRestChange({ kind: "restore" }, undefined, now)).toEqual([
      { kind: "archive" },
    ]);
  });

  it("restores a Work task marked Done and marks it Done again before archiving it on Undo", async () => {
    const shell = shellActions();
    await expect(
      restoreArchivedThread(shell, {
        mode: "work",
        threadId: WORK_ID,
        title: "Quarterly report",
        workDone: true,
      }),
    ).resolves.toBe(true);
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.tryWorkRestCommand).toHaveBeenCalledTimes(3));
    const built = shell.tryWorkRestCommand.mock.calls.map(
      (call) => call[1](5 as never, { title: "Quarterly report" } as never) as { kind: string },
    );
    expect(built.map((command) => command.kind)).toEqual([
      THREAD_COMMAND.folder.changeLifecycle,
      THREAD_COMMAND.folder.confirmCompletion,
      THREAD_COMMAND.folder.changeLifecycle,
    ]);
  });

  it("archives several selected threads as one change with one Undo", async () => {
    const shell = shellActions();
    const ids = ["00000000-0000-4000-8000-0000000000c2", "00000000-0000-4000-8000-0000000000c3"];
    const code = threadRestRowActions(shell).code;
    runAsOneThreadRestBatch(() => {
      for (const id of ids) code.onArchiveThread?.(id);
    });
    await vi.waitFor(() => expect(shell.offered).toHaveLength(1));
    expect(shell.offered[0]).toMatchObject({ title: "Archived 2", detail: "2 threads" });
    shell.offered[0]?.undo();
    await vi.waitFor(() => expect(shell.restoreCheckoutThread).toHaveBeenCalledTimes(2));
    expect(shell.restoreCheckoutThread.mock.calls.map(([id]) => id)).toEqual(ids);
  });
});
