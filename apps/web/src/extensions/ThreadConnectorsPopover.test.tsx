import { readFileSync } from "node:fs";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ThreadMcpDiagnosticsView } from "@octant/contracts/extension-rpc";
import { ThreadConnectorsPopover, type ThreadConnectorsClient } from "./ThreadConnectorsPopover";

const threadId = "88000000-0000-4000-8000-000000000001";
const projectId = "88000000-0000-4000-8000-000000000002";
const linearExtId = "88000000-0000-4000-8000-000000000003";
const notionExtId = "88000000-0000-4000-8000-000000000004";

function makeDiagnostics(
  overrides: Partial<ThreadMcpDiagnosticsView> = {},
): ThreadMcpDiagnosticsView {
  return {
    mode: "code",
    threadId,
    projectId: projectId as never,
    projectName: "Studio",
    canEditProjectOverride: true,
    canSignIn: true,
    providerCarriesTools: "supported",
    fixedToolContinuation: "not-applicable",
    activeTurn: {
      turnStartedAt: "2026-12-29T20:00:00.000Z" as never,
      servers: [
        {
          extensionId: linearExtId as never,
          packageId: "88000000-0000-4000-8000-000000000013" as never,
          componentId: "linear-mcp" as never,
          packageName: "Linear",
          serverName: "Linear",
          source: "inherited",
          runtimeAtStart: "live-connected",
          currentRuntimeState: "failed",
          toolNames: ["list_issues", "get_issue"],
        },
      ],
    },
    nextTurn: [
      {
        extensionId: linearExtId as never,
        packageId: "88000000-0000-4000-8000-000000000013" as never,
        componentId: "linear-mcp" as never,
        packageName: "Linear",
        serverName: "Linear",
        transport: "streamable-http",
        source: "inherited",
        projectOverride: "inherit",
        offeredInThisThread: true,
        eligible: true,
        reasonCode: "eligible",
        reason: "Eligible for the next turn.",
        runtimeState: "cold",
        toolsKnown: false,
        toolsSource: "unknown",
        toolNames: [],
        needsSignIn: true,
      },
      {
        extensionId: notionExtId as never,
        packageId: "88000000-0000-4000-8000-000000000014" as never,
        componentId: "notion-mcp" as never,
        packageName: "Notion",
        serverName: "Notion",
        transport: "streamable-http",
        source: "project-suppressed",
        projectOverride: "suppress",
        offeredInThisThread: true,
        eligible: false,
        reasonCode: "project-suppressed",
        reason:
          "This Project sets this connector to Only with @. Mention it with @ to use it once.",
        runtimeState: "cold",
        toolsKnown: false,
        toolsSource: "unknown",
        toolNames: [],
        needsSignIn: false,
      },
    ],
    ...overrides,
  };
}

describe("ThreadConnectorsPopover", () => {
  it("fits the space beside Thread info and scrolls only the connector list", () => {
    const sheet = "./thread-connectors-popover.css";
    const css = readFileSync(new URL(sheet, import.meta.url), "utf8");
    expect(css).toMatch(
      /\.thread-connectors__popover\s*\{[^}]*max-height:[^;]*var\(--available-height/,
    );
    expect(css).toMatch(/\.thread-connectors__body\s*\{[^}]*overflow-y:\s*auto/);
  });

  it("loads diagnostics strictly on demand, never mounts sign-in eagerly, and mounts sign-in only on explicit click", async () => {
    const user = userEvent.setup();
    const view = makeDiagnostics();
    const threadMcpDiagnostics = vi.fn(async () => view);
    const mcpServerSignIn = vi.fn(async () => ({
      kind: "signed-out" as const,
      serverName: "Linear",
      canBegin: true,
    }));
    const projectPins = vi.fn(async () => ({ projects: [], pins: [], overrides: [] }));
    const onOpenConnectorSettings = vi.fn();

    const client: ThreadConnectorsClient = {
      threadMcpDiagnostics,
      mcpServerSignIn,
      projectPins,
    };

    render(
      <ThreadConnectorsPopover
        client={client}
        mode="code"
        onOpenConnectorSettings={onOpenConnectorSettings}
        threadId={threadId}
      />,
    );

    // Closed: zero diagnostics requests, zero sign-in calls!
    expect(threadMcpDiagnostics).not.toHaveBeenCalled();
    expect(mcpServerSignIn).not.toHaveBeenCalled();

    // Open popover -> fetches diagnostics once, STILL zero sign-in calls!
    await user.click(screen.getByRole("button", { name: "Thread connectors" }));
    await screen.findByText("Connectors for this thread");
    expect(threadMcpDiagnostics).toHaveBeenCalledTimes(1);
    expect(mcpServerSignIn).not.toHaveBeenCalled();

    // Active turn frozen snapshot + runtime drift shown separately from Next turn.
    const activeSection = screen.getByRole("region", { name: "Active turn" });
    expect(within(activeSection).getByText("list_issues")).toBeVisible();
    expect(within(activeSection).getByText("get_issue")).toBeVisible();
    expect(within(activeSection).getByText("Now: Connection failed")).toBeVisible();

    // Next turn shows honest cold-cache copy & suppressed reason.
    const nextSection = screen.getByRole("region", { name: "Next turn" });
    expect(
      within(nextSection).getByText("Eligible · tools known after first connection"),
    ).toBeVisible();
    expect(
      within(nextSection).getByText(/This Project sets this connector to Only with @/i),
    ).toBeVisible();

    // Inline Project override updates via set-offer and reloads diagnostics.
    const linearGroup = within(nextSection).getAllByRole("group", { name: "Use in Studio" })[0];
    if (linearGroup === undefined) throw new Error("Expected Project override toggle group");
    await user.click(within(linearGroup).getByRole("button", { name: "Only with @" }));
    await waitFor(() =>
      expect(projectPins).toHaveBeenCalledWith({
        kind: "set-offer",
        projectId,
        extensionId: linearExtId,
        mode: "suppress",
      }),
    );

    // Click-to-mount sign-in: ONLY after explicit click does McpServerSignInControl mount and call mcpServerSignIn!
    expect(mcpServerSignIn).not.toHaveBeenCalled();
    await user.click(within(nextSection).getByRole("button", { name: "Sign in to Linear" }));
    await waitFor(() => expect(mcpServerSignIn).toHaveBeenCalledTimes(1));

    // Direct link to Connector settings works and closes popover.
    await user.click(screen.getByRole("button", { name: "Open Connector settings" }));
    expect(onOpenConnectorSettings).toHaveBeenCalledTimes(1);
  });

  it("hides inline edit and sign-in controls for read-only/restricted devices and supports Escape to close", async () => {
    const user = userEvent.setup();
    const view = makeDiagnostics({
      activeTurn: undefined,
      canEditProjectOverride: false,
      canSignIn: false,
      fixedToolContinuation: "handoff-required",
    });
    const mcpServerSignIn = vi.fn(async () => ({ kind: "not-applicable" as const }));
    const projectPins = vi.fn(async () => ({ projects: [], pins: [], overrides: [] }));

    render(
      <ThreadConnectorsPopover
        client={{
          threadMcpDiagnostics: vi.fn(async () => view),
          mcpServerSignIn,
          projectPins,
        }}
        mode="code"
        threadId={threadId}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Thread connectors" }));
    await screen.findByText("Connectors for this thread");

    expect(screen.queryByRole("group", { name: "Use in Studio" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in to Linear" })).toBeNull();
    expect(screen.getByText("Sign in from the Octant window on this computer.")).toBeVisible();
    expect(screen.getByText(/fixed tool list per session/i)).toBeVisible();
    expect(mcpServerSignIn).not.toHaveBeenCalled();
    expect(projectPins).not.toHaveBeenCalled();

    // Escape closes popover cleanly via keyboard.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByText("Connectors for this thread")).toBeNull());
  });

  it.each([
    { label: "narrow viewport", width: 390 },
    { label: "wide viewport", width: 1280 },
  ])(
    "immediately clears previous thread tools, sign-in state, and Project override controls when switching to a denied thread ($label)",
    async ({ width }) => {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
      const user = userEvent.setup();
      const threadB = "88000000-0000-4000-8000-000000000099";
      const projectB = "88000000-0000-4000-8000-000000000098";
      const viewA = makeDiagnostics();
      const projectPins = vi.fn(async () => ({ projects: [], pins: [], overrides: [] }));
      const mcpServerSignIn = vi.fn(async () => ({
        kind: "signed-out" as const,
        serverName: "Linear",
        canBegin: true,
      }));
      const threadMcpDiagnostics = vi.fn(async (req: { readonly threadId: string }) => {
        if (req.threadId === threadId) return viewA;
        throw new Error("401 unauthorized");
      });
      const client: ThreadConnectorsClient = {
        threadMcpDiagnostics: threadMcpDiagnostics as never,
        mcpServerSignIn: mcpServerSignIn as never,
        projectPins: projectPins as never,
      };

      const { rerender } = render(
        <ThreadConnectorsPopover
          client={client}
          mode="code"
          projectId={projectId}
          threadId={threadId}
        />,
      );

      // Open on Thread A (Project Studio): tool list and Project override controls are visible.
      await user.click(screen.getByRole("button", { name: "Thread connectors" }));
      await screen.findByText("list_issues");
      expect(screen.getAllByRole("group", { name: "Use in Studio" }).length).toBeGreaterThan(0);

      // Switch to Thread B whose diagnostics read is denied -> previous tool list and controls disappear completely.
      rerender(
        <ThreadConnectorsPopover
          client={client}
          mode="code"
          projectId={projectB}
          threadId={threadB}
        />,
      );

      await screen.findByText(/Could not read this thread's connectors/i);
      expect(screen.queryByText("list_issues")).toBeNull();
      expect(screen.queryByText("Studio")).toBeNull();
      expect(screen.queryByRole("group", { name: "Use in Studio" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Sign in to Linear" })).toBeNull();
      expect(projectPins).not.toHaveBeenCalled();
    },
  );
});
