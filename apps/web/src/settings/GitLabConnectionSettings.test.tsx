import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type {
  GitlabConnectionSnapshot,
  GitlabHostConnection,
} from "@octant/contracts/gitlab-connection";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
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

const SIGNED_OUT: GitlabHostConnection = {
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
  it("shows a connected host with its login, GitLab version and token kind", async () => {
    render(<GitLabConnectionSettings client={makeClient(snapshot([CONNECTED]))} />);
    expect(await screen.findByText("Signed in to gitlab.com as @ada")).toBeInTheDocument();
    expect(screen.getByText("glab 1.140.0")).toBeInTheDocument();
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
    expect(
      screen.getByText("glab is not installed. Install glab 1.130 or later."),
    ).toBeInTheDocument();
    unmount();
    render(
      <GitLabConnectionSettings
        client={makeClient(snapshot([], { status: "too-old", version: "1.120.0" }))}
      />,
    );
    expect(
      await screen.findByText("glab 1.120.0 is too old. Install glab 1.130 or later."),
    ).toBeInTheDocument();
    expect(screen.getByText("No Project's remote names a GitLab address.")).toBeInTheDocument();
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
  it("a paired device, which gets no GitLab client, sees a note pointing to the computer that runs Octant", () => {
    render(<GitLabSettingsSectionModule />);
    expect(
      screen.getByText(/GitLab sign-in is read on the computer that runs Octant/),
    ).toBeInTheDocument();
    // A note, not a failure: nothing to retry from here.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
