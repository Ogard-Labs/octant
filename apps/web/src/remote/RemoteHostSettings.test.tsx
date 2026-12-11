import type { DesktopPaneAnswer, DesktopPaneRequest } from "@octant/contracts/desktop-lease";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RemoteHostSettings } from "./RemoteHostSettings";

const codeProjectId = "65000000-0000-4000-8000-000000000001";
const workProjectId = "65000000-0000-4000-8000-000000000002";
const chatProjectId = "65000000-0000-4000-8000-000000000003";

describe("RemoteHostSettings", () => {
  it("excludes Chat projects when passing Projects to Agent access", async () => {
    const user = userEvent.setup();
    render(
      <RemoteHostSettings
        agentGrants={{
          grants: vi.fn(async () => ({ kind: "grants" as const, grants: [] })),
          threads: vi.fn(async () => ({ threads: [] })),
          revoke: vi.fn(async () => ({ kind: "done" as const })),
          command: vi.fn(async () => ({ kind: "done" as const })),
        }}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        projectClient={{
          bootstrap: vi.fn(async () => ({
            active: [
              { id: codeProjectId, name: "Code Repo", type: "code", lifecycle: "active" },
              { id: workProjectId, name: "Work Docs", type: "work", lifecycle: "active" },
              { id: chatProjectId, name: "Chat Notes", type: "chat", lifecycle: "active" },
            ],
            archived: [],
          })) as never,
        }}
        providerClient={{} as never}
        providerKeys={{} as never}
        providerOAuth={vi.fn(async () => undefined)}
        reachable={new Set(["agent-revoke", "agent-access"])}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Agent access" }));
    await user.click(await screen.findByRole("button", { name: "New agent grant…" }));

    expect(await screen.findByRole("checkbox", { name: "Code Repo" })).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Work Docs" })).toBeVisible();
    expect(screen.queryByRole("checkbox", { name: "Chat Notes" })).not.toBeInTheDocument();
  });

  it("lets a Full host-person paired browser read and update the monthly desktop spend cap, and hides it when restricted", async () => {
    const user = userEvent.setup();
    let currentCap: number | undefined = 5_000;
    const desktopRequest = vi.fn(async (req: DesktopPaneRequest): Promise<DesktopPaneAnswer> => {
      if (req.kind === "set-spend-cap") currentCap = req.monthlyCapUsdCents;
      if (req.kind === "spend" || req.kind === "set-spend-cap") {
        return {
          status: "spend",
          summary: {
            month: "2026-12",
            spentUsdCents: 200,
            ...(currentCap === undefined ? {} : { monthlyCapUsdCents: currentCap }),
          },
        };
      }
      if (req.kind === "recipe-providers") {
        return { status: "recipe-providers", providers: [] };
      }
      return { status: "recipe-key", key: "none", store: "unavailable" };
    });

    const commonProps = {
      agentGrants: {} as never,
      desktopClient: { request: desktopRequest },
      diagnosticsClient: {} as never,
      extensionClient: {} as never,
      origin: "https://192.168.1.20:8443",
      pairedDevices: {} as never,
      projectClient: {
        bootstrap: vi.fn(async () => ({ active: [], archived: [] })) as never,
        executeProject: vi.fn() as never,
      },
      providerClient: {} as never,
      providerKeys: {} as never,
      providerOAuth: vi.fn(async () => undefined),
      reachable: new Set(["agent-revoke"] as const),
    };

    const fullView = render(
      <RemoteHostSettings
        {...commonProps}
        personPort={{ baseUrl: "http://127.0.0.1", fetch: vi.fn() as never, windowCapability: "" }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Desktop recipes" }));
    expect(await screen.findByText("$2.00 of $50.00 counted this month (UTC).")).toBeVisible();

    const input = screen.getByLabelText("Monthly cap in US dollars");
    await user.clear(input);
    await user.type(input, "25");
    await user.click(screen.getByRole("button", { name: "Set cap" }));

    expect(desktopRequest).toHaveBeenCalledWith({
      kind: "set-spend-cap",
      monthlyCapUsdCents: 2_500,
    });
    expect(await screen.findByText("$2.00 of $25.00 counted this month (UTC).")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Turn off" }));
    expect(desktopRequest).toHaveBeenLastCalledWith({ kind: "set-spend-cap" });
    expect(await screen.findByText("Off. $2.00 counted this month.")).toBeVisible();
    fullView.unmount();

    // Restricted or hub-introduced browsers do not get the Desktop recipes / spend-cap controls.
    render(<RemoteHostSettings {...commonProps} />);
    expect(screen.queryByRole("button", { name: "Desktop recipes" })).not.toBeInTheDocument();
  });
});
