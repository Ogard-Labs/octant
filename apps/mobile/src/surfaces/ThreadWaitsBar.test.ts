// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadWaitsBar } from "./ThreadWaitsBar";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const projectId = "60000000-0000-4000-8000-000000000001";
const threadId = "60000000-0000-4000-8000-000000000002";
const wakeupId = "60000000-0000-4000-8000-000000000003";
const now = "2026-12-10T10:00:00.000Z";
const roots: Root[] = [];

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

describe("ThreadWaitsBar", () => {
  it("renders PR watches and PR-merged wake-ups and stops them through /api/thread-waits/commands", async () => {
    const commands: Array<Record<string, unknown>> = [];
    let stopped = false;
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "GET" && path === "/api/thread-waits") {
          return Response.json({
            mode: "code",
            threadId,
            turnRunning: false,
            tasks: [],
            pullRequests: stopped
              ? []
              : [
                  {
                    kind: "watch",
                    target: {
                      projectId,
                      repositoryOwner: "acme",
                      repositoryName: "app",
                      number: 7,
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
                prompt: "Continue after merge",
                schedule: {
                  kind: "pull-request-merged",
                  repository: "acme/app",
                  number: 6,
                  pullRequestId: "PR_kwDO999",
                  bindingKey: "acme/app#6",
                },
                humanSchedule: "When acme/app#6 merges",
                createdAt: now,
                nextFireAt: now,
                status: "pending",
              },
            ],
            subagents: [],
          });
        }
        if (method === "POST" && path === "/api/thread-waits/commands") {
          commands.push(JSON.parse(String(body)) as Record<string, unknown>);
          stopped = true;
          return Response.json({ kind: "thread-wait-updated", changed: true });
        }
        return new Response("not found", { status: 404 });
      },
    };

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          surfaceStyle: "flat",
          children: createElement(ThreadWaitsBar, {
            transport,
            mode: "code",
            threadId,
            turnLive: false,
            canAct: true,
          }),
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Watching PR #7");
    expect(container.textContent).toContain("Waiting for acme/app#6 to merge");

    const stopPr = container.querySelector('[data-testid="mobile-thread-wait-pr-stop-0"]');
    expect(stopPr).not.toBeNull();
    await act(async () => {
      stopPr?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await Promise.resolve();
    });

    expect(commands[0]).toMatchObject({ kind: "stop-pull-request-wait", wait: "watch" });
  });
});
