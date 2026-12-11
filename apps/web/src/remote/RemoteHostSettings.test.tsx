import { decodeProviderInstance, decodeProviderObservedState } from "@octant/contracts";
import type { DesktopPaneAnswer, DesktopPaneRequest } from "@octant/contracts/desktop-lease";
import { defaultShellSettings } from "@octant/domain";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RemoteHostSettings } from "./RemoteHostSettings";

const codeProjectId = "65000000-0000-4000-8000-000000000001";
const workProjectId = "65000000-0000-4000-8000-000000000002";
const chatProjectId = "65000000-0000-4000-8000-000000000003";
const claudeId = "65000000-0000-4000-8000-000000000010";
const now = "2026-11-12T10:00:00.000Z";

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

  it("lets a Full person-paired browser toggle Claude artifacts in Providers and Browser downloads in Permissions", async () => {
    let claude = decodeProviderInstance({
      id: claudeId,
      driverKind: "claude",
      displayName: "Claude personal",
      enabled: true,
      environmentPolicy: "inherit-host",
      configuration: {
        kind: "claude-agent-sdk",
        binaryPath: "/usr/local/bin/claude",
        authentication: "subscription",
      },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const observed = decodeProviderObservedState({
      instanceId: claudeId,
      readiness: "ready",
      processState: "running",
      observedAt: now,
      capabilities: {
        streaming: "supported",
        resume: "supported",
        interruption: "supported",
        approvals: "supported",
        userQuestions: "supported",
        reasoning: "supported",
        usage: "supported",
        toolActivity: "supported",
        fileChanges: "supported",
        diffs: "supported",
        taskProgress: "supported",
        nativeChildAgents: "unsupported",
        harnessAutoReview: "supported",
        nativeAttachments: "supported",
        nativeWebResearch: "unsupported",
        appManagedTools: "supported",
        citations: "unsupported",
        nativeArtifacts: { chat: "unsupported", work: "supported", code: "supported" },
      },
      models: [
        {
          id: "claude-sonnet-4-6",
          displayName: "Claude Sonnet 4.6",
          reasoning: "supported",
          inputModalities: ["text"],
          options: [],
          source: "discovered",
          verification: "verified",
        },
      ],
    });
    const executeProvider = vi.fn(
      async (command: { readonly kind: string; readonly enabled?: boolean }) => {
        if (command.kind === "set-claude-artifact-delivery" && claude.driverKind === "claude") {
          const { artifactDelivery: _prev, ...rest } = claude.configuration;
          claude = decodeProviderInstance({
            ...claude,
            configuration: command.enabled === true ? { ...rest, artifactDelivery: true } : rest,
            version: claude.version + 1,
          });
          return { kind: "provider-updated" as const, instance: claude };
        }
        return { kind: "provider-updated" as const, instance: claude };
      },
    );

    let shellSettings = defaultShellSettings();
    let shellVersion = 2;
    const remoteFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/api/shell/settings" && (init?.method ?? "GET") === "GET") {
        return Response.json({ settings: shellSettings, version: shellVersion });
      }
      if (path === "/api/shell/settings" && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          readonly settings: typeof shellSettings;
        };
        shellSettings = body.settings;
        shellVersion += 1;
        return Response.json({ settings: shellSettings, version: shellVersion });
      }
      if (path === "/api/browser/profiles") {
        return Response.json({ kind: "browser-profiles", profiles: [] });
      }
      if (path === "/api/browser/download-permissions") {
        const body = JSON.parse(String(init?.body ?? "{}")) as { readonly kind?: string };
        return Response.json(
          body.kind === "targets"
            ? { kind: "download-permission-targets", targets: [] }
            : { kind: "download-permissions", permissions: [] },
        );
      }
      return Response.json({ entries: [], version: 1 });
    });

    const user = userEvent.setup();
    render(
      <RemoteHostSettings
        agentGrants={{} as never}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        personPort={{
          baseUrl: "http://127.0.0.1",
          fetch: remoteFetch as never,
          windowCapability: "",
        }}
        projectClient={{
          bootstrap: vi.fn(async () => ({
            active: [{ id: codeProjectId, name: "Code Repo", type: "code", lifecycle: "active" }],
            archived: [],
          })) as never,
        }}
        providerClient={{
          bootstrap: async () => ({
            instances: [claude],
            defaults: { permissionPersistence: "current-session", version: 1 as never },
            observedStates: [observed],
          }),
          execute: executeProvider as never,
          probe: vi.fn(async () => observed),
        }}
        providerKeys={{} as never}
        providerOAuth={vi.fn(async () => undefined)}
        reachable={new Set(["provider-setup"])}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Providers" }));
    await user.click(await screen.findByRole("button", { name: /Claude personal/i }));
    const connectionDetails = await screen.findByRole("button", { name: "Connection details" });
    if (connectionDetails.getAttribute("aria-expanded") === "false") {
      await user.click(connectionDetails);
    }
    const artifactsSwitch = await screen.findByRole("switch", {
      name: "Enable Claude artifacts for Claude personal",
    });
    await user.click(artifactsSwitch);
    await user.click(await screen.findByRole("button", { name: "Enable Claude artifacts" }));
    await waitFor(() =>
      expect(executeProvider).toHaveBeenCalledWith({
        kind: "set-claude-artifact-delivery",
        instanceId: claudeId,
        expectedVersion: 1,
        enabled: true,
      }),
    );
    // Turning it off is direct with no confirmation dialog.
    await waitFor(() => expect(artifactsSwitch).toHaveAttribute("aria-checked", "true"));
    await user.click(artifactsSwitch);
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(executeProvider).toHaveBeenCalledWith({
        kind: "set-claude-artifact-delivery",
        instanceId: claudeId,
        expectedVersion: 2,
        enabled: false,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Permissions" }));
    const downloadsSwitch = await screen.findByRole(
      "switch",
      { name: "Let agents download files" },
      { timeout: 5_000 },
    );
    expect(downloadsSwitch).toHaveAttribute("aria-checked", "false");
    await user.click(downloadsSwitch);
    // Direct toggle with no extra confirmation modal.
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(downloadsSwitch).toHaveAttribute("aria-checked", "true"));
    expect(await screen.findByText("Recurring downloads")).toBeVisible();
  });

  it("hides Providers and Permissions when the session is restricted or not host-person", () => {
    render(
      <RemoteHostSettings
        agentGrants={{} as never}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        projectClient={{ bootstrap: vi.fn(async () => ({ active: [], archived: [] })) as never }}
        providerClient={{} as never}
        providerKeys={{} as never}
        providerOAuth={vi.fn(async () => undefined)}
        reachable={new Set(["agent-revoke"])}
      />,
    );

    expect(screen.queryByRole("button", { name: "Providers" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Permissions" })).toBeNull();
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
