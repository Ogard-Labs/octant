import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeProjectSummary } from "@octant/contracts";
import type {
  IntegrationAccountsSnapshot,
  IntegrationAuthenticationCommand,
  IntegrationAuthenticationSnapshot,
} from "@octant/contracts/integration";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { LinearConnectionSettings } from "./LinearConnectionSettings";

const readySnapshot: IntegrationAuthenticationSnapshot = {
  state: "ready",
  account: { login: "ogard-labs", source: "oauth", scopes: ["read"] },
  capabilities: [],
};

const unauthorizedSnapshot: IntegrationAuthenticationSnapshot = {
  state: "unauthorized",
  capabilities: [],
  remediation: "Connect Linear to authorize this host.",
};

const reconnectSnapshot: IntegrationAuthenticationSnapshot = {
  state: "unauthorized",
  capabilities: [],
  remediation: "The Linear authorization expired. Reconnect to continue.",
};

function makeClient(
  overrides: {
    readonly authenticationSnapshot?: () => Promise<IntegrationAuthenticationSnapshot>;
    readonly executeAuthenticationCommand?: (
      command: IntegrationAuthenticationCommand,
    ) => Promise<IntegrationAuthenticationSnapshot>;
  } = {},
): IntegrationClient {
  return {
    authenticationSnapshot: overrides.authenticationSnapshot ?? (async () => readySnapshot),
    executeAuthenticationCommand:
      overrides.executeAuthenticationCommand ?? (async () => readySnapshot),
    executeOperation: async () => ({ kind: "refused", reason: "Not used." }),
    listIssues: async () => ({ rows: [], hasNextPage: false }),
    getIssue: async () => {
      throw new Error("Not used.");
    },
    listIssueFilters: async () => ({ teams: [], states: [], assignees: [], projects: [] }),
    storePersonalCredential: async () => {},
    deletePersonalCredential: async () => {},
  };
}

/** The account's settings wait behind the card's Manage. */
async function openLinear() {
  const manage = await screen.findByRole("button", { name: "Manage Linear" });
  if (manage.getAttribute("aria-expanded") !== "true") fireEvent.click(manage);
}

describe("LinearConnectionSettings", () => {
  afterEach(() => writeHideAccountIdentities(false));

  it("keeps the original account details out of a masked Settings view", async () => {
    const client = makeClient({
      authenticationSnapshot: async () => ({
        ...readySnapshot,
        account: {
          login: "plain-login",
          displayName: "Plain name",
          source: "oauth",
          scopes: ["read"],
        },
      }),
    });
    const preview = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <LinearConnectionSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(preview(false));
    await screen.findByText("plain-login");
    await openLinear();
    mounted.rerender(preview(true));
    expect(mounted.container.innerHTML).not.toMatch(/plain-login|Plain name/);
    expect(mounted.container).toHaveTextContent("••••");
    mounted.rerender(preview(false));
    expect(screen.getByText("Plain name")).toBeVisible();
  });

  it("keeps fields and their draft mounted while refreshing connection status", async () => {
    const pending = Promise.withResolvers<IntegrationAuthenticationSnapshot>();
    const authenticationSnapshot = vi
      .fn()
      .mockResolvedValueOnce(readySnapshot)
      .mockReturnValueOnce(pending.promise);
    render(<LinearConnectionSettings client={makeClient({ authenticationSnapshot })} />);
    await screen.findByText("ogard-labs");
    await openLinear();
    fireEvent.click(screen.getByRole("button", { name: "Personal API key" }));
    const input = screen.getByLabelText("Personal API key");
    fireEvent.change(input, { target: { value: "unsaved-local-draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
    expect(screen.getByLabelText("Personal API key")).toBe(input);
    expect(input).toHaveValue("unsaved-local-draft");
    expect(screen.getByRole("button", { name: "Refresh status" })).toBeDisabled();
    await act(async () => pending.reject(new Error("Status refresh failed")));
    expect(screen.getByLabelText("Personal API key")).toBe(input);
    expect(await screen.findByText("Status refresh failed")).toBeVisible();
  });

  it("renders the connected workspace identity without token material", async () => {
    render(<LinearConnectionSettings client={makeClient()} />);
    expect(await screen.findByText("ogard-labs")).toBeInTheDocument();
    await openLinear();
    // Once on the service's own row, once in what Manage opens.
    expect(screen.getAllByText("Connected")).toHaveLength(2);
    expect(screen.getByText("oauth")).toBeInTheDocument();
    expect(screen.queryByText(/access_token|refresh_token|lin_api_/i)).not.toBeInTheDocument();
  });

  it("hides the workspace login until it is revealed, and keeps it out of the page while masked", async () => {
    const user = userEvent.setup();
    writeHideAccountIdentities(true);
    const { container } = render(<LinearConnectionSettings client={makeClient()} />);
    await openLinear();
    expect(await screen.findAllByText("Connected")).toHaveLength(2);
    expect(screen.queryByText("ogard-labs")).toBeNull();
    expect(container.innerHTML).not.toContain("ogard-labs");
    await user.click(await screen.findByRole("button", { name: "Reveal account" }));
    expect(screen.getByText("ogard-labs")).toBeVisible();
    await user.tab();
    expect(screen.queryByText("ogard-labs")).toBeNull();
  });

  it("offers Connect when unauthorized", async () => {
    render(
      <LinearConnectionSettings
        client={makeClient({ authenticationSnapshot: async () => unauthorizedSnapshot })}
      />,
    );
    expect(await screen.findByRole("button", { name: "Connect" })).toBeEnabled();
    await openLinear();
  });

  it("surfaces Reconnect after an expired grant and does not show Connect as a loop", async () => {
    render(
      <LinearConnectionSettings
        client={makeClient({ authenticationSnapshot: async () => reconnectSnapshot })}
      />,
    );
    expect(await screen.findByRole("button", { name: "Reconnect" })).toBeEnabled();
    await openLinear();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
  });

  it("opens the authorization URL returned by setup", async () => {
    const executeAuthenticationCommand = vi.fn(async () => ({
      ...unauthorizedSnapshot,
      interaction: {
        kind: "authorization-redirect" as const,
        authorizationUri: "https://linear.app/oauth/authorize?client_id=public",
      },
    }));
    render(
      <LinearConnectionSettings
        client={makeClient({
          authenticationSnapshot: async () => unauthorizedSnapshot,
          executeAuthenticationCommand,
        })}
      />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Connect" }));
    await openLinear();
    expect(await screen.findByRole("link", { name: "Approve access" })).toHaveAttribute(
      "href",
      "https://linear.app/oauth/authorize?client_id=public",
    );
  });

  it("disconnects after confirmation", async () => {
    const user = userEvent.setup();
    const executeAuthenticationCommand = vi.fn(async () => unauthorizedSnapshot);
    render(
      <LinearConnectionSettings
        client={makeClient({
          executeAuthenticationCommand,
        })}
      />,
    );
    await openLinear();
    const opener = await screen.findByRole("button", { name: "Disconnect" });
    await user.click(opener);
    expect(screen.getByRole("dialog", { name: "Disconnect Linear?" })).toBeInTheDocument();
    // The dialog moves focus to Cancel on the frame after it opens.
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();
    await user.click(opener);
    await user.click(screen.getByTestId("octant-dialog-backdrop"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();
    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Disconnect Linear" }));
    expect(executeAuthenticationCommand).toHaveBeenCalledWith({ kind: "logout" });
  });

  it("keeps the personal API key behind an advanced disclosure", async () => {
    render(<LinearConnectionSettings client={makeClient()} />);
    await screen.findByText("ogard-labs");
    await openLinear();
    expect(screen.queryByLabelText("Personal API key")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Personal API key" }));
    expect(screen.getByLabelText("Personal API key")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Create one" })).toHaveAttribute(
      "href",
      "https://linear.app/settings/account/security",
    );
  });

  it("drops a typed key when its disclosure is folded away", async () => {
    render(<LinearConnectionSettings client={makeClient()} />);
    await screen.findByText("ogard-labs");
    await openLinear();
    const disclosure = screen.getByRole("button", { name: "Personal API key" });
    fireEvent.click(disclosure);
    fireEvent.change(screen.getByLabelText("Personal API key"), { target: { value: "lin_api_1" } });
    fireEvent.click(disclosure);
    fireEvent.click(disclosure);
    expect(screen.getByLabelText("Personal API key")).toHaveValue("");
  });

  it("shows connected user, linked project count, stored-key hint, and project mapping controls", async () => {
    const onProjectLinearTargetChange = vi.fn(async () => true);
    const snapshot: IntegrationAuthenticationSnapshot = {
      state: "ready",
      account: {
        login: "ogard-labs",
        displayName: "Henrik",
        workspace: "Ogard Labs",
        source: "personal-api-key",
        scopes: ["read"],
      },
      capabilities: [{ operationId: "list-issues", available: true }],
      personalCredentialStored: true,
    };
    const client: IntegrationClient = {
      ...makeClient({ authenticationSnapshot: async () => snapshot }),
      listIssueFilters: async () => ({
        teams: [{ id: "team-oct", label: "Octant (OCT)", key: "OCT", name: "Octant" }],
        states: [],
        assignees: [],
        projects: [{ id: "proj-1", label: "Preview 1" }],
      }),
    };
    const projects = [
      decodeProjectSummary({
        id: "11111111-1111-4111-8111-111111111111",
        name: "octant",
        type: "code",
        lifecycle: "active",
        pinned: false,
        rank: "1/1",
        version: 1,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
        binding: { canonicalRoot: "/tmp/octant" },
        bindingRevisionId: "22222222-2222-4222-8222-222222222222",
        codeAccessPersistence: "current-session",
        linearTarget: { teamId: "team-oct", teamKey: "OCT", teamName: "Octant" },
      }),
    ];

    render(
      <LinearConnectionSettings
        client={client}
        onProjectLinearTargetChange={onProjectLinearTargetChange}
        projects={projects}
      />,
    );
    expect(await screen.findByText("Henrik")).toBeInTheDocument();
    await openLinear();
    expect(screen.getByText("1 project linked")).toBeInTheDocument();
    // The team options load after the account and redraw the mapping row, so a
    // node found before that redraw can be detached by the time it is checked;
    // under CI load this failed on unrelated pull requests.
    await waitFor(() => expect(screen.getByText("octant")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "Personal API key" }));
    expect(screen.getByLabelText("Personal API key")).toHaveAttribute(
      "placeholder",
      "Stored secret, enter a new key to replace",
    );
  });

  it("reloads Linear team options after a ready-to-ready personal API key replacement", async () => {
    let workspace = "workspace-a";
    const listIssueFilters = vi.fn(async () => ({
      teams:
        workspace === "workspace-a"
          ? [{ id: "team-a", label: "Alpha (ALP)", key: "ALP", name: "Alpha" }]
          : [{ id: "team-b", label: "Beta (BET)", key: "BET", name: "Beta" }],
      states: [],
      assignees: [],
      projects: [],
    }));
    const client: IntegrationClient = {
      ...makeClient({
        authenticationSnapshot: async () => ({
          state: "ready",
          account: {
            login: workspace,
            source: "personal-api-key",
            scopes: ["read"],
          },
          capabilities: [{ operationId: "list-issues", available: true }],
          personalCredentialStored: true,
        }),
      }),
      storePersonalCredential: async () => {
        workspace = "workspace-b";
      },
      listIssueFilters,
    };
    const projects = [
      decodeProjectSummary({
        id: "11111111-1111-4111-8111-111111111111",
        name: "octant",
        type: "code",
        lifecycle: "active",
        pinned: false,
        rank: "1/1",
        version: 1,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
        binding: { canonicalRoot: "/tmp/octant" },
        bindingRevisionId: "22222222-2222-4222-8222-222222222222",
        codeAccessPersistence: "current-session",
      }),
    ];

    render(
      <LinearConnectionSettings
        client={client}
        onProjectLinearTargetChange={vi.fn(async () => true)}
        projects={projects}
      />,
    );
    expect(await screen.findByText("workspace-a")).toBeInTheDocument();
    await openLinear();
    // Team options are read after the account shows, not with it.
    await waitFor(() => expect(listIssueFilters).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("button", { name: "Personal API key" }));
    fireEvent.change(screen.getByLabelText("Personal API key"), {
      target: { value: "new-secret-value" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Store key" }));

    expect(await screen.findByText("workspace-b")).toBeInTheDocument();
    await waitFor(() => expect(listIssueFilters).toHaveBeenCalledTimes(2));
  });

  it("lists two Linear accounts, disconnects one while keeping the other, and shows Reconnect only on an expired account", async () => {
    const user = userEvent.setup();
    let currentAccounts: IntegrationAccountsSnapshot = {
      accounts: [
        {
          accountRef: "acct-personal",
          state: "ready",
          account: {
            login: "personal",
            displayName: "Ada Personal",
            workspace: "Personal",
            source: "oauth",
            scopes: ["read", "write"],
          },
          capabilities: [{ operationId: "list-issues", available: true }],
          isLegacy: true,
        },
        {
          accountRef: "acct-company",
          state: "unauthorized",
          account: {
            login: "company",
            displayName: "Ada Company",
            workspace: "Company",
            source: "oauth",
            scopes: ["read"],
          },
          capabilities: [],
          remediation: "The Linear authorization expired. Reconnect to continue.",
          reconnectRequired: true,
        },
      ],
      oauthConfigured: true,
      unusedPersonalCredentialStored: true,
    };
    const executeAuthenticationCommand = vi.fn(
      async (command: IntegrationAuthenticationCommand) => {
        if (command.kind === "logout" && command.accountRef !== undefined) {
          currentAccounts = {
            ...currentAccounts,
            accounts: currentAccounts.accounts.filter(
              (entry) => entry.accountRef !== command.accountRef,
            ),
          };
        }
        return unauthorizedSnapshot;
      },
    );
    const adoptLegacyPersonalCredential = vi.fn(async () => {
      currentAccounts = { ...currentAccounts, unusedPersonalCredentialStored: false };
    });
    const client: IntegrationClient = {
      ...makeClient({ executeAuthenticationCommand }),
      accountsSnapshot: vi.fn(async () => currentAccounts),
      adoptLegacyPersonalCredential,
    };

    render(<LinearConnectionSettings client={client} />);
    // The one ready account names the card and heads its list.
    await openLinear();
    expect(screen.getAllByText("Personal")).toHaveLength(2);
    expect(screen.getByText("Company")).toBeVisible();
    expect(screen.getByRole("button", { name: "Connect another account" })).toBeEnabled();
    // Only the expired Company account renders Reconnect.
    expect(screen.getAllByRole("button", { name: "Reconnect" })).toHaveLength(1);
    // Unused legacy personal API key offers Add as account.
    expect(screen.getByText(/stored on this computer, not used/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add as account" }));
    expect(adoptLegacyPersonalCredential).toHaveBeenCalledOnce();

    // Disconnect Company while keeping Personal connected.
    await user.click(screen.getByRole("button", { name: "Disconnect Company" }));
    expect(screen.getByRole("dialog", { name: "Disconnect Company?" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Disconnect account" }));
    expect(executeAuthenticationCommand).toHaveBeenCalledWith({
      kind: "logout",
      accountRef: "acct-company",
    });
    await waitFor(() => expect(screen.queryByText("Company")).not.toBeInTheDocument());
    expect(screen.getAllByText("Personal")[0]).toBeVisible();
  });

  it("shows an account selector for Project mapping when multiple Linear accounts are connected", async () => {
    const onProjectLinearTargetChange = vi.fn(async () => true);
    const multiAccounts: IntegrationAccountsSnapshot = {
      accounts: [
        {
          accountRef: "acct-personal",
          state: "ready",
          account: { login: "personal", workspace: "Personal", source: "oauth", scopes: ["read"] },
          capabilities: [{ operationId: "list-issues", available: true }],
          isLegacy: true,
        },
        {
          accountRef: "acct-company",
          state: "ready",
          account: { login: "company", workspace: "Company", source: "oauth", scopes: ["read"] },
          capabilities: [{ operationId: "list-issues", available: true }],
        },
      ],
      oauthConfigured: true,
    };
    const listIssueFilters = vi.fn(async (accountRef?: string) => ({
      teams:
        accountRef === "acct-company"
          ? [
              {
                id: "team-company-eng",
                label: "Engineering (ENG)",
                key: "ENG",
                name: "Engineering",
              },
            ]
          : [
              {
                id: "team-personal-eng",
                label: "Engineering (ENG)",
                key: "ENG",
                name: "Engineering",
              },
            ],
      states: [],
      assignees: [],
      projects: [],
    }));
    const client: IntegrationClient = {
      ...makeClient(),
      accountsSnapshot: vi.fn(async () => multiAccounts),
      listIssueFilters,
    };
    const projects = [
      decodeProjectSummary({
        id: "11111111-1111-4111-8111-111111111111",
        name: "octant",
        type: "code",
        lifecycle: "active",
        pinned: false,
        rank: "1/1",
        version: 1,
        createdAt: "2026-11-24T00:00:00.000Z",
        updatedAt: "2026-11-24T00:00:00.000Z",
        binding: { canonicalRoot: "/tmp/octant" },
        bindingRevisionId: "22222222-2222-4222-8222-222222222222",
        codeAccessPersistence: "current-session",
        linearTarget: {
          accountRef: "acct-company",
          teamId: "team-company-eng",
          teamKey: "ENG",
          teamName: "Engineering",
        },
      }),
    ];

    render(
      <LinearConnectionSettings
        client={client}
        onProjectLinearTargetChange={onProjectLinearTargetChange}
        projects={projects}
      />,
    );
    await waitFor(() => expect(screen.getByLabelText("octant Linear account")).toBeInTheDocument());
    // Each account's filters load on their own after the selector draws; a
    // slow runner read the second one after the assertion (Nov 2026).
    await waitFor(() => {
      expect(listIssueFilters).toHaveBeenCalledWith("acct-personal");
      expect(listIssueFilters).toHaveBeenCalledWith("acct-company");
    });
  });
});
