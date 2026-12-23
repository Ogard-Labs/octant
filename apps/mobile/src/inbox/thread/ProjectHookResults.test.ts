// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { darkColors, ThemeProvider } from "../../../design-system";
import { MobileProjectHookResults } from "./ProjectHookResults";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn(async () => undefined) }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../design-system", async () => ({
  ...(await import("../../../design-system/theme")),
  ...(await import("../../../design-system/tokens")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "e4000000-0000-4000-8000-000000000002";
const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

const run = (name: string, hook: number, extra: Readonly<Record<string, unknown>>) => ({
  hookId: `e4000000-0000-4000-8000-00000000001${String(hook)}`,
  name,
  event: "after-turn",
  mode: "code",
  threadId,
  operationId: "e4000000-0000-4000-8000-000000000003",
  status: "passed",
  output: "",
  startedAt: "2026-12-10T10:00:00.000Z",
  finishedAt: "2026-12-10T10:00:01.000Z",
  ...extra,
});

/** The colour a browser reports for an ink of the palette. */
function painted(ink: string): string {
  const probe = document.createElement("span");
  probe.style.color = ink;
  return probe.style.color;
}

describe("Project hook results on the phone", () => {
  it("draws each result in the theme's ink and opens the output of one that wrote some", async () => {
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async () =>
        Response.json({
          runs: [
            run("format", 1, {}),
            run("lint", 2, { status: "failed", exitCode: 2, output: "2 problems" }),
          ],
          manualHooks: [],
        }),
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "dark",
          children: createElement(MobileProjectHookResults, { mode: "code", threadId, transport }),
        }),
      );
    });

    const line = (text: string) =>
      [...container.querySelectorAll<HTMLElement>('[dir="auto"]')].find(
        (node) => node.textContent === text,
      );
    const passed = line("Hook format: passed");
    const failed = line("Hook lint: failed (exit 2)");
    if (passed === undefined || failed === undefined) throw new Error("A hook result is missing.");
    expect(getComputedStyle(passed).color).toBe(painted(darkColors.textSecondary));
    expect(getComputedStyle(failed).color).toBe(painted(darkColors.danger));

    expect(container.textContent).not.toContain("2 problems");
    const toggle = container.querySelector<HTMLElement>('[role="button"]');
    await act(async () => toggle?.click());
    expect(container.textContent).toContain("2 problems");
  });
});
