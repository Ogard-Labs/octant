import { promptTitle } from "@octant/domain/thread-title-policy";
import { randomUUID } from "node:crypto";
import {
  NAVIGATOR_TOOL_NAME,
  decodeNavigatorProposalId,
  type AggregateVersion,
  type ThreadId,
  type ShellSettings,
  type WindowId,
} from "@octant/contracts";
import { SIBLING_THREAD_UNREACHABLE, defaultShellSettings } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { NavigatorFollowedThreads } from "./navigatorFollowedThreads";
import { NavigatorOpenRequests, type NavigatorOpenTarget } from "./navigatorOpenRequests";
import { NavigatorProposalService } from "./navigatorProposalService";
import { createNavigatorTools, type NavigatorThreadTarget } from "./navigatorTools";

const windowId = "f0000000-0000-4000-8000-0000000000ff" as WindowId;
const otherWindow = "f0000000-0000-4000-8000-0000000000aa" as WindowId;
const navigatorThread = "c0000000-0000-4000-8000-000000000001" as ThreadId;
const reference = "c0000000-0000-4000-8000-000000000002@a0000000-0000-4000-8000-000000000001";
const target: NavigatorThreadTarget = {
  threadId: "c0000000-0000-4000-8000-000000000002",
  mode: "code",
  title: "Fix the flaky upload test",
  projectTitle: "Octant",
};

const project = {
  projectId: "a0000000-0000-4000-8000-000000000001",
  title: "Octant",
  mode: "code",
} as const;
const otherProject = {
  projectId: "a0000000-0000-4000-8000-000000000002",
  title: "Research",
  mode: "work",
} as const;
const newThread = "c0000000-0000-4000-8000-000000000009";
/** The ids the host gives the threads it starts, in order. */
const newThreads = [
  newThread,
  "c0000000-0000-4000-8000-000000000010",
  "c0000000-0000-4000-8000-000000000011",
] as const;

function harness() {
  const proposals = new NavigatorProposalService({ uuid: randomUUID, now: () => 0 });
  const followed = new NavigatorFollowedThreads({ now: () => 0 });
  const state = {
    reachable: true,
    settings: { ...defaultShellSettings(), streamReplies: true } as ShellSettings,
    version: 3,
    takesTurn: true,
    starts: true,
    /** A Project the host cannot start a thread in, when set. */
    refusesProject: undefined as string | undefined,
  };
  const sent: Array<{ windowId: string; threadId: string; prompt: string; sender: unknown }> = [];
  const stopped: string[] = [];
  const opened: NavigatorOpenTarget[] = [];
  const startedThreads: Array<Record<string, unknown>> = [];
  const tools = createNavigatorTools({
    windowId,
    threadId: navigatorThread,
    proposals,
    resolveThread: (asked) => (state.reachable && asked === reference ? target : undefined),
    sendTurn: async (input) => {
      sent.push({
        windowId: String(input.windowId),
        threadId: input.threadId,
        prompt: input.prompt,
        sender: input.sender,
      });
      return state.takesTurn;
    },
    stopThread:
      () =>
      async ({ threadId }) => {
        stopped.push(threadId);
        return true;
      },
    readSettings: () => ({
      settings: state.settings,
      version: state.version as AggregateVersion,
    }),
    replaceSettings: ({ settings, expectedVersion }) => {
      if (expectedVersion !== state.version) throw new Error("Settings changed elsewhere.");
      state.settings = settings;
      state.version += 1;
    },
    outsideContent: () => undefined,
    listProjects: () => (state.reachable ? [project, otherProject] : []),
    startThread: async (start) => {
      if (start.projectId === state.refusesProject) {
        return {
          status: "not-started",
          message: "Choose a default model for folder threads in Settings › Threads first.",
        };
      }
      startedThreads.push({ ...start, windowId: String(start.windowId) });
      return state.starts
        ? {
            status: "started",
            threadId: newThreads[startedThreads.length - 1] ?? newThread,
            messageSent: true,
          }
        : {
            status: "not-started",
            message: "Choose a default model for general threads in Settings › Threads first.",
          };
    },
    requestOpen: (open) => {
      if (opened.length >= 2) return false;
      opened.push(open);
      return true;
    },
    follow: ({ windowId: confirming, ...thread }) => followed.follow(confirming, thread),
  });
  const call = (input: unknown) =>
    tools.execute({ name: NAVIGATOR_TOOL_NAME, inputJson: JSON.stringify(input) });
  /** The one waiting card, once the tool call has raised it. */
  const waiting = async () => {
    await Promise.resolve();
    const [proposal] = proposals.list(windowId);
    if (proposal === undefined) throw new Error("No proposal is waiting.");
    return proposal;
  };
  return { call, proposals, followed, state, sent, stopped, opened, startedThreads, waiting };
}

describe("Navigator's tool", () => {
  it("sends a message into a thread only after the person confirms the card that shows it", async () => {
    const { call, proposals, sent, waiting } = harness();

    const asked = call({ operation: "message-thread", reference, message: " Rebase and rerun. " });
    const proposal = await waiting();

    expect(sent).toEqual([]);
    expect(proposal.action).toEqual({
      kind: "message-thread",
      threadId: target.threadId,
      mode: "code",
      threadTitle: "Fix the flaky upload test",
      projectTitle: "Octant",
      message: "Rebase and rerun.",
    });
    expect(
      await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" }),
    ).toEqual({ kind: "navigator-proposal-confirmed" });
    expect(sent).toEqual([
      {
        windowId: String(windowId),
        threadId: target.threadId,
        prompt: "Rebase and rerun.",
        sender: { kind: "navigator", confirmedByPerson: true },
      },
    ]);
    expect((await asked).result).toMatchObject({ status: "confirmed" });
    expect(proposals.list(windowId)).toEqual([]);
  });

  it("sends nothing when the person declines, and tells Navigator not to ask again", async () => {
    const { call, proposals, sent, waiting } = harness();

    const asked = call({ operation: "message-thread", reference, message: "Go on." });
    const proposal = await waiting();
    await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "decline" });

    expect(sent).toEqual([]);
    expect((await asked).result).toMatchObject({ status: "declined" });
  });

  it("lets no other window answer a card, and acts on one answer only", async () => {
    const { call, proposals, stopped, waiting } = harness();

    const asked = call({ operation: "stop-thread", reference });
    const proposal = await waiting();
    const decision = { proposalId: proposal.proposalId, decision: "confirm" } as const;

    expect(proposals.list(otherWindow)).toEqual([]);
    expect(await proposals.decide(otherWindow, decision)).toEqual({
      kind: "navigator-proposal-gone",
    });
    expect(stopped).toEqual([]);
    expect(await proposals.decide(windowId, decision)).toEqual({
      kind: "navigator-proposal-confirmed",
    });
    expect(await proposals.decide(windowId, decision)).toEqual({ kind: "navigator-proposal-gone" });
    expect(stopped).toEqual([target.threadId]);
    expect((await asked).result).toMatchObject({ status: "confirmed" });
  });

  it("refuses a thread Navigator may not see in the words of an unknown one, and raises no card", async () => {
    const { call, proposals, state } = harness();
    state.reachable = false;

    const refused = await call({ operation: "message-thread", reference, message: "Go on." });

    expect(refused).toEqual({
      result: { status: "refused", message: SIBLING_THREAD_UNREACHABLE },
      isError: true,
    });
    expect(proposals.list(windowId)).toEqual([]);
  });

  it("does not act on a confirm once the thread has closed, or when the thread takes no message", async () => {
    const closed = harness();
    const askedClosed = closed.call({ operation: "message-thread", reference, message: "Go on." });
    const first = await closed.waiting();
    closed.state.reachable = false;
    expect(
      await closed.proposals.decide(windowId, {
        proposalId: first.proposalId,
        decision: "confirm",
      }),
    ).toMatchObject({ kind: "navigator-proposal-not-applied" });
    expect(closed.sent).toEqual([]);
    expect((await askedClosed).isError).toBe(true);

    const busy = harness();
    busy.state.takesTurn = false;
    const askedBusy = busy.call({ operation: "message-thread", reference, message: "Go on." });
    const second = await busy.waiting();
    expect(
      await busy.proposals.decide(windowId, { proposalId: second.proposalId, decision: "confirm" }),
    ).toMatchObject({ kind: "navigator-proposal-not-applied" });
    expect((await askedBusy).result).toMatchObject({ status: "not-applied" });
  });

  it("reads the settings it may manage and changes one only after the person confirms", async () => {
    const { call, proposals, state, waiting } = harness();

    const read = (await call({ operation: "read-settings" })).result as {
      readonly settings: Record<string, unknown>;
    };
    expect(read.settings.streamReplies).toBe(true);
    expect(Object.keys(read.settings)).not.toContain("providerCredentialPassThrough");

    const asked = call({ operation: "change-setting", setting: "streamReplies", value: false });
    const proposal = await waiting();
    expect(proposal.action).toEqual({
      kind: "change-setting",
      setting: "streamReplies",
      before: "true",
      after: "false",
    });
    expect(state.settings.streamReplies).toBe(true);
    await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" });

    expect(state.settings.streamReplies).toBe(false);
    expect((await asked).result).toMatchObject({ status: "confirmed" });
  });

  it("allows ordinary suggestions but leaves permission for extra provider requests to Settings", async () => {
    const { call, proposals, state, waiting } = harness();
    const change = { operation: "change-setting", setting: "nextMessageSuggestions" };
    const value = { enabled: true, modes: ["chat"] as const };
    const native = { ...value, native: true };
    expect(await call({ ...change, value: native })).toMatchObject({
      result: { status: "refused" },
    });
    state.settings = { ...state.settings, nextMessageSuggestions: native };
    expect(await call({ ...change, value: { ...native, modes: ["chat", "code"] } })).toMatchObject({
      result: { status: "refused" },
    });
    expect(proposals.list(windowId)).toEqual([]);

    const asked = call({ ...change, value });
    const proposal = await waiting();
    await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" });
    expect((await asked).result).toMatchObject({ status: "confirmed" });
    expect(state.settings.nextMessageSuggestions).toEqual(value);
  });

  it("turns the thread list's headings on after the person confirms, as it does the sidebar's other look settings", async () => {
    const { call, proposals, state, waiting } = harness();

    const asked = call({
      operation: "change-setting",
      setting: "sidebarListHeadings",
      value: true,
    });
    const proposal = await waiting();
    expect(proposal.action).toMatchObject({
      kind: "change-setting",
      setting: "sidebarListHeadings",
    });
    await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" });

    expect(state.settings.sidebarListHeadings).toBe(true);
    expect((await asked).result).toMatchObject({ status: "confirmed" });
  });

  it("refuses a setting outside its list and a value the setting does not take, with no card", async () => {
    const { call, proposals, state } = harness();

    expect(
      await call({
        operation: "change-setting",
        setting: "providerCredentialPassThrough",
        value: ["GH_TOKEN"],
      }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(
      await call({ operation: "change-setting", setting: "streamReplies", value: "sometimes" }),
    ).toMatchObject({ result: { status: "invalid" }, isError: true });
    expect(
      await call({ operation: "change-setting", setting: "streamReplies", value: true }),
    ).toMatchObject({ result: { status: "unchanged" } });
    expect(proposals.list(windowId)).toEqual([]);
    expect(state.version).toBe(3);
  });

  it("leaves a setting alone when it changed while the card waited", async () => {
    const { call, proposals, state, waiting } = harness();

    const asked = call({ operation: "change-setting", setting: "streamReplies", value: false });
    const proposal = await waiting();
    // The person switched it off in Settings while the card waited.
    state.settings = { ...state.settings, streamReplies: false };

    expect(
      await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" }),
    ).toMatchObject({ kind: "navigator-proposal-not-applied" });
    expect(state.version).toBe(3);
    expect((await asked).result).toMatchObject({ status: "not-applied" });
  });

  it("starts one thread in a Project only after the person confirms, and hands back its reference", async () => {
    const { call, proposals, startedThreads, waiting } = harness();

    expect((await call({ operation: "list-projects" })).result).toEqual({
      status: "ok",
      projects: [
        { project: project.projectId, title: "Octant", mode: "code" },
        { project: otherProject.projectId, title: "Research", mode: "work" },
      ],
    });
    const prompt =
      `Find out why the upload test is flaky. ${"Look at every retry. ".repeat(4)}`.trim();
    const asked = call({ operation: "start-thread", project: project.projectId, message: prompt });
    const proposal = await waiting();

    expect(startedThreads).toEqual([]);
    expect(proposal.action).toEqual({
      kind: "start-thread",
      threads: [
        {
          projectId: project.projectId,
          projectTitle: "Octant",
          mode: "code",
          title: promptTitle(prompt),
          message: prompt,
        },
      ],
    });
    await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" });

    // The host is given the Project, a title and the message: no model, no level.
    expect(startedThreads).toEqual([
      {
        windowId: String(windowId),
        projectId: project.projectId,
        title: promptTitle(prompt),
        prompt,
        sender: { kind: "navigator", confirmedByPerson: true },
      },
    ]);
    expect((await asked).result).toMatchObject({
      status: "confirmed",
      threads: [
        {
          status: "started",
          reference: `${newThread}@${project.projectId}`,
          messageSent: true,
        },
      ],
    });
  });

  it("starts every thread of one card on the person's confirm, and none when they decline", async () => {
    const several = {
      operation: "start-thread",
      threads: [
        {
          project: project.projectId,
          message: "Fix the flaky upload test.",
          title: "Flaky upload",
        },
        { project: otherProject.projectId, message: "Summarise the upload incidents." },
      ],
    };
    const declined = harness();
    const askedDeclined = declined.call(several);
    const first = await declined.waiting();
    await declined.proposals.decide(windowId, {
      proposalId: first.proposalId,
      decision: "decline",
    });
    expect(declined.startedThreads).toEqual([]);
    expect((await askedDeclined).result).toMatchObject({ status: "declined" });
    expect(declined.followed.list(windowId)).toEqual([]);

    const { call, proposals, startedThreads, waiting } = harness();
    const asked = call(several);
    const proposal = await waiting();
    // One card shows every thread, with its Project, title and exact first message.
    expect(proposals.list(windowId)).toHaveLength(1);
    expect(proposal.action).toEqual({
      kind: "start-thread",
      threads: [
        {
          projectId: project.projectId,
          projectTitle: "Octant",
          mode: "code",
          title: "Flaky upload",
          message: "Fix the flaky upload test.",
        },
        {
          projectId: otherProject.projectId,
          projectTitle: "Research",
          mode: "work",
          title: "Summarise the upload incidents.",
          message: "Summarise the upload incidents.",
        },
      ],
    });
    expect(startedThreads).toEqual([]);
    await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" });

    expect(startedThreads.map((start) => start.projectId)).toEqual([
      project.projectId,
      otherProject.projectId,
    ]);
    expect((await asked).result).toMatchObject({
      status: "confirmed",
      threads: [
        { status: "started", reference: `${newThreads[0]}@${project.projectId}` },
        { status: "started", reference: `${newThreads[1]}@${otherProject.projectId}` },
      ],
    });
  });

  it("starts the rest of a card when one thread cannot start, and names why that one did not", async () => {
    const { call, proposals, startedThreads, state, waiting } = harness();
    state.refusesProject = otherProject.projectId;

    const asked = call({
      operation: "start-thread",
      threads: [
        { project: otherProject.projectId, message: "Summarise the upload incidents." },
        {
          project: project.projectId,
          message: "Fix the flaky upload test.",
          title: "Flaky upload",
        },
      ],
    });
    const proposal = await waiting();

    expect(
      await proposals.decide(windowId, { proposalId: proposal.proposalId, decision: "confirm" }),
    ).toEqual({ kind: "navigator-proposal-confirmed" });
    expect(startedThreads.map((start) => start.projectId)).toEqual([project.projectId]);
    expect((await asked).result).toMatchObject({
      status: "confirmed",
      threads: [
        {
          title: "Summarise the upload incidents.",
          status: "not-started",
          reason: "Choose a default model for folder threads in Settings › Threads first.",
        },
        {
          title: "Flaky upload",
          status: "started",
          reference: `${newThreads[0]}@${project.projectId}`,
        },
      ],
    });
  });

  it("raises no card for more threads than one card holds or a thread in a Project out of reach", async () => {
    const { call, proposals } = harness();
    const ask = { project: project.projectId, message: "Go." };

    expect(
      await call({ operation: "start-thread", threads: [ask, ask, ask, ask, ask] }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(
      await call({
        operation: "start-thread",
        threads: [ask, { project: "a0000000-0000-4000-8000-0000000000ff", message: "Go." }],
      }),
    ).toEqual({
      result: {
        status: "refused",
        message:
          "Thread 2: That Project cannot be reached. Call list-projects for the ones that can.",
      },
      isError: true,
    });
    expect(
      await call({ operation: "start-thread", project: project.projectId, threads: [ask] }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(proposals.list(windowId)).toEqual([]);
  });

  it("follows a thread a confirmed card started or messaged, for the window that confirmed it only", async () => {
    const { call, proposals, followed, waiting } = harness();

    const started = call({
      operation: "start-thread",
      project: project.projectId,
      message: "Fix the flaky upload test.",
      title: "Flaky upload",
    });
    const startCard = await waiting();
    await proposals.decide(windowId, { proposalId: startCard.proposalId, decision: "confirm" });
    await started;
    const messaged = call({ operation: "message-thread", reference, message: "Rebase." });
    const messageCard = await waiting();
    await proposals.decide(windowId, { proposalId: messageCard.proposalId, decision: "confirm" });
    await messaged;

    expect(followed.list(windowId)).toEqual([
      {
        mode: "code",
        threadId: target.threadId,
        title: "Fix the flaky upload test",
        act: "messaged",
        actedAt: "1970-01-01T00:00:00.000Z",
      },
      {
        mode: "code",
        threadId: newThread,
        title: "Flaky upload",
        act: "started",
        actedAt: "1970-01-01T00:00:00.000Z",
      },
    ]);
    expect(followed.list(otherWindow)).toEqual([]);
    followed.clear(windowId);
    expect(followed.list(windowId)).toEqual([]);
  });

  it("starts nothing in a Project the window cannot reach, and says why when the host cannot start one", async () => {
    const unreachable = harness();
    unreachable.state.reachable = false;
    expect(
      await unreachable.call({
        operation: "start-thread",
        project: project.projectId,
        message: "Go.",
      }),
    ).toMatchObject({ result: { status: "refused" }, isError: true });
    expect(unreachable.proposals.list(windowId)).toEqual([]);

    const noModel = harness();
    noModel.state.starts = false;
    const asked = noModel.call({
      operation: "start-thread",
      project: project.projectId,
      message: "Go.",
      title: "Flaky upload",
    });
    const proposal = await noModel.waiting();
    expect(
      await noModel.proposals.decide(windowId, {
        proposalId: proposal.proposalId,
        decision: "confirm",
      }),
    ).toEqual({
      kind: "navigator-proposal-not-applied",
      message: "Choose a default model for general threads in Settings › Threads first.",
    });
    expect((await asked).result).toMatchObject({ status: "not-applied" });
  });

  it("opens the current Threads and Instructions pages by name", async () => {
    const { call, opened } = harness();
    for (const section of ["threads", "instructions"]) {
      expect((await call({ operation: "open-settings", section })).result).toMatchObject({
        status: "opening",
      });
    }
    expect(opened).toEqual([
      { kind: "open-settings", target: { section: "threads" } },
      { kind: "open-settings", target: { section: "instructions" } },
    ]);
  });

  it("shows a thread or a Settings page in the person's window at once, with no card", async () => {
    const { call, proposals, opened, state } = harness();

    expect(JSON.stringify((await call({ operation: "help" })).result)).toContain(
      "threads for Threads",
    );
    expect((await call({ operation: "open-thread", reference })).result).toMatchObject({
      status: "opening",
    });
    expect((await call({ operation: "open-settings", section: "access" })).result).toMatchObject({
      status: "opening",
    });
    expect(opened).toEqual([
      { kind: "open-thread", mode: "code", threadId: target.threadId },
      { kind: "open-settings", target: { section: "access" } },
    ]);
    expect(proposals.list(windowId)).toEqual([]);

    // A page Settings does not have, a thread out of view, and a window that
    // has not shown the last requests are refused.
    expect(await call({ operation: "open-settings", section: "nowhere" })).toMatchObject({
      isError: true,
    });
    expect(await call({ operation: "open-settings", section: "access" })).toMatchObject({
      isError: true,
    });
    state.reachable = false;
    expect(await call({ operation: "open-thread", reference })).toEqual({
      result: { status: "refused", message: SIBLING_THREAD_UNREACHABLE },
      isError: true,
    });
    expect(opened).toHaveLength(2);
  });

  it("hands a window what Navigator asked it to show once, and drops what nobody took", () => {
    let now = 0;
    const opens = new NavigatorOpenRequests({ uuid: randomUUID, now: () => now });
    const thread = { kind: "open-thread", mode: "code", threadId: target.threadId } as const;

    expect(opens.request(windowId, thread)).toBe(true);
    expect(opens.take(otherWindow)).toEqual([]);
    expect(opens.take(windowId)).toMatchObject([thread]);
    expect(opens.take(windowId)).toEqual([]);

    opens.request(windowId, thread);
    now = 61_000;
    expect(opens.take(windowId)).toEqual([]);
  });

  it("withdraws a waiting card when the turn stops or the window goes away", async () => {
    const { proposals } = harness();
    const controller = new AbortController();
    const waitingOutcome = proposals.propose({
      windowId,
      proposal: {
        threadId: navigatorThread,
        action: { kind: "stop-thread", threadId: target.threadId, mode: "code", threadTitle: "T" },
      },
      apply: async () => ({ status: "applied" }),
      signal: controller.signal,
    });
    controller.abort();
    expect(await waitingOutcome).toEqual({ status: "cancelled" });

    const second = proposals.propose({
      windowId,
      proposal: {
        threadId: navigatorThread,
        action: { kind: "stop-thread", threadId: target.threadId, mode: "code", threadTitle: "T" },
      },
      apply: async () => ({ status: "applied" }),
    });
    proposals.revokeWindow(windowId);
    expect(await second).toEqual({ status: "cancelled" });
    expect(
      await proposals.decide(windowId, {
        proposalId: decodeNavigatorProposalId(randomUUID()),
        decision: "confirm",
      }),
    ).toEqual({ kind: "navigator-proposal-gone" });
  });
});
