import { describe, expect, it } from "vitest";
import {
  decodeThreadWaitCommand,
  decodeThreadWaitCommandResult,
  decodeThreadWaits,
} from "./threadWaits";

const threadId = "95000000-0000-4000-8000-000000000001";
const wakeupId = "95000000-0000-4000-8000-000000000002";
const runId = "95000000-0000-4000-8000-000000000003";
const projectId = "10000000-0000-4000-8000-000000000001";

describe("thread waits contracts", () => {
  it("stops a GitLab watch without confusing it with an identically numbered GitHub watch", () => {
    const target = { projectId, repositoryOwner: "group", repositoryName: "project", number: 12 };
    const stop = {
      kind: "stop-pull-request-wait",
      mode: "code",
      threadId,
      wait: "watch",
      target,
      since: "2026-11-26T09:55:00.000Z",
    };
    const gitlab = { ...stop, target: { ...target, forge: "gitlab" } };
    expect(decodeThreadWaitCommand(stop)).toEqual(stop);
    expect(decodeThreadWaitCommand(gitlab)).toEqual(gitlab);
  });

  it("decodes unified thread waits across live tasks, pull requests, wake-ups, and working agents", () => {
    const decoded = decodeThreadWaits({
      mode: "code",
      threadId,
      turnRunning: false,
      tasks: [
        {
          taskId: "bash-1",
          description: "bun run dev",
          startedAt: "2026-11-26T10:00:00.000Z",
          stoppable: true,
        },
      ],
      pullRequests: [
        {
          kind: "watch",
          target: {
            projectId,
            repositoryOwner: "octant",
            repositoryName: "octant",
            number: 372,
          },
          since: "2026-11-26T09:55:00.000Z",
          paused: false,
        },
      ],
      wakeups: [
        {
          id: wakeupId,
          mode: "code",
          threadId,
          providerToolName: "ScheduleWakeup",
          prompt: "Check CI",
          schedule: { kind: "delay" },
          humanSchedule: "in 10m",
          createdAt: "2026-11-26T09:50:00.000Z",
          nextFireAt: "2026-11-26T10:10:00.000Z",
          status: "pending",
        },
      ],
      subagents: [
        {
          kind: "managed",
          id: runId,
          task: "Audit auth routes",
          status: "running",
          startedAt: "2026-11-26T09:58:00.000Z",
          stoppable: true,
        },
        {
          kind: "provider",
          id: `obs-${"a".repeat(700)}`,
          task: "Explore parser",
          status: "running",
          startedAt: "2026-11-26T09:58:30.000Z",
          stoppable: false,
        },
        {
          kind: "side-task",
          id: "95000000-0000-4000-8000-000000000004",
          childMode: "work",
          task: "Draft summary",
          status: "working",
          startedAt: "2026-11-26T09:59:00.000Z",
          stoppable: false,
        },
      ],
    });
    expect(decoded.tasks[0]?.stoppable).toBe(true);
    expect(decoded.subagents).toHaveLength(3);
    expect(decoded.subagents[1]?.id).toBe(`obs-${"a".repeat(700)}`);
    expect(decoded.wakeups).toHaveLength(1);
    expect(decoded.pullRequests).toHaveLength(1);
  });

  it("refuses unknown fields in wait commands and decodes command outcomes", () => {
    expect(
      decodeThreadWaitCommand({
        kind: "stop-live-task",
        mode: "work",
        threadId,
        taskId: "bash-1",
      }),
    ).toMatchObject({ kind: "stop-live-task", taskId: "bash-1" });
    expect(
      decodeThreadWaitCommand({
        kind: "stop-subagent",
        mode: "code",
        threadId,
        runId,
      }),
    ).toMatchObject({ kind: "stop-subagent" });
    expect(() =>
      decodeThreadWaitCommand({
        kind: "cancel-wakeup",
        mode: "code",
        threadId,
        wakeupId,
        windowId: "extra",
      }),
    ).toThrow();
    expect(decodeThreadWaitCommandResult({ kind: "thread-wait-updated", changed: true })).toEqual({
      kind: "thread-wait-updated",
      changed: true,
    });
    expect(
      decodeThreadWaitCommandResult({
        kind: "thread-wait-refused",
        message: "This wake-up no longer waits.",
      }),
    ).toEqual({ kind: "thread-wait-refused", message: "This wake-up no longer waits." });
  });
});
