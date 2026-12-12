import { describe, expect, it } from "vitest";
import { decodeThreadWakeupId } from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { executeMobileThreadWaitCommand, readMobileThreadWaits } from "./mobileThreadWaitsClient";

const projectId = "60000000-0000-4000-8000-000000000001";
const threadId = "60000000-0000-4000-8000-000000000002";
const wakeupId = "60000000-0000-4000-8000-000000000003";
const now = "2026-12-10T10:00:00.000Z";

describe("mobileThreadWaitsClient", () => {
  it("reads unified thread waits and executes wait commands", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "GET" && path === "/api/thread-waits") {
          return Response.json({
            mode: "code",
            threadId,
            turnRunning: false,
            tasks: [],
            pullRequests: [
              {
                kind: "watch",
                target: {
                  projectId,
                  repositoryOwner: "acme",
                  repositoryName: "app",
                  number: 42,
                },
                since: now,
                paused: false,
              },
            ],
            wakeups: [
              {
                id: wakeupId,
                mode: "code",
                threadId,
                providerToolName: "wait_for_pr",
                prompt: "Rebase once merged",
                schedule: {
                  kind: "pull-request-merged",
                  repository: "acme/app",
                  number: 41,
                  pullRequestId: "PR_kwDO123456",
                  bindingKey: "acme/app#41",
                },
                humanSchedule: "When acme/app#41 merges",
                createdAt: now,
                nextFireAt: now,
                status: "pending",
              },
            ],
            subagents: [],
          });
        }
        if (method === "POST" && path === "/api/thread-waits/commands") {
          sent.push(JSON.parse(String(body)) as Record<string, unknown>);
          return Response.json({ kind: "thread-wait-updated", changed: true });
        }
        return new Response("not found", { status: 404 });
      },
    };

    const waits = await readMobileThreadWaits({ transport, mode: "code", threadId });
    expect(waits?.pullRequests).toHaveLength(1);
    expect(waits?.wakeups).toHaveLength(1);

    const stopped = await executeMobileThreadWaitCommand(transport, {
      kind: "cancel-wakeup",
      mode: "code",
      threadId,
      wakeupId: decodeThreadWakeupId(wakeupId),
    });
    expect(stopped).toEqual({ kind: "thread-wait-updated", changed: true });
    expect(sent[0]).toMatchObject({ kind: "cancel-wakeup", wakeupId });
  });

  it("falls back to legacy /api/code-thread-waits and /api/thread-wakeups on 404", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-old",
      authenticatedFetch: async ({ path }) => {
        if (path === "/api/thread-waits") return new Response("not found", { status: 404 });
        if (path === "/api/code-thread-waits") {
          return Response.json({
            threadId,
            waits: [
              {
                kind: "babysit",
                target: {
                  projectId,
                  repositoryOwner: "acme",
                  repositoryName: "app",
                  number: 18,
                },
                since: now,
                paused: false,
              },
            ],
          });
        }
        if (path === "/api/thread-wakeups") {
          return Response.json({ wakeups: [] });
        }
        return new Response("not found", { status: 404 });
      },
    };

    const waits = await readMobileThreadWaits({ transport, mode: "code", threadId });
    expect(waits?.pullRequests[0]?.target.number).toBe(18);
  });
});
