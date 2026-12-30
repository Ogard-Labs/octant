import type { ReplicaMembershipClient } from "@octant/client-runtime/replica-membership-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import {
  decodeDirectoryClientId,
  decodeDirectoryTenantId,
  decodeProviderInstance,
  decodeProviderObservedState,
} from "@octant/contracts";
import type { DesktopPaneAnswer, DesktopPaneRequest } from "@octant/contracts/desktop-lease";
import { decodeFolderBrowseResult } from "@octant/contracts/folder-browse";
import {
  decodeReplicaMembershipView,
  decodeReplicaSyncStatusView,
} from "@octant/contracts/replica-entry";
import { defaultShellSettings } from "@octant/domain";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { cloneElement } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { RemoteHostSettings } from "./RemoteHostSettings";
// These sections render through Suspense. Load their modules during test
// collection so a cold transform cannot outlast the first query.
import "../shell/SettingsView";
import "./RemoteHostDesktopRecipes";

const checkoutProjectId = "65000000-0000-4000-8000-000000000001";
const folderProjectId = "65000000-0000-4000-8000-000000000002";
const memoryProjectId = "65000000-0000-4000-8000-000000000003";
const claudeId = "65000000-0000-4000-8000-000000000010";
const now = "2026-11-12T10:00:00.000Z";
const foundryId = "65000000-0000-4000-8000-000000000010";
const bedrockId = "65000000-0000-4000-8000-000000000011";
const memberId = "65000000-0000-4000-8000-000000000020";

const membershipView = decodeReplicaMembershipView({
  kind: "replica-membership-view",
  computerName: "Studio Mac",
  thisComputer: { kind: "founder", instanceId: memberId, displayName: "Studio Mac" },
  members: [
    {
      instanceId: memberId,
      displayName: "Studio Mac",
      role: { kind: "founder" },
      revoked: false,
      left: false,
      thisComputer: true,
      revocable: false,
    },
  ],
  joinRequests: [],
  status: {
    lastPublish: { kind: "not-available" },
    lastPull: { kind: "not-available" },
    queued: { kind: "not-available" },
  },
});

const syncStatusView = decodeReplicaSyncStatusView({
  kind: "replica-sync-status",
  thisComputer: "founder",
  members: [
    {
      displayName: "Studio Mac",
      role: { kind: "founder" },
      revoked: false,
      left: false,
      thisComputer: true,
    },
  ],
  status: {
    lastPublish: { kind: "not-available" },
    lastPull: { kind: "not-available" },
    queued: { kind: "not-available" },
  },
});

function makePort() {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input)).pathname;
    if (pathname === "/api/replica-store/settings") {
      return Response.json({
        kind: "replica-store-settings-view",
        store: { kind: "none" },
        syncOn: false,
        version: 0,
        hostId: "local",
        mode: "work",
        credentialStore: "available",
        replicaMember: true,
      });
    }
    if (pathname === "/api/artifacts/mirror") {
      return Response.json({
        settings: { destination: { kind: "off" }, autoCommit: false, version: 1 },
        projects: [],
      });
    }
    return Response.json({ ok: true });
  });
  return {
    baseUrl: "http://127.0.0.1",
    fetch: fetch as unknown as typeof globalThis.fetch,
    windowCapability: "",
  };
}

function organizationEndpoints() {
  return [
    decodeProviderInstance({
      id: foundryId,
      displayName: "Contoso Foundry",
      driverKind: "azure-foundry",
      configuration: {
        kind: "azure-foundry-openai-http",
        baseUrl: "https://contoso.openai.azure.com/openai/v1/",
        authentication: "directory-oauth",
        protocol: "auto",
        manualModelIds: ["gpt-5"],
        directory: {
          tenantId: decodeDirectoryTenantId("6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f"),
          clientId: decodeDirectoryClientId("0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d"),
        },
        deviceCodeSignIn: true,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-10-26T10:00:00.000Z",
      updatedAt: "2026-10-26T10:00:00.000Z",
    }),
    decodeProviderInstance({
      id: bedrockId,
      displayName: "Company Bedrock",
      driverKind: "amazon-bedrock",
      configuration: {
        kind: "amazon-bedrock-converse-http",
        authentication: "cloud-iam",
        region: "us-east-1",
        manualModelIds: ["anthropic.claude-sonnet-4-6-v1:0"],
        cloudIam: {
          startUrl: "https://d-9067abcdef.awsapps.com/start",
          ssoRegion: "us-east-1",
          accountId: "123456789012",
          roleName: "BedrockDeveloper",
        },
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-10-26T10:00:00.000Z",
      updatedAt: "2026-10-26T10:00:00.000Z",
    }),
  ];
}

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
              { id: checkoutProjectId, name: "Code Repo", type: "code", lifecycle: "active" },
              { id: folderProjectId, name: "Work Docs", type: "work", lifecycle: "active" },
              { id: memoryProjectId, name: "Chat Notes", type: "chat", lifecycle: "active" },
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

  function pairedProviderSettings() {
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

    const settings = (
      <RemoteHostSettings
        agentGrants={{} as never}
        computerName="Linden"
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
            active: [
              { id: checkoutProjectId, name: "Code Repo", type: "code", lifecycle: "active" },
            ],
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
      />
    );
    return { settings, executeProvider };
  }

  it("masks the paired computer in the heading and the accessible name of an open account dialog", async () => {
    const user = userEvent.setup();
    const { settings, executeProvider } = pairedProviderSettings();
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>{settings}</SettingsDisplayMaskContext>
    );
    const view = render(pane(false));
    expect(screen.getByRole("heading", { name: "Computer settings · Linden" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Providers" }));
    await user.click(await screen.findByRole("button", { name: /Claude personal/i }));
    await user.click(screen.getByRole("button", { name: "More actions for Claude personal" }));
    await user.click(await screen.findByRole("menuitem", { name: "Change account…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Change account for Claude personal on Linden?",
    });
    view.rerender(pane(true));
    expect(document.body.innerHTML).not.toContain("Linden");
    expect(dialog).toHaveAccessibleName("Change account for Claude personal on Paired computer?");
    view.rerender(pane(false));
    expect(dialog).toHaveAccessibleName("Change account for Claude personal on Linden?");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(executeProvider).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "begin-provider-authentication" }),
    );
  });

  it("lets a Full person-paired browser toggle Claude artifacts in Providers and Browser downloads in Permissions", async () => {
    const user = userEvent.setup();
    const { settings, executeProvider } = pairedProviderSettings();
    render(settings);

    await user.click(screen.getByRole("button", { name: "Providers" }));
    await user.click(await screen.findByRole("button", { name: /Claude personal/i }));
    const connectionDetails = await screen.findByText("Connection details");
    if (connectionDetails.closest("details")?.open !== true) {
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
    // The shared Settings chunk can take longer to load on a cold test worker.
    await act(() => vi.dynamicImportSettled());
    const downloadsSwitch = await screen.findByRole("switch", {
      name: "Let agents download files",
    });
    expect(downloadsSwitch).toHaveAttribute("aria-checked", "false");
    await user.click(downloadsSwitch);
    // Direct toggle with no extra confirmation modal.
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(downloadsSwitch).toHaveAttribute("aria-checked", "true"));
    expect(await screen.findByText("Recurring downloads")).toBeVisible();
  });

  it("opens the account whose Run as itself switch Claude and Codex leads to", async () => {
    const user = userEvent.setup();
    const { settings } = pairedProviderSettings();
    render(cloneElement(settings, { reachable: new Set(["provider-setup", "extension-install"]) }));
    await user.click(screen.getByRole("button", { name: "Claude and Codex" }));
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "Open account settings" }));
    await act(() => vi.dynamicImportSettled());
    const toggle = await screen.findByRole("switch", { name: /as itself/ });
    expect(toggle.closest("details")?.open ?? true).toBe(true);
    await waitFor(() =>
      expect(toggle.closest("[data-setting-id]")?.contains(document.activeElement)).toBe(true),
    );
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

  it("mounts editable Sync and replica membership only for Full host-person sessions and hides it when read-only or restricted", async () => {
    const user = userEvent.setup();
    const readMembership = vi.fn(async () => membershipView);
    const replicaMembership: ReplicaMembershipClient = {
      read: readMembership,
      execute: vi.fn(async () => ({ kind: "view" as const, view: membershipView })) as never,
      restore: vi.fn(async () => ({
        kind: "restore" as const,
        restore: { state: "running" as const, done: 0, total: 0 },
      })),
      stopJoinRead: vi.fn(async () => ({
        kind: "join-read" as const,
        joinRead: { state: "stopped" as const, done: 0, total: 0 },
      })),
    };
    const syncStatus: ReplicaSyncStatusClient = {
      read: vi.fn(async () => ({ status: "ready" as const, view: syncStatusView })),
    };
    const folderBrowse = {
      browse: vi.fn(async () =>
        decodeFolderBrowseResult({
          candidates: [],
          breadcrumbs: [],
          hasMore: false,
          browsedAt: "2026-10-26T10:00:00.000Z",
        }),
      ),
    };

    const fullView = render(
      <RemoteHostSettings
        agentGrants={{} as never}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        folderBrowse={folderBrowse}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        personPort={makePort()}
        projectClient={{ bootstrap: vi.fn(async () => ({ active: [], archived: [] })) as never }}
        providerClient={{} as never}
        providerKeys={{} as never}
        providerOAuth={vi.fn(async () => undefined)}
        reachable={new Set(["provider-setup"])}
        replicaMembership={replicaMembership}
        syncStatus={syncStatus}
      />,
    );

    // Closed until opened: no replica-membership reads fire on mount.
    expect(readMembership).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => expect(readMembership).toHaveBeenCalled(), { timeout: 5000 });
    expect(await screen.findByText("Studio Mac", {}, { timeout: 5000 })).toBeVisible();
    fullView.unmount();

    readMembership.mockClear();
    const readOnlyView = render(
      <RemoteHostSettings
        agentGrants={{} as never}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        folderBrowse={folderBrowse}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        personPort={makePort()}
        projectClient={{ bootstrap: vi.fn(async () => ({ active: [], archived: [] })) as never }}
        providerClient={{} as never}
        providerKeys={{} as never}
        providerOAuth={vi.fn(async () => undefined)}
        reachable={new Set(["agent-revoke", "provider-setup"])}
        readOnly
        replicaMembership={replicaMembership}
        syncStatus={syncStatus}
      />,
    );
    expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Providers" })).toBeNull();
    expect(readMembership).not.toHaveBeenCalled();
    readOnlyView.unmount();

    const restrictedView = render(
      <RemoteHostSettings
        agentGrants={{} as never}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        folderBrowse={folderBrowse}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        projectClient={{ bootstrap: vi.fn(async () => ({ active: [], archived: [] })) as never }}
        providerClient={{} as never}
        providerKeys={{} as never}
        providerOAuth={vi.fn(async () => undefined)}
        reachable={new Set(["agent-revoke"])}
        replicaMembership={replicaMembership}
        syncStatus={syncStatus}
      />,
    );
    expect(screen.queryByRole("button", { name: "Sync" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Providers" })).toBeNull();
    expect(readMembership).not.toHaveBeenCalled();
    restrictedView.unmount();
  });

  it("lets a Full host-person paired browser view organization endpoints and begin PKCE and device-code sign-in", async () => {
    const user = userEvent.setup();
    const endpoints = organizationEndpoints();
    const providerOAuth = vi.fn(
      async (command: { readonly kind: string; readonly instanceId: string }) => {
        if (command.kind === "status") {
          return { kind: "signed-out" as const, termsRequired: false };
        }
        if (command.kind === "begin") {
          return {
            kind: "awaiting-consent" as const,
            attemptId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            authorizationUrl: "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize",
          };
        }
        return { kind: "signed-out" as const, termsRequired: false };
      },
    );
    const providerDeviceSignIn = vi.fn(
      async (request: { readonly kind: string; readonly acknowledgeTerms?: boolean }) => {
        if (request.kind === "begin" && request.acknowledgeTerms !== true) {
          return {
            status: 200,
            body: { outcome: "terms-required", termsSummary: "Organization sign-in terms." },
          };
        }
        return {
          status: 200,
          body: {
            outcome: "awaiting-code",
            attemptId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            verificationUri: "https://device.sso.us-east-1.amazonaws.com/",
            userCode: "ORG-1234",
            expiresAt: "2026-11-12T12:15:00.000Z",
          },
        };
      },
    );
    const providerClient = {
      bootstrap: vi.fn(async () => ({
        instances: endpoints,
        defaults: { permissionPersistence: "current-session" as const, version: 1 as never },
        observedStates: [],
      })),
      execute: vi.fn(),
      probe: vi.fn(),
    };

    render(
      <RemoteHostSettings
        agentGrants={{} as never}
        diagnosticsClient={{} as never}
        extensionClient={{} as never}
        origin="https://192.168.1.20:8443"
        pairedDevices={{} as never}
        personPort={makePort()}
        projectClient={{ bootstrap: vi.fn(async () => ({ active: [], archived: [] })) as never }}
        providerClient={providerClient as never}
        providerDeviceSignIn={providerDeviceSignIn}
        providerKeys={
          {
            providerCredentialStatus: vi.fn(async () => "missing" as const),
            setProviderCredential: vi.fn(async () => undefined),
            clearProviderCredential: vi.fn(async () => undefined),
            listProviderApiKeys: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
            addProviderApiKey: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
            renameProviderApiKey: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
            replaceProviderApiKey: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
            removeProviderApiKey: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
            setActiveProviderApiKey: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
            moveProviderApiKey: vi.fn(async () => ({ kind: "keys" as const, keys: [] })),
          } as never
        }
        providerOAuth={providerOAuth}
        reachable={new Set(["provider-setup", "provider-credentials"])}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Providers" }));

    // Open Azure AI Foundry and trigger organization PKCE sign-in.
    await user.click(
      await screen.findByRole("link", { name: /^Contoso Foundry,/ }, { timeout: 5000 }),
    );
    const foundryPage = await screen.findByRole("region", { name: "Contoso Foundry" });
    await user.click(
      await within(foundryPage).findByRole("button", { name: "Sign in with your organization" }),
    );
    const signInLink = await within(foundryPage).findByRole("link", {
      name: "Open the sign-in page",
    });
    expect(signInLink).toHaveAttribute(
      "href",
      "https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize",
    );

    // Go back, open Amazon Bedrock, and start device-code sign-in.
    await user.click(
      within(foundryPage).getByRole("button", { name: "Back to Providers & Models" }),
    );
    await user.click(await screen.findByRole("link", { name: /^Company Bedrock,/ }));
    const bedrockPage = await screen.findByRole("region", { name: "Company Bedrock" });
    await user.click(
      await within(bedrockPage).findByRole("button", {
        name: "Sign in with a code for Company Bedrock",
      }),
    );
    await user.click(
      await within(bedrockPage).findByRole("button", { name: "Agree and show the code" }),
    );
    expect(await within(bedrockPage).findByText("ORG-1234")).toBeVisible();
    expect(
      within(bedrockPage).getByText("https://device.sso.us-east-1.amazonaws.com/"),
    ).toBeVisible();
    expect(within(bedrockPage).getByRole("button", { name: "Open the page" })).toBeVisible();
    expect(providerDeviceSignIn).toHaveBeenCalledWith({
      kind: "begin",
      instance: bedrockId,
      acknowledgeTerms: true,
    });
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

    // Restricted or unproved browsers do not get the Desktop recipes / spend-cap controls.
    render(<RemoteHostSettings {...commonProps} />);
    expect(screen.queryByRole("button", { name: "Desktop recipes" })).not.toBeInTheDocument();
  });
});
