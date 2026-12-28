// @vitest-environment jsdom
import { AppState } from "react-native";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadRoutinesPanel } from "./ThreadRoutinesPanel";

const session = vi.hoisted(() => ({ transport: undefined as unknown }));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ transportForHost: () => session.transport }),
}));

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const THREAD = "20000000-0000-4000-8000-000000000001";
const PROJECT = "20000000-0000-4000-8000-000000000010";
const roots: Root[] = [];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
  document.body.replaceChildren();
});

const routine = (paused: boolean) => ({
  id: "30000000-0000-4000-8000-000000000001",
  displayName: "Demo: Workspace Summary",
  hostId: "local",
  mode: "work",
  projectId: PROJECT,
  lifecycle: paused ? "paused" : "enabled",
  definitionRevision: 1,
  trigger: {
    kind: "weekly-local",
    weekdays: [1, 2, 3, 4, 5],
    localTime: "09:00",
    timeZone: "America/Los_Angeles",
  },
  nextDueAt: paused ? null : "2026-11-12T17:00:00.000Z",
  originThreadId: THREAD,
  version: 1,
  updatedAt: "2026-11-11T12:00:00.000Z",
});

async function show(items: ReadonlyArray<unknown>): Promise<string> {
  const [first] = await showPolls([() => Response.json({ kind: "automation-list", items })]);
  return first ?? "";
}

/** Renders the panel and returns its text after each poll, one answer per poll. */
async function showPolls(answers: ReadonlyArray<() => Response>): Promise<ReadonlyArray<string>> {
  let served = 0;
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: (async () => {
      const answer = answers[Math.min(served, answers.length - 1)];
      served += 1;
      return answer?.() ?? new Response("{}", { status: 500 });
    }) as MobileRemoteTransport["authenticatedFetch"],
  };
  vi.useFakeTimers();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(
      createElement(
        ThemeProvider,
        null,
        createElement(ThreadRoutinesPanel, {
          transport,
          threadId: THREAD,
          mode: "work",
          projectId: PROJECT,
        }),
      ),
    );
  });
  const seen = [host.textContent ?? ""];
  for (let poll = 1; poll < answers.length; poll += 1) {
    // The panel reads again every ten seconds.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    seen.push(host.textContent ?? "");
  }
  return seen;
}

describe("the Scheduled panel on the phone", () => {
  it("shows a routine the thread set up with its schedule", async () => {
    const text = await show([routine(false)]);
    expect(text).toContain("Scheduled");
    expect(text).toContain("Demo: Workspace Summary");
    expect(text).toContain("Weekdays at 9:00");
    expect(text).not.toContain("paused");
  });

  it("resumes a paused automation, pauses an enabled one, runs it now and opens it", async () => {
    let paused = true;
    const commands: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async (request: { path: string; body?: string }) => {
        if (request.path !== "/api/automations/commands")
          return Response.json({ kind: "automation-list", items: [routine(paused)] });
        const command = JSON.parse(request.body ?? "{}") as Record<string, unknown>;
        commands.push(command);
        paused = command.kind === "pause-automation";
        return Response.json({
          kind: "automation-command-failed",
          reason: "blocked",
          message: "The computer's own words.",
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    session.transport = transport;
    const onOpen = vi.fn();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadRoutinesPanel, {
            transport,
            threadId: THREAD,
            mode: "work",
            projectId: PROJECT,
            onOpen,
          }),
        ),
      );
    });
    const press = async (part: string) => {
      const button = host.querySelector<HTMLElement>(
        `[data-testid^="mobile-thread-routine-${part}-"]`,
      );
      await act(async () => button?.click());
    };
    expect(host.textContent).toContain("Weekdays at 9:00 · paused");
    expect(host.querySelector('[aria-label="Resume: Demo: Workspace Summary"]')).not.toBeNull();

    await press("toggle");
    // A refusal is said in the computer's own words, and the panel reads again.
    expect(host.textContent).toContain("The computer's own words.");
    expect(host.textContent).not.toContain("paused");
    await press("toggle");
    await press("run");
    expect(commands).toMatchObject([
      { kind: "resume-automation", automationId: routine(true).id, expectedVersion: 1 },
      { kind: "pause-automation", automationId: routine(true).id, expectedVersion: 1 },
      { kind: "run-now-automation", automationId: routine(true).id, expectedVersion: 1 },
    ]);
    expect(commands[2]?.runNowRequestId).toEqual(expect.any(String));

    await press("open");
    expect(onOpen).toHaveBeenCalledWith({ hostId: "host-1", automationId: routine(true).id });
  });

  it("draws nothing when the thread has no routine", async () => {
    expect(await show([])).toBe("");
  });

  it("does not retain a previous pairing's routines when its replacement cannot read", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    const render = async (answer: () => Response) =>
      act(async () =>
        root.render(
          createElement(ThemeProvider, {
            preference: "light",
            children: createElement(ThreadRoutinesPanel, {
              threadId: THREAD,
              mode: "work",
              projectId: PROJECT,
              transport: { hostId: "host-1", authenticatedFetch: async () => answer() },
            }),
          }),
        ),
      );
    await render(() => Response.json({ kind: "automation-list", items: [routine(false)] }));
    expect(host.textContent).toContain("Demo: Workspace Summary");
    await render(() => new Response("{}", { status: 500 }));
    expect(host.textContent).not.toContain("Demo: Workspace Summary");
    expect(host.textContent).not.toContain("Run now");
  });

  it("keeps what it showed when a later read fails", async () => {
    const list = () => Response.json({ kind: "automation-list", items: [routine(false)] });
    const [first, second] = await showPolls([list, () => new Response("{}", { status: 500 })]);
    expect(first).toContain("Demo: Workspace Summary");
    expect(second).toContain("Demo: Workspace Summary");
    expect(second).toContain("Refresh to check");
    expect(second).not.toContain("Run now");
  });

  it("drops private automation names and explains when the computer refuses the read", async () => {
    const list = () => Response.json({ kind: "automation-list", items: [routine(false)] });
    const [first, second] = await showPolls([list, () => new Response("{}", { status: 403 })]);
    expect(first).toContain("Demo: Workspace Summary");
    expect(second).not.toContain("Demo: Workspace Summary");
    expect(second).toContain("isn't allowed to see automations");
    expect(second).toContain("Refresh");
  });

  it("names the scope and offers a refresh without attempting a read outside the project", async () => {
    const onRefresh = vi.fn();
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () =>
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadRoutinesPanel, {
            mode: "work",
            threadId: THREAD,
            transport: { hostId: "host-1", authenticatedFetch },
            scope: {
              computer: "Studio",
              thread: "Weekly update",
              coordinator: false,
              watchingOnly: false,
              actsAsHostPerson: true,
              connected: true,
              onRefresh,
              onDetails: vi.fn(),
            },
          }),
        ),
      ),
    );
    expect(host.textContent).toContain("Studio · Weekly update");
    expect(host.textContent).toContain("find its project");
    expect(authenticatedFetch).not.toHaveBeenCalled();
    act(() => host.querySelector<HTMLElement>("[role=button]")?.click());
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("keeps foreground wakes on a single polling chain and ignores superseded reads", async () => {
    vi.useFakeTimers();
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, "addEventListener").mockImplementation(((_event, listener) => {
      listeners.add(listener as (state: string) => void);
      return {
        remove: () => {
          listeners.delete(listener as (state: string) => void);
        },
      };
    }) as typeof AppState.addEventListener);

    const pendingResponses: Array<(response: Response) => void> = [];
    let fetchCount = 0;
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: (async () => {
        fetchCount += 1;
        if (fetchCount <= 2) {
          return new Promise<Response>((resolve) => {
            pendingResponses.push(resolve);
          });
        }
        return Response.json({
          kind: "automation-list",
          items: [{ ...routine(false), displayName: "Fresh Routine" }],
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ThreadRoutinesPanel, {
            transport,
            threadId: THREAD,
            mode: "work",
            projectId: PROJECT,
          }),
        ),
      );
    });
    expect(fetchCount).toBe(1);

    for (const listener of listeners) listener("background");
    for (const listener of listeners) listener("active");
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchCount).toBe(2);

    await act(async () => {
      pendingResponses[1]?.(
        Response.json({
          kind: "automation-list",
          items: [{ ...routine(false), displayName: "Fresh Routine" }],
        }),
      );
      await Promise.resolve();
    });
    await act(async () => {
      pendingResponses[0]?.(
        Response.json({
          kind: "automation-list",
          items: [{ ...routine(false), displayName: "Stale Routine" }],
        }),
      );
      await Promise.resolve();
    });
    expect(host.textContent).toContain("Fresh Routine");
    expect(host.textContent).not.toContain("Stale Routine");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(fetchCount).toBe(3);
  });
});
