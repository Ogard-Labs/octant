import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  decodeCodeProjectPullRequestView,
  decodeThreadWithCheckout,
  decodeThreadWithFolderGrant,
  decodeFolderThreadBootstrap,
  decodeFolderThreadCommandResult,
  decodeFolderThreadNavigation,
} from "@octant/contracts";
import { decodeWorkBoardView } from "@octant/contracts/work-board";
import {
  decodeFolderlessThreadCommandResult,
  decodeFolderlessThreadNavigation,
  decodeThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import {
  FolderlessThreadClientFailure,
  type FolderlessThreadClient,
} from "@octant/client-runtime/folderless-thread-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import * as machineChanges from "@octant/client-runtime/machine-change-client";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { App } from "./App";
import {
  backFromLaunchHome,
  folderlessShellBootstrap,
  chats,
  client,
  checkoutShellBootstrap,
  checkoutThreadId,
  codes,
  oldFolderlessThreadId,
  openMoreDestination,
  openSidebarProject,
  projectConversationCodes,
  projectId,
  projectWindowCapability,
  projects,
  providers,
  providersWithToolModel,
  windowId,
  folderProjectId,
  folderProjects,
  workShellBootstrap,
  folderThreadId,
} from "./App.test-fixtures";
import { workBoardCard } from "./threadBoard/boardCards.test-fixtures";

/**
 * Completing, snoozing, and waking from a sidebar row, rendered through the
 * whole shell because that is where the two halves meet: the host decides
 * whether a thread may rest, and the sidebar decides where the row then goes.
 *
 * These live beside `App.test.tsx` rather than inside it. Driving a row's menu
 * leaves state that the next full-shell render in the same file trips over, so
 * a suite of its own is what keeps both sets honest.
 */
describe("thread rest from the sidebar", () => {
  function shell(checkoutThreadClient: CheckoutThreadClient, providerClient = providers()) {
    return (
      <App
        folderlessThreadClient={chats()}
        checkoutThreadClient={checkoutThreadClient}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerClient}
        shellClient={client(checkoutShellBootstrap())}
      />
    );
  }

  /* Chat mode with no thread open, which is how a sidebar row is used. */
  function chatShell(folderlessThreadClient: FolderlessThreadClient) {
    return (
      <App
        folderlessThreadClient={folderlessThreadClient}
        checkoutThreadClient={codes()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />
    );
  }

  // The Snooze dialog is a lazily loaded chunk that opens after its menu or the
  // command palette closes. On loaded CI runners on 2026-12-15 it took longer
  // than Testing Library's default second to appear, in two of these tests.
  const snoozeDialogWait = { timeout: 5_000 };

  // The first test to open the dialog also waits on the cold import of its
  // chunk. On a Node 26 CI runner on 2026-12-16 that test still failed after
  // 5 s, while the tests after it found the dialog in about 0.6 s. Loading the
  // chunk here keeps that cost out of every test's wait; the dialog still
  // renders through its lazy boundary.
  beforeAll(async () => {
    await import("./projects/ThreadSnoozeDialog");
  });

  async function renderCodeWorkspace(api: CheckoutThreadClient) {
    render(shell(api));
    // The sidebar can appear before the initial workspace takes focus and closes an open menu.
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await act(() => vi.dynamicImportSettled());
  }

  it("validates a custom local wake time before snoozing the selected thread", async () => {
    const api: CheckoutThreadClient = {
      ...codes(),
      execute: vi.fn(async () => {
        throw { category: "invalid", message: "This thread is waiting on you." };
      }),
    };
    render(shell(api));
    const row = within(await screen.findByRole("navigation", { name: "Projects" })).getByRole(
      "button",
      { name: /Controller foundation/ },
    );
    await userEvent.pointer({ target: row, keys: "[MouseRight]" });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Snooze" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Custom…" }));
    const dialog = await screen.findByRole("dialog", { name: "Snooze until" }, snoozeDialogWait);
    const date = within(dialog).getByLabelText("Date");
    const time = within(dialog).getByLabelText("Time");
    const submit = within(dialog).getByRole("button", { name: "Snooze" });
    fireEvent.change(date, { target: { value: "2000-01-01" } });
    expect(submit).toBeDisabled();
    expect(api.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.checkout.snooze }),
    );
    fireEvent.change(date, { target: { value: "2099-02-16" } });
    fireEvent.change(time, { target: { value: "13:45" } });
    await userEvent.click(submit);
    await waitFor(() =>
      expect(api.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.snooze,
          threadId: checkoutThreadId,
          until: new Date(2099, 1, 16, 13, 45).toISOString(),
        }),
      ),
    );
    expect(await screen.findByText("This thread is waiting on you.")).toBeVisible();
    // An older host has no check-wait capability. It must not receive the
    // scoped read just because the row's timed choices were opened.
    expect(api.queryProjectPullRequests).not.toHaveBeenCalledWith(
      expect.objectContaining({ threadId: checkoutThreadId }),
    );
  });

  async function pendingChecks(forge: "github" | "gitlab", host: string, supported = true) {
    const api = codes();
    const bootstrap = await api.bootstrap();
    const navigation = await api.navigation();
    // Keep Controller foundation open while snoozing a different thread.
    const other = decodeThreadWithCheckout({
      ...bootstrap.threads[0],
      id: "00000000-0000-4000-8000-0000000006a1",
      title: "Check the build",
      version: 7,
    });
    const threads = [...bootstrap.threads, other];
    const runtime = [
      {
        threadId: other.id,
        executing: false,
        ...(supported ? { checkWaitSupported: true as const } : {}),
      },
    ];
    vi.mocked(api.bootstrap).mockResolvedValue({ ...bootstrap, threads, runtime });
    vi.mocked(api.navigation).mockResolvedValue({ ...navigation, threads, runtime });

    const repository = {
      projectId,
      repositoryOwner: forge === "github" ? "octocat" : "octocat/platform",
      repositoryName: "octant",
    };
    const project = {
      ...repository,
      projectName: "Octant",
      ...(forge === "gitlab" ? { forge } : {}),
    };
    const headSha = "b".repeat(40);
    const generatedAt = new Date().toISOString();
    const freshness = { status: "fresh", lastSuccessfulRefreshAt: generatedAt };
    const scoped = { version: 1, threadId: other.id, forges: ["gitlab"] };
    const empty = await api.queryProjectPullRequests({ version: 1 });
    const view = decodeCodeProjectPullRequestView({
      ...empty,
      query: scoped,
      projects: [{ kind: "connected", ...project, ...(forge === "gitlab" ? { host } : {}) }],
      rows: [
        {
          ...project,
          number: 12,
          title: "Build the controller",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "octocat",
          baseBranch: "development",
          headBranch: "feature/controller",
          headSha,
          updatedAt: generatedAt,
          checks: "pending",
          review: "pending",
          linkedThreads: [{ threadId: other.id, title: other.title }],
        },
      ],
      generatedAt,
      freshness,
      projectFreshness: [{ projectId, freshness }],
    });
    vi.mocked(api.queryProjectPullRequests).mockImplementation(async (query) =>
      query.threadId === other.id ? view : empty,
    );
    return { api, other, scoped, repository, headSha };
  }

  it.each([
    { forge: "github", host: "github.com", entry: "compact menu" },
    { forge: "gitlab", host: "git.example.com", entry: "context menu" },
  ] as const)(
    "binds a $forge snooze from the $entry to the selected row and head",
    async ({ forge, host, entry }) => {
      const { api, other, scoped, repository, headSha } = await pendingChecks(forge, host);
      vi.mocked(api.execute).mockRejectedValue({
        category: "invalid",
        message: "The checks already finished.",
      });

      await renderCodeWorkspace(api);
      const sidebar = await screen.findByRole("navigation", { name: "Projects" });
      const row = await within(sidebar).findByRole("button", { name: /Check the build/ });
      expect(api.queryProjectPullRequests).not.toHaveBeenCalledWith(scoped);
      if (entry === "compact menu") {
        await userEvent.click(
          within(row.closest("div")!).getByRole("button", { name: "Thread actions" }),
        );
        await userEvent.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
      } else {
        await userEvent.pointer({ target: row, keys: "[MouseRight]" });
        await userEvent.hover(await screen.findByRole("menuitem", { name: "Snooze" }));
      }
      const role = entry === "compact menu" ? "button" : "menuitem";
      await userEvent.click(
        await screen.findByRole(role, { name: /^Until checks finish/ }, snoozeDialogWait),
      );
      expect(api.queryProjectPullRequests).toHaveBeenCalledWith(scoped);
      await waitFor(() =>
        expect(api.execute).toHaveBeenCalledExactlyOnceWith({
          kind: THREAD_COMMAND.checkout.snoozeUntilChecks,
          threadId: other.id,
          expectedVersion: other.version,
          target: { ...repository, forge, host, number: 12, headSha },
        }),
      );
      expect(await screen.findByText("The checks already finished.")).toBeVisible();
      expect(api.executeOperation).not.toHaveBeenCalled();
      expect(api.refreshProjectPullRequests).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["checks", /^Until checks finish/, THREAD_COMMAND.checkout.snoozeUntilChecks],
    ["time", /^In 1 hour/, THREAD_COMMAND.checkout.snooze],
    ["legacy time", /^In 1 hour/, THREAD_COMMAND.checkout.snooze],
    ["checks after Custom", /^Until checks finish/, THREAD_COMMAND.checkout.snoozeUntilChecks],
  ] as const)(
    "keeps a newer snooze when an older %s choice is refused",
    async (label, name, kind) => {
      const { api, other } = await pendingChecks("github", "github.com", label !== "legacy time");
      const changed = Promise.withResolvers<void>();
      const feed = vi.spyOn(machineChanges, "createMachineChangeClient").mockReturnValue({
        async *subscribe(_cursor, signal) {
          await changed.promise;
          if (signal.aborted) return;
          yield { kind: "changed", sequence: 1, topics: ["code-navigation"] } as const;
          if (!signal.aborted) {
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
          }
        },
      });
      onTestFinished(() => feed.mockRestore());
      render(shell(api));
      const sidebar = await screen.findByRole("navigation", { name: "Projects" });
      const row = await within(sidebar).findByRole("button", { name: /Check the build/ });
      await userEvent.click(
        within(row.closest("div")!).getByRole("button", { name: "Thread actions" }),
      );
      await userEvent.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
      let choice = await screen.findByRole("button", { name }, snoozeDialogWait);
      if (label === "checks after Custom")
        await userEvent.click(screen.getByRole("button", { name: "Custom…" }));

      // Another window snoozes the same thread after this chooser loaded its head.
      const replacement = decodeThreadWithCheckout({
        ...other,
        version: 8,
        snooze: { until: "2099-05-01T00:00:00.000Z", at: "2026-07-21T12:00:00.000Z" },
      });
      const bootstrap = await api.bootstrap();
      const navigation = await api.navigation();
      const threads = bootstrap.threads.map((thread) =>
        thread.id === other.id ? replacement : thread,
      );
      vi.mocked(api.navigation).mockResolvedValue({ ...navigation, threads });
      vi.mocked(api.bootstrap).mockResolvedValue({ ...bootstrap, threads });
      vi.mocked(api.execute).mockRejectedValue({
        category: "stale",
        message: "This thread changed in another window.",
      });
      await act(async () => changed.resolve());
      await within(sidebar).findByText("Snoozed");
      if (label === "checks after Custom") {
        await userEvent.click(screen.getByRole("button", { name: "Back to snooze choices" }));
        choice = await screen.findByRole("button", { name }, snoozeDialogWait);
      }
      await userEvent.click(choice);
      expect(await screen.findByText("This thread changed in another window.")).toBeVisible();
      expect(api.execute).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          kind,
          threadId: other.id,
          expectedVersion: other.version,
        }),
      );
      await userEvent.click(within(sidebar).getByText("Snoozed"));
      expect(
        within(sidebar).getByRole("button", { name: /Check the build.*Wakes.*2099/ }),
      ).toBeVisible();
    },
  );

  it("says why the host refused to snooze a checkout thread from its sidebar row", async () => {
    const codeApi: CheckoutThreadClient = {
      ...codes(),
      execute: vi.fn(async () => {
        throw { category: "invalid", message: "This thread is waiting on you." };
      }),
    };
    await renderCodeWorkspace(codeApi);
    const row = within(await screen.findByRole("navigation", { name: "Projects" })).getByRole(
      "button",
      { name: /Controller foundation/ },
    );
    await userEvent.click(
      within(row.closest("div")!).getByRole("button", { name: "Thread actions" }),
    );
    await userEvent.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
    await userEvent.click(
      await screen.findByRole("button", { name: /In 1 hour/ }, snoozeDialogWait),
    );

    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.checkout.snooze }),
      ),
    );
    expect(await screen.findByText("This thread is waiting on you.")).toBeVisible();
  });

  it("snoozes the checkout thread in front from the command palette", async () => {
    const codeApi: CheckoutThreadClient = {
      ...codes(),
      execute: vi.fn(async () => {
        throw { category: "invalid", message: "This thread is waiting on you." };
      }),
    };
    render(shell(codeApi));

    const projectsNav = await screen.findByRole("navigation", { name: "Projects" });
    await userEvent.click(
      within(projectsNav).getByRole("button", { name: /Controller foundation/ }),
    );
    await waitFor(() =>
      expect(
        within(projectsNav).getByRole("button", { name: /Controller foundation/ }),
      ).toHaveAttribute("aria-current", "page"),
    );
    await userEvent.keyboard("{Control>}k{/Control}");
    await userEvent.click(await screen.findByRole("option", { name: /^Snooze · Custom…/ }));
    const dialog = await screen.findByRole("dialog", { name: "Snooze until" }, snoozeDialogWait);
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(codeApi.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: THREAD_COMMAND.checkout.snooze }),
    );
    await userEvent.keyboard("{Control>}k{/Control}snooze");
    await userEvent.click(await screen.findByRole("option", { name: /^Snooze · In 1 hour/ }));

    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.checkout.snooze }),
      ),
    );
    expect(await screen.findByText("This thread is waiting on you.")).toBeVisible();
  });

  it("offers commands for the open Project worker when its sidebar row is hidden", async () => {
    const baseCodeApi = await projectConversationCodes();
    const codeApi: CheckoutThreadClient = {
      ...baseCodeApi,
      bootstrap: async () => ({ ...(await baseCodeApi.bootstrap()), runtime: [] }),
      navigation: async () => ({ ...(await baseCodeApi.navigation()), runtime: [] }),
    };
    const user = userEvent.setup();
    render(shell(codeApi, providersWithToolModel()));

    const sidebar = await screen.findByRole("navigation", { name: "Projects" });
    expect(
      within(sidebar).queryByRole("button", { name: /Fix updater retries/ }),
    ).not.toBeInTheDocument();
    await openSidebarProject(user, "Octant");
    // Nothing earlier in this file opens a Project, so the report arrives
    // only after on-demand loads that start one after another ("Opening page",
    // then the Project pane's "Loading workspace"). Measured cold, that took
    // 2.9 to 4.2 seconds after the click, past the one-second default wait, on
    // every run.
    const report = await screen.findByRole(
      "region",
      { name: "Project report" },
      { timeout: 10_000 },
    );
    await user.click(
      within(report).getByRole("button", { name: "Open Fix updater retries beside the Project" }),
    );
    const worker = await screen.findByRole("region", {
      name: "Workspace pane: Fix updater retries",
    });
    await user.click(within(worker).getByRole("textbox", { name: "Follow-up message" }));
    await user.keyboard("{Control>}k{/Control}");
    // The rows name no thread: they act on the one in front, which the pin
    // below proves by the thread it reaches.
    const pin = await screen.findByRole("option", { name: /^Pin.*Keep it at the top/ });
    expect(screen.getByRole("option", { name: /^Settle.*You are done with it/ })).toBeVisible();
    expect(screen.getByRole("option", { name: /^Snooze · Custom…/ })).toBeVisible();
    await user.click(pin);
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.pin,
          threadId: checkoutThreadId,
          pinned: true,
        }),
      ),
    );
  });

  it("offers no thread commands while a new thread is being drafted", async () => {
    render(shell(codes()));

    await screen.findByRole("navigation", { name: "Projects" });
    await userEvent.keyboard("{Control>}n{/Control}");
    // New thread asks for a Project first.
    await act(() => vi.dynamicImportSettled());
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    await userEvent.click(within(list).getByRole("option", { name: /Octant/ }));
    await act(() => vi.dynamicImportSettled());
    await screen.findByRole("region", { name: "New thread" });
    await userEvent.keyboard("{Control>}k{/Control}");
    await screen.findByRole("combobox", { name: "Search threads, Projects and commands" });

    expect(screen.getByRole("option", { name: /^Home/ })).toBeVisible();
    expect(screen.queryByRole("group", { name: "This thread" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /^Snooze · / })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /^Settle/ })).not.toBeInTheDocument();
  });

  it("shelves a snoozed checkout thread whose lifecycle still rests on waiting", async () => {
    const base = codes();
    const snoozedThreads = async () => {
      const listed = (await base.bootstrap()).threads[0];
      if (listed === undefined) throw new Error("The Code fixture listed no thread.");
      return [
        decodeThreadWithCheckout({
          ...listed,
          lifecycle: "waiting",
          snooze: { until: "2099-01-01T00:00:00.000Z", at: "2026-07-21T12:00:00.000Z" },
        }),
      ];
    };
    render(
      shell({
        ...base,
        bootstrap: vi.fn(async () => ({
          ...(await base.bootstrap()),
          threads: await snoozedThreads(),
        })),
        navigation: vi.fn(async () => ({
          threads: await snoozedThreads(),
          activity: [],
          runtime: [],
        })),
      }),
    );

    const shelf = within(await screen.findByRole("region", { name: "Snoozed" }));
    expect(shelf.getByRole("button", { name: "Snoozed 1" })).toBeVisible();
    // The shelf starts folded, and still shows the thread the window has open.
    expect(shelf.getByRole("button", { name: /Controller foundation/ })).toBeVisible();
  });

  it("says why the host refused to snooze a text thread from its sidebar row", async () => {
    const folderlessApi: FolderlessThreadClient = {
      ...chats(),
      execute: vi.fn(async () => {
        throw new FolderlessThreadClientFailure({
          category: "invalid",
          message: "This thread is waiting on you.",
        });
      }),
    };
    render(chatShell(folderlessApi));

    // The new-thread composer loads on demand and takes focus when it mounts.
    // Under CPU load that landed after the row's menu opened, moved focus out
    // of it and closed it, so Enter never reached Tomorrow (2 of 10 runs).
    // Let the composer settle first. The host holds threads, so the window
    // opens on Home and the composer mounts under it, where it cannot take
    // focus; Back puts it in front.
    await act(() => vi.dynamicImportSettled());
    await backFromLaunchHome();
    await screen.findByRole("textbox", { name: "First message" });

    // Snooze is not one of a row's inline actions, so it is reached by
    // right-click, the row's own menu.
    const row = within(await screen.findByRole("navigation", { name: "Projects" })).getByRole(
      "button",
      { name: /Older chat/ },
    );
    await userEvent.pointer({ target: row, keys: "[MouseRight]" });
    const snooze = await screen.findByRole("menuitem", { name: "Snooze" });
    act(() => snooze.focus());
    await userEvent.keyboard("{ArrowRight}");
    const tomorrow = await screen.findByRole("menuitem", { name: /^Tomorrow/ });
    act(() => tomorrow.focus());
    await userEvent.keyboard("{Enter}");

    await waitFor(() =>
      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.snooze }),
      ),
    );
    expect(await screen.findByText("This thread is waiting on you.")).toBeVisible();
  });

  /**
   * A row's own menu, on a Chat or a folder thread: Pin to sidebar, then Unpin
   * from sidebar once the host's answer reaches the row, then Archive, which
   * takes the row out of the list. Each goes out as that mode's own command.
   */
  async function pinsUnpinsAndArchivesFromRow(input: {
    readonly title: RegExp;
    readonly threadId: string;
    readonly pinCommand: typeof THREAD_COMMAND.text.pin | typeof THREAD_COMMAND.folder.pin;
    readonly archiveCommand:
      | typeof THREAD_COMMAND.text.changeLifecycle
      | typeof THREAD_COMMAND.folder.changeLifecycle;
    readonly execute: (...args: ReadonlyArray<never>) => unknown;
  }): Promise<void> {
    const openRowMenu = async () => {
      const sidebar = await screen.findByRole("navigation", { name: "Projects" });
      const row = await within(sidebar).findByRole("button", { name: input.title });
      await userEvent.pointer({ target: row, keys: "[MouseRight]" });
    };
    const sent = (pinned: boolean) =>
      expect(input.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: input.pinCommand, threadId: input.threadId, pinned }),
      );

    await openRowMenu();
    expect(await screen.findByRole("menuitem", { name: "Archive" })).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: "Pin to sidebar" }));
    await waitFor(() => sent(true));
    // The host accepted, so the change is announced with its Undo and no
    // refusal is shown.
    expect(await screen.findByRole("button", { name: "Undo" })).toBeVisible();
    expect(screen.queryByText(/cannot be pinned|has no pin/)).not.toBeInTheDocument();

    await openRowMenu();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Unpin from sidebar" }));
    await waitFor(() => sent(false));

    await openRowMenu();
    await screen.findByRole("menuitem", { name: "Pin to sidebar" });
    await userEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    await waitFor(() =>
      expect(input.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: input.archiveCommand,
          threadId: input.threadId,
          lifecycle: "archived",
        }),
      ),
    );
    await waitFor(() =>
      expect(
        within(screen.getByRole("navigation", { name: "Projects" })).queryByRole("button", {
          name: input.title,
        }),
      ).not.toBeInTheDocument(),
    );
  }

  it("pins, unpins and archives a text thread from its sidebar row", async () => {
    const base = chats();
    const listed = (await base.bootstrap()).threads[0];
    if (listed === undefined) throw new Error("The Chat fixture listed no thread.");
    // The host as the window sees it: one thread, whose pin and lifecycle the
    // commands change and every later read reports.
    let held = listed;
    const execute = vi.fn<FolderlessThreadClient["execute"]>(async (command) => {
      if (command.kind === THREAD_COMMAND.text.pin) {
        const { pinned: _pinned, ...unpinned } = held;
        held = decodeThreadWithoutFolder({
          ...unpinned,
          ...(command.pinned ? { pinned: true } : {}),
          version: held.version + 1,
        });
      } else if (command.kind === THREAD_COMMAND.text.changeLifecycle) {
        held = decodeThreadWithoutFolder({
          ...held,
          lifecycle: command.lifecycle,
          version: held.version + 1,
        });
      } else {
        throw new FolderlessThreadClientFailure({
          category: "invalid",
          message: "This fixture serves no such command.",
        });
      }
      return decodeFolderlessThreadCommandResult({ kind: "thread-updated", thread: held });
    });
    const folderlessApi: FolderlessThreadClient = {
      ...base,
      bootstrap: vi.fn(async () => ({
        ...(await base.bootstrap()),
        threads: held.lifecycle === "active" ? [held] : [],
      })),
      navigation: vi.fn(async () =>
        decodeFolderlessThreadNavigation({
          threads:
            held.lifecycle === "active"
              ? [
                  {
                    id: held.id,
                    title: held.title,
                    providerInstanceId: held.providerInstanceId,
                    updatedAt: held.updatedAt,
                    lastSequence: 0,
                    followUpOpen: false,
                    ...(held.pinned === true ? { pinned: true } : {}),
                  },
                ]
              : [],
        }),
      ),
      thread: vi.fn(async (threadId) => ({ ...(await base.thread(threadId)), thread: held })),
      execute,
    };
    render(chatShell(folderlessApi));
    // As above: let the new-thread composer take focus before a menu opens.
    await act(() => vi.dynamicImportSettled());
    await backFromLaunchHome();
    await screen.findByRole("textbox", { name: "First message" });

    await pinsUnpinsAndArchivesFromRow({
      title: /Older chat/,
      threadId: oldFolderlessThreadId,
      pinCommand: THREAD_COMMAND.text.pin,
      archiveCommand: THREAD_COMMAND.text.changeLifecycle,
      execute,
    });
  });

  it("pins, unpins and archives a folder thread from its sidebar row", async () => {
    let held = decodeThreadWithFolderGrant({
      id: folderThreadId,
      projectId: folderProjectId,
      title: "Draft brief",
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      version: 1,
      createdAt: "2026-07-26T09:30:00.000Z",
      updatedAt: "2026-07-26T09:30:00.000Z",
    });
    const listed = () => (held.lifecycle === "active" ? [held] : []);
    const execute = vi.fn<FolderThreadClient["execute"]>(async (command) => {
      if (command.kind === THREAD_COMMAND.folder.pin) {
        const { pinned: _pinned, ...unpinned } = held;
        held = decodeThreadWithFolderGrant({
          ...unpinned,
          ...(command.pinned ? { pinned: true } : {}),
          version: held.version + 1,
        });
      } else if (command.kind === THREAD_COMMAND.folder.changeLifecycle) {
        held = decodeThreadWithFolderGrant({
          ...held,
          lifecycle: command.lifecycle,
          version: held.version + 1,
        });
      } else {
        throw new Error("This fixture serves no such command.");
      }
      return decodeFolderThreadCommandResult({ kind: "thread-updated", thread: held });
    });
    const notServed = async (): Promise<never> => {
      throw new Error("This fixture serves no such read.");
    };
    const workApi: FolderThreadClient = {
      bootstrap: vi.fn(async () => decodeFolderThreadBootstrap({ threads: listed() })),
      navigation: vi.fn(async () =>
        decodeFolderThreadNavigation({ threads: listed(), runtime: [] }),
      ),
      execute,
      queryBoard: vi.fn(notServed),
      searchTranscript: vi.fn(notServed),
    };
    render(
      <App
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workShellBootstrap())}
        folderThreadClient={workApi}
      />,
    );
    await act(() => vi.dynamicImportSettled());

    await pinsUnpinsAndArchivesFromRow({
      title: /Draft brief/,
      threadId: folderThreadId,
      pinCommand: THREAD_COMMAND.folder.pin,
      archiveCommand: THREAD_COMMAND.folder.changeLifecycle,
      execute,
    });
  });

  it.each(["sidebar row", "Board card"])(
    "puts a folder thread's pin back when a Settle from its %s is undone, each command at the version the one before it left",
    async (place) => {
      const onBoard = place === "Board card";
      let held = decodeThreadWithFolderGrant({
        id: folderThreadId,
        projectId: folderProjectId,
        title: "Draft brief",
        lifecycle: "active",
        providerInstanceId: "90000000-0000-4000-8000-000000000001",
        modelId: "gpt-5",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        workingDirectory: ".",
        pinned: true,
        version: 1,
        createdAt: "2026-07-26T09:30:00.000Z",
        updatedAt: "2026-07-26T09:30:00.000Z",
      });
      const finishedCard = workBoardCard("01", "Draft brief", {
        threadId: folderThreadId,
        projectId: folderProjectId,
      });
      // The host's own check: a command that names an older version is refused.
      const execute = vi.fn<FolderThreadClient["execute"]>(async (command) => {
        if (!("expectedVersion" in command) || command.expectedVersion !== held.version) {
          throw new Error("folder thread changed; reload and retry.");
        }
        const { pinned: _pinned, completedAt: _completedAt, ...rest } = held;
        const version = held.version + 1;
        if (command.kind === THREAD_COMMAND.folder.complete) {
          // Settling drops the pin.
          held = decodeThreadWithFolderGrant({
            ...rest,
            completedAt: "2026-07-26T10:00:00.000Z",
            version,
          });
        } else if (command.kind === THREAD_COMMAND.folder.reopen) {
          held = decodeThreadWithFolderGrant({ ...rest, version });
        } else if (command.kind === THREAD_COMMAND.folder.pin) {
          held = decodeThreadWithFolderGrant({
            ...rest,
            ...(command.pinned ? { pinned: true } : {}),
            version,
          });
        } else {
          throw new Error("This fixture serves no such command.");
        }
        return decodeFolderThreadCommandResult({ kind: "thread-updated", thread: held });
      });
      const notServed = async (): Promise<never> => {
        throw new Error("This fixture serves no such read.");
      };
      const workApi: FolderThreadClient = {
        bootstrap: vi.fn(async () => decodeFolderThreadBootstrap({ threads: [held] })),
        navigation: vi.fn(async () =>
          decodeFolderThreadNavigation({ threads: [held], runtime: [] }),
        ),
        execute,
        // The host's Board leaves out a settled thread.
        queryBoard: vi.fn(async (query) =>
          decodeWorkBoardView({
            version: 1,
            query,
            cards: held.completedAt === undefined ? [finishedCard] : [],
            generatedAt: "2026-07-26T10:00:00.000Z",
          }),
        ),
        searchTranscript: vi.fn(notServed),
      };
      render(
        <App
          checkoutThreadClient={codes()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={folderProjects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providersWithToolModel()}
          shellClient={client(workShellBootstrap())}
          folderThreadClient={workApi}
        />,
      );
      await act(() => vi.dynamicImportSettled());

      if (onBoard) {
        await openMoreDestination(userEvent.setup(), "Board");
        expect(await screen.findByRole("region", { name: "Finished (1)" })).toBeVisible();
        await userEvent.click(screen.getByRole("button", { name: "Settle: Draft brief" }));
      } else {
        const sidebar = await screen.findByRole("navigation", { name: "Projects" });
        const row = await within(sidebar).findByRole("button", { name: /Draft brief/ });
        await userEvent.pointer({ target: row, keys: "[MouseRight]" });
        await userEvent.click(await screen.findByRole("menuitem", { name: "Settle" }));
      }
      await waitFor(() =>
        expect(execute).toHaveBeenCalledWith(
          expect.objectContaining({ kind: THREAD_COMMAND.folder.complete, expectedVersion: 1 }),
        ),
      );
      if (onBoard) {
        await waitFor(() =>
          expect(screen.queryByRole("region", { name: /^Finished/ })).not.toBeInTheDocument(),
        );
        expect(screen.getByRole("heading", { name: "Board" })).toHaveFocus();
      }

      await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() =>
        expect(execute).toHaveBeenLastCalledWith(
          expect.objectContaining({
            kind: THREAD_COMMAND.folder.pin,
            pinned: true,
            expectedVersion: 3,
          }),
        ),
      );
      expect(execute).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ kind: THREAD_COMMAND.folder.reopen, expectedVersion: 2 }),
      );
      await waitFor(() => expect(held).toMatchObject({ pinned: true, version: 4 }));
      expect(screen.queryByText("Work thread changed; reload and retry.")).not.toBeInTheDocument();
      if (onBoard) {
        expect(await screen.findByRole("region", { name: "Finished (1)" })).toBeVisible();
        expect(screen.getByRole("button", { name: "Settle: Draft brief" })).toBeVisible();
      }
    },
  );
});
