import { decodeGoalLoopCommand, decodeThreadGoalCommand } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  executeMobileGoalLoopCommand,
  executeMobileThreadGoalCommand,
  readMobileGoalLoop,
  readMobileThreadGoal,
} from "./mobileGoalClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const threadId = "00000000-0000-4000-8000-000000000501";
const goalId = "00000000-0000-4000-8000-000000000502";
const loopId = "00000000-0000-4000-8000-000000000503";
const now = "2026-12-26T10:00:00.000Z";
const goal = {
  id: goalId,
  threadId,
  revisionId: "00000000-0000-4000-8000-000000000504",
  objective: "Finish the checklist",
  status: "active",
  budget: { turnBudget: 5 },
  usage: { tokensUsed: 0, elapsedMs: 0, turnsUsed: 0 },
  evidence: [],
  createdAt: now,
  updatedAt: now,
  version: 1,
};

function host(answer: () => Response) {
  const requests: string[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: async ({ method, path, query }) => {
      requests.push(`${method} ${path}${query ?? ""}`);
      return answer();
    },
  };
  return { requests, transport };
}

const pause = decodeThreadGoalCommand({
  kind: "pause-thread-goal",
  threadId,
  expectedVersion: 1,
  goalId,
});
const stop = decodeGoalLoopCommand({ kind: "stop-goal-loop", threadId, expectedVersion: 1 });

describe("a thread's goal over a phone's session", () => {
  it("reads and changes the goal and its loop on the exact paths a computer opens", async () => {
    const goals = host(() => Response.json({ goal, history: [] }));
    expect(await readMobileThreadGoal(goals.transport, threadId)).toMatchObject({
      status: "ready",
      projection: { goal: { objective: "Finish the checklist" } },
    });
    expect((await executeMobileThreadGoalCommand(goals.transport, pause)).status).toBe("updated");
    expect(goals.requests).toEqual([
      `GET /api/goals?threadId=${threadId}`,
      "POST /api/goals/commands",
    ]);

    const loops = host(() => Response.json({ loop: null, rounds: [] }));
    expect(await readMobileGoalLoop(loops.transport, threadId)).toMatchObject({
      status: "ready",
      projection: { loop: null },
    });
    expect(loops.requests).toEqual([`GET /api/goal-loops?threadId=${threadId}`]);
  });

  it.each([
    [404, "unsupported"],
    [403, "refused"],
    [401, "refused"],
    [503, "unavailable"],
  ] as const)("tells a %i answer apart as %s", async (status, expected) => {
    const { transport } = host(() => Response.json({ error: "no" }, { status }));
    expect(await readMobileThreadGoal(transport, threadId)).toEqual({ status: expected });
    expect(await readMobileGoalLoop(transport, threadId)).toEqual({ status: expected });
  });

  it("says why a change was refused, and when this phone was behind", async () => {
    const stale = host(() =>
      Response.json({ error: "Goal version conflict.", category: "stale" }, { status: 409 }),
    );
    expect(await executeMobileThreadGoalCommand(stale.transport, pause)).toEqual({
      status: "refused",
      message: "Goal version conflict.",
      stale: true,
    });
    const refused = host(() =>
      Response.json({
        kind: "goal-loop-refused",
        reason: "stale-version",
        message: "The loop changed since you read it.",
      }),
    );
    expect(await executeMobileGoalLoopCommand(refused.transport, stop)).toEqual({
      status: "refused",
      message: "The loop changed since you read it.",
      stale: true,
    });
  });

  it("returns the loop a change left behind", async () => {
    const { transport } = host(() =>
      Response.json({
        kind: "goal-loop",
        loop: {
          id: loopId,
          threadId,
          goalId,
          ceiling: {
            filesystem: true,
            shell: true,
            git: true,
            network: false,
            tools: true,
            subagents: false,
            executionPolicy: "approval-gated",
            permissionPersistence: "current-session",
          },
          trigger: { kind: "continuous" },
          status: "stopped",
          pauseReason: "stopped-by-user",
          roundsRun: 2,
          startedAt: now,
          updatedAt: now,
          version: 2,
        },
        rounds: [],
      }),
    );
    expect(await executeMobileGoalLoopCommand(transport, stop)).toMatchObject({
      status: "updated",
      loop: { status: "stopped" },
    });
  });
});
