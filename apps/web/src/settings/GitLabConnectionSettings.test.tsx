import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type {
  GitlabConnectionSnapshot,
  GitlabHostConnection,
} from "@octant/contracts/gitlab-connection";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { GitLabConnectionSettings } from "./GitLabConnectionSettings";
import GitLabSettingsSectionModule from "./GitLabSettingsSectionModule";

const CONNECTED: Extract<GitlabHostConnection, { state: "connected" }> = {
  state: "connected",
  host: decodeForgeHost("gitlab.com"),
  login: "ada",
  gitlabVersion: "19.6",
  tokenKind: "oauth2",
  encrypted: true,
  line: "Signed in to gitlab.com as @ada",
};

const SIGNED_OUT: Extract<GitlabHostConnection, { state: "signed-out" }> = {
  state: "signed-out",
  host: decodeForgeHost("gitlab.example.org"),
  reason: "no-login",
  line: "Not signed in to gitlab.example.org.",
  signInCommand: "glab auth login --hostname gitlab.example.org",
};

function snapshot(
  hosts: ReadonlyArray<GitlabHostConnection>,
  glab: GitlabConnectionSnapshot["glab"] = { status: "installed", version: "1.140.0" },
): GitlabConnectionSnapshot {
  return { glab, minimumGlabVersion: "1.130.0", gitlabVersionFloor: "19.4", hosts };
}

function makeClient(
  first: GitlabConnectionSnapshot,
  again: GitlabConnectionSnapshot = first,
): GitlabClient {
  return { connection: async () => first, checkAgain: async () => again };
}

describe("GitLabConnectionSettings", () => {
  it("masks GitLab details even behind Manage and copies the original command for each address", async () => {
    const user = userEvent.setup();
    const host = decodeForgeHost("forge.outpost:8443");
    const command = `glab auth login --hostname ${host}`;
    const signedOut = {
      ...SIGNED_OUT,
      host,
      line: `Not signed in to ${host}.`,
      signInCommand: command,
    };
    const data = snapshot([
      { ...CONNECTED, encrypted: false },
      signedOut,
      SIGNED_OUT,
      {
        state: "unconnected",
        host: decodeForgeHost("edge.outpost"),
        reason: "different-api-host",
        line: "glab sends edge.outpost's API calls to relay.outpost.",
      },
    ]);
    const before = JSON.stringify(data);
    const client = {
      connection: vi.fn(async () => data),
      checkAgain: vi.fn(async () => snapshot([SIGNED_OUT, signedOut])),
    };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <GitLabSettingsSectionModule gitlabClient={client} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(pane(false));
    expect(await screen.findByText(CONNECTED.line)).not.toBeVisible();
    expect(screen.getByLabelText(`Copy ${command}`)).not.toBeVisible();
    mounted.rerender(pane(true));
    const privateDetails = /gitlab\.com|\bada\b|outpost|8443|gitlab\.example\.org|--hostname/i;
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    await user.click(screen.getByRole("button", { name: "Manage GitLab" }));
    expect(screen.getByText("Connected")).toBeVisible();
    expect(screen.getByText("Not encrypted")).toBeVisible();
    expect(screen.getByText("GitLab 19.6 · OAuth login")).toBeVisible();
    expect(screen.getByText("1.140.0")).toBeVisible();
    expect(screen.getByText("GitLab 19.4 or later")).toBeVisible();
    expect(screen.getByText("Not connected")).toBeVisible();
    expect(screen.getByText("Server 2")).toBeVisible();
    expect(screen.getAllByRole("code").map((code) => code.textContent)).toEqual(["••••", "••••"]);
    const copy = (server: number) =>
      screen.getByRole("button", { name: `Copy GitLab sign-in command for Server ${server}` });
    await user.click(copy(2));
    expect(await navigator.clipboard.readText()).toBe(command);
    expect(copy(2)).toHaveTextContent("Copied");
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    mounted.rerender(pane(false));
    expect(screen.getByText(CONNECTED.line)).toBeVisible();
    expect(screen.getByText(signedOut.line)).toBeVisible();
    expect(screen.getByText(command)).toBeVisible();
    expect(screen.getByRole("button", { name: `Copy ${command}` })).toHaveTextContent("Copied");
    expect(JSON.stringify(data)).toBe(before);
    expect(client.connection).toHaveBeenCalledTimes(1);
    expect(client.checkAgain).not.toHaveBeenCalled();

    mounted.rerender(pane(true));
    await user.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(screen.queryByText("Connected")).toBeNull());
    await user.click(copy(3));
    expect(await navigator.clipboard.readText()).toBe(SIGNED_OUT.signInCommand);
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
  });

  it("keeps error details out of masked alerts and retries with the same client", async () => {
    const message = "Failed to read forge.outpost for @operator from /Users/example-user/config.";
    const client: GitlabClient = {
      connection: vi
        .fn<GitlabClient["connection"]>()
        .mockRejectedValueOnce(new Error(message))
        .mockResolvedValueOnce(snapshot([CONNECTED])),
      checkAgain: vi.fn(),
    };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <GitLabConnectionSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(pane(true));
    expect(await screen.findByRole("alert")).toHaveTextContent("GitLab status is unavailable.");
    expect(mounted.container.innerHTML).not.toMatch(/outpost|operator|example-user/);
    mounted.rerender(pane(false));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    mounted.rerender(pane(true));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Connected")).toBeVisible();
    expect(mounted.container.innerHTML).not.toMatch(/gitlab\.com|\bada\b/);
    expect(client.connection).toHaveBeenCalledTimes(2);
  });

  it("shows a connected host with its login, GitLab version and token kind", async () => {
    render(<GitLabConnectionSettings client={makeClient(snapshot([CONNECTED]))} />);
    expect(await screen.findByText("Signed in to gitlab.com as @ada")).toBeInTheDocument();
    expect(screen.getByText("1.140.0")).toBeInTheDocument();
    expect(screen.getByText(/GitLab 19\.6 · OAuth login/)).toBeInTheDocument();
    expect(screen.queryByText("Not encrypted")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sign in|log out/i })).not.toBeInTheDocument();
  });

  it("marks a login that reaches the host over plain http as not encrypted", async () => {
    render(
      <GitLabConnectionSettings
        client={makeClient(snapshot([{ ...CONNECTED, encrypted: false }]))}
      />,
    );
    expect(await screen.findByText("Not encrypted")).toBeInTheDocument();
  });

  it("shows a signed-out host with the command to copy", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<GitLabConnectionSettings client={makeClient(snapshot([SIGNED_OUT]))} />);
    expect(await screen.findByText(SIGNED_OUT.line)).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Copy glab auth login --hostname gitlab.example.org" }),
    );
    expect(writeText).toHaveBeenCalledWith("glab auth login --hostname gitlab.example.org");
  });

  it("a glab login that cannot read the GitLab API shows signed out and names the token it needs", async () => {
    const line =
      "The glab login on gitlab.com cannot read the GitLab API; it needs a token with read_api, or a fine-grained token with User, Metadata and Project read.";
    render(
      <GitLabConnectionSettings
        client={makeClient(
          snapshot([
            {
              state: "signed-out",
              host: decodeForgeHost("gitlab.com"),
              reason: "insufficient-scope",
              line,
              signInCommand: "glab auth login --hostname gitlab.com",
            },
          ]),
        )}
      />,
    );
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.getByText("Signed out")).toBeInTheDocument();
    expect(screen.getByText("glab auth login --hostname gitlab.com")).toBeInTheDocument();
  });

  it("shows an unconnected host with the reason and no command", async () => {
    const line = "glab holds a CI job token for gitlab.com, which cannot act for a person.";
    render(
      <GitLabConnectionSettings
        client={makeClient(
          snapshot([
            {
              state: "unconnected",
              host: decodeForgeHost("gitlab.com"),
              reason: "job-token",
              line,
            },
          ]),
        )}
      />,
    );
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Copy/ })).not.toBeInTheDocument();
  });

  it("shows a GitLab that is older than the floor", async () => {
    const line = "gitlab.example.org runs GitLab 19.1. Octant needs 19.4 or later.";
    render(
      <GitLabConnectionSettings
        client={makeClient(
          snapshot([
            {
              state: "too-old",
              host: decodeForgeHost("gitlab.example.org"),
              gitlabVersion: "19.1",
              line,
            },
          ]),
        )}
      />,
    );
    expect(await screen.findByText(line)).toBeInTheDocument();
  });

  it("tells the person to install glab when it is missing or too old", async () => {
    const missingLine = "Install glab 1.130 or later to sign in to gitlab.com.";
    const { unmount } = render(
      <GitLabConnectionSettings
        client={makeClient(
          snapshot(
            [
              {
                state: "signed-out",
                host: decodeForgeHost("gitlab.com"),
                reason: "glab-missing",
                line: missingLine,
              },
            ],
            { status: "missing" },
          ),
        )}
      />,
    );
    expect(await screen.findByText(missingLine)).toBeInTheDocument();
    expect(screen.getByText("Not installed")).toBeInTheDocument();
    unmount();
    render(
      <GitLabConnectionSettings
        client={makeClient(snapshot([], { status: "too-old", version: "1.120.0" }))}
      />,
    );
    expect(await screen.findByText("1.120.0, too old")).toBeInTheDocument();
    expect(screen.getByText("None of your Projects uses GitLab yet.")).toBeInTheDocument();
  });

  it("reads again from the host when Check again is pressed", async () => {
    render(
      <GitLabConnectionSettings
        client={makeClient(snapshot([SIGNED_OUT]), snapshot([CONNECTED]))}
      />,
    );
    await screen.findByText(SIGNED_OUT.line);
    await userEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() =>
      expect(screen.getByText("Signed in to gitlab.com as @ada")).toBeInTheDocument(),
    );
    expect(screen.queryByText(SIGNED_OUT.line)).not.toBeInTheDocument();
  });

  it("reports a host that does not answer, with a way to retry", async () => {
    const client: GitlabClient = {
      connection: vi
        .fn<GitlabClient["connection"]>()
        .mockRejectedValueOnce(new Error("GitLab is unavailable."))
        .mockResolvedValueOnce(snapshot([CONNECTED])),
      checkAgain: async () => snapshot([CONNECTED]),
    };
    render(<GitLabConnectionSettings client={client} />);
    expect(await screen.findByText("GitLab is unavailable.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Signed in to gitlab.com as @ada")).toBeInTheDocument();
  });
});

describe("GitLabSettingsSectionModule", () => {
  it.each([
    [
      "glab missing",
      snapshot([], { status: "missing" }),
      "Not connected",
      /Install glab, GitLab's own command line tool, version 1\.130 or later/,
    ],
    [
      "glab too old",
      snapshot([], { status: "too-old", version: "1.100.0" }),
      "Not connected",
      /Update glab, .+, from 1\.100\.0 to 1\.130 or later/,
    ],
    [
      "a signed-out address",
      snapshot([CONNECTED, SIGNED_OUT]),
      "Needs attention",
      /stays with glab/,
    ],
  ])("says the state on the closed card with %s", async (_name, answer, state, detail) => {
    render(<GitLabSettingsSectionModule gitlabClient={makeClient(answer)} />);
    const card = document.getElementById("settings-gitlab-card") as HTMLElement;
    const head = card.querySelector(".integration-card__head") as HTMLElement;
    expect(await within(head).findByText(state)).toBeVisible();
    expect(within(head).getByText(detail)).toBeVisible();
    expect(within(head).queryByText(/^Uses the login in glab/) === null).toBe(
      answer.glab.status !== "installed",
    );
  });

  it("a paired device, which gets no GitLab client, sees a note pointing to the computer that runs Octant", () => {
    render(<GitLabSettingsSectionModule />);
    expect(
      screen.getByText(/GitLab sign-in is read on the computer running Octant/),
    ).toBeInTheDocument();
    // A note, not a failure: nothing to retry from here.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
