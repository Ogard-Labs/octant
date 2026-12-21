import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type {
  GithubCatalogueReadResponse,
  GithubCloneCommand,
  GithubCloneCommandResponse,
  GithubCloneOperation,
  GithubCloneOperationList,
} from "@octant/contracts";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import { GitHubRepositoryOnboardingFlow } from "./GitHubRepositoryOnboarding";

const DIGEST = "a".repeat(64);
// 43 base64url characters whose final character satisfies the branded
// BindingReceiptId wire pattern, so the same value works as a parent-folder
// receipt and as a binding receipt.
const RECEIPT_ID = `${"R".repeat(42)}A`;

const repositoriesPage: GithubCatalogueReadResponse = {
  kind: "repositories",
  page: {
    rows: [
      {
        nodeId: "R_node1",
        owner: "octant",
        name: "repo-1",
        visibility: "private",
        defaultBranch: "development",
        viewerPermission: "admin",
        capabilities: [],
      },
    ],
    sort: "pushed-desc",
    hasNextPage: false,
    freshness: { status: "fresh" },
  },
} as GithubCatalogueReadResponse;

function makeGithubClient(): GithubClient {
  return {
    authenticationSnapshot: async () => {
      throw new Error("not used");
    },
    executeAuthenticationCommand: async () => {
      throw new Error("not used");
    },
    readCatalogue: async (request) =>
      request.kind === "recent-repositories"
        ? ({ kind: "recent-repositories", rows: [] } as never)
        : repositoriesPage,
    recordRecentRepository: async () => ({ kind: "recent-repositories", rows: [] }) as never,
  };
}

function operation(overrides: Partial<GithubCloneOperation> = {}): GithubCloneOperation {
  return {
    requestId: "00000000-0000-4000-8000-000000000001",
    state: "awaiting-confirmation",
    mode: "clone",
    repository: {
      nodeId: "R_node1",
      owner: "octant",
      name: "repo-1",
      visibility: "private",
      defaultBranch: "development",
    },
    destination: {
      inventoryPath: "/home/user/Octant/Repositories",
      destinationPath: "/home/user/Octant/Repositories/github.com/octant/repo-1",
      digest: DIGEST,
    },
    version: 1,
    requestedAt: "2026-08-11T12:00:00.000Z",
    updatedAt: "2026-08-11T12:00:00.000Z",
    ...overrides,
  } as GithubCloneOperation;
}

interface CloneClientOverrides {
  readonly execute?: (command: GithubCloneCommand) => Promise<GithubCloneCommandResponse>;
  readonly listOperations?: () => Promise<GithubCloneOperationList>;
}

function makeCloneClient(overrides: CloneClientOverrides = {}): GithubCloneClient {
  return {
    execute:
      overrides.execute ??
      (async (command) => {
        if (command.kind === "request-clone") {
          return { kind: "operation", operation: operation({ requestId: command.requestId }) };
        }
        if (command.kind === "cancel-clone") {
          return {
            kind: "operation",
            operation: operation({ requestId: command.requestId, state: "cancelled" }),
          };
        }
        if (command.kind === "request-clone-batch") {
          return {
            kind: "batch",
            results: command.items.map((item) => ({
              requestId: item.requestId,
              outcome: { kind: "operation", operation: operation({ requestId: item.requestId }) },
            })),
          };
        }
        if (command.kind === "confirm-clone-batch") {
          return {
            kind: "batch",
            results: command.items.map((item) => ({
              requestId: item.requestId,
              outcome: {
                kind: "operation",
                operation: operation({ requestId: item.requestId, state: "queued", version: 2 }),
              },
            })),
          };
        }
        return {
          kind: "operation",
          operation: operation({
            requestId: command.requestId,
            state: "completed",
            bindingIssued: true,
          }),
          binding: { receiptId: RECEIPT_ID, projectType: "code", expiresAt: 9_999_999_999 },
        };
      }),
    listOperations: overrides.listOperations ?? (async () => ({ operations: [] })),
  };
}

function renderOnboarding(
  overrides: Partial<Parameters<typeof GitHubRepositoryOnboardingFlow>[0]> = {},
) {
  const createProject = vi.fn(async () => "project-1");
  const onProjectCreated = vi.fn();
  const onDone = vi.fn();
  const props = {
    client: makeGithubClient(),
    cloneClient: makeCloneClient(),
    hostName: "This Mac",
    createProject,
    onProjectCreated,
    onDone,
    pollIntervalMs: 20,
    ...overrides,
  };
  const view = render(<GitHubRepositoryOnboardingFlow {...props} />);
  return { createProject, onProjectCreated, onDone, props, ...view };
}

async function selectFirstRepository() {
  fireEvent.click(await screen.findByText("octant/repo-1"));
}

describe("GitHubRepositoryOnboardingFlow", () => {
  it("picks one repository with rows that select one, without checkboxes or Select visible", async () => {
    renderOnboarding();

    expect(await screen.findByText("octant/repo-1")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Select visible/ })).toBeNull();
    expect(screen.getByRole("listbox", { name: "GitHub repositories" })).not.toHaveAttribute(
      "aria-multiselectable",
      "true",
    );
  });

  it("keeps the checkboxes and Select visible for cloning several repositories", async () => {
    renderOnboarding({ initialMode: "bulk" });

    expect(await screen.findByText("octant/repo-1")).toBeInTheDocument();
    expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^Select visible/ })).toBeVisible();
  });

  it("requests the clone on selection and names host, repository, visibility, destination, branch, and approvals", async () => {
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      expect(command).toMatchObject({
        kind: "request-clone",
        nodeId: "R_node1",
        expectedOwner: "octant",
        expectedName: "repo-1",
      });
      return {
        kind: "operation",
        operation: operation({ requestId: (command as { requestId: string }).requestId }),
      } as GithubCloneCommandResponse;
    });
    renderOnboarding({ cloneClient: makeCloneClient({ execute }) });

    await selectFirstRepository();

    expect(await screen.findByText("Confirm managed clone")).toBeInTheDocument();
    expect(screen.getByText("This Mac")).toBeInTheDocument();
    expect(screen.getAllByText("octant/repo-1").length).toBeGreaterThan(0);
    expect(screen.getByText("Private")).toBeInTheDocument();
    expect(
      screen.getByText("/home/user/Octant/Repositories/github.com/octant/repo-1"),
    ).toBeInTheDocument();
    expect(screen.getByText("development")).toBeInTheDocument();
    expect(
      screen.getByText(/network, credential, and managed-repository-create/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Octant will create a managed folder/)).toBeInTheDocument();
  });

  it("confirms with the exact confirmation and digest, shows polled progress, and creates the bound Project", async () => {
    let resolveConfirm!: (value: GithubCloneCommandResponse) => void;
    let liveRequestId = "";
    const commands: GithubCloneCommand[] = [];
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      commands.push(command);
      if (command.kind === "request-clone") {
        liveRequestId = command.requestId;
        return {
          kind: "operation",
          operation: operation({ requestId: command.requestId }),
        } as GithubCloneCommandResponse;
      }
      return new Promise<GithubCloneCommandResponse>((resolve) => {
        resolveConfirm = resolve;
      });
    });
    const listOperations = vi.fn(async () => ({
      operations: [
        {
          operation: operation({ requestId: liveRequestId, state: "cloning", version: 3 }),
          progress: { phase: "cloning", message: "Receiving objects" },
        },
      ],
    })) as never;
    const { createProject, onProjectCreated } = renderOnboarding({
      cloneClient: makeCloneClient({ execute, listOperations }),
    });

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Clone repository" }));

    expect(await screen.findByText(/Receiving objects/)).toBeInTheDocument();
    const confirm = commands.find((command) => command.kind === "confirm-clone");
    expect(confirm).toMatchObject({
      kind: "confirm-clone",
      nodeId: "R_node1",
      confirmation: "confirm-github-managed-clone",
      destinationDigest: DIGEST,
    });

    resolveConfirm({
      kind: "operation",
      operation: operation({ state: "completed", bindingIssued: true }),
      binding: { receiptId: RECEIPT_ID, projectType: "code", expiresAt: 9_999_999_999 },
    } as GithubCloneCommandResponse);

    await waitFor(() => expect(createProject).toHaveBeenCalledWith("repo-1", RECEIPT_ID));
    await waitFor(() => expect(onProjectCreated).toHaveBeenCalledWith("project-1", "repo-1"));
    expect(await screen.findByText(/Code Project is ready/)).toBeInTheDocument();
  });

  it("cancels an in-flight clone and preserves the repository selection", async () => {
    let resolveConfirm!: (value: GithubCloneCommandResponse) => void;
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      if (command.kind === "request-clone") {
        return {
          kind: "operation",
          operation: operation({ requestId: command.requestId }),
        } as GithubCloneCommandResponse;
      }
      if (command.kind === "cancel-clone") {
        const cancelled = {
          kind: "operation",
          operation: operation({ requestId: command.requestId, state: "cancelled" }),
        } as GithubCloneCommandResponse;
        resolveConfirm(cancelled);
        return cancelled;
      }
      return new Promise<GithubCloneCommandResponse>((resolve) => {
        resolveConfirm = resolve;
      });
    });
    renderOnboarding({ cloneClient: makeCloneClient({ execute }) });

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Clone repository" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel clone" }));

    expect(await screen.findByText(/clone was cancelled/i)).toBeInTheDocument();
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "cancel-clone" }));
    // Selection survives cancellation for a later retry: Try again asks for
    // the same repository without a second pick.
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(
        execute.mock.calls.filter(([command]) => command.kind === "request-clone"),
      ).toHaveLength(2),
    );
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "request-clone", nodeId: "R_node1" }),
    );
  });

  it("shows a collision refusal honestly and returns to the picker on request", async () => {
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      if (command.kind === "request-clone") {
        return {
          kind: "refused",
          reason: "collision",
          remediation: "The destination already contains a different checkout.",
        } as GithubCloneCommandResponse;
      }
      throw new Error("unexpected");
    });
    renderOnboarding({ cloneClient: makeCloneClient({ execute }) });

    await selectFirstRepository();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The destination already contains a different checkout.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose another repository" }));
    expect(await screen.findByLabelText("Search GitHub repositories")).toBeInTheDocument();
  });

  it("labels a verified existing checkout as attach and sends the attach-existing confirmation", async () => {
    const commands: GithubCloneCommand[] = [];
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      commands.push(command);
      if (command.kind === "request-clone") {
        return {
          kind: "operation",
          operation: operation({ requestId: command.requestId, mode: "attach-existing" }),
        } as GithubCloneCommandResponse;
      }
      return {
        kind: "operation",
        operation: operation({
          requestId: (command as { requestId: string }).requestId,
          mode: "attach-existing",
          state: "completed",
          bindingIssued: true,
        }),
        binding: { receiptId: RECEIPT_ID, projectType: "code", expiresAt: 9_999_999_999 },
      } as GithubCloneCommandResponse;
    });
    const { createProject } = renderOnboarding({ cloneClient: makeCloneClient({ execute }) });

    await selectFirstRepository();
    expect(
      await screen.findByText(/verified checkout of this repository already exists/i),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Attach existing checkout" }));

    await waitFor(() =>
      expect(commands.find((command) => command.kind === "attach-existing")).toMatchObject({
        kind: "attach-existing",
        confirmation: "confirm-github-attach-existing",
        destinationDigest: DIGEST,
      }),
    );
    await waitFor(() => expect(createProject).toHaveBeenCalledWith("repo-1", RECEIPT_ID));
  });

  it("shows a terminal clone failure with remediation and retries through a fresh request", async () => {
    let requests = 0;
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      if (command.kind === "request-clone") {
        requests += 1;
        return {
          kind: "operation",
          operation: operation({ requestId: command.requestId }),
        } as GithubCloneCommandResponse;
      }
      return {
        kind: "operation",
        operation: operation({
          requestId: (command as { requestId: string }).requestId,
          state: "failed",
          failure: { code: "clone-failed", remediation: "The network connection was interrupted." },
        }),
      } as GithubCloneCommandResponse;
    });
    renderOnboarding({ cloneClient: makeCloneClient({ execute }) });

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Clone repository" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The network connection was interrupted.",
    );
    expect(screen.getByText(/clone-failed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Confirm managed clone")).toBeInTheDocument();
    expect(requests).toBe(2);
  });

  it("keeps the verified checkout recoverable when Project creation fails and retries with the same receipt", async () => {
    const createProject = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("project-2");
    const onProjectCreated = vi.fn();
    renderOnboarding({ createProject, onProjectCreated });

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Clone repository" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /verified checkout remains on this computer/i,
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry Project creation" }));

    await waitFor(() => expect(onProjectCreated).toHaveBeenCalledWith("project-2", "repo-1"));
    expect(createProject).toHaveBeenNthCalledWith(2, "repo-1", RECEIPT_ID);
  });

  // Zoom / contrast / motion coverage is documented through the owned
  // stylesheet because jsdom does not apply media queries: narrow layouts
  // collapse the fact grids to one column, 200% zoom reflows through
  // minmax(0, 1fr) tracks and overflow-wrap, high contrast strengthens the
  // option ring, and no GitHub surface declares animation so reduced motion
  // holds by construction.
  it("keeps the GitHub surfaces readable in narrow layouts, at 200% zoom, and under contrast and motion settings", () => {
    const pickerStyles = readFileSync(
      resolve(process.cwd(), "src/code/github-repository-picker.css"),
      "utf8",
    );
    const onboardingStyles = readFileSync(
      resolve(process.cwd(), "src/code/github-onboarding.css"),
      "utf8",
    );
    const githubStyles = `${pickerStyles}\n${onboardingStyles}`;

    expect(githubStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?\.github-picker__facts\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(githubStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?\.github-onboarding__facts\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(githubStyles).toMatch(
      /@media \(max-width: 680px\)[\s\S]*?\.github-bulk__columns\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(githubStyles).toContain("overflow-wrap: anywhere");
    expect(githubStyles).toMatch(
      /\[data-octant-increased-contrast="true"\] \.github-picker__option/,
    );
    expect(githubStyles).not.toContain("animation");
  });

  it("completes the full pick, confirm, clone, and bind walkthrough with zero console errors", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { onDone, onProjectCreated } = renderOnboarding();
      await selectFirstRepository();
      fireEvent.click(await screen.findByRole("button", { name: "Clone repository" }));
      await waitFor(() => expect(onProjectCreated).toHaveBeenCalledWith("project-1", "repo-1"));
      fireEvent.click(screen.getByRole("button", { name: "Done" }));

      expect(onDone).toHaveBeenCalledTimes(1);
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("GitHubRepositoryOnboardingFlow with a chosen destination", () => {
  function destinationChoice() {
    return { receiptId: RECEIPT_ID, displayName: "Code" };
  }

  function destinationOverrides(
    execute: (command: GithubCloneCommand) => Promise<GithubCloneCommandResponse>,
    chooseDestination: () => Promise<{ receiptId: string; displayName: string } | undefined>,
  ) {
    return {
      cloneClient: makeCloneClient({ execute }),
      chooseDestination,
    };
  }

  it("asks for the parent folder and folder name before any clone request", async () => {
    const commands: GithubCloneCommand[] = [];
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      commands.push(command);
      if (command.kind === "request-clone-batch" || command.kind === "confirm-clone-batch")
        throw new Error("unexpected");
      return {
        kind: "operation",
        operation: operation({ requestId: command.requestId }),
      } as GithubCloneCommandResponse;
    });
    const chooseDestination = vi.fn(async () => destinationChoice());
    renderOnboarding(destinationOverrides(execute, chooseDestination));

    await selectFirstRepository();

    expect(await screen.findByText("Where should it be cloned?")).toBeInTheDocument();
    expect(screen.getByText("Clone into")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Choose a folder" })).toBeEnabled();
    expect(screen.getByLabelText("Folder name")).toHaveValue("repo-1");
    expect(commands.filter((command) => command.kind === "request-clone")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Choose a folder" }));
    expect(await screen.findByText("Code")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Folder name"), {
      target: { value: "repo-1-local" },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Confirm managed clone")).toBeInTheDocument();

    const request = commands.find((command) => command.kind === "request-clone");
    expect(request).toMatchObject({
      kind: "request-clone",
      nodeId: "R_node1",
      destination: { parentReceiptId: RECEIPT_ID, folderName: "repo-1-local" },
    });
  });

  it("backs out of the confirmation and asks for a fresh folder choice", async () => {
    let choices = 0;
    const chooseDestination = vi.fn(async () => {
      choices += 1;
      return destinationChoice();
    });
    renderOnboarding(
      destinationOverrides(async (command) => {
        if (command.kind === "request-clone-batch" || command.kind === "confirm-clone-batch")
          throw new Error("unexpected");
        return {
          kind: "operation",
          operation: operation({ requestId: command.requestId }),
        };
      }, chooseDestination),
    );

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Confirm managed clone")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));

    expect(await screen.findByText("Where should it be cloned?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose a folder" }));
    expect(chooseDestination).toHaveBeenCalledTimes(2);
  });

  it("clears a previous folder choice when another repository is picked", async () => {
    const chooseDestination = vi.fn(async () => destinationChoice());
    renderOnboarding(
      destinationOverrides(async (command) => {
        if (command.kind === "request-clone-batch" || command.kind === "confirm-clone-batch")
          throw new Error("unexpected");
        return {
          kind: "operation",
          operation: operation({ requestId: command.requestId }),
        };
      }, chooseDestination),
    );

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    expect(await screen.findByText("Code")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByText("Choose a GitHub repository");
    await selectFirstRepository();

    expect(screen.getByRole("button", { name: "Choose a folder" })).toBeInTheDocument();
    expect(screen.queryByText("Code")).not.toBeInTheDocument();
  });

  it("offers Change destination after a refusal instead of replaying a spent receipt", async () => {
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      if (command.kind === "request-clone") {
        return {
          kind: "refused",
          reason: "collision",
          remediation: "The destination already contains a different checkout.",
        } as GithubCloneCommandResponse;
      }
      throw new Error("unexpected");
    });
    renderOnboarding(destinationOverrides(execute, async () => destinationChoice()));

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: "Choose a folder" }));
    fireEvent.click(await screen.findByRole("button", { name: "Continue" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The destination already contains a different checkout.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Change destination" }));
    expect(await screen.findByText("Where should it be cloned?")).toBeInTheDocument();
    expect(screen.getByLabelText("Folder name")).toHaveValue("repo-1");
  });
});

describe("GitHubRepositoryOnboardingFlow bulk multi-profile cloning", () => {
  it("clones multiple repositories across connected gh profiles into chosen folders and optionally skips Code Project creation", async () => {
    const commands: GithubCloneCommand[] = [];
    const multiClient: GithubClient = {
      authenticationSnapshot: async () => {
        throw new Error("not used");
      },
      listProfiles: async () => ({
        status: "ready",
        profiles: [
          {
            host: "github.com",
            login: "personal",
            active: true,
            gitProtocol: "https",
            scopes: ["repo"],
            state: "ready",
          },
          {
            host: "ghe.acme.internal",
            login: "corp",
            active: true,
            gitProtocol: "https",
            scopes: ["repo"],
            state: "ready",
          },
        ],
      }),
      executeAuthenticationCommand: async () => {
        throw new Error("not used");
      },
      readCatalogue: async (request) => {
        if (request.kind === "recent-repositories") {
          return { kind: "recent-repositories", rows: [] } as never;
        }
        if (request.kind === "repositories" && request.profile?.host === "ghe.acme.internal") {
          return {
            kind: "repositories",
            page: {
              rows: [
                {
                  nodeId: "R_ghe1",
                  owner: "acme",
                  name: "service",
                  visibility: "private",
                  defaultBranch: "main",
                  viewerPermission: "admin",
                  capabilities: [],
                  host: "ghe.acme.internal",
                  accountLogin: "corp",
                },
              ],
              sort: "pushed-desc",
              hasNextPage: false,
              freshness: { status: "fresh" },
            },
          } as never;
        }
        return {
          kind: "repositories",
          page: {
            rows: [
              {
                nodeId: "R_gh1",
                owner: "personal",
                name: "tools",
                visibility: "private",
                defaultBranch: "main",
                viewerPermission: "admin",
                capabilities: [],
                host: "github.com",
                accountLogin: "personal",
              },
            ],
            sort: "pushed-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        } as never;
      },
      recordRecentRepository: async () => ({ kind: "recent-repositories", rows: [] }) as never,
    };

    // The host's own record of each operation, which the dialog reads back.
    const hostOperations = new Map<string, GithubCloneOperation>();
    const execute = vi.fn(
      async (command: GithubCloneCommand): Promise<GithubCloneCommandResponse> => {
        commands.push(command);
        if (command.kind === "confirm-clone-batch") {
          const results = command.items.map((item) => {
            const requested = hostOperations.get(item.requestId);
            if (requested === undefined) throw new Error("unknown request");
            const queued = { ...requested, state: "queued" as const, version: 2 };
            hostOperations.set(item.requestId, {
              ...requested,
              state: "completed",
              bindingIssued: false,
              version: 7,
            });
            return {
              requestId: item.requestId,
              outcome: { kind: "operation" as const, operation: queued },
            };
          });
          return { kind: "batch", results };
        }
        if (command.kind === "request-clone-batch") {
          const response = {
            kind: "batch",
            results: command.items.map((item) => ({
              requestId: item.requestId,
              outcome: {
                kind: "operation",
                operation: operation({
                  requestId: item.requestId,
                  repository: {
                    nodeId: item.nodeId,
                    owner: item.expectedOwner,
                    name: item.expectedName,
                    visibility: "private",
                    defaultBranch: "main",
                    ...(item.profile === undefined
                      ? {}
                      : { host: item.profile.host, accountLogin: item.profile.login }),
                  },
                  destination: {
                    inventoryPath: "/Users/test/Repos",
                    destinationPath: `/Users/test/Repos/${item.destination?.folderName ?? item.expectedName}`,
                    digest: DIGEST,
                  },
                }),
              },
            })),
          } as const;
          for (const result of response.results) {
            hostOperations.set(result.requestId, result.outcome.operation);
          }
          return response as GithubCloneCommandResponse;
        }
        return {
          kind: "operation",
          operation: operation({
            requestId: (command as { requestId: string }).requestId,
            state: "completed",
            bindingIssued: false,
          }),
        } as GithubCloneCommandResponse;
      },
    );

    const createProject = vi.fn(async () => "project-should-not-be-called");
    const chooseDestination = vi.fn(async () => ({
      receiptId: RECEIPT_ID,
      displayName: "Repos",
    }));

    renderOnboarding({
      client: multiClient,
      cloneClient: makeCloneClient({
        execute,
        listOperations: async () => ({
          operations: [...hostOperations.values()]
            .filter((entry) => entry.state !== "awaiting-confirmation")
            .map((entry) => ({ operation: entry })),
        }),
      }),
      chooseDestination,
      createProject,
      initialMode: "bulk",
    });

    // Both github.com and Enterprise repositories appear under All profiles.
    expect(await screen.findByText("personal/tools")).toBeInTheDocument();
    expect(await screen.findByText("acme/service")).toBeInTheDocument();

    fireEvent.click(screen.getByText("personal/tools"));
    fireEvent.click(screen.getByText("acme/service"));

    // Held back for want of a folder, the step says what it is waiting for.
    const review = screen.getByRole("button", { name: "Review clone plan (2)" });
    expect(review).toBeDisabled();
    expect(review).toHaveAccessibleDescription("Choose a destination folder to continue.");

    fireEvent.click(screen.getByRole("button", { name: "Choose a destination folder" }));
    expect(await screen.findByText("Repos")).toBeInTheDocument();
    expect(screen.queryByText("Choose a destination folder to continue.")).toBeNull();

    // Uncheck "Add cloned repositories as Code Projects" to clone to disk only.
    fireEvent.click(screen.getByLabelText("Add cloned repositories as Code Projects"));
    fireEvent.click(screen.getByRole("button", { name: "Review clone plan (2)" }));

    expect(
      await screen.findByText("Confirm cloning 2 repositories on This Mac"),
    ).toBeInTheDocument();
    expect(screen.getByText("/Users/test/Repos/tools")).toBeInTheDocument();
    expect(screen.getByText("/Users/test/Repos/service")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clone 2 repositories" }));

    expect(await screen.findByText(/2 repositories cloned to disk/i)).toBeInTheDocument();
    expect(createProject).not.toHaveBeenCalled();

    const batchCmd = commands.find((command) => command.kind === "request-clone-batch");
    expect(batchCmd).toMatchObject({
      kind: "request-clone-batch",
      items: [
        expect.objectContaining({
          expectedOwner: "personal",
          expectedName: "tools",
          profile: { host: "github.com", login: "personal" },
          destination: { parentReceiptId: RECEIPT_ID, folderName: "tools" },
        }),
        expect.objectContaining({
          expectedOwner: "acme",
          expectedName: "service",
          profile: { host: "ghe.acme.internal", login: "corp" },
          destination: { parentReceiptId: RECEIPT_ID, folderName: "service" },
        }),
      ],
    });
    // One command hands the whole batch to the host; the window confirms nothing one by one.
    expect(commands.filter((command) => command.kind === "confirm-clone")).toHaveLength(0);
    const confirms = commands.filter((command) => command.kind === "confirm-clone-batch");
    expect(confirms).toEqual([
      {
        kind: "confirm-clone-batch",
        confirmation: "confirm-github-managed-clone-batch",
        addAsCodeProjects: false,
        items: [
          expect.objectContaining({
            mode: "clone",
            destinationDigest: DIGEST,
            projectName: "tools",
          }),
          expect.objectContaining({
            mode: "clone",
            destinationDigest: DIGEST,
            projectName: "service",
          }),
        ],
      },
    ]);
  });

  it("names a wrong folder name under its field and as the reason Review waits, ahead of the missing folder", async () => {
    renderOnboarding({
      chooseDestination: vi.fn(async () => ({ receiptId: RECEIPT_ID, displayName: "Repos" })),
      initialMode: "bulk",
    });
    fireEvent.click(await screen.findByText("octant/repo-1"));
    const review = screen.getByRole("button", { name: "Review clone plan (1)" });
    expect(review).toHaveAccessibleDescription("Choose a destination folder to continue.");

    const name = screen.getByRole("textbox", { name: "Subfolder name for octant/repo-1" });
    fireEvent.change(name, { target: { value: "bad/name with spaces" } });
    // A slash or a space can never stand in a folder name, so it is said at once.
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription(/^Use 1–100 letters/);
    expect(review).toHaveAccessibleDescription("Fix the folder name of octant/repo-1.");

    fireEvent.change(name, { target: { value: "repo-one" } });
    expect(name).not.toHaveAttribute("aria-invalid");
    expect(review).toHaveAccessibleDescription("Choose a destination folder to continue.");
  });

  it("leaves a confirmed batch running on the host when the dialog closes, and shows it again on reopening", async () => {
    const commands: GithubCloneCommand[] = [];
    const running = operation({
      requestId: "00000000-0000-4000-8000-000000000009",
      state: "cloning",
      version: 4,
    });
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      commands.push(command);
      return { kind: "refused", reason: "unavailable" } as GithubCloneCommandResponse;
    });
    const view = renderOnboarding({
      cloneClient: makeCloneClient({
        execute,
        listOperations: async () => ({
          operations: [
            { operation: running, progress: { phase: "cloning", message: "Receiving objects" } },
          ],
        }),
      }),
      initialMode: "bulk",
    });

    expect(await screen.findByText("Cloning 1 repositories…")).toBeInTheDocument();
    expect(await screen.findByText("Cloning… Receiving objects")).toBeInTheDocument();
    expect(screen.getByText(/This Mac keeps cloning if you close this/)).toBeInTheDocument();

    view.unmount();
    expect(commands.some((command) => command.kind === "cancel-clone")).toBe(false);
  });

  it("keeps following the repositories the host took when a batch confirm fails partway, and releases the rest", async () => {
    const page = {
      kind: "repositories",
      page: {
        rows: ["alpha", "beta"].map((name) => ({
          nodeId: `R_${name}`,
          owner: "octant",
          name,
          visibility: "private",
          defaultBranch: "main",
          viewerPermission: "admin",
          capabilities: [],
        })),
        sort: "pushed-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    } as GithubCatalogueReadResponse;
    const client: GithubClient = {
      ...makeGithubClient(),
      readCatalogue: async (request) =>
        request.kind === "recent-repositories"
          ? ({ kind: "recent-repositories", rows: [] } as never)
          : page,
    };
    const hostOperations = new Map<string, GithubCloneOperation>();
    const commands: GithubCloneCommand[] = [];
    const execute = vi.fn(
      async (command: GithubCloneCommand): Promise<GithubCloneCommandResponse> => {
        commands.push(command);
        if (command.kind === "request-clone-batch") {
          const results = command.items.map((item) => {
            const requested = operation({
              requestId: item.requestId,
              repository: {
                nodeId: item.nodeId,
                owner: item.expectedOwner,
                name: item.expectedName,
                visibility: "private",
              },
            });
            hostOperations.set(item.requestId, requested);
            return {
              requestId: item.requestId,
              outcome: { kind: "operation", operation: requested },
            };
          });
          return { kind: "batch", results } as GithubCloneCommandResponse;
        }
        if (command.kind === "confirm-clone-batch") {
          // The host queues alpha and starts it, then its journal write for
          // beta fails, so the window gets an error instead of the batch.
          const [first] = command.items;
          const taken = first === undefined ? undefined : hostOperations.get(first.requestId);
          if (taken !== undefined) {
            hostOperations.set(taken.requestId, { ...taken, state: "cloning", version: 3 });
          }
          throw new Error("This computer could not save the batch.");
        }
        if (command.kind === "cancel-clone") {
          const cancelled = hostOperations.get(command.requestId);
          if (cancelled === undefined) throw new Error("unknown request");
          return { kind: "operation", operation: { ...cancelled, state: "cancelled" } };
        }
        throw new Error(`unexpected ${command.kind}`);
      },
    );
    renderOnboarding({
      client,
      cloneClient: makeCloneClient({
        execute,
        listOperations: async () => ({
          operations: [...hostOperations.values()].map((entry) => ({ operation: entry })),
        }),
      }),
      initialMode: "bulk",
    });

    fireEvent.click(await screen.findByText("octant/alpha"));
    fireEvent.click(screen.getByText("octant/beta"));
    fireEvent.click(screen.getByRole("button", { name: "Review clone plan (2)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Clone 2 repositories" }));

    expect(await screen.findByText("This computer could not save the batch.")).toBeInTheDocument();
    expect(screen.getByText("Cloning…")).toBeInTheDocument();
    const [alpha, beta] = [...hostOperations.values()];
    await waitFor(() =>
      expect(commands.filter((command) => command.kind === "cancel-clone")).toEqual([
        { kind: "cancel-clone", requestId: beta?.requestId },
      ]),
    );
    expect(alpha?.state).toBe("cloning");
  });
});

describe("GitHubRepositoryOnboardingFlow with a pre-selected initial repository", () => {
  const preselected = {
    nodeId: "R_node1",
    owner: "octant",
    name: "repo-1",
    visibility: "private" as const,
    defaultBranch: "development",
    viewerPermission: "admin" as const,
    capabilities: [],
  };

  it("opens directly on the destination step for the pre-selected repository and returns to the picker on Back", async () => {
    const onBulkActiveChange = vi.fn();
    const chooseDestination = vi.fn(async () => ({
      receiptId: RECEIPT_ID,
      displayName: "Repos",
    }));
    renderOnboarding({
      chooseDestination,
      initialMode: "bulk",
      initialRepository: preselected,
      onBulkActiveChange,
    });

    expect(screen.getByText("Where should it be cloned?")).toBeInTheDocument();
    expect(screen.getByText(/octant\/repo-1 will be cloned/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Folder name")).toHaveValue("repo-1");
    expect(onBulkActiveChange).toHaveBeenLastCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("octant/repo-1")).toBeInTheDocument();
    expect(onBulkActiveChange).toHaveBeenLastCalledWith(true);
  });

  it("opens directly on the confirm step when no destination chooser is supplied and returns to the picker on Back", async () => {
    const commands: GithubCloneCommand[] = [];
    const execute = vi.fn(async (command: GithubCloneCommand) => {
      commands.push(command);
      if (command.kind === "request-clone") {
        return {
          kind: "operation" as const,
          operation: operation({ requestId: command.requestId }),
        };
      }
      if (command.kind === "cancel-clone") {
        return {
          kind: "operation" as const,
          operation: operation({ requestId: command.requestId, state: "cancelled" }),
        };
      }
      return {
        kind: "refused" as const,
        reason: "invalid" as const,
      };
    });
    renderOnboarding({
      cloneClient: makeCloneClient({ execute }),
      initialRepository: preselected,
    });

    expect(
      await screen.findByRole("heading", { name: "Confirm managed clone" }),
    ).toBeInTheDocument();
    expect(screen.getByText("octant/repo-1")).toBeInTheDocument();
    expect(commands[0]).toMatchObject({
      kind: "request-clone",
      nodeId: "R_node1",
      expectedOwner: "octant",
      expectedName: "repo-1",
    });

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByText("Choose a GitHub repository")).toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /octant\/repo-1/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(commands.some((command) => command.kind === "cancel-clone")).toBe(true);
    });
  });
});
