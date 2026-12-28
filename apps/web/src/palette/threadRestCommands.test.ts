import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { threadSnoozeChoices } from "@octant/domain";
import { couldNot } from "../shell/windowNotice";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { threadRestRowActions } from "../app/threadRestRowActions";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { threadRest } from "../shell/shellModeRouting";
import { buildOctantCommands, type OctantCommandSources } from "./buildOctantCommands";
import type { OctantCommand } from "./commandModel";

const CODE_ID = "00000000-0000-4000-8000-0000000000c1";
const WORK_ID = "00000000-0000-4000-8000-0000000000d1";
const CHAT_ID = "00000000-0000-4000-8000-0000000000e1";
const IDS = { code: CODE_ID, work: WORK_ID, chat: CHAT_ID } as const;
const SNOOZE = { until: "2099-01-01T00:00:00.000Z", at: "2026-11-24T12:00:00.000Z" };
const SNOOZED = { snooze: SNOOZE, shelf: "snoozed" } as const;

type Mode = keyof typeof IDS;

function shellActions() {
  return {
    archiveFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    restoreFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    archiveCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    restoreCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    completeFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    reopenFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    snoozeFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    wakeFolderlessThread: vi.fn(async () => ({ status: "ok" as const })),
    completeCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    reopenCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    snoozeCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    wakeCheckoutThread: vi.fn(async () => ({ status: "ok" as const })),
    setCheckoutThreadPin: vi.fn(async () => ({ status: "ok" as const })),
    setFolderlessThreadPin: vi.fn(async () => ({ status: "ok" as const })),
    setCheckoutThreadAutoSettle: vi.fn(async () => ({ status: "ok" as const })),
    setFolderlessThreadAutoSettle: vi.fn(async () => ({ status: "ok" as const })),
    restoreCheckoutThreadDoneMark: vi.fn(async () => ({ status: "ok" as const })),
    tryWorkRestCommand: vi.fn(async () => ({ status: "ok" as const })),
    setWindowNotice: vi.fn(),
    offerThreadRestUndo: vi.fn(),
    threadRestRow: vi.fn(() => undefined),
    threadInFront: vi.fn(() => undefined),
  };
}

function sources(overrides: Partial<OctantCommandSources> = {}): OctantCommandSources {
  return {
    projectNames: new Map(),
    onNewThread: vi.fn(),
    onOpenSearch: vi.fn(),
    onOpenSettings: vi.fn(),
    threads: [],
    onOpenThread: vi.fn(),
    projects: [],
    onOpenProject: vi.fn(),
    skills: [],
    pluginServers: [],
    appleProjects: [],
    onOpenAppleProject: vi.fn(),
    ...overrides,
  };
}

function frontCommands(
  mode: Mode,
  state: Partial<ThreadNavigationItem> = {},
  shell = shellActions(),
): ReadonlyArray<OctantCommand> {
  const thread = { threadId: IDS[mode], title: "Controller foundation", ...state };
  return buildOctantCommands(
    sources({
      frontThread: { thread, actions: threadRestRowActions(shell)[mode] },
    }),
  ).filter((command) => command.id.startsWith("thread:front:"));
}

const titles = (commands: ReadonlyArray<OctantCommand>) => commands.map((command) => command.title);

function run(commands: ReadonlyArray<OctantCommand>, title: string): void {
  const command = commands.find((candidate) => candidate.title === title);
  if (command?.action.kind !== "run") throw new Error(`expected a run command ${title}`);
  command.action.run();
}

describe("the commands for the thread in front", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-25T10:00:00"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const snoozeTitles = () =>
    threadSnoozeChoices(new Date()).map((preset) => `Snooze · ${preset.label}`);

  it.each(["code", "work", "chat"] as const)(
    "opens the computer review only for a %s thread with a local move action",
    (mode) => {
      const onReviewMove = vi.fn();
      const commands = buildOctantCommands(
        sources({
          frontThread: {
            thread: { threadId: IDS[mode], title: "Draft" },
            actions: threadRestRowActions(shellActions())[mode],
            onReviewMove,
          },
        }),
      );
      expect(titles(frontCommands(mode))).not.toContain("Move thread to another computer…");
      expect(onReviewMove).not.toHaveBeenCalled();
      run(commands, "Move thread to another computer…");
      expect(onReviewMove).toHaveBeenCalledOnce();
    },
  );

  it.each(["code", "work", "chat"] as const)(
    "offers an open %s thread what its row menu offers",
    (mode) => {
      expect(titles(frontCommands(mode))).toEqual([
        "Pin",
        "Settle",
        "Never settle automatically",
        ...snoozeTitles(),
        "Archive this thread",
      ]);
    },
  );

  it("says the thread's title on none of its rows, and under a snooze time when it wakes", () => {
    const commands = frontCommands("code");
    const details = commands.map((command) => command.detail);
    expect(details).not.toContain("Controller foundation");
    // A snooze with no end names no time, so it alone has no second line.
    for (const preset of threadSnoozeChoices(new Date())) {
      const command = commands.find((entry) => entry.title === `Snooze · ${preset.label}`);
      expect(command).toBeDefined();
      expect(command?.detail === undefined).toBe(preset.whenLabel === undefined);
    }
  });

  it.each(["code", "work", "chat"] as const)(
    "offers a snoozed %s thread Wake in place of the snooze times",
    (mode) => {
      expect(titles(frontCommands(mode, SNOOZED))).toEqual([
        "Pin",
        "Settle",
        "Never settle automatically",
        "Wake",
        "Archive this thread",
      ]);
    },
  );

  it("offers Snooze again when the turn finishes before the wake time", () => {
    const snooze = { ...SNOOZE, duringTurn: true };
    const returned = threadRest(
      { snooze, executing: false },
      { now: new Date(), awaitingInput: false },
    );
    const offered = titles(frontCommands("code", { snooze, ...returned }));
    expect(offered).toEqual(expect.arrayContaining(snoozeTitles()));
    expect(offered).not.toContain("Wake");
  });

  it.each(["code", "work", "chat"] as const)(
    "offers a settled %s thread Un-settle in place of Settle",
    (mode) => {
      const offered = titles(frontCommands(mode, { completedAt: "2026-11-24T09:00:00.000Z" }));
      expect(offered).toContain("Un-settle");
      expect(offered).not.toContain("Settle");
    },
  );

  it.each(["code", "work"] as const)(
    "offers Reopen for a legacy %s thread marked done that never settled",
    (mode) => {
      const offered = titles(
        frontCommands(mode, mode === "code" ? { markedDone: true } : { workDone: true }),
      );
      expect(offered).toContain("Reopen");
      expect(offered).not.toContain("Settle");
    },
  );

  it.each(["code", "work", "chat"] as const)("offers Unpin for a pinned %s thread", (mode) => {
    const offered = titles(frontCommands(mode, { pinned: true }));
    expect(offered).toContain("Unpin");
    expect(offered).not.toContain("Pin");
  });

  it("offers to lift Never from a thread that is set to it, and sets Never on one that is not", () => {
    const shell = shellActions();
    const never = frontCommands("code", { autoSettle: "never" }, shell);
    expect(titles(never)).toContain("Settle automatically by default");
    run(never, "Settle automatically by default");
    expect(shell.setCheckoutThreadAutoSettle).toHaveBeenCalledWith(CODE_ID, "default");
    run(frontCommands("code", {}, shell), "Never settle automatically");
    expect(shell.setCheckoutThreadAutoSettle).toHaveBeenLastCalledWith(CODE_ID, "never");
  });

  it("opens the captured thread’s chooser without reading checks while building commands", () => {
    const loadPendingChecks = vi.fn(async () => []);
    const open = vi.fn();
    const commands = buildOctantCommands(
      sources({
        frontThread: {
          thread: { threadId: CODE_ID, title: "Release" },
          actions: threadRestRowActions({
            ...shellActions(),
            loadPendingChecks,
            threadRestRow: () => ({ title: "Release", checkWaitSupported: true }),
          }).code,
          onCustomSnooze: open,
        },
      }),
    );
    run(commands, "Snooze…");
    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({
        choosePreset: true,
        checkChoices: expect.objectContaining({ threadId: CODE_ID, load: loadPendingChecks }),
      }),
    );
    expect(loadPendingChecks).not.toHaveBeenCalled();
  });

  it("offers nothing when no thread is in front", () => {
    expect(
      buildOctantCommands(sources()).some((command) => command.id.startsWith("thread:front:")),
    ).toBe(false);
  });

  it("lists them ahead of the other threads, so an empty search still reaches them", () => {
    const commands = buildOctantCommands(
      sources({
        threads: [{ threadId: "other", title: "Other", mode: "code" }],
        frontThread: {
          thread: { threadId: CODE_ID, title: "Controller foundation" },
          actions: threadRestRowActions(shellActions()).code,
        },
      }),
    );
    const ids = commands.map((command) => command.id);
    expect(ids.indexOf("thread:front:pin")).toBeLessThan(ids.indexOf("thread:code:other"));
  });

  it("runs the row menu's own Code actions with the thread's id", async () => {
    const shell = shellActions();
    const open = frontCommands("code", {}, shell);
    run(open, "Settle");
    run(open, "Pin");
    run(open, "Snooze · In 1 hour");
    run(frontCommands("code", { pinned: true }, shell), "Unpin");
    run(frontCommands("code", SNOOZED, shell), "Wake");
    run(frontCommands("code", { completedAt: SNOOZE.at }, shell), "Un-settle");
    // Sending loads with the first change.
    await vi.dynamicImportSettled();

    expect(shell.completeCheckoutThread).toHaveBeenCalledWith(CODE_ID);
    expect(shell.setCheckoutThreadPin.mock.calls).toEqual([
      [CODE_ID, true],
      [CODE_ID, false],
    ]);
    expect(shell.snoozeCheckoutThread).toHaveBeenCalledWith(
      CODE_ID,
      new Date(Date.now() + 3_600_000).toISOString(),
    );
    expect(shell.wakeCheckoutThread).toHaveBeenCalledWith(CODE_ID);
    expect(shell.reopenCheckoutThread).toHaveBeenCalledWith(CODE_ID);
  });

  it("counts a snooze time from when it is run, not from when the list was built", async () => {
    const shell = shellActions();
    const commands = frontCommands("chat", {}, shell);
    vi.setSystemTime(new Date("2026-11-25T10:40:00"));
    run(commands, "Snooze · In 1 hour");
    await vi.dynamicImportSettled();
    expect(shell.snoozeFolderlessThread).toHaveBeenCalledWith(
      CHAT_ID,
      new Date(Date.now() + 3_600_000).toISOString(),
    );
  });

  it("reports a refused rest command the way a sidebar row does", async () => {
    const shell = shellActions();
    shell.completeFolderlessThread.mockResolvedValue({
      status: "refused",
      message: "This thread is waiting on you.",
    } as never);
    run(frontCommands("chat", {}, shell), "Settle");
    await vi.waitFor(() =>
      expect(shell.setWindowNotice).toHaveBeenCalledWith(
        couldNot("settle the thread", "This thread is waiting on you."),
      ),
    );
  });

  it("sends a folder thread's rest through the Work command with the row's version", async () => {
    const shell = shellActions();
    run(frontCommands("work", {}, shell), "Settle");
    run(frontCommands("work", SNOOZED, shell), "Wake");
    await vi.dynamicImportSettled();
    const built = (shell.tryWorkRestCommand.mock.calls as unknown[][]).map((call) => {
      const [threadId, command] = call as [string, (version: number) => unknown];
      return [threadId, command(4)];
    });
    expect(built).toEqual([
      [WORK_ID, { kind: THREAD_COMMAND.folder.complete, threadId: WORK_ID, expectedVersion: 4 }],
      [WORK_ID, { kind: THREAD_COMMAND.folder.wake, threadId: WORK_ID, expectedVersion: 4 }],
    ]);
  });

  it("pins and unpins a Chat and a folder thread through their own commands", async () => {
    const shell = shellActions();
    run(frontCommands("chat", {}, shell), "Pin");
    run(frontCommands("chat", { pinned: true }, shell), "Unpin");
    run(frontCommands("work", {}, shell), "Pin");
    run(frontCommands("work", { pinned: true }, shell), "Unpin");
    await vi.dynamicImportSettled();

    expect(shell.setFolderlessThreadPin.mock.calls).toEqual([
      [CHAT_ID, true],
      [CHAT_ID, false],
    ]);
    const built = (shell.tryWorkRestCommand.mock.calls as unknown[][]).map((call) => {
      const [threadId, command] = call as [string, (version: number) => unknown];
      return [threadId, command(4)];
    });
    expect(built).toEqual([
      [
        WORK_ID,
        { kind: THREAD_COMMAND.folder.pin, threadId: WORK_ID, expectedVersion: 4, pinned: true },
      ],
      [
        WORK_ID,
        { kind: THREAD_COMMAND.folder.pin, threadId: WORK_ID, expectedVersion: 4, pinned: false },
      ],
    ]);
    expect(shell.setWindowNotice).not.toHaveBeenCalled();
  });

  it("archives the thread in front of each mode through that mode's own command", async () => {
    const shell = shellActions();
    run(frontCommands("code", {}, shell), "Archive this thread");
    run(frontCommands("chat", {}, shell), "Archive this thread");
    run(frontCommands("work", {}, shell), "Archive this thread");
    await vi.dynamicImportSettled();

    expect(shell.archiveCheckoutThread).toHaveBeenCalledWith(CODE_ID);
    expect(shell.archiveFolderlessThread).toHaveBeenCalledWith(CHAT_ID);
    const built = (shell.tryWorkRestCommand.mock.calls as unknown[][]).map((call) => {
      const [threadId, command] = call as [string, (version: number) => unknown];
      return [threadId, command(4)];
    });
    expect(built).toEqual([
      [
        WORK_ID,
        {
          kind: THREAD_COMMAND.folder.changeLifecycle,
          threadId: WORK_ID,
          expectedVersion: 4,
          lifecycle: "archived",
        },
      ],
    ]);
  });
});
