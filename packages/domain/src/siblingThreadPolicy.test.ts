import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIBLING_THREAD_WAIT_MS,
  MAX_SIBLING_THREAD_LIST_ROWS,
  MAX_SIBLING_THREAD_READS_PER_TURN,
  MAX_SIBLING_THREAD_WAITS_PER_TURN,
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS,
  MAX_SIBLING_THREAD_WAIT_MS,
  decodeProjectId,
  decodeSiblingThreadId,
} from "@octant/contracts";
import {
  SIBLING_THREAD_UNREACHABLE,
  crossProjectLaunchLevel,
  crossProjectThreadsOpen,
  decideSiblingThreadCall,
  launchModelPair,
  decideSiblingThreadTarget,
  listSiblingThreads,
  parseAnySiblingThreadReference,
  parseRemoteSiblingThreadReference,
  parseSiblingThreadReference,
  remoteSiblingThreadReference,
  resolveProviderInstanceIdentifier,
  siblingThreadAccessible,
  siblingThreadActionable,
  siblingThreadActionIngestsContent,
  siblingThreadReference,
  siblingThreadWaitMs,
  threadsToolOperations,
  type SiblingThreadCaller,
  type SiblingThreadFacts,
} from "./siblingThreadPolicy";

const projectA = decodeProjectId("a0000000-0000-4000-8000-000000000001");
const projectB = decodeProjectId("b0000000-0000-4000-8000-000000000001");
const threadId = (n: number) =>
  decodeSiblingThreadId(`c0000000-0000-4000-8000-${String(n).padStart(12, "0")}`);

const caller: SiblingThreadCaller = { threadId: threadId(1), projectId: projectA, mode: "code" };

const sibling = (
  n: number,
  overrides: Partial<SiblingThreadFacts & { stateChangedAt: string }> = {},
) => ({
  threadId: threadId(n),
  projectId: projectA,
  mode: "code" as const,
  closed: false,
  stateChangedAt: `2026-10-13T07:00:${String(n % 60).padStart(2, "0")}.000Z`,
  ...overrides,
});

const unreachable = {
  status: "refused",
  reason: "unauthorized",
  message: SIBLING_THREAD_UNREACHABLE,
};

describe("sibling thread policy", () => {
  it("lists only the other open checkout threads of the caller's Project, newest change first", () => {
    const listed = listSiblingThreads(caller, [
      sibling(1),
      sibling(2, { stateChangedAt: "2026-10-13T07:00:00.000Z" }),
      sibling(3, { stateChangedAt: "2026-10-13T08:00:00.000Z" }),
      sibling(4, { closed: true }),
      sibling(5, { projectId: projectB }),
      sibling(6, { mode: "work" }),
      sibling(7, { projectId: undefined }),
    ]);

    expect(listed.threads.map((thread) => thread.threadId)).toEqual([threadId(3), threadId(2)]);
    expect(listed.truncated).toBe(false);
  });

  it("lists nothing for a caller outside a Project, in Chat, or of another mode than its siblings", () => {
    const candidates = [sibling(2), sibling(3)];

    expect(listSiblingThreads({ ...caller, projectId: undefined }, candidates).threads).toEqual([]);
    expect(listSiblingThreads({ ...caller, mode: "work" }, candidates).threads).toEqual([]);
    expect(
      listSiblingThreads({ ...caller, mode: "chat" }, [
        sibling(2, { mode: "chat" }),
        sibling(3, { mode: "chat" }),
      ]).threads,
    ).toEqual([]);
  });

  it("lists the other open folder threads of a Work caller's Project", () => {
    const workCaller: SiblingThreadCaller = { ...caller, mode: "work" };
    const listed = listSiblingThreads(workCaller, [
      sibling(1, { mode: "work" }),
      sibling(2, { mode: "work" }),
      sibling(3, { mode: "work", closed: true }),
      sibling(4, { mode: "work", projectId: projectB }),
      sibling(5),
    ]);

    expect(listed.threads.map((thread) => thread.threadId)).toEqual([threadId(2)]);
  });

  it("caps the list and says when readable threads were left out", () => {
    const candidates = Array.from({ length: MAX_SIBLING_THREAD_LIST_ROWS + 1 }, (_, index) =>
      sibling(index + 2),
    );

    const listed = listSiblingThreads(caller, candidates);

    expect(listed.threads).toHaveLength(MAX_SIBLING_THREAD_LIST_ROWS);
    expect(listed.truncated).toBe(true);
    expect(listSiblingThreads(caller, candidates.slice(1)).truncated).toBe(false);
  });

  it("admits a reference to a thread that is still readable", () => {
    const target = sibling(2);
    const reference = siblingThreadReference({ threadId: target.threadId, projectId: projectA });

    expect(parseSiblingThreadReference(reference)).toEqual({
      threadId: target.threadId,
      projectId: projectA,
    });
    expect(decideSiblingThreadTarget({ caller, reference, target })).toEqual({
      status: "admitted",
      target,
    });
  });

  it("refuses every reference outside the readable set in the same words as an unknown one", () => {
    const referenceTo = (target: SiblingThreadFacts) =>
      siblingThreadReference({
        threadId: target.threadId,
        projectId: target.projectId ?? projectA,
      });
    const otherProject = sibling(3, { projectId: projectB });
    const work = sibling(4, { mode: "work" });

    const refusals = [
      decideSiblingThreadTarget({ caller, reference: "not a reference", target: undefined }),
      decideSiblingThreadTarget({ caller, reference: threadId(2), target: sibling(2) }),
      decideSiblingThreadTarget({ caller, reference: referenceTo(sibling(2)), target: undefined }),
      decideSiblingThreadTarget({
        caller,
        reference: referenceTo(otherProject),
        target: otherProject,
      }),
      decideSiblingThreadTarget({ caller, reference: referenceTo(work), target: work }),
      decideSiblingThreadTarget({ caller, reference: referenceTo(sibling(1)), target: sibling(1) }),
    ];

    for (const refusal of refusals) expect(refusal).toEqual(unreachable);
  });

  it("refuses a reference to a thread completed or archived after it was listed", () => {
    const reference = siblingThreadReference({ threadId: threadId(2), projectId: projectA });

    expect(
      decideSiblingThreadTarget({ caller, reference, target: sibling(2, { closed: true }) }),
    ).toEqual(unreachable);
  });

  it("refuses a reference whose thread has moved to another Project, even back into the caller's", () => {
    const listedInB = siblingThreadReference({ threadId: threadId(2), projectId: projectB });

    expect(decideSiblingThreadTarget({ caller, reference: listedInB, target: sibling(2) })).toEqual(
      unreachable,
    );
    expect(
      decideSiblingThreadTarget({
        caller,
        reference: siblingThreadReference({ threadId: threadId(2), projectId: projectA }),
        target: sibling(2, { projectId: projectB }),
      }),
    ).toEqual(unreachable);
  });

  it("never resolves a reference to a different thread than the one it names", () => {
    const reference = siblingThreadReference({ threadId: threadId(2), projectId: projectA });

    expect(decideSiblingThreadTarget({ caller, reference, target: sibling(3) })).toEqual(
      unreachable,
    );
  });

  it("refuses the read and the wait past the per-turn bound, and never counts list", () => {
    expect(
      decideSiblingThreadCall({
        action: "read",
        readsThisTurn: MAX_SIBLING_THREAD_READS_PER_TURN - 1,
        waitsThisTurn: 0,
      }),
    ).toEqual({ status: "admitted" });
    expect(
      decideSiblingThreadCall({
        action: "read",
        readsThisTurn: MAX_SIBLING_THREAD_READS_PER_TURN,
        waitsThisTurn: 0,
      }),
    ).toMatchObject({ status: "refused", reason: "rate-limited" });
    expect(
      decideSiblingThreadCall({
        action: "wait",
        readsThisTurn: MAX_SIBLING_THREAD_READS_PER_TURN,
        waitsThisTurn: MAX_SIBLING_THREAD_WAITS_PER_TURN - 1,
      }),
    ).toEqual({ status: "admitted" });
    expect(
      decideSiblingThreadCall({
        action: "wait",
        readsThisTurn: 0,
        waitsThisTurn: MAX_SIBLING_THREAD_WAITS_PER_TURN,
      }),
    ).toMatchObject({ status: "refused", reason: "rate-limited" });
    expect(
      decideSiblingThreadCall({
        action: "list",
        readsThisTurn: MAX_SIBLING_THREAD_READS_PER_TURN,
        waitsThisTurn: MAX_SIBLING_THREAD_WAITS_PER_TURN,
      }),
    ).toEqual({ status: "admitted" });
  });

  it("imposes no per-turn read or wait cap outside Strict and honors custom limits under Strict", () => {
    expect(
      decideSiblingThreadCall({
        action: "read",
        readsThisTurn: MAX_SIBLING_THREAD_READS_PER_TURN + 25,
        waitsThisTurn: 0,
        strict: false,
        readLimit: 2,
      }),
    ).toEqual({ status: "admitted" });
    expect(
      decideSiblingThreadCall({
        action: "wait",
        readsThisTurn: 0,
        waitsThisTurn: MAX_SIBLING_THREAD_WAITS_PER_TURN + 25,
        strict: false,
        waitLimit: 1,
      }),
    ).toEqual({ status: "admitted" });
    expect(
      decideSiblingThreadCall({
        action: "read",
        readsThisTurn: 11,
        waitsThisTurn: 0,
        strict: true,
        readLimit: 12,
      }),
    ).toEqual({ status: "admitted" });
    expect(
      decideSiblingThreadCall({
        action: "read",
        readsThisTurn: 12,
        waitsThisTurn: 0,
        strict: true,
        readLimit: 12,
      }),
    ).toEqual({
      status: "refused",
      reason: "rate-limited",
      message: "This turn has already read 12 threads.",
    });
    expect(
      decideSiblingThreadCall({
        action: "wait",
        readsThisTurn: 0,
        waitsThisTurn: 5,
        strict: true,
        waitLimit: 6,
      }),
    ).toEqual({ status: "admitted" });
    expect(
      decideSiblingThreadCall({
        action: "wait",
        readsThisTurn: 0,
        waitsThisTurn: 6,
        strict: true,
        waitLimit: 6,
      }),
    ).toEqual({
      status: "refused",
      reason: "rate-limited",
      message: "This turn has already waited 6 times.",
    });
  });

  it("blocks a wait for the default when no timeout is named and never past the child-run bound", () => {
    expect(siblingThreadWaitMs(undefined)).toBe(DEFAULT_SIBLING_THREAD_WAIT_MS);
    expect(siblingThreadWaitMs(5_000)).toBe(5_000);
    expect(siblingThreadWaitMs(-1)).toBe(0);
    expect(siblingThreadWaitMs(MAX_SIBLING_THREAD_WAIT_MS * 10)).toBe(
      DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS,
    );
    expect(DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS).toBe(120_000);
    expect(siblingThreadWaitMs(600_000, 900_000)).toBe(600_000);
    expect(siblingThreadWaitMs(1_000_000, 900_000)).toBe(900_000);
  });

  it("marks the caller as having read outside content on list and read, but not on wait", () => {
    expect(siblingThreadActionIngestsContent("list")).toBe(true);
    expect(siblingThreadActionIngestsContent("read")).toBe(true);
    expect(siblingThreadActionIngestsContent("wait")).toBe(false);
  });

  describe("the operations a turn is offered", () => {
    const code = {
      mode: "code" as const,
      posture: "approval-gated",
      profileAllowsRead: true,
      profileAllowsSend: true,
      profileAllowsBoard: true,
      messagingCarried: true,
      plannerThread: false,
    };

    it("offers a checkout turn reading and messaging, and its planner the board too", () => {
      expect(threadsToolOperations(code)).toEqual([
        "help",
        "list",
        "read",
        "wait",
        "send",
        "acknowledge",
        "receipts",
      ]);
      expect(threadsToolOperations({ ...code, plannerThread: true })).toContain("board");
    });

    it("keeps messaging out of Plan and out of a profile that names only the read operations", () => {
      expect(threadsToolOperations({ ...code, posture: "plan" })).toEqual([
        "help",
        "list",
        "read",
        "wait",
      ]);
      expect(threadsToolOperations({ ...code, profileAllowsSend: false })).not.toContain("send");
      const readOnlyExtended = threadsToolOperations({
        ...code,
        extendedLifecycleOffered: true,
        profileAllowsSend: false,
      });
      expect(readOnlyExtended).not.toContain("launch");
      expect(readOnlyExtended).not.toContain("attach");
      expect(readOnlyExtended).toContain("queue");
      expect(readOnlyExtended).toContain("pending-requests");

      // Plan advertises lifecycle families that have Plan-safe reads while withholding mutation-only operations.
      const planExtended = threadsToolOperations({
        ...code,
        posture: "plan",
        extendedLifecycleOffered: true,
      });
      expect(planExtended).toEqual([
        "help",
        "list",
        "read",
        "wait",
        "search",
        "worktree-status",
        "worktree-list",
        "configure",
        "transfer",
        "queue",
        "pending-requests",
      ]);
    });

    it("offers a Work coordinator start outside Plan, and never offers board or start to an ordinary folder turn", () => {
      const work = { ...code, mode: "work", posture: undefined, plannerThread: true } as const;
      expect(
        threadsToolOperations({
          ...work,
          coordinatorLevel: "full-access",
          profileAllowsStart: true,
        }),
      ).toEqual(["help", "list", "read", "wait", "send", "acknowledge", "receipts", "start"]);
      expect(
        threadsToolOperations({
          ...work,
          coordinatorLevel: "plan",
          profileAllowsStart: true,
        }),
      ).not.toContain("start");
      expect(
        threadsToolOperations({
          ...work,
          profileAllowsStart: true,
        }),
      ).toEqual(["help", "list", "read", "wait", "send", "acknowledge", "receipts"]);
      expect(threadsToolOperations({ ...work, messagingCarried: false })).toEqual([
        "help",
        "list",
        "read",
        "wait",
      ]);
      expect(threadsToolOperations({ ...work, profileAllowsSend: false })).not.toContain("send");
    });

    it("offers the actions to a folder turn outside Plan, without the worktree reads", () => {
      const work = {
        ...code,
        mode: "work",
        posture: "auto",
        extendedLifecycleOffered: true,
      } as const;
      expect(threadsToolOperations(work)).toEqual([
        "help",
        "list",
        "read",
        "wait",
        "search",
        "send",
        "acknowledge",
        "receipts",
        "launch",
        "interrupt",
        "organize",
        "update",
        "configure",
        "transfer",
        "queue",
        "pending-requests",
        "attach",
      ]);
      expect(threadsToolOperations({ ...work, posture: "plan" })).not.toContain("launch");
    });

    it("offers search alone when only search is offered", () => {
      const work = { ...code, mode: "work", posture: "plan", searchOffered: true } as const;
      expect(threadsToolOperations(work)).toEqual(["help", "list", "read", "wait", "search"]);
      expect(
        threadsToolOperations({ ...code, searchOffered: true, profileAllowsSend: false }),
      ).toEqual(["help", "list", "read", "wait", "search"]);
      expect(threadsToolOperations({ ...work, profileAllowsRead: false })).not.toContain("search");
    });

    it("offers move-to-worktree only to an attended checkout turn outside Plan on a shared checkout", () => {
      expect(threadsToolOperations(code)).not.toContain("move-to-worktree");
      expect(threadsToolOperations({ ...code, worktreeMoveOffered: true })).toContain(
        "move-to-worktree",
      );
      expect(
        threadsToolOperations({ ...code, posture: "plan", worktreeMoveOffered: true }),
      ).not.toContain("move-to-worktree");
      expect(
        threadsToolOperations({
          ...code,
          mode: "work",
          posture: undefined,
          worktreeMoveOffered: true,
        }),
      ).not.toContain("move-to-worktree");
      expect(
        threadsToolOperations({
          ...code,
          profileAllowsRead: false,
          profileAllowsSend: false,
          worktreeMoveOffered: true,
        }),
      ).not.toContain("move-to-worktree");
    });

    it("offers board only to the designated planner whose profile names it", () => {
      expect(threadsToolOperations(code)).not.toContain("board");
      expect(
        threadsToolOperations({ ...code, plannerThread: true, profileAllowsBoard: false }),
      ).not.toContain("board");
    });

    it("offers Navigator's conversation the read operations and nothing that messages, starts, or moves a thread", () => {
      expect(
        threadsToolOperations({
          ...code,
          mode: "chat",
          posture: undefined,
          hostConversation: true,
          plannerThread: true,
          coordinatorLevel: "full-access",
          profileAllowsStart: true,
          worktreeMoveOffered: true,
        }),
      ).toEqual(["help", "list", "read", "wait"]);
    });

    it("offers no operation, not even help, to Chat or to a profile that names none", () => {
      expect(threadsToolOperations({ ...code, mode: "chat" })).toEqual([]);
      expect(
        threadsToolOperations({
          ...code,
          profileAllowsRead: false,
          profileAllowsSend: false,
          profileAllowsBoard: false,
        }),
      ).toEqual([]);
    });
  });

  describe("cross-Project admission and remote references", () => {
    const widerCaller: SiblingThreadCaller = { ...caller, widerView: true };

    it("lets a coordinator work with its own worker in another Project on the scope alone", () => {
      const worker = sibling(2, { projectId: projectB, coordinatorReach: "directs" });
      expect(siblingThreadAccessible(widerCaller, worker, "text")).toBe(true);
      expect(siblingThreadActionable(widerCaller, worker)).toBe(true);
      expect(siblingThreadAccessible(widerCaller, { ...worker, closed: true }, "text")).toBe(false);
    });

    it("gives a turn without the wider view nothing from the scope", () => {
      const worker = sibling(2, { projectId: projectB, coordinatorReach: "directs" });
      expect(siblingThreadAccessible(caller, worker, "text")).toBe(false);
      expect(siblingThreadActionable(caller, worker)).toBe(false);
    });

    it("shuts a closed pair in two Projects, whatever the window and the switch allow", () => {
      const open = {
        projectId: projectB,
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      };
      const closed = sibling(2, { ...open, coordinatorReach: "closed" });
      expect(siblingThreadActionable(widerCaller, sibling(2, open))).toBe(true);
      expect(siblingThreadAccessible(widerCaller, closed, "status")).toBe(false);
      expect(siblingThreadActionable(widerCaller, closed)).toBe(false);
    });

    it("gives a worker nothing more than a message to its coordinator in another Project", () => {
      const coordinator = sibling(2, { projectId: projectB, coordinatorReach: "answers" });
      expect(siblingThreadAccessible(widerCaller, coordinator, "text")).toBe(false);
      expect(siblingThreadActionable(widerCaller, coordinator)).toBe(false);
    });

    it("refuses an action across Projects when the target's provider rule does not admit the caller", () => {
      const open = sibling(2, {
        projectId: projectB,
        mode: "work",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      });
      expect(siblingThreadActionable(widerCaller, open)).toBe(true);
      expect(
        siblingThreadActionable(widerCaller, { ...open, providerRuleAdmitsCaller: false }),
      ).toBe(false);
      expect(siblingThreadActionable(widerCaller, { ...open, windowCanReachProject: false })).toBe(
        false,
      );
      expect(
        siblingThreadActionable(widerCaller, { ...open, crossProjectThreadReadsEnabled: false }),
      ).toBe(false);
      expect(siblingThreadActionable(widerCaller, { ...open, mode: "chat" })).toBe(false);
      // A closed thread stays actionable, so an agent can reopen or unarchive it.
      const closed: SiblingThreadFacts = { ...open, closed: true };
      expect(siblingThreadActionable(widerCaller, closed)).toBe(true);
      // In its own Project the caller acts as built, without the switch.
      expect(siblingThreadActionable(caller, sibling(3))).toBe(true);
      expect(
        siblingThreadActionable(
          { threadId: threadId(1), projectId: undefined, mode: "chat", hostConversation: true },
          open,
        ),
      ).toBe(false);
    });

    it("acts in another Project only for a caller that reads there, as the read rule does", () => {
      const open = sibling(2, {
        projectId: projectB,
        mode: "work",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      });
      expect(siblingThreadActionable(widerCaller, open)).toBe(true);
      expect(siblingThreadActionable(caller, open)).toBe(false);
      expect(siblingThreadActionable({ ...caller, widerView: false }, open)).toBe(false);
      // The other mode in the caller's own Project is reached the same way.
      expect(siblingThreadActionable(caller, sibling(4, { mode: "work" }))).toBe(false);
      // Its own Project and mode need no wider view.
      expect(siblingThreadActionable(caller, sibling(3))).toBe(true);
    });

    it("withholds a Project with a provider rule whose switch was never set", () => {
      expect(crossProjectThreadsOpen({})).toBe(true);
      expect(crossProjectThreadsOpen({ crossProjectThreadReads: "disabled" })).toBe(false);
      const ruled = {
        providerPolicy: { mode: "whitelist", providerInstanceIds: [] },
      } as const;
      expect(crossProjectThreadsOpen(ruled)).toBe(false);
      expect(crossProjectThreadsOpen({ ...ruled, crossProjectThreadReads: "enabled" })).toBe(true);
    });

    it("starts a thread in another Project at the lower of the two levels, asking only above the caller's", () => {
      expect(crossProjectLaunchLevel({ caller: "auto", newThread: "full-access" })).toEqual({
        level: "auto",
        asks: false,
      });
      expect(crossProjectLaunchLevel({ caller: "full-access", newThread: "auto" })).toEqual({
        level: "auto",
        asks: false,
      });
      expect(
        crossProjectLaunchLevel({ named: "full-access", caller: "auto", newThread: "auto" }),
      ).toEqual({ level: "full-access", asks: true });
      expect(
        crossProjectLaunchLevel({ named: "ask-first", caller: "auto", newThread: "full-access" }),
      ).toEqual({ level: "ask-first", asks: false });
    });

    it("admits status across reachable folder and checkout Projects only when widerView is on and provider policy admits the caller", () => {
      const otherCode = sibling(2, {
        projectId: projectB,
        mode: "code",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      });
      const otherWork = sibling(3, {
        projectId: projectB,
        mode: "work",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      });
      const chat = sibling(4, {
        projectId: projectB,
        mode: "chat",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      });
      const policyBlocked = sibling(5, {
        projectId: projectB,
        mode: "code",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: false,
        crossProjectThreadReadsEnabled: true,
      });
      const unreachableProject = sibling(6, {
        projectId: projectB,
        mode: "code",
        windowCanReachProject: false,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: true,
      });

      // Without widerView (outside agents), another Project stays unseen.
      expect(siblingThreadAccessible(caller, otherCode, "status")).toBe(false);
      // With widerView, open folder and checkout threads in reachable, policy-admitted Projects show up for status.
      expect(siblingThreadAccessible(widerCaller, otherCode, "status")).toBe(true);
      expect(siblingThreadAccessible(widerCaller, otherWork, "status")).toBe(true);
      expect(siblingThreadAccessible(widerCaller, chat, "status")).toBe(false);
      expect(siblingThreadAccessible(widerCaller, policyBlocked, "status")).toBe(false);
      expect(siblingThreadAccessible(widerCaller, unreachableProject, "status")).toBe(false);
    });

    it("requires the target Project switch for cross-Project status and transcript reads while allowing same-Project reads", () => {
      const otherOff = sibling(2, {
        projectId: projectB,
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: false,
      });
      const otherOn = { ...otherOff, crossProjectThreadReadsEnabled: true };
      const sameProject = sibling(3, { providerRuleAdmitsCaller: true });

      expect(siblingThreadAccessible(widerCaller, otherOff, "status")).toBe(false);
      expect(siblingThreadAccessible(widerCaller, otherOff, "text")).toBe(false);
      expect(siblingThreadAccessible(widerCaller, otherOn, "status")).toBe(true);
      expect(siblingThreadAccessible(widerCaller, otherOn, "text")).toBe(true);
      expect(
        siblingThreadAccessible(
          widerCaller,
          { ...otherOn, providerRuleAdmitsCaller: false },
          "text",
        ),
      ).toBe(false);
      expect(siblingThreadAccessible(caller, sameProject, "text")).toBe(true);
    });

    it("lets Navigator's conversation list and read every open thread its window reaches, with no per-Project switch", () => {
      const navigator: SiblingThreadCaller = {
        threadId: threadId(1),
        projectId: undefined,
        mode: "chat",
        widerView: true,
        hostConversation: true,
      };
      const reachable = sibling(2, {
        projectId: projectB,
        mode: "work",
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
        crossProjectThreadReadsEnabled: false,
      });

      expect(siblingThreadAccessible(navigator, reachable, "status")).toBe(true);
      expect(siblingThreadAccessible(navigator, reachable, "text")).toBe(true);
      expect(siblingThreadAccessible(navigator, { ...reachable, mode: "code" }, "text")).toBe(true);
    });

    it("keeps from Navigator a thread its window cannot reach, one a provider rule refuses its model, a closed one, and every text thread", () => {
      const navigator: SiblingThreadCaller = {
        threadId: threadId(1),
        projectId: undefined,
        mode: "chat",
        widerView: true,
        hostConversation: true,
      };
      const reachable = sibling(2, {
        projectId: projectB,
        windowCanReachProject: true,
        providerRuleAdmitsCaller: true,
      });

      for (const hidden of [
        { ...reachable, windowCanReachProject: false },
        { ...reachable, providerRuleAdmitsCaller: false },
        { ...reachable, closed: true },
        { ...reachable, mode: "chat" as const },
        { ...reachable, threadId: navigator.threadId },
      ]) {
        expect(siblingThreadAccessible(navigator, hidden, "status")).toBe(false);
        expect(siblingThreadAccessible(navigator, hidden, "text")).toBe(false);
      }
      // An ordinary text thread stays outside the tool whatever view it claims.
      expect(
        siblingThreadAccessible({ ...navigator, hostConversation: false }, reachable, "status"),
      ).toBe(false);
    });

    it("formats and parses remote references without widening local reference parsing", () => {
      const memberId = "d0000000-0000-4000-8000-000000000009" as never;
      const remote = remoteSiblingThreadReference({
        threadId: threadId(2),
        projectId: projectB,
        memberId,
      });
      expect(parseSiblingThreadReference(remote)).toBeUndefined();
      expect(parseRemoteSiblingThreadReference(remote)).toEqual({
        threadId: threadId(2),
        projectId: projectB,
        memberId,
      });
      expect(parseAnySiblingThreadReference(remote)).toEqual({
        kind: "remote",
        threadId: threadId(2),
        projectId: projectB,
        memberId,
      });
    });
  });
});

describe("the model a launched thread runs on", () => {
  const offered = [
    { providerInstanceId: "anthropic-1", ready: true, modelIds: ["claude-x", "claude-y"] },
    { providerInstanceId: "openai-1", ready: true, modelIds: ["gpt-a", "gpt-b"] },
    { providerInstanceId: "openai-2", ready: true, modelIds: ["gpt-a"] },
  ];
  const fallback = { providerInstanceId: "anthropic-1", modelId: "claude-y" };

  it("keeps a launch that names neither or both halves as it is", () => {
    expect(launchModelPair({ fallback, offered })).toEqual({ status: "unnamed" });
    expect(
      launchModelPair({ providerInstanceId: "openai-1", modelId: "gpt-b", fallback, offered }),
    ).toEqual({ status: "named", providerInstanceId: "openai-1", modelId: "gpt-b" });
  });

  it("gives a named provider the launch's own model when that model is its, and otherwise the first model it lists", () => {
    expect(launchModelPair({ providerInstanceId: "anthropic-1", fallback, offered })).toEqual({
      status: "named",
      providerInstanceId: "anthropic-1",
      modelId: "claude-y",
    });
    expect(launchModelPair({ providerInstanceId: "openai-1", fallback, offered })).toEqual({
      status: "named",
      providerInstanceId: "openai-1",
      modelId: "gpt-a",
    });
    expect(
      launchModelPair({ providerInstanceId: "openai-1", fallback: undefined, offered }),
    ).toEqual({ status: "named", providerInstanceId: "openai-1", modelId: "gpt-a" });
  });

  it("refuses a named provider that lists no model, naming the choice", () => {
    expect(launchModelPair({ providerInstanceId: "gone-1", fallback, offered })).toEqual({
      status: "refused",
      message:
        'Provider "gone-1" lists no model to start a thread on; name providerInstanceId and modelId together.',
    });
  });

  it("gives a named model the one provider that lists it, and refuses none or several, naming the choice", () => {
    expect(launchModelPair({ modelId: "gpt-b", fallback, offered })).toEqual({
      status: "named",
      providerInstanceId: "openai-1",
      modelId: "gpt-b",
    });
    expect(launchModelPair({ modelId: "gpt-a", fallback, offered })).toEqual({
      status: "refused",
      message: 'Model "gpt-a" is offered by openai-1 and openai-2; name providerInstanceId too.',
    });
    expect(launchModelPair({ modelId: "nowhere", fallback, offered })).toEqual({
      status: "refused",
      message:
        'No provider lists model "nowhere"; name a model a provider offers, with its providerInstanceId.',
    });
  });

  it("refuses a provider that runs no threads now in its own words, and passes it over for a model named alone", () => {
    const withheld = [
      {
        providerInstanceId: "endpoint-1",
        displayName: "My endpoint",
        enabled: true,
        threadsRefused: "The harness is off.",
        ready: true,
        modelIds: ["gpt-a", "local-a"],
      },
      { providerInstanceId: "openai-1", ready: true, modelIds: ["gpt-a"] },
    ];
    const refused = { status: "refused", message: "The harness is off." };

    expect(
      launchModelPair({
        providerInstanceId: "endpoint-1",
        modelId: "local-a",
        fallback,
        offered: withheld,
      }),
    ).toEqual(refused);
    expect(
      launchModelPair({ providerInstanceId: "My endpoint", fallback, offered: withheld }),
    ).toEqual(refused);
    expect(launchModelPair({ modelId: "gpt-a", fallback, offered: withheld })).toEqual({
      status: "named",
      providerInstanceId: "openai-1",
      modelId: "gpt-a",
    });
  });

  it("prefers the one ready provider that lists a named model, and falls back to an unready one only when no ready one lists it", () => {
    const mixed = [
      { providerInstanceId: "openai-1", ready: false, modelIds: ["gpt-a", "gpt-c"] },
      { providerInstanceId: "openai-2", ready: true, modelIds: ["gpt-a"] },
      { providerInstanceId: "openai-3", ready: false, modelIds: ["gpt-c", "gpt-d"] },
    ];
    expect(launchModelPair({ modelId: "gpt-a", fallback, offered: mixed })).toEqual({
      status: "named",
      providerInstanceId: "openai-2",
      modelId: "gpt-a",
    });
    // Only an unready provider lists it: it starts there, and the provider says why it cannot run.
    expect(launchModelPair({ modelId: "gpt-d", fallback, offered: mixed })).toEqual({
      status: "named",
      providerInstanceId: "openai-3",
      modelId: "gpt-d",
    });
    // Two unready providers and no ready one: the choice is still the caller's.
    expect(launchModelPair({ modelId: "gpt-c", fallback, offered: mixed })).toEqual({
      status: "refused",
      message: 'Model "gpt-c" is offered by openai-1 and openai-3; name providerInstanceId too.',
    });
  });

  it("refuses a named pair the host knows cannot run, but not one whose provider is only not ready", () => {
    expect(
      launchModelPair({ providerInstanceId: "openai-1", modelId: "claude-x", fallback, offered }),
    ).toEqual({
      status: "refused",
      message:
        'Provider "openai-1" does not list model "claude-x"; name a model it lists, or the provider that lists yours.',
    });
    expect(
      launchModelPair({ providerInstanceId: "gone-1", modelId: "gpt-a", fallback, offered }),
    ).toEqual({
      status: "refused",
      message: 'No provider "gone-1" is set up on this host; name one it lists.',
    });
    const unready = [{ providerInstanceId: "openai-1", ready: false, modelIds: ["gpt-a"] }];
    expect(
      launchModelPair({
        providerInstanceId: "openai-1",
        modelId: "gpt-a",
        fallback,
        offered: unready,
      }),
    ).toEqual({ status: "named", providerInstanceId: "openai-1", modelId: "gpt-a" });
  });

  it("matches a unique profile displayName case-insensitively and refuses disabled or duplicate profile names", () => {
    const profiles = [
      {
        providerInstanceId: "claude-default",
        displayName: "Claude",
        enabled: true,
        ready: true,
        modelIds: ["claude-opus-5-5"],
      },
      {
        providerInstanceId: "claude-aurora",
        displayName: "Claude Aurora",
        enabled: true,
        ready: true,
        modelIds: ["claude-opus-5-5"],
      },
      {
        providerInstanceId: "claude-archive",
        displayName: "Claude Archive",
        enabled: false,
        ready: false,
        modelIds: ["claude-opus-5-5"],
      },
    ];
    expect(resolveProviderInstanceIdentifier("claude aurora", profiles)).toMatchObject({
      providerInstanceId: "claude-aurora",
    });
    expect(
      launchModelPair({
        providerInstanceId: "claude aurora",
        modelId: "claude-opus-5-5",
        fallback: undefined,
        offered: profiles,
      }),
    ).toEqual({
      status: "named",
      providerInstanceId: "claude-aurora",
      modelId: "claude-opus-5-5",
    });
    expect(
      launchModelPair({
        providerInstanceId: "Claude Archive",
        modelId: "claude-opus-5-5",
        fallback: undefined,
        offered: profiles,
      }),
    ).toEqual({
      status: "refused",
      message: 'Provider "Claude Archive" is disabled on this host.',
    });
    const duplicate = [
      ...profiles,
      {
        providerInstanceId: "claude-aurora-2",
        displayName: "Claude Aurora",
        enabled: true,
        ready: true,
        modelIds: ["claude-opus-5-5"],
      },
    ];
    expect(resolveProviderInstanceIdentifier("Claude Aurora", duplicate)).toBe("ambiguous");
    expect(
      launchModelPair({
        providerInstanceId: "Claude Aurora",
        modelId: "claude-opus-5-5",
        fallback: undefined,
        offered: duplicate,
      }),
    ).toEqual({
      status: "refused",
      message: 'Multiple providers match "Claude Aurora"; name its exact providerInstanceId.',
    });
  });

  it("includes capabilities in threadsToolOperations when capability reads are wired", () => {
    expect(
      threadsToolOperations({
        mode: "code",
        posture: "plan",
        profileAllowsRead: true,
        profileAllowsSend: false,
        profileAllowsBoard: false,
        messagingCarried: true,
        plannerThread: false,
        capabilitiesOffered: true,
      }),
    ).toContain("capabilities");
  });
});
