import {
  decodeDiscoverySnapshot,
  decodeProviderAuthenticationAttempt,
  decodeProviderInstance,
} from "@octant/contracts";
import { WizardConnectStep } from "./WizardConnectSteps";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AddProviderWizard, type AddProviderWizardProps } from "./AddProviderWizard";

function wizard(overrides: Partial<AddProviderWizardProps> = {}) {
  const created = vi.fn(async () => true);
  const props = {
    busy: false,
    credentialManagementAvailable: true,
    instances: [],
    observedByInstance: new Map(),
    probingIds: new Set<string>(),
    onCreate: created,
    onCreateClaude: created,
    onCreateAcpAgent: created,
    onProbe: vi.fn(),
    providerTypes: ["claude", "fx"],
    discoverySnapshot: undefined,
    onClose: vi.fn(),
    ...overrides,
  } as unknown as AddProviderWizardProps;
  const view = render(<AddProviderWizard {...props} />);
  return (instances: AddProviderWizardProps["instances"]) =>
    view.rerender(<AddProviderWizard {...props} instances={instances} />);
}

describe("AddProviderWizard", () => {
  it("offers browser sign-in only for the new account and shows a failed attempt on Connect", async () => {
    const user = userEvent.setup();
    const account = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000371",
      displayName: "Personal",
      driverKind: "codex",
      configuration: { kind: "codex-cli", binaryPath: "/opt/bin/codex" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    const begin = vi.fn(async () => undefined);
    const props: AddProviderWizardProps = {
      busy: false,
      credentialManagementAvailable: true,
      instances: [],
      observedByInstance: new Map(),
      probingIds: new Set(),
      onCreate: vi.fn(async () => true),
      onCreateClaude: vi.fn(),
      onCreateAcpAgent: vi.fn(),
      onProbe: vi.fn(),
      providerTypes: ["codex"],
      discoverySnapshot: undefined,
      onClose: vi.fn(),
      preset: {
        providerType: "codex",
        displayName: account.displayName,
        binaryPath: "/opt/bin/codex",
      },
      authentication: {
        onBeginProviderAuthentication: begin,
        onCompleteProviderAuthentication: vi.fn(),
      },
    };
    const ui = render(<AddProviderWizard {...props} />);
    // From a provider's own Add account the dialog adds an account and starts
    // on the step after the provider. Codex signs in one way only, so it
    // starts on the account's name and says how it signs in there, with no
    // step of one chosen card.
    expect(screen.getByRole("dialog", { name: "Add Codex account" })).toBeVisible();
    expect(screen.queryByRole("radio", { name: /login/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Codex signs in with its own CLI/, { selector: "p" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Provider name" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Add Codex/ }));
    expect(begin).not.toHaveBeenCalled();
    ui.rerender(<AddProviderWizard {...props} instances={[account]} />);
    await user.click(await screen.findByRole("button", { name: "Sign in Personal" }));
    expect(begin).toHaveBeenCalledWith(account);
    ui.rerender(
      <AddProviderWizard {...props} instances={[account]} message="Sign-in could not start." />,
    );
    expect(screen.getByText("Sign-in could not start.")).toBeVisible();
  });

  it("lists the providers found on this computer first and folds the rest under More providers", () => {
    wizard({
      discoverySnapshot: {
        hostId: "local",
        candidates: [{ driverKind: "claude", binaryPath: "/usr/local/bin/claude" }],
        scannedAt: "2026-12-18T00:00:00.000Z",
        scanDurationMs: 1,
        status: "completed",
      },
    } as unknown as Partial<AddProviderWizardProps>);
    expect(screen.getByRole("heading", { name: "Found on this computer" })).toBeVisible();
    const found = screen.getByRole("radiogroup", { name: "Found on this computer" });
    expect(within(found).getByRole("radio", { name: /^Claude/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    const more = screen.getByRole("radiogroup", { name: "More providers" });
    expect(within(more).getByRole("radio", { name: /fx/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(more.closest("details")).not.toHaveAttribute("open");
  });

  it("opens with nothing chosen and Next off until a provider is chosen", async () => {
    const user = userEvent.setup();
    wizard({
      providerTypes: ["fx", "claude"],
      discoverySnapshot: {
        hostId: "local",
        candidates: [{ driverKind: "claude", binaryPath: "/usr/local/bin/claude" }],
        scannedAt: "2026-12-18T00:00:00.000Z",
        scanDurationMs: 1,
        status: "completed",
      },
    } as unknown as Partial<AddProviderWizardProps>);
    const found = screen.getByRole("radiogroup", { name: "Found on this computer" });
    expect(within(found).getByRole("radio", { name: /^Claude/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    const more = screen.getByRole("radiogroup", { name: "More providers" });
    expect(within(more).getByRole("radio", { name: /fx/ })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    // The strip is there from the start, on Provider, with the same five
    // names whichever side is chosen.
    const steps = screen.getByRole("list", { name: "Steps" });
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Provider", "Connect", "Set up", "Verify", "Finish"]);
    expect(within(steps).getAllByRole("listitem")[0]).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    // The footer says why Next waits.
    expect(screen.getByRole("button", { name: "Next" })).toHaveAccessibleDescription(
      "Choose a provider.",
    );
    await user.click(within(found).getByRole("radio", { name: /^Claude/ }));
    expect(within(found).getByRole("radio", { name: /^Claude/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.getByRole("list", { name: "Steps" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
    expect(screen.queryByText("Choose a provider.")).not.toBeInTheDocument();
  });

  it("shows every provider in one list when none was found on this computer", () => {
    wizard();
    expect(screen.queryByRole("heading", { name: "Found on this computer" })).toBeNull();
    expect(screen.queryByText("More providers")).toBeNull();
    expect(
      within(screen.getByRole("radiogroup", { name: "Provider" })).getAllByRole("radio"),
    ).toHaveLength(2);
  });

  it("offers Octant Harness as a group of its own, over the fold with what was not found", async () => {
    const user = userEvent.setup();
    wizard({
      endpoints: { added: false, onSignIn: vi.fn(), renderFlow: () => null },
      discoverySnapshot: {
        hostId: "local",
        candidates: [{ driverKind: "claude", binaryPath: "/usr/local/bin/claude" }],
        scannedAt: "2026-12-18T00:00:00.000Z",
        scanDurationMs: 1,
        status: "completed",
      },
    } as unknown as Partial<AddProviderWizardProps>);
    expect(screen.getByText("Choose what runs the agent.")).toBeVisible();
    const builtIn = screen.getByRole("radiogroup", { name: "Built into Octant" });
    const harness = within(builtIn).getByRole("radio", { name: /^Octant Harness/ });
    expect(harness).toHaveAccessibleName(/Experimental/);
    expect(harness).toHaveAccessibleDescription(/models you connect/);
    const groups = screen
      .getAllByRole("radiogroup", { hidden: true })
      .map((group) => group.getAttribute("aria-label"));
    expect(groups.slice(0, 3)).toEqual([
      "Found on this computer",
      "Built into Octant",
      "More providers",
    ]);

    // One answer at a time over the groups.
    await user.click(harness);
    expect(harness).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /^Claude/ }));
    expect(harness).not.toBeChecked();
    expect(screen.getByRole("radio", { name: /^Claude/ })).toBeChecked();
  });

  it("does not offer it where nothing could take an endpoint", () => {
    wizard();
    expect(screen.queryByRole("radiogroup", { name: "Built into Octant" })).toBeNull();
    expect(screen.getByText("Choose what to add an account for.")).toBeVisible();
  });

  it("targets the selected OpenCode installation when signing in", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-000000000371",
      displayName: "OpenCode local",
      driverKind: "opencode",
      configuration: { kind: "opencode-cli", binaryPath: "/opt/my tools/opencode" },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    render(
      <WizardConnectStep
        instance={instance}
        providerName="OpenCode"
        probing={false}
        observed={undefined}
      />,
    );
    expect(screen.getByLabelText("Account sign-in command")).toHaveValue(
      "'/opt/my tools/opencode' auth login",
    );
  });

  it.each([false, true])(
    "keeps an external OpenCode account independent of a local binary (detected %s)",
    async (detected) => {
      const user = userEvent.setup();
      const onCreate = vi.fn(async () => true);
      const binaryPath = "/opt/tools/opencode";
      const scannedAt = "2026-12-01T00:00:00.000Z";
      wizard({
        providerTypes: ["opencode"],
        onCreate,
        discoverySnapshot: decodeDiscoverySnapshot({
          hostId: "local",
          scannedAt,
          scanDurationMs: 1,
          status: "completed",
          candidates: detected
            ? [
                {
                  driverKind: "opencode",
                  displayName: "OpenCode",
                  binaryPath,
                  pathSummary: binaryPath,
                  readiness: "ready",
                  detectedAt: scannedAt,
                },
              ]
            : [],
        }),
      });
      await user.click(screen.getByRole("radio", { name: /^OpenCode/ }));
      await user.click(screen.getByRole("button", { name: "Next" }));
      await user.click(screen.getByRole("radio", { name: /External server/ }));
      await user.type(screen.getByLabelText("OpenCode server URL"), "https://agent.example.com");
      await user.type(screen.getByLabelText("Server password"), "temporary-test-password");
      await user.click(screen.getByRole("button", { name: "Next" }));
      await user.click(screen.getByRole("button", { name: "Add OpenCode" }));
      expect(onCreate).toHaveBeenCalledWith("opencode", expect.any(String), "", undefined, {
        serverUrl: "https://agent.example.com",
        credential: expect.objectContaining({ value: "temporary-test-password" }),
      });
    },
  );

  it("adds a Claude gateway account, offering this computer's gateway address without applying it", async () => {
    const user = userEvent.setup();
    const onCreateClaude = vi.fn(async () => true);
    wizard({
      onCreateClaude,
      discoverySnapshot: {
        hostId: "local",
        candidates: [{ driverKind: "claude", binaryPath: "/usr/local/bin/claude" }],
        scannedAt: "2026-11-18T00:00:00.000Z",
        scanDurationMs: 1,
        status: "completed",
        claudeHostGateway: {
          baseUrl: "https://gateway.example.com/anthropic",
          tokenVariable: true,
        },
      },
    } as unknown as Partial<AddProviderWizardProps>);
    await user.click(screen.getByRole("radio", { name: /^Claude/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Gateway/ }));

    const address = screen.getByLabelText("Gateway address");
    expect(address).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Enter the gateway's address.")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Use the address from this computer's environment" }),
    );
    expect(address).toHaveValue("https://gateway.example.com/anthropic");
    expect(screen.getByText(/This computer also sets a gateway token/)).toBeVisible();
    await user.type(screen.getByLabelText("Gateway token"), "gateway-token-typed-here");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Add Claude" }));

    expect(onCreateClaude).toHaveBeenCalledTimes(1);
    const [, configuration, credential] = onCreateClaude.mock.calls[0] as unknown as [
      string,
      { readonly authentication: string; readonly gatewayBaseUrl?: string },
      { readonly value: string },
    ];
    expect(configuration).toMatchObject({
      authentication: "gateway",
      gatewayBaseUrl: "https://gateway.example.com/anthropic",
    });
    expect(credential.value).toBe("gateway-token-typed-here");
  });

  it("does not keep an Anthropic API key typed before switching to Gateway as the gateway's token", async () => {
    const user = userEvent.setup();
    wizard();
    await user.click(screen.getByRole("radio", { name: /^Claude/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Anthropic API key/ }));
    await user.type(screen.getByLabelText("Anthropic API key"), "sk-ant-meant-for-anthropic");
    await user.click(screen.getByRole("radio", { name: /Gateway/ }));
    expect(screen.getByLabelText("Gateway token")).toHaveValue("");
  });

  it("refuses a public gateway address over plain HTTP before the account is added", async () => {
    const user = userEvent.setup();
    wizard();
    await user.click(screen.getByRole("radio", { name: /^Claude/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Gateway/ }));
    expect(
      screen.queryByRole("button", { name: "Use the address from this computer's environment" }),
    ).toBeNull();
    await user.type(screen.getByLabelText("Gateway address"), "http://gateway.example.com");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/A gateway on a public address must use HTTPS/)).toBeVisible();
  });

  it("does not carry a key typed for one provider over to another chosen after Back", async () => {
    const user = userEvent.setup();
    wizard();
    await user.click(screen.getByRole("radio", { name: /^Claude/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Anthropic API key/ }));
    await user.type(screen.getByLabelText("Anthropic API key"), "sk-ant-meant-for-claude");

    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("radio", { name: /fx/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));

    // fx signs in only with its own key, so a key left in the field would be
    // stored against fx and handed to its runtime.
    expect(screen.getByLabelText("Vercel AI Gateway API key")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Vercel AI Gateway API key is required.")).toBeVisible();
  });

  it("adds and signs in a separate Google account without a terminal, key or account path", async () => {
    const user = userEvent.setup();
    const create = vi.fn(async () => true);
    const begin = vi.fn(async () =>
      decodeProviderAuthenticationAttempt({
        attemptId: "separate",
        signInUrl: "https://accounts.google.com/o/oauth2/auth",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        codeEntry: true,
      }),
    );
    const complete = vi.fn(async () => "completed" as const);
    const probe = vi.fn();
    const showAccounts = wizard({
      authentication: {
        onBeginProviderAuthentication: begin,
        onCompleteProviderAuthentication: complete,
      },
      onProbe: probe,
      providerTypes: ["antigravity"],
      onCreateAcpAgent: create,
      discoverySnapshot: decodeDiscoverySnapshot({
        hostId: "local",
        candidates: [
          {
            driverKind: "antigravity",
            displayName: "Google Antigravity",
            readiness: "ready",
            pathSummary: "/opt/homebrew/bin/agy",
            detectedAt: "2026-11-22T00:00:00.000Z",
            binaryPath: "/opt/homebrew/bin/agy",
          },
        ],
        scannedAt: "2026-11-22T00:00:00.000Z",
        scanDurationMs: 1,
        status: "completed",
      }),
    });
    await user.click(screen.getByRole("radio", { name: /Antigravity/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: /Separate Google account/ }));
    expect(screen.getByText(/Sign in to Google on the Verify step/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next" }));
    const name = screen.getByRole("textbox", { name: "Provider name" });
    await user.clear(name);
    await user.type(name, "Team");
    await user.click(screen.getByRole("button", { name: /^Add / }));
    expect(create).toHaveBeenCalledWith(
      expect.any(String),
      {
        kind: "antigravity-acp",
        binaryPath: "/opt/homebrew/bin/agy",
        authentication: "isolated-google",
      },
      expect.objectContaining({ value: "" }),
    );
    const account = separateGoogleAccount();
    showAccounts([account]);
    const fallback = await screen.findByText(/Terminal command for older versions/);
    expect(fallback.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByLabelText("Account sign-in command")).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Sign in Team" }));
    expect(begin).toHaveBeenCalledWith(account);
    await user.type(await screen.findByLabelText("Code from the sign-in page"), "google-code");
    await user.click(screen.getByRole("button", { name: "Use code" }));
    expect(complete).toHaveBeenCalledWith(account.id, "separate", "google-code");
    expect(probe).toHaveBeenCalledWith(account.id, { quiet: true });
  });

  it.each([true, false])(
    "offers Sign in for an added ACP account only when its host supports it (%s)",
    async (supported) => {
      const user = userEvent.setup();
      const begin = vi.fn(async () => undefined);
      const create = vi.fn(async () => true);
      const preset = {
        providerType: "grok" as const,
        displayName: "Team",
        binaryPath: "/opt/bin/grok",
      };
      const showAccounts = wizard({
        providerTypes: ["grok"],
        preset,
        authentication: {
          onBeginProviderAuthentication: begin,
          onCompleteProviderAuthentication: vi.fn(),
        },
        onCreateAcpAgent: create,
      });
      expect(screen.getByRole("radio", { name: /Separate account/ })).toHaveAttribute(
        "aria-checked",
        "true",
      );
      await user.click(screen.getByRole("button", { name: "Next" }));
      await user.click(screen.getByRole("button", { name: "Add Grok Build" }));
      const configuration = {
        kind: "grok-acp",
        binaryPath: preset.binaryPath,
        authentication: "isolated-account",
      };
      expect(create).toHaveBeenCalledWith(
        "Team",
        configuration,
        expect.objectContaining({ value: "" }),
      );
      const account = decodeProviderInstance({
        ...separateGoogleAccount(),
        driverKind: "grok",
        configuration,
        isolatedAccountHome: "/profiles/team",
        ...(supported ? { isolatedAccountSignIn: true } : {}),
      });
      showAccounts([account]);
      const command = await screen.findByLabelText("Account sign-in command");
      expect((command as HTMLTextAreaElement).value).toContain("GROK_HOME='/profiles/team/.grok'");
      if (supported) {
        expect(command).not.toBeVisible();
        await user.click(screen.getByRole("button", { name: "Sign in Team" }));
        expect(begin).toHaveBeenCalledWith(account);
      } else {
        expect(screen.queryByRole("button", { name: "Sign in Team" })).toBeNull();
        expect(command).toBeVisible();
        expect(begin).not.toHaveBeenCalled();
      }
    },
  );

  it("shows a copyable login command for the assigned profile, including paths with spaces", () => {
    const home = "/Users/test/Application Support/Antigravity/one";
    const instance = separateGoogleAccount();
    render(
      <WizardConnectStep
        instance={instance}
        providerName="Antigravity"
        probing={false}
        observed={undefined}
      />,
    );
    const command = screen.getByLabelText("Account sign-in command");
    expect((command as HTMLTextAreaElement).value).toEqual(
      expect.stringContaining("AGY_ACP_FORCE_FILE_STORAGE=1"),
    );
    expect((command as HTMLTextAreaElement).value).toEqual(
      expect.stringContaining(`GEMINI_HOME='${home}/.gemini'`),
    );
    expect((command as HTMLTextAreaElement).value).toEqual(
      expect.stringContaining("'/opt/CLI tools/agy' acp --login"),
    );
  });

  it("adds Google Antigravity on Agent Platform only once its project and location are named", async () => {
    const user = userEvent.setup();
    const onCreateAcpAgent = vi.fn(async () => true);
    wizard({
      onCreateAcpAgent,
      providerTypes: ["antigravity"],
      discoverySnapshot: {
        hostId: "local",
        candidates: [{ driverKind: "antigravity", binaryPath: "/opt/homebrew/bin/agy" }],
        scannedAt: "2026-11-22T00:00:00.000Z",
        scanDurationMs: 1,
        status: "completed",
      },
    } as unknown as Partial<AddProviderWizardProps>);
    await user.click(screen.getByRole("radio", { name: /Antigravity/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("radio", { name: /Personal Google sign-in/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("radio", { name: /Agent Platform/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Enter the Google Cloud project and location.")).toBeVisible();
    expect(screen.getByLabelText("Google Cloud project")).toHaveFocus();
    expect(screen.getByLabelText("Google Cloud project")).toHaveAttribute("aria-invalid", "true");

    await user.type(screen.getByLabelText("Google Cloud project"), "octant-example-1");
    await user.type(screen.getByLabelText("Google Cloud location"), "us-central1");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: /^Add / }));

    expect(onCreateAcpAgent).toHaveBeenCalledTimes(1);
    const [, configuration, credential] = onCreateAcpAgent.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
      { readonly value: string },
    ];
    expect(configuration).toEqual({
      kind: "antigravity-acp",
      binaryPath: "/opt/homebrew/bin/agy",
      authentication: "agent-platform",
      googleCloud: { project: "octant-example-1", location: "us-central1" },
    });
    expect(credential.value).toBe("");
  });
});

function separateGoogleAccount() {
  return decodeProviderInstance({
    id: "80000000-0000-4000-8000-0000000000c1",
    displayName: "Team",
    driverKind: "antigravity",
    isolatedAccountHome: "/Users/test/Application Support/Antigravity/one",
    configuration: {
      kind: "antigravity-acp",
      binaryPath: "/opt/CLI tools/agy",
      authentication: "isolated-google",
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-11-21T09:00:00.000Z",
    updatedAt: "2026-11-21T09:00:00.000Z",
  });
}
