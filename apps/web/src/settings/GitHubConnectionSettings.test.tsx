import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GithubAuthenticationCommand, GithubAuthenticationSnapshot } from "@octant/contracts";
import type { GithubClient } from "@octant/client-runtime/github-client";
import { writeHideAccountIdentities } from "../privacy/hideAccountIdentities";
import { GitHubConnectionSettings } from "./GitHubConnectionSettings";

const readySnapshot: GithubAuthenticationSnapshot = {
  state: "ready",
  account: {
    login: "octocat",
    gitProtocol: "https",
    scopes: ["read:org", "repo"],
  },
  capabilities: [
    { kind: "repository-catalogue", available: true },
    { kind: "issues-read", available: true },
    { kind: "pull-requests-read", available: true },
    {
      kind: "projects-read",
      available: false,
      remediation: "Grant read:project to enable Projects metadata.",
    },
  ],
};

const unauthorizedSnapshot: GithubAuthenticationSnapshot = {
  state: "unauthorized",
  capabilities: [],
  remediation: "Set up GitHub to browse repositories.",
};

interface ClientOverrides {
  readonly authenticationSnapshot?: () => Promise<GithubAuthenticationSnapshot>;
  readonly executeAuthenticationCommand?: (
    command: GithubAuthenticationCommand,
  ) => Promise<GithubAuthenticationSnapshot>;
}

function makeClient(overrides: ClientOverrides = {}): GithubClient {
  return {
    authenticationSnapshot: overrides.authenticationSnapshot ?? (async () => readySnapshot),
    executeAuthenticationCommand:
      overrides.executeAuthenticationCommand ?? (async () => readySnapshot),
    readCatalogue: async () => {
      throw new Error("not used");
    },
    recordRecentRepository: async () => {
      throw new Error("not used");
    },
  };
}

describe("GitHubConnectionSettings", () => {
  afterEach(() => writeHideAccountIdentities(false));

  it("renders the compact account and per-capability state", async () => {
    render(<GitHubConnectionSettings client={makeClient()} />);

    expect(await screen.findByText("octocat")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Repositories")).toBeInTheDocument();
    expect(screen.getByText("Issues")).toBeInTheDocument();
    expect(screen.getByText("Pull requests")).toBeInTheDocument();
    expect(screen.getByText("Projects")).toBeInTheDocument();
    expect(screen.getByText("Grant read:project to enable Projects metadata.")).toBeInTheDocument();
  });

  it("hides the account login until it is revealed, and keeps it out of the page while masked", async () => {
    const user = userEvent.setup();
    writeHideAccountIdentities(true);
    const { container } = render(<GitHubConnectionSettings client={makeClient()} />);
    expect(await screen.findByText("Connected")).toBeVisible();
    expect(screen.queryByText("octocat")).toBeNull();
    expect(container.innerHTML).not.toContain("octocat");
    await user.click(await screen.findByRole("button", { name: "Reveal username" }));
    expect(screen.getByText("octocat")).toBeVisible();
    await user.tab();
    expect(screen.queryByText("octocat")).toBeNull();
  });

  it("shows an honest transport failure and recovers through retry", async () => {
    let failures = 1;
    const authenticationSnapshot = vi.fn(async () => {
      if (failures > 0) {
        failures -= 1;
        throw new Error("GitHub is unavailable.");
      }
      return readySnapshot;
    });
    render(<GitHubConnectionSettings client={makeClient({ authenticationSnapshot })} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("GitHub is unavailable.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("octocat")).toBeInTheDocument();
  });

  it("offers setup when unauthorized and renders the returned device-flow handoff", async () => {
    const executeAuthenticationCommand = vi.fn(async (): Promise<GithubAuthenticationSnapshot> => ({
      ...unauthorizedSnapshot,
      interaction: {
        kind: "device-flow",
        verificationUri: "https://github.com/login/device",
        userCode: "ABCD-1234",
      },
    }));
    render(
      <GitHubConnectionSettings
        client={makeClient({
          authenticationSnapshot: async () => unauthorizedSnapshot,
          executeAuthenticationCommand,
        })}
      />,
    );

    expect(await screen.findByText("Not connected")).toBeInTheDocument();
    expect(screen.getByText("Set up GitHub to browse repositories.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
    const deviceLink = screen.getByRole("link", { name: /github\.com\/login\/device/ });
    expect(deviceLink).toHaveAttribute("href", "https://github.com/login/device");
    expect(executeAuthenticationCommand).toHaveBeenCalledWith({
      kind: "setup",
      confirmation: "confirm-github-setup",
    });
  });

  it.each([
    [
      "unavailable",
      "Octant needs the GitHub CLI, signed in to github.com over HTTPS. Refresh the status under Manage.",
    ],
    ["rate-limited", "GitHub asks Octant to wait. Refresh the status later under Manage."],
    ["external-token", "Start Octant without a GitHub token in its environment to connect."],
  ] as const)(
    "says what brings GitHub back while it is %s, with no Connect to press",
    async (state, line) => {
      render(
        <GitHubConnectionSettings
          client={makeClient({ authenticationSnapshot: async () => ({ state, capabilities: [] }) })}
        />,
      );

      expect(await screen.findByText(line)).toBeInTheDocument();
      expect(screen.queryByText(/^Connect to read/)).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
    },
  );

  it("requests the read:project scope through the exact refresh command", async () => {
    const executeAuthenticationCommand = vi.fn(async () => readySnapshot);
    render(<GitHubConnectionSettings client={makeClient({ executeAuthenticationCommand })} />);

    await screen.findByText("octocat");

    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));
    fireEvent.click(screen.getByRole("button", { name: "Enable Projects metadata" }));

    await waitFor(() =>
      expect(executeAuthenticationCommand).toHaveBeenCalledWith({
        kind: "refresh",
        confirmation: "confirm-github-refresh",
        scopes: ["read:project"],
      }),
    );
  });

  it("requires a second explicit confirmation before the local logout command", async () => {
    const user = userEvent.setup();
    const executeAuthenticationCommand = vi.fn(async () => unauthorizedSnapshot);
    render(<GitHubConnectionSettings client={makeClient({ executeAuthenticationCommand })} />);

    await screen.findByText("octocat");

    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));
    const opener = screen.getByRole("button", { name: "Log out on this computer" });
    await user.click(opener);
    expect(screen.getByRole("dialog", { name: "Log out of GitHub?" })).toBeInTheDocument();
    // The dialog moves focus to Cancel on the frame after it opens.
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();

    await user.click(opener);
    await user.click(screen.getByRole("button", { name: "Confirm local logout" }));
    await waitFor(() =>
      expect(executeAuthenticationCommand).toHaveBeenCalledWith({
        kind: "logout",
        confirmation: "confirm-github-local-logout",
      }),
    );
    expect(await screen.findByText("Not connected")).toBeInTheDocument();
  });

  it("keeps GitHub-side revocation guidance distinct from local logout", async () => {
    render(<GitHubConnectionSettings client={makeClient()} />);
    await screen.findByText("octocat");
    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));

    expect(screen.getByText(/does not revoke Octant's GitHub authorization/)).toBeInTheDocument();
    const revokeLink = screen.getByRole("link", { name: /GitHub application settings/ });
    expect(revokeLink).toHaveAttribute("href", "https://github.com/settings/applications");
  });

  it("keeps diagnostics in a fold until it is opened", async () => {
    const user = userEvent.setup();
    render(<GitHubConnectionSettings client={makeClient()} />);
    await screen.findByText("octocat");
    await user.click(screen.getByRole("button", { name: "Manage GitHub" }));

    expect(screen.getByText("read:org")).not.toBeVisible();
    await user.click(screen.getByText("Diagnostics", { selector: ".setfold__title" }));
    expect(screen.getByText("read:org")).toBeVisible();
    expect(screen.getByText("repo")).toBeVisible();
    expect(screen.getByText("https")).toBeVisible();
  });

  it("opens Manage as rows of the account's own card, with Log out last in a group of its own", async () => {
    const user = userEvent.setup();
    const { container } = render(<GitHubConnectionSettings client={makeClient()} />);
    await screen.findByText("octocat");
    const card = container.querySelector<HTMLElement>("#settings-github");
    expect(screen.queryByRole("button", { name: "Refresh status" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Manage GitHub" }));

    // No section head inside the card: only the service's own name heads it.
    expect(card?.querySelectorAll("h2")).toHaveLength(1);
    const groups = card?.querySelectorAll(":scope > .setgroup") ?? [];
    expect(groups).toHaveLength(2);
    const [account, destructive] = [...groups];
    // What Octant can read opens by itself while a read is unavailable, and says why.
    expect(account).toHaveTextContent("What Octant can read");
    expect(account).toHaveTextContent("3 of 4 available");
    expect(screen.getByText("Grant read:project to enable Projects metadata.")).toBeVisible();
    expect(account).toContainElement(screen.getByRole("button", { name: "Refresh status" }));
    expect(account).toContainElement(
      screen.getByRole("button", { name: "Enable Projects metadata" }),
    );
    expect(account).toHaveTextContent("Diagnostics");
    expect(destructive).toContainElement(
      screen.getByRole("button", { name: "Log out on this computer" }),
    );
    expect(destructive).toContainElement(
      screen.getByRole("link", { name: /GitHub application settings/ }),
    );
  });

  it("offers confirmed removal so an insecure credential can be set up again", async () => {
    const executeAuthenticationCommand = vi.fn(async () => unauthorizedSnapshot);
    render(
      <GitHubConnectionSettings
        client={makeClient({
          authenticationSnapshot: async () => ({
            state: "insecure-storage",
            capabilities: [],
            remediation: "Configure an operating-system credential store, then reauthenticate.",
          }),
          executeAuthenticationCommand,
        })}
      />,
    );

    expect(await screen.findByText("Blocked: insecure credential storage")).toBeInTheDocument();
    expect(
      screen.getByText("Configure an operating-system credential store, then reauthenticate."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Move credential to secure storage" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove insecure credential" }));
    expect(executeAuthenticationCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm credential removal" }));

    await waitFor(() =>
      expect(executeAuthenticationCommand).toHaveBeenCalledWith({
        kind: "logout",
        confirmation: "confirm-github-local-logout",
      }),
    );
    expect(await screen.findByRole("button", { name: "Connect" })).toBeInTheDocument();
  });

  it("reports a refused command without losing the current snapshot", async () => {
    const executeAuthenticationCommand = vi.fn(async () => {
      throw new Error("GitHub request is unauthorized.");
    });
    render(<GitHubConnectionSettings client={makeClient({ executeAuthenticationCommand })} />);
    await screen.findByText("octocat");
    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));

    fireEvent.click(screen.getByRole("button", { name: "Enable Projects metadata" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("GitHub request is unauthorized.");
    expect(screen.getByText("octocat")).toBeInTheDocument();
  });

  it("completes a load, refresh, scope, and logout walkthrough with zero console errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<GitHubConnectionSettings client={makeClient()} />);
      await screen.findByText("octocat");
      fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));

      fireEvent.click(screen.getByRole("button", { name: "Refresh status" }));
      await screen.findByText("octocat");
      fireEvent.click(screen.getByRole("button", { name: "Enable Projects metadata" }));
      await screen.findByText("octocat");
      fireEvent.click(screen.getByRole("button", { name: "Log out on this computer" }));
      fireEvent.click(screen.getByRole("button", { name: "Confirm local logout" }));
      await screen.findByText("octocat");

      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("keeps every control keyboard-reachable and traversable in order", async () => {
    const user = userEvent.setup();
    render(<GitHubConnectionSettings client={makeClient()} />);
    await screen.findByText("octocat");
    fireEvent.click(screen.getByRole("button", { name: "Manage GitHub" }));

    const refresh = screen.getByRole("button", { name: "Refresh status" });
    refresh.focus();
    expect(refresh).toHaveFocus();
    await user.tab();
    const enable = screen.getByRole("button", { name: "Enable Projects metadata" });
    expect(enable).toHaveFocus();
    // Both disclosure summaries are keyboard stops before the destructive action.
    const diagnostics = screen.getByText("Diagnostics", { selector: ".setfold__title" });
    await user.tab();
    expect(diagnostics.closest("summary")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: /GitHub application settings/ })).toHaveFocus();
    await user.tab();
    expect(screen.getByLabelText("More about Log out")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Log out on this computer" })).toHaveFocus();

    await user.click(diagnostics);
    expect(screen.getByText("read:org")).toBeVisible();
  });

  // Zoom / contrast / motion coverage is documented through the owned
  // stylesheets because jsdom does not apply media queries: the shared fact
  // rows collapse to one column in narrow layouts, as do the Settings rows
  // the capabilities and profiles are, values wrap for 200% zoom reflow, and
  // the section declares no animation so reduced motion holds by construction.
  it("keeps the section readable in narrow layouts, at 200% zoom, and under motion settings", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    const rowStyles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8");
    const factStyles = styles.slice(styles.indexOf(".settings-fact-list"));
    const githubStyles = styles.slice(
      styles.indexOf(".github-settings"),
      styles.indexOf(".host-data-map"),
    );

    expect(factStyles).toMatch(
      /@container settings-content \(max-width: 720px\)[\s\S]*?\.settings-fact-list__row\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(factStyles).toContain("overflow-wrap: anywhere");
    expect(rowStyles).toMatch(
      /@container settings-content \(max-width: 560px\) \{(?:[^{}]|\{[^{}]*\})*?\.setrow \{\s*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(githubStyles).not.toContain("animation");
  });
});
