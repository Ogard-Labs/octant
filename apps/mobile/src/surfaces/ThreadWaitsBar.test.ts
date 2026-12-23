// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadWaitsBar } from "./ThreadWaitsBar";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));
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

const watch = {
  kind: "watch",
  target: { projectId, repositoryOwner: "acme", repositoryName: "app", number: 7 },
  since: now,
  paused: false,
};
const mergeWakeup = {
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
};

/** The bar over a computer that lists `listed` until a command reaches it, then `after`. */
async function renderBar(
  listed: {
    readonly pullRequests?: unknown[];
    readonly wakeups?: unknown[];
    readonly tasks?: unknown[];
  },
  after: typeof listed = listed,
) {
  const commands: Array<Record<string, unknown>> = [];
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: async ({ method, path, body }) => {
      if (method === "GET" && path === "/api/thread-waits") {
        return Response.json({
          mode: "code",
          threadId,
          turnRunning: false,
          tasks: [],
          pullRequests: [],
          wakeups: [],
          subagents: [],
          ...(commands.length === 0 ? listed : after),
        });
      }
      if (method === "POST" && path === "/api/thread-waits/commands") {
        commands.push(JSON.parse(String(body)) as Record<string, unknown>);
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
  const press = (testID: string) =>
    act(async () => container.querySelector<HTMLElement>(`[data-testid="${testID}"]`)?.click());
  return { commands, container, press };
}

describe("ThreadWaitsBar", () => {
  it("counts what the thread waits on in one line and ends each from the sheet", async () => {
    const { commands, container, press } = await renderBar(
      { pullRequests: [watch], wakeups: [mergeWakeup] },
      { wakeups: [mergeWakeup] },
    );
    expect(container.textContent).toBe("Waiting on 1 pull request, 1 wake-up");

    await press("mobile-thread-waits-open");
    expect(container.textContent).toContain("Watching pull request #7");
    expect(container.textContent).toContain("When acme/app#6 merges");
    await press("mobile-thread-wait-pr-stop-0");
    expect(commands[0]).toMatchObject({ kind: "stop-pull-request-wait", wait: "watch" });
    expect(container.textContent).not.toContain("Watching pull request #7");

    const cancel = container.querySelector('[data-testid="mobile-thread-wait-wakeup-cancel-0"]');
    expect(cancel?.textContent).toBe("Cancel");
    await press("mobile-thread-wait-wakeup-cancel-0");
    expect(commands[1]).toMatchObject({ kind: "cancel-wakeup", wakeupId });
  });

  it("names the only thing waiting and ends it from the line", async () => {
    const { commands, container, press } = await renderBar({ wakeups: [mergeWakeup] }, {});
    expect(container.textContent).toBe("Waiting · When acme/app#6 mergesCancel");
    await press("mobile-thread-waits-end");
    expect(commands[0]).toMatchObject({ kind: "cancel-wakeup", wakeupId });
    expect(container.textContent).toBe("");
  });

  it("says why a watch is paused", async () => {
    const { container, press } = await renderBar({
      pullRequests: [{ ...watch, paused: true, pausedBy: "github-disconnected" }],
    });
    expect(container.textContent).toContain("Paused · Watching pull request #7");
    await press("mobile-thread-waits-open");
    expect(container.textContent).toContain("acme/app · GitHub is disconnected");
  });

  it("draws nothing for background tasks alone, which the agents pill counts", async () => {
    const { container } = await renderBar({ tasks: [{ taskId: "dev-server" }] });
    expect(container.textContent).toBe("");
    expect(container.querySelector('[data-testid="mobile-thread-waits"]')).toBeNull();
  });
});
