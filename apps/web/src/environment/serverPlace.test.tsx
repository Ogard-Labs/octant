import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { decodeProjectId, decodeThreadId, type CodeCheckoutId } from "@octant/contracts";
import { decodeThreadWithFolderGrant } from "@octant/contracts/folder-threads";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ServerCodeProjectsContext } from "../projects/serverProjectEntries";
import { CheckoutEnvironment, type CheckoutEnvironmentProps } from "./CheckoutEnvironment";
import { FolderEnvironment } from "./FolderEnvironment";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000701");
const checkoutId = "10000000-0000-4000-8000-000000000001" as CodeCheckoutId;
const worktreeId = "10000000-0000-4000-8000-000000000002" as CodeCheckoutId;
const bindingRevisionId = "30000000-0000-4000-8000-000000000101" as never;

const project = {
  projectId,
  name: "Service",
  location: "devbox:/home/build/service",
  serverName: "devbox",
  folder: "/home/build/service",
};

/** The window's catalog of server Projects, as the host lists them. */
function OnServers(props: { readonly known?: boolean; readonly children: ReactNode }) {
  const known = props.known !== false;
  return (
    <ServerCodeProjectsContext.Provider
      value={{
        projects: known
          ? [
              {
                ...project,
                codeBinding: { bindingRevisionId, checkoutId, repositoryId: "repo-1" as never },
              },
            ]
          : [],
        folderProjects: known ? [{ ...project, bindingRevisionId }] : [],
        refresh: () => undefined,
      }}
    >
      {props.children}
    </ServerCodeProjectsContext.Provider>
  );
}

const checkoutTab = {
  kind: "thread",
  id: "30000000-0000-4000-8000-00000000000b",
  threadId,
  mode: "code",
  title: "Add a health check",
} as unknown as CheckoutEnvironmentProps["tab"];

function checkoutEnvironment(overrides: Partial<CheckoutEnvironmentProps> = {}) {
  return (
    <CheckoutEnvironment
      checkoutKind="remote-root"
      environmentOpen
      onCreatePullRequest={vi.fn()}
      onOpenGit={vi.fn()}
      serverThread={{ projectId, checkoutId }}
      tab={checkoutTab}
      threadMove={{ hostName: "Studio", isThisComputer: true }}
      {...overrides}
    >
      <div />
    </CheckoutEnvironment>
  );
}

const rowsOf = (part: string) =>
  within(screen.getByRole("group", { name: part }))
    .getAllByText(/./, { selector: ".environment-row__title, .environment-group__title" })
    .map((title) => title.textContent);

describe("Environment of a thread on a server", () => {
  it("names the server and its folder, with Git there, instead of this computer and an unreadable checkout", async () => {
    const user = userEvent.setup();
    const onOpenGit = vi.fn();
    const onCreatePullRequest = vi.fn();
    render(<OnServers>{checkoutEnvironment({ onCreatePullRequest, onOpenGit })}</OnServers>);
    await screen.findByRole("region", { name: "Environment details" });
    expect(rowsOf("Computer")).toEqual(["devbox"]);
    expect(screen.getByTitle("devbox, a server")).toBeVisible();
    expect(screen.getByRole("button", { name: "Copy path" })).toBeVisible();
    // The folder's row says where on the server, under the Project's name.
    expect(rowsOf("Folder and Git")).toEqual([
      "Service/home/build/service",
      "Git on the server",
      "Create pull request",
    ]);
    expect(screen.queryByText("Studio")).toBeNull();
    expect(screen.queryByText("Repository unavailable")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Git on the server" }));
    expect(onOpenGit).toHaveBeenCalledOnce();
    await user.click(screen.getByRole("button", { name: "Create pull request" }));
    expect(onCreatePullRequest).toHaveBeenCalledOnce();
  });

  it("claims no folder for a worktree the thread made of its own there", async () => {
    render(
      <OnServers>
        {checkoutEnvironment({ serverThread: { projectId, checkoutId: worktreeId } })}
      </OnServers>,
    );
    await screen.findByRole("region", { name: "Environment details" });
    expect(screen.getByText("Worktree")).toBeVisible();
    expect(screen.queryByText("/home/build/service")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy path" })).toBeNull();
  });

  it("still says it is a server before the catalog has been read", async () => {
    render(<OnServers known={false}>{checkoutEnvironment()}</OnServers>);
    await screen.findByRole("region", { name: "Environment details" });
    expect(rowsOf("Computer")).toEqual(["Server"]);
    expect(rowsOf("Folder and Git")).toEqual([
      "Add a health check",
      "Git on the server",
      "Create pull request",
    ]);
  });

  it("names the folder a Work thread uses on its server", async () => {
    const thread = decodeThreadWithFolderGrant({
      id: threadId,
      projectId,
      title: "Research brief",
      lifecycle: "active",
      providerInstanceId: "00000000-0000-4000-8000-000000000902",
      modelId: "gpt-4",
      bindingRevisionId,
      workingDirectory: "notes",
      version: 1,
      createdAt: "2026-07-16T08:00:00.000Z",
      updatedAt: "2026-07-16T08:00:00.000Z",
    });
    render(
      <OnServers>
        <FolderEnvironment
          environmentOpen
          initialThread={thread}
          projects={[]}
          tab={{ ...checkoutTab, mode: "work" } as never}
          threadClient={{} as FolderThreadClient}
          threadMove={{ hostName: "Studio", isThisComputer: true }}
        >
          <div />
        </FolderEnvironment>
      </OnServers>,
    );
    await screen.findByRole("region", { name: "Environment details" });
    expect(rowsOf("Computer")).toEqual(["devbox"]);
    expect(rowsOf("Folder")).toEqual(["Service/home/build/service/notes"]);
    expect(screen.queryByText("No folder Project")).toBeNull();
  });
});
