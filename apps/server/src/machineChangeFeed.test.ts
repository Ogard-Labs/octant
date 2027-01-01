import { describe, expect, it } from "vitest";
import {
  NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
  NATIVE_HARNESS_SESSION_EVENT_NAMES,
  THREAD_LINKED_ISSUES_AGGREGATE,
  THREAD_RETENTION_EVENT_NAMES,
  USAGE_RESUME_CANCELLED,
  USAGE_RESUME_SCHEDULED,
  USAGE_RESUME_SETTLED,
} from "@octant/contracts";
import { MachineChangeFeed } from "./machineChangeFeed";
import {
  CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE,
  CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE,
} from "@octant/contracts/code-project-pull-request-switches";

describe("MachineChangeFeed", () => {
  it("coalesces committed domains into cursor-ordered invalidations", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [
        { aggregateType: "work-turn" },
        { aggregateType: "thread.folder" },
        {
          aggregateType: "code-operation",
          payload: { event: { kind: "operation-state" } },
        },
      ],
    });

    await expect(stream.next()).resolves.toMatchObject({
      done: false,
      value: {
        kind: "changed",
        sequence: 1,
        topics: ["work-navigation", "code-navigation"],
        workSettingsChanged: false,
      },
    });
    feed.publishCommitted({
      events: [{ aggregateType: "folder-settings" }, { aggregateType: "thread.folder" }],
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { sequence: 2, topics: ["work-navigation"], workSettingsChanged: true },
    });
    feed.publish(["work-navigation"]);
    await expect(stream.next()).resolves.toMatchObject({
      value: { sequence: 3, topics: ["work-navigation"], workSettingsChanged: false },
    });
    controller.abort();
    await expect(stream.next()).resolves.toMatchObject({ done: true });
  });

  it("refreshes access activity for a device added or re-levelled, and change notices for a raise, a key, or a dismissal", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [
        {
          aggregateType: "remote-device",
          eventName: "remote.security-audit-recorded@1",
          payload: { record: { eventKind: "device-approved" } },
        },
        { aggregateType: "remote-device", eventName: "remote.device-access-level-changed@1" },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "remote-host",
          eventName: "remote.security-audit-recorded@1",
          payload: { record: { eventKind: "session-negotiated" } },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        { aggregateType: "guardrail-change" },
        { aggregateType: "provider-key" },
        { aggregateType: "access-notice" },
      ],
    });

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["access-activity"] },
    });
    // An audit record other than an approval wakes nobody, so the next frame is the notices'.
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["change-notices"] },
    });
    controller.abort();
  });

  it("tells a subscriber when an image job is queued or finishes", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({ events: [{ aggregateType: "image-job" }] });

    await expect(stream.next()).resolves.toMatchObject({
      done: false,
      value: { kind: "changed", sequence: 1, topics: ["image-jobs"] },
    });
    controller.abort();
    await expect(stream.next()).resolves.toMatchObject({ done: true });
  });

  it("wakes held Chat streams when a Chat session's compaction ends, and for nothing else on the ledger", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    const chat = { aggregateType: "thread.text", aggregateId: "thread-1" };
    const work = { aggregateType: "thread.folder", aggregateId: "thread-2" };

    feed.publishCommitted({
      events: [
        { aggregateType: "context-ledger", eventName: "context.plan-created@1", payload: {} },
        {
          aggregateType: "context-ledger",
          eventName: "context.compaction-requested@1",
          payload: { subject: chat },
        },
        {
          aggregateType: "context-ledger",
          eventName: "context.compaction-failed@1",
          payload: { subject: work },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "context-ledger",
          eventName: "context.compaction-completed@1",
          payload: { receipt: { subject: chat } },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "context-ledger",
          eventName: "context.compaction-failed@1",
          payload: { subject: chat },
        },
      ],
    });

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["chat-navigation"] },
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["chat-navigation"] },
    });
    controller.abort();
    await expect(stream.next()).resolves.toMatchObject({ done: true });
  });

  it("invalidates the navigation reads for every harness approval and question, asked and settled", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    const harness = "native-harness-session";
    const source = { runId: "00000000-0000-4000-8000-000000000090" };

    // A turn event alone publishes nothing.
    feed.publishCommitted({
      events: [{ aggregateType: harness, eventName: "native-harness-turn-settled@1" }],
    });
    expect(feed.head()).toBe(0);

    // The lead's own approval, and its settle, move every mode's sidebar and board.
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-approval-asked@1",
          payload: { id: "lead-approval" },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-approval-settled@1",
          payload: { approvalId: "lead-approval" },
        },
      ],
    });
    // An approval a restart left behind is settled by a resume that never saw the ask.
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-approval-settled@1",
          payload: { approvalId: "left-by-restart" },
        },
      ],
    });
    for (const sequence of [1, 2, 3]) {
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          sequence,
          topics: ["chat-navigation", "work-navigation", "code-navigation"],
        },
      });
    }

    // A question, the lead's own or a subagent's, parks a folder or checkout thread
    // on the person, so its ask and its settle move those sidebars and boards.
    // A Chat lead's question is journaled on the folderless attempt instead.
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-question-asked@1",
          payload: { id: "lead-question" },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-question-settled@1",
          payload: { questionId: "lead-question" },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-question-asked@1",
          payload: { id: "child-question", source },
        },
      ],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: harness,
          eventName: "native-harness-question-settled@1",
          payload: { questionId: "child-question" },
        },
      ],
    });
    for (const sequence of [4, 5, 6, 7]) {
      await expect(stream.next()).resolves.toMatchObject({
        value: { sequence, topics: ["work-navigation", "code-navigation"] },
      });
    }
    controller.abort();
    await expect(stream.next()).resolves.toMatchObject({ done: true });
    expect(feed.head()).toBe(7);
  });

  it("invalidates the navigation reads when a subagent or a routine run changes state, and for no other record of theirs", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({
      events: [{ aggregateType: "agent-run", eventName: "agent.run-result-acknowledged@1" }],
    });
    for (const event of [
      { aggregateType: "agent-run", eventName: "agent.run-requested@1" },
      { aggregateType: "agent-run", eventName: "agent.run-status-changed@1" },
      { aggregateType: "automation-run", eventName: "automation-run-created@1" },
      { aggregateType: "automation-run", eventName: "automation-run-status-changed@1" },
    ]) {
      feed.publishCommitted({ events: [event] });
    }
    for (const sequence of [1, 2]) {
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          sequence,
          topics: ["thread-follow-ups", "chat-navigation", "work-navigation", "code-navigation"],
        },
      });
    }
    for (const sequence of [3, 4]) {
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          sequence,
          topics: ["chat-navigation", "work-navigation", "code-navigation"],
        },
      });
    }
    controller.abort();
  });

  it("invalidates the navigation reads when a thread's session is paused or resumed", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    for (const eventName of [
      NATIVE_HARNESS_SESSION_EVENT_NAMES.paused,
      NATIVE_HARNESS_SESSION_EVENT_NAMES.resumed,
    ]) {
      feed.publishCommitted({
        events: [{ aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE, eventName }],
      });
    }
    for (const sequence of [1, 2]) {
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          sequence,
          topics: ["chat-navigation", "work-navigation", "code-navigation"],
        },
      });
    }
    controller.abort();
  });

  it.each([
    {
      kind: "a subagent requested under a Work thread",
      earlier: [],
      event: {
        aggregateType: "agent-run",
        eventName: "agent.run-requested@1",
        payload: { run: { id: "run", routingReceipt: { mode: "work" } } },
      },
      topics: ["thread-follow-ups", "work-navigation"],
    },
    {
      kind: "a status change of a subagent requested under a Code thread",
      earlier: [
        {
          aggregateType: "agent-run",
          eventName: "agent.run-requested@1",
          payload: { run: { id: "run", routingReceipt: { mode: "code" } } },
        },
      ],
      event: {
        aggregateType: "agent-run",
        eventName: "agent.run-status-changed@1",
        payload: { runId: "run" },
      },
      topics: ["thread-follow-ups", "code-navigation"],
    },
    {
      kind: "a Code routine run being created",
      earlier: [],
      event: {
        aggregateType: "automation-run",
        eventName: "automation-run-created@1",
        payload: { run: { id: "routine-run", definitionSnapshot: { mode: "code" } } },
      },
      topics: ["code-navigation"],
    },
    {
      kind: "a status change of a Work routine run",
      earlier: [
        {
          aggregateType: "automation-run",
          eventName: "automation-run-created@1",
          payload: { run: { id: "routine-run", definitionSnapshot: { mode: "work" } } },
        },
      ],
      event: {
        aggregateType: "automation-run",
        eventName: "automation-run-status-changed@1",
        payload: { runId: "routine-run" },
      },
      topics: ["work-navigation"],
    },
    ...(["paused", "resumed", "approvalAsked", "approvalSettled"] as const).map((name) => ({
      kind: `a Work thread's harness session: ${name}`,
      earlier: [
        {
          aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
          aggregateId: "thread",
          eventName: NATIVE_HARNESS_SESSION_EVENT_NAMES.started,
          payload: { mode: "work" },
        },
      ],
      event: {
        aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
        aggregateId: "thread",
        eventName: NATIVE_HARNESS_SESSION_EVENT_NAMES[name],
      },
      topics: ["work-navigation"],
    })),
    {
      kind: "a status change of a subagent this process never saw requested",
      earlier: [],
      event: {
        aggregateType: "agent-run",
        eventName: "agent.run-status-changed@1",
        payload: { runId: "run" },
      },
      topics: ["thread-follow-ups", "chat-navigation", "work-navigation", "code-navigation"],
    },
    {
      kind: "a status change of a routine run this process never saw created",
      earlier: [],
      event: {
        aggregateType: "automation-run",
        eventName: "automation-run-status-changed@1",
        payload: { runId: "routine-run" },
      },
      topics: ["chat-navigation", "work-navigation", "code-navigation"],
    },
    {
      kind: "a second opinion on a decision, which only Work and Code threads ask",
      earlier: [],
      event: { aggregateType: "decision-review", eventName: "decision-review.recorded@1" },
      topics: ["work-navigation", "code-navigation"],
    },
  ])("invalidates only the lists $kind can change", async ({ earlier, event, topics }) => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    if (earlier.length > 0) feed.publishCommitted({ events: earlier });
    const stream = feed.subscribe({ afterSequence: feed.head(), signal: controller.signal });

    feed.publishCommitted({ events: [event] });

    await expect(stream.next()).resolves.toMatchObject({ value: { topics } });
    controller.abort();
  });

  it("keeps every list for a text thread's subagent, whose waits the window reads from the Work and Code notices", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [
        {
          aggregateType: "agent-run",
          eventName: "agent.run-requested@1",
          payload: { run: { id: "run", routingReceipt: { mode: "chat" } } },
        },
      ],
    });

    await expect(stream.next()).resolves.toMatchObject({
      value: {
        topics: ["thread-follow-ups", "chat-navigation", "work-navigation", "code-navigation"],
      },
    });
    controller.abort();
  });

  it("invalidates the Code navigation when a person links or unlinks a thread's issue", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({
      events: [
        { aggregateType: THREAD_LINKED_ISSUES_AGGREGATE, eventName: "thread.issue-linked@1" },
      ],
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { sequence: 1, topics: ["code-navigation"] },
    });
    controller.abort();
  });

  it("requires a snapshot when the requested cursor fell outside replay", async () => {
    const feed = new MachineChangeFeed({ maxFrames: 1 });
    feed.publish(["chat-navigation"]);
    feed.publish(["work-navigation"]);

    const stream = feed.subscribe({ afterSequence: 0, signal: new AbortController().signal });

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "snapshot-required", sequence: 2 },
    });
  });

  it("requires a snapshot instead of overfilling a subscriber with retained replay", async () => {
    const feed = new MachineChangeFeed();
    for (let index = 0; index < 33; index += 1) feed.publish(["projects"]);

    const stream = feed.subscribe({ afterSequence: 0, signal: new AbortController().signal });

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "snapshot-required", sequence: 33 },
    });
    await expect(stream.next()).resolves.toMatchObject({ done: true });
  });

  it("requires a snapshot when a client reconnects with a cursor from an older host process", async () => {
    const feed = new MachineChangeFeed();
    const stream = feed.subscribe({ afterSequence: 42, signal: new AbortController().signal });

    await expect(stream.next()).resolves.toMatchObject({
      done: false,
      value: { kind: "snapshot-required", sequence: 0 },
    });
    await expect(stream.next()).resolves.toMatchObject({ done: true });
  });

  it("requires a snapshot after a restart even when the old cursor sits below the new head", async () => {
    const before = new MachineChangeFeed();
    const listening = new AbortController();
    const seen = before.subscribe({ afterSequence: 0, signal: listening.signal });
    before.publish(["chat-navigation"]);
    before.publish(["chat-navigation"]);
    const last = await seen.next();
    await seen.next();
    listening.abort();
    expect(last.value).toMatchObject({ kind: "changed", sequence: 1, epoch: before.epoch() });

    // The host restarts and the new process publishes past the old cursor.
    const after = new MachineChangeFeed();
    for (let index = 0; index < 5; index += 1) after.publish(["work-navigation"]);
    expect(after.epoch()).not.toBe(before.epoch());

    const resumed = after.subscribe({
      afterSequence: 2,
      epoch: before.epoch(),
      signal: new AbortController().signal,
    });
    await expect(resumed.next()).resolves.toMatchObject({
      done: false,
      value: { kind: "snapshot-required", sequence: 5, epoch: after.epoch() },
    });
    await expect(resumed.next()).resolves.toMatchObject({ done: true });

    // The same process's own cursor still resumes.
    const current = after.subscribe({
      afterSequence: 4,
      epoch: after.epoch(),
      signal: new AbortController().signal,
    });
    await expect(current.next()).resolves.toMatchObject({
      value: { kind: "changed", sequence: 5, epoch: after.epoch() },
    });
  });

  it("does not invalidate Code navigation for provider text deltas", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [
        {
          aggregateType: "code-operation",
          payload: { event: { kind: "provider-content" } },
        },
      ],
    });
    feed.publish(["projects"]);

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", sequence: 1, topics: ["projects"] },
    });
    controller.abort();
  });

  it.each(["approval-answered", "owner-approval-settled", "input-settled"])(
    "invalidates Code navigation when an ask stops waiting (%s)",
    async (kind) => {
      const feed = new MachineChangeFeed();
      const controller = new AbortController();
      const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
      feed.publishCommitted({
        events: [{ aggregateType: "code-operation", payload: { event: { kind } } }],
      });
      await expect(stream.next()).resolves.toMatchObject({
        value: { kind: "changed", sequence: 1, topics: ["code-navigation"] },
      });
      controller.abort();
    },
  );

  it("tells the to-dos' own topic when a note or prompt changes", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({ events: [{ aggregateType: "saved-note" }] });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", sequence: 1, topics: ["todos"] },
    });
    controller.abort();
  });

  it("maps each durable auxiliary aggregate to its own metadata topic", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [
        { aggregateType: "browser-capture" },
        { aggregateType: "browser-step" },
        { aggregateType: "thread-side-tasks" },
        { aggregateType: "thread-follow-up-suggestions" },
        { aggregateType: "thread-message-queue" },
        { aggregateType: "todo" },
        { aggregateType: "canvas-choice-answers" },
      ],
    });

    await expect(stream.next()).resolves.toMatchObject({
      value: {
        kind: "changed",
        sequence: 1,
        topics: [
          "browser-captures",
          "thread-follow-ups",
          "work-navigation",
          "code-navigation",
          "thread-message-queue",
          "todos",
          "canvas-choice-answers",
        ],
      },
    });
    controller.abort();
  });

  it("maps a harness's suggested and activated follow-ups but not its ordinary deltas", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [
        {
          aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
          eventName: NATIVE_HARNESS_SESSION_EVENT_NAMES.followUpsSuggested,
        },
        {
          aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
          eventName: NATIVE_HARNESS_SESSION_EVENT_NAMES.followUpActivated,
        },
        {
          aggregateType: NATIVE_HARNESS_SESSION_AGGREGATE_TYPE,
          eventName: "native-harness-response-delta@1",
        },
      ],
    });
    feed.publish(["projects"]);

    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", sequence: 1, topics: ["thread-follow-ups"] },
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", sequence: 2, topics: ["projects"] },
    });
    controller.abort();
  });

  it("invalidates the durable auxiliary lists when a thread is deleted or purged", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publishCommitted({
      events: [{ aggregateType: "thread.text", eventName: "thread.text.deleted@1" }],
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "thread-retention",
          eventName: THREAD_RETENTION_EVENT_NAMES.threadPurged,
        },
      ],
    });

    await expect(stream.next()).resolves.toMatchObject({
      value: {
        kind: "changed",
        sequence: 1,
        topics: [
          "chat-navigation",
          "browser-captures",
          "thread-follow-ups",
          "thread-message-queue",
        ],
      },
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: {
        kind: "changed",
        sequence: 2,
        topics: ["browser-captures", "thread-follow-ups", "thread-message-queue"],
      },
    });
    controller.abort();
  });

  it("tells the thread's follow-up readers when one of its wake-ups changes", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({ events: [{ aggregateType: "thread-wakeup" }] });
    await expect(stream.next()).resolves.toMatchObject({
      value: {
        kind: "changed",
        topics: ["thread-follow-ups", "work-navigation", "code-navigation"],
      },
    });
    controller.abort();
  });

  it("tells the thread lists when a worker's request to be answered changes", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({ events: [{ aggregateType: "coordinator-escalation" }] });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["code-navigation"] },
    });
    controller.abort();
  });

  it.each(["thread.checkout", "checkout-repositories"])(
    "refreshes checkout navigation when %s changes",
    async (aggregateType) => {
      const feed = new MachineChangeFeed();
      const controller = new AbortController();
      const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
      feed.publishCommitted({ events: [{ aggregateType }] });
      expect(feed.head()).toBe(1);
      await expect(stream.next()).resolves.toMatchObject({
        value: { kind: "changed", topics: ["code-navigation"] },
      });
      controller.abort();
    },
  );

  it.each([CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE, "checkout-follow-up"])(
    "tells follow-up readers when %s changes",
    async (aggregateType) => {
      const feed = new MachineChangeFeed();
      const controller = new AbortController();
      const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
      feed.publishCommitted({
        events: [{ aggregateType }],
      });
      await expect(stream.next()).resolves.toMatchObject({
        value: { kind: "changed", topics: ["thread-follow-ups", "code-navigation"] },
      });
      controller.abort();
    },
  );

  it("notifies Code navigation when GitLab turns off a merge request's auto-merge", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({
      events: [{ aggregateType: CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE }],
    });
    expect(feed.head()).toBe(1);
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["thread-follow-ups", "code-navigation"] },
    });
    controller.abort();
  });

  it("tells the running turn's mode readers when a message is steered into that turn", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "thread-message-steering",
          eventName: "thread.message-steered@1",
          payload: { kind: "thread-message-steered", mode: "work" },
        },
      ],
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["work-navigation"] },
    });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "thread-message-steering",
          eventName: "thread.message-steered@1",
          payload: { kind: "thread-message-steered", mode: "code" },
        },
      ],
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["code-navigation"] },
    });
    controller.abort();
  });

  it("a message steered into a folderless turn refreshes the text thread list, not the Work one", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    feed.publishCommitted({
      events: [
        {
          aggregateType: "thread-message-steering",
          eventName: "thread.message-steered@1",
          payload: { kind: "thread-message-steered", mode: "chat" },
        },
      ],
    });
    await expect(stream.next()).resolves.toMatchObject({
      value: { kind: "changed", topics: ["chat-navigation"] },
    });
    controller.abort();
  });

  it("refreshes work lists when a subagent's usage-limit auto-resume is scheduled, cancelled, or settled", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    for (const eventName of [
      USAGE_RESUME_SCHEDULED,
      USAGE_RESUME_CANCELLED,
      USAGE_RESUME_SETTLED,
    ]) {
      feed.publishCommitted({ events: [{ aggregateType: "agent-run", eventName }] });
      await expect(stream.next()).resolves.toMatchObject({
        value: {
          kind: "changed",
          topics: ["thread-follow-ups", "chat-navigation", "work-navigation", "code-navigation"],
        },
      });
    }
    controller.abort();
  });

  it("decodes every published topic under strict framing", async () => {
    const feed = new MachineChangeFeed();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });

    feed.publish([
      "chat-navigation",
      "work-navigation",
      "code-navigation",
      "projects",
      "extensions",
      "computer-use",
      "image-jobs",
      "browser-captures",
      "tool-approvals",
      "thread-follow-ups",
      "thread-message-queue",
      "todos",
      "canvas-choice-answers",
    ]);

    await expect(stream.next()).resolves.toMatchObject({
      value: {
        kind: "changed",
        sequence: 1,
        topics: [
          "chat-navigation",
          "work-navigation",
          "code-navigation",
          "projects",
          "extensions",
          "computer-use",
          "image-jobs",
          "browser-captures",
          "tool-approvals",
          "thread-follow-ups",
          "thread-message-queue",
          "todos",
          "canvas-choice-answers",
        ],
      },
    });
    controller.abort();
  });

  it("holds at most eight remote followers and frees a slot when one lets go", () => {
    const feed = new MachineChangeFeed();
    const releases = Array.from({ length: 8 }, () => feed.reserveRemoteFollower());
    expect(releases.every((release) => release !== undefined)).toBe(true);
    expect(feed.reserveRemoteFollower()).toBeUndefined();
    releases[0]?.();
    // Letting go twice never frees a second slot.
    releases[0]?.();
    expect(feed.reserveRemoteFollower()).toBeDefined();
    expect(feed.reserveRemoteFollower()).toBeUndefined();
  });

  it("keeps local windows able to subscribe while eight remote followers hold the feed", async () => {
    const feed = new MachineChangeFeed();
    for (let i = 0; i < 8; i += 1) feed.reserveRemoteFollower();
    const controller = new AbortController();
    const stream = feed.subscribe({ afterSequence: 0, signal: controller.signal });
    const next = stream.next();
    feed.publish(["code-navigation"]);
    expect((await next).value).toMatchObject({ kind: "changed", topics: ["code-navigation"] });
    controller.abort();
  });

  it("reports capacity instead of changed when all shared feed slots are occupied", async () => {
    const feed = new MachineChangeFeed();
    const controllers: AbortController[] = [];
    const streams: AsyncGenerator<unknown>[] = [];
    try {
      for (let i = 0; i < 32; i += 1) {
        const c = new AbortController();
        controllers.push(c);
        const s = feed.subscribe({ afterSequence: 0, signal: c.signal });
        streams.push(s);
        // Advance generator up to its first await so the subscriber slot is held.
        void s.next();
      }
      const waiter = new AbortController();
      await expect(feed.waitForOutcome("chat-navigation", waiter.signal)).resolves.toBe("capacity");
    } finally {
      for (const c of controllers) c.abort();
      await Promise.all(streams.map((s) => s.return(undefined)));
    }
  });

  it("wakes internal chat waiters on streamed response deltas without broadcasting chat-navigation externally", async () => {
    const feed = new MachineChangeFeed();
    const externalAbort = new AbortController();
    const internalAbort = new AbortController();
    const external = feed.subscribe({ afterSequence: 0, signal: externalAbort.signal });
    const wait = feed.waitForOutcome("chat-navigation", internalAbort.signal);

    feed.publishCommitted({
      events: [
        { aggregateType: "thread.text", eventName: "thread.text.attempt-response-appended@1" },
        { aggregateType: "thread.text", eventName: "thread.text.attempt-tool-step@1" },
      ],
    });

    await expect(wait).resolves.toBe("changed");
    expect(feed.head()).toBe(0);

    externalAbort.abort();
    await expect(external.next()).resolves.toMatchObject({ done: true });
  });
});
