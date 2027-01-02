import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  AUTO_FIX_OFFER,
  MERGE_WHEN_READY_OFFER,
  PULL_REQUEST_HANDOFF_HEADING,
} from "@octant/domain/code-pull-request-switch-policy";
import {
  CheckoutThreadClientFailure,
  CheckoutThreadClientSnapshotRequiredError,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import {
  decodeCodeRelativePath,
  decodeUtcTimestamp,
  type CodeOperationCommand,
} from "@octant/contracts";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import type {
  CheckoutThreadBootstrap,
  CheckoutThreadCommand,
  CheckoutThreadCommandResult,
  CheckoutThreadNavigation,
  CheckoutThreadView,
} from "@octant/contracts/checkout-threads";
import type {
  CheckoutConversationPage,
  CheckoutConversationWindowRequest,
  CodeEvidenceBatchRequest,
} from "@octant/contracts";
import { foldCheckoutTurnUsage } from "@octant/domain";
import { decodeProjectId } from "@octant/contracts/projects";
import { STOPPED_BY_ANOTHER } from "@octant/domain/turn-outcome-words";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  forgetTypedComposerText,
  noteTypedComposerText,
  threadDraftScope,
} from "@octant/client-runtime/typed-composer-text";
import {
  createCheckoutThreadReadCursorStore,
  useCheckoutThreadController,
  type KeptCheckoutThread,
} from "./useCheckoutThreadController";
import { createComposerThreadDraftStore } from "../composer/composerThreadDraftStore";
import { sendLineNotesAsFollowUp } from "../dockModules/ReviewModule";
import { resumeStoppedPromptNow } from "./resumeStoppedPrompt";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { CheckoutSettingsView } from "./CheckoutSettingsView";
import { CheckoutWorkspace } from "./CheckoutWorkspace";
import DocumentModule from "../dockModules/DocumentModule";
import { DocumentComposerProvider, DocumentPaneActive } from "../preview/documentComposer";
import { buildChunk, buildManifest } from "../preview/previewViewTestModel";

const now = "2026-07-21T12:00:00.000Z";
const ids = {
  bindingRevision: "30000000-0000-4000-8000-000000000001",
  checkout: "40000000-0000-4000-8000-000000000001",
  project: decodeProjectId("20000000-0000-4000-8000-000000000001"),
  provider: "50000000-0000-4000-8000-000000000001",
  thread: "10000000-0000-4000-8000-000000000001" as ThreadId,
} as const;
const repositoryId = `repo_${"a".repeat(64)}`;

describe("useCheckoutThreadController", () => {
  it("keeps execute stable across controller state updates", async () => {
    const client = fakeClient();
    const { result } = renderHook(() => useCheckoutThreadController({ client }));

    const execute = result.current.execute;
    await act(async () => {
      await result.current.execute({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: 1 as never,
        defaultExecutionPolicy: "approval-gated",
        defaultPermissionPersistence: "current-session",
      });
    });

    expect(result.current.execute).toBe(execute);
  });

  it("asks the host what a coordinator's places change, and saves them on the version they were shown at", async () => {
    const places = { projectIds: [], folders: [] };
    const sent: CheckoutThreadCommand[] = [];
    const client = fakeClient({
      execute: vi.fn(
        async (command: CheckoutThreadCommand): Promise<CheckoutThreadCommandResult> => {
          sent.push(command);
          if (command.kind === THREAD_COMMAND.checkout.previewCoordinatorChange) {
            return {
              kind: "coordinator-change-previewed",
              threadId: command.threadId,
              digest: "a".repeat(64),
              effects: [],
            } as CheckoutThreadCommandResult;
          }
          throw { category: "stale", message: "State changed. Reload and try again." };
        },
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());
    const threadId = result.current.bootstrap!.threads[0]!.id;
    await act(async () => {
      expect(
        await result.current.previewThreadCoordinatorChange(threadId, { kind: "scope", places }),
      ).toEqual({ status: "ready", digest: "a".repeat(64), effects: [] });
      // An older version than the list holds now: the host refuses it, not this window.
      expect(
        await result.current.setThreadCoordinatorScope(
          threadId,
          places,
          "a".repeat(64),
          77 as never,
        ),
      ).toEqual({ status: "refused", message: "State changed. Reload and try again." });
    });
    expect(sent).toMatchObject([
      { kind: THREAD_COMMAND.checkout.previewCoordinatorChange, expectedVersion: 1 },
      {
        kind: THREAD_COMMAND.checkout.setCoordinatorScope,
        expectedVersion: 77,
        previewDigest: "a".repeat(64),
        places,
      },
    ]);
  });

  it("puts reviewed threads under a coordinator and hands one back, at the versions they stand at", async () => {
    const lead = {
      ...bootstrap(1).threads[0]!,
      id: "40000000-0000-4000-8000-0000000000c1" as never,
      title: "Release train",
      coordinator: true as const,
    };
    const started = bootstrap(1);
    const direction = {
      directionId: "90000000-0000-4000-8000-000000000001",
      coordinatorThreadId: lead.id,
      since: "2026-12-29T10:00:00.000Z",
      wake: true,
    };
    const directed = (version: number, directionId = direction.directionId, wake = true) => ({
      ...started.threads[0]!,
      version: version as never,
      coordinatorDirection: { ...direction, directionId, wake } as never,
    });
    const sent: CheckoutThreadCommand[] = [];
    let listed: ReadonlyArray<unknown> = [started.threads[0]!, lead];
    let refuseHandBacks = 0;
    let nextVersion = 2;
    let nextDirection = direction.directionId;
    let wakeAtRetry = true;
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({ ...started, threads: listed }) as never),
      execute: vi.fn(
        async (command: CheckoutThreadCommand): Promise<CheckoutThreadCommandResult> => {
          sent.push(command);
          if (command.kind === THREAD_COMMAND.checkout.previewDirection) {
            return {
              kind: "thread-direction-previewed",
              threadId: lead.id,
              version: 41,
              wake: "available",
              threads: [{ status: "eligible", threadId: ids.thread, version: 1, state: "working" }],
            } as unknown as CheckoutThreadCommandResult;
          }
          if (command.kind === THREAD_COMMAND.checkout.directThreads) {
            return {
              kind: "threads-directed",
              threadId: lead.id,
              threads: [directed(nextVersion)],
            } as unknown as CheckoutThreadCommandResult;
          }
          if (refuseHandBacks > 0) {
            refuseHandBacks -= 1;
            listed = [directed(nextVersion + 3, nextDirection, wakeAtRetry), lead];
            throw { category: "stale", message: "State changed. Reload and try again." };
          }
          const { coordinatorDirection: _ended, ...own } = directed(6);
          return { kind: "thread-updated", thread: own } as unknown as CheckoutThreadCommandResult;
        },
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());
    const row = () => result.current.navigation.find((thread) => thread.threadId === ids.thread);
    expect(row()).toMatchObject({ coordinatable: true });
    const leads = () =>
      result.current.navigation.filter((thread) => thread.takesThreads).map((t) => t.threadId);
    expect(leads()).toEqual([lead.id]);

    await act(async () => {
      expect(await result.current.previewThreadDirection(lead.id, [ids.thread])).toEqual({
        status: "ready",
        version: 41,
        wake: "available",
        threads: [{ status: "eligible", threadId: ids.thread, version: 1, state: "working" }],
      });
    });
    // A review grants nothing.
    expect(row()?.directorThreadId).toBeUndefined();
    await act(async () => {
      const outcome = await result.current.directThreads(
        { id: lead.id, version: 41 as never },
        [{ threadId: ids.thread, expectedVersion: 1 as never }],
        true,
      );
      expect(outcome.status).toBe("ok");
    });
    // The version the person reviewed, though the list holds another.
    expect(sent.at(-1)).toMatchObject({ threadId: lead.id, expectedVersion: 41 });
    expect(row()).toMatchObject({ directorThreadId: lead.id, directionWake: true });
    expect(row()?.coordinatable).toBeUndefined();

    // Another direction than the one the person saw is never ended for them.
    await act(async () => {
      expect(await result.current.handBackThread(ids.thread, "another")).toEqual({
        status: "refused",
        message: "That coordinator no longer directs this thread.",
      });
    });
    expect(sent).toHaveLength(2);
    // The thread worked on and another window switched its waking off, so the same
    // hand back goes again, and tells the direction as that send ended it.
    refuseHandBacks = 1;
    wakeAtRetry = false;
    await act(async () => {
      expect(await result.current.handBackThread(ids.thread)).toMatchObject({
        status: "ok",
        version: 6,
        direction: { directionId: direction.directionId, wake: false },
      });
    });
    expect(sent.slice(2)).toMatchObject([
      { kind: THREAD_COMMAND.checkout.handBack, threadId: ids.thread, expectedVersion: 2 },
      { kind: THREAD_COMMAND.checkout.handBack, threadId: ids.thread, expectedVersion: 5 },
    ]);
    await waitFor(() => expect(row()?.directorThreadId).toBeUndefined());

    // Directed anew while the hand back was on its way: that is another decision.
    nextVersion = 7;
    await act(async () => {
      await result.current.directThreads({ id: lead.id, version: 41 as never }, [], false);
    });
    refuseHandBacks = 1;
    nextDirection = "90000000-0000-4000-8000-000000000002";
    const before = sent.length;
    await act(async () => {
      expect((await result.current.handBackThread(ids.thread)).status).toBe("refused");
    });
    expect(sent).toHaveLength(before + 1);
  });

  it("preserves bootstrap after retrieving worktree remote facts", async () => {
    const client = fakeClient({
      execute: vi.fn(
        async (command: CheckoutThreadCommand): Promise<CheckoutThreadCommandResult> => {
          if (command.kind === "get-worktree-remote-facts") {
            return {
              kind: "worktree-remote-facts-retrieved",
              projectId: command.projectId,
              facts: { remotes: ["origin"], defaultRemote: "origin" },
            };
          }
          return command as unknown as CheckoutThreadCommandResult;
        },
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    await act(async () => {
      await result.current.execute({ kind: "get-worktree-remote-facts", projectId: ids.project });
    });

    expect(result.current.bootstrap).toBeDefined();
  });

  it("preserves bootstrap after listing worktree refs", async () => {
    // The composer lists refs as soon as a Project is chosen. A result the
    // bootstrap reducer did not name fell out of its switch and returned
    // undefined, erasing everything Code had loaded while the controller went
    // on reporting "ready" — so the composer refused every thread afterwards
    // with nothing to point at.
    const client = fakeClient({
      execute: vi.fn(
        async (command: CheckoutThreadCommand): Promise<CheckoutThreadCommandResult> => {
          if (command.kind === "list-code-worktree-refs") {
            return {
              kind: "worktree-refs-listed",
              projectId: command.projectId,
              refs: [],
            };
          }
          return command as unknown as CheckoutThreadCommandResult;
        },
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    await act(async () => {
      await result.current.execute({ kind: "list-code-worktree-refs", projectId: ids.project });
    });

    expect(result.current.bootstrap).toBeDefined();
  });

  it("keeps bootstrap when a result kind the reducer does not name arrives", async () => {
    // The guard that matters is the fallthrough itself: a host one version
    // ahead can answer with a kind this renderer has never heard of, and that
    // must leave Code's loaded state alone rather than wipe it.
    const client = fakeClient({
      execute: vi.fn(
        async (): Promise<CheckoutThreadCommandResult> =>
          ({
            kind: "a-kind-this-renderer-has-never-heard-of",
          }) as unknown as CheckoutThreadCommandResult,
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    await act(async () => {
      await result.current.execute({ kind: "list-code-worktree-refs", projectId: ids.project });
    });

    expect(result.current.bootstrap).toBeDefined();
  });

  it("updates new-thread defaults with the observed settings version", async () => {
    const client = fakeClient({
      execute: vi.fn(
        async () =>
          ({
            kind: "settings-updated",
            settings: {
              ...bootstrap().settings,
              defaultExecutionPolicy: "plan",
              version: 2,
            },
          }) as never,
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await result.current.updateSettings({
        defaultExecutionPolicy: "plan",
        defaultPermissionPersistence: "current-session",
      });
    });
    expect(client.execute).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.checkout.updateSettings,
      expectedVersion: 1,
      defaultExecutionPolicy: "plan",
      defaultPermissionPersistence: "current-session",
      // The level is kept in two fields, which are always sent together.
      defaultAutoApprove: false,
    });
    expect(result.current.bootstrap?.settings.defaultExecutionPolicy).toBe("plan");
  });

  it("keeps another window's access level when a change here meets its newer save", async () => {
    const saved = {
      ...bootstrap().settings,
      defaultExecutionPolicy: "plan" as const,
      version: 2 as never,
    };
    const execute = vi
      .fn()
      .mockRejectedValueOnce({ category: "stale", message: "Reload first." })
      .mockResolvedValue({
        kind: "settings-updated",
        settings: { ...saved, defaultPermissionPersistence: "current-session", version: 3 },
      });
    const client = fakeClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce(bootstrap())
        .mockResolvedValue({ ...bootstrap(), settings: saved }),
      execute,
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = result.current.bootstrap!.settings;
    await act(async () => {
      expect(
        await result.current.updateSettings({
          defaultExecutionPolicy: before.defaultExecutionPolicy,
          defaultPermissionPersistence: before.defaultPermissionPersistence,
          passCloudCredentialsToRuns: true,
        } as never),
      ).toBe(true);
    });
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expectedVersion: 2,
        defaultExecutionPolicy: "plan",
        passCloudCredentialsToRuns: true,
      }),
    );
  });

  it.each([
    ["Auto", { defaultExecutionPolicy: "approval-gated", defaultAutoApprove: true }],
    ["Ask first", { defaultExecutionPolicy: "approval-gated", defaultAutoApprove: false }],
  ] as const)(
    "saves %s as it was picked when another window saved Full access meanwhile",
    async (_level, picked) => {
      const saved = {
        ...bootstrap().settings,
        defaultExecutionPolicy: "full-access" as const,
        version: 2 as never,
      };
      const execute = vi
        .fn()
        .mockRejectedValueOnce({ category: "stale", message: "Reload first." })
        .mockResolvedValue({ kind: "settings-updated", settings: { ...saved, version: 3 } });
      const opened = {
        ...bootstrap(),
        settings: {
          ...bootstrap().settings,
          defaultExecutionPolicy: "approval-gated" as const,
        },
      };
      const client = fakeClient({
        bootstrap: vi
          .fn()
          .mockResolvedValueOnce(opened)
          .mockResolvedValue({ ...opened, settings: saved }),
        execute,
      });
      const { result } = renderHook(() => useCheckoutThreadController({ client }));
      await waitFor(() => expect(result.current.status).toBe("ready"));
      await act(async () => {
        expect(
          await result.current.updateSettings({
            defaultPermissionPersistence: opened.settings.defaultPermissionPersistence,
            ...picked,
          } as never),
        ).toBe(true);
      });
      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({ expectedVersion: 2, ...picked }),
      );
    },
  );

  describe("Code settings changed twice before the first change is saved", () => {
    /** A host that refuses a change made on settings it no longer holds, and answers when told to. */
    function slowSettingsHost(held: Partial<CheckoutThreadBootstrap["settings"]>) {
      let saved = { ...bootstrap().settings, ...held };
      const waiting: Array<() => void> = [];
      const client = fakeClient({
        bootstrap: vi.fn(async () => ({ ...bootstrap(), settings: saved })),
        execute: vi.fn(async (command: CheckoutThreadCommand) => {
          await new Promise<void>((resolve) => waiting.push(resolve));
          if (command.kind !== THREAD_COMMAND.checkout.updateSettings)
            throw new Error("unexpected");
          const { kind: _kind, expectedVersion, externalEditor, ...change } = command;
          if (expectedVersion !== saved.version) {
            throw { category: "stale", message: "Settings changed. Reload and try again." };
          }
          const { externalEditor: _dropped, ...rest } = saved;
          saved = {
            ...rest,
            ...(externalEditor === undefined ? {} : { externalEditor }),
            ...change,
            version: Number(saved.version) + 1,
          } as unknown as typeof saved;
          return { kind: "settings-updated", settings: saved } as CheckoutThreadCommandResult;
        }),
      });
      const answerAll = async () => {
        for (let round = 0; round < 12; round += 1) {
          await act(async () => waiting.splice(0).forEach((answer) => answer()));
        }
      };
      return { client, saved: () => saved, answerAll };
    }
    function SettingsPage(props: {
      readonly client: CheckoutThreadClient;
      readonly part: "threads" | "editor";
    }) {
      const controller = useCheckoutThreadController({ client: props.client });
      return controller.bootstrap === undefined ? null : (
        <CheckoutSettingsView
          onUpdate={controller.updateSettings}
          part={props.part}
          settings={controller.bootstrap.settings}
        />
      );
    }

    it("stores the access level just picked, not a mix with the one before it", async () => {
      const host = slowSettingsHost({ defaultAutoApprove: true });
      const user = userEvent.setup();
      render(<SettingsPage client={host.client} part="threads" />);

      await chooseSelectFieldOption(
        user,
        await screen.findByRole("combobox", { name: "Default access" }),
        "Accept edits",
      );
      await user.click(screen.getByRole("switch", { name: "Continue after restart" }));
      await host.answerAll();

      expect(host.saved()).toMatchObject({
        defaultExecutionPolicy: "auto-accept-edits",
        defaultAutoApprove: false,
        restartContinuation: false,
      });
      expect(screen.getByRole("combobox", { name: "Default access" })).toHaveTextContent(
        "Accept edits",
      );
    });

    it("saves a switch as it was left when it is turned off and on again", async () => {
      const host = slowSettingsHost({});
      const user = userEvent.setup();
      render(<SettingsPage client={host.client} part="threads" />);

      for (const name of ["Continue after restart", "Require a Git repository"]) {
        const control = await screen.findByRole("switch", { name });
        await user.click(control);
        await user.click(control);
        await host.answerAll();
        expect(control).toBeChecked();
      }

      expect(host.saved()).toMatchObject({ restartContinuation: true, requireGitRepository: true });
      expect(screen.queryByText("Thread settings could not be saved.")).toBeNull();
    });
  });

  it("keeps the external editor when a change does not name one, and removes it when asked", async () => {
    const externalEditor = { executable: "/usr/local/bin/code", arguments: ["--goto"] };
    const held = { ...bootstrap(), settings: { ...bootstrap().settings, externalEditor } };
    const execute = vi.fn(async () => ({
      kind: "settings-updated" as const,
      settings: held.settings,
    }));
    const client = fakeClient({
      bootstrap: vi.fn(async () => held),
      execute: execute as never,
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const access = {
      defaultExecutionPolicy: held.settings.defaultExecutionPolicy,
      defaultPermissionPersistence: held.settings.defaultPermissionPersistence,
    };

    await act(() => result.current.updateSettings({ ...access, restartContinuation: false }));
    expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ externalEditor }));

    await act(() => result.current.updateSettings({ ...access, externalEditor: null }));
    expect(execute).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ externalEditor: expect.anything() }),
    );
  });

  it("keeps the thread list available after the host refuses one command", async () => {
    const client = fakeClient({
      execute: vi.fn().mockRejectedValue({
        category: "unavailable",
        message: "This folder is not a Git repository.",
      }),
    });
    const { result, unmount } = renderHook(() => useCheckoutThreadController({ client }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await result.current.execute({
        kind: "list-code-worktree-refs",
        projectId: ids.project,
      });
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.errorMessage).toBe("This folder is not a Git repository.");
    unmount();
  });

  it("shows no failure when an older host does not know the branch name reads", async () => {
    const client = fakeClient({
      execute: vi.fn().mockRejectedValue({
        category: "invalid",
        message: "The Code command is invalid.",
      }),
    });
    const { result, unmount } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.execute({
        kind: "list-code-worktree-branch-names",
        projectId: ids.project,
      });
    });

    expect(result.current.errorMessage).toBeUndefined();
    expect(result.current.status).toBe("ready");
    unmount();
  });

  it("marks Code disconnected after a command transport failure", async () => {
    const client = fakeClient({
      execute: vi.fn().mockRejectedValue({
        category: "disconnected",
        message: "Octant Code service is unavailable.",
      }),
    });
    const { result, unmount } = renderHook(() => useCheckoutThreadController({ client }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => {
      await result.current.execute({
        kind: "list-code-worktree-refs",
        projectId: ids.project,
      });
    });

    expect(result.current.status).toBe("disconnected");
    expect(result.current.errorMessage).toBe("Octant Code service is unavailable.");
    unmount();
  });

  it("returns the server-resolved worktree source preview without projecting it and forwards the signal", async () => {
    const previewed = {
      kind: "worktree-source-previewed",
      preview: {
        kind: "origin",
        remoteName: "origin",
        branch: "development",
        resolvedHead: "a".repeat(40),
        fetchedAt: now,
      },
    } as never;
    const client = fakeClient({ execute: vi.fn(async () => previewed) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = result.current.bootstrap;
    const signal = new AbortController().signal;

    let returned: CheckoutThreadCommandResult | undefined;
    await act(async () => {
      returned = await result.current.execute(
        {
          kind: "preview-code-worktree-source",
          projectId: ids.project,
          bindingRevisionId: ids.bindingRevision,
          repositoryId,
          refIntent: "refs/heads/development",
          startFromOrigin: true,
          remoteName: "origin",
        } as CheckoutThreadCommand,
        signal,
      );
    });

    expect(returned).toEqual(previewed);
    expect(client.execute).toHaveBeenCalledWith(expect.any(Object), signal);
    expect(result.current.bootstrap).toEqual(before);
  });

  it("returns a created thread without waiting for another navigation snapshot", async () => {
    const snapshot = vi
      .fn()
      .mockResolvedValueOnce(bootstrap())
      .mockImplementation(() => new Promise<CheckoutThreadBootstrap>(() => {}));
    const created: CheckoutThreadCommandResult = { kind: "thread-created", thread: thread(2) };
    const client = fakeClient({ bootstrap: snapshot, execute: vi.fn(async () => created) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    let returned: CheckoutThreadCommandResult | undefined;
    await act(async () => {
      void result.current
        .execute({ kind: THREAD_COMMAND.checkout.create, thread: thread(2) })
        .then((value) => {
          returned = value;
        });
    });
    expect(returned).toEqual(created);
    expect(result.current.status).toBe("ready");
    expect(result.current.bootstrap?.threads).toContainEqual(created.thread);
  });

  it("projects a managed-thread-created result into both threads and checkouts", async () => {
    const managedCheckoutId = "40000000-0000-4000-8000-000000000009";
    const managedCheckout = {
      id: managedCheckoutId as never,
      repositoryId: repositoryId as never,
      kind: "managed-worktree",
      availability: "available",
      head: { kind: "branch", name: "octant/managed" as never, oid: "a".repeat(40) as never },
      ownershipReceiptId: "50000000-0000-4000-8000-000000000009" as never,
      observedAt: now as never,
    };
    const managedThread = { ...thread(1), checkoutId: managedCheckoutId as never };
    const client = fakeClient({
      execute: vi.fn(
        async () =>
          ({
            kind: "managed-thread-created",
            thread: managedThread,
            checkout: managedCheckout,
            provenance: {
              receiptId: "50000000-0000-4000-8000-000000000009",
              mode: "origin",
              branch: "development",
              resolvedHead: "a".repeat(40),
              remoteName: "origin",
              fetchedAt: now,
            },
          }) as never,
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let returned: CheckoutThreadCommandResult | undefined;
    await act(async () => {
      returned = await result.current.execute({
        kind: THREAD_COMMAND.checkout.createManaged,
      } as unknown as CheckoutThreadCommand);
    });

    expect(returned?.kind).toBe("managed-thread-created");
    expect(result.current.bootstrap?.checkouts.some((c) => c.id === managedCheckoutId)).toBe(true);
    expect(result.current.bootstrap?.threads.some((t) => t.checkoutId === managedCheckoutId)).toBe(
      true,
    );
  });

  it("puts a rebound thread on its new checkout so the fail-closed banner clears", async () => {
    const reboundCheckoutId = "40000000-0000-4000-8000-000000000011";
    const reboundCheckout = {
      id: reboundCheckoutId as never,
      repositoryId: repositoryId as never,
      kind: "existing-worktree",
      availability: "available",
      head: { kind: "branch", name: "development" as never, oid: "b".repeat(40) as never },
      observedAt: now as never,
    };
    const client = fakeClient({
      execute: vi.fn(
        async () =>
          ({
            kind: "thread-checkout-rebind",
            threadId: thread(1).id,
            outcome: {
              status: "rebound",
              thread: { ...thread(1), checkoutId: reboundCheckoutId as never, version: 2 },
              checkout: reboundCheckout,
            },
          }) as never,
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.rebindThreadCheckout(thread(1).id);
    });

    expect(outcome).toMatchObject({ status: "rebound" });
    expect(result.current.bootstrap?.checkouts.some((c) => c.id === reboundCheckoutId)).toBe(true);
    expect(result.current.bootstrap?.threads.some((t) => t.checkoutId === reboundCheckoutId)).toBe(
      true,
    );
  });

  it("leaves the projection alone when the host refuses to rebind", async () => {
    const client = fakeClient({
      execute: vi.fn(
        async () =>
          ({
            kind: "thread-checkout-rebind",
            threadId: thread(1).id,
            outcome: { status: "refused", reason: "already-bound" },
          }) as never,
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const before = result.current.bootstrap;

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.rebindThreadCheckout(thread(1).id);
    });

    expect(outcome).toEqual({ status: "refused", reason: "already-bound" });
    expect(result.current.bootstrap).toEqual(before);
  });

  it("F4: exposes the typed actionable failure from a rejected managed creation", async () => {
    const client = fakeClient({
      execute: vi.fn(async () => {
        throw {
          category: "conflict",
          message:
            "The delivery branch already exists. Choose a different delivery branch and retry.",
        };
      }),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let returned: CheckoutThreadCommandResult | undefined;
    await act(async () => {
      returned = await result.current.execute({
        kind: THREAD_COMMAND.checkout.createManaged,
      } as unknown as CheckoutThreadCommand);
    });

    expect(returned).toBeUndefined();
    expect(result.current.lastExecuteError.current).toEqual({
      category: "conflict",
      message: "The delivery branch already exists. Choose a different delivery branch and retry.",
    });
  });

  it("installs a server-prepared checkout before thread creation", async () => {
    const prepared = { ...checkout(), id: "40000000-0000-4000-8000-000000000002" as never };
    const client = fakeClient({
      execute: vi.fn(
        async () =>
          ({
            kind: "checkout-prepared",
            bindingRevisionId: ids.bindingRevision,
            checkout: prepared,
          }) as never,
      ),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.execute({
        kind: "prepare-code-project-checkout",
        projectId: ids.project as never,
      });
    });

    expect(result.current.bootstrap?.checkouts).toContainEqual(prepared);
  });

  it("asks the host to fork a thread at the chosen answer and returns the fork it created", async () => {
    const fork = { ...thread(1), id: "30000000-0000-4000-8000-000000000099" as never };
    const execute = vi.fn(async (command: CheckoutThreadCommand) =>
      command.kind === THREAD_COMMAND.checkout.fork
        ? ({
            kind: "managed-thread-created",
            thread: { ...fork, id: command.threadId },
            checkout: { ...checkout(), id: "40000000-0000-4000-8000-000000000009" },
            provenance: {
              receiptId: "receipt",
              mode: "local",
              branch: "main",
              resolvedHead: "a".repeat(40),
            },
          } as never)
        : ({ kind: "unhandled" } as never),
    );
    const client = fakeClient({ execute });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let forked: unknown;
    await act(async () => {
      forked = await result.current.forkThread({
        threadId: ids.thread,
        throughOperationId: "70000000-0000-4000-8000-000000000001",
        title: "Controller foundation (fork)",
      });
    });

    const sent = execute.mock.calls.map(([command]) => command);
    // The renderer names only the point; the host picks the files and worktree.
    expect(sent).toContainEqual(
      expect.objectContaining({
        kind: THREAD_COMMAND.checkout.fork,
        sourceThreadId: ids.thread,
        throughOperationId: "70000000-0000-4000-8000-000000000001",
        title: "Controller foundation (fork)",
      }),
    );
    const command = sent.find((entry) => entry.kind === THREAD_COMMAND.checkout.fork) as never as {
      threadId: string;
    };
    expect(String(command.threadId)).not.toBe(String(ids.thread));
    expect(String((forked as { id: string }).id)).toBe(String(command.threadId));
    // Forking is additive: nothing creates a thread on the source's checkout.
    expect(sent.some((entry) => entry.kind === THREAD_COMMAND.checkout.create)).toBe(false);
  });

  it("asks the host to merge a fork back through the chosen reply and returns its answer", async () => {
    const execute = vi.fn(async (command: CheckoutThreadCommand) =>
      command.kind === THREAD_COMMAND.checkout.mergeForkContext
        ? ({
            kind: "fork-context-merge",
            threadId: command.threadId,
            outcome: { status: "refused", reason: "already-merged" },
          } as never)
        : ({ kind: "unhandled" } as never),
    );
    const client = fakeClient({ execute });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.mergeForkContext({
        threadId: ids.thread,
        throughOperationId: "70000000-0000-4000-8000-000000000001",
      });
    });

    expect(execute.mock.calls.map(([command]) => command)).toContainEqual({
      kind: THREAD_COMMAND.checkout.mergeForkContext,
      threadId: ids.thread,
      throughOperationId: "70000000-0000-4000-8000-000000000001",
    });
    expect(outcome).toEqual({ status: "refused", reason: "already-merged" });
  });

  it("bootstraps authoritative navigation and activates a thread through checkoutThreadClient only", async () => {
    const client = fakeClient();
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    expect(result.current.navigation).toEqual([
      expect.objectContaining({
        lifecycle: "active",
        projectId: ids.project,
        threadId: ids.thread,
        title: "Controller foundation",
      }),
    ]);
    // One read for navigation, and one that records the activity activating
    // the thread has just put on screen. Nothing else fetches.
    await waitFor(() => expect(client.bootstrap).toHaveBeenCalledTimes(2));
    expect(client.thread).toHaveBeenCalledWith(ids.thread, expect.any(AbortSignal));
    expect(client.thread).toHaveBeenCalledTimes(1);
    expect(client.subscribe).toHaveBeenCalledWith(ids.thread, 1, expect.any(AbortSignal));
    unmount();
  });

  it("does not refetch an unchanged thread after a finite empty replay", async () => {
    const client = fakeClient({ subscribe: vi.fn(async function* () {}) });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() => expect(client.subscribe).toHaveBeenCalledOnce());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(client.thread).toHaveBeenCalledOnce();
    unmount();
  });

  it("keeps the active view's identity stable across unchanged navigation polls", async () => {
    // Every navigation refresh hands back freshly decoded checkout and thread
    // objects even when nothing on the host changed. Rebuilding the active
    // view from those on every tick would rerender any surface watching it on
    // a timer, for data that never moved.
    const bootstrapRead = vi.fn(async () => bootstrap());
    const client = fakeClient({ bootstrap: bootstrapRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        reconnectDelayMs: 60_000,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    const firstView = result.current.activeView;

    await waitFor(() => expect(bootstrapRead.mock.calls.length).toBeGreaterThan(2));
    expect(result.current.activeView).toBe(firstView);
    unmount();
  });

  it.each(["gap", "ended"])(
    "holds a dirty Office edit through an idle Code stream %s until the transcript recovers",
    async (reason) => {
      const user = userEvent.setup();
      const drop = Promise.withResolvers<void>();
      const recovered = Promise.withResolvers<CheckoutThreadView>();
      const transcript = Promise.withResolvers<CheckoutConversationPage>();
      const empty = await fakeClient().conversation(
        ids.thread,
        0,
        50,
        new AbortController().signal,
      );
      const client = fakeClient({
        subscribe: vi.fn(async function* () {
          await drop.promise;
          if (reason === "gap")
            throw new CheckoutThreadClientSnapshotRequiredError(ids.thread, 1, 3);
          yield* [];
        }),
        thread: vi.fn().mockResolvedValueOnce(view(1)).mockReturnValue(recovered.promise),
        conversation: vi.fn().mockResolvedValueOnce(empty).mockReturnValue(transcript.promise),
      });
      function Pane() {
        const controller = useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        });
        return <CheckoutWorkspace controller={controller} threadId={ids.thread} />;
      }
      const base = buildManifest({
        kind: "document",
        displayName: "Draft.docx",
        bounds: { blocks: 1 },
      });
      const target = { ...base.target, projectId: ids.project, checkoutThreadId: ids.thread };
      const manifest = { ...base, target };
      const chunk = buildChunk({
        kind: "document",
        sequence: 0,
        descriptor: { kind: "document", blockIndex: 0 },
        payload: { kind: "document", text: "Draft" },
        isFinal: true,
      });
      const text = vi.fn().mockResolvedValue({
        kind: "ready",
        text: "Draft",
        fileKey: manifest.sourceVersion.contentSha256,
        revision: "1".repeat(64),
      });
      render(
        <DocumentComposerProvider scope="checkout">
          <DocumentPaneActive value={true}>
            <Pane />
          </DocumentPaneActive>
          <DocumentModule
            subject={{
              mode: "code",
              projectId: ids.project,
              threadId: ids.thread,
              checkoutId: checkout().id,
            }}
            localDocuments={[
              { target, origin: "Local", checkoutPath: decodeCodeRelativePath(target.displayName) },
            ]}
            previewClient={{
              open: vi.fn().mockResolvedValue({ kind: "limited-fidelity", manifest }),
              readChunks: vi.fn().mockResolvedValue({ kind: "chunks", chunks: [chunk] }),
              cancel: vi.fn(),
              refresh: vi.fn(),
              handoff: vi.fn(),
              text,
            }}
            onOpenFile={vi.fn()}
          />
        </DocumentComposerProvider>,
      );
      await user.click(await screen.findByRole("button", { name: "Edit paragraph 1" }));
      const draft = await screen.findByRole("textbox", { name: "Proposed change" });
      await user.type(draft, " pending");
      const save = () => screen.getByRole("button", { name: "Save" });
      expect(save()).toBeEnabled();
      await act(async () => drop.resolve());
      expect(save()).toBeDisabled();
      await act(async () => recovered.resolve(view(3)));
      expect(client.conversation).toHaveBeenCalledTimes(2);
      expect(save()).toBeDisabled();
      await user.keyboard("{Control>}{Enter}{/Control}");
      expect(text).toHaveBeenCalledTimes(1);
      await act(async () => transcript.resolve(empty));
      await waitFor(() => expect(save()).toBeEnabled());
      expect(draft).toHaveValue("Draft pending");
    },
  );

  it("recovers a replay gap from a snapshot without dropping the pending draft", async () => {
    const gap = deferred<void>();
    const recovered = view(2);
    const client = fakeClient({
      subscribe: vi.fn(() => gapStream(gap.promise)),
      thread: vi.fn().mockResolvedValueOnce(view(1)).mockResolvedValue(recovered),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(1));

    act(() => result.current.setPendingDraft("Keep this prompt"));
    await act(async () => gap.resolve());

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(2));
    expect(result.current.pendingDraft).toBe("Keep this prompt");
    expect(client.thread).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("a burst of thread events keeps the live stream open and reads the thread only for events the last read did not cover", async () => {
    const gate = deferred<void>();
    async function* burstStream(signal: AbortSignal) {
      await gate.promise;
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      yield {
        threadId: ids.thread,
        sequence: 3,
        event: { kind: "thread-updated", thread: thread(3) },
      } as never;
      yield* idleStream(signal);
    }
    const client = fakeClient({
      subscribe: vi.fn((_id, _cursor, signal) => burstStream(signal)),
      thread: vi.fn().mockResolvedValueOnce(view(1)).mockResolvedValue(view(3)),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(1));
    await act(async () => gate.resolve());

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(3));
    // The list was last read before the burst.
    expect(result.current.activeView?.thread.version).toBe(3);
    expect(client.subscribe).toHaveBeenCalledOnce();
    expect(client.thread).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("keeps the open thread as it is now when a list asked for before it changed answers late", async () => {
    const changed = deferred<void>();
    async function* changedStream(signal: AbortSignal) {
      await changed.promise;
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      yield* idleStream(signal);
    }
    const lateList = deferred<CheckoutThreadNavigation>();
    const client = fakeClient({
      navigation: vi.fn(() => lateList.promise),
      subscribe: vi.fn((_id, _cursor, signal) => changedStream(signal)),
      thread: vi.fn().mockResolvedValueOnce(view(1)).mockResolvedValue(view(2)),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 0,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(1));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    act(() => result.current.markThreadRead(ids.thread));
    await act(async () => changed.resolve());
    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(2));
    const { threads, activity, runtime } = bootstrap(1, 9);
    await act(async () => lateList.resolve({ threads, activity, runtime }));

    await waitFor(() => expect(result.current.bootstrap?.activity[0]?.lastSequence).toBe(9));
    expect(result.current.activeView?.thread.version).toBe(2);
    unmount();
  });

  it("a poll-mode controller reads thread events again on its own timer, not the reconnect delay", async () => {
    // A poll-mode read ends as soon as the host has caught up, so the next read
    // comes from the controller's pace; with a minute-long reconnect delay a
    // second read within a few seconds can only come from that pace.
    const subscribe = vi.fn(async function* () {});
    const client = fakeClient({
      threadEvents: "poll",
      subscribe,
      thread: vi.fn().mockResolvedValue(view(1)),
    });
    const { unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(subscribe.mock.calls.length).toBeGreaterThanOrEqual(2), {
      timeout: 3_000,
    });
    unmount();
  });

  it("keeps catching up after a failed snapshot instead of freezing the thread", async () => {
    const gap = deferred<void>();
    const thread = vi
      .fn()
      .mockResolvedValueOnce(view(1))
      .mockRejectedValueOnce({ category: "unavailable", message: "Octant Code is unavailable." })
      .mockResolvedValue(view(4));
    const client = fakeClient({ subscribe: vi.fn(() => gapStream(gap.promise)), thread });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 0 }),
    );
    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(1));

    await act(async () => gap.resolve());

    await waitFor(() => expect(result.current.activeView?.lastSequence).toBe(4));
    expect(result.current.status).toBe("ready");
    expect(thread.mock.calls.length).toBeGreaterThanOrEqual(3);
    unmount();
  });

  /**
   * The renderer can be asking for the bootstrap before the local service has
   * finished listening. Giving up on the first refusal left Code disconnected
   * for the whole session on a host that was healthy seconds later, and there
   * is no new thread and no transcript behind that state.
   */
  it("keeps asking for the bootstrap after the local service refuses, without a manual retry", async () => {
    const bootstrapCall = vi
      .fn()
      .mockRejectedValueOnce({
        category: "disconnected",
        message: "The thread service is unavailable.",
      })
      .mockResolvedValue(bootstrap());
    const client = fakeClient({ bootstrap: bootstrapCall });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, reconnectDelayMs: 0 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(bootstrapCall.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(result.current.errorMessage).toBeUndefined();
    unmount();
  });

  /**
   * A refusal the host means is not a connection to wait on. Retrying it would
   * hammer a service that has already given its answer.
   */
  it("stops asking for the bootstrap when the host refuses for a reason waiting cannot fix", async () => {
    const bootstrapCall = vi
      .fn()
      .mockRejectedValue({ category: "unauthorized", message: "Code is not authorized here." });
    const client = fakeClient({ bootstrap: bootstrapCall });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, reconnectDelayMs: 0 }),
    );

    await waitFor(() => expect(result.current.errorMessage).toBe("Code is not authorized here."));
    const seen = bootstrapCall.mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(bootstrapCall.mock.calls.length).toBe(seen);
    unmount();
  });

  it("reloads authoritative state after a stale command and preserves the draft", async () => {
    const client = fakeClient({
      bootstrap: vi.fn().mockResolvedValueOnce(bootstrap()).mockResolvedValue(bootstrap(2)),
      execute: vi.fn(async () => {
        throw { category: "stale", message: "Thread changed elsewhere." };
      }),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setPendingDraft("Do not discard"));

    await act(async () => {
      await result.current.execute({
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId: ids.thread,
        expectedVersion: 1 as never,
        lifecycle: "archived",
      });
    });

    expect(result.current.status).toBe("ready");
    expect(result.current.bootstrap?.threads[0]?.version).toBe(2);
    expect(result.current.pendingDraft).toBe("Do not discard");
    expect(client.bootstrap).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("clears the previous active view while a different thread is loading", async () => {
    const nextThreadId = "10000000-0000-4000-8000-000000000002" as ThreadId;
    const nextView = deferred<CheckoutThreadView>();
    const client = fakeClient({
      thread: vi.fn((threadId) =>
        threadId === ids.thread ? Promise.resolve(view(1)) : nextView.promise,
      ),
    });
    const { result, rerender, unmount } = renderHook(
      ({ activeThreadId }) =>
        useCheckoutThreadController({
          ...(activeThreadId === undefined ? {} : { activeThreadId }),
          client,
          reconnectDelayMs: 60_000,
        }),
      { initialProps: { activeThreadId: ids.thread } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    rerender({ activeThreadId: nextThreadId });

    expect(result.current.activeView).toBeUndefined();
    expect(result.current.conversationHistory).toBe("loading");
    nextView.resolve({ ...view(1), thread: { ...thread(1), id: nextThreadId } });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(nextThreadId));
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
    unmount();
  });

  it("aborts obsolete snapshot reads when the user switches threads", async () => {
    const nextThreadId = "10000000-0000-4000-8000-000000000002" as ThreadId;
    const firstView = deferred<CheckoutThreadView>();
    let firstSignal: AbortSignal | undefined;
    const client = fakeClient({
      thread: vi.fn((threadId, signal) => {
        if (threadId === ids.thread) {
          firstSignal = signal;
          return firstView.promise;
        }
        return Promise.resolve({ ...view(1), thread: { ...thread(1), id: nextThreadId } });
      }),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useCheckoutThreadController({ activeThreadId, client, reconnectDelayMs: 60_000 }),
      { initialProps: { activeThreadId: ids.thread } },
    );
    await waitFor(() => expect(firstSignal).toBeDefined());

    rerender({ activeThreadId: nextThreadId });

    await waitFor(() => expect(firstSignal?.aborted).toBe(true));
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(nextThreadId));
  });

  it("starts the thread view and conversation reads together", async () => {
    const threadRead = deferred<CheckoutThreadView>();
    const conversationRead = deferred<CheckoutConversationPage>();
    const client = fakeClient({
      thread: vi.fn(() => threadRead.promise),
      conversation: vi.fn(() => conversationRead.promise),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(client.thread).toHaveBeenCalledOnce());
    expect(client.conversation).toHaveBeenCalledOnce();

    threadRead.resolve(view(1));
    conversationRead.resolve({
      version: 3,
      threadId: ids.thread,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    });
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
  });

  it("keeps one draft per thread while the user moves between them", async () => {
    const nextThreadId = "10000000-0000-4000-8000-000000000002" as ThreadId;
    const client = fakeClient({
      thread: vi.fn(async (threadId) =>
        threadId === ids.thread ? view(1) : { ...view(1), thread: { ...thread(1), id: threadId } },
      ),
    });
    const { result, rerender, unmount } = renderHook(
      ({ activeThreadId }) =>
        useCheckoutThreadController({ activeThreadId, client, reconnectDelayMs: 60_000 }),
      { initialProps: { activeThreadId: ids.thread } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("Draft for the first thread"));

    rerender({ activeThreadId: nextThreadId });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(nextThreadId));
    // A second thread starts empty rather than inheriting the first one's words.
    expect(result.current.pendingDraft).toBe("");
    act(() => result.current.setPendingDraft("Draft for the second thread"));

    rerender({ activeThreadId: ids.thread });
    await waitFor(() => expect(result.current.pendingDraft).toBe("Draft for the first thread"));
    rerender({ activeThreadId: nextThreadId });
    await waitFor(() => expect(result.current.pendingDraft).toBe("Draft for the second thread"));
    unmount();
  });

  it("restores a checkout draft after the controller remounts", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = fakeClient();
    const first = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(first.result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => first.result.current.setPendingDraft("fix the flaky test", 8));
    first.unmount();

    const second = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(second.result.current.pendingDraft).toBe("fix the flaky test"));
    expect(second.result.current.pendingDraftCaret).toBe(8);
    second.unmount();
  });

  it("does not restore a checkout draft after it is cleared", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = fakeClient();
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("follow-up"));
    act(() => result.current.setPendingDraft(""));
    expect(result.current.pendingDraft).toBe("");
    unmount();

    const remounted = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    expect(remounted.result.current.pendingDraft).toBe("");
    remounted.unmount();
  });

  it("purges a checkout draft with its thread", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const client = fakeClient();
    const { result } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("do not keep"));
    act(() => result.current.purgeThreadDraft(String(ids.thread)));
    expect(result.current.pendingDraft).toBe("");
    expect(store.read("code", String(ids.thread))).toBeUndefined();
  });

  it("purges a checkout draft when bootstrap no longer lists the thread", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    store.write("code", String(ids.thread), {
      text: "do not keep",
      caretIndex: 0,
      stagedDropped: false,
    });
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: [] })),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(store.read("code", String(ids.thread))).toBeUndefined();
  });

  it("stages prompt evidence and starts a provider turn for follow-ups", async () => {
    const operationId = "70000000-0000-4000-8000-000000000001";
    const contentId = "60000000-0000-4000-8000-000000000001";
    const putEvidence = vi.fn(async () => ({
      contentId,
      digest: "a".repeat(64),
      byteLength: 11,
    }));
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state",
      operationId,
      state: "running",
    }));
    async function* initialFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId,
            state: "running",
          },
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "conversation-turn-started",
          providerInstanceId: ids.provider,
          modelId: "model-a",
          sessionId: "80000000-0000-4000-8000-000000000030",
          prompt: { contentId, digest: "a".repeat(64), byteLength: 11 },
        },
      };
    }
    async function* completionFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 3,
        occurredAt: now,
        event: {
          kind: "provider-content",
          channel: "message",
          content: { contentId, digest: "b".repeat(64), byteLength: 5 },
        },
        displayText: "hello",
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 4,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const subscribeOperation = vi.fn((_threadId, _operationId, cursor) =>
      cursor === 0 ? initialFrames() : completionFrames(),
    );
    const operationContent = vi.fn();
    const client = fakeClient({
      putEvidence: putEvidence as never,
      executeOperation: executeOperation as never,
      subscribeOperation: subscribeOperation as never,
      operationContent,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("check tests"));

    let ok = false;
    await act(async () => {
      ok = await result.current.sendFollowUp("check tests");
    });

    expect(ok).toBe(true);
    expect(result.current.pendingDraft).toBe("");
    expect(putEvidence).toHaveBeenCalledWith(ids.thread, "check tests");
    // A follow-up that names no thread sends exactly the command it always
    // did: mention plumbing adds nothing to the ordinary path.
    expect(executeOperation).toHaveBeenCalledWith({
      kind: "start-provider-turn",
      operationId: expect.any(String),
      threadId: ids.thread,
      checkoutId: ids.checkout,
      sessionId: expect.any(String),
      prompt: {
        contentId,
        digest: "a".repeat(64),
        byteLength: 11,
      },
    });
    expect(result.current.conversation.map((message) => message.text)).toEqual([
      "check tests",
      "hello",
    ]);
    expect(result.current.conversation).toEqual([
      expect.objectContaining({
        role: "user",
        at: now,
        providerInstanceId: ids.provider,
        modelId: "model-a",
      }),
      expect.objectContaining({
        role: "assistant",
        startedAt: now,
        at: now,
        providerInstanceId: ids.provider,
        modelId: "model-a",
      }),
    ]);
    expect(subscribeOperation).toHaveBeenCalledTimes(2);
    expect(operationContent).not.toHaveBeenCalled();
    expect(result.current.turnStatus).toBe("idle");
  });

  it("sends the requested turn posture as an intent the host clamps", async () => {
    const operationId = "70000000-0000-4000-8000-000000000009";
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state",
      operationId,
      state: "running",
    }));
    async function* completedFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => completedFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    await act(async () => {
      await result.current.sendFollowUp("check tests", [], [], [], "plan");
    });

    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start-provider-turn",
        executionPolicy: "plan",
      }),
    );
    expect(result.current.conversation[0]).toEqual(
      expect.objectContaining({ role: "user", executionPolicy: "plan" }),
    );
  });

  it("names a follow-up's mentioned threads on the turn without staging them as the message", async () => {
    const operationId = "70000000-0000-4000-8000-000000000002";
    const putEvidence = vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000002",
      digest: "a".repeat(64),
      byteLength: 21,
    }));
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state",
      operationId,
      state: "running",
    }));
    async function* completedFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const client = fakeClient({
      putEvidence: putEvidence as never,
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => completedFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    await act(async () => {
      await result.current.sendFollowUp("does this still hold?", ["release-notes-thread" as never]);
    });

    // The prompt evidence the journal records as the user's message is exactly
    // what they typed; the mention is named alongside it so the host can read
    // that thread itself, for this turn only.
    expect(putEvidence).toHaveBeenCalledWith(ids.thread, "does this still hold?");
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start-provider-turn",
        threadMentionIds: ["release-notes-thread"],
      }),
    );
    expect(result.current.conversation.filter((message) => message.role === "user")[0]?.text).toBe(
      "does this still hold?",
    );
  });

  it("collects tool activity and reasoning from the turn stream for the transcript", async () => {
    const operationId = "70000000-0000-4000-8000-000000000061";
    const contentId = "60000000-0000-4000-8000-000000000061";
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "tool-activity",
          toolCallId: "call-1",
          toolName: "Bash",
          state: "running",
          summary: "bun run verify",
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "provider-content",
          channel: "reasoning",
          content: { contentId, digest: "b".repeat(64), byteLength: 5 },
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 3,
        occurredAt: now,
        event: {
          kind: "tool-activity",
          toolCallId: "call-1",
          toolName: "Bash",
          state: "completed",
          summary: "bun run verify",
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 4,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const client = fakeClient({
      putEvidence: vi.fn(async () => ({
        contentId,
        digest: "a".repeat(64),
        byteLength: 4,
      })) as never,
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => frames()) as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("plan.")),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    await act(async () => {
      await result.current.sendFollowUp("run it");
    });

    // The host is told which operation to run; activity is keyed by that same
    // client-minted id, which is also what the live message carries.
    const startedOperationId = result.current.conversation.find(
      (message) => message.role === "assistant",
    )?.operationId;
    expect(startedOperationId).toBeDefined();
    const activity = result.current.turnActivity.get(String(startedOperationId));
    // The tool row reflects the last state the host reported, not one row per
    // state change, and reasoning stays out of the assistant message text.
    expect(activity?.rows).toEqual([
      {
        kind: "tool",
        id: "call-1",
        toolName: "Bash",
        state: "completed",
        summary: "bun run verify",
      },
    ]);
    expect(activity?.reasoning).toBe("plan.");
    expect(
      result.current.conversation.find((message) => message.role === "assistant")?.text,
    ).not.toContain("plan.");
  });

  it("reports a turn's latest usage figure rather than adding every report to the last", async () => {
    const operationId = "70000000-0000-4000-8000-000000000062";
    // A provider that reports as it goes sends the turn's running total each
    // time. Adding them would show 30 in for a turn that used 20, until the
    // thread was reopened and the journal's own projection disagreed.
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "usage",
          inputTokens: 10,
          outputTokens: 4,
          costUsd: 0.01,
          cacheReadInputTokens: 3,
          cacheWriteInputTokens: 1,
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "usage",
          inputTokens: 20,
          outputTokens: 9,
          costUsd: 0.02,
          cacheReadInputTokens: 7,
          cacheWriteInputTokens: 2,
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 3,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const client = fakeClient({
      putEvidence: vi.fn(async () => ({
        contentId: "60000000-0000-4000-8000-000000000062",
        digest: "a".repeat(64),
        byteLength: 4,
      })) as never,
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    await act(async () => {
      await result.current.sendFollowUp("run it");
    });

    await waitFor(() => expect(result.current.threadUsage.outputTokens).toBe(9));
    expect(result.current.threadUsage.inputTokens).toBe(20);
    expect(result.current.threadUsage.costUsd).toBeCloseTo(0.02);
    expect(result.current.threadUsage.cacheReadInputTokens).toBe(7);
    expect(result.current.threadUsage.cacheWriteInputTokens).toBe(2);
  });

  it("keeps partial cache totals unknown while exposing measured turn coverage", async () => {
    const client = fakeClient({
      conversation: vi.fn(async () => ({
        version: 3,
        threadId: ids.thread,
        turns: [
          {
            inputTokens: 100,
            outputTokens: 10,
            cacheReadInputTokens: 80,
            cacheWriteInputTokens: 0,
          },
          { inputTokens: 200, outputTokens: 20, cacheReadInputTokens: 0 },
          { inputTokens: 300, outputTokens: 30 },
        ].map((usage, index) => ({
          operationId: `70000000-0000-4000-8000-00000000006${index}`,
          providerInstanceId: ids.provider,
          modelId: "model-a",
          sessionId: "80000000-0000-4000-8000-000000000053",
          prompt: {
            contentId: "60000000-0000-4000-8000-000000000053",
            digest: "a".repeat(64),
            byteLength: 4,
          },
          assistant: [],
          status: "completed",
          startedAt: now,
          updatedAt: now,
          usage,
        })),
        nextCursor: 3,
        hasMore: false,
      })) as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("test")),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.threadUsage.inputTokens).toBe(600));
    expect(result.current.threadUsage.cacheReadInputTokens).toBeUndefined();
    expect(result.current.threadUsage.cacheWriteInputTokens).toBeUndefined();
    expect(result.current.threadUsage.cacheCoverage).toEqual({
      reportedTurns: 3,
      read: { measuredTurns: 2, measuredTokens: 80 },
      write: { measuredTurns: 1, measuredTokens: 0 },
    });
  });

  it("keeps usage unknown until the thread has a provider report", async () => {
    const client = fakeClient();
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    expect(result.current.threadUsage.inputTokens).toBeUndefined();
    expect(result.current.threadUsage.cacheReadInputTokens).toBeUndefined();
    expect(result.current.threadUsage.cacheWriteInputTokens).toBeUndefined();
    expect(result.current.threadUsage.outputTokens).toBeUndefined();
  });

  it("refuses a second follow-up while a turn is still running", async () => {
    const operationId = "70000000-0000-4000-8000-000000000041";
    let settleFirstTurn = () => {};
    const firstTurnSettled = new Promise<void>((resolve) => {
      settleFirstTurn = resolve;
    });
    async function* frames() {
      await firstTurnSettled;
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const executeOperation = vi.fn(async () => ({
      kind: "provider-turn-state",
      operationId,
      state: "running",
    }));
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    const running = result.current.sendFollowUp("running turn");
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));
    expect(await result.current.sendFollowUp("too soon")).toBe(false);
    expect(executeOperation).toHaveBeenCalledTimes(1);

    await act(async () => {
      settleFirstTurn();
      await running;
    });
    await waitFor(() => expect(result.current.turnStatus).toBe("idle"));
  });

  it("carries the host's stated failure category when a turn parks on a refused resume", async () => {
    const operationId = "70000000-0000-4000-8000-000000000044";
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId,
            state: "running",
          },
        },
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "operation-state",
          state: "waiting",
          failure: {
            category: "stale",
            message: "Mistral Vibe resume identity does not match this Project.",
          },
        },
      };
    }
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    await act(async () => {
      await result.current.sendFollowUp("continue");
    });
    await waitFor(() => expect(result.current.turnStatus).toBe("waiting"));
    expect(result.current.turnError).toBe(
      "Mistral Vibe resume identity does not match this Project.",
    );
    expect(result.current.turnErrorCategory).toBe("stale");
  });

  it("claims a follow-up was typed only when the person's own input left that text", async () => {
    forgetTypedComposerText();
    async function* frames() {
      yield* [];
    }
    const startedClaims = async (text: string) => {
      const executeOperation = vi.fn(async (command: CodeOperationCommand) => ({
        kind: "provider-turn-state" as const,
        operationId: command.operationId,
        state: "running" as const,
      }));
      const client = fakeClient({
        executeOperation: executeOperation as never,
        subscribeOperation: vi.fn(() => frames()) as never,
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      await act(async () => {
        void result.current.sendFollowUp(text);
      });
      await waitFor(() => expect(executeOperation).toHaveBeenCalled());
      const command = executeOperation.mock.calls.find(
        ([candidate]) => candidate.kind === "start-provider-turn",
      )?.[0];
      unmount();
      return command;
    };

    noteTypedComposerText(threadDraftScope("code", ids.thread), "I prefer short answers.");
    expect(await startedClaims("I prefer short answers.")).toMatchObject({ typedByPerson: true });
    expect(await startedClaims("A button wrote this.")).not.toHaveProperty("typedByPerson");
  });

  it("stops a running turn by cancelling the provider turn on the host", async () => {
    const operationId = "70000000-0000-4000-8000-000000000043";
    const interrupted = deferred<void>();
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId,
            state: "running",
          },
        },
      };
      await interrupted.promise;
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: { kind: "operation-state", state: "interrupted" },
      };
    }
    const executeOperation = vi.fn(async (command: CodeOperationCommand) => ({
      kind: "provider-turn-state" as const,
      operationId: command.operationId,
      state:
        command.kind === "cancel-provider-turn" ? ("interrupted" as const) : ("running" as const),
    }));
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    let running: Promise<boolean> | undefined;
    await act(async () => {
      running = result.current.sendFollowUp("stop this turn");
    });
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));

    // Stop names the turn this window started, not just the thread.
    const startedTurn = () =>
      executeOperation.mock.calls.find(([command]) => command.kind === "start-provider-turn")?.[0]
        .operationId;
    let cancelled = false;
    await act(async () => {
      cancelled = await result.current.cancelTurn();
    });
    expect(cancelled).toBe(true);
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "cancel-provider-turn",
        operationId: expect.any(String),
        threadId: ids.thread,
        checkoutId: ids.checkout,
        turnOperationId: startedTurn(),
      }),
    );

    interrupted.resolve();
    await act(async () => {
      await running;
    });
    await waitFor(() => expect(result.current.turnStatus).toBe("interrupted"));
    expect(result.current.conversation.at(-1)).toEqual(
      expect.objectContaining({ status: "interrupted" }),
    );
    await expect(result.current.cancelTurn()).resolves.toBe(false);
  });

  it("says when the host could not confirm a Stop and keeps the turn running", async () => {
    const operationId = "70000000-0000-4000-8000-000000000045";
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: { kind: "provider-turn-state", operationId, state: "running" },
        },
      };
      await new Promise(() => {});
    }
    const executeOperation = vi.fn(async (command: CodeOperationCommand) =>
      command.kind === "cancel-provider-turn"
        ? {
            kind: "provider-turn-state" as const,
            operationId: command.operationId,
            state: "interrupted" as const,
            failure: {
              category: "failed" as const,
              message: "Stop was not confirmed. The provider may still be running this turn.",
            },
          }
        : {
            kind: "provider-turn-state" as const,
            operationId: command.operationId,
            state: "running" as const,
          },
    );
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await act(async () => {
      void result.current.sendFollowUp("keep going");
    });
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));

    let cancelled = false;
    await act(async () => {
      cancelled = await result.current.cancelTurn();
    });

    expect(cancelled).toBe(true);
    expect(result.current.turnError).toBe(
      "Stop was not confirmed. The provider may still be running this turn.",
    );
    expect(result.current.turnStatus).toBe("running");
  });

  it("keeps a cancellation failure on the thread that was stopped", async () => {
    const operationId = "70000000-0000-4000-8000-000000000044";
    const cancellation = deferred<{
      readonly kind: "operation-failed";
      readonly failure: { readonly category: "unavailable"; readonly message: string };
    }>();
    const interrupted = deferred<void>();
    const switchedThreadId = "10000000-0000-4000-8000-000000000002" as ThreadId;
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId,
            state: "running",
          },
        },
      };
      await interrupted.promise;
    }
    const executeOperation = vi.fn(async (command: CodeOperationCommand) => {
      if (command.kind === "cancel-provider-turn") return cancellation.promise;
      return {
        kind: "provider-turn-state" as const,
        operationId: command.operationId,
        state: "running" as const,
      };
    });
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
      thread: vi.fn(async (threadId) => ({
        ...view(1),
        thread: { ...view(1).thread, id: threadId },
      })),
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useCheckoutThreadController({
          activeThreadId,
          client,
          reconnectDelayMs: 60_000,
        }),
      { initialProps: { activeThreadId: ids.thread as ThreadId } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    const running = result.current.sendFollowUp("stop this after switching");
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));
    let cancelled: Promise<boolean> | undefined;
    act(() => {
      cancelled = result.current.cancelTurn();
    });
    await waitFor(() =>
      expect(executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "cancel-provider-turn" }),
      ),
    );

    rerender({ activeThreadId: switchedThreadId });
    cancellation.resolve({
      kind: "operation-failed",
      failure: { category: "unavailable", message: "Cancellation failed." },
    });
    interrupted.resolve();
    await act(async () => {
      await cancelled;
      await running;
    });

    expect(result.current.turnError).toBeUndefined();
  });

  it("keeps an identical draft typed after a follow-up dispatches", async () => {
    const operationId = "70000000-0000-4000-8000-000000000042";
    const started = deferred<{
      readonly kind: "provider-turn-state";
      readonly operationId: string;
      readonly state: "running";
    }>();
    const finished = deferred<void>();
    async function* frames() {
      await finished.promise;
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const executeOperation = vi.fn(() => started.promise);
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("same prompt"));

    let sent: Promise<boolean> | undefined;
    act(() => {
      sent = result.current.sendFollowUp("same prompt");
    });
    await waitFor(() => expect(sent).toBeDefined());
    await waitFor(() => expect(executeOperation).toHaveBeenCalledOnce());
    // This is a new draft typed after the send cleared its original value; it
    // happens to contain the same words and must not be mistaken for the old
    // value by text equality.
    act(() => {
      result.current.setPendingDraft("");
      result.current.setPendingDraft("same prompt");
    });
    await waitFor(() => expect(result.current.pendingDraft).toBe("same prompt"));
    started.resolve({ kind: "provider-turn-state", operationId, state: "running" });
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));
    await act(async () => finished.resolve());
    await expect(sent).resolves.toBe(true);
    expect(client.subscribeOperation).toHaveBeenCalledOnce();
    expect(result.current.pendingDraft).toBe("same prompt");
    expect(store.read("code", String(ids.thread))).toEqual(
      expect.objectContaining({ text: "same prompt" }),
    );
    unmount();
  });

  it("does not clear a draft already present when a delayed follow-up starts", async () => {
    const operationId = "70000000-0000-4000-0000-000000000043";
    const started = deferred<{
      readonly kind: "provider-turn-state";
      readonly operationId: string;
      readonly state: "running";
    }>();
    const finished = deferred<void>();
    async function* frames() {
      await finished.promise;
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      };
    }
    const executeOperation = vi.fn(() => started.promise);
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("newer draft"));

    let sent: Promise<boolean> | undefined;
    act(() => {
      sent = result.current.sendFollowUp("steered prompt", [], [], [], undefined, true);
    });
    await waitFor(() => expect(executeOperation).toHaveBeenCalledOnce());
    started.resolve({ kind: "provider-turn-state", operationId, state: "running" });
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));
    await act(async () => finished.resolve());
    await expect(sent).resolves.toBe(true);
    expect(result.current.pendingDraft).toBe("newer draft");
    unmount();
  });

  it.each(["accepted", "refused"] as const)(
    "keeps an unsent draft when Resume now's send is %s",
    async (outcome) => {
      const executeOperation = vi.fn(async (command: { readonly operationId: string }) =>
        outcome === "accepted"
          ? { kind: "provider-turn-state", operationId: command.operationId, state: "running" }
          : {
              kind: "operation-failed",
              operationId: command.operationId,
              failure: { category: "unauthorized", message: "Refused." },
            },
      );
      const client = fakeClient({ executeOperation: executeOperation as never });
      const store = createComposerThreadDraftStore(memoryDraftStorage());
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          draftStore: store,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      act(() => result.current.setPendingDraft("half-written reply"));

      await act(async () => {
        await resumeStoppedPromptNow(result.current, "Fix the build");
      });

      expect(executeOperation).toHaveBeenCalledOnce();
      expect(result.current.pendingDraft).toBe("half-written reply");
      unmount();
    },
  );

  it("keeps the composer's own draft when a message sent from outside it is refused", async () => {
    const executeOperation = vi.fn(async (command: { readonly operationId: string }) => ({
      kind: "operation-failed",
      operationId: command.operationId,
      failure: { category: "unauthorized", message: "Refused." },
    }));
    const client = fakeClient({ executeOperation: executeOperation as never });
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("half-written reply"));

    let outcome: Awaited<ReturnType<typeof sendLineNotesAsFollowUp>> | undefined;
    await act(async () => {
      outcome = await sendLineNotesAsFollowUp(result.current, "Notes on the changed lines:");
    });
    expect(outcome?.status).toBe("refused");
    expect(executeOperation).toHaveBeenCalledOnce();
    expect(result.current.pendingDraft).toBe("half-written reply");
    unmount();
  });

  it("reports line notes sent once the host accepts them, even when that turn later fails", async () => {
    const operationId = "70000000-0000-4000-8000-000000000044";
    async function* failedFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "failed" },
      };
    }
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => failedFrames()) as never,
    });
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("half-written reply"));

    let outcome: Awaited<ReturnType<typeof sendLineNotesAsFollowUp>> | undefined;
    await act(async () => {
      outcome = await sendLineNotesAsFollowUp(result.current, "Notes on the changed lines:");
    });
    expect(outcome).toEqual({ status: "sent" });
    await waitFor(() => expect(result.current.turnStatus).toBe("failed"));
    expect(result.current.pendingDraft).toBe("half-written reply");
    unmount();
  });

  it("reports line notes sent when the person leaves while the host takes them", async () => {
    const started = deferred<unknown>();
    const executeOperation = vi.fn(() => started.promise);
    const client = fakeClient({ executeOperation: executeOperation as never });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    let outcome: ReturnType<typeof sendLineNotesAsFollowUp> | undefined;
    act(() => {
      outcome = sendLineNotesAsFollowUp(result.current, "Notes on the changed lines:");
    });
    await waitFor(() => expect(executeOperation).toHaveBeenCalledOnce());
    unmount();
    started.resolve({
      kind: "provider-turn-state",
      operationId: "70000000-0000-4000-8000-000000000045",
      state: "running",
    });
    await expect(outcome).resolves.toEqual({ status: "sent" });
  });

  it.each(["waiting", "failed", "interrupted"] as const)(
    "settles a %s turn and keeps only actionable approvals",
    async (state) => {
      const operationId = "70000000-0000-4000-8000-000000000031";
      async function* waitingFrames() {
        yield {
          threadId: ids.thread,
          operationId,
          cursor: 1,
          occurredAt: now,
          event: {
            kind: "approval-requested",
            approvalId: "70000000-0000-4000-8000-000000000030",
            action: "provider-tool",
            summary: "Allow browser access?",
          },
        };
        yield {
          threadId: ids.thread,
          operationId,
          cursor: 2,
          occurredAt: now,
          event: { kind: "operation-state", state },
        };
      }
      const subscribeOperation = vi.fn(() => waitingFrames());
      const client = fakeClient({
        executeOperation: vi.fn(async () => ({
          kind: "provider-turn-state",
          operationId,
          state: "running",
        })) as never,
        subscribeOperation: subscribeOperation as never,
      });
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

      let ok = true;
      await act(async () => {
        ok = await result.current.sendFollowUp("approve this turn");
      });

      expect(ok).toBe(false);
      expect(subscribeOperation).toHaveBeenCalledOnce();
      expect(result.current.turnStatus).toBe(
        state === "waiting" ? "waiting" : state === "interrupted" ? "interrupted" : "failed",
      );
      expect(result.current.providerRequests).toHaveLength(state === "waiting" ? 1 : 0);
      expect(result.current.pendingDraft).toBe("approve this turn");
    },
  );

  it.each([
    { reason: "Code turn was cancelled.", left: undefined },
    {
      reason: "Code turn was cancelled. The last of the reply could not be saved.",
      left: "The last of the reply could not be saved.",
    },
  ])(
    "takes a stop for the person's choice though the reply had begun, and keeps the message sent ($reason)",
    async ({ reason, left }) => {
      const operationId = "70000000-0000-4000-8000-000000000036";
      const frame = (cursor: number, event: object) => ({
        threadId: ids.thread,
        operationId,
        cursor,
        occurredAt: now,
        event,
      });
      async function* stoppedFrames() {
        yield {
          ...frame(1, {
            kind: "provider-content",
            channel: "message",
            content: {
              contentId: "70000000-0000-4000-8000-000000000037",
              digest: "a".repeat(64),
              byteLength: 9,
            },
          }),
          displayText: "The first",
        };
        yield frame(2, { kind: "conversation-turn-stop-requested" });
        yield frame(3, {
          kind: "operation-state",
          state: "interrupted",
          failure: { category: "failed", message: reason },
        });
      }
      const client = fakeClient({
        executeOperation: vi.fn(async () => ({
          kind: "provider-turn-state",
          operationId,
          state: "running",
        })) as never,
        subscribeOperation: vi.fn(() => stoppedFrames()) as never,
      });
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      await act(async () => {
        await result.current.sendFollowUp("Time the search");
      });

      expect(result.current.turnStatus).toBe("interrupted");
      expect(result.current.conversation.at(-1)).toMatchObject({
        text: "The first",
        status: "interrupted",
        stoppedByPerson: true,
      });
      // Nothing failed, and the message stands over the reply it got.
      expect(result.current.turnError).toBe(left);
      expect(result.current.pendingDraft).toBeFalsy();
    },
  );

  it("says why a turn failed beside what it had already answered", async () => {
    const operationId = "70000000-0000-4000-8000-000000000039";
    const reason = "Claude Code stopped before it finished.";
    const frame = (cursor: number, event: object) => ({
      threadId: ids.thread,
      operationId,
      cursor,
      occurredAt: now,
      event,
    });
    async function* failedFrames() {
      yield {
        ...frame(1, {
          kind: "provider-content",
          channel: "message",
          content: {
            contentId: "70000000-0000-4000-8000-000000000040",
            digest: "a".repeat(64),
            byteLength: 9,
          },
        }),
        displayText: "The first",
      };
      yield frame(2, {
        kind: "operation-state",
        state: "failed",
        failure: { category: "failed", message: reason },
      });
    }
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => failedFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await act(async () => {
      await result.current.sendFollowUp("Time the search");
    });

    expect(result.current.conversation.at(-1)).toMatchObject({
      text: "The first",
      status: "failed",
      failureReason: reason,
    });
  });

  it("never takes a stop another gave for the person's own", async () => {
    const operationId = "70000000-0000-4000-8000-000000000038";
    const frame = (cursor: number, event: object) => ({
      threadId: ids.thread,
      operationId,
      cursor,
      occurredAt: now,
      event,
    });
    async function* stoppedFrames() {
      yield frame(1, { kind: "conversation-turn-stop-requested" });
      yield frame(2, {
        kind: "operation-state",
        state: "interrupted",
        failure: { category: "failed", message: STOPPED_BY_ANOTHER },
      });
    }
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => stoppedFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await act(async () => {
      await result.current.sendFollowUp("Time the search");
    });

    expect(result.current.turnStatus).toBe("interrupted");
    expect(result.current.conversation.at(-1)?.stoppedByPerson).toBeUndefined();
    expect(result.current.turnError).toBe(STOPPED_BY_ANOTHER);
  });

  it.each([
    ["failed", "Plan access cannot approve tools."],
    [
      "interrupted",
      "The provider session that asked ended when Octant stopped. Send a new message to continue.",
    ],
  ] as const)(
    "keeps an approval the host refuses with a %s turn state and says why",
    async (state, reason) => {
      const operationId = "70000000-0000-4000-8000-000000000033";
      const approvalId = "70000000-0000-4000-8000-000000000034";
      const laterApprovalId = "70000000-0000-4000-8000-000000000035";
      let streams = 0;
      async function* waitingFrames() {
        streams += 1;
        if (streams === 2) {
          yield {
            threadId: ids.thread,
            operationId,
            cursor: 1,
            occurredAt: now,
            event: { kind: "operation-state", state: "interrupted" },
          };
          return;
        }
        yield {
          threadId: ids.thread,
          operationId,
          cursor: 1,
          occurredAt: now,
          event: {
            kind: "approval-requested",
            approvalId: streams === 1 ? approvalId : laterApprovalId,
            action: "provider-tool",
            summary: "Allow browser access?",
          },
        };
        yield {
          threadId: ids.thread,
          operationId,
          cursor: 2,
          occurredAt: now,
          event: { kind: "operation-state", state: "waiting" },
        };
      }
      const executeOperation = vi.fn(async (command: CodeOperationCommand) =>
        command.kind === "answer-provider-approval"
          ? {
              kind: "provider-turn-state",
              operationId: command.operationId,
              state,
              failure: { category: "failed", message: reason },
            }
          : { kind: "provider-turn-state", operationId, state: "running" },
      );
      const client = fakeClient({
        executeOperation: executeOperation as never,
        subscribeOperation: vi.fn(() => waitingFrames()) as never,
      });
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      await act(async () => {
        await result.current.sendFollowUp("approve this turn");
      });
      expect(result.current.providerRequests).toHaveLength(1);

      let answered = true;
      await act(async () => {
        answered = await result.current.answerProviderRequest({
          kind: "approval",
          approvalId: approvalId as never,
          decision: "approved",
        });
      });

      expect(answered).toBe(false);
      expect(result.current.providerRequests).toHaveLength(1);
      expect(result.current.providerAnswerRefusal).toBe(reason);

      // The refused request leaves with its turn; the next turn's request
      // does not inherit the refusal.
      await act(async () => {
        await result.current.sendFollowUp("stop here");
      });
      expect(result.current.providerRequests).toEqual([]);
      await act(async () => {
        await result.current.sendFollowUp("try again");
      });
      expect(result.current.providerRequests).toEqual([
        expect.objectContaining({ approvalId: laterApprovalId }),
      ]);
      expect(result.current.providerAnswerRefusal).toBeUndefined();
    },
  );

  const answeredApproval = "70000000-0000-4000-8000-000000000034";
  it.each([
    {
      who: "an owner answered on another device",
      settlement: {
        kind: "owner-approval-settled",
        approvalId: answeredApproval,
        outcome: "approved",
        actingPrincipal: {
          kind: "owner-unlock",
          memberId: "70000000-0000-4000-8000-000000000036",
        },
      },
    },
    {
      who: "the host already delivered when the turn is read again",
      settlement: { kind: "approval-answered", approvalId: answeredApproval, decision: "approved" },
    },
  ] as const)("withdraws only the approval $who", async ({ settlement }) => {
    const operationId = "70000000-0000-4000-8000-000000000033";
    const answered = answeredApproval,
      other = "70000000-0000-4000-8000-000000000035";
    async function* waitingFrames() {
      for (const [cursor, approvalId] of [
        [1, answered],
        [2, other],
      ] as const)
        yield {
          threadId: ids.thread,
          operationId,
          cursor,
          occurredAt: now,
          event: {
            kind: "approval-requested",
            approvalId,
            action: "provider-tool",
            summary: "Write file",
          },
        };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 3,
        occurredAt: now,
        event: settlement,
      };
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 4,
        occurredAt: now,
        event: { kind: "operation-state", state: "waiting" },
      };
    }
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => waitingFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await act(async () => {
      await result.current.sendFollowUp("update files");
    });
    expect(result.current.providerRequests).toEqual([
      expect.objectContaining({ approvalId: other }),
    ]);
  });

  it("keeps a refused approval's reason after a different request is answered", async () => {
    const operationId = "70000000-0000-4000-8000-000000000036";
    const refusedId = "70000000-0000-4000-8000-000000000037";
    const answeredId = "70000000-0000-4000-8000-000000000038";
    const reason = "Plan access cannot approve tools.";
    async function* waitingFrames() {
      for (const [cursor, approvalId] of [
        [1, refusedId],
        [2, answeredId],
      ] as const) {
        yield {
          threadId: ids.thread,
          operationId,
          cursor,
          occurredAt: now,
          event: {
            kind: "approval-requested",
            approvalId,
            action: "provider-tool",
            summary: "Allow browser access?",
          },
        };
      }
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 3,
        occurredAt: now,
        event: { kind: "operation-state", state: "waiting" },
      };
    }
    const executeOperation = vi.fn(async (command: CodeOperationCommand) =>
      command.kind === "answer-provider-approval"
        ? String(command.approvalId) === refusedId
          ? {
              kind: "provider-turn-state",
              operationId: command.operationId,
              state: "failed",
              failure: { category: "failed", message: reason },
            }
          : { kind: "provider-turn-state", operationId: command.operationId, state: "waiting" }
        : { kind: "provider-turn-state", operationId, state: "running" },
    );
    const client = fakeClient({
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => waitingFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await act(async () => {
      await result.current.sendFollowUp("approve this turn");
    });
    expect(result.current.providerRequests).toHaveLength(2);

    await act(async () => {
      await result.current.answerProviderRequest({
        kind: "approval",
        approvalId: refusedId as never,
        decision: "approved",
      });
    });
    await act(async () => {
      await result.current.answerProviderRequest({
        kind: "approval",
        approvalId: answeredId as never,
        decision: "approved",
      });
    });

    expect(result.current.providerRequests).toEqual([
      expect.objectContaining({ approvalId: refusedId }),
    ]);
    expect(result.current.providerAnswerRefusal).toBe(reason);
  });

  it("keeps the dropped-context warning when a running checkout turn fails", async () => {
    const store = createComposerThreadDraftStore(memoryDraftStorage());
    const operationId = "70000000-0000-4000-8000-000000000032";
    async function* waitingFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "waiting" },
      };
    }
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId,
        state: "running",
      })) as never,
      subscribeOperation: vi.fn(() => waitingFrames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        draftStore: store,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => {
      result.current.setPendingDraft("approve this turn");
      result.current.markDraftStagedDropped();
    });
    expect(result.current.draftStagedDropped).toBe(true);

    await act(async () => {
      await result.current.sendFollowUp("approve this turn");
    });

    expect(result.current.pendingDraft).toBe("approve this turn");
    expect(result.current.draftStagedDropped).toBe(true);
  });

  it("keeps a prompt editable when the provider turn cannot start", async () => {
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "operation-failed",
        failure: { category: "unavailable", message: "Provider is offline." },
      })) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("retry this prompt"));

    let ok = true;
    await act(async () => {
      ok = await result.current.sendFollowUp("retry this prompt");
    });

    expect(ok).toBe(false);
    expect(result.current.pendingDraft).toBe("retry this prompt");
    expect(result.current.conversation).toEqual([]);
    expect(result.current.turnError).toBe("Provider is offline.");
  });

  it("does not start a stale provider turn after navigating away during evidence upload", async () => {
    const evidence = deferred<{
      contentId: string;
      digest: string;
      byteLength: number;
    }>();
    const executeOperation = vi.fn();
    const client = fakeClient({
      putEvidence: vi.fn(() => evidence.promise) as never,
      executeOperation: executeOperation as never,
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useCheckoutThreadController({
          ...(activeThreadId === undefined ? {} : { activeThreadId }),
          client,
          reconnectDelayMs: 60_000,
        }),
      { initialProps: { activeThreadId: ids.thread as ThreadId | undefined } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    let sent: Promise<boolean> | undefined;
    act(() => {
      sent = result.current.sendFollowUp("Do not send this after navigation");
    });
    await waitFor(() => expect(client.putEvidence).toHaveBeenCalledOnce());
    await waitFor(() => expect(result.current.turnStatus).toBe("sending"));
    await expect(result.current.cancelTurn()).resolves.toBe(false);
    rerender({ activeThreadId: undefined });
    evidence.resolve({
      contentId: "60000000-0000-4000-8000-000000000022",
      digest: "d".repeat(64),
      byteLength: 33,
    });

    await expect(sent).resolves.toBe(false);
    expect(executeOperation).not.toHaveBeenCalled();
  });

  it("durably starts a first provider turn before its thread is active", async () => {
    const contentId = "60000000-0000-4000-8000-000000000021";
    const putEvidence = vi.fn(async () => ({
      contentId,
      digest: "c".repeat(64),
      byteLength: 17,
    }));
    const executeOperation = vi.fn(async (command) => ({
      kind: "provider-turn-state" as const,
      operationId: command.operationId,
      state: "running" as const,
    }));
    const client = fakeClient({
      putEvidence: putEvidence as never,
      executeOperation: executeOperation as never,
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let started = false;
    await act(async () => {
      started = await result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Persist this first prompt",
      });
    });

    expect(started).toBe(true);
    expect(putEvidence).toHaveBeenCalledWith(ids.thread, "Persist this first prompt");
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start-provider-turn",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        prompt: { contentId, digest: "c".repeat(64), byteLength: 17 },
      }),
    );
    expect(result.current.conversation).toEqual([]);
  });

  it("shows the first prompt and streams the reply when the thread is already open", async () => {
    const promptId = "60000000-0000-4000-8000-000000000050";
    const liveId = "60000000-0000-4000-8000-000000000051";
    let startedOperationId: string | undefined;
    const conversation = vi.fn(async () =>
      startedOperationId === undefined
        ? {
            version: 3 as const,
            threadId: ids.thread,
            turns: [],
            nextCursor: 0,
            hasMore: false,
          }
        : {
            version: 3 as const,
            threadId: ids.thread,
            turns: [
              {
                operationId: startedOperationId,
                providerInstanceId: ids.provider,
                modelId: "model-a",
                sessionId: "80000000-0000-4000-8000-000000000050",
                prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 32 },
                assistant: [],
                status: "incomplete" as const,
                startedAt: now,
                updatedAt: now,
              },
            ],
            nextCursor: 1,
            hasMore: false,
          },
    );
    const executeOperation = vi.fn(async (command) => {
      startedOperationId = command.operationId;
      return {
        kind: "provider-turn-state" as const,
        operationId: command.operationId,
        state: "running" as const,
      };
    });
    async function* operationFrames(signal: AbortSignal) {
      yield {
        threadId: ids.thread,
        operationId: startedOperationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "provider-content",
          channel: "message",
          content: { contentId: liveId, digest: "b".repeat(64), byteLength: 14 },
        },
      } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    const client = fakeClient({
      conversation: conversation as never,
      executeOperation: executeOperation as never,
      operationContent: vi.fn(async (_threadId, _operationId, contentId) =>
        new TextEncoder().encode(
          contentId === promptId ? "Start this first turn" : "LIVE_REPLY_OK",
        ),
      ),
      subscribeOperation: vi.fn((_threadId, _operationId, _cursor, signal) =>
        operationFrames(signal),
      ),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() => expect(result.current.conversation).toEqual([]));

    let started = false;
    await act(async () => {
      started = await result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Start this first turn",
      });
    });

    expect(started).toBe(true);
    await waitFor(() =>
      expect(result.current.conversation.map((message) => message.text)).toEqual([
        "Start this first turn",
        "LIVE_REPLY_OK",
      ]),
    );
    expect(result.current.turnStatus).toBe("running");
    unmount();
  });

  it("the first text of a reply reaches the transcript without waiting for the batch", async () => {
    const promptId = "60000000-0000-4000-8000-000000000053";
    let startedOperationId: string | undefined;
    const conversation = vi.fn(async () =>
      startedOperationId === undefined
        ? { version: 3 as const, threadId: ids.thread, turns: [], nextCursor: 0, hasMore: false }
        : {
            version: 3 as const,
            threadId: ids.thread,
            turns: [
              {
                operationId: startedOperationId,
                providerInstanceId: ids.provider,
                modelId: "model-a",
                sessionId: "80000000-0000-4000-8000-000000000053",
                prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 32 },
                assistant: [],
                status: "incomplete" as const,
                startedAt: now,
                updatedAt: now,
              },
            ],
            nextCursor: 1,
            hasMore: false,
          },
    );
    const executeOperation = vi.fn(async (command) => {
      startedOperationId = command.operationId;
      return {
        kind: "provider-turn-state" as const,
        operationId: command.operationId,
        state: "running" as const,
      };
    });
    const firstRead = deferred<void>();
    const sendSecond = deferred<void>();
    const secondRead = deferred<void>();
    const chunk = (cursor: number, text: string) =>
      ({
        threadId: ids.thread,
        operationId: startedOperationId,
        cursor,
        occurredAt: now,
        displayText: text,
        event: {
          kind: "provider-content",
          channel: "message",
          content: {
            contentId: `60000000-0000-4000-8000-00000000006${cursor}`,
            digest: "b".repeat(64),
            byteLength: text.length,
          },
        },
      }) as never;
    async function* operationFrames(signal: AbortSignal) {
      yield chunk(2, "First words");
      firstRead.resolve();
      await sendSecond.promise;
      yield chunk(3, " and more");
      secondRead.resolve();
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    const client = fakeClient({
      conversation: conversation as never,
      executeOperation: executeOperation as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("Start the turn")),
      subscribeOperation: vi.fn((_threadId, _operationId, _cursor, signal) =>
        operationFrames(signal),
      ),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() => expect(result.current.conversation).toEqual([]));
    await act(async () => {
      await result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Start the turn",
      });
    });
    const replyText = () => result.current.conversation.at(-1)?.text;

    // Read with no wait at all: the batch's timer has had no chance to fire.
    await act(async () => firstRead.promise);
    expect(replyText()).toBe("First words");

    // Later text still waits for the batch.
    await act(async () => {
      sendSecond.resolve();
      await secondRead.promise;
    });
    expect(replyText()).toBe("First words");
    await waitFor(() => expect(replyText()).toBe("First words and more"));
    unmount();
  });

  it("shows the first prompt on an already-open thread after a first turn starts from another reader", async () => {
    const promptId = "60000000-0000-4000-8000-000000000052";
    let startedOperationId: string | undefined;
    const conversation = vi.fn(async () =>
      startedOperationId === undefined
        ? {
            version: 3 as const,
            threadId: ids.thread,
            turns: [],
            nextCursor: 0,
            hasMore: false,
          }
        : {
            version: 3 as const,
            threadId: ids.thread,
            turns: [
              {
                operationId: startedOperationId,
                providerInstanceId: ids.provider,
                modelId: "model-a",
                sessionId: "80000000-0000-4000-8000-000000000052",
                prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 32 },
                assistant: [],
                status: "incomplete" as const,
                startedAt: now,
                updatedAt: now,
              },
            ],
            nextCursor: 1,
            hasMore: false,
          },
    );
    const client = fakeClient({
      conversation: conversation as never,
      executeOperation: vi.fn(async (command) => {
        startedOperationId = command.operationId;
        return {
          kind: "provider-turn-state" as const,
          operationId: command.operationId,
          state: "running" as const,
        };
      }) as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("Start this first turn")),
    });
    const windowReader = renderHook(() =>
      useCheckoutThreadController({ client, reconnectDelayMs: 60_000 }),
    );
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(windowReader.result.current.status).toBe("ready"));
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() => expect(result.current.conversation).toEqual([]));

    await act(async () => {
      await windowReader.result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Start this first turn",
      });
    });

    await act(async () => {
      result.current.refreshConversation();
    });

    await waitFor(() =>
      expect(result.current.conversation.map((message) => message.text)).toEqual([
        "Start this first turn",
        "",
      ]),
    );
    unmount();
    windowReader.unmount();
  });

  it("restores a failed first-turn prompt when its newly created thread becomes active", async () => {
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "operation-failed",
        operationId: "70000000-0000-4000-8000-000000000023",
        failure: { category: "unavailable", message: "Provider is offline." },
      })) as never,
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }) =>
        useCheckoutThreadController({
          ...(activeThreadId === undefined ? {} : { activeThreadId }),
          client,
          reconnectDelayMs: 60_000,
        }),
      { initialProps: { activeThreadId: undefined as ThreadId | undefined } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Keep this first prompt",
      });
    });
    rerender({ activeThreadId: ids.thread });

    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    expect(result.current.pendingDraft).toBe("Keep this first prompt");
    expect(result.current.turnError).toBe("Provider is offline.");
  });

  it("keeps a failed first-turn prompt on a thread that is already open", async () => {
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "operation-failed",
        operationId: "70000000-0000-4000-8000-000000000024",
        failure: { category: "unavailable", message: "Provider is offline." },
      })) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() => expect(result.current.conversation).toEqual([]));

    let started = true;
    await act(async () => {
      started = await result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Keep this first prompt",
      });
    });

    expect(started).toBe(false);
    expect(result.current.pendingDraft).toBe("Keep this first prompt");
    expect(result.current.turnError).toBe("Provider is offline.");
  });

  it("shows the host's own reason when a refused turn start names one", async () => {
    const refusal =
      "This provider cannot carry Octant's Browser tool. Check the provider's connection in Settings, then retry without the Browser selection.";
    const client = fakeClient({
      executeOperation: vi.fn(async () => ({
        kind: "provider-turn-state",
        operationId: "70000000-0000-4000-8000-000000000025",
        state: "failed",
        failure: { category: "failed", message: refusal },
      })) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() => expect(result.current.conversation).toEqual([]));

    let started = true;
    await act(async () => {
      started = await result.current.startThreadTurn({
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
        prompt: "Read this page",
      });
    });

    expect(started).toBe(false);
    expect(result.current.pendingDraft).toBe("Read this page");
    expect(result.current.turnError).toBe(refusal);
    // The create flow reads this to hand the reason to the thread's own
    // controller, which is not the one that started the turn.
    expect(result.current.lastStartRefusal.current).toBe(refusal);
  });

  describe("a send the host refused", () => {
    const refusal =
      "This thread can't pick up where its provider left off. Start a new thread to go on. This conversation stays here.";
    /** The host as it answers a refused start: it journals the turn first, or refuses before one. */
    function refusingHost(journals: boolean) {
      const { client, threads } = windowedHost({ [ids.thread]: { turns: turnsOf("own", 1) } });
      const journal = (operationId: unknown) =>
        threads[ids.thread]?.turns.push({
          ...conversationTurn(String(operationId), "71000000-0000-4000-8100-000000000009"),
          status: "failed",
          failure: { category: "failed", message: refusal },
        });
      const executeOperation = vi.fn(async ({ operationId }: CodeOperationCommand) => {
        if (journals) journal(operationId);
        return {
          kind: "provider-turn-state",
          operationId,
          state: "failed",
          failure: { category: "failed", message: refusal },
        };
      });
      return fakeClient({ ...client, executeOperation: executeOperation as never });
    }
    /** Sends from the open thread's own composer, and tells whether the pill ever had the failure. */
    async function sendIn(client: CheckoutThreadClient) {
      let pillHadIt = false;
      let look = () => {};
      function Pane() {
        const controller = useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        });
        look = () => void controller.refreshConversation();
        pillHadIt ||= controller.turnError !== undefined && !controller.turnErrorInTranscript;
        return <CheckoutWorkspace controller={controller} threadId={ids.thread} />;
      }
      const user = userEvent.setup();
      render(<Pane />);
      expect(await screen.findByText("own reply 0")).toBeVisible();
      const composer = screen.getByLabelText("Follow-up message");
      await user.type(composer, "Go on");
      await user.click(screen.getByRole("button", { name: "Send follow-up" }));
      await waitFor(() => expect(client.executeOperation).toHaveBeenCalledOnce());
      return { composer, look: () => act(() => look()), pillHadIt: () => pillHadIt };
    }

    it("is told by the failed turn in the conversation, and no pill says it again", async () => {
      const sent = await sendIn(refusingHost(true));

      const said = await screen.findAllByText(refusal);
      expect(screen.getByText("Failed")).toBeVisible();
      expect(document.querySelector(".composer-notice")).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(sent.pillHadIt()).toBe(false);
      expect(sent.composer).toHaveValue("Go on");
      // Once on screen, and once aloud as it comes.
      expect(said.filter((place) => place.closest(".sr-only") === null)).toHaveLength(1);
      expect(said.filter((place) => place.closest("[aria-live]") !== null)).toHaveLength(1);
    });

    it("stands in the pill when no turn began that could tell it", async () => {
      const { composer } = await sendIn(refusingHost(false));

      expect(await screen.findByRole("alert")).toHaveTextContent(refusal);
      expect(document.querySelector(".composer-notice")).toContainElement(
        screen.getByRole("alert"),
      );
      expect(screen.getAllByText(refusal)).toHaveLength(1);
      expect(screen.queryByText("Failed")).toBeNull();
      expect(composer).toHaveValue("Go on");
    });

    it("stands in the pill while its turn cannot be read, and leaves once it is", async () => {
      const client = refusingHost(true);
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.conversation).toHaveLength(2));

      vi.mocked(client.conversationWindow)?.mockRejectedValueOnce(new Error("offline"));
      await act(async () => {
        await result.current.sendFollowUp("Go on");
      });
      expect(result.current.turnError).toBe(refusal);
      expect(result.current.turnErrorInTranscript).toBe(false);

      act(() => {
        result.current.refreshConversation();
      });
      await waitFor(() => expect(result.current.conversation).toHaveLength(4));
      expect(result.current.turnErrorInTranscript).toBe(true);
    });

    it("is not held back by a read that never answers", async () => {
      const client = refusingHost(true);
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.conversation).toHaveLength(2));

      vi.mocked(client.conversationWindow)?.mockReturnValueOnce(new Promise(() => undefined));
      vi.useFakeTimers();
      try {
        await act(async () => {
          const sent = result.current.sendFollowUp("Go on");
          await vi.advanceTimersByTimeAsync(2_000);
          await sent;
        });
      } finally {
        vi.useRealTimers();
      }
      expect(result.current.turnError).toBe(refusal);
      expect(result.current.turnErrorInTranscript).toBe(false);
    });

    it("is told by the first turn of a thread whose start another controller made", async () => {
      const client = refusingHost(true);
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.conversation).toHaveLength(2));
      const { result: creating } = renderHook(() => useCheckoutThreadController({ client }));
      await act(async () => {
        await creating.current.startThreadTurn({
          threadId: ids.thread,
          checkoutId: ids.checkout as never,
          prompt: "Go on",
        });
      });
      expect(creating.current.lastRefusedTurn.current).toBeDefined();

      act(() => {
        result.current.showTurnRefusal(refusal, creating.current.lastRefusedTurn.current);
      });
      await waitFor(() => expect(result.current.turnError).toBe(refusal));
      expect(result.current.turnErrorInTranscript).toBe(true);
    });

    it("says nothing over a newer send, when it was handed over and its turn was still looked for", async () => {
      const client = refusingHost(false);
      const { result } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.conversation).toHaveLength(2));
      let answer: (window: never) => void = () => undefined;
      vi.mocked(client.conversationWindow)?.mockReturnValueOnce(
        new Promise((resolve) => (answer = resolve)),
      );
      act(() =>
        result.current.showTurnRefusal(refusal, "70000000-0000-4000-8000-0000000000aa" as never),
      );

      vi.mocked(client.executeOperation).mockImplementation(
        async ({ operationId }) =>
          ({ kind: "provider-turn-state", operationId, state: "running" }) as never,
      );
      vi.mocked(client.subscribeOperation).mockImplementation(
        (_thread, _operation, _cursor, signal) => idleStream(signal as AbortSignal),
      );
      act(() => void result.current.sendFollowUp("Go on"));
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      await act(async () => {
        answer({ version: 1, threadId: ids.thread, turns: [], hasEarlier: false } as never);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(result.current.turnStatus).toBe("running");
      expect(result.current.turnError).toBeUndefined();
    });

    it.each(["before", "while"])(
      "leaves a turn started elsewhere running, when it is handed over %s that turn is read",
      async (order) => {
        const refusedTurn = "70000000-0000-4000-8000-0000000000aa";
        const { client: host, threads } = windowedHost({
          [ids.thread]: { turns: turnsOf("own", 1) },
        });
        const client = fakeClient({
          ...host,
          subscribeOperation: ((_thread, _operation, _cursor, signal) =>
            idleStream(signal as AbortSignal)) as CheckoutThreadClient["subscribeOperation"],
        });
        const { result } = renderHook(() =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client,
            reconnectDelayMs: 60_000,
          }),
        );
        await waitFor(() => expect(result.current.conversation).toHaveLength(2));
        let look: () => void = () => undefined;
        if (order === "while")
          vi.mocked(client.conversationWindow)?.mockReturnValueOnce(
            new Promise((resolve) => {
              look = () =>
                resolve({
                  version: 1,
                  threadId: ids.thread,
                  turns: [],
                  hasEarlier: false,
                } as never);
            }),
          );
        act(() => result.current.showTurnRefusal(refusal, refusedTurn as never));
        if (order === "before") await waitFor(() => expect(result.current.turnError).toBe(refusal));

        threads[ids.thread]?.turns.push(
          {
            ...conversationTurn(refusedTurn, "71000000-0000-4000-8100-000000000009"),
            status: "failed",
            failure: { category: "failed", message: refusal },
          },
          {
            ...conversationTurn(
              "70000000-0000-4000-8000-0000000000bb",
              "71000000-0000-4000-8100-000000000008",
            ),
            status: "incomplete",
          },
        );
        act(() => {
          result.current.refreshConversation();
        });
        await waitFor(() => expect(result.current.turnStatus).toBe("running"));
        await act(async () => {
          look();
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(result.current).toMatchObject({
          turnStatus: "running",
          turnError: refusal,
          turnErrorInTranscript: true,
        });
      },
    );

    it("stays out of the pill once told, when another turn starts elsewhere", async () => {
      const client = refusingHost(true);
      const sent = await sendIn(client);
      expect((await screen.findAllByText(refusal)).length).toBeGreaterThan(0);
      vi.mocked(client.subscribeOperation).mockImplementation(
        (_thread, _operation, _cursor, signal) => idleStream(signal as AbortSignal),
      );
      const window = await client.conversationWindow!(ids.thread, { limit: 10 });
      vi.mocked(client.conversationWindow!).mockResolvedValue({
        ...window,
        turns: [
          ...window.turns,
          {
            ...conversationTurn(
              "70000000-0000-4000-8000-0000000000bb",
              "71000000-0000-4000-8100-000000000008",
            ),
            status: "incomplete",
          },
        ],
      } as never);
      sent.look();
      expect(await screen.findByRole("button", { name: /^Stop/ })).toBeVisible();
      expect(document.querySelector(".composer-notice")?.textContent ?? "").not.toContain(refusal);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("is told by the turn alone in a thread opened after its first turn was refused", async () => {
      const client = refusingHost(true);
      let pillHadIt = false;
      const { result, rerender } = renderHook(
        ({ open }: { open: boolean }) => {
          const controller = useCheckoutThreadController({
            ...(open ? { activeThreadId: ids.thread } : {}),
            client,
            reconnectDelayMs: 60_000,
          });
          pillHadIt ||=
            open && controller.turnError !== undefined && !controller.turnErrorInTranscript;
          return controller;
        },
        { initialProps: { open: false } },
      );
      await act(async () => {
        await result.current.startThreadTurn({
          threadId: ids.thread,
          checkoutId: ids.checkout as never,
          prompt: "Go on",
        });
      });
      rerender({ open: true });
      // The first drawing still has what the start left; opening the thread clears it.
      pillHadIt = false;
      await waitFor(() => expect(result.current.turnError).toBe(refusal));
      expect(result.current).toMatchObject({
        pendingDraft: "Go on",
        turnErrorInTranscript: true,
        turnStatus: "failed",
      });
      expect(pillHadIt).toBe(false);
    });
  });

  it("puts a refusal it did not perform in front of the person", async () => {
    const client = fakeClient({});
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    act(() => {
      result.current.showTurnRefusal(
        "This provider cannot carry Octant's Browser tool. Check the provider's connection in Settings, then retry without the Browser selection.",
      );
    });

    expect(result.current.turnStatus).toBe("failed");
    expect(result.current.turnError).toBe(
      "This provider cannot carry Octant's Browser tool. Check the provider's connection in Settings, then retry without the Browser selection.",
    );
  });

  it("restores a persisted waiting turn and its operation when the thread reopens", async () => {
    const promptId = "60000000-0000-4000-8000-000000000053";
    const operationId = "70000000-0000-4000-8000-000000000053";
    const subscribeOperation = vi.fn((_threadId, _operationId, _cursor, signal: AbortSignal) =>
      idleStream(signal),
    );
    const client = fakeClient({
      conversation: vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [
          {
            operationId,
            providerInstanceId: ids.provider,
            modelId: "model-a",
            sessionId: "80000000-0000-4000-8000-000000000053",
            prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 25 },
            assistant: [],
            status: "waiting" as const,
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 1,
        hasMore: false,
      })) as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("Approve the waiting turn")),
      subscribeOperation: subscribeOperation as never,
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.turnStatus).toBe("waiting"));
    expect(result.current.conversation.at(-1)?.status).toBe("waiting");
    expect(subscribeOperation).toHaveBeenCalledWith(
      ids.thread,
      operationId,
      0,
      expect.any(AbortSignal),
    );

    unmount();
  });

  it.each([
    { cause: "restart" as const, named: true },
    { cause: undefined, named: false },
  ])(
    "names the tail turn a host restart cut off when the thread reopens (cause $cause)",
    async ({ cause, named }) => {
      const promptId = "60000000-0000-4000-8000-000000000054";
      const operationId = "70000000-0000-4000-8000-000000000054";
      const client = fakeClient({
        conversation: vi.fn(async () => ({
          version: 3 as const,
          threadId: ids.thread,
          turns: [
            {
              operationId,
              providerInstanceId: ids.provider,
              modelId: "model-a",
              sessionId: "80000000-0000-4000-8000-000000000054",
              prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 13 },
              assistant: [],
              status: "interrupted" as const,
              failure: {
                category: "failed" as const,
                message: "Octant restarted while this turn was running, so it did not finish.",
                ...(cause === undefined ? {} : { cause }),
              },
              startedAt: now,
              updatedAt: now,
            },
          ],
          nextCursor: 1,
          hasMore: false,
        })) as never,
        operationContent: vi.fn(async () => new TextEncoder().encode("Fix the build")),
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );

      await waitFor(() => expect(result.current.conversation.length).toBeGreaterThan(0));
      expect(result.current.restartCutOffTurnOperationId).toBe(named ? operationId : undefined);
      // The resume opt-in stays bound to a usage-limited turn alone.
      expect(result.current.latestProviderTurnOperationId).toBeUndefined();

      unmount();
    },
  );

  it("says of a stored reply that the person stopped it, though the agent had begun to answer", async () => {
    const turn = (index: number, ending: object) => ({
      operationId: `70000000-0000-4000-8000-00000000006${index}`,
      providerInstanceId: ids.provider,
      modelId: "model-a",
      sessionId: "80000000-0000-4000-8000-000000000060",
      prompt: {
        contentId: "60000000-0000-4000-8000-000000000060",
        digest: "a".repeat(64),
        byteLength: 13,
      },
      assistant: [
        {
          contentId: "60000000-0000-4000-8000-000000000061",
          digest: "b".repeat(64),
          byteLength: 9,
        },
      ],
      status: "interrupted" as const,
      startedAt: now,
      updatedAt: now,
      ...ending,
    });
    const failure = (message: string) => ({ failure: { category: "failed" as const, message } });
    const client = fakeClient({
      conversation: vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [
          turn(1, { stopRequested: true, ...failure("The provider ended the turn.") }),
          turn(2, failure("Code turn was cancelled.")),
          turn(3, failure("The working folder became unavailable.")),
        ],
        nextCursor: 3,
        hasMore: false,
      })) as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("So far")),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.conversation).toHaveLength(6));
    const replies = result.current.conversation.filter((message) => message.role === "assistant");
    expect(replies.map((reply) => [reply.text, reply.stoppedByPerson])).toEqual([
      ["So far", true],
      ["So far", true],
      ["So far", undefined],
    ]);
  });

  it("shows source history through the chosen response in a fork", async () => {
    const promptId = "60000000-0000-4000-8000-000000000010";
    const replyId = "60000000-0000-4000-8000-000000000011";
    const operationId = "70000000-0000-4000-8000-000000000010";
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          operationId,
          providerInstanceId: ids.provider,
          modelId: "model-before-rebind",
          sessionId: "80000000-0000-4000-8000-000000000010",
          prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 11 },
          assistant: [{ contentId: replyId, digest: "b".repeat(64), byteLength: 12 }],
          status: "failed" as const,
          startedAt: now,
          updatedAt: now,
        },
      ],
      nextCursor: 42,
      hasMore: false,
    }));
    const operationContent = vi.fn();
    const operationContents = vi.fn(async (request) => ({
      threadId: request.threadId,
      items: [
        { operationId, contentId: promptId, text: "check tests" },
        { operationId, contentId: replyId, text: "tests failed" },
      ],
    }));
    const parentId = "10000000-0000-4000-8000-000000000099" as ThreadId;
    const sourceConversation = conversation;
    const refresh = deferred<void>();
    async function* refreshStream(signal: AbortSignal) {
      await refresh.promise;
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      yield* idleStream(signal);
    }
    const client = fakeClient({
      subscribe: vi.fn((_id, _cursor, signal) => refreshStream(signal)),
      thread: vi.fn(async (threadId) =>
        threadId === parentId
          ? { ...view(1), thread: { ...view(1).thread, id: parentId } }
          : {
              ...view(1),
              thread: {
                ...view(1).thread,
                forkedFrom: { threadId: parentId, throughOperationId: operationId },
              },
            },
      ),
      conversation: vi.fn(async (threadId) =>
        threadId === parentId
          ? { ...(await sourceConversation()), threadId: parentId }
          : { version: 3, threadId, turns: [], nextCursor: 0, hasMore: false },
      ) as never,
      operationContent,
      operationContents,
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    // The fork reads its own thread, the source thread and the source's
    // conversation before any text shows. Under the full web suite's load that
    // once took longer than the default second (the list was still empty,
    // 2026-12-16).
    await waitFor(
      () =>
        expect(result.current.conversation.map((message) => message.text)).toEqual([
          "check tests",
          "tests failed",
        ]),
      { timeout: 3_000 },
    );
    expect(result.current.conversation[1]).toMatchObject({
      operationId,
      sourceThreadId: parentId,
      providerInstanceId: ids.provider,
      modelId: "model-before-rebind",
      status: "failed",
    });

    expect(operationContents).toHaveBeenCalledOnce();
    expect(operationContent).not.toHaveBeenCalled();
    refresh.resolve();
    await waitFor(() => expect(client.conversation).toHaveBeenCalledTimes(3));
    expect(result.current.conversation.map((message) => message.text)).toEqual([
      "check tests",
      "tests failed",
    ]);
    unmount();
  });

  it("shows a fork's source history once when reading the fork again fails on a host read whole", async () => {
    const operationId = "70000000-0000-4000-8000-000000000010";
    const parentId = "10000000-0000-4000-8000-000000000099" as ThreadId;
    const forkConversation = vi.fn(async (threadId: unknown) => ({
      version: 3 as const,
      threadId,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    }));
    const client = fakeClient({
      thread: vi.fn(async (threadId) =>
        threadId === parentId
          ? { ...view(1), thread: { ...view(1).thread, id: parentId } }
          : {
              ...view(1),
              thread: {
                ...view(1).thread,
                forkedFrom: { threadId: parentId, throughOperationId: operationId },
              },
            },
      ),
      conversation: vi.fn(async (threadId) =>
        threadId === parentId
          ? {
              version: 3,
              threadId: parentId,
              turns: [
                {
                  ...conversationTurn(operationId, "60000000-0000-4000-8000-000000000010"),
                  assistant: [
                    {
                      contentId: "60000000-0000-4000-8000-000000000011",
                      digest: "b".repeat(64),
                      byteLength: 12,
                    },
                  ],
                },
              ],
              nextCursor: 1,
              hasMore: false,
            }
          : forkConversation(threadId),
      ) as never,
      operationContents: vi.fn(async (request) => ({
        threadId: request.threadId,
        items: request.items.map((item: object) => ({ ...item, text: "source text" })),
      })) as never,
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.conversation).toHaveLength(2));

    forkConversation.mockRejectedValueOnce(new Error("offline"));
    act(() => {
      result.current.refreshConversation();
    });
    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be refreshed."),
    );
    await act(async () => undefined);
    expect(result.current.conversation).toHaveLength(2);
    unmount();
  });

  it("takes the refresh warning down when a later change to the thread reads its history", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    async function* changes(signal: AbortSignal) {
      await first.promise;
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      await second.promise;
      yield {
        threadId: ids.thread,
        sequence: 3,
        event: { kind: "thread-updated", thread: thread(3) },
      } as never;
      yield* idleStream(signal);
    }
    const client = fakeClient({
      subscribe: vi.fn((_id, _cursor, signal) => changes(signal)),
      thread: vi.fn(async () => view(1)),
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));

    vi.mocked(client.thread).mockImplementation(async () => view(2));
    vi.mocked(client.conversation).mockRejectedValueOnce(new Error("offline"));
    first.resolve();
    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be refreshed."),
    );
    vi.mocked(client.thread).mockImplementation(async () => view(3));
    second.resolve();
    await waitFor(() => expect(client.conversation).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(result.current.turnError).toBeUndefined());
    unmount();
  });

  it("shows the history as loaded when a change to the thread reads it after the first read failed", async () => {
    const change = deferred<void>();
    async function* changes(signal: AbortSignal) {
      await change.promise;
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      yield* idleStream(signal);
    }
    const client = fakeClient({
      subscribe: vi.fn((_id, _cursor, signal) => changes(signal)),
    } as never);
    vi.mocked(client.conversation).mockRejectedValueOnce(new Error("offline"));
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.conversationHistory).toBe("unavailable"));
    expect(result.current.turnError).toBe("Conversation history could not be loaded.");

    vi.mocked(client.thread).mockImplementation(async () => view(2));
    change.resolve();
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
    expect(result.current.turnError).toBeUndefined();
    unmount();
  });

  it("says the open thread was rewound after its latest session, as the host's newest read says it", async () => {
    const page = (rewound: boolean) => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [],
      nextCursor: 0,
      hasMore: false,
      ...(rewound ? { rewoundAfterSession: true as const } : {}),
    });
    const client = fakeClient({ conversation: vi.fn(async () => page(true)) as never } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.rewoundAfterSession).toBe(true));

    // A turn sent since starts a session of its own, and the next read says so.
    vi.mocked(client.conversation).mockImplementation(async () => page(false) as never);
    act(() => result.current.refreshConversation());
    await waitFor(() => expect(result.current.rewoundAfterSession).toBe(false));
    unmount();
  });

  it("offers no restore point on a checkout the open thread moved to, though reading it again fails", async () => {
    const checkpoint = { worktree: "c".repeat(40), index: "d".repeat(40) };
    const replacement = "40000000-0000-4000-8000-000000000002";
    const client = fakeClient({
      conversation: vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [],
        nextCursor: 0,
        hasMore: false,
        restoreUndo: checkpoint,
      })) as never,
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.restoreUndo).toEqual(checkpoint));

    // The person moves the open thread onto the Project's checkout, and the
    // read of its history that follows fails.
    const rebound = {
      ...view(2),
      checkout: { ...checkout(), id: replacement as never },
      thread: { ...thread(2), checkoutId: replacement as never },
    };
    vi.mocked(client.thread).mockImplementation(async () => rebound);
    vi.mocked(client.execute).mockResolvedValueOnce({
      kind: "thread-checkout-rebind",
      threadId: ids.thread,
      outcome: { status: "rebound", thread: rebound.thread, checkout: rebound.checkout },
    } as never);
    vi.mocked(client.conversation).mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await result.current.rebindThreadCheckout(ids.thread);
    });
    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be refreshed."),
    );
    await waitFor(() => expect(result.current.activeView?.checkout.id).toBe(replacement));
    expect(result.current.restoreUndo).toBeUndefined();
    unmount();
  });

  it("offers a restore's way back only on the thread and checkout the restore ran on", async () => {
    const checkpoint = { worktree: "c".repeat(40), index: "d".repeat(40) };
    const replacement = "40000000-0000-4000-8000-000000000002";
    const client = fakeClient();
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.checkout.id).toBe(ids.checkout));

    // The thread moves to another checkout while a restore sent to the old
    // one is still running; its result arrives after the new view is in.
    const rebound = {
      ...view(2),
      checkout: { ...checkout(), id: replacement as never },
      thread: { ...thread(2), checkoutId: replacement as never },
    };
    vi.mocked(client.thread).mockImplementation(async () => rebound);
    vi.mocked(client.bootstrap).mockImplementation(async () => ({
      ...bootstrap(2),
      checkouts: [rebound.checkout],
      threads: [rebound.thread],
    }));
    vi.mocked(client.execute).mockResolvedValueOnce({
      kind: "thread-checkout-rebind",
      threadId: ids.thread,
      outcome: { status: "rebound", thread: rebound.thread, checkout: rebound.checkout },
    } as never);
    await act(async () => {
      await result.current.rebindThreadCheckout(ids.thread);
    });
    await waitFor(() => expect(result.current.activeView?.checkout.id).toBe(replacement));

    act(() => {
      result.current.noteRestoreUndo(checkpoint, {
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
      });
    });
    expect(result.current.restoreUndo).toBeUndefined();
    act(() => {
      result.current.noteRestoreUndo(checkpoint, {
        threadId: ids.thread,
        checkoutId: replacement as never,
      });
    });
    expect(result.current.restoreUndo).toEqual(checkpoint);
    // A late result for the old checkout, or for another thread, is not
    // offered here, and does not take this checkout's own way back either.
    const elsewhere = { worktree: "e".repeat(40), index: "f".repeat(40) };
    act(() => {
      result.current.noteRestoreUndo(elsewhere, {
        threadId: ids.thread,
        checkoutId: ids.checkout as never,
      });
    });
    act(() => {
      result.current.noteRestoreUndo(elsewhere, {
        threadId: "10000000-0000-4000-8000-000000000002" as ThreadId,
        checkoutId: replacement as never,
      });
    });
    expect(result.current.restoreUndo).toEqual(checkpoint);
    unmount();
  });

  it("keeps the thread's usage and restore point when a later page of reading it again fails on a host read whole", async () => {
    const [older, newer] = turnsOf("own", 2);
    const checkpoint = { worktree: "c".repeat(40), index: "d".repeat(40) };
    const page = (cursor: number) => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [cursor === 0 ? older : newer],
      nextCursor: cursor + 1,
      hasMore: cursor === 0,
      restoreUndo: checkpoint,
    });
    const client = fakeClient({
      conversation: vi.fn(async (_threadId, cursor: number) => page(cursor)) as never,
      operationContents: vi.fn(async (request) => ({
        threadId: request.threadId,
        items: request.items.map((item: object) => ({ ...item, text: "text" })),
      })) as never,
    } as never);
    const { result, rerender, unmount } = renderHook(
      ({ threadId }: { threadId: ThreadId }) =>
        useCheckoutThreadController({ activeThreadId: threadId, client, reconnectDelayMs: 60_000 }),
      { initialProps: { threadId: ids.thread } },
    );
    await waitFor(() => expect(result.current.threadUsage.outputTokens).toBe(21));
    expect(result.current.restoreUndo).toEqual(checkpoint);

    vi.mocked(client.conversation)
      .mockImplementationOnce(async () => page(0) as never)
      .mockRejectedValueOnce(new Error("offline"));
    act(() => {
      result.current.refreshConversation();
    });
    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be refreshed."),
    );
    expect(result.current.threadUsage.outputTokens).toBe(21);
    expect(result.current.restoreUndo).toEqual(checkpoint);

    // A restore point is never offered on another thread's checkout.
    vi.mocked(client.conversation).mockImplementation(() => new Promise(() => undefined));
    rerender({ threadId: "10000000-0000-4000-8000-000000000002" as ThreadId });
    expect(result.current.restoreUndo).toBeUndefined();
    unmount();
  });

  it("keeps a fork's whole transcript when a later page of reading it again fails on a host read whole", async () => {
    const operationId = "70000000-0000-4000-8000-000000000010";
    const parentId = "10000000-0000-4000-8000-000000000099" as ThreadId;
    const ownPage = (cursor: number) => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        conversationTurn(
          `70000000-0000-4000-8000-00000000002${String(cursor)}`,
          `60000000-0000-4000-8000-00000000002${String(cursor)}`,
        ),
      ],
      nextCursor: cursor + 1,
      hasMore: cursor === 0,
    });
    const forkConversation = vi.fn(async (_threadId: unknown, cursor: number) => ownPage(cursor));
    const client = fakeClient({
      thread: vi.fn(async (threadId) =>
        threadId === parentId
          ? { ...view(1), thread: { ...view(1).thread, id: parentId } }
          : {
              ...view(1),
              thread: {
                ...view(1).thread,
                forkedFrom: { threadId: parentId, throughOperationId: operationId },
              },
            },
      ),
      conversation: vi.fn(async (threadId, cursor) =>
        threadId === parentId
          ? {
              version: 3,
              threadId: parentId,
              turns: [conversationTurn(operationId, "60000000-0000-4000-8000-000000000010")],
              nextCursor: 1,
              hasMore: false,
            }
          : forkConversation(threadId, cursor),
      ) as never,
      operationContents: vi.fn(async (request) => ({
        threadId: request.threadId,
        items: request.items.map((item: object) => ({ ...item, text: "text" })),
      })) as never,
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.conversation).toHaveLength(6));
    const shown = result.current.conversation.map((message) => message.id);

    forkConversation
      .mockImplementationOnce(async (_threadId, cursor) => ownPage(cursor))
      .mockRejectedValueOnce(new Error("offline"));
    act(() => {
      result.current.refreshConversation();
    });
    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be refreshed."),
    );
    await act(async () => undefined);
    expect(result.current.conversation.map((message) => message.id)).toEqual(shown);
    unmount();
  });

  it("keeps a fork readable when its source history is unavailable", async () => {
    const promptId = "60000000-0000-4000-8000-000000000010";
    const replyId = "60000000-0000-4000-8000-000000000011";
    const operationId = "70000000-0000-4000-8000-000000000010";
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          operationId,
          providerInstanceId: ids.provider,
          modelId: "model-before-rebind",
          sessionId: "80000000-0000-4000-8000-000000000010",
          prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 11 },
          assistant: [{ contentId: replyId, digest: "b".repeat(64), byteLength: 12 }],
          status: "failed" as const,
          startedAt: now,
          updatedAt: now,
        },
      ],
      nextCursor: 42,
      hasMore: false,
    }));
    const operationContent = vi.fn();
    const operationContents = vi.fn(async (request) => ({
      threadId: request.threadId,
      items: [
        { operationId, contentId: promptId, text: "check tests" },
        { operationId, contentId: replyId, text: "tests failed" },
      ],
    }));
    const parentId = "10000000-0000-4000-8000-000000000099" as ThreadId;
    const client = fakeClient({
      thread: vi.fn(async (threadId) =>
        threadId === parentId
          ? Promise.reject(new Error("Source unavailable"))
          : {
              ...view(1),
              thread: {
                ...view(1).thread,
                forkedFrom: { threadId: parentId, throughOperationId: operationId },
              },
            },
      ),
      conversation,
      operationContent,
      operationContents,
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() =>
      expect(result.current.conversation.map((message) => message.text)).toEqual([
        "check tests",
        "tests failed",
      ]),
    );
    expect(result.current.conversation[1]).toMatchObject({
      operationId,
      startedAt: now,
      providerInstanceId: ids.provider,
      modelId: "model-before-rebind",
      status: "failed",
    });

    expect(operationContents).toHaveBeenCalledOnce();
    expect(operationContent).not.toHaveBeenCalled();
    expect(result.current.conversationHistory).toBe("loaded");
    expect(result.current.turnError).toBe("Inherited conversation history could not be loaded.");
    unmount();
  });

  it("hydrates authoritative conversation evidence after reload", async () => {
    const promptId = "60000000-0000-4000-8000-000000000010";
    const replyId = "60000000-0000-4000-8000-000000000011";
    const operationId = "70000000-0000-4000-8000-000000000010";
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          operationId,
          providerInstanceId: ids.provider,
          modelId: "model-before-rebind",
          sessionId: "80000000-0000-4000-8000-000000000010",
          prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 11 },
          assistant: [{ contentId: replyId, digest: "b".repeat(64), byteLength: 12 }],
          status: "failed" as const,
          startedAt: now,
          updatedAt: now,
        },
      ],
      nextCursor: 42,
      hasMore: false,
    }));
    const operationContent = vi.fn();
    const operationContents = vi.fn(async () => ({
      threadId: ids.thread,
      items: [
        { operationId, contentId: promptId, text: "check tests" },
        { operationId, contentId: replyId, text: "tests failed" },
      ],
    }));
    const client = fakeClient({
      conversation: conversation as never,
      operationContent,
      operationContents,
    } as never);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() =>
      expect(result.current.conversation.map((message) => message.text)).toEqual([
        "check tests",
        "tests failed",
      ]),
    );
    expect(result.current.conversation[1]).toMatchObject({
      operationId,
      providerInstanceId: ids.provider,
      modelId: "model-before-rebind",
      status: "failed",
    });
    expect(conversation).toHaveBeenCalledWith(ids.thread, 0, 50, expect.any(AbortSignal));
    expect(operationContents).toHaveBeenCalledOnce();
    expect(operationContent).not.toHaveBeenCalled();
    unmount();
  });

  it("paints the first checkout conversation page while older history is still loading", async () => {
    const secondPage = deferred<CheckoutConversationPage>();
    const firstOperationId = "70000000-0000-4000-8000-000000000030";
    const secondOperationId = "70000000-0000-4000-8000-000000000031";
    const firstPromptId = "60000000-0000-4000-8000-000000000030";
    const secondPromptId = "60000000-0000-4000-8000-000000000031";
    const conversation = vi.fn((_threadId, cursor) =>
      cursor === 0
        ? Promise.resolve({
            version: 3 as const,
            threadId: ids.thread,
            turns: [conversationTurn(firstOperationId, firstPromptId)],
            nextCursor: 1,
            hasMore: true,
          })
        : secondPage.promise,
    );
    const operationContents = vi.fn(async (input: CodeEvidenceBatchRequest) => ({
      threadId: input.threadId,
      items: input.items.map((item) => ({
        ...item,
        text: item.contentId === firstPromptId ? "First visible page" : "Second visible page",
      })),
    }));
    const client = fakeClient({ conversation: conversation as never, operationContents });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.conversation[0]?.text).toBe("First visible page"));
    expect(result.current.conversationHistory).toBe("loading");

    secondPage.resolve({
      version: 3,
      threadId: ids.thread,
      turns: [conversationTurn(secondOperationId, secondPromptId)],
      nextCursor: 2,
      hasMore: false,
    });
    await waitFor(() =>
      expect(result.current.conversation.map((message) => message.text)).toContain(
        "Second visible page",
      ),
    );
  });

  it("falls back to individual evidence reads when an older host has no batch route", async () => {
    const operationId = "70000000-0000-4000-8000-000000000032";
    const promptId = "60000000-0000-4000-8000-000000000032";
    const operationContent = vi.fn(async () => new TextEncoder().encode("Legacy host prompt"));
    const client = fakeClient({
      conversation: vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [conversationTurn(operationId, promptId)],
        nextCursor: 1,
        hasMore: false,
      })) as never,
      operationContents: vi.fn(async () => Promise.reject(new Error("404 Not Found"))),
      operationContent,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.conversation[0]?.text).toBe("Legacy host prompt"));
    expect(result.current.conversationHistory).toBe("loaded");
    expect(operationContent).toHaveBeenCalledOnce();
  });

  it("falls back when a batch response omits one requested evidence item", async () => {
    const operationId = "70000000-0000-4000-8000-000000000035";
    const promptId = "60000000-0000-4000-8000-000000000035";
    const operationContent = vi.fn(async () => new TextEncoder().encode("Recovered missing item"));
    const client = fakeClient({
      conversation: vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [conversationTurn(operationId, promptId)],
        nextCursor: 1,
        hasMore: false,
      })) as never,
      operationContents: vi.fn(async () => ({ threadId: ids.thread, items: [] })),
      operationContent,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() =>
      expect(result.current.conversation[0]?.text).toBe("Recovered missing item"),
    );
    expect(operationContent).toHaveBeenCalledOnce();
  });

  it("replays the steps a reopened turn recorded, not just its message", async () => {
    const promptId = "60000000-0000-4000-8000-000000000012";
    const replyId = "60000000-0000-4000-8000-000000000013";
    const reasoningId = "60000000-0000-4000-8000-000000000014";
    const operationId = "70000000-0000-4000-8000-000000000012";
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          operationId,
          providerInstanceId: ids.provider,
          modelId: "model-a",
          sessionId: "80000000-0000-4000-8000-000000000012",
          prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 11 },
          assistant: [{ contentId: replyId, digest: "b".repeat(64), byteLength: 12 }],
          steps: [
            {
              kind: "reasoning" as const,
              content: { contentId: reasoningId, digest: "c".repeat(64), byteLength: 9 },
            },
            {
              kind: "tool" as const,
              toolCallId: "90000000-0000-4000-8000-000000000012",
              toolName: "Read",
              state: "completed" as const,
              summary: "read 40 lines",
            },
          ],
          stepsTruncated: true,
          status: "completed" as const,
          startedAt: now,
          updatedAt: now,
        },
      ],
      nextCursor: 43,
      hasMore: false,
    }));
    const operationContent = vi.fn(async (_threadId, _operationId, contentId) =>
      new TextEncoder().encode(
        contentId === promptId ? "check tests" : contentId === replyId ? "done" : "weighing it",
      ),
    );
    const client = fakeClient({ conversation: conversation as never, operationContent });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() =>
      expect(result.current.turnActivity.get(operationId)).toMatchObject({
        reasoning: "weighing it",
        truncated: true,
      }),
    );
    expect(result.current.turnActivity.get(operationId)?.rows).toEqual([
      {
        kind: "tool",
        id: "90000000-0000-4000-8000-000000000012",
        toolName: "Read",
        state: "completed",
        summary: "read 40 lines",
      },
    ]);
    unmount();
  });

  it("refreshes the active conversation when the first provider turn completes", async () => {
    const promptId = "60000000-0000-4000-8000-000000000020";
    const replyId = "60000000-0000-4000-8000-000000000021";
    const operationId = "70000000-0000-4000-8000-000000000020";
    const conversation = vi
      .fn()
      .mockResolvedValueOnce({
        version: 3,
        threadId: ids.thread,
        turns: [
          {
            operationId,
            providerInstanceId: ids.provider,
            modelId: "model-a",
            sessionId: "80000000-0000-4000-8000-000000000020",
            prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 47 },
            assistant: [],
            status: "incomplete",
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 1,
        hasMore: false,
      })
      .mockResolvedValueOnce({
        version: 3,
        threadId: ids.thread,
        turns: [
          {
            operationId,
            providerInstanceId: ids.provider,
            modelId: "model-a",
            sessionId: "80000000-0000-4000-8000-000000000020",
            prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 47 },
            assistant: [],
            status: "incomplete",
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 1,
        hasMore: false,
      })
      .mockResolvedValue({
        version: 3,
        threadId: ids.thread,
        turns: [
          {
            operationId,
            providerInstanceId: ids.provider,
            modelId: "model-a",
            sessionId: "80000000-0000-4000-8000-000000000020",
            prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 47 },
            assistant: [{ contentId: replyId, digest: "b".repeat(64), byteLength: 10 }],
            status: "completed",
            startedAt: now,
            updatedAt: now,
          },
        ],
        nextCursor: 1,
        hasMore: false,
      });
    async function* completionStream(signal: AbortSignal) {
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    const client = fakeClient({
      conversation: conversation as never,
      operationContent: vi.fn(async (_threadId, _operationId, contentId) =>
        new TextEncoder().encode(
          contentId === promptId ? "Reply exactly PROJECT_OK" : "PROJECT_OK",
        ),
      ),
      subscribe: vi.fn((_threadId, _cursor, signal) => completionStream(signal)),
      thread: vi.fn().mockResolvedValueOnce(view(1)).mockResolvedValue(view(2)),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.turnStatus).toBe("running"));
    await waitFor(() =>
      expect(result.current.conversation.at(-1)).toMatchObject({
        role: "assistant",
        status: "completed",
        text: "PROJECT_OK",
      }),
    );
    expect(conversation).toHaveBeenCalledTimes(4);
    expect(conversation).toHaveBeenNthCalledWith(3, ids.thread, 0, 1, expect.any(AbortSignal));
    expect(result.current.turnStatus).toBe("idle");
    unmount();
  });

  it.each(["resumed", "sent"] as const)(
    "keeps the same reply metadata on a %s operation stream",
    async (path) => {
      const operationId = "70000000-0000-4000-8000-000000000030";
      const promptId = "60000000-0000-4000-8000-000000000030";
      const changedFiles = { files: [], total: 0, truncated: false };
      const preview = { status: "unavailable", explanation: "No readable capture." };
      async function* frames(signal: AbortSignal) {
        for (const [index, event] of [
          { kind: "conversation-turn-changed-files", changedFiles },
          { kind: "conversation-turn-review-preview", preview },
          {
            kind: "context-handoff-attached",
            reason: "fork-native-session",
            forkedFrom: { threadId: ids.thread, throughOperationId: operationId },
          },
        ].entries()) {
          yield {
            threadId: ids.thread,
            operationId,
            cursor: index + 2,
            occurredAt: now,
            event,
          } as never;
        }
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      }
      const api = fakeClient({
        conversation: vi.fn(async () => ({
          version: 3,
          threadId: ids.thread,
          turns:
            path === "resumed"
              ? [{ ...conversationTurn(operationId, promptId), status: "incomplete" }]
              : [],
          nextCursor: 1,
          hasMore: false,
        })) as never,
        subscribeOperation: vi.fn((_thread, _operation, _cursor, signal) => frames(signal)),
        putEvidence: vi.fn(async () => ({
          contentId: promptId,
          digest: "a".repeat(64),
          byteLength: 4,
        })) as never,
        executeOperation: vi.fn(async () => ({
          kind: "provider-turn-state",
          operationId,
          state: "running",
        })) as never,
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({ activeThreadId: ids.thread, client: api }),
      );
      await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
      if (path === "sent")
        act(() => {
          void result.current.sendFollowUp("Continue");
        });
      await waitFor(() =>
        expect(result.current.conversation.at(-1)).toMatchObject({
          role: "assistant",
          changedFiles,
          reviewPreview: preview,
          handoff: { reason: "fork-native-session" },
        }),
      );
      unmount();
    },
  );

  it("streams visible content from an already-running first provider turn", async () => {
    const promptId = "60000000-0000-4000-8000-000000000030";
    const liveId = "60000000-0000-4000-8000-000000000031";
    const operationId = "70000000-0000-4000-8000-000000000030";
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          operationId,
          providerInstanceId: ids.provider,
          modelId: "model-a",
          sessionId: "80000000-0000-4000-8000-000000000030",
          prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 25 },
          assistant: [],
          status: "incomplete" as const,
          startedAt: now,
          updatedAt: now,
        },
      ],
      nextCursor: 1,
      hasMore: false,
    }));
    async function* operationFrames(signal: AbortSignal) {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: {
          kind: "provider-content",
          channel: "message",
          content: { contentId: liveId, digest: "b".repeat(64), byteLength: 14 },
        },
      } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    const client = fakeClient({
      conversation: conversation as never,
      operationContent: vi.fn(async (_threadId, _operationId, contentId) =>
        new TextEncoder().encode(
          contentId === promptId ? "Start this first turn" : "LIVE_REPLY_OK",
        ),
      ),
      subscribeOperation: vi.fn((_threadId, _operationId, _cursor, signal) =>
        operationFrames(signal),
      ),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() =>
      expect(result.current.conversation.at(-1)).toMatchObject({
        role: "assistant",
        text: "LIVE_REPLY_OK",
        status: "incomplete",
      }),
    );
    expect(result.current.turnStatus).toBe("running");
    unmount();
  });

  describe("a message the person sent into a running turn", () => {
    const operationId = "70000000-0000-4000-8000-000000000040";
    const steered = (index: number, body: string) => ({
      messageId: `60000000-0000-4000-8000-00000000005${index}`,
      body,
      steeredAt: now as never,
    });

    /**
     * A thread whose newest turn runs. The host's recorded turn never holds
     * what the stream already showed, so any read that rewrote the transcript
     * would roll the reply, the tool step and the task list back.
     */
    function runningThread() {
      const turn = {
        ...conversationTurn(operationId, "60000000-0000-4000-8000-000000000001"),
        status: "incomplete" as const,
      };
      const host = windowedHost({ [String(ids.thread)]: { turns: [turn] } });
      const queue: unknown[] = [];
      let wake = () => {};
      const emit = (cursor: number, event: unknown) => {
        queue.push({ threadId: ids.thread, operationId, cursor, occurredAt: now, event });
        wake();
      };
      async function* frames(signal: AbortSignal) {
        while (!signal.aborted) {
          const next = queue.shift();
          if (next !== undefined) {
            yield next as never;
            // The host ends an operation's stream with the operation.
            if (JSON.stringify(next).includes('"kind":"operation-state"')) return;
            continue;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        }
      }
      const say = (cursor: number, contentId: string) =>
        emit(cursor, {
          kind: "provider-content",
          channel: "message",
          content: { contentId, digest: "b".repeat(64), byteLength: 8 },
        });
      const client = fakeClient({
        ...host.client,
        operationContent: vi.fn(async (_threadId, _operationId, contentId) =>
          new TextEncoder().encode(contentId === "part-1" ? "First half" : ", second half"),
        ) as never,
        subscribeOperation: vi.fn((_threadId, _operationId, _cursor, signal) =>
          frames(signal),
        ) as never,
      });
      const hold = (messages: ReadonlyArray<ReturnType<typeof steered>>, turnOf = operationId) => {
        const stored = host.threads[String(ids.thread)];
        stored?.turns.splice(0, 1, {
          ...turn,
          operationId: turnOf,
          steeredMessages: messages,
        } as never);
      };
      return { client, emit, hold, host, say };
    }

    const reply = (
      messages: ReadonlyArray<{ readonly role: string; readonly operationId?: unknown }>,
    ) => messages.find((message) => message.role === "assistant") as never;

    it("shows at once when the queue changes, with the reply, tool steps and tasks streamed so far", async () => {
      const { client, emit, hold, say } = runningThread();
      const { result, rerender, unmount } = renderHook(
        ({ revision }) =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client,
            messageQueueRevision: revision,
            navigationRefreshMs: 0,
            reconnectDelayMs: 60_000,
          }),
        { initialProps: { revision: 1 } },
      );
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      act(() => {
        say(1, "part-1");
        emit(2, {
          kind: "tool-activity",
          toolCallId: "call-1",
          toolName: "Read",
          state: "completed",
          summary: "src/index.ts",
        });
      });
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({ text: "First half" }),
      );
      await waitFor(() => expect(result.current.turnActivity.get(operationId)).toBeDefined());
      const activity = result.current.turnActivity.get(operationId);

      hold([steered(1, "Skip the backfill."), steered(2, "Use staging.")]);
      rerender({ revision: 2 });

      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({
          text: "First half",
          status: "incomplete",
          steeredMessages: [{ body: "Skip the backfill." }, { body: "Use staging." }],
        }),
      );
      expect(result.current.turnActivity.get(operationId)).toBe(activity);
      expect(result.current.turnStatus).toBe("running");

      // The stream goes on from where it was, and a read that started before
      // the message was taken does not take it away again.
      hold([steered(1, "Skip the backfill.")]);
      act(() => say(3, "part-2"));
      rerender({ revision: 3 });
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({
          text: "First half, second half",
          steeredMessages: [{ body: "Skip the backfill." }, { body: "Use staging." }],
        }),
      );
      unmount();
    });

    it("opens no second stream for a turn this window sends just after the turn it followed ended", async () => {
      const { client, emit, host } = runningThread();
      const sentTurns: string[] = [];
      const sent = fakeClient({
        ...client,
        executeOperation: vi.fn(async (command: CodeOperationCommand) => {
          sentTurns.push(String(command.operationId));
          host.threads[String(ids.thread)]?.turns.push({
            ...conversationTurn(command.operationId, "60000000-0000-4000-8000-000000000002"),
            status: "incomplete",
          } as never);
          return {
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          };
        }) as never,
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client: sent,
          navigationRefreshMs: 0,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      // Let the followed turn's poll back off, so it is asleep when it ends.
      await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
      const stored = host.threads[String(ids.thread)];
      stored?.turns.splice(0, 1, { ...stored.turns[0], status: "completed" } as never);
      act(() => emit(1, { kind: "operation-state", state: "completed" }));
      await waitFor(() => expect(result.current.turnStatus).toBe("idle"));

      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(sentTurns).toHaveLength(1));
      // The poll wakes to the sent turn running with no stream of its own.
      await act(() => new Promise((resolve) => setTimeout(resolve, 2_500)));
      const streamsOfSent = vi
        .mocked(client.subscribeOperation)
        .mock.calls.filter(([, operationId]) => String(operationId) === sentTurns[0]);
      expect(streamsOfSent).toHaveLength(1);
      unmount();
    });

    it("keeps streaming the reply of a turn this window sent, in one stream, when a thread event arrives while it runs", async () => {
      const { client, emit, host, say } = runningThread();
      host.threads[String(ids.thread)]?.turns.splice(0, 1);
      let renamed = () => {};
      const rename = new Promise<void>((resolve) => {
        renamed = resolve;
      });
      async function* threadEvents(signal: AbortSignal) {
        await rename;
        yield {
          threadId: ids.thread,
          sequence: 2,
          event: { kind: "thread-updated", thread: thread(2) },
        } as never;
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      }
      const sentTurns: string[] = [];
      const sent = fakeClient({
        ...client,
        subscribe: vi.fn((_threadId, _cursor, signal) => threadEvents(signal)) as never,
        executeOperation: vi.fn(async (command: CodeOperationCommand) => {
          sentTurns.push(String(command.operationId));
          host.threads[String(ids.thread)]?.turns.push({
            ...conversationTurn(command.operationId, "60000000-0000-4000-8000-000000000002"),
            status: "incomplete",
          } as never);
          return {
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          };
        }) as never,
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client: sent,
          navigationRefreshMs: 0,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      act(() => say(1, "part-1"));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({ text: "First half" }),
      );
      act(() =>
        emit(2, {
          kind: "tool-activity",
          toolCallId: "call-1",
          toolName: "Read",
          state: "completed",
          summary: "src/index.ts",
        }),
      );
      // The words streamed so far already count as activity, so wait for the call itself.
      await waitFor(() =>
        expect(result.current.turnActivity.get(sentTurns[0] ?? "")?.rows).toHaveLength(1),
      );
      const activity = result.current.turnActivity.get(sentTurns[0] ?? "");
      const reads = vi.mocked(host.client.conversationWindow).mock.calls.length;
      // Another window renames the thread while this window's turn runs.
      renamed();
      await waitFor(() =>
        expect(vi.mocked(host.client.conversationWindow).mock.calls.length).toBeGreaterThan(reads),
      );
      await act(async () => undefined);
      // The reload neither takes back what streamed nor stops what follows.
      expect(reply(result.current.conversation)).toMatchObject({ text: "First half" });
      expect(result.current.turnActivity.get(sentTurns[0] ?? "")).toBe(activity);
      act(() => say(3, "part-2"));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({
          text: "First half, second half",
          status: "incomplete",
        }),
      );
      expect(
        result.current.conversation.filter((message) => message.role === "assistant"),
      ).toHaveLength(1);
      const streamsOfSent = vi
        .mocked(client.subscribeOperation)
        .mock.calls.filter(([, operationId]) => String(operationId) === sentTurns[0]);
      expect(streamsOfSent).toHaveLength(1);
      unmount();
    });

    it("shows the reasoning of a turn this window sent once when a reload reads it before the stream shows it", async () => {
      const { client, emit, host } = runningThread();
      host.threads[String(ids.thread)]?.turns.splice(0, 1);
      const reasoningId = "60000000-0000-4000-8000-000000000077";
      const reasoning = evidenceText(reasoningId);
      let renamed = () => {};
      const rename = new Promise<void>((resolve) => {
        renamed = resolve;
      });
      async function* threadEvents(signal: AbortSignal) {
        await rename;
        yield {
          threadId: ids.thread,
          sequence: 2,
          event: { kind: "thread-updated", thread: thread(2) },
        } as never;
        await new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
      }
      const sentTurns: string[] = [];
      const sent = fakeClient({
        ...client,
        subscribe: vi.fn((_threadId, _cursor, signal) => threadEvents(signal)) as never,
        executeOperation: vi.fn(async (command: CodeOperationCommand) => {
          sentTurns.push(String(command.operationId));
          host.threads[String(ids.thread)]?.turns.push({
            ...conversationTurn(command.operationId, "60000000-0000-4000-8000-000000000002"),
            status: "incomplete",
          } as never);
          return {
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          };
        }) as never,
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client: sent,
          navigationRefreshMs: 0,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      const sentTurn = sentTurns[0] ?? "";
      // The host saves the turn's first reasoning, and another window renames
      // the thread, before this window's stream shows that reasoning.
      const stored = host.threads[String(ids.thread)]?.turns;
      stored?.splice(-1, 1, {
        ...stored.at(-1),
        steps: [
          {
            kind: "reasoning",
            content: { contentId: reasoningId, digest: "c".repeat(64), byteLength: 15 },
          },
        ],
      } as never);
      vi.mocked(client.operationContent).mockImplementation(
        async () => new TextEncoder().encode(reasoning) as never,
      );
      act(() => {
        emit(1, {
          kind: "provider-content",
          channel: "reasoning",
          content: { contentId: reasoningId, digest: "c".repeat(64), byteLength: 15 },
        });
        renamed();
      });
      await waitFor(() =>
        expect(result.current.turnActivity.get(sentTurn)?.reasoning).toBe(reasoning),
      );
      // Past the stream's next commit of what it holds.
      await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
      expect(result.current.turnActivity.get(sentTurn)?.reasoning).toBe(reasoning);
      unmount();
    });

    it("keeps the transcript and the reply of a turn this window sent streaming when a reload of the thread fails", async () => {
      const { client, host, say } = runningThread();
      const stored = host.threads[String(ids.thread)]?.turns;
      stored?.splice(0, 1, { ...stored[0], status: "completed" } as never);
      const sentTurns: string[] = [];
      const sent = fakeClient({
        ...client,
        executeOperation: vi.fn(async (command: CodeOperationCommand) => {
          sentTurns.push(String(command.operationId));
          return {
            kind: "provider-turn-state",
            operationId: command.operationId,
            state: "running",
          };
        }) as never,
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client: sent,
          navigationRefreshMs: 0,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      act(() => say(1, "part-1"));
      await waitFor(() =>
        expect(result.current.conversation.at(-1)).toMatchObject({ text: "First half" }),
      );
      const shown = result.current.conversation.length;

      vi.mocked(host.client.conversationWindow).mockRejectedValueOnce(new Error("offline"));
      act(() => {
        result.current.refreshConversation();
      });
      await waitFor(() => expect(result.current.turnError).toBeDefined());
      expect(result.current.conversation).toHaveLength(shown);
      expect(result.current.conversation[0]).toMatchObject({ operationId });
      expect(result.current.conversationHistory).toBe("loaded");
      expect(result.current.turnError).toBe("Conversation history could not be refreshed.");

      act(() => say(2, "part-2"));
      await waitFor(() =>
        expect(result.current.conversation.at(-1)).toMatchObject({
          operationId: sentTurns[0],
          text: "First half, second half",
        }),
      );
      unmount();
    });

    it("keeps the transcript when a reload fails while an earlier reload of the thread still reads", async () => {
      const { client, host } = runningThread();
      const stored = host.threads[String(ids.thread)]?.turns;
      stored?.splice(0, 1, { ...stored[0], status: "completed" } as never);
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          navigationRefreshMs: 0,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
      const shown = result.current.conversation;

      vi.mocked(host.client.conversationWindow)
        .mockImplementationOnce(() => new Promise(() => undefined))
        .mockRejectedValueOnce(new Error("offline"));
      act(() => {
        result.current.refreshConversation();
      });
      expect(result.current.conversationHistory).toBe("loading");
      act(() => {
        result.current.refreshConversation();
      });

      await waitFor(() =>
        expect(result.current.turnError).toBe("Conversation history could not be refreshed."),
      );
      expect(result.current.conversation).toEqual(shown);
      expect(result.current.conversationHistory).toBe("loaded");
      unmount();
    });

    it("shows in a turn this window sent, which no conversation read follows", async () => {
      const { client, hold, host, say } = runningThread();
      host.threads[String(ids.thread)]?.turns.splice(0, 1);
      const sent = fakeClient({
        ...client,
        executeOperation: vi.fn(async (command: CodeOperationCommand) => ({
          kind: "provider-turn-state",
          operationId: command.operationId,
          state: "running",
        })) as never,
      });
      const { result, rerender, unmount } = renderHook(
        ({ revision }) =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client: sent,
            messageQueueRevision: revision,
            navigationRefreshMs: 0,
            reconnectDelayMs: 60_000,
          }),
        { initialProps: { revision: 1 } },
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      act(() => say(1, "part-1"));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({ text: "First half" }),
      );

      const row: { readonly operationId: string } = reply(result.current.conversation);
      hold([steered(1, "Skip the backfill.")], row.operationId);
      rerender({ revision: 2 });
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({
          text: "First half",
          steeredMessages: [{ body: "Skip the backfill." }],
        }),
      );
      unmount();
    });

    it("shows once a turn this window sent ends, when the read its queue change asked for failed, and reads no more after", async () => {
      const { client, emit, hold, host, say } = runningThread();
      host.threads[String(ids.thread)]?.turns.splice(0, 1);
      const sent = fakeClient({
        ...client,
        executeOperation: vi.fn(async (command: CodeOperationCommand) => ({
          kind: "provider-turn-state",
          operationId: command.operationId,
          state: "running",
        })) as never,
      });
      const { result, rerender, unmount } = renderHook(
        ({ revision }) =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client: sent,
            messageQueueRevision: revision,
            navigationRefreshMs: 0,
            reconnectDelayMs: 60_000,
          }),
        { initialProps: { revision: 1 } },
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      act(() => say(1, "part-1"));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({ text: "First half" }),
      );
      const row: { readonly operationId: string } = reply(result.current.conversation);
      hold([steered(1, "Skip the backfill.")], row.operationId);
      vi.mocked(host.client.conversationWindow).mockRejectedValueOnce(new Error("offline"));
      rerender({ revision: 2 });
      await act(async () => undefined);
      expect(reply(result.current.conversation)).not.toHaveProperty("steeredMessages");

      act(() => emit(2, { kind: "operation-state", state: "completed" }));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({
          text: "First half",
          status: "completed",
          steeredMessages: [{ body: "Skip the backfill." }],
        }),
      );
      const reads = vi.mocked(host.client.conversationWindow).mock.calls.length;
      rerender({ revision: 3 });
      await act(async () => undefined);
      expect(host.client.conversationWindow).toHaveBeenCalledTimes(reads);
      unmount();
    });

    it("shows without a change feed, as a paired browser reads, on the running turn's own poll", async () => {
      const { client, hold, say } = runningThread();
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          navigationRefreshMs: 60_000,
          reconnectDelayMs: 60_000,
        }),
      );
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      act(() => say(1, "part-1"));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({ text: "First half" }),
      );
      hold([steered(1, "Skip the backfill.")]);
      await waitFor(
        () =>
          expect(reply(result.current.conversation)).toMatchObject({
            text: "First half",
            steeredMessages: [{ body: "Skip the backfill." }],
          }),
        { timeout: 3_000 },
      );
      unmount();
    });

    it("opens no second stream for a turn this window sent when the thread list says the thread is working", async () => {
      const { client, host, say } = runningThread();
      host.threads[String(ids.thread)]?.turns.splice(0, 1);
      // The host answers the send only when the test says so.
      let answer = () => {};
      const sent = fakeClient({
        ...client,
        executeOperation: vi.fn(
          (command: CodeOperationCommand) =>
            new Promise((resolve) => {
              answer = () =>
                resolve({
                  kind: "provider-turn-state",
                  operationId: command.operationId,
                  state: "running",
                });
            }),
        ) as never,
      });
      const working = (sequence: number): CheckoutThreadBootstrap => ({
        ...bootstrap(1, sequence),
        runtime: [{ threadId: ids.thread, executing: true }] as never,
      });
      const { result, rerender, unmount } = renderHook(
        ({ navigationBootstrap }) =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client: sent,
            navigation: { bootstrap: navigationBootstrap },
            navigationRefreshMs: 0,
            reconnectDelayMs: 60_000,
          }),
        { initialProps: { navigationBootstrap: bootstrap() } },
      );
      await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
      void result.current.sendFollowUp("Add the index");
      await waitFor(() => expect(sent.executeOperation).toHaveBeenCalledOnce());
      const readsBeforeAnswer = vi.mocked(host.client.conversationWindow).mock.calls.length;
      // The list hears of the turn while the host has not answered the send.
      rerender({ navigationBootstrap: working(4) });
      await act(async () => undefined);
      expect(result.current.turnStatus).toBe("sending");
      expect(host.client.conversationWindow).toHaveBeenCalledTimes(readsBeforeAnswer);
      act(() => answer());
      await waitFor(() => expect(result.current.turnStatus).toBe("running"));
      rerender({ navigationBootstrap: working(6) });
      act(() => say(1, "part-1"));
      await waitFor(() =>
        expect(reply(result.current.conversation)).toMatchObject({ text: "First half" }),
      );
      expect(client.subscribeOperation).toHaveBeenCalledOnce();
      unmount();
    });

    it("reads nothing more for a thread with no running turn", async () => {
      const host = windowedHost({
        [String(ids.thread)]: {
          turns: [conversationTurn(operationId, "60000000-0000-4000-8000-000000000001")],
        },
      });
      const client = fakeClient(host.client);
      const { result, rerender, unmount } = renderHook(
        ({ revision }) =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client,
            messageQueueRevision: revision,
            navigationRefreshMs: 0,
            reconnectDelayMs: 60_000,
          }),
        { initialProps: { revision: 1 } },
      );
      await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
      rerender({ revision: 2 });
      await act(async () => undefined);
      expect(host.client.conversationWindow).toHaveBeenCalledOnce();
      unmount();
    });
  });

  it("reloads authoritative conversation state before replaying an operation stream gap", async () => {
    const promptId = "60000000-0000-4000-8000-000000000034";
    const operationId = "70000000-0000-4000-8000-000000000034";
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          ...conversationTurn(operationId, promptId),
          status: "incomplete" as const,
        },
      ],
      nextCursor: 1,
      hasMore: false,
    }));
    async function* gappedFrames() {
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 1,
        occurredAt: now,
        event: { kind: "operation-state", state: "running" },
      } as never;
      throw new CheckoutThreadClientSnapshotRequiredError(ids.thread, 1, 3);
    }
    async function* idleFrames(signal: AbortSignal) {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    let attempt = 0;
    const subscribeOperation = vi.fn(
      (_threadId, _operationId, cursor: number, signal: AbortSignal) => {
        attempt += 1;
        return attempt === 1 ? gappedFrames() : idleFrames(signal);
      },
    );
    const client = fakeClient({
      conversation: conversation as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("Recover this turn")),
      subscribeOperation: subscribeOperation as never,
    });
    const { unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(subscribeOperation).toHaveBeenCalledTimes(2));
    expect(subscribeOperation).toHaveBeenNthCalledWith(
      2,
      ids.thread,
      operationId,
      0,
      expect.any(AbortSignal),
    );
    expect(conversation.mock.calls.length).toBeGreaterThan(1);
    unmount();
  });

  it("keeps the checkout thread usable when conversation replay is temporarily unavailable", async () => {
    const client = fakeClient({
      conversation: vi.fn(async () => Promise.reject(new Error("offline"))),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be loaded."),
    );
    expect(result.current.status).toBe("ready");
    unmount();
  });

  it("re-hydrates a failed transcript when the user retries from the thread view", async () => {
    const conversation = vi
      .fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [],
        nextCursor: 0,
        hasMore: false,
      }))
      .mockRejectedValueOnce(new Error("offline"));
    const client = fakeClient({ conversation });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be loaded."),
    );

    await act(async () => {
      await result.current.retry();
    });

    // Reloading only the bootstrap left the transcript in its error state
    // forever, because nothing re-activates a thread that is already open.
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
    expect(result.current.turnError).toBeUndefined();
    unmount();
  });

  it("surfaces a durable open follow-up on navigation, independent of unread and runtime", async () => {
    const client = fakeClient({ readFollowUp: vi.fn(async () => followUpView(true) as never) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));

    await waitFor(() => expect(result.current.navigation[0]?.followUp).toBe(true));
  });

  it("loads open follow-ups in one batch on large lists and reconciles completions without clobbering concurrent thread reads", async () => {
    const base = bootstrap();
    const extraThreads = Array.from({ length: 80 }, (_, index) => ({
      ...base.threads[0]!,
      id: `10000000-0000-4000-8000-${String(index + 200).padStart(12, "0")}` as never,
      title: `Thread ${index}`,
    }));
    const largeBootstrap = { ...base, threads: [...base.threads, ...extraThreads] };
    const readFollowUp = vi.fn(async () => followUpView(false) as never);
    let resolveSecondBatch!: (value: { followUps: [] }) => void;
    const listOpenFollowUps = vi
      .fn()
      .mockResolvedValueOnce({ followUps: [followUpView(true) as never] })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecondBatch = resolve;
          }),
      );
    const client = fakeClient({
      bootstrap: vi.fn(async () => largeBootstrap),
      readFollowUp,
      listOpenFollowUps,
    });
    const { result, rerender } = renderHook(
      ({ followUpRevision }: { readonly followUpRevision: number }) =>
        useCheckoutThreadController({ client, followUpRevision }),
      { initialProps: { followUpRevision: 0 } },
    );

    await waitFor(() => expect(result.current.navigation[0]?.followUp).toBe(true));
    expect(listOpenFollowUps).toHaveBeenCalledTimes(1);
    expect(readFollowUp).not.toHaveBeenCalled();

    // Start a batch refresh that will report the initial thread completed, while
    // another thread refreshes locally in flight.
    rerender({ followUpRevision: 1 });
    await waitFor(() => expect(listOpenFollowUps).toHaveBeenCalledTimes(2));
    const secondId = extraThreads[0]!.id;
    readFollowUp.mockResolvedValueOnce({
      ...(followUpView(true) as object),
      threadId: secondId,
    } as never);
    await act(async () => {
      await result.current.refreshFollowUp(secondId);
    });
    resolveSecondBatch({ followUps: [] });

    await waitFor(() => {
      expect(result.current.navigation[0]?.followUp).toBe(false);
      expect(
        result.current.navigation.find((row) => String(row.threadId) === String(secondId))
          ?.followUp,
      ).toBe(true);
    });
  });

  it("bounds legacy per-thread follow-up fallback when an older host lacks the batch endpoint", async () => {
    const base = bootstrap();
    const extraThreads = Array.from({ length: 80 }, (_, index) => ({
      ...base.threads[0]!,
      id: `10000000-0000-4000-8000-${String(index + 400).padStart(12, "0")}` as never,
      title: `Legacy thread ${index}`,
    }));
    const readFollowUp = vi.fn(async () => followUpView(true) as never);
    const listOpenFollowUps = vi.fn(async () => undefined);
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({ ...base, threads: [...base.threads, ...extraThreads] })),
      readFollowUp,
      listOpenFollowUps,
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(listOpenFollowUps).toHaveBeenCalledTimes(1));
    expect(readFollowUp).not.toHaveBeenCalled();
  });

  it("refreshes open follow-ups when a thread is restored via navigation changes alone", async () => {
    const base = bootstrap();
    const restoredId = "10000000-0000-4000-8000-000000000501" as never;
    const restoredThread = {
      ...base.threads[0]!,
      id: restoredId,
      title: "Restored thread",
    };
    const archivedBootstrap = {
      ...base,
      threads: [base.threads[0]!, { ...restoredThread, lifecycle: "archived" as const }],
    };
    const activeNavigation = {
      threads: [base.threads[0]!, restoredThread],
      activity: base.activity,
      runtime: base.runtime,
    };
    const listOpenFollowUps = vi
      .fn()
      .mockResolvedValueOnce({ followUps: [] })
      .mockResolvedValueOnce({
        followUps: [{ ...(followUpView(true) as object), threadId: restoredId } as never],
      });
    const client = fakeClient({
      bootstrap: vi.fn(async () => archivedBootstrap),
      navigation: vi.fn(async () => activeNavigation),
      listOpenFollowUps,
    });
    const { result, rerender } = renderHook(
      ({ changeRevision }: { readonly changeRevision: number }) =>
        useCheckoutThreadController({
          client,
          navigationRefreshMs: 0,
          changeRevision,
          followUpRevision: 0,
        }),
      { initialProps: { changeRevision: 0 } },
    );

    await waitFor(() => expect(listOpenFollowUps).toHaveBeenCalledTimes(1));
    rerender({ changeRevision: 1 });

    await waitFor(() =>
      expect(
        result.current.navigation.find((row) => String(row.threadId) === String(restoredId))
          ?.followUp,
      ).toBe(true),
    );
    expect(listOpenFollowUps).toHaveBeenCalledTimes(2);
  });

  it("coalesces rapid follow-up notices without cancelling in-flight reads and blocks stale single-read resurrection", async () => {
    let resolveFirstBatch!: (value: { followUps: readonly unknown[] }) => void;
    let resolveSecondBatch!: (value: { followUps: readonly unknown[] }) => void;
    let resolveStaleSingle!: (value: unknown) => void;
    let aborted = 0;
    const listOpenFollowUps = vi
      .fn((signal?: AbortSignal) => {
        signal?.addEventListener("abort", () => {
          aborted += 1;
        });
        if (listOpenFollowUps.mock.calls.length === 1) {
          return new Promise<{ followUps: readonly unknown[] }>((resolve) => {
            resolveFirstBatch = resolve;
          });
        }
        return new Promise<{ followUps: readonly unknown[] }>((resolve) => {
          resolveSecondBatch = resolve;
        });
      })
      .mockName("listOpenFollowUps");
    const readFollowUp = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveStaleSingle = resolve;
        }),
    );
    const client = fakeClient({
      listOpenFollowUps: listOpenFollowUps as never,
      readFollowUp: readFollowUp as never,
    });
    const { result, rerender } = renderHook(
      ({ followUpRevision }: { readonly followUpRevision: number }) =>
        useCheckoutThreadController({ client, followUpRevision }),
      { initialProps: { followUpRevision: 0 } },
    );

    await waitFor(() => expect(listOpenFollowUps).toHaveBeenCalledTimes(1));
    // Multiple notices arrive while the first batch read is in flight.
    rerender({ followUpRevision: 1 });
    rerender({ followUpRevision: 2 });
    rerender({ followUpRevision: 3 });
    expect(aborted).toBe(0);
    expect(listOpenFollowUps).toHaveBeenCalledTimes(1);

    resolveFirstBatch({ followUps: [followUpView(true)] });
    await waitFor(() => expect(result.current.navigation[0]?.followUp).toBe(true));
    // Exactly one coalesced follow-up read starts after the first finishes.
    await waitFor(() => expect(listOpenFollowUps).toHaveBeenCalledTimes(2));

    // Start a single-thread read before a newer batch clears the mark; the
    // late single read must not resurrect the completed follow-up.
    let singlePromise!: Promise<unknown>;
    await act(async () => {
      singlePromise = result.current.refreshFollowUp(ids.thread);
    });
    resolveSecondBatch({ followUps: [] });
    // Trigger one more batch AFTER singlePromise started to clear the mark.
    let resolveThirdBatch!: (value: { followUps: readonly unknown[] }) => void;
    listOpenFollowUps.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveThirdBatch = resolve;
        }),
    );
    rerender({ followUpRevision: 4 });
    await waitFor(() => expect(listOpenFollowUps).toHaveBeenCalledTimes(3));
    resolveThirdBatch({ followUps: [] });
    await waitFor(() => expect(result.current.navigation[0]?.followUp).toBe(false));

    resolveStaleSingle(followUpView(true));
    await act(async () => {
      await singlePromise;
    });
    expect(result.current.navigation[0]?.followUp).toBe(false);
    expect(aborted).toBe(0);
  });

  it("does not repeat legacy per-thread follow-up reads on follow-up notices against an older host", async () => {
    const readFollowUp = vi.fn(async () => followUpView(true) as never);
    const listOpenFollowUps = vi.fn(async () => undefined);
    const client = fakeClient({ readFollowUp, listOpenFollowUps });
    const { result, rerender } = renderHook(
      ({ followUpRevision }: { readonly followUpRevision: number }) =>
        useCheckoutThreadController({ client, followUpRevision }),
      { initialProps: { followUpRevision: 0 } },
    );

    await waitFor(() => expect(result.current.navigation[0]?.followUp).toBe(true));
    expect(listOpenFollowUps).toHaveBeenCalledTimes(1);
    expect(readFollowUp).toHaveBeenCalledTimes(1);

    rerender({ followUpRevision: 1 });
    rerender({ followUpRevision: 2 });
    rerender({ followUpRevision: 3 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(listOpenFollowUps).toHaveBeenCalledTimes(1);
    expect(readFollowUp).toHaveBeenCalledTimes(1);
  });

  it("marks a thread unread when a background turn advances its activity sequence", async () => {
    // A provider turn is journaled on the `code-operation` aggregate, so the
    // thread's own version is identical before and after it runs. Only the
    // activity sequence moves, and comparing the version instead is exactly the
    // bug: the thread stays read forever.
    const readCursorStore = createCheckoutThreadReadCursorStore();
    let activitySequence = 4;
    const client = fakeClient({ bootstrap: vi.fn(async () => bootstrap(1, activitySequence)) });

    // The user opens the thread and reads it.
    const opened = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, readCursorStore }),
    );
    await waitFor(() => expect(opened.result.current.navigation[0]?.unread).toBe(false));
    opened.unmount();

    // A turn runs to completion while the thread is not on screen. Same
    // version, higher activity sequence.
    activitySequence = 9;
    const closed = renderHook(() => useCheckoutThreadController({ client, readCursorStore }));

    await waitFor(() => expect(closed.result.current.navigation[0]?.unread).toBe(true));
    expect(closed.result.current.navigation[0]?.threadId).toBe(ids.thread);
  });

  it("preserves an unread coordinator reply when a routine background turn completes later", async () => {
    const readCursorStore = createCheckoutThreadReadCursorStore(memoryStorage());
    readCursorStore.seedBaseline(4);
    const snapshot = bootstrap(1, 6);
    const withRoutine = {
      ...snapshot,
      runtime: [
        {
          threadId: ids.thread,
          executing: false,
          routineBackgroundOnly: true as const,
          notableLastSequence: 5 as never,
        },
      ],
    };
    const client = fakeClient({ bootstrap: vi.fn(async () => withRoutine) });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, readCursorStore }),
    );
    // Read cursor is 4, notable reply landed at 5, routine turn finished at 6 -> stays unread.
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));

    // Read cursor at 5 -> routine turn at 6 stays read.
    act(() => readCursorStore.mark(ids.thread, 5));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    unmount();
  });

  it("reads a host's first turn as unread when its first look listed no activity", async () => {
    const readCursorStore = createCheckoutThreadReadCursorStore(memoryStorage());
    let activitySequence = 0;
    const bootstrapRead = vi.fn(async () => bootstrap(1, activitySequence));
    const client = fakeClient({ bootstrap: bootstrapRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10, readCursorStore }),
    );
    await waitFor(() => expect(result.current.navigation[0]?.threadId).toBe(ids.thread));

    activitySequence = 9;
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
    unmount();
  });

  it("ages a thread's row by its last turn, which the thread's record does not follow", async () => {
    const snapshot = bootstrap(1, 8);
    const activity = snapshot.activity[0];
    const made = snapshot.threads[0]?.updatedAt;
    if (activity === undefined || made === undefined) throw new Error("Expected a checkout thread");
    const turned = new Date(Date.parse(made) + 3 * 86_400_000).toISOString();
    const rowAt = async (listed: typeof activity) => {
      const client = fakeClient({ bootstrap: async () => ({ ...snapshot, activity: [listed] }) });
      const { result, unmount } = renderHook(() => useCheckoutThreadController({ client }));
      await waitFor(() => expect(result.current.navigation[0]?.threadId).toBe(ids.thread));
      const at = result.current.navigation[0]?.updatedAt;
      unmount();
      return at;
    };
    // Three days of turns moved nothing on the thread's record.
    expect(await rowAt({ ...activity, lastTurnAt: turned as typeof made })).toBe(turned);
    // A thread a window only read, and a host that lists no turn, keep the record's time.
    expect(await rowAt(activity)).toBe(made);
  });

  it("carries a running turn's step and progress onto its row, for its coordinator to show", async () => {
    const live = {
      turnStartedAt: "2026-07-21T12:00:00.000Z",
      liveStep: { kind: "tool", tool: "Command", argument: "ls" },
      turnProgress: { completed: 2, total: 5 },
    };
    const client = fakeClient({
      bootstrap: async () => ({
        ...bootstrap(1, 8),
        runtime: [{ threadId: ids.thread, executing: true, ...live }] as never,
      }),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() =>
      expect(result.current.navigation[0]).toMatchObject({ executing: true, ...live }),
    );
  });

  it("keeps an unread worker report separate from the Project conversation’s own unread reply", async () => {
    const snapshot = bootstrap(1, 8);
    const activity = snapshot.activity[0];
    if (activity === undefined) throw new Error("Expected a Code activity row");
    const client = fakeClient({
      bootstrap: async () => ({
        ...snapshot,
        projectConversationIds: [ids.thread],
        activity: [{ ...activity, projectReportSequence: activity.lastSequence }],
      }),
    });
    const readCursorStore = createCheckoutThreadReadCursorStore(memoryStorage());
    // A host seen for the first time reads as read; these threads moved after.
    readCursorStore.seedBaseline(0);
    const { result } = renderHook(() => useCheckoutThreadController({ client, readCursorStore }));
    await waitFor(() =>
      expect(result.current.navigation[0]).toMatchObject({
        unread: true,
        unreadProjectReports: true,
      }),
    );
    act(() => result.current.markThreadRead(ids.thread));
    await waitFor(() =>
      expect(result.current.navigation[0]).toMatchObject({
        unread: false,
        unreadProjectReports: true,
      }),
    );
    act(() => result.current.markProjectReportsRead(ids.thread, activity.lastSequence));
    await waitFor(() => expect(result.current.navigation[0]?.unreadProjectReports).toBeUndefined());
  });

  it("counts a Project conversation as used once a turn ran, not when its checkout was only read", async () => {
    const snapshot = bootstrap(1, 8);
    const activity = snapshot.activity[0];
    if (activity === undefined) throw new Error("Expected a Code activity row");
    const usedWith = async (row: typeof activity) => {
      const client = fakeClient({
        bootstrap: async () => ({
          ...snapshot,
          projectConversationIds: [ids.thread],
          activity: [row],
        }),
      });
      const { result, unmount } = renderHook(() => useCheckoutThreadController({ client }));
      await waitFor(() => expect(result.current.navigation[0]?.projectConversation).toBe(true));
      const used = result.current.navigation[0]?.projectConversationUsed;
      unmount();
      return used;
    };
    // Opening the conversation reads its checkout, which moves the sequence.
    expect(await usedWith(activity)).toBe(false);
    expect(await usedWith({ ...activity, lastTurnAt: "2026-07-24T09:00:00.000Z" as never })).toBe(
      true,
    );
  });

  it("keeps background activity unread until the active thread's own evidence renders", async () => {
    // The navigation refresh reports activity for every thread, including the
    // one on screen whose snapshot has not arrived yet. A read cursor only
    // moves forward, so marking there spends the unread mark on a turn the
    // transcript never showed.
    const readCursorStore = createCheckoutThreadReadCursorStore(memoryStorage());
    // A host seen for the first time reads as read; these threads moved after.
    readCursorStore.seedBaseline(0);
    const snapshot = deferred<CheckoutThreadView>();
    const bootstrapRead = vi.fn(async () => bootstrap(1, 9));
    const client = fakeClient({
      bootstrap: bootstrapRead,
      thread: vi.fn(() => snapshot.promise),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        readCursorStore,
        reconnectDelayMs: 60_000,
      }),
    );

    // Several refreshes report the background turn while the thread's own view
    // is still outstanding.
    await waitFor(() => expect(bootstrapRead.mock.calls.length).toBeGreaterThan(2));
    expect(result.current.activeView).toBeUndefined();
    expect(result.current.navigation[0]?.unread).toBe(true);

    snapshot.resolve(view(1));

    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    unmount();
  });

  it("keeps the open thread read when its activity moves for something that is not a turn", async () => {
    // A terminal's output and a Git or review read are journaled on the thread
    // as a turn is, so they move its activity sequence. The open view looks,
    // finds its newest turn already on screen, and has nothing new to show:
    // the row must not go back to Ready for review for work the person did.
    const readCursorStore = createCheckoutThreadReadCursorStore();
    let activitySequence = 4;
    const host = windowedHost({
      [String(ids.thread)]: {
        turns: [
          conversationTurn(
            "70000000-0000-4000-8000-000000000071",
            "60000000-0000-4000-8000-000000000071",
          ),
        ],
      },
    });
    const client = fakeClient({
      ...host.client,
      bootstrap: vi.fn(async () => bootstrap(1, activitySequence)),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        readCursorStore,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    const reads = vi.mocked(host.client.conversationWindow).mock.calls.length;

    activitySequence = 9;

    // The view took its one look at the newest turn for the moved activity.
    await waitFor(() =>
      expect(vi.mocked(host.client.conversationWindow).mock.calls.length).toBeGreaterThan(reads),
    );
    await waitFor(() => expect(readCursorStore.getSnapshot().get(String(ids.thread))).toBe(9));
    expect(result.current.navigation[0]?.unread).toBe(false);
    unmount();
  });

  it("keeps the unread mark when the open thread shows its newest turn in an older state", async () => {
    // A turn answered from a phone carries on under the same operation. The
    // transcript still holds the copy this view read, so the reply has not
    // been on screen and the row must keep saying Ready for review.
    const readCursorStore = createCheckoutThreadReadCursorStore(memoryStorage());
    // A host seen for the first time reads as read; these threads moved after.
    readCursorStore.seedBaseline(0);
    let activitySequence = 4;
    const turn = conversationTurn(
      "70000000-0000-4000-8000-000000000072",
      "60000000-0000-4000-8000-000000000072",
    );
    const host = windowedHost({ [String(ids.thread)]: { turns: [turn] } });
    const client = fakeClient({
      ...host.client,
      bootstrap: vi.fn(async () => bootstrap(1, activitySequence)),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        readCursorStore,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    const reads = vi.mocked(host.client.conversationWindow).mock.calls.length;

    // The host's copy of the turn moves on; this view is not told.
    host.threads[String(ids.thread)]?.turns.splice(0, 1, {
      ...turn,
      updatedAt: "2026-07-21T12:05:00.000Z" as never,
    });
    activitySequence = 9;

    await waitFor(() =>
      expect(vi.mocked(host.client.conversationWindow).mock.calls.length).toBeGreaterThan(reads),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(readCursorStore.getSnapshot().get(String(ids.thread))).toBe(4);
    expect(result.current.navigation[0]?.unread).toBe(true);
    unmount();
  });

  it("re-reads the open managed worktree thread's cleanup standing, whether it is cleaned up or restored", async () => {
    const managed = {
      ...checkout(),
      kind: "managed-worktree" as const,
      ownershipReceiptId: "81000000-0000-4000-8000-000000000004" as never,
    } as unknown as CheckoutThreadView["checkout"];
    let standing: CheckoutThreadView["worktreeCleanup"];
    const threadRead = vi.fn(async () => ({
      ...view(1),
      checkout: managed,
      ...(standing === undefined ? {} : { worktreeCleanup: standing }),
    }));
    const client = fakeClient({
      thread: threadRead,
      bootstrap: vi.fn(async () => ({ ...bootstrap(), checkouts: [managed] })),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        worktreeStandingRefreshMs: 20,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView?.checkout.kind).toBe("managed-worktree"));
    expect(result.current.activeView?.worktreeCleanup).toBeUndefined();

    // Cleaned up while the thread stays open.
    standing = "cleaned-up";
    await waitFor(() => expect(result.current.activeView?.worktreeCleanup).toBe("cleaned-up"));

    // Restored from another window.
    standing = undefined;
    await waitFor(() => expect(result.current.activeView?.worktreeCleanup).toBeUndefined());
    unmount();
  });

  it("names a restored tab's archived thread from its own read and keeps it while the list leaves archived threads out", async () => {
    const archivedId = "81000000-0000-4000-8000-0000000000a1" as ThreadId;
    const archived = {
      ...thread(1),
      id: archivedId,
      title: "Restored tab",
      lifecycle: "archived" as const,
    };
    const threadRead = vi.fn(async () => ({ ...view(1), thread: archived }));
    const client = fakeClient({ thread: threadRead, bootstrap: vi.fn(async () => bootstrap()) });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());
    expect(result.current.bootstrap?.threads.some((row) => row.id === archivedId)).toBe(false);

    await act(async () => {
      await result.current.readUnlistedThread(archivedId);
      await result.current.readUnlistedThread(archivedId);
    });
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(threadRead).toHaveBeenCalledTimes(1);
    expect(result.current.bootstrap?.threads.find((row) => row.id === archivedId)?.title).toBe(
      "Restored tab",
    );
    unmount();
  });

  it("asks again for a restored tab's thread after a dropped connection, but not after the host refuses it", async () => {
    const archivedId = "81000000-0000-4000-8000-0000000000a2" as ThreadId;
    const archived = {
      ...thread(1),
      id: archivedId,
      title: "Back online",
      lifecycle: "archived" as const,
    };
    const threadRead = vi
      .fn()
      .mockRejectedValueOnce(
        new CheckoutThreadClientFailure({ category: "unavailable", message: "Offline." }),
      )
      .mockResolvedValue({ ...view(1), thread: archived });
    const client = fakeClient({ thread: threadRead, bootstrap: vi.fn(async () => bootstrap()) });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    await act(async () => {
      await result.current.readUnlistedThread(archivedId);
      await result.current.readUnlistedThread(archivedId);
    });

    expect(threadRead).toHaveBeenCalledTimes(2);
    expect(result.current.bootstrap?.threads.find((row) => row.id === archivedId)?.title).toBe(
      "Back online",
    );
    unmount();
  });

  it("does not re-read the thread for a checkout that is not a managed worktree", async () => {
    const threadRead = vi.fn(async () => view(1));
    const client = fakeClient({ thread: threadRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        worktreeStandingRefreshMs: 20,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.activeView).toBeDefined());
    const reads = threadRead.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(threadRead.mock.calls.length).toBe(reads);
    unmount();
  });

  it("pauses navigation polling while the document is hidden", async () => {
    const originalVisibility = document.visibilityState;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    try {
      const bootstrapRead = vi.fn(async () => bootstrap(1, 4));
      const navigationRead = vi.fn(async () => ({
        threads: bootstrap(1, 4).threads,
        activity: bootstrap(1, 4).activity ?? [],
        runtime: [],
      }));
      const client = fakeClient({ bootstrap: bootstrapRead, navigation: navigationRead });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({ client, navigationRefreshMs: 10 }),
      );

      await waitFor(() => expect(result.current.status).toBe("ready"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(bootstrapRead).toHaveBeenCalledOnce();
      expect(navigationRead).not.toHaveBeenCalled();

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(navigationRead.mock.calls.length).toBeGreaterThan(0));
      expect(bootstrapRead).toHaveBeenCalledOnce();
      unmount();
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: originalVisibility,
      });
    }
  });

  it("pauses incomplete-conversation recovery while the document is hidden", async () => {
    const originalVisibility = document.visibilityState;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    try {
      const operationId = "70000000-0000-4000-8000-000000000033";
      const promptId = "60000000-0000-4000-8000-000000000033";
      const conversation = vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [{ ...conversationTurn(operationId, promptId), status: "incomplete" as const }],
        nextCursor: 1,
        hasMore: false,
      }));
      const client = fakeClient({
        conversation: conversation as never,
        operationContent: vi.fn(async () => new TextEncoder().encode("Running prompt")),
        subscribeOperation: vi.fn((_threadId, _operationId, _cursor, signal) => idleStream(signal)),
      });
      const { result, unmount } = renderHook(() =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          reconnectDelayMs: 60_000,
        }),
      );

      await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(conversation).toHaveBeenCalledOnce();

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      await waitFor(() => expect(conversation.mock.calls.length).toBeGreaterThan(1));
      unmount();
    } finally {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: originalVisibility,
      });
    }
  });

  it("refreshes the sidebar and mark-read through navigation instead of bootstrap", async () => {
    const bootstrapRead = vi.fn(async () => bootstrap(1, 4));
    const navigationRead = vi.fn(async () => ({
      threads: bootstrap(1, 9).threads,
      activity: bootstrap(1, 9).activity ?? [],
      runtime: [],
    }));
    const client = fakeClient({ bootstrap: bootstrapRead, navigation: navigationRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(bootstrapRead).toHaveBeenCalledOnce();
    await waitFor(() => expect(navigationRead.mock.calls.length).toBeGreaterThan(0));
    expect(bootstrapRead).toHaveBeenCalledOnce();

    act(() => result.current.markThreadRead(ids.thread));
    await waitFor(() => expect(navigationRead.mock.calls.length).toBeGreaterThan(1));
    expect(bootstrapRead).toHaveBeenCalledOnce();
    unmount();
  });

  it("shows the Project's designated planner as a coordinator once a navigation read names it", async () => {
    const bootstrapRead = vi.fn(async () => bootstrap(1, 4));
    const navigationRead = vi.fn(async () => ({
      threads: bootstrap(1, 4).threads,
      activity: bootstrap(1, 4).activity ?? [],
      runtime: [],
      plannerThreadIds: [ids.thread],
    }));
    const client = fakeClient({ bootstrap: bootstrapRead, navigation: navigationRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10 }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() =>
      expect(result.current.navigation[0]).toMatchObject({ coordinator: true, planner: true }),
    );
    unmount();
  });

  it("does not let a navigation refresh replace a checkout recovered by bootstrap", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const navigationRead = vi.fn(async () => ({
      threads: bootstrap().threads,
      activity: bootstrap().activity ?? [],
      runtime: [],
    }));
    const client = fakeClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: navigationRead,
      thread: vi.fn(async () => ({ ...view(1), checkout: waitingCheckout })),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 10,
        reconnectDelayMs: 60_000,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.checkout.availability).toBe("available"));
    await waitFor(() => expect(navigationRead.mock.calls.length).toBeGreaterThan(0));
    expect(result.current.activeView?.checkout.availability).toBe("available");
    unmount();
  });

  it("refreshes a restored active checkout when initial bootstrap recovers it", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const recoveredBootstrap = deferred<CheckoutThreadBootstrap>();
    const laterBootstrap = deferred<CheckoutThreadBootstrap>();
    let bootstrapReads = 0;
    const client = fakeClient({
      bootstrap: vi.fn(async () => {
        bootstrapReads += 1;
        return bootstrapReads === 1 ? recoveredBootstrap.promise : laterBootstrap.promise;
      }),
      thread: vi.fn(async () => ({ ...view(1), checkout: waitingCheckout })),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 0,
        reconnectDelayMs: 60_000,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.checkout.availability).toBe("waiting"));
    recoveredBootstrap.resolve(bootstrap());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(result.current.activeView?.checkout.availability).toBe("available"));
    unmount();
  });

  it("does not let a stale thread read replace the checkout recovered by bootstrap", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const recoveredBootstrap = deferred<CheckoutThreadBootstrap>();
    const staleThreadView = deferred<CheckoutThreadView>();
    const laterBootstrap = deferred<CheckoutThreadBootstrap>();
    let bootstrapReads = 0;
    const client = fakeClient({
      bootstrap: vi.fn(async () => {
        bootstrapReads += 1;
        return bootstrapReads === 1 ? recoveredBootstrap.promise : laterBootstrap.promise;
      }),
      thread: vi.fn(async () => staleThreadView.promise),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 0,
        reconnectDelayMs: 60_000,
      }),
    );

    await act(async () => {
      recoveredBootstrap.resolve(bootstrap());
      staleThreadView.resolve({ ...view(1), checkout: waitingCheckout });
    });
    await waitFor(() => expect(result.current.activeView).toBeDefined());
    expect(result.current.activeView?.checkout.availability).toBe("available");
    unmount();
  });

  it("keeps the checkout a thread read found again over the older one in the list", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const found = { ...checkout(), observedAt: "2099-01-01T00:00:00.000Z" as never };
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), checkouts: [waitingCheckout] })),
      thread: vi.fn(async () => ({ ...view(1), checkout: found })),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 0,
        reconnectDelayMs: 60_000,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(result.current.activeView).toBeDefined());
    expect(result.current.activeView?.checkout.availability).toBe("available");
    unmount();
  });

  it("asks for the bootstrap once when a thread opens on a waiting checkout, since only that looks at it", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const found = { ...checkout(), observedAt: "2099-01-01T00:00:00.000Z" as never };
    const navigationBootstrap = { ...bootstrap(), checkouts: [waitingCheckout] };
    // The host's record moves on only when a bootstrap has looked at the folder.
    let recorded: typeof found | typeof waitingCheckout = waitingCheckout;
    const read = vi.fn(async () => {
      recorded = found;
      return { ...bootstrap(), checkouts: [recorded] };
    });
    const client = fakeClient({
      bootstrap: read,
      navigation: vi.fn(async () => ({ threads: bootstrap().threads, activity: [], runtime: [] })),
      thread: vi.fn(async () => ({ ...view(1), checkout: recorded })),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigation: { bootstrap: navigationBootstrap },
        navigationRefreshMs: 0,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.checkout.availability).toBe("available"));
    expect(read).toHaveBeenCalledOnce();
  });

  it("lets an open thread's own controller follow a checkout the window's list found again, and no older one", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const listed = (checkouts: CheckoutThreadBootstrap["checkouts"]): CheckoutThreadBootstrap => ({
      ...bootstrap(),
      checkouts,
    });
    const client = fakeClient({
      thread: vi.fn(async () => ({ ...view(1), checkout: waitingCheckout })),
    });
    const { result, rerender } = renderHook(
      ({ navigationBootstrap }) =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          navigation: { bootstrap: navigationBootstrap },
          navigationRefreshMs: 0,
        }),
      { initialProps: { navigationBootstrap: listed([]) } },
    );
    await waitFor(() => expect(result.current.activeView?.checkout.availability).toBe("waiting"));

    const found = { ...checkout(), observedAt: "2099-01-01T00:00:00.000Z" as never };
    rerender({ navigationBootstrap: listed([found]) });
    expect(result.current.activeView?.checkout.availability).toBe("available");
    // A list read that left before the folder was found does not take it back.
    rerender({ navigationBootstrap: listed([waitingCheckout]) });
    expect(result.current.activeView?.checkout.availability).toBe("available");
  });

  it("does not let marking a thread read replace a checkout recovered by bootstrap", async () => {
    const waitingCheckout = { ...checkout(), availability: "waiting" as const };
    const navigationRead = vi.fn(async () => ({
      threads: bootstrap().threads,
      activity: bootstrap().activity ?? [],
      runtime: [],
    }));
    const client = fakeClient({
      bootstrap: vi.fn(async () => bootstrap()),
      navigation: navigationRead,
      thread: vi.fn(async () => ({ ...view(1), checkout: waitingCheckout })),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigationRefreshMs: 0,
        reconnectDelayMs: 60_000,
      }),
    );

    await waitFor(() => expect(result.current.activeView?.checkout.availability).toBe("available"));
    act(() => result.current.markThreadRead(ids.thread));
    await waitFor(() => expect(navigationRead).toHaveBeenCalled());
    expect(result.current.activeView?.checkout.availability).toBe("available");
    unmount();
  });

  it("does not overlap slow navigation refreshes", async () => {
    const slowRefresh = deferred<ReturnType<typeof bootstrap>>();
    let calls = 0;
    const bootstrapRead = vi.fn(async () => {
      calls += 1;
      return calls === 2 ? slowRefresh.promise : bootstrap(1, calls + 3);
    });
    const client = fakeClient({ bootstrap: bootstrapRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    await waitFor(() => expect(bootstrapRead).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(bootstrapRead).toHaveBeenCalledTimes(2);

    slowRefresh.resolve(bootstrap(1, 9));
    await waitFor(() => expect(bootstrapRead.mock.calls.length).toBeGreaterThan(2));
    unmount();
  });

  it("keeps the bootstrap reference when navigation refresh data is unchanged", async () => {
    const bootstrapRead = vi.fn(async () => bootstrap(1, 4));
    const client = fakeClient({ bootstrap: bootstrapRead });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ client, navigationRefreshMs: 10 }),
    );

    await waitFor(() => expect(result.current.status).toBe("ready"));
    const initial = result.current.bootstrap;
    await waitFor(() => expect(bootstrapRead.mock.calls.length).toBeGreaterThan(2));

    expect(result.current.bootstrap).toBe(initial);
    unmount();
  });

  it("keeps a turn that finished on screen read when the user leaves before the next refresh", async () => {
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const promptId = "60000000-0000-4000-8000-000000000040";
    const operationId = "70000000-0000-4000-8000-000000000040";
    let activitySequence = 4;
    let status: "incomplete" | "completed" = "incomplete";
    const bootstrapRead = vi.fn(async () => bootstrap(1, activitySequence));
    const conversation = vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [
        {
          operationId,
          providerInstanceId: ids.provider,
          modelId: "model-a",
          sessionId: "80000000-0000-4000-8000-000000000040",
          prompt: { contentId: promptId, digest: "a".repeat(64), byteLength: 20 },
          assistant: [],
          status,
          startedAt: now,
          updatedAt: now,
        },
      ],
      nextCursor: 1,
      hasMore: false,
    }));
    const finish = deferred<void>();
    async function* operationFrames(signal: AbortSignal) {
      await finish.promise;
      // The host journals the finished turn before any client is told about it.
      activitySequence = 9;
      status = "completed";
      yield {
        threadId: ids.thread,
        operationId,
        cursor: 2,
        occurredAt: now,
        event: { kind: "operation-state", state: "completed" },
      } as never;
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    }
    const client = fakeClient({
      bootstrap: bootstrapRead,
      conversation: conversation as never,
      operationContent: vi.fn(async () => new TextEncoder().encode("Finish this turn")),
      subscribeOperation: vi.fn((_threadId, _operationId, _cursor, signal) =>
        operationFrames(signal),
      ),
    });
    const { result, rerender, unmount } = renderHook(
      ({ activeThreadId, navigationRefreshMs }) =>
        useCheckoutThreadController({
          ...(activeThreadId === undefined ? {} : { activeThreadId }),
          client,
          navigationRefreshMs,
          readCursorStore,
          reconnectDelayMs: 60_000,
        }),
      {
        initialProps: {
          activeThreadId: ids.thread as ThreadId | undefined,
          // No timed refresh while the thread is open, so the finished turn's
          // sequence reaches the list only after the user has moved on.
          navigationRefreshMs: 60_000,
        },
      },
    );
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));

    finish.resolve();
    await waitFor(() => expect(result.current.turnStatus).toBe("idle"));

    // The user leaves for another thread, and the refresh that follows is the
    // first report of the higher sequence.
    rerender({ activeThreadId: undefined, navigationRefreshMs: 10 });
    const refreshesBefore = bootstrapRead.mock.calls.length;
    await waitFor(() =>
      expect(bootstrapRead.mock.calls.length).toBeGreaterThan(refreshesBefore + 1),
    );

    expect(result.current.navigation[0]?.unread).toBe(false);
    unmount();
  });

  it("leaves a thread with no journaled activity read", async () => {
    const client = fakeClient({ bootstrap: vi.fn(async () => bootstrap(1, 0)) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));

    await waitFor(() => expect(result.current.navigation).toHaveLength(1));
    expect(result.current.navigation[0]?.unread).toBe(false);
  });

  it("marks a thread read when it opens even though its history could not be loaded", async () => {
    // The error state is still the thread's current state in front of the
    // user. Leaving the mark standing sent them back to a view with nothing
    // more to show.
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const client = fakeClient({
      bootstrap: vi.fn(async () => bootstrap(1, 9)),
      conversation: vi.fn(async () => Promise.reject(new Error("offline"))),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        readCursorStore,
        reconnectDelayMs: 60_000,
      }),
    );

    await waitFor(() =>
      expect(result.current.turnError).toBe("Conversation history could not be loaded."),
    );
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    unmount();
  });

  it("holds a thread the user marked unread even when this sitting journaled no activity for it", async () => {
    // With nothing journaled this sitting, dropping the cursor alone leaves
    // the comparison at zero-over-zero and the click does visibly nothing.
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const client = fakeClient();
    const { result } = renderHook(() => useCheckoutThreadController({ client, readCursorStore }));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));

    act(() => readCursorStore.unmark(ids.thread));

    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));
  });

  it("spends an explicit unread mark when the user asks for the thread to be read", async () => {
    const readCursorStore = createCheckoutThreadReadCursorStore();
    const client = fakeClient();
    const { result } = renderHook(() => useCheckoutThreadController({ client, readCursorStore }));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
    act(() => readCursorStore.unmark(ids.thread));
    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(true));

    act(() => result.current.markThreadRead(ids.thread));

    await waitFor(() => expect(result.current.navigation[0]?.unread).toBe(false));
  });

  it("shows the accepted check wait immediately and ignores details for another generation", async () => {
    const target = {
      projectId: ids.project,
      forge: "github",
      host: "github.com",
      repositoryOwner: "example",
      repositoryName: "web",
      number: 42,
      headSha: "a".repeat(40),
    } as const;
    const generation = "50000000-0000-4000-8000-000000000005";
    const snooze = {
      at: decodeUtcTimestamp(now),
      until: decodeUtcTimestamp("9999-12-31T23:59:59.999Z"),
      checkWaitGeneration: generation,
    };
    const execute = vi
      .fn<CheckoutThreadClient["execute"]>()
      .mockResolvedValueOnce({ kind: "thread-updated", thread: { ...thread(8), snooze } })
      .mockResolvedValueOnce({
        kind: "thread-updated",
        thread: {
          ...thread(9),
          snooze: { at: snooze.at, until: decodeUtcTimestamp("2099-02-01T12:00:00.000Z") },
        },
      });
    const client = fakeClient({
      execute,
      bootstrap: async () => ({
        ...bootstrap(7),
        threads: [
          {
            ...thread(7),
            snooze: { ...snooze, checkWaitGeneration: "40000000-0000-4000-8000-000000000004" },
          },
        ],
        runtime: [
          {
            threadId: ids.thread,
            executing: false,
            checkWaitSupported: true,
            checkWait: {
              target: { ...target, number: 1 },
              generation: "30000000-0000-4000-8000-000000000003",
              outcome: "waiting",
            },
          },
        ],
      }),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation[0]?.checkWait).toBeUndefined();
    await act(async () => {
      expect(
        await result.current.snoozeThread(ids.thread, target, thread(7).version),
      ).toMatchObject({ status: "ok", version: 8 });
    });
    expect(result.current.navigation[0]?.checkWait).toEqual({
      generation,
      target,
      outcome: "waiting",
    });
    await act(async () => {
      expect(
        await result.current.snoozeThread(ids.thread, "2099-02-01T12:00:00.000Z"),
      ).toMatchObject({ status: "ok", version: 9 });
    });
    expect(result.current.navigation[0]?.checkWait).toBeUndefined();
  });

  it("does not call a thread finished while it waits for its coordinator or its own agents", async () => {
    const waiting = { waitingSince: now, waitingForCoordinator: true as const };
    for (const [facts, unread] of [
      [waiting, false],
      [{ waitingSince: now, waitingForAgents: true as const }, false],
      [{ waitingSince: now }, true],
      [{}, true],
    ] as const) {
      const client = fakeClient({
        bootstrap: async () =>
          ({
            ...bootstrap(),
            activity: [
              { threadId: ids.thread, lastSequence: 9, readThrough: 4, markedUnread: true },
            ],
            runtime: [{ threadId: ids.thread, executing: false, ...facts }],
          }) as never,
      });
      const { result, unmount } = renderHook(() => useCheckoutThreadController({ client }));
      await waitFor(() => expect(result.current.status).toBe("ready"));
      expect(result.current.navigation[0]?.unread).toBe(unread);
      expect(result.current.navigation[0]?.waitingForCoordinator).toBe(
        "waitingForCoordinator" in facts ? true : undefined,
      );
      unmount();
    }
  });

  it("links and unlinks a pull request, reads the list again at once, and says a refusal", async () => {
    const pullRequest = {
      projectId: ids.project,
      repositoryOwner: "acme",
      repositoryName: "octant",
      number: 31,
    };
    const execute = vi.fn(async (_command: { kind: string }) => {
      const current = bootstrap().threads[0]!;
      return { kind: "thread-updated", thread: { ...current, version: 2 } } as never;
    });
    let linked = false;
    const read = vi.fn(async () => ({
      ...bootstrap(),
      ...(linked && { pullRequestLinkSupported: true as const }),
    }));
    const client = fakeClient({ execute, bootstrap: read });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    // An older host says nothing, and then nothing is offered.
    expect(result.current.bootstrap?.pullRequestLinkSupported).toBeUndefined();

    linked = true;
    await act(async () => {
      expect(await result.current.linkPullRequest(ids.thread, pullRequest)).toEqual({
        status: "ok",
      });
    });
    const sent = { owner: "acme", repository: "octant", number: 31, threadId: ids.thread };
    expect(execute).toHaveBeenLastCalledWith({
      ...sent,
      kind: THREAD_COMMAND.checkout.linkPullRequest,
      expectedVersion: 1,
    });
    expect(result.current.bootstrap?.pullRequestLinkSupported).toBe(true);

    await act(async () => {
      await result.current.unlinkPullRequest(ids.thread, pullRequest);
    });
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...sent, kind: THREAD_COMMAND.checkout.unlinkPullRequest }),
    );

    execute.mockRejectedValueOnce({ category: "invalid", message: "Not that repository." });
    await act(async () => {
      expect(await result.current.linkPullRequest(ids.thread, pullRequest)).toEqual({
        status: "refused",
        message: "Not that repository.",
      });
    });
    // The dialog says it, so the composer keeps quiet.
    expect(result.current.errorMessage).toBeUndefined();
  });

  it("completes, reopens, snoozes, and wakes a thread with the version it last saw", async () => {
    const execute = vi.fn(async (_command: { kind: string }) => {
      const current = bootstrap().threads[0]!;
      return { kind: "thread-updated", thread: { ...current, version: 2 } } as never;
    });
    const client = fakeClient({ execute });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.completeThread(ids.thread);
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.checkout.complete,
      threadId: ids.thread,
      expectedVersion: 1,
    });

    await act(async () => {
      await result.current.snoozeThread(ids.thread, "2026-09-08T09:00:00.000Z");
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.checkout.snooze,
      threadId: ids.thread,
      expectedVersion: 2,
      until: "2026-09-08T09:00:00.000Z",
    });

    await act(async () => {
      await result.current.wakeThread(ids.thread);
      await result.current.reopenThread(ids.thread);
    });
    expect(execute.mock.calls.map(([command]) => command.kind)).toEqual([
      THREAD_COMMAND.checkout.complete,
      THREAD_COMMAND.checkout.snooze,
      THREAD_COMMAND.checkout.wake,
      THREAD_COMMAND.checkout.reopen,
    ]);
  });

  it("archives the open thread and restores it right after, as Undo does, each at the version the other answered", async () => {
    let version: number = bootstrap().threads[0]!.version;
    let lifecycle: CheckoutThreadView["thread"]["lifecycle"] = "active";
    // The host answers a lifecycle change with the lifecycle alone. Its thread
    // read, which reloads the open thread, reports what it now holds, and its
    // list reads leave an archived thread out, as the real host does.
    const execute = vi.fn(
      async (command: { kind: string; lifecycle?: CheckoutThreadView["thread"]["lifecycle"] }) => {
        version += 1;
        lifecycle = command.lifecycle ?? lifecycle;
        return {
          kind: "thread-lifecycle-changed",
          threadId: ids.thread,
          lifecycle: command.lifecycle,
          version,
        } as never;
      },
    );
    const client = fakeClient({
      execute,
      bootstrap: vi.fn(async () => {
        const read = bootstrap();
        return {
          ...read,
          threads: read.threads.flatMap((listed) =>
            String(listed.id) !== String(ids.thread)
              ? [listed]
              : lifecycle === "archived"
                ? []
                : [{ ...listed, version: version as never }],
          ),
        };
      }),
      thread: vi.fn(async () => ({
        ...view(1),
        thread: { ...thread(1), lifecycle, version: version as never },
      })),
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    const controller = result.current;
    await act(async () => {
      expect(await controller.archiveThread(ids.thread)).toEqual({ status: "ok" });
    });
    // The open thread says it is archived, so its notice offers Restore.
    expect(result.current.activeView?.thread.lifecycle).toBe("archived");
    await act(async () => {
      expect(await result.current.restoreThread(ids.thread)).toEqual({ status: "ok" });
    });
    expect(result.current.activeView?.thread.lifecycle).toBe("active");
    expect(execute.mock.calls.map(([command]) => command)).toEqual([
      {
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId: ids.thread,
        expectedVersion: 1,
        lifecycle: "archived",
      },
      {
        kind: THREAD_COMMAND.checkout.changeLifecycle,
        threadId: ids.thread,
        expectedVersion: 2,
        lifecycle: "active",
      },
    ]);
  });

  it("says how to reach the Project when the window may not change a listed thread", async () => {
    // The sidebar lists every Project's threads; the host changes only those
    // of the Projects the window shows.
    const refusal = { category: "unauthorized", message: "Code thread is unauthorized." };
    const client = fakeClient({
      execute: vi.fn().mockRejectedValue(refusal),
      thread: vi.fn().mockRejectedValue(refusal),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());
    const refused = {
      status: "refused",
      message: "This window isn’t showing the thread’s Project. Open the thread, then try again.",
    };

    await act(async () => {
      expect(await result.current.archiveThread(ids.thread)).toEqual(refused);
      expect(await result.current.completeThread(ids.thread)).toEqual(refused);
      // Restore reads a thread the list never held before it asks.
      expect(await result.current.restoreThread(ids.thread)).toEqual(refused);
    });
  });

  it("lets an open thread's own controller follow an Archive and Restore the window's list carries, and no older record", async () => {
    const listed = (
      version: number,
      lifecycle: "active" | "archived",
    ): CheckoutThreadBootstrap => ({
      ...bootstrap(version),
      threads: [{ ...thread(version), lifecycle }],
    });
    const client = fakeClient();
    const { result, rerender } = renderHook(
      ({ navigationBootstrap }) =>
        useCheckoutThreadController({
          activeThreadId: ids.thread,
          client,
          navigation: { bootstrap: navigationBootstrap },
          navigationRefreshMs: 0,
        }),
      { initialProps: { navigationBootstrap: listed(1, "active") } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    // A row's Archive answers the window's controller, whose list this one reads.
    rerender({ navigationBootstrap: listed(2, "archived") });
    expect(result.current.activeView?.thread).toMatchObject({ lifecycle: "archived", version: 2 });
    // A list read that left before the Archive does not take it back.
    rerender({ navigationBootstrap: listed(1, "active") });
    expect(result.current.activeView?.thread).toMatchObject({ lifecycle: "archived", version: 2 });
    rerender({ navigationBootstrap: listed(3, "active") });
    expect(result.current.activeView?.thread).toMatchObject({ lifecycle: "active", version: 3 });
  });

  it("moves a thread to another Project with the version it last saw and answers a refusal in the host's words", async () => {
    const destination = "70000000-0000-4000-8000-0000000000aa";
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "thread-updated",
        thread: { ...bootstrap().threads[0]!, projectId: destination, version: 2 },
      } as never)
      .mockRejectedValueOnce({
        category: "invalid",
        message: "Wait for the running turn to finish before moving this thread.",
      });
    const client = fakeClient({ execute });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let moved: Awaited<ReturnType<typeof result.current.moveThread>> | undefined;
    await act(async () => {
      moved = await result.current.moveThread(ids.thread, destination as never);
    });
    expect(moved).toEqual({ status: "ok" });
    expect(execute).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.checkout.move,
      threadId: ids.thread,
      expectedVersion: 1,
      projectId: destination,
    });

    let refused: Awaited<ReturnType<typeof result.current.moveThread>> | undefined;
    await act(async () => {
      refused = await result.current.moveThread(ids.thread, destination as never);
    });
    expect(refused).toEqual({
      status: "refused",
      message: "Wait for the running turn to finish before moving this thread.",
    });
  });

  it("answers a refused snooze with the host's reason, even when the refusal only reloads the list", async () => {
    const execute = vi.fn(async () => {
      // A stale version reloads the bootstrap and reports nothing else, so
      // this is the refusal a sidebar row used to swallow whole.
      throw { category: "stale", message: "Code state changed; reload and retry." };
    });
    const client = fakeClient({ execute });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcome: Awaited<ReturnType<typeof result.current.snoozeThread>> | undefined;
    await act(async () => {
      outcome = await result.current.snoozeThread(ids.thread, "2026-09-08T09:00:00.000Z");
    });

    expect(outcome).toEqual({
      status: "refused",
      message: "Code state changed; reload and retry.",
    });
  });

  it("sends a finished thread another turn without opening it and reports a refusal in the host's words", async () => {
    const operationId = "70000000-0000-4000-8000-00000000000a";
    const executeOperation = vi
      .fn()
      .mockResolvedValueOnce({ kind: "provider-turn-state", operationId, state: "running" })
      .mockResolvedValueOnce({
        kind: "operation-failed",
        failure: { category: "conflict", message: "A turn is already running on this thread." },
      });
    const putEvidence = vi.fn(async () => ({
      contentId: "80000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 6,
    }));
    const client = fakeClient({
      executeOperation: executeOperation as never,
      putEvidence: putEvidence as never,
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let sent: Awaited<ReturnType<typeof result.current.sendBackTurn>> | undefined;
    await act(async () => {
      sent = await result.current.sendBackTurn(ids.thread, "  add tests  ");
    });
    expect(sent).toEqual({ status: "ok" });
    expect(putEvidence).toHaveBeenCalledWith(ids.thread, "add tests");
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start-provider-turn",
        threadId: ids.thread,
        checkoutId: ids.checkout,
      }),
    );
    // No thread is open, so nothing about the window's own turn state moved.
    expect(result.current.turnStatus).toBe("idle");

    await act(async () => {
      sent = await result.current.sendBackTurn(ids.thread, "again");
    });
    expect(sent).toEqual({
      status: "refused",
      message: "A turn is already running on this thread.",
    });
  });

  it("sends pull request line notes to a linked thread that is not open with pullRequestLineNotesSource", async () => {
    const executeOperation = vi
      .fn()
      .mockResolvedValueOnce({ kind: "provider-turn-state", state: "running" })
      .mockResolvedValueOnce({
        kind: "operation-failed",
        failure: { category: "waiting", message: "A turn is already running on this thread." },
      });
    const putEvidence = vi.fn(async () => ({
      contentId: "80000000-0000-4000-8000-000000000001",
      digest: "a".repeat(64),
      byteLength: 24,
    }));
    const client = fakeClient({
      executeOperation: executeOperation as never,
      putEvidence: putEvidence as never,
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const source = {
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    } as const;
    let outcome: Awaited<ReturnType<typeof result.current.sendPullRequestLineNotes>> | undefined;
    await act(async () => {
      outcome = await result.current.sendPullRequestLineNotes(
        ids.thread,
        "Notes on the changed lines:\n\n1. src/refresh.ts, new line 12\n   Why 42?",
        source,
      );
    });
    expect(outcome).toEqual({ status: "sent" });
    expect(putEvidence).toHaveBeenCalledWith(
      ids.thread,
      "Notes on the changed lines:\n\n1. src/refresh.ts, new line 12\n   Why 42?",
    );
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start-provider-turn",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        pullRequestLineNotesSource: source,
      }),
    );

    await act(async () => {
      outcome = await result.current.sendPullRequestLineNotes(ids.thread, "Second try", source);
    });
    expect(outcome).toEqual({
      status: "refused",
      message: "A turn is already running on this thread.",
    });
  });

  it("reads an offer in the open thread on a follow-up change without marking it as waiting", async () => {
    const readFollowUp = vi.fn().mockResolvedValue(followUpView(false));
    const client = fakeClient({ readFollowUp });
    const { result, rerender } = renderHook(
      (followUpRevision: number) =>
        useCheckoutThreadController({ activeThreadId: ids.thread, client, followUpRevision }),
      { initialProps: 0 },
    );
    await waitFor(() =>
      expect(result.current.followUps.get(String(ids.thread))?.followUpVersion).toBe(0),
    );
    const reason = PULL_REQUEST_HANDOFF_HEADING + `org/app#9 ${AUTO_FIX_OFFER}`;
    readFollowUp.mockResolvedValue({
      threadId: ids.thread,
      followUpVersion: 2,
      followUp: { ...openFollowUp(), reason },
    });
    rerender(1);
    await waitFor(() =>
      expect(result.current.followUps.get(String(ids.thread))?.followUp?.reason).toBe(reason),
    );
    expect(result.current.navigation[0]?.followUp).toBe(false);
  });

  it("dismisses only the chosen offer against a fresh version, leaving other notices and manual reminders intact", async () => {
    const line = `org/app#9 ${AUTO_FIX_OFFER}`;
    const other = `org/app#9 ${MERGE_WHEN_READY_OFFER}`;
    const executeFollowUp = vi.fn().mockResolvedValue({ kind: "follow-up-updated" });
    const readFollowUp = vi.fn().mockResolvedValue(followUpView(false));
    const client = fakeClient({ readFollowUp, executeFollowUp });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const dismiss = async () =>
      act(async () => {
        expect(await result.current.dismissPullRequestOffer(ids.thread, line)).toBe(true);
      });
    const current = {
      threadId: ids.thread,
      followUpVersion: 4,
      followUp: { ...openFollowUp(), reason: PULL_REQUEST_HANDOFF_HEADING + line },
    };
    readFollowUp.mockResolvedValue({
      ...current,
      followUp: { ...current.followUp, reason: current.followUp.reason + "\n" + other },
    });
    await dismiss();
    expect(executeFollowUp).toHaveBeenCalledExactlyOnceWith({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      origin: "automatic",
      threadId: ids.thread,
      expectedVersion: 4,
      triggerSequence: 6,
      reason: PULL_REQUEST_HANDOFF_HEADING + other,
    });
    readFollowUp.mockResolvedValue({ ...current, followUpVersion: 5 });
    await dismiss();
    expect(executeFollowUp).toHaveBeenLastCalledWith({
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId: ids.thread,
      expectedVersion: 5,
      acknowledgedThroughSequence: 5,
    });
    readFollowUp.mockResolvedValue({
      ...current,
      followUpVersion: 6,
      followUp: { ...current.followUp, origin: "manual" },
    });
    await dismiss();
    readFollowUp.mockResolvedValue(followUpView(true));
    await dismiss();
    expect(executeFollowUp).toHaveBeenCalledTimes(2);
    readFollowUp.mockRejectedValue(
      new CheckoutThreadClientFailure({ category: "unavailable", message: "Offline." }),
    );
    await act(async () => {
      expect(await result.current.dismissPullRequestOffer(ids.thread, line)).toBe(false);
    });
    expect(executeFollowUp).toHaveBeenCalledTimes(2);
    expect(result.current.errorMessage).toBe("Offline.");
  });

  it("marks a manual follow-up with a strictly newer trigger sequence", async () => {
    const executeFollowUp = vi.fn(async () => ({ kind: "follow-up-updated" }) as never);
    const client = fakeClient({
      readFollowUp: vi.fn(async () => followUpView(false) as never),
      executeFollowUp,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.markFollowUp(ids.thread);
    });

    expect(executeFollowUp).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.checkout.openFollowUp,
      threadId: ids.thread,
      expectedVersion: 0,
      reason: "Marked for follow-up",
      origin: "manual",
      triggerSequence: 1,
    });
  });

  it("completes an open follow-up explicitly against its current trigger", async () => {
    const executeFollowUp = vi.fn(async () => ({ kind: "follow-up-updated" }) as never);
    const client = fakeClient({
      readFollowUp: vi.fn(async () => followUpView(true) as never),
      executeFollowUp,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.navigation[0]?.followUp).toBe(true));

    await act(async () => {
      await result.current.completeFollowUp(ids.thread);
    });

    expect(executeFollowUp).toHaveBeenCalledWith({
      kind: THREAD_COMMAND.checkout.completeFollowUp,
      threadId: ids.thread,
      expectedVersion: 2,
      acknowledgedThroughSequence: 5,
    });
  });

  it("does not complete a follow-up that is not open", async () => {
    const executeFollowUp = vi.fn(async () => ({ kind: "follow-up-updated" }) as never);
    const client = fakeClient({
      readFollowUp: vi.fn(async () => followUpView(false) as never),
      executeFollowUp,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      const completed = await result.current.completeFollowUp(ids.thread);
      expect(completed).toBe(false);
    });

    expect(executeFollowUp).not.toHaveBeenCalled();
  });
});

describe("useCheckoutThreadController conversation window", () => {
  it("forgets the activity of turns the journal no longer holds when a kept thread opens again", async () => {
    const turns = turnsOf("own", 3);
    const host = windowedHost({ [ids.thread]: { turns } });
    const client = fakeClient(host.client);
    const first = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(first.result.current.conversationHistory).toBe("loaded"));
    const left = first.result.current.keepThread();
    first.unmount();
    expect(left).toBeDefined();
    if (left === undefined) return;
    // The last turn was running an Apple tool when the window left the thread,
    // and another window rewound it away before this one came back.
    const rewound = String(turns[2]?.operationId);
    const kept = {
      ...left,
      turnActivity: new Map([
        [
          rewound,
          {
            rows: [{ kind: "tool", id: "call-1", toolName: "octant_apple", state: "running" }],
            reasoning: "",
          } as never,
        ],
      ]),
    };
    host.threads[String(ids.thread)] = { turns: turns.slice(0, 2) };

    const back = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        kept,
        reconnectDelayMs: 60_000,
      }),
    );
    expect(back.result.current.turnActivity.has(rewound)).toBe(true);
    await waitFor(() => expect(back.result.current.conversationHistory).toBe("loaded"));
    expect(back.result.current.conversation).toHaveLength(4);
    expect(back.result.current.turnActivity.has(rewound)).toBe(false);
    back.unmount();
  });

  it("opens a long checkout thread on its newest turns with one conversation read", async () => {
    const host = windowedHost({ [ids.thread]: { turns: turnsOf("own", 60) } });
    const client = fakeClient(host.client);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.conversation).toHaveLength(40));
    expect(result.current.conversation[0]?.text).toBe("own prompt 40");
    expect(result.current.conversation.at(-1)?.text).toBe("own reply 59");
    expect(host.client.conversationWindow).toHaveBeenCalledOnce();
    expect(host.client.conversationWindow).toHaveBeenCalledWith(
      ids.thread,
      { limit: 20 },
      expect.anything(),
    );
    expect(client.conversation).not.toHaveBeenCalled();
    expect(result.current.earlierConversation).toBe("idle");
    unmount();
  });

  it("reports the thread's whole usage when only the newest turns are loaded, and keeps it exact as earlier turns load", async () => {
    const turns = turnsOf("own", 50);
    const host = windowedHost({ [ids.thread]: { turns } });
    const client = fakeClient(host.client);
    const whole = foldCheckoutTurnUsage(
      undefined,
      turns.flatMap((turn) => (turn.usage === undefined ? [] : [turn.usage])),
    );
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.conversation).toHaveLength(40));
    expect(result.current.threadUsage).toMatchObject({
      inputTokens: whole?.inputTokens,
      outputTokens: whole?.outputTokens,
      cacheCoverage: { reportedTurns: whole?.reportedTurns },
    });
    for (const loaded of [80, 100]) {
      act(() => result.current.loadEarlierConversation());
      await waitFor(() => expect(result.current.conversation).toHaveLength(loaded));
      expect(result.current.threadUsage).toMatchObject({
        inputTokens: whole?.inputTokens,
        outputTokens: whole?.outputTokens,
        contextTokens: whole?.contextTokens,
      });
    }
    expect(result.current.conversation[0]?.text).toBe("own prompt 0");
    await waitFor(() => expect(result.current.earlierConversation).toBe("none-left"));
    unmount();
  });

  it("re-reads only the newest turns when the thread changes and keeps the earlier pages", async () => {
    const host = windowedHost({ [ids.thread]: { turns: turnsOf("own", 30) } });
    const refresh = deferred<void>();
    async function* refreshStream(signal: AbortSignal) {
      await refresh.promise;
      yield {
        threadId: ids.thread,
        sequence: 2,
        event: { kind: "thread-updated", thread: thread(2) },
      } as never;
      yield* idleStream(signal);
    }
    const client = fakeClient({
      ...host.client,
      subscribe: vi.fn((_id, _cursor, signal) => refreshStream(signal)),
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.conversation).toHaveLength(40));
    act(() => result.current.loadEarlierConversation());
    await waitFor(() => expect(result.current.conversation).toHaveLength(60));

    host.threads[ids.thread]?.turns.push(...turnsOf("own", 31).slice(30));
    refresh.resolve();
    await waitFor(() => expect(result.current.conversation).toHaveLength(62));
    expect(result.current.conversation[0]?.text).toBe("own prompt 0");
    expect(result.current.conversation.at(-1)?.text).toBe("own reply 30");
    expect(vi.mocked(host.client.conversationWindow).mock.calls.at(-1)?.[1]).toEqual({ limit: 20 });
    expect(client.conversation).not.toHaveBeenCalled();
    unmount();
  });

  it("shows a new fork's inherited turns at open and continues into its source at the fork point", async () => {
    const sourceId = "10000000-0000-4000-8000-000000000077" as ThreadId;
    const source = turnsOf("source", 50);
    const forkPoint = source[29];
    if (forkPoint === undefined) throw new Error("fixture");
    const host = windowedHost({
      [ids.thread]: {
        turns: turnsOf("fork", 3),
        forkedFrom: { threadId: sourceId, throughOperationId: forkPoint.operationId },
      },
      [sourceId]: { turns: source },
    });
    const client = fakeClient(host.client);
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    // The fork's own three turns, and the source's page that ends at the fork point.
    await waitFor(() => expect(result.current.conversation).toHaveLength(46));
    expect(result.current.conversation[0]).toMatchObject({
      text: "source prompt 10",
      sourceThreadId: sourceId,
    });
    expect(result.current.conversation[39]?.text).toBe("source reply 29");
    expect(result.current.conversation[40]).toMatchObject({ text: "fork prompt 0" });
    expect(result.current.conversation[40]).not.toHaveProperty("sourceThreadId");
    expect(host.client.conversationWindow).toHaveBeenCalledWith(
      sourceId,
      { limit: 20, through: forkPoint.operationId },
      expect.anything(),
    );

    act(() => result.current.loadEarlierConversation());
    await waitFor(() => expect(result.current.conversation).toHaveLength(66));
    expect(result.current.conversation[0]).toMatchObject({
      text: "source prompt 0",
      sourceThreadId: sourceId,
    });
    await waitFor(() => expect(result.current.earlierConversation).toBe("none-left"));
    // The source's turns after the fork point are never shown in the fork.
    expect(result.current.conversation.some((message) => message.text === "source prompt 30")).toBe(
      false,
    );
    unmount();
  });

  it.each(["a new fork", "a fork the window comes back to"])(
    "shows the inherited turns of %s once it reads again after its first read failed",
    async (opening) => {
      const sourceId = "10000000-0000-4000-8000-000000000077" as ThreadId;
      const source = turnsOf("source", 50);
      const forkPoint = source[29];
      if (forkPoint === undefined) throw new Error("fixture");
      const host = windowedHost({
        [ids.thread]: {
          turns: turnsOf("fork", 3),
          forkedFrom: { threadId: sourceId, throughOperationId: forkPoint.operationId },
        },
        [sourceId]: { turns: source },
      });
      const client = fakeClient(host.client);
      let kept: KeptCheckoutThread | undefined;
      if (opening === "a fork the window comes back to") {
        const first = renderHook(() =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client,
            reconnectDelayMs: 60_000,
          }),
        );
        await waitFor(() => expect(first.result.current.conversation).toHaveLength(46));
        act(() => first.result.current.loadEarlierConversation());
        await waitFor(() => expect(first.result.current.earlierConversation).toBe("none-left"));
        kept = first.result.current.keepThread();
        first.unmount();
        expect(kept).toBeDefined();
      }
      vi.mocked(host.client.conversationWindow).mockRejectedValueOnce(new Error("offline"));

      const { result, rerender, unmount } = renderHook(
        ({ navigationBootstrap }) =>
          useCheckoutThreadController({
            activeThreadId: ids.thread,
            client,
            ...(kept === undefined ? {} : { kept }),
            navigation: { bootstrap: navigationBootstrap },
            reconnectDelayMs: 60_000,
          }),
        { initialProps: { navigationBootstrap: bootstrap(1) } },
      );
      await waitFor(() => expect(result.current.conversationHistory).toBe("unavailable"));
      // The list's activity for the fork moves, and the fork is read again.
      rerender({ navigationBootstrap: bootstrap(1, 4) });

      // The fork's own three turns, and the source's page that ends at the fork point.
      await waitFor(() => expect(result.current.conversation).toHaveLength(46));
      expect(result.current.conversationHistory).toBe("loaded");
      expect(result.current.conversation[0]).toMatchObject({
        text: "source prompt 10",
        sourceThreadId: sourceId,
      });
      act(() => result.current.loadEarlierConversation());
      await waitFor(() => expect(result.current.conversation).toHaveLength(66));
      expect(result.current.conversation[0]).toMatchObject({ text: "source prompt 0" });
      unmount();
    },
  );

  it("shows a new fork's inherited turns when a rename reads it after its first read failed", async () => {
    const sourceId = "10000000-0000-4000-8000-000000000077" as ThreadId;
    const source = turnsOf("source", 50);
    const forkPoint = source[29];
    if (forkPoint === undefined) throw new Error("fixture");
    const host = windowedHost({
      [ids.thread]: {
        turns: turnsOf("fork", 3),
        forkedFrom: { threadId: sourceId, throughOperationId: forkPoint.operationId },
      },
      [sourceId]: { turns: source },
    });
    const renamed = deferred<void>();
    let lastSequence = 1;
    const readThread = host.client.thread;
    const client = fakeClient({
      ...host.client,
      thread: vi.fn(async (threadId: ThreadId, signal?: AbortSignal) => ({
        ...(await readThread(threadId, signal)),
        lastSequence: lastSequence as never,
      })),
      subscribe: vi.fn((_id, _cursor, signal) =>
        (async function* () {
          await renamed.promise;
          yield {
            threadId: ids.thread,
            sequence: 2,
            event: { kind: "thread-updated", thread: thread(2) },
          } as never;
          yield* idleStream(signal);
        })(),
      ) as never,
    });
    vi.mocked(host.client.conversationWindow).mockRejectedValueOnce(new Error("offline"));
    // A new fork has run no turn, so the list reports no activity for it.
    const navigation = { bootstrap: bootstrap(1) };
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({
        activeThreadId: ids.thread,
        client,
        navigation,
        reconnectDelayMs: 60_000,
      }),
    );
    await waitFor(() => expect(result.current.conversationHistory).toBe("unavailable"));

    // Another window renames the fork, and reading it for that succeeds.
    lastSequence = 2;
    renamed.resolve();
    await waitFor(() => expect(result.current.conversationHistory).toBe("loaded"));
    await waitFor(() => expect(result.current.conversation).toHaveLength(46));
    expect(result.current.conversation[0]).toMatchObject({
      text: "source prompt 10",
      sourceThreadId: sourceId,
    });
    unmount();
  });

  it("falls back to the whole forward read when the host has no window route", async () => {
    const conversationWindow = vi.fn(async () => {
      throw new CheckoutThreadClientFailure(
        { category: "unsupported", message: "This host has no Code conversation window read." },
        404,
      );
    });
    const client = fakeClient({
      conversationWindow,
      conversation: vi.fn(async () => ({
        version: 3 as const,
        threadId: ids.thread,
        turns: [conversationTurn("70000000-0000-4000-8000-000000000041", "p-1")],
        nextCursor: 1,
        hasMore: false,
      })),
      operationContents: vi.fn(async (request: CodeEvidenceBatchRequest) => ({
        threadId: request.threadId,
        items: request.items.map((item) => ({ ...item, text: "older host" })),
      })) as never,
    });
    const { result, unmount } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );

    await waitFor(() => expect(result.current.conversation).toHaveLength(2));
    expect(conversationWindow).toHaveBeenCalledOnce();
    expect(client.conversation).toHaveBeenCalled();
    expect(result.current.earlierConversation).toBeUndefined();
    unmount();
  });
});

/**
 * A host holding whole threads in memory that answers the window read the way
 * the real one does: newest pages, `before` and `through` anchors, and the
 * usage of every turn older than the page.
 */
function windowedHost(
  threads: Record<
    string,
    {
      readonly turns: Array<CheckoutConversationPage["turns"][number]>;
      readonly forkedFrom?: {
        readonly threadId: ThreadId;
        readonly throughOperationId: string;
      };
    }
  >,
) {
  const conversationWindow = vi.fn(
    async (threadId: ThreadId, request: CheckoutConversationWindowRequest) => {
      const stored = threads[String(threadId)];
      if (stored === undefined) throw new Error("unknown thread");
      const all = stored.turns;
      const anchor = request.before ?? request.through;
      let end = all.length;
      if (anchor !== undefined) {
        const at = all.findIndex((turn) => String(turn.operationId) === String(anchor));
        if (at === -1) {
          throw new CheckoutThreadClientFailure({ category: "stale", message: "Gone." }, 409);
        }
        end = request.before !== undefined ? at : at + 1;
      }
      const start = Math.max(0, end - request.limit);
      const earlier = foldCheckoutTurnUsage(
        undefined,
        all.slice(0, start).flatMap((turn) => (turn.usage === undefined ? [] : [turn.usage])),
      );
      return {
        version: 1 as const,
        threadId,
        turns: all.slice(start, end),
        hasEarlier: start > 0,
        hasLater: end < all.length,
        ...(earlier === undefined ? {} : { earlierUsage: earlier }),
      };
    },
  );
  const client = {
    conversationWindow,
    thread: vi.fn(async (threadId: ThreadId) => {
      const stored = threads[String(threadId)];
      return {
        ...view(1),
        thread: {
          ...view(1).thread,
          id: threadId,
          ...(stored?.forkedFrom === undefined ? {} : { forkedFrom: stored.forkedFrom }),
        },
      };
    }),
    operationContents: vi.fn(async (request: CodeEvidenceBatchRequest) => ({
      threadId: request.threadId,
      items: request.items.map((item) => ({
        ...item,
        text: evidenceText(String(item.contentId)),
      })),
    })),
  } as unknown as Partial<CheckoutThreadClient> &
    Required<Pick<CheckoutThreadClient, "conversationWindow" | "thread">>;
  return { client, threads };
}

/** `count` completed turns of one thread, each with a reply and its own usage figure. */
function turnsOf(label: string, count: number): Array<CheckoutConversationPage["turns"][number]> {
  const prefix = { own: "71", fork: "72", source: "73" }[label] ?? "79";
  return Array.from({ length: count }, (_, index) => {
    const id = (kind: string) =>
      `${prefix}000000-0000-4000-8${kind}00-${index.toString().padStart(12, "0")}`;
    return {
      ...conversationTurn(id("0"), id("1")),
      assistant: [{ contentId: id("2") as never, digest: "b".repeat(64) as never, byteLength: 9 }],
      usage: {
        inputTokens: 100 + index,
        outputTokens: 10 + index,
        contextTokens: 1_000 + index,
      },
    };
  });
}

/** The text behind a `turnsOf` evidence id: whose turn, prompt or reply, and which. */
function evidenceText(contentId: string): string {
  const prefix = contentId.slice(0, 2);
  const label = prefix === "71" ? "own" : prefix === "72" ? "fork" : "source";
  const part = contentId.charAt(20) === "1" ? "prompt" : "reply";
  return `${label} ${part} ${String(Number(contentId.slice(-12)))}`;
}

function fakeClient(overrides: Partial<CheckoutThreadClient> = {}): CheckoutThreadClient {
  const bootstrapFn = overrides.bootstrap ?? vi.fn(async () => bootstrap());
  return {
    searchTranscript: vi.fn(),
    bootstrap: bootstrapFn,
    navigation: vi.fn(async () => {
      const next = await bootstrapFn();
      return {
        threads: next.threads,
        activity: next.activity ?? [],
        runtime: next.runtime ?? [],
        ...(next.pullRequestLinkSupported === true && { pullRequestLinkSupported: true as const }),
      };
    }),
    queryBoard: vi.fn(),
    queryProjectPullRequests: vi.fn(),
    refreshProjectPullRequests: vi.fn(),
    queryProjectPullRequestDetail: vi.fn(),
    refreshProjectPullRequestDetail: vi.fn(),
    conversation: vi.fn(async () => ({
      version: 3 as const,
      threadId: ids.thread,
      turns: [],
      nextCursor: 0,
      hasMore: false,
    })),
    content: vi.fn(),
    operationContent: vi.fn(),
    putAttachment: vi.fn(),
    discardAttachment: vi.fn(),
    attachment: vi.fn(),
    execute: vi.fn(
      async (command: CheckoutThreadCommand) => command as unknown as CheckoutThreadCommandResult,
    ),
    executeOperation: vi.fn(),
    inspectTerminal: vi.fn(),
    putEvidence: vi.fn(async () => ({
      contentId: "60000000-0000-4000-8000-000000000001" as never,
      digest: "a".repeat(64),
      byteLength: 4,
    })),
    save: vi.fn(),
    openFile: vi.fn(),
    subscribe: vi.fn((_threadId, _cursor, signal) => idleStream(signal)),
    subscribeOperation: vi.fn(),
    thread: vi.fn(async () => view(1)),
    readFollowUp: vi.fn(async (threadId) => ({ threadId, followUpVersion: 0 }) as never),
    executeFollowUp: vi.fn(
      async () =>
        ({
          kind: "follow-up-updated",
          followUp: openFollowUp(),
        }) as never,
    ),
    ...overrides,
  };
}

function followUpView(open: boolean): unknown {
  return {
    threadId: ids.thread,
    followUpVersion: open ? 2 : 0,
    ...(open ? { followUp: openFollowUp() } : {}),
  };
}

function openFollowUp() {
  return {
    threadId: ids.thread,
    state: "open" as const,
    origin: "automatic" as const,
    reason: "Approval requested",
    triggerSequence: 5,
    acknowledgedThroughSequence: 0,
    createdAt: now,
  };
}

function bootstrap(version = 1, activitySequence = 0): CheckoutThreadBootstrap {
  return {
    checkouts: [checkout()],
    settings: {
      defaultExecutionPolicy: "approval-gated",
      defaultPermissionPersistence: "current-session",
      requireGitRepository: true,
      defaultDiffLayout: "unified",
      updatedAt: now as never,
      version: 1 as never,
    },
    threads: [thread(version)],
    activity:
      activitySequence === 0
        ? []
        : [{ threadId: ids.thread as never, lastSequence: activitySequence as never }],
    runtime: [],
  };
}

function view(sequence: number): CheckoutThreadView {
  return { checkout: checkout(), lastSequence: sequence as never, thread: thread(sequence) };
}

function checkout(): CheckoutThreadView["checkout"] {
  return {
    id: ids.checkout as never,
    repositoryId: repositoryId as never,
    kind: "existing-worktree",
    availability: "available",
    head: { kind: "branch", name: "development" as never, oid: "a".repeat(40) as never },
    observedAt: now as never,
  };
}

function thread(version: number): CheckoutThreadView["thread"] {
  return {
    id: ids.thread,
    projectId: ids.project as never,
    bindingRevisionId: ids.bindingRevision as never,
    repositoryId: repositoryId as never,
    checkoutId: ids.checkout as never,
    title: "Controller foundation",
    lifecycle: "active",
    providerInstanceId: ids.provider as never,
    modelId: "model-a" as never,
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    deliveryTarget: {
      branchIntent: "feature/controller",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "development",
      outcomeKind: "opened-pr",
      confirmedAt: now as never,
    },
    version: version as never,
    createdAt: now as never,
    updatedAt: now as never,
  };
}

function conversationTurn(
  operationId: string,
  promptId: string,
): CheckoutConversationPage["turns"][number] {
  return {
    operationId: operationId as never,
    providerInstanceId: ids.provider as never,
    modelId: "model-a" as never,
    sessionId: "80000000-0000-4000-8000-000000000030" as never,
    prompt: {
      contentId: promptId as never,
      digest: "a".repeat(64) as never,
      byteLength: 18,
    },
    assistant: [],
    status: "completed",
    startedAt: now as never,
    updatedAt: now as never,
  };
}

async function* idleStream(signal: AbortSignal) {
  await new Promise<void>((resolve) =>
    signal.addEventListener("abort", () => resolve(), { once: true }),
  );
  yield* [];
}

async function* gapStream(gap: Promise<void>) {
  await gap;
  yield* [];
  throw new CheckoutThreadClientSnapshotRequiredError(ids.thread, 1, 3);
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function memoryDraftStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe("useCheckoutThreadController moveThread choices", () => {
  const busyRuntime = (turnStartedAt = "2026-07-21T12:00:00.000Z") =>
    [{ threadId: ids.thread, executing: true, turnStartedAt }] as never;
  const idleRuntime = () => [{ threadId: ids.thread, executing: false }] as never;
  const sentCommands = (client: CheckoutThreadClient) =>
    vi.mocked(client.execute).mock.calls.map(([command]) => (command as { kind: string }).kind);
  const sentOperations = (client: CheckoutThreadClient) =>
    vi
      .mocked(client.executeOperation)
      .mock.calls.map(([operation]) => (operation as { kind: string }).kind);

  it("queues the move for after the running turn and dispatches it once the turn settles", async () => {
    const nav = { value: { ...bootstrap(), runtime: busyRuntime() } };
    const client = fakeClient({ bootstrap: vi.fn(async () => nav.value) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    const outcome = await result.current.moveThread(ids.thread, ids.project, {
      when: "after-turn",
    });
    expect(outcome.status).toBe("deferred");
    expect(sentCommands(client)).not.toContain(THREAD_COMMAND.checkout.move);

    let settled: unknown;
    void (outcome as { settled: Promise<unknown> }).settled.then((answer) => {
      settled = answer;
    });
    nav.value = { ...bootstrap(), runtime: idleRuntime() };
    await act(async () => {
      await result.current.refreshNavigation();
    });

    await waitFor(() => expect(settled).toEqual({ status: "ok" }));
    expect(
      sentCommands(client).filter((kind) => kind === THREAD_COMMAND.checkout.move),
    ).toHaveLength(1);
  });

  it("drops the queued move on Cancel and refuses it when a different turn took over", async () => {
    const nav = { value: { ...bootstrap(), runtime: busyRuntime() } };
    const client = fakeClient({ bootstrap: vi.fn(async () => nav.value) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    const cancelledMove = await result.current.moveThread(ids.thread, ids.project, {
      when: "after-turn",
    });
    expect(cancelledMove.status).toBe("deferred");
    (cancelledMove as { cancel: () => void }).cancel();
    await expect((cancelledMove as { settled: Promise<unknown> }).settled).resolves.toEqual({
      status: "cancelled",
    });

    nav.value = { ...bootstrap(), runtime: idleRuntime() };
    await act(async () => {
      await result.current.refreshNavigation();
    });
    expect(sentCommands(client)).not.toContain(THREAD_COMMAND.checkout.move);

    nav.value = { ...bootstrap(), runtime: busyRuntime() };
    await act(async () => {
      await result.current.refreshNavigation();
    });
    const moved = await result.current.moveThread(ids.thread, ids.project, {
      when: "after-turn",
    });
    expect(moved.status).toBe("deferred");
    nav.value = {
      ...bootstrap(),
      runtime: busyRuntime("2026-07-21T13:00:00.000Z"),
    };
    await act(async () => {
      await result.current.refreshNavigation();
    });
    await expect((moved as { settled: Promise<unknown> }).settled).resolves.toEqual({
      status: "refused",
      message: "The thread started another turn; move it when it is idle.",
    });
    expect(sentCommands(client)).not.toContain(THREAD_COMMAND.checkout.move);
  });

  it("refuses to stop a turn this window did not start, and sends nothing", async () => {
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), runtime: busyRuntime() })),
      executeOperation: vi.fn(async () => undefined as never),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    const outcome = await result.current.moveThread(ids.thread, ids.project, {
      when: "stop-now",
    });
    expect(outcome).toEqual({
      status: "refused",
      message:
        "The running turn cannot be identified from this window; move the thread after it finishes instead.",
    });
    expect(sentOperations(client)).not.toContain("cancel-provider-turn");
    expect(sentCommands(client)).not.toContain(THREAD_COMMAND.checkout.move);
  });

  it("stops only the turn it started, then moves once that turn settles", async () => {
    const nav = { value: { ...bootstrap(), runtime: busyRuntime() } };
    const interrupted = deferred<void>();
    async function* frames() {
      yield {
        threadId: ids.thread,
        operationId: "70000000-0000-4000-8000-000000000043",
        cursor: 1,
        occurredAt: now,
        event: {
          kind: "operation-result",
          result: {
            kind: "provider-turn-state",
            operationId: "70000000-0000-4000-8000-000000000043",
            state: "running",
          },
        },
      };
      await interrupted.promise;
      yield {
        threadId: ids.thread,
        operationId: "70000000-0000-4000-8000-000000000043",
        cursor: 2,
        occurredAt: now,
        event: { kind: "operation-state", state: "interrupted" },
      };
    }
    const executeOperation = vi.fn(async (command: CodeOperationCommand) => ({
      kind: "provider-turn-state" as const,
      operationId: command.operationId,
      state:
        command.kind === "cancel-provider-turn" ? ("interrupted" as const) : ("running" as const),
    }));
    const client = fakeClient({
      bootstrap: vi.fn(async () => nav.value),
      executeOperation: executeOperation as never,
      subscribeOperation: vi.fn(() => frames()) as never,
    });
    const { result } = renderHook(() =>
      useCheckoutThreadController({ activeThreadId: ids.thread, client, reconnectDelayMs: 60_000 }),
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));

    let running: Promise<boolean> | undefined;
    await act(async () => {
      running = result.current.sendFollowUp("stop this turn");
    });
    await waitFor(() => expect(result.current.turnStatus).toBe("running"));
    const startedTurn = () =>
      executeOperation.mock.calls.find(([command]) => command.kind === "start-provider-turn")?.[0]
        .operationId;

    const outcome = await result.current.moveThread(ids.thread, ids.project, {
      when: "stop-now",
    });
    // The stop names the exact turn this window started, and the move waits
    // for that turn to settle instead of racing its drain.
    expect(outcome.status).toBe("deferred");
    expect(executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "cancel-provider-turn",
        threadId: ids.thread,
        checkoutId: ids.checkout,
        turnOperationId: startedTurn(),
      }),
    );
    expect(sentCommands(client)).not.toContain(THREAD_COMMAND.checkout.move);

    interrupted.resolve();
    await act(async () => {
      await running;
    });
    nav.value = { ...bootstrap(), runtime: idleRuntime() };
    await act(async () => {
      await result.current.refreshNavigation();
    });
    await expect((outcome as { settled: Promise<unknown> }).settled).resolves.toEqual({
      status: "ok",
    });
    expect(
      sentCommands(client).filter((kind) => kind === THREAD_COMMAND.checkout.move),
    ).toHaveLength(1);
  });

  it("answers a queued move as cancelled when a newer queued move replaces it", async () => {
    const nav = { value: { ...bootstrap(), runtime: busyRuntime() } };
    const client = fakeClient({ bootstrap: vi.fn(async () => nav.value) });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    const first = await result.current.moveThread(ids.thread, ids.project, {
      when: "after-turn",
    });
    const second = await result.current.moveThread(ids.thread, ids.project, {
      when: "after-turn",
    });
    expect(first.status).toBe("deferred");
    expect(second.status).toBe("deferred");
    await expect((first as { settled: Promise<unknown> }).settled).resolves.toEqual({
      status: "cancelled",
    });

    nav.value = { ...bootstrap(), runtime: idleRuntime() };
    await act(async () => {
      await result.current.refreshNavigation();
    });
    await expect((second as { settled: Promise<unknown> }).settled).resolves.toEqual({
      status: "ok",
    });
    expect(
      sentCommands(client).filter((kind) => kind === THREAD_COMMAND.checkout.move),
    ).toHaveLength(1);
  });

  it("moves an idle thread immediately", async () => {
    const client = fakeClient();
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.bootstrap).toBeDefined());

    const outcome = await result.current.moveThread(ids.thread, ids.project);
    expect(outcome.status).toBe("ok");
    expect(sentCommands(client)).toContain(THREAD_COMMAND.checkout.move);
  });

  it("carries the updated thread version into a sequential done-when save right after saving coordinator bounds", async () => {
    const initial = { ...thread(1), coordinator: true as const };
    let currentVersion = 1;
    const seen: Array<{ readonly kind: string; readonly expectedVersion?: number }> = [];
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({ ...bootstrap(), threads: [initial] })),
      execute: vi.fn(async (command: CheckoutThreadCommand) => {
        if (
          command.kind === THREAD_COMMAND.checkout.setCoordinatorBounds ||
          command.kind === THREAD_COMMAND.checkout.setCoordinatorDoneWhen
        ) {
          seen.push({ kind: command.kind, expectedVersion: command.expectedVersion });
          expect(command.expectedVersion).toBe(currentVersion);
          currentVersion += 1;
          return {
            kind: "thread-updated",
            thread: { ...initial, version: currentVersion },
          } as CheckoutThreadCommandResult;
        }
        throw new Error(`Unexpected command ${command.kind}`);
      }),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    // Invoke both saves sequentially in one async block without awaiting a React render in between.
    await act(async () => {
      const boundsOutcome = await result.current.setThreadCoordinatorBounds(ids.thread, {
        rounds: 4,
      });
      expect(boundsOutcome).toEqual({ status: "ok" });
      const doneWhenOutcome = await result.current.setThreadCoordinatorDoneWhen(ids.thread, {
        items: [
          {
            kind: "pull-request-merged",
            repositoryOwner: "Ogard-Labs",
            repositoryName: "octant",
            number: 42,
          },
        ],
      });
      expect(doneWhenOutcome).toEqual({ status: "ok" });
    });

    expect(seen).toEqual([
      { kind: THREAD_COMMAND.checkout.setCoordinatorBounds, expectedVersion: 1 },
      { kind: THREAD_COMMAND.checkout.setCoordinatorDoneWhen, expectedVersion: 2 },
    ]);
  });

  it("restores the cleared draft when dispatch is aborted while putEvidence is pending", async () => {
    let rejectEvidence: ((reason: unknown) => void) | undefined;
    const putEvidence = vi.fn(
      () =>
        new Promise((_resolve, reject) => {
          rejectEvidence = reject;
        }),
    );
    const executeOperation = vi.fn();
    const client = fakeClient({
      putEvidence: putEvidence as never,
      executeOperation: executeOperation as never,
    });
    const { result, rerender } = renderHook(
      ({ activeThreadId }: { activeThreadId: ThreadId | undefined }) =>
        useCheckoutThreadController({
          ...(activeThreadId === undefined ? {} : { activeThreadId }),
          client,
        }),
      { initialProps: { activeThreadId: ids.thread as ThreadId | undefined } },
    );
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    act(() => result.current.setPendingDraft("keep my draft"));
    expect(result.current.pendingDraft).toBe("keep my draft");

    let sendPromise: Promise<boolean> | undefined;
    act(() => {
      sendPromise = result.current.sendFollowUp("keep my draft");
    });
    expect(result.current.pendingDraft).toBe("");
    await waitFor(() => expect(putEvidence).toHaveBeenCalledOnce());

    rerender({ activeThreadId: undefined });
    await act(async () => {
      rejectEvidence?.(new DOMException("Aborted", "AbortError"));
      expect(await sendPromise).toBe(false);
    });
    expect(executeOperation).not.toHaveBeenCalled();

    rerender({ activeThreadId: ids.thread });
    await waitFor(() => expect(result.current.activeView?.thread.id).toBe(ids.thread));
    expect(result.current.pendingDraft).toBe("keep my draft");
  });

  it("names the other Projects on a coordinator's record, and nothing for one Project", async () => {
    const awayId = "00000000-0000-4000-8000-0000000009a1";
    const homeId = decodeThreadId("00000000-0000-4000-8000-000000000905");
    const scope = (projects: ReadonlyArray<unknown>) => ({ projects }) as never;
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({
        ...bootstrap(),
        threads: [
          {
            ...thread(1),
            coordinator: true as const,
            coordinatorScope: scope([
              { projectId: awayId, entryId: awayId, addedAt: "2026-12-29T08:00:00.000Z" },
            ]),
          },
          { ...thread(1), id: homeId, coordinator: true as const, coordinatorScope: scope([]) },
        ],
      })),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation.map((row) => row.coordinatorScopeProjectIds)).toEqual([
      [awayId],
      undefined,
    ]);
  });

  it("marks the threads that stopped coordinating and left proposals", async () => {
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({
        ...bootstrap(),
        threads: [thread(1)],
        leftProposalThreadIds: [thread(1).id],
      })),
    });
    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.navigation.map((row) => row.leftProposals)).toEqual([true]);
  });

  it("preserves explicit cross-mode coordinatorMode and defaults same-mode Code workers to code", async () => {
    const ownerId = decodeThreadId("00000000-0000-4000-8000-000000000901");
    const crossModeWorkerId = decodeThreadId("00000000-0000-4000-8000-000000000902");
    const sameModeWorkerId = decodeThreadId("00000000-0000-4000-8000-000000000903");
    const client = fakeClient({
      bootstrap: vi.fn(async () => ({
        ...bootstrap(),
        threads: [
          {
            ...thread(1),
            id: crossModeWorkerId,
            title: "Work-owned Code worker",
            coordinatorThreadId: ownerId,
            coordinatorMode: "work" as const,
          },
          {
            ...thread(1),
            id: sameModeWorkerId,
            title: "Code-owned Code worker",
            coordinatorThreadId: ownerId,
          },
        ],
      })),
    });

    const { result } = renderHook(() => useCheckoutThreadController({ client }));
    await waitFor(() => expect(result.current.status).toBe("ready"));

    expect(
      result.current.navigation.find((row) => row.threadId === crossModeWorkerId),
    ).toMatchObject({
      coordinatorThreadId: ownerId,
      coordinatorMode: "work",
    });
    expect(
      result.current.navigation.find((row) => row.threadId === sameModeWorkerId),
    ).toMatchObject({
      coordinatorThreadId: ownerId,
      coordinatorMode: "code",
    });
  });
});

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}
