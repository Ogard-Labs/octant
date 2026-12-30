import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_IMPORTED_PROVIDER_FOLDERS,
  decodeDiscoveredProviderFolderId,
  decodeProjectId,
  type DiscoveredProviderFolderGroup,
  type ImportProviderFoldersResult,
  type ProviderFolderScanResult,
  type UtcTimestamp,
} from "@octant/contracts";
import { FirstRunProjectStep, type FirstRunProviderFolderScan } from "./FirstRunProjectStep";
import type { FirstRunHandoffProject, FirstRunTaskMode } from "./firstRunHandoffModel";

const FOLDER_A = decodeDiscoveredProviderFolderId("11111111-1111-4111-8111-111111111111");
const FOLDER_B = decodeDiscoveredProviderFolderId("22222222-2222-4222-8222-222222222222");
const FOLDER_C = decodeDiscoveredProviderFolderId("33333333-3333-4333-8333-333333333333");
const PROJECT_A = decodeProjectId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");

function folderIdAt(index: number) {
  const hex = index.toString(16).padStart(12, "0");
  return decodeDiscoveredProviderFolderId(`11111111-1111-4111-8111-${hex}`);
}

function Step(props: {
  readonly initial: FirstRunTaskMode;
  readonly providerFolderScan?: FirstRunProviderFolderScan;
}) {
  return (
    <FirstRunProjectStep
      mode={props.initial}
      onChooseFolder={() => {}}
      onSelectProject={() => {}}
      projects={[]}
      providerFolderScan={props.providerFolderScan}
      selectedProjectId={undefined}
    />
  );
}

describe("FirstRunProjectStep folder choice", () => {
  it("offers the folder picker without a workspace switch", () => {
    render(<Step initial="code" />);
    expect(screen.queryByRole("radiogroup", { name: "First thread workspace" })).toBeNull();
    expect(screen.getByRole("button", { name: "Choose a folder…" })).toBeVisible();
  });

  function projectNamed(index: number, name: string): FirstRunHandoffProject {
    const hex = index.toString(16).padStart(12, "0");
    return {
      id: decodeProjectId(`aaaaaaaa-aaaa-4aaa-8aaa-${hex}`),
      name,
      type: "code",
      lifecycle: "active",
    };
  }

  function mountWith(projects: ReadonlyArray<FirstRunHandoffProject>) {
    const onSelectProject = vi.fn();
    render(
      <FirstRunProjectStep
        mode="code"
        onChooseFolder={() => {}}
        onSelectProject={onSelectProject}
        projects={projects}
        selectedProjectId={projects[0]?.id}
      />,
    );
    return { onSelectProject };
  }

  it.each([1, 2, 30])(
    "keeps %i Projects behind one control that shows only the chosen one, and lists them all when opened",
    async (count) => {
      const user = userEvent.setup();
      const projects = Array.from({ length: count }, (_, index) =>
        projectNamed(index, `Project ${String(index + 1)} with a name long enough to fill the row`),
      );
      mountWith(projects);

      const row = screen.getByRole("group", { name: "Folder setting" });
      const select = within(row).getByRole("combobox", { name: "First thread folder" });
      expect(select).toHaveTextContent(projects[0]?.name ?? "");
      expect(within(row).getByText("The Project your first thread starts in.")).toBeVisible();
      if (count > 1) expect(within(row).queryByText(projects[1]?.name ?? "")).toBeNull();

      await user.click(select);
      expect(await screen.findAllByRole("option")).toHaveLength(count);
    },
  );

  it("chooses a Project from the keyboard", async () => {
    const user = userEvent.setup();
    const projects = [projectNamed(0, "Storefront"), projectNamed(1, "Atlas")];
    const { onSelectProject } = mountWith(projects);

    await user.tab();
    expect(screen.getByRole("combobox", { name: "First thread folder" })).toHaveFocus();
    await user.keyboard("{Enter}");
    // Enter chooses the row that has the focus, which follows an arrow key a frame later.
    await waitFor(() => expect(screen.getByRole("option", { name: "Storefront" })).toHaveFocus());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(screen.getByRole("option", { name: "Atlas" })).toHaveFocus());
    await user.keyboard("{Enter}");

    await waitFor(() => expect(onSelectProject).toHaveBeenCalledExactlyOnceWith(projects[1]?.id));
  });

  it("stands the choice under its sentence, so no Project's name takes the sentence's width", () => {
    const styles = readFileSync(
      resolve(process.cwd(), "src/onboarding/first-run.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    const row = '.first-run__step .setrow[data-setting-id="first-run-task-project"]';
    expect(styles).toContain(`${row} { grid-template-columns: minmax(0, 1fr); }`);
    expect(styles).toContain(`${row} > .setrow-control { grid-column: 1; grid-row: auto;`);
    // The sentence never breaks inside a word that would fit on its own line.
    expect(styles).toMatch(/\.first-run__step \.setrow-hint \{ overflow-wrap: break-word; \}/);
  });

  it("stands a group's name nearer its own rows than what is above it", () => {
    const styles = readFileSync(
      resolve(process.cwd(), "src/onboarding/first-run.css"),
      "utf8",
    ).replace(/\s+/g, " ");
    // 16px between every two things on a step, and 8px more over a group. The
    // name's own padding keeps its rows 12px below it.
    expect(styles).toContain(
      ".first-run__step { display: flex; flex-direction: column; gap: var(--oct-space-4);",
    );
    expect(styles).toContain(
      ".first-run__step > * + .settings-card-section { margin-block-start: var(--oct-space-2); }",
    );
    // An even 12px on the last step tied each name to neither.
    expect(styles).not.toContain("[data-handoff] .first-run__step {");
  });
});

describe("FirstRunProjectStep provider folder scan", () => {
  it("lists folders the person's providers used, grouped by remote, with distinct labels for same-name clones", async () => {
    const scan = vi.fn(async (): Promise<ProviderFolderScanResult> => ({
      status: "ready",
      requireGitRepository: true,
      groups: [
        {
          repository: "acme/alpha",
          label: "acme/alpha",
          providers: ["claude", "codex"],
          sessionCount: 5,
          lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
          folders: [
            {
              id: FOLDER_A,
              folderName: "alpha",
              providers: ["claude"],
              sessionCount: 3,
              lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
              isGitRepository: true,
              alreadyImported: false,
            },
            {
              id: FOLDER_B,
              folderName: "alpha",
              providers: ["codex"],
              sessionCount: 2,
              lastActivityAt: "2026-11-20T10:00:00.000Z" as UtcTimestamp,
              isGitRepository: true,
              alreadyImported: false,
            },
          ],
        },
        {
          label: "local-notes",
          providers: ["opencode", "pi", "oh-my-pi", "acme-agent"],
          sessionCount: 4,
          lastActivityAt: "2026-11-19T10:00:00.000Z" as UtcTimestamp,
          folders: [
            {
              id: FOLDER_C,
              folderName: "local-notes",
              providers: ["opencode", "pi", "oh-my-pi", "acme-agent"],
              sessionCount: 4,
              lastActivityAt: "2026-11-19T10:00:00.000Z" as UtcTimestamp,
              isGitRepository: false,
              alreadyImported: false,
            },
          ],
        },
      ],
      stoppedEarly: false,
      scannedAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
    }));

    render(
      <Step
        initial="code"
        providerFolderScan={{
          strict: false,
          scan,
          importFolders: async () => ({ status: "completed", results: [] }),
        }}
      />,
    );

    expect(await screen.findByText("acme/alpha")).toBeInTheDocument();
    expect(screen.getByText(/2 clones/i)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "acme/alpha (alpha (1))" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "acme/alpha (alpha (2))" })).toBeEnabled();
    // Plain non-Git folder is disabled with guidance while Code requires Git.
    expect(screen.getByRole("checkbox", { name: "local-notes" })).toBeDisabled();
    expect(screen.getByText(/Not a Git repository/i)).toBeInTheDocument();
    expect(screen.getByText(/OpenCode, Pi, Oh My Pi, acme-agent/i)).toBeInTheDocument();
  });

  it("imports only the ticked folders as checkout Projects and offers rescan in the ready view", async () => {
    const user = userEvent.setup();
    const scan = vi.fn(async (): Promise<ProviderFolderScanResult> => ({
      status: "ready",
      requireGitRepository: true,
      groups: [
        {
          repository: "acme/alpha",
          label: "acme/alpha",
          providers: ["claude"],
          sessionCount: 2,
          lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
          folders: [
            {
              id: FOLDER_A,
              folderName: "alpha",
              providers: ["claude"],
              sessionCount: 2,
              lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
              isGitRepository: true,
              alreadyImported: false,
            },
          ],
        },
        {
          label: "beta",
          providers: ["codex"],
          sessionCount: 1,
          lastActivityAt: "2026-11-20T10:00:00.000Z" as UtcTimestamp,
          folders: [
            {
              id: FOLDER_B,
              folderName: "beta",
              providers: ["codex"],
              sessionCount: 1,
              lastActivityAt: "2026-11-20T10:00:00.000Z" as UtcTimestamp,
              isGitRepository: true,
              alreadyImported: false,
            },
          ],
        },
      ],
      stoppedEarly: false,
      scannedAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
    }));
    const importFolders = vi.fn(async (): Promise<ImportProviderFoldersResult> => ({
      status: "completed",
      results: [
        {
          folderId: FOLDER_A,
          status: "created",
          projectId: PROJECT_A,
          name: "alpha",
        },
      ],
    }));

    render(
      <Step
        initial="code"
        providerFolderScan={{
          strict: false,
          scan,
          importFolders,
        }}
      />,
    );

    const alphaCheckbox = await screen.findByRole("checkbox", { name: /acme\/alpha/i });
    expect(screen.getByRole("button", { name: /import selected/i })).toBeDisabled();

    await user.click(alphaCheckbox);
    const importButton = screen.getByRole("button", { name: /import 1 project/i });
    expect(importButton).toBeEnabled();
    await user.click(importButton);

    await waitFor(() => {
      expect(importFolders).toHaveBeenCalledWith([FOLDER_A]);
    });
    expect(await screen.findByText(/imported 1 project/i)).toBeInTheDocument();

    // Rescan button stays available in the ready view (e.g. if IDs expire).
    await user.click(screen.getByRole("button", { name: "Scan again" }));
    await waitFor(() => {
      expect(scan).toHaveBeenCalledTimes(2);
    });
  });

  it("batches selections exceeding the per-request folder import limit sequentially", async () => {
    const user = userEvent.setup();
    const total = MAX_IMPORTED_PROVIDER_FOLDERS + 1;
    const groups: DiscoveredProviderFolderGroup[] = Array.from({ length: total }, (_, index) => {
      const id = folderIdAt(index + 1);
      const name = `repo-${String(index + 1)}`;
      return {
        label: name,
        providers: ["claude"],
        sessionCount: 1,
        lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
        folders: [
          {
            id,
            folderName: name,
            providers: ["claude"],
            sessionCount: 1,
            lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
            isGitRepository: true,
            alreadyImported: false,
          },
        ],
      };
    });

    const batchSizes: number[] = [];
    const importFolders = vi.fn(
      async (
        folderIds: readonly [
          ReturnType<typeof decodeDiscoveredProviderFolderId>,
          ...ReturnType<typeof decodeDiscoveredProviderFolderId>[],
        ],
      ): Promise<ImportProviderFoldersResult> => {
        batchSizes.push(folderIds.length);
        return {
          status: "completed",
          results: folderIds.map((folderId) => ({
            folderId,
            status: "created",
            projectId: PROJECT_A,
            name: "repo",
          })),
        };
      },
    );

    render(
      <Step
        initial="code"
        providerFolderScan={{
          strict: false,
          scan: async () => ({
            status: "ready",
            requireGitRepository: true,
            groups,
            stoppedEarly: false,
            scannedAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
          }),
          importFolders,
        }}
      />,
    );

    const checkboxes = await screen.findAllByRole("checkbox");
    expect(checkboxes).toHaveLength(total);
    for (const checkbox of checkboxes) {
      await user.click(checkbox);
    }

    await user.click(
      screen.getByRole("button", {
        name: new RegExp(`import ${String(total)} projects`, "i"),
      }),
    );

    await waitFor(() => {
      expect(batchSizes).toEqual([MAX_IMPORTED_PROVIDER_FOLDERS, 1]);
    });
    expect(
      await screen.findByText(new RegExp(`imported ${String(total)} projects`, "i")),
    ).toBeInTheDocument();
  });

  it("says when the scan stopped early", async () => {
    render(
      <Step
        initial="code"
        providerFolderScan={{
          strict: false,
          scan: async () => ({
            status: "ready",
            requireGitRepository: true,
            groups: [],
            stoppedEarly: true,
            stoppedEarlyReason: "file-limit",
            scannedAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
          }),
          importFolders: async () => ({ status: "completed", results: [] }),
        }}
      />,
    );

    expect(await screen.findByText(/scan stopped early/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scan again" })).toBeEnabled();
  });

  it("hides the first-run project scan under Strict", async () => {
    const scan = vi.fn(async (): Promise<ProviderFolderScanResult> => ({
      status: "hidden",
      reason: "strict",
    }));

    const { rerender } = render(
      <Step
        initial="code"
        providerFolderScan={{
          strict: true,
          scan,
          importFolders: async () => ({ status: "completed", results: [] }),
        }}
      />,
    );

    expect(scan).not.toHaveBeenCalled();
    expect(screen.queryByText(/folders from your providers/i)).not.toBeInTheDocument();

    // Even when UI strict flag is false, a server-side Strict hidden response hides the scan.
    rerender(
      <Step
        initial="code"
        providerFolderScan={{
          strict: false,
          scan,
          importFolders: async () => ({ status: "completed", results: [] }),
        }}
      />,
    );

    await waitFor(() => {
      expect(scan).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/folders from your providers/i)).not.toBeInTheDocument();
  });

  it("aborts and ignores a superseded manual rescan after switching modes", async () => {
    const user = userEvent.setup();
    const signals: Array<AbortSignal | undefined> = [];
    let resolveManualScan: ((result: ProviderFolderScanResult) => void) | undefined;
    let manualScanPromise: Promise<ProviderFolderScanResult> | undefined;

    const initialResult: ProviderFolderScanResult = {
      status: "ready",
      requireGitRepository: true,
      groups: [
        {
          repository: "acme/initial",
          label: "acme/initial",
          providers: ["claude"],
          sessionCount: 1,
          lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
          folders: [
            {
              id: FOLDER_A,
              folderName: "initial",
              providers: ["claude"],
              sessionCount: 1,
              lastActivityAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
              isGitRepository: true,
              alreadyImported: false,
            },
          ],
        },
      ],
      stoppedEarly: false,
      scannedAt: "2026-11-21T10:00:00.000Z" as UtcTimestamp,
    };

    const latestResult: ProviderFolderScanResult = {
      status: "ready",
      requireGitRepository: true,
      groups: [
        {
          repository: "acme/latest",
          label: "acme/latest",
          providers: ["codex"],
          sessionCount: 2,
          lastActivityAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
          folders: [
            {
              id: FOLDER_B,
              folderName: "latest",
              providers: ["codex"],
              sessionCount: 2,
              lastActivityAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
              isGitRepository: true,
              alreadyImported: false,
            },
          ],
        },
      ],
      stoppedEarly: false,
      scannedAt: "2026-11-21T10:05:00.000Z" as UtcTimestamp,
    };

    const scan = vi.fn(async (signal?: AbortSignal): Promise<ProviderFolderScanResult> => {
      signals.push(signal);
      if (signals.length === 1) return initialResult;
      if (signals.length === 2) {
        manualScanPromise = new Promise<ProviderFolderScanResult>((resolve) => {
          resolveManualScan = resolve;
        });
        return await manualScanPromise;
      }
      return latestResult;
    });

    const providerFolderScan: FirstRunProviderFolderScan = {
      strict: false,
      scan,
      importFolders: async () => ({ status: "completed", results: [] }),
    };
    const view = render(<Step initial="code" providerFolderScan={providerFolderScan} />);

    expect(await screen.findByText("acme/initial")).toBeInTheDocument();

    // Start a manual rescan, then leave Code for Work and come back before it resolves.
    await user.click(screen.getByRole("button", { name: "Scan again" }));
    await waitFor(() => {
      expect(scan).toHaveBeenCalledTimes(2);
    });

    view.rerender(<Step initial="work" providerFolderScan={providerFolderScan} />);
    expect(signals[1]?.aborted).toBe(true);

    view.rerender(<Step initial="code" providerFolderScan={providerFolderScan} />);
    expect(await screen.findByText("acme/latest")).toBeInTheDocument();

    // Resolve the superseded manual request with an empty listing and flush React
    // microtasks so any stale state write would have committed before asserting.
    await act(async () => {
      resolveManualScan?.({
        status: "ready",
        requireGitRepository: true,
        groups: [],
        stoppedEarly: false,
        scannedAt: "2026-11-21T10:06:00.000Z" as UtcTimestamp,
      });
      await manualScanPromise;
      await Promise.resolve();
    });

    expect(screen.getByText("acme/latest")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Scan again" })).toBeEnabled();
  });
});
