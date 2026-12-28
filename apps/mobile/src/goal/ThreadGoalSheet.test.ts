// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { MobileInboxMode, MobileRemoteTransport } from "@octant/client-runtime";
import { decodeThreadGoal, type ThreadGoal } from "@octant/contracts";
import { applyThreadGoalCommand } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { ThreadGoalLine } from "./ThreadGoalLine";
import { ThreadGoalSheet } from "./ThreadGoalSheet";
import { useThreadGoal } from "./useThreadGoal";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));
vi.mock("../ui/haptics", () => ({ hapticFailure: () => {}, hapticSuccess: () => {} }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000701";
const now = "2026-12-26T10:00:00.000Z";
const goalOf = (fields: Partial<Record<keyof ThreadGoal, unknown>> = {}) =>
  decodeThreadGoal({
    id: "00000000-0000-4000-8000-000000000702",
    threadId,
    revisionId: "00000000-0000-4000-8000-000000000703",
    objective: "Finish the checklist",
    status: "active",
    budget: { turnBudget: 5 },
    usage: { tokensUsed: 1200, elapsedMs: 90_000, turnsUsed: 2 },
    evidence: [],
    criteria: [
      { id: "c1", text: "Prices are confirmed", status: "met" },
      { id: "c2", text: "Flights are checked", status: "unmet" },
    ],
    createdAt: now,
    updatedAt: now,
    version: 1,
    ...fields,
  });

/** A computer holding one goal, which applies what it is sent. */
function host(goal: ThreadGoal | null, status = 200) {
  const held = { aggregate: { goal, history: [] } as Parameters<typeof applyThreadGoalCommand>[0] };
  const commands: Array<Record<string, unknown>> = [];
  const transport: MobileRemoteTransport = {
    hostId: "11111111-1111-4111-8111-111111111111",
    authenticatedFetch: async ({ method, path, body }) => {
      if (status !== 200) return Response.json({ error: "no" }, { status });
      if (path === "/api/goal-loops") return Response.json({ loop: null, rounds: [] });
      if (method === "POST") {
        const command = JSON.parse(String(body)) as Record<string, unknown>;
        commands.push(command);
        if (path === "/api/goal-loops/commands")
          return Response.json({
            kind: "goal-loop-refused",
            reason: "budget-required",
            message: "Give the goal a budget first.",
          });
        held.aggregate = applyThreadGoalCommand(held.aggregate, command as never, now as never);
      }
      return Response.json(held.aggregate);
    },
  };
  return { commands, transport };
}

const roots: Root[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

async function show(transport: MobileRemoteTransport, mode: MobileInboxMode = "work") {
  const Screen = () => {
    const state = useThreadGoal({ transport, threadId, mode, enabled: true });
    return createElement(
      "div",
      { "data-state": state.state },
      createElement(ThreadGoalLine, { goal: state.goal, onOpen: () => {} }),
      createElement(ThreadGoalSheet, {
        visible: true,
        onClose: () => {},
        transport,
        hostLabel: "Studio",
        state,
        canChange: mode === "work",
      }),
    );
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () =>
    root.render(
      createElement(ThemeProvider, { preference: "light", children: createElement(Screen) }),
    ),
  );
  const find = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const press = (id: string) => act(async () => find(id)?.click());
  const type = (id: string, value: string) =>
    act(async () => {
      const field = find(id) as HTMLInputElement | HTMLTextAreaElement;
      const prototype =
        field instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { container, find, press, type };
}

describe("a thread's goal on the phone", () => {
  it("shows the goal with its criteria, budget and use, and pauses and resumes it", async () => {
    const { commands, transport } = host(goalOf());
    const { container, find, press } = await show(transport);
    expect(find("mobile-goal-status")?.textContent).toBe("Active · 1 of 2 met");
    expect(container.textContent).toContain("5 turns");
    expect(container.textContent).toContain("2 turns · 2 min · 1,200 tokens");
    expect(find("mobile-goal-criterion-c2")?.textContent).toContain("Not met");
    expect(find("mobile-thread-goal-line")?.textContent).toBe(
      "Goal · 1 of 2 met · Finish the checklist",
    );

    await press("mobile-goal-pause");
    expect(find("mobile-goal-status")?.textContent).toBe("Paused · 1 of 2 met");
    expect(find("mobile-thread-goal-line")).toBeNull();
    await press("mobile-goal-resume");
    expect(commands.map((command) => [command.kind, command.expectedVersion])).toEqual([
      ["pause-thread-goal", 1],
      ["resume-thread-goal", 2],
    ]);
  });

  it("completes a goal only after asking, and then offers the next one", async () => {
    const { commands, transport } = host(goalOf());
    const { find, press, type } = await show(transport);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
    await press("mobile-goal-complete");
    expect(commands).toEqual([]);
    ask.mockReturnValue(true);
    await press("mobile-goal-complete");
    expect(commands[0]).toMatchObject({ kind: "complete-thread-goal" });
    await type("mobile-goal-new-objective", "Publish the page");
    await press("mobile-goal-set");
    expect(commands[1]).toMatchObject({
      kind: "create-thread-goal",
      objective: "Publish the page",
      expectedVersion: 2,
    });
    expect(find("mobile-goal-objective")?.textContent).toBe("Publish the page");
  });

  it("revises the words alone without sending a budget, and stops at a budget it cannot read", async () => {
    const { commands, transport } = host(goalOf());
    const { find, press, type } = await show(transport);
    await press("mobile-goal-revise");
    await type("mobile-goal-budget-turns", "none");
    await press("mobile-goal-save");
    expect(find("mobile-goal-budget-invalid")).not.toBeNull();
    expect(commands).toEqual([]);
    await type("mobile-goal-budget-turns", "5");
    await type("mobile-goal-revised-objective", "Finish it by Friday");
    await press("mobile-goal-save");
    expect(commands[0]).toMatchObject({
      kind: "revise-thread-goal",
      objective: "Finish it by Friday",
    });
    expect(commands[0]).not.toHaveProperty("budget");
  });

  it("starts a loop that asks before each edit, and shows why the computer refused it", async () => {
    const { commands, transport } = host(goalOf());
    const { find, press } = await show(transport);
    await press("mobile-goal-loop-start");
    expect(commands[0]).toMatchObject({
      kind: "start-goal-loop",
      expectedVersion: 0,
      ceiling: { executionPolicy: "approval-gated", network: false },
    });
    expect(find("mobile-goal-loop-refusal")?.textContent).toBe("Give the goal a budget first.");
  });

  it("only reads a checkout thread's goal, and offers nothing where there is none", async () => {
    const code = await show(host(goalOf()).transport, "code");
    expect(code.find("mobile-goal-status")).not.toBeNull();
    for (const id of ["pause", "revise", "complete", "loop", "loop-start"])
      expect(code.find(`mobile-goal-${id}`)).toBeNull();
    const none = await show(host(null).transport, "code");
    expect(none.container.querySelector("[data-state]")?.getAttribute("data-state")).toBe("off");
  });

  it("says an older computer needs an update, and offers nothing where it refuses this phone", async () => {
    const old = await show(host(null, 404).transport);
    expect(old.find("mobile-goal-needs-update")?.textContent).toBe(
      "Update Octant on Studio to use Goals here.",
    );
    const refused = await show(host(null, 403).transport);
    expect(refused.container.querySelector("[data-state]")?.getAttribute("data-state")).toBe("off");
  });
});
