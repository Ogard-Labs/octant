// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { AskCardHead } from "./AskCard";
import { AskSlot } from "./AskSlot";
import { InlineThreadPlan } from "./InlineThreadPlan";
import { WaitingAsks } from "./WaitingAsks";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => undefined),
  getStringAsync: vi.fn(async () => ""),
}));
vi.mock("../security/expoBiometricAuthenticator", () => ({
  createExpoBiometricAuthenticator: () => ({
    hasDeviceCredential: async () => true,
    authenticate: async () => "confirmed",
  }),
}));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ids = {
  plan: "00000000-0000-4000-8000-000000000401",
  revision: "00000000-0000-4000-8000-000000000402",
  thread: "00000000-0000-4000-8000-000000000403",
  step: "00000000-0000-4000-8000-000000000404",
} as const;
const now = "2026-12-12T10:00:00.000Z";
const roots: Root[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) {
    await act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = "";
});

describe("inline mobile thread plan card", () => {
  it("shows a proposed plan in the ask-card family and approves its exact revision after biometric confirmation", async () => {
    const commands: Array<unknown> = [];
    const proposed = {
      id: ids.plan,
      threadId: ids.thread,
      revisionId: ids.revision,
      title: "Roll out Android pane",
      status: "proposed" as const,
      steps: [
        {
          stepId: ids.step,
          position: 0,
          title: "Open Android routes",
          rationale: "Mirror Apple Simulator guards",
          status: "pending" as const,
        },
      ],
      proposedAt: now,
      updatedAt: now,
      version: 1,
    };
    const approved = {
      ...proposed,
      status: "approved" as const,
      approvedRevisionId: ids.revision,
      approvedAt: now,
      version: 2,
    };
    let current: typeof proposed | typeof approved = proposed;
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: async ({ method, path, body }) => {
        if (method === "GET" && path === "/api/plans") {
          return Response.json({ plan: current, history: [] });
        }
        if (method === "POST" && path === "/api/plans/commands") {
          commands.push(JSON.parse(String(body)));
          current = approved;
          return Response.json({ plan: approved, history: [] });
        }
        return Response.json({ error: "unexpected" }, { status: 404 });
      },
    };
    const authenticate = vi.fn(async () => "confirmed" as const);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(InlineThreadPlan, {
            authenticator: { hasDeviceCredential: async () => true, authenticate },
            canMutate: true,
            refreshIntervalMs: 60_000,
            threadId: ids.thread,
            transport,
          }),
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Roll out Android pane");
    expect(container.textContent).toContain("Open Android routes");
    const approveBtn = container.querySelector('[data-testid="mobile-thread-plan-approve"]');
    expect(approveBtn).toBeTruthy();

    await act(async () => {
      (approveBtn as HTMLElement).click();
    });

    expect(authenticate).toHaveBeenCalledTimes(1);
    expect(commands).toEqual([
      {
        kind: "approve-thread-plan",
        threadId: ids.thread,
        expectedVersion: 1,
        planId: ids.plan,
        revisionId: ids.revision,
      },
    ]);
    expect(container.querySelector('[data-testid="mobile-thread-plan-approved"]')).toBeTruthy();
  });

  it("joins the WaitingAsks pager stack when mounted with phase=proposed alongside another ask", async () => {
    const proposed = {
      id: ids.plan,
      threadId: ids.thread,
      revisionId: ids.revision,
      title: "Migrate schema",
      status: "proposed" as const,
      steps: [
        {
          stepId: ids.step,
          position: 0,
          title: "Add column",
          status: "pending" as const,
        },
      ],
      proposedAt: now,
      updatedAt: now,
      version: 1,
    };
    const transport: MobileRemoteTransport = {
      hostId: "11111111-1111-4111-8111-111111111111",
      authenticatedFetch: async () => Response.json({ plan: proposed, history: [] }),
    };
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    roots.push(root);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(
            WaitingAsks,
            null,
            createElement(InlineThreadPlan, {
              canMutate: true,
              phase: "proposed",
              refreshIntervalMs: 60_000,
              threadId: ids.thread,
              transport,
            }),
            createElement(
              AskSlot,
              null,
              createElement(AskCardHead, { kind: "permission", label: "Other waiting approval" }),
            ),
          ),
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('[aria-label="1 of 2 waiting on you"]')).not.toBeNull();
  });
});
