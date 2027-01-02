import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import * as firstSendStore from "./composer/firstSendStore";
import { useFirstSendDisk } from "./composer/firstSend.test-fixtures";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FolderlessThreadClientFailure } from "@octant/client-runtime/folderless-thread-client";
import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import { ProjectClientFailure, type ProjectClient } from "@octant/client-runtime/project-client";
import { FolderThreadClientFailure } from "@octant/client-runtime/folder-thread-client";
import { applyWorkspaceOperation } from "@octant/domain";
import {
  decodeCodeProjectPullRequestDetailView,
  decodeCodeProjectPullRequestView,
  decodeMentionableThreadId,
  decodeFolderSettingsUpdated,
  decodeThreadWithFolderGrant,
  decodeThreadId,
  type AggregateVersion,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import {
  decodeBindingRevisionId,
  decodeProjectId,
  type ProjectBootstrap,
  type ProjectCommand,
  type ProjectCommandResult,
  type ProjectId,
  type FolderProject,
} from "@octant/contracts/projects";
import type { ShellBootstrap } from "@octant/contracts/shell";
import { decodeWindowId, decodeWorkspaceTabId } from "@octant/contracts/shell";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { shownNotice } from "./composer/composerNotices.test-support";
import { troubleshootingAccount } from "./support/troubleshooting.test-fixtures";
import {
  backFromLaunchHome,
  bootstrap,
  folderlessShellBootstrap,
  createdFolderlessThreadId,
  chats,
  client,
  checkoutDraftShellBootstrap,
  checkoutShellBootstrap,
  checkoutThreadId,
  codes,
  codesRecordingCreates,
  contextClient,
  credentialHostOperations,
  hostClient,
  otherProjectId,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  projectsWithArchivedCodeProject,
  providers,
  providersWithToolModel,
  windowId,
  folderDraftShellBootstrap,
  folderProjectId,
  folderProjects,
  workShellBootstrap,
  folderThreadId,
} from "./App.test-fixtures";
import {
  composerStashRecoveryKey,
  emptyComposerStashDraft,
  hasComposerStashContent,
  type ComposerStashDraft,
  type ComposerStashLocation,
} from "./composer/composerStashDraft";
import * as stashStorage from "./composer/composerStashStore";
import { composerThreadDrafts } from "./composer/composerThreadDraftStore";
import { chooseFromPlus } from "./composer/plusMenuTestSupport";
import { stageStorageFile } from "./storage/storageDraft";
import type { StorageRequest } from "./storage/storageHost";
import type { OctantHostBridge } from "./shell/hostBridge";
import type { ComposerDraftRecovery, SavedComposerDraft } from "./composer/composerStashStore";
import { writeThreadArrangement } from "./shell/activityViewModel";

/**
 * The stash's IndexedDB as one in-memory copy that outlives a render, so
 * closing a window and opening another reads what the first one kept, as a
 * restart does. A window holds its records while it is open; once it closes,
 * listing the saved drafts takes them in, as the browser's released lock lets
 * the real store do.
 */
const disk = {
  saved: new Map<string, SavedComposerDraft>(),
  recovered: new Map<string, ComposerDraftRecovery>(),
  openWindows: new Set<string>(),
  listeners: new Set<() => void>(),
  holdNextKeep: undefined as
    | {
        readonly onCommitted: () => void;
        readonly gate: Promise<void>;
      }
    | undefined,
};

// A send clears the pane, welcome and new-thread records concurrently.
// Parallel lazy imports could bypass a module mock and try to open IndexedDB
// in jsdom, leaving the sent text in the test store. Spy on the exports
// shared by the sidebar, composer and all three cleanup calls.
useFirstSendDisk(createdFolderlessThreadId, folderThreadId, disk.recovered, disk.saved);
beforeAll(() => {
  const changed = <Value,>(value: Value): Value => {
    for (const listener of disk.listeners) listener();
    return value;
  };
  const recovery = (
    location: ComposerStashLocation,
    beforeText: string,
    draft: ComposerStashDraft,
  ): ComposerDraftRecovery => ({
    location,
    revision: globalThis.crypto.randomUUID(),
    updatedAt: Date.now(),
    beforeText,
    draft,
  });
  const save = (source: ComposerStashLocation, draft: ComposerStashDraft) => {
    const entry: SavedComposerDraft = {
      id: globalThis.crypto.randomUUID(),
      source,
      savedAt: Date.now(),
      draft,
    };
    disk.saved.set(entry.id, entry);
    return entry;
  };
  type Move = {
    readonly location: ComposerStashLocation;
    readonly expectedRevision: string | undefined;
    readonly beforeText: string;
    readonly stillCurrent: () => boolean;
  };
  const store = {
    list: async (host: string) => {
      for (const [key, record] of disk.recovered) {
        const { location } = record;
        if (
          location.host !== host ||
          location.threadId !== null ||
          location.windowId === undefined ||
          disk.openWindows.has(location.windowId) ||
          !hasComposerStashContent(record.draft)
        ) {
          continue;
        }
        save(location, record.draft);
        disk.recovered.delete(key);
      }
      return [...disk.saved.values()]
        .filter((entry) => entry.source.host === host)
        .sort((left, right) => right.savedAt - left.savedAt);
    },
    readRecovery: async (location: ComposerStashLocation) =>
      disk.recovered.get(composerStashRecoveryKey(location)),
    stash: async (move: Move, draft: ComposerStashDraft) => {
      const key = composerStashRecoveryKey(move.location);
      if (disk.recovered.get(key)?.revision !== move.expectedRevision || !move.stillCurrent()) {
        return undefined;
      }
      const entry = save(move.location, draft);
      const cleared = recovery(move.location, move.beforeText, emptyComposerStashDraft());
      disk.recovered.set(key, cleared);
      return changed({ ...cleared, savedDraftId: entry.id });
    },
    restore: async (id: string, move: Move, draft: ComposerStashDraft) => {
      const key = composerStashRecoveryKey(move.location);
      if (
        disk.saved.get(id)?.source.host !== move.location.host ||
        disk.recovered.get(key)?.revision !== move.expectedRevision ||
        !move.stillCurrent()
      ) {
        return undefined;
      }
      const restored = recovery(move.location, move.beforeText, draft);
      disk.recovered.set(key, restored);
      disk.saved.delete(id);
      return changed(restored);
    },
    revise: async (
      previous: ComposerDraftRecovery,
      draft: ComposerStashDraft,
      beforeText: string,
      location = previous.location,
    ) => {
      const key = composerStashRecoveryKey(previous.location);
      if (disk.recovered.get(key)?.revision !== previous.revision) return undefined;
      const revised = recovery(location, beforeText, draft);
      disk.recovered.set(key, revised);
      return revised;
    },
    retire: async (previous: ComposerDraftRecovery) => {
      const key = composerStashRecoveryKey(previous.location);
      if (disk.recovered.get(key)?.revision !== previous.revision) return false;
      disk.recovered.delete(key);
      return true;
    },
    discardNewTaskRecovery: async (composerId: string, windowId?: string) => {
      for (const [key, { location }] of disk.recovered) {
        if (
          location.threadId === null &&
          location.composerId === composerId &&
          location.windowId === windowId
        ) {
          disk.recovered.delete(key);
        }
      }
    },
    discard: async (id: string, host: string) => {
      if (disk.saved.get(id)?.source.host === host) disk.saved.delete(id);
      changed(undefined);
    },
    keep: async (
      location: ComposerStashLocation,
      draft: ComposerStashDraft,
      stillCurrent?: () => boolean,
    ) => {
      if (stillCurrent !== undefined && !stillCurrent()) return undefined;
      const entry = save(location, draft);
      disk.recovered.delete(composerStashRecoveryKey(location));
      const hold = disk.holdNextKeep;
      if (hold !== undefined) {
        disk.holdNextKeep = undefined;
        hold.onCommitted();
        await hold.gate;
      }
      return changed(entry);
    },
    track: async (location: ComposerStashLocation, draft: ComposerStashDraft) => {
      const key = composerStashRecoveryKey(location);
      const existing = disk.recovered.get(key);
      if (existing !== undefined) return existing;
      const tracked = recovery(location, "", draft);
      disk.recovered.set(key, tracked);
      return tracked;
    },
    removePurgedThreads: async () => undefined,
  };
  vi.spyOn(stashStorage, "createComposerStashStore").mockReturnValue(store);
  vi.spyOn(stashStorage, "notifyDraftChange").mockImplementation(() => changed(undefined));
  vi.spyOn(stashStorage, "subscribeSavedComposerDrafts").mockImplementation((listener) => {
    disk.listeners.add(listener);
    return () => {
      disk.listeners.delete(listener);
    };
  });
  vi.spyOn(stashStorage, "removePurgedComposerDrafts").mockResolvedValue(undefined);
  vi.spyOn(stashStorage, "reconcileComposerStashPurges").mockResolvedValue(undefined);
  vi.spyOn(stashStorage, "connectComposerStashWindow").mockImplementation((id, _client, signal) => {
    disk.openWindows.add(id);
    signal.addEventListener("abort", () => disk.openWindows.delete(id), { once: true });
  });
  vi.spyOn(stashStorage, "discardComposerNewTaskRecovery").mockImplementation(
    store.discardNewTaskRecovery,
  );
  return () => vi.restoreAllMocks();
});

beforeEach(() => {
  vi.stubGlobal("indexedDB", {});
});

afterEach(() => {
  cleanup();
  disk.saved.clear();
  disk.recovered.clear();
  disk.openWindows.clear();
  disk.holdNextKeep = undefined;
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

/** Code with nothing open: its start screen, where New thread lists the one checkout Project. */
function codeHomeShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "code" }),
  };
}

/** An unfiled folderless draft restored from a previous window. */
function folderlessDraftShellBootstrap(): ShellBootstrap {
  const value = folderlessShellBootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, {
      kind: "open-surface",
      mode: "chat",
      paneId: value.workspace.activePaneIds.chat,
      surface: {
        kind: "draft-thread",
        id: decodeWorkspaceTabId("00000000-0000-4000-8000-000000000810"),
        mode: "chat",
        title: "New thread",
      },
    }),
  };
}

const planningProjectId = decodeProjectId("00000000-0000-4000-8000-000000000808");
const siteProjectId = decodeProjectId("00000000-0000-4000-8000-000000000809");

/** Two memory Projects, Planning and Site, each a row in the sidebar. */
function twoMemoryProjects(): ProjectBootstrap {
  const memoryProject = (id: typeof siteProjectId, name: string, rank: string) =>
    ({
      id,
      type: "chat",
      name,
      lifecycle: "active",
      pinned: true,
      rank,
      version: 1,
      createdAt: "2026-07-20T08:00:00.000Z",
      updatedAt: "2026-07-20T08:00:00.000Z",
    }) as ProjectBootstrap["active"][number];
  return {
    active: [
      memoryProject(planningProjectId, "Planning", "0/1"),
      memoryProject(siteProjectId, "Site", "0/2"),
    ],
    archived: [],
    availability: [],
    memory: [],
  };
}

function composeButton(name: string): HTMLElement {
  const button = screen
    .getAllByRole("button", { name })
    .find((candidate) => candidate.classList.contains("sidebar__new-thread"));
  if (button === undefined) throw new Error(`No header compose button named ${name}`);
  return button;
}

/**
 * Presses the sidebar's compose button and waits for what the press loads. The
 * press starts the draft composer's dynamic imports, which took 330-400ms here
 * even warm. The first test to open a draft then looked for the composer while
 * they were still loading, and on a cold transform cache or under load it
 * failed: "Unable to find role="textbox" and name "First message"", once in
 * thirteen runs with OCTANT_TEST_ASYNC_STRESS=1.
 */
async function pressCompose(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await waitFor(() => composeButton(name)));
  await act(() => vi.dynamicImportSettled());
}

function draftsSection(): HTMLElement | null {
  return screen.queryByRole("region", { name: "Saved drafts" });
}

async function restoreToSavedDrafts(
  user: ReturnType<typeof userEvent.setup>,
  mode: ThreadRoute,
  text: string,
) {
  const restore = await screen.findByRole("button", { name: "Restore draft" });
  expect(disk.saved.size).toBe(0);
  await user.click(restore);
  await waitFor(() =>
    expect([...disk.saved.values()]).toMatchObject([
      { source: { mode, threadId: null }, draft: { text } },
    ]),
  );
  expect([...disk.recovered.values()].some((record) => record.firstSend)).toBe(false);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Restore draft" })).toBeNull());
}

/** Every argument any client was handed, as one string the typed words must not be in. */
function everythingSent(clients: ReadonlyArray<object>): string {
  return JSON.stringify(
    clients.flatMap((value) =>
      Object.values(value).flatMap((member) =>
        vi.isMockFunction(member) ? member.mock.calls : [],
      ),
    ),
  );
}

describe("New thread's drafts", () => {
  it("saves from the welcome composer and finds a draft by words beyond the preview without sending", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    const welcome = within(await screen.findByRole("region", { name: "Thread welcome" }));
    const prompt = welcome.getByRole("textbox", { name: "First message" });
    const text = "Plan the launch. ".repeat(9) + "Book Oslo";
    await user.click(prompt);
    await user.paste(text);
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(prompt).toHaveValue(""));
    await user.type(prompt, "Another plan");
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(prompt).toHaveValue(""));
    await chooseFromPlus(user, "Saved drafts");
    const list = within(await screen.findByRole("dialog", { name: "Saved drafts" }));
    const search = list.getByRole("searchbox", { name: "Search drafts" });
    await user.type(search, "OSLO");
    expect(list.getByRole("button", { name: /^Restore .*Book Oslo/ })).toBeVisible();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(prompt).toHaveValue(text));
    expect([...disk.saved.values()].map((entry) => entry.draft.text)).toEqual(["Another plan"]);
    // The box itself has no drafts button: the plus menu holds both.
    expect(welcome.queryByRole("button", { name: /^Saved? drafts?$/ })).toBeNull();
    await chooseFromPlus(user, "Saved drafts");
    const picker = within(await screen.findByRole("dialog", { name: "Saved drafts" }));
    await user.click(picker.getByRole("button", { name: /Delete saved draft .*Another plan/ }));
    const confirm = await screen.findByRole("dialog", { name: "Delete this saved draft?" });
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    await user.click(await picker.findByRole("button", { name: /^Add to draft .*Another plan/ }));
    await waitFor(() => expect(prompt).toHaveValue(text + "\n\nAnother plan"));
    expect(disk.saved.size).toBe(0);
    expect(everythingSent([folderlessApi])).not.toContain("Book Oslo");
  });

  it("distinguishes identical drafts by Project and moves between compatible drafts by keyboard", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const savedAt = Date.now();
    for (const id of [planningProjectId, "missing-project", siteProjectId]) {
      disk.saved.set(id, {
        id,
        source: { host: "local", mode: "chat", projectId: id, composerId: "draft", threadId: null },
        draft: {
          text: "Review launch",
          caret: 13,
          files: id === "missing-project" ? [new File(["notes"], "brief.md")] : [],
          context: id === "missing-project" ? [{ kind: "file", value: "notes.md" }] : [],
        },
        savedAt,
      });
    }
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoMemoryProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await act(() => vi.dynamicImportSettled());
    await chooseFromPlus(user, "Saved drafts");
    const dialog = await screen.findByRole("dialog", { name: "Saved drafts" });
    const list = within(dialog);
    const search = list.getByRole("searchbox", { name: "Search drafts" });
    const first = list.getByRole("button", { name: /^Restore .*Review launch.*Planning/ });
    const last = list.getByRole("button", { name: /^Restore .*Review launch.*Site/ });
    expect(first).toHaveTextContent("Planning");
    expect(last).toHaveTextContent("Site");
    expect(
      list.getByRole("button", { name: "Restore “Review launch”" }),
    ).toHaveAccessibleDescription(/1 file.*file mention/i);
    expect(dialog).not.toHaveTextContent("missing-project");
    expect(dialog).toHaveAccessibleDescription(/composer in Planning without sending/);
    // The search waits to be chosen, so the dialog opens on its list.
    expect(search).not.toHaveFocus();
    await user.click(search);
    await user.keyboard("{Enter}{ArrowDown}");
    expect(first).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(last).toHaveFocus();
    await user.tab();
    const remove = list.getByRole("button", { name: /^Delete saved draft .*Site/ });
    expect(remove).toHaveFocus();
    await user.keyboard("{Enter}");
    const removal = await screen.findByRole("dialog", { name: "Delete this saved draft?" });
    expect(removal).toHaveTextContent("Site");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(remove).toHaveFocus());
    await user.tab({ shift: true });
    await user.keyboard("{ArrowUp}");
    expect(first).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(search).toHaveFocus();
    await user.keyboard("missing-project{Enter}");
    expect(list.getByText(/^No saved drafts match\./)).toBeVisible();
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    await user.keyboard("brief.md{Enter}");
    expect(list.getByRole("button", { name: /^Restore .*brief.md/ })).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.keyboard("sITe");
    expect(list.getAllByRole("listitem")).toHaveLength(1);
    const filteredRemove = list.getByRole("button", { name: /^Delete saved draft .*Site/ });
    await user.keyboard("{ArrowDown}{Tab}{Enter}");
    expect(await screen.findByRole("dialog", { name: "Delete this saved draft?" })).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(filteredRemove).toHaveFocus());
    expect(search).toHaveValue("sITe");
    const results = list.getByRole("list");
    results.scrollTop = 165;
    await user.keyboard("{Escape}");
    expect(search).toHaveFocus();
    expect(search).toHaveValue("");
    expect(list.getAllByRole("listitem")).toHaveLength(3);
    expect(results.scrollTop).toBe(0);
    await user.keyboard("sITe");
    await user.keyboard("{ArrowDown}{Enter}");
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Review launch"),
    );
    expect([...disk.saved.keys()]).toEqual([planningProjectId, "missing-project"]);
  });

  it("keeps a draft and lists it until it is sent", async () => {
    const user = userEvent.setup();
    const shell = client(folderlessDraftShellBootstrap());
    const folderlessApi = chats();
    const first = render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shell}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the offsite",
    );
    // The open draft is listed while it holds words.
    expect(
      await within(await screen.findByRole("region", { name: "Saved drafts" })).findByRole(
        "button",
        {
          name: "Draft: Plan the offsite",
        },
      ),
    ).toBeVisible();

    // The window closes and another opens: the draft is still listed there.
    await waitFor(() => expect(disk.recovered.size).toBe(1));
    first.unmount();
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{
          serverUrl: "http://127.0.0.1:13773",
          windowId: decodeWindowId("00000000-0000-4000-8000-000000000602"),
        }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shell}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const kept = await within(
      await screen.findByRole("region", { name: "Saved drafts" }),
    ).findByRole("button", { name: "Draft: Plan the offsite" });
    await user.click(kept);
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(composer).toHaveValue("Plan the offsite"));

    // Sent, it is a thread, and no longer a draft.
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        vi
          .mocked(folderlessApi.execute)
          .mock.calls.some(([command]) => command.kind === THREAD_COMMAND.text.create),
      ).toBe(true),
    );
    await waitFor(() => expect(disk.recovered.size).toBe(0));
    await waitFor(() => expect(draftsSection()).toBeNull());
    expect(disk.saved.size).toBe(0);
  });

  it("keeps an interrupted Chat create in recovery without offering a second send", async () => {
    const user = userEvent.setup();
    const base = chats();
    const folderlessApi = {
      ...base,
      thread: vi.fn(async () => {
        throw new Error("Computer unavailable");
      }),
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === THREAD_COMMAND.text.create) {
          throw new FolderlessThreadClientFailure(
            { category: "unavailable", message: "Chat is busy." },
            503,
          );
        }
        return base.execute(command);
      }),
    };
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessDraftShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Plan the offsite");
    await waitFor(() => expect(disk.recovered.size).toBe(1));

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        folderlessApi.execute.mock.calls.some(
          ([command]) => command.kind === THREAD_COMMAND.text.create,
        ),
      ).toBe(true),
    );

    // A transport failure does not tell us whether a thread was made.
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
    expect([...disk.recovered.values()]).toMatchObject([
      { draft: { text: "Plan the offsite" }, firstSend: { phase: "creating" } },
    ]);
  });

  it("moves the words sent from New thread into recovery and leaves Chat's welcome alone", async () => {
    const user = userEvent.setup();
    const base = chats();
    const folderlessApi = {
      ...base,
      thread: vi.fn(async () => {
        throw new Error("Computer unavailable");
      }),
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === THREAD_COMMAND.text.create) {
          throw new FolderlessThreadClientFailure(
            { category: "unavailable", message: "Chat is busy." },
            503,
          );
        }
        return base.execute(command);
      }),
    };
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessDraftShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Words sent from New thread",
    );
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain(
        "Words sent from New thread",
      ),
    );
    // Closing the draft's pane keeps the draft; the window shows Chat's welcome.
    await user.keyboard("{Escape}");
    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(
      within(welcome).getByRole("textbox", { name: "First message" }),
      "Words for the welcome",
    );
    await pressCompose(user, "New thread");
    const page = within(await screen.findByRole("region", { name: "New thread" }));
    const prompt = await page.findByRole("textbox", { name: "First message" });
    expect(prompt).toHaveValue("Words sent from New thread");
    await user.click(prompt);
    await user.keyboard("{Enter}");

    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    await waitFor(() =>
      expect(page.getByRole("textbox", { name: "First message" })).toHaveValue(""),
    );
    expect(
      [...disk.recovered.values()].filter(
        ({ draft }) => draft.text === "Words sent from New thread",
      ),
    ).toMatchObject([{ firstSend: { mode: "chat", phase: "creating" } }]);
    await user.keyboard("{Escape}");
    expect(
      await within(await screen.findByRole("region", { name: "Thread welcome" })).findByRole(
        "textbox",
        { name: "First message" },
      ),
    ).toHaveValue("Words for the welcome");
  });

  it("shows and sends the access of the Project New thread names while the window has another open", async () => {
    const user = userEvent.setup();
    const codeApi = codesRecordingCreates();
    const directory = projectBootstrap();
    const [octant] = directory.active;
    if (octant === undefined) throw new Error("The fixture lists no Project.");
    const named = (id: string, name: string, access: "plan" | "full-access") => ({
      ...octant,
      id: decodeProjectId(id),
      name,
      pinned: false,
      defaultPermissionMode: access,
    });
    const active = [
      octant,
      named("00000000-0000-4000-8000-0000000008a1", "Open", "full-access"),
      named(String(otherProjectId), "Careful", "plan"),
    ] as ProjectBootstrap["active"];
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...directory, active, availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /^Octant/,
      }),
    );
    const page = within(await screen.findByRole("region", { name: "New thread" }));

    for (const [project, access] of [
      ["Octant", "Access: Ask first"],
      ["Open", "Access: Full access"],
      ["Careful", "Access: Plan"],
    ] as const) {
      await user.click(await page.findByRole("button", { name: /^Project: / }));
      await user.click(await screen.findByRole("option", { name: new RegExp(`^${project}`) }));
      await page.findByRole("button", { name: `Project: ${project}` });
      expect(await page.findByRole("button", { name: /^Access:/ })).toHaveAccessibleName(access);
    }

    await user.type(page.getByRole("textbox", { name: "First message" }), "Map the parser");
    await user.click(page.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(codeApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.checkout.create,
          thread: expect.objectContaining({ projectId: otherProjectId, executionPolicy: "plan" }),
        }),
      ),
    );
  });

  it("restores a checkout draft to Saved drafts after a managed branch collision without retrying", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const { checkout, thread } = await codeApi.thread(checkoutThreadId);
    const execute = vi.mocked(codeApi.execute).mockImplementation(async (command) => {
      switch (command.kind) {
        case "get-worktree-remote-facts":
          return { kind: "worktree-remote-facts-retrieved", projectId, facts: { remotes: [] } };
        case "list-code-worktree-refs":
          return { kind: "worktree-refs-listed", projectId, refs: [] };
        case "list-code-worktree-branch-names":
          return { kind: "worktree-branch-names-listed", projectId, names: [], truncated: false };
        case "prepare-code-project-checkout":
          return {
            kind: "checkout-prepared",
            bindingRevisionId: thread.bindingRevisionId,
            checkout,
          };
        case THREAD_COMMAND.checkout.createManaged:
          throw new CheckoutThreadClientFailure(
            { category: "conflict", message: "Branch name taken." },
            409,
          );
        default:
          throw new Error(`Unexpected command ${command.kind}`);
      }
    });
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: /^Where this thread works/ }));
    await user.click(await screen.findByRole("radio", { name: /New worktree/ }));
    await user.keyboard("{Escape}");
    const text = "Check the new branch";
    await user.type(screen.getByRole("textbox", { name: "First message" }), text);
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await restoreToSavedDrafts(user, "code", text);
    expect(
      execute.mock.calls.filter(
        ([command]) => command.kind === THREAD_COMMAND.checkout.createManaged,
      ),
    ).toHaveLength(1);
    expect(codeApi.putEvidence).not.toHaveBeenCalled();
    expect(codeApi.executeOperation).not.toHaveBeenCalled();
  });

  it("restores to Saved drafts when Chat cannot switch away from the default account", async () => {
    const user = userEvent.setup();
    const base = chats();
    const folderlessApi = {
      ...base,
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === THREAD_COMMAND.text.changeProvider)
          throw new FolderlessThreadClientFailure(
            { category: "invalid", message: "Account unavailable." },
            400,
          );
        return base.execute(command);
      }),
    };
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    const welcome = within(await screen.findByRole("region", { name: "Thread welcome" }));
    await user.click(welcome.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "GPT-5" }));
    const text = "Only for my selected account";
    await user.type(welcome.getByRole("textbox", { name: "First message" }), text);
    await user.click(welcome.getByRole("button", { name: "Create thread" }));
    expect(
      await screen.findByText(/Exact created chat.*different account.*Saved drafts/),
    ).toBeVisible();
    await restoreToSavedDrafts(user, "chat", text);
    expect(folderlessApi.execute.mock.calls.map(([command]) => command.kind)).toEqual([
      THREAD_COMMAND.text.create,
      THREAD_COMMAND.text.changeProvider,
    ]);
    expect(composerThreadDrafts.read("chat", createdFolderlessThreadId)).toBeUndefined();
    expect(
      [...disk.recovered.values()].some(
        ({ location }) => location.threadId === createdFolderlessThreadId,
      ),
    ).toBe(false);
  });

  it("recovers a queued Chat after closing behind a slow create without replaying it", async () => {
    const user = userEvent.setup();
    const base = chats();
    const queuedId = crypto.randomUUID();
    vi.mocked(firstSendStore.newFirstSendThreadId)
      .mockReturnValueOnce(createdFolderlessThreadId)
      .mockReturnValueOnce(queuedId);
    let finish: (() => void) | undefined;
    const folderlessApi = {
      ...base,
      thread: vi.fn(async () => {
        throw new Error("Computer unavailable");
      }),
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === THREAD_COMMAND.text.create) {
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          throw new FolderlessThreadClientFailure(
            { category: "unavailable", message: "Disconnected" },
            503,
          );
        }
        return base.execute(command);
      }),
    };
    const mount = () =>
      render(
        <App
          folderlessThreadClient={folderlessApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessDraftShellBootstrap())}
        />,
      );
    const first = mount();
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Slow start");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(finish).toBeDefined());
    await user.type(prompt, "Waiting message");
    const original = [...disk.recovered.values()].find(
      ({ draft }) => draft.text === "Waiting message",
    );
    expect(original?.revision).toBeDefined();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(prompt).toHaveValue(""));
    expect(disk.recovered.get(`first-send:${queuedId}`)).toMatchObject({
      firstSend: { mode: "chat", phase: "preparing", revision: original?.revision },
      draft: { text: "Waiting message" },
    });
    expect(folderlessApi.execute).toHaveBeenCalledTimes(1);
    await user.type(prompt, "Newer words");
    await waitFor(() =>
      expect(
        [...disk.recovered.values()].some(
          ({ draft, firstSend }) => !firstSend && draft.text === "Newer words",
        ),
      ).toBe(true),
    );
    first.unmount();
    await act(async () => {
      finish?.();
    });
    expect(disk.recovered.get(`first-send:${createdFolderlessThreadId}`)?.firstSend?.phase).toBe(
      "creating",
    );
    mount();
    await user.click(await screen.findByRole("button", { name: "Restore draft" }));
    await waitFor(() =>
      expect(
        [...disk.saved.values()].filter(({ draft }) => draft.text === "Waiting message"),
      ).toHaveLength(1),
    );
    expect(
      folderlessApi.execute.mock.calls.filter(
        ([command]) => command.kind === THREAD_COMMAND.text.create,
      ),
    ).toHaveLength(1);
    expect(
      folderlessApi.execute.mock.calls.filter(
        ([command]) => command.kind === THREAD_COMMAND.text.sendTurn,
      ),
    ).toHaveLength(0);
    expect(disk.recovered.has(`first-send:${queuedId}`)).toBe(false);
  });

  it.each(["{Enter}", "{Meta>}{Enter}{/Meta}"])(
    "pauses before creating anything when the private first-send transaction fails on %s",
    async (keys) => {
      const user = userEvent.setup();
      const folderlessApi = chats();
      render(
        <App
          folderlessThreadClient={folderlessApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessDraftShellBootstrap())}
        />,
      );
      await backFromLaunchHome(user);
      await act(() => vi.dynamicImportSettled());
      const prompt = await screen.findByRole("textbox", { name: "First message" });
      await user.type(prompt, "Keep this private");
      await waitFor(() =>
        expect([...disk.recovered.values()].at(0)?.draft.text).toBe("Keep this private"),
      );
      vi.mocked(stashStorage.withFirstSendDrafts).mockRejectedValueOnce(new Error("quota"));
      await user.keyboard(keys);
      expect((await screen.findAllByText(/Send paused/)).length).toBeGreaterThan(0);
      expect(prompt).toHaveValue("Keep this private");
      expect(folderlessApi.execute).not.toHaveBeenCalled();
    },
  );

  it("recognizes an accepted first Chat after reload by submission id and never sends it twice", async () => {
    const user = userEvent.setup();
    const base = chats();
    let available = false;
    let result: Awaited<ReturnType<typeof base.execute>> | undefined;
    const folderlessApi = {
      ...base,
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind !== THREAD_COMMAND.text.sendTurn) return base.execute(command);
        result = await base.execute(command);
        throw new Error("Connection lost");
      }),
      thread: vi.fn<typeof base.thread>(async (id) => {
        const view = await base.thread(id);
        return available && result?.kind === "turn-created"
          ? { ...view, turns: [result.turn] }
          : view;
      }),
    };
    const show = () =>
      render(
        <App
          folderlessThreadClient={folderlessApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessDraftShellBootstrap())}
        />,
      );
    const app = show();
    await backFromLaunchHome(user);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Once only{Enter}",
    );
    expect(await screen.findByRole("button", { name: "Check again" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Restore draft" })).toBeNull();
    expect([...disk.recovered.values()]).toMatchObject([
      { firstSend: { phase: "sending", submissionId: expect.any(String) } },
    ]);
    app.unmount();
    available = true;
    show();
    const open = await screen.findByRole("button", { name: "Open thread" });
    await user.click(open);
    await waitFor(() =>
      expect([...disk.recovered.values()].some((record) => record.firstSend)).toBe(false),
    );
    expect(
      folderlessApi.execute.mock.calls.filter(
        ([command]) => command.kind === THREAD_COMMAND.text.create,
      ),
    ).toHaveLength(1);
    expect(
      folderlessApi.execute.mock.calls.filter(
        ([command]) => command.kind === THREAD_COMMAND.text.sendTurn,
      ),
    ).toHaveLength(1);
  });

  it("restores a refused first message to its exact empty thread only on request", async () => {
    const user = userEvent.setup();
    const base = chats();
    const folderlessApi = {
      ...base,
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === THREAD_COMMAND.text.sendTurn)
          throw new FolderlessThreadClientFailure(
            { category: "invalid", message: "Refused by host." },
            400,
          );
        return base.execute(command);
      }),
    };
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessDraftShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Original words{Enter}",
    );
    const restore = await screen.findByRole("button", { name: "Restore draft" });
    // The notice can arrive before the new thread’s lazy composer.
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "Message" }, { timeout: 8000 });
    expect(prompt).toHaveValue("");
    await user.type(prompt, "Newer words");
    await user.click(restore);
    expect(await screen.findByText(/Your current draft is safe/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Newer words");
    await user.clear(screen.getByRole("textbox", { name: "Message" }));
    await user.click(screen.getByRole("button", { name: "Restore draft" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("Original words"),
    );
    expect(
      folderlessApi.execute.mock.calls.filter(
        ([command]) => command.kind === THREAD_COMMAND.text.sendTurn,
      ),
    ).toHaveLength(1);
  });

  it("keeps a newer draft started while an earlier Chat send is still in flight", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const base = chats();
    let resolveCreate: (() => void) | undefined;
    const folderlessApi = {
      ...base,
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === THREAD_COMMAND.text.create) {
          const created = await base.execute(command);
          return new Promise((resolve) => {
            resolveCreate = () => resolve(created);
          });
        }
        return base.execute(command);
      }),
    };
    render(
      <App
        folderlessThreadClient={folderlessApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoMemoryProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await act(() => vi.dynamicImportSettled());
    await user.type(await screen.findByRole("textbox", { name: "First message" }), "First prompt");
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain("First prompt"),
    );

    // Start creating the first thread, leaving its host answer pending.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(resolveCreate).toBeDefined());

    // While the first create is pending, start a fresh draft from another Project's row.
    await user.click(screen.getByRole("button", { name: "New thread in Site" }));
    const secondComposer = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(secondComposer).toHaveValue(""));
    await user.type(secondComposer, "Second prompt");
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain(
        "Second prompt",
      ),
    );

    // The earlier send finishes: it must not wipe the newer draft.
    await act(async () => {
      resolveCreate?.();
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(
      within(screen.getByRole("region", { name: "Saved drafts" })).getByRole("button", {
        name: "Draft: Second prompt, in Site",
      }),
    ).toBeVisible();
    expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain("Second prompt");
  });

  it("keeps every key typed straight after Save draft, in order, in the next draft", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Octant/,
      }),
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Fix the parser");

    // A browser paints its next frame after keys already on their way: the
    // first key typed once the composer empties arrives before that frame.
    const frames: FrameRequestCallback[] = [];
    const paint = vi.spyOn(window, "requestAnimationFrame").mockImplementation((frame) => {
      frames.push(frame);
      return frames.length;
    });
    try {
      await user.keyboard("{Control>}s{/Control}");
      await waitFor(() => expect(composer).toHaveValue(""));
      await user.keyboard("T");
    } finally {
      paint.mockRestore();
    }
    act(() => {
      for (const frame of frames.splice(0)) frame(performance.now());
    });
    await user.keyboard("idy the README");

    expect(composer).toHaveValue("Tidy the README");
  });

  it("keeps the Project from the start screen when starting a second draft from the sidebar", async () => {
    const user = userEvent.setup();
    const home = codeHomeShellBootstrap();
    const context = home.workspace.contextByMode;
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client({
          ...home,
          workspace: {
            ...home.workspace,
            contextByMode: { ...context, code: { ...context.code, projectId } },
          },
        })}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const composer = await screen.findByRole("textbox", { name: "First message" });
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    await user.type(composer, "Check the menu");
    expect(
      await screen.findByRole("button", { name: "Draft: Check the menu, in Octant" }),
    ).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "New draft" }));
    await waitFor(() => expect([...disk.saved.values()][0]?.source.projectId).toBe(projectId));
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("");
  });

  it("keeps the level picked for a checkout draft with it in Saved drafts, and starts the next at its Project's", async () => {
    const user = userEvent.setup();
    const checkoutThreadClient = codesRecordingCreates();
    const directory = projectBootstrap();
    render(
      <App
        checkoutThreadClient={checkoutThreadClient}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({
          ...directory,
          active: directory.active.map((project) => ({
            ...project,
            defaultPermissionMode: "ask-first" as const,
          })),
          availability: [],
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    const access = () => screen.findByRole("button", { name: /^Access:/ });
    const prompt = () => screen.getByRole("textbox", { name: "First message" });
    await user.click(await access());
    await user.click(await screen.findByRole("menuitemradio", { name: /^Plan/ }));
    await user.type(prompt(), "Read the parser");
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(disk.saved.size).toBe(1));
    await waitFor(() => expect(prompt()).toHaveValue(""));
    await waitFor(async () => expect(await access()).toHaveAccessibleName("Access: Ask first"));
    const saved = within(await screen.findByRole("region", { name: "Saved drafts" }));
    await user.click(saved.getByRole("button", { name: /^Draft: Read the parser/ }));
    await waitFor(() => expect(prompt()).toHaveValue("Read the parser"));
    await waitFor(async () => expect(await access()).toHaveAccessibleName("Access: Plan"));
  });

  it("keeps the draft on Save draft and opens a new one in the same Project", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    await user.click(within(list).getByRole("option", { name: /Octant/ }));
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Fix the parser");

    await chooseFromPlus(user, "Save draft");

    await waitFor(() => expect(composer).toHaveValue(""));
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(
      await within(await screen.findByRole("region", { name: "Saved drafts" })).findByRole(
        "button",
        {
          name: "Draft: Fix the parser, in Octant",
        },
      ),
    ).toBeVisible();

    // Starting fresh from the sidebar keeps the current words in their Project.
    await user.type(composer, "Review the parser");
    const group = within(screen.getByRole("region", { name: "Saved drafts" }));
    await user.click(group.getByRole("button", { name: "New draft" }));
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(""),
    );
    const next = screen.getByRole("textbox", { name: "First message" });
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect(
      await group.findByRole("button", { name: "Draft: Review the parser, in Octant" }),
    ).toBeVisible();
    const heading = group.getByRole("button", { name: /^Saved drafts \d+$/ });
    await user.click(heading);
    expect(heading).toHaveAttribute("aria-expanded", "false");
    expect(group.queryByRole("button", { name: /Draft: Review/ })).toBeNull();
    await user.click(heading);
    expect(heading).toHaveAttribute("aria-expanded", "true");

    // Mod+S in the new draft's composer keeps that one too.
    await user.type(next, "Tidy the README");
    await user.keyboard("{Control>}s{/Control}");
    await waitFor(() => expect(next).toHaveValue(""));
    const drafts = within(screen.getByRole("region", { name: "Saved drafts" }));
    expect(
      await drafts.findByRole("button", { name: "Draft: Tidy the README, in Octant" }),
    ).toBeVisible();
    expect(drafts.getByRole("button", { name: "Draft: Fix the parser, in Octant" })).toBeVisible();
  });

  async function saveFirstMessage() {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const composer = await screen.findByRole(
      "textbox",
      { name: "First message" },
      { timeout: 5000 },
    );
    await user.type(composer, "Review design notes");
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(composer).toHaveValue(""));
    const row = await screen.findByRole("button", { name: "Draft: Review design notes" });
    return { user, row };
  }

  it("restores a freshly saved draft on the first sidebar click and keeps it recoverable", async () => {
    const { user, row } = await saveFirstMessage();
    await user.click(row);
    await act(() => vi.dynamicImportSettled());
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Review design notes",
      ),
    );
    expect(disk.saved.size).toBe(0);
    expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toEqual([
      "Review design notes",
    ]);
  });

  it("closes Saved drafts on the first Escape after removing the last draft through search", async () => {
    const { user } = await saveFirstMessage();
    await chooseFromPlus(user, "Saved drafts");
    const dialog = await screen.findByRole("dialog", { name: "Saved drafts" });
    await user.type(within(dialog).getByRole("searchbox"), "design");
    await user.click(within(dialog).getByRole("button", { name: /^Delete saved draft/ }));
    const confirm = await screen.findByRole("dialog", { name: "Delete this saved draft?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete draft" }));
    expect(await within(dialog).findByText("No saved drafts")).toBeVisible();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  async function openArchivedDraft(context: ComposerStashDraft["context"] = []) {
    const user = userEvent.setup();
    disk.saved.set("proposal", {
      id: "proposal",
      source: {
        host: "local",
        mode: "code",
        projectId: otherProjectId,
        composerId: "thread.checkout:new-thread",
        threadId: null,
      },
      draft: { text: "Review proposal", caret: 15, files: [], context },
      savedAt: Date.now(),
    });
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectsWithArchivedCodeProject()}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const composer = await screen.findByRole(
      "textbox",
      { name: "First message" },
      { timeout: 5000 },
    );
    await user.type(composer, "Keep my edits");
    await user.click(await screen.findByRole("button", { name: /^Draft: Review proposal/ }));
    await act(() => vi.dynamicImportSettled());
  }

  it("opens an archived Project's message with no Project and keeps the other Project's edits", async () => {
    await openArchivedDraft();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Review proposal"),
    );
    expect([...disk.recovered.values()]).toMatchObject([
      { location: { projectId: null }, draft: { text: "Review proposal" } },
    ]);
    expect([...disk.saved.values()]).toMatchObject([
      { source: { projectId }, draft: { text: "Keep my edits" } },
    ]);
  });

  it("leaves both drafts intact when a selection needs the archived Project", async () => {
    await openArchivedDraft([
      {
        kind: "thread",
        value: {
          threadId: decodeMentionableThreadId(checkoutThreadId),
          title: "Proposal",
          mode: "code",
          placementLabel: "Retired repo",
        },
      },
    ]);
    expect(await screen.findByText(/restore the archived project/i)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Keep my edits");
    expect([...disk.saved.keys()]).toEqual(["proposal"]);
  });

  it("keeps a sidebar draft separate when the empty composer recovers other words", async () => {
    const { user, row } = await saveFirstMessage();
    for (const [key, marker] of disk.recovered) {
      disk.recovered.set(key, {
        ...marker,
        revision: crypto.randomUUID(),
        draft: { ...marker.draft, text: "Unsaved edits" },
      });
    }
    await user.click(row);
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByText(/Your edits are still open/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Unsaved edits");
    expect([...disk.saved.values()].map(({ draft }) => draft.text)).toEqual([
      "Review design notes",
    ]);
    expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toEqual(["Unsaved edits"]);
  });

  it("opens a kept draft from its row in place of the open one, which is kept", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Octant/,
      }),
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Fix the parser");
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(composer).toHaveValue(""));
    await user.type(composer, "Tidy the README");
    // The open draft is followed on this client before another is opened.
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toEqual([
        "Tidy the README",
      ]),
    );

    await user.click(
      await within(screen.getByRole("region", { name: "Saved drafts" })).findByRole("button", {
        name: "Draft: Fix the parser, in Octant",
      }),
    );

    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Fix the parser"),
    );
    await waitFor(() =>
      expect([...disk.saved.values()].map(({ draft }) => draft.text)).toEqual(["Tidy the README"]),
    );
    expect(
      within(screen.getByRole("region", { name: "Saved drafts" })).getAllByRole("button", {
        name: "Draft: Tidy the README, in Octant",
      }),
    ).toHaveLength(1);
  });

  it("ends the draft pane's header with Environment alone, and opens its card from there", async () => {
    const user = userEvent.setup();
    const shell = client(codeHomeShellBootstrap());
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={shell}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Octant/,
      }),
    );
    await screen.findByRole("textbox", { name: "First message" });

    // The button stands where a thread's does, at the end of the pane's header.
    const header = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '.workspace-pane[data-active="true"] .workspace-pane__header',
      );
      if (found === null) throw new Error("The draft's pane has no header");
      return found;
    });
    const tools = header.querySelector<HTMLElement>(".workspace-pane__header-tools");
    if (tools === null) throw new Error("The draft's header has no controls");
    const environment = within(tools).getByRole("button", { name: "Environment" });
    // A start screen has no panels, so nothing toggles one.
    expect(
      within(header).queryByRole("button", { name: /(Show|Hide) (side|bottom) panel/ }),
    ).toBeNull();

    const pane = header.closest(".workspace-pane");
    if (!pane) throw new Error("Expected a draft pane");
    vi.spyOn(pane, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 540, 650));
    const draft = screen.getByRole("textbox", { name: "First message" });
    await user.type(draft, "Keep this unfinished message");
    const sentBefore = vi.mocked(shell.execute).mock.calls.length;
    await user.click(environment);
    expect(await screen.findByRole("region", { name: "Environment details" })).toBeVisible();
    expect(environment).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Close Environment" })).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(environment).toHaveFocus());
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(draft);
    expect(draft).toHaveValue("Keep this unfinished message");
    // Showing where the thread will start asks the host nothing.
    expect(vi.mocked(shell.execute).mock.calls).toHaveLength(sentBefore);
  });

  it("ends the header of Code's start screen with Environment too, before New thread is pressed", async () => {
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    // Code with nothing open shows the same draft as New thread, from a pane
    // that holds the mode's start screen rather than a draft of its own.
    await screen.findByRole("textbox", { name: "First message" });
    const tools = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(
        '.workspace-pane[data-active="true"] .workspace-pane__header .workspace-pane__header-tools',
      );
      if (found === null) throw new Error("The start screen's header has no controls");
      return found;
    });
    expect(within(tools).getByRole("button", { name: "Environment" })).toBeVisible();
    expect(document.querySelectorAll('[data-dock-tool="environment"]')).toHaveLength(1);
  });

  it("returns to an unsent draft on New thread without listing Projects", async () => {
    const user = userEvent.setup();
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Octant/,
      }),
    );
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Half a thought",
    );
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });

    await user.click(composeButton("New thread"));

    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
      "Half a thought",
    );
    expect(screen.queryByRole("dialog", { name: "Start a thread in" })).toBeNull();
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
  });

  it("keeps the ordinary draft when starting a coordinator and resumes the coordinator with New thread", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    render(
      <App
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const pickOctant = async () =>
      user.click(
        within(
          await screen.findByRole("dialog", { name: /Start a (thread|coordinator) in/ }),
        ).getByRole("option", { name: /Octant/ }),
      );
    await pressCompose(user, "New thread");
    await pickOctant();
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Ordinary words",
    );
    const coordinates = async (chosen: boolean) =>
      expect(await screen.findByRole("button", { name: "Coordinator" })).toHaveAttribute(
        "aria-pressed",
        String(chosen),
      );
    await coordinates(false);

    await user.keyboard("{Control>}{Alt>}c{/Alt}{/Control}");
    await pickOctant();

    await waitFor(() => coordinates(true));
    expect(screen.queryByDisplayValue("Ordinary words")).toBeNull();
    expect([...disk.saved.values()].map((entry) => entry.draft.text)).toContain("Ordinary words");

    await user.type(screen.getByRole("textbox", { name: "First message" }), "Coordinate work");
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.click(
      within(screen.getByRole("region", { name: "Saved drafts" })).getByRole("button", {
        name: "Draft: Coordinate work, in Octant",
      }),
    );
    await waitFor(() => coordinates(true));
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Coordinate work");

    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await pressCompose(user, "New thread");
    await waitFor(() => coordinates(true));
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Coordinate work");

    await user.click(await screen.findByRole("button", { name: "New thread in Octant" }));
    await waitFor(() => coordinates(false));
    expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible();
    expect([...disk.saved.values()].map((entry) => entry.draft.text)).toContain("Coordinate work");
  });

  it("turns a draft into a coordinator's in place, takes that along to another Project and drops it with No Project", async () => {
    const user = userEvent.setup();
    const codeApi = codes();
    const checkoutThreadBootstrap = codeApi.bootstrap;
    codeApi.bootstrap = vi.fn(async () => {
      const value = await checkoutThreadBootstrap();
      return { ...value, settings: { ...value.settings, requireGitRepository: false } };
    });
    const directory = projectBootstrap();
    const [octant] = directory.active;
    if (octant === undefined) throw new Error("The fixture lists no Project.");
    const active = [
      octant,
      { ...octant, id: siteProjectId, name: "Site", pinned: false },
    ] as ProjectBootstrap["active"];
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...directory, active, availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /^Octant/,
      }),
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Plan the release");
    const option = () => screen.queryByRole("button", { name: "Coordinator" });
    const choose = async (from: string, to: RegExp) => {
      await user.click(await screen.findByRole("button", { name: `Project: ${from}` }));
      await user.click(
        within(await screen.findByRole("listbox", { name: "Project options" })).getByRole(
          "option",
          { name: to },
        ),
      );
    };

    // The option changes what the thread will be, and nothing that was written.
    await user.click(await screen.findByRole("button", { name: "Coordinator" }));
    await waitFor(() => expect(option()).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(composer);
    expect(composer).toHaveValue("Plan the release");

    await choose("Octant", /^Site/);
    await screen.findByRole("button", { name: "Project: Site" });
    await waitFor(() => expect(option()).toHaveAttribute("aria-pressed", "true"));

    // A coordinator is a Project's thread.
    await choose("Site", /^No Project/);
    await waitFor(() => expect(option()).toBeNull());
    await choose("No Project", /^Octant/);
    await waitFor(() => expect(option()).toHaveAttribute("aria-pressed", "false"));
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Plan the release");
  });

  it("checks the selected original before creating a folderless Project thread and binds the fresh selection to its first message", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const shell = client(folderlessShellBootstrap());
    const base = chats({ threadProjectId: planningProjectId });
    const execute = vi.fn<typeof base.execute>(async (command) => {
      if (command.kind !== THREAD_COMMAND.text.changeProvider) return base.execute(command);
      const { thread } = await base.thread(command.threadId);
      return {
        kind: "thread-updated",
        thread: {
          ...thread,
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
        },
      };
    });
    const request = vi.fn<StorageRequest>().mockResolvedValue({ outcome: "ok" });
    const select = async (choiceExpiresAt: number) => {
      const file = new File(["Report"], "Report.md", { type: "text/markdown" });
      const choiceId = crypto.randomUUID();
      stageStorageFile(file, {
        choiceId,
        choiceExpiresAt,
        host: { request, changes: new EventTarget() },
        projectId: planningProjectId,
        provider: "90000000-0000-4000-8000-000000000001",
        model: "gpt-5",
      });
      await user.upload(screen.getByLabelText("Choose attachment file"), file);
      return choiceId;
    };
    render(
      <App
        folderlessThreadClient={{ ...base, execute }}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoMemoryProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shell}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await act(() => vi.dynamicImportSettled());
    await screen.findByRole("button", { name: "Project: Planning" });
    const message = screen.getByRole("textbox", { name: "First message" });
    await user.type(message, "Revise");
    await select(Date.now() - 1);
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    expect(await screen.findByText(/original selection expired/)).toBeVisible();
    expect(execute).not.toHaveBeenCalled();
    expect(message).toHaveValue("Revise");
    await user.click(screen.getByRole("button", { name: "Remove Report.md" }));
    const choiceId = await select(Date.now() + 120_000);
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() => expect(base.upload).toHaveBeenCalledOnce());
    const attachmentId = vi.mocked(base.upload).mock.calls[0]?.[0].attachmentId;
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.create,
        projectId: planningProjectId,
      }),
    );
    expect(shell.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: expect.objectContaining({
          kind: "open-surface",
          surface: expect.objectContaining({ kind: "thread", threadId: createdFolderlessThreadId }),
        }),
      }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith({
        kind: "link",
        choiceId,
        threadId: createdFolderlessThreadId,
        attachmentId,
      }),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: createdFolderlessThreadId,
        attachmentIds: [attachmentId],
      }),
    );
  });

  it("keeps a draft started from a Project's row in that Project", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoMemoryProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await act(() => vi.dynamicImportSettled());
    await screen.findByRole("button", { name: "Project: Planning" });

    await user.click(await screen.findByRole("button", { name: "New thread in Site" }));
    await screen.findByRole("button", { name: "Project: Site" });
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Fix X");

    // Listed in the Project it was started in.
    expect(
      await within(await screen.findByRole("region", { name: "Saved drafts" })).findByRole(
        "button",
        {
          name: "Draft: Fix X, in Site",
        },
      ),
    ).toBeVisible();

    // New thread goes back to it in that Project.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.keyboard("{Control>}n{/Control}");
    expect(await screen.findByRole("button", { name: "Project: Site" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Fix X");

    // Leaving it for another Project's row keeps it under its own.
    await user.click(screen.getByRole("button", { name: "New thread in Planning" }));
    await waitFor(() =>
      expect(
        [...disk.saved.values()].map((entry) => [entry.draft.text, entry.source.projectId]),
      ).toEqual([["Fix X", String(siteProjectId)]]),
    );
  });

  it("leaves a Chat welcome's words alone when the open draft is discarded from its row", async () => {
    const user = userEvent.setup();
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessDraftShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the offsite",
    );
    // Closing the draft's pane keeps the draft; the window shows Chat's welcome.
    await user.keyboard("{Escape}");
    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Hello");

    const drafts = await screen.findByRole("region", { name: "Saved drafts" });
    await user.click(
      within(drafts).getByRole("button", { name: "More for Draft: Plan the offsite" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Discard this draft?" })).getByRole(
        "button",
        { name: "Discard draft" },
      ),
    );

    await waitFor(() => expect(draftsSection()).toBeNull());
    expect(
      within(screen.getByRole("region", { name: "Thread welcome" })).getByRole("textbox", {
        name: "First message",
      }),
    ).toHaveValue("Hello");
  });

  it("keeps the window's draft when a Chat welcome sends its own words", async () => {
    const user = userEvent.setup();
    const folderlessApi = chats();
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessDraftShellBootstrap())}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the offsite",
    );
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain(
        "Plan the offsite",
      ),
    );
    // Closing the draft's pane keeps the draft; the window shows Chat's welcome.
    await user.keyboard("{Escape}");
    const welcome = await screen.findByRole("region", { name: "Thread welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Hello");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        vi
          .mocked(folderlessApi.execute)
          .mock.calls.some(
            ([command]) => command.kind === THREAD_COMMAND.text.create && command.title === "Hello",
          ),
      ).toBe(true),
    );

    // The welcome sent "Hello"; the draft was never sent, so it stays a draft.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(
      within(screen.getByRole("region", { name: "Saved drafts" })).getByRole("button", {
        name: "Draft: Plan the offsite",
      }),
    ).toBeVisible();
    expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain(
      "Plan the offsite",
    );
  });

  it.each([
    ["Work", "Strategy Docs"],
    ["Code, where threads may start in a plain folder", "Octant"],
  ] as const)("takes No Project from the composer in place in %s", async (mode, projectName) => {
    const user = userEvent.setup();
    const codeApi = codes();
    const checkoutThreadBootstrap = codeApi.bootstrap;
    codeApi.bootstrap = vi.fn(async () => {
      const value = await checkoutThreadBootstrap();
      return { ...value, settings: { ...value.settings, requireGitRepository: false } };
    });
    render(
      <App
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={
          mode === "Work" ? folderProjects() : projects({ ...projectBootstrap(), availability: [] })
        }
        projectWindowCapability={projectWindowCapability}
        shellClient={client(mode === "Work" ? workShellBootstrap() : codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: new RegExp(projectName),
      }),
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    // Typing goes on in the prompt, not on the button that opened the list.
    await waitFor(() => expect(composer).toHaveFocus());
    await user.keyboard("Half a thought");
    expect(composer).toHaveValue("Half a thought");

    await user.click(
      await screen.findByRole("button", {
        name: `Project: ${projectName}`,
      }),
    );
    await user.click(
      within(await screen.findByRole("listbox", { name: "Project options" })).getByRole("option", {
        name: /No Project/,
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: `Project: ${projectName}` })).toBeNull(),
    );
    expect(screen.getByRole("region", { name: "New thread" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(composer);
    expect(composer).toHaveValue("Half a thought");
    expect(
      await within(await screen.findByRole("region", { name: "Saved drafts" })).findByRole(
        "button",
        {
          name: "Draft: Half a thought",
        },
      ),
    ).toBeVisible();
  });

  it("sends nothing to the host before Send: not the words, a thread or a worktree", async () => {
    const user = userEvent.setup();
    const shell = client(codeHomeShellBootstrap());
    const projectApi = projects({ ...projectBootstrap(), availability: [] });
    const codeApi = codes();
    const folderlessApi = chats();
    const providerApi = providers();
    render(
      <App
        folderlessThreadClient={folderlessApi}
        checkoutThreadClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={shell}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Octant/,
      }),
    );
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Secret plan");
    await user.click(await screen.findByRole("button", { name: "Environment" }));
    expect(await screen.findByRole("region", { name: "Environment details" })).toBeVisible();
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(composer).toHaveValue(""));
    await user.type(composer, "Another secret");
    await user.click(screen.getByRole("button", { name: "Home" }));
    await user.click(composeButton("New thread"));
    await screen.findByRole("textbox", { name: "First message" });

    const clients = [shell, projectApi, codeApi, folderlessApi, providerApi];
    expect(everythingSent(clients)).not.toMatch(/Secret plan|Another secret/);
    // No thread, worktree or checkout was asked for: Code was only read from
    // (the branches and remotes the composer's Where offers).
    for (const [command] of vi.mocked(codeApi.execute).mock.calls) {
      expect(command.kind).toMatch(/^(list|get)-/);
    }
    expect(vi.mocked(folderlessApi.execute)).not.toHaveBeenCalled();
    expect(vi.mocked(projectApi.executeProject)).not.toHaveBeenCalled();
    // The window's own layout is the host's; it changed by opening panes alone.
    for (const [command] of vi.mocked(shell.execute).mock.calls) {
      expect(command.kind).toBe("apply-workspace-operation");
    }
  });
});

describe("a prompt link and an open draft", () => {
  type DeepLink = Parameters<
    Parameters<NonNullable<OctantHostBridge["subscribeCodeDeepLinks"]>>[0]
  >[0];

  async function openDraftThenLink(user: ReturnType<typeof userEvent.setup>) {
    let deliver: ((link: DeepLink) => void) | undefined;
    const hostBridge: OctantHostBridge = {
      ...credentialHostOperations(),
      close: vi.fn(),
      maximizeOrRestore: vi.fn(),
      minimize: vi.fn(),
      projectWindowCapability,
      resetBounds: vi.fn(),
      selectProjectRoot: vi.fn(),
      setSidebarMaterialPreference: vi.fn(),
      subscribeResolvedMaterial: vi.fn(() => () => undefined),
      subscribeCodeDeepLinks: vi.fn((listener: (link: DeepLink) => void) => {
        deliver = listener;
        return () => undefined;
      }),
    };
    render(
      <App
        hostBridge={hostBridge}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        shellClient={client(codeHomeShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New thread");
    const list = await screen.findByRole("dialog", { name: "Start a thread in" });
    await user.click(within(list).getByRole("option", { name: /Octant/ }));
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "My own draft");
    await waitFor(() => expect(deliver).toBeDefined());
    const link = () =>
      act(async () =>
        deliver?.({
          kind: "new-thread",
          mode: "code",
          projectId: String(projectId),
          prompt: "Linked prompt",
        }),
      );
    await link();
    const question = await screen.findByText(
      "A draft is already open. Open the linked prompt in its place? Your draft stays in Drafts.",
    );
    const card = question.closest(".toast");
    if (!(card instanceof HTMLElement)) throw new Error("Missing question");
    return { composer, card, link };
  }

  it("asks before a link replaces a draft that holds words, and keeps that draft in Drafts when the person agrees", async () => {
    const user = userEvent.setup();
    const { composer, card } = await openDraftThenLink(user);
    expect(composer).toHaveValue("My own draft");

    await user.click(within(card).getByRole("button", { name: "Replace draft" }));

    await waitFor(async () =>
      expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
        "Linked prompt",
      ),
    );
    expect(
      await within(await screen.findByRole("region", { name: "Saved drafts" })).findByRole(
        "button",
        {
          name: "Draft: My own draft, in Octant",
        },
      ),
    ).toBeVisible();
  });

  it("brings the open draft to the front unchanged, and keeps no second copy, when the same link opens again", async () => {
    const user = userEvent.setup();
    const { card, link } = await openDraftThenLink(user);
    await user.click(within(card).getByRole("button", { name: "Replace draft" }));
    await waitFor(async () =>
      expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
        "Linked prompt",
      ),
    );

    await link();
    await act(() => vi.dynamicImportSettled());

    expect(
      screen.queryByText(
        "A draft is already open. Open the linked prompt in its place? Your draft stays in Drafts.",
      ),
    ).toBeNull();
    expect(await screen.findByRole("textbox", { name: "First message" })).toHaveValue(
      "Linked prompt",
    );
    const drafts = await screen.findByRole("region", { name: "Saved drafts" });
    expect(
      await within(drafts).findByRole("button", { name: "Draft: My own draft, in Octant" }),
    ).toBeVisible();
    // The open draft is listed once, as any draft with words is.
    expect(
      within(drafts).getAllByRole("button", { name: "Draft: Linked prompt, in Octant" }),
    ).toHaveLength(1);
  });

  it("leaves the open draft as it is when the person declines", async () => {
    const user = userEvent.setup();
    const { composer, card } = await openDraftThenLink(user);

    await user.click(within(card).getByRole("button", { name: "Dismiss notification" }));

    expect(card).not.toBeInTheDocument();
    expect(composer).toHaveValue("My own draft");
  });
});

describe("Work scratch folders and Turn into Project", () => {
  const defaultWorkProjectId = decodeProjectId("00000000-0000-4000-8000-000000000841");
  const scratchProjectId = decodeProjectId("00000000-0000-4000-8000-000000000842");
  const scratchBindingRevisionId = decodeBindingRevisionId("30000000-0000-4000-8000-000000000842");
  const existingDefaultThreadId = decodeThreadId("00000000-0000-4000-8000-000000000843");
  const scratchThreadId = decodeThreadId("00000000-0000-4000-8000-000000000844");

  function workUnboundShellBootstrap(): ShellBootstrap {
    const value = bootstrap();
    return {
      ...value,
      workspace: applyWorkspaceOperation(value.workspace, {
        kind: "set-active-mode",
        mode: "work",
      }),
    };
  }

  function workProjectSummary(
    overrides: Partial<Extract<ProjectBootstrap["active"][number], { readonly type: "work" }>>,
  ): Extract<ProjectBootstrap["active"][number], { readonly type: "work" }> {
    return {
      id: folderProjectId,
      type: "work",
      name: "Strategy Docs",
      lifecycle: "active",
      pinned: true,
      rank: "0/1" as ProjectBootstrap["active"][number]["rank"],
      version: 1 as AggregateVersion,
      createdAt: "2026-07-26T09:00:00.000Z" as ProjectBootstrap["active"][number]["createdAt"],
      updatedAt: "2026-07-26T09:00:00.000Z" as ProjectBootstrap["active"][number]["updatedAt"],
      binding: { canonicalRoot: "/Users/example/Documents/strategy-docs" },
      bindingRevisionId: decodeBindingRevisionId("30000000-0000-4000-8000-000000000001"),
      ...overrides,
    };
  }

  function makeFolderThread(
    id: ReturnType<typeof decodeThreadId>,
    boundProjectId: ProjectId,
    title: string,
  ): ThreadWithFolderGrant {
    return decodeThreadWithFolderGrant({
      id,
      projectId: boundProjectId,
      title,
      lifecycle: "active",
      providerInstanceId: "90000000-0000-4000-8000-000000000001",
      modelId: "gpt-5",
      bindingRevisionId: scratchBindingRevisionId,
      workingDirectory: ".",
      version: 1,
      createdAt: "2026-07-26T09:45:00.000Z",
      updatedAt: "2026-07-26T09:45:00.000Z",
    });
  }

  function makeFolderThreadClients(initialThreads: ReadonlyArray<ThreadWithFolderGrant> = []) {
    const threads = [...initialThreads];
    const folderThreadClient = {
      bootstrap: vi.fn(async () => ({ threads: [...threads] })),
      navigation: vi.fn(async () => ({
        threads: threads.map((thread) => ({
          threadId: thread.id,
          projectId: thread.projectId,
          title: thread.title,
          lifecycle: thread.lifecycle,
          updatedAt: thread.updatedAt,
          unread: false,
        })),
        runtime: [],
      })),
      execute: vi.fn(
        async (command: {
          readonly kind: string;
          readonly projectId?: ProjectId;
          readonly title?: string;
        }) => {
          if (command.kind === THREAD_COMMAND.folder.create && command.projectId !== undefined) {
            const created = makeFolderThread(
              folderThreadId,
              command.projectId,
              command.title ?? "Untitled",
            );
            threads.push(created);
            return { kind: "thread-created" as const, thread: created };
          }
          throw new Error(`Unhandled folder thread command ${command.kind}`);
        },
      ),
      queryBoard: vi.fn(async () => ({ cards: [] })),
      searchTranscript: vi.fn(async () => ({ hits: [], truncated: false })),
    };
    const folderTurnClient = {
      startFirstTurn: vi.fn(
        async (command: import("@octant/contracts").StartFolderThreadTurnCommand) => ({
          kind: "accepted",
          turn: { ...command, projectId: command.authority.projectId, status: "accepted" },
        }),
      ),
      lookupFirstTurn: vi.fn(),
      cancelFirstTurn: vi.fn(),
      transcript: vi.fn(async () => ({ threadId: folderThreadId, turns: [] })),
    };
    return { folderThreadClient, folderTurnClient };
  }

  it("restores a folder draft to Saved drafts after a stale binding refusal without retrying", async () => {
    const user = userEvent.setup();
    const { folderThreadClient, folderTurnClient } = makeFolderThreadClients();
    folderThreadClient.execute.mockRejectedValueOnce(
      new FolderThreadClientFailure("Work Project binding changed.", 409),
    );
    render(
      <App
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(folderDraftShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const text = "Review this plan";
    await user.type(await screen.findByRole("textbox", { name: "First message" }), text);
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await restoreToSavedDrafts(user, "work", text);
    expect(folderThreadClient.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: THREAD_COMMAND.folder.create, projectId: folderProjectId }),
    );
    expect(folderTurnClient.startFirstTurn).not.toHaveBeenCalled();
  });

  const folderSettings = decodeFolderSettingsUpdated({
    kind: "settings-updated",
    settings: {
      defaultAccess: "auto-accept-edits",
      version: 1,
      updatedAt: "2026-07-26T09:45:00.000Z",
    },
  }).settings;

  it("starts a folder thread at the level chosen for it, and leaves the next one at its Project's", async () => {
    const user = userEvent.setup();
    const { folderThreadClient, folderTurnClient } = makeFolderThreadClients();
    render(
      <App
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects({
          active: [
            workProjectSummary({
              bindingRevisionId: scratchBindingRevisionId,
              defaultPermissionMode: "ask-first",
            }),
          ],
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(folderDraftShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.click(await screen.findByRole("button", { name: "Access: Ask first" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Plan" }));
    await user.type(prompt, "Read the plan");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(folderThreadClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.create,
          projectId: folderProjectId,
          access: "plan",
        }),
      ),
    );
    await waitFor(() => expect(folderTurnClient.startFirstTurn).toHaveBeenCalledOnce());
    await pressCompose(user, "New thread");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Strategy Docs/,
      }),
    );
    expect(await screen.findByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Ask first",
    );
  });

  it("keeps the level picked for a folder draft with it: in Saved drafts, after a refused start and back", async () => {
    const user = userEvent.setup();
    const { folderThreadClient, folderTurnClient } = makeFolderThreadClients();
    folderThreadClient.execute.mockRejectedValueOnce(
      new FolderThreadClientFailure("Work Project binding changed.", 409),
    );
    render(
      <App
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects({
          active: [
            workProjectSummary({
              bindingRevisionId: scratchBindingRevisionId,
              defaultPermissionMode: "ask-first",
            }),
          ],
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(folderDraftShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const access = () => screen.findByRole("button", { name: /^Access:/ });
    const prompt = () => screen.getByRole("textbox", { name: "First message" });
    const text = "Read the plan";
    await user.click(await access());
    await user.click(await screen.findByRole("menuitemradio", { name: "Plan" }));
    await user.type(prompt(), text);
    await chooseFromPlus(user, "Save draft");
    await waitFor(() => expect(disk.saved.size).toBe(1));
    // The draft took its level along; the next one starts at its Project's.
    await waitFor(() => expect(prompt()).toHaveValue(""));
    await waitFor(async () => expect(await access()).toHaveAccessibleName("Access: Ask first"));

    const openSaved = async () => {
      const saved = within(await screen.findByRole("region", { name: "Saved drafts" }));
      await user.click(saved.getByRole("button", { name: `Draft: ${text}, in Strategy Docs` }));
      await waitFor(() => expect(prompt()).toHaveValue(text));
      await waitFor(async () => expect(await access()).toHaveAccessibleName("Access: Plan"));
      await user.click(screen.getByRole("button", { name: "Create thread" }));
    };
    await openSaved();
    await restoreToSavedDrafts(user, "work", text);
    await openSaved();
    await waitFor(() => expect(folderThreadClient.execute).toHaveBeenCalledTimes(2));
    for (const [command] of folderThreadClient.execute.mock.calls)
      expect(command).toMatchObject({ kind: THREAD_COMMAND.folder.create, access: "plan" });
  });

  it("sends the default the folder composer shows, and starts nothing before it is known", async () => {
    const user = userEvent.setup();
    const { folderThreadClient, folderTurnClient } = makeFolderThreadClients();
    const settings = Promise.withResolvers<typeof folderSettings>();
    render(
      <App
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={folderProjects({
          active: [workProjectSummary({ bindingRevisionId: scratchBindingRevisionId })],
        })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(folderDraftShellBootstrap())}
        folderThreadClient={{ ...folderThreadClient, settings: () => settings.promise } as never}
        folderTurnClient={folderTurnClient as never}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    expect(screen.queryByRole("button", { name: /^Access:/ })).toBeNull();
    await user.type(prompt, "Read the plan");
    await user.click(screen.getByRole("button", { name: "Create thread" }));
    await waitFor(() =>
      expect(shownNotice()).toHaveTextContent(
        "Threads are still loading on this computer. Try again in a moment.",
      ),
    );
    expect(folderThreadClient.execute).not.toHaveBeenCalled();
    expect(prompt).toHaveValue("Read the plan");

    await act(async () => settings.resolve(folderSettings));
    expect(await screen.findByRole("button", { name: /^Access:/ })).toHaveAccessibleName(
      "Access: Accept edits",
    );
    await user.click(screen.getByRole("button", { name: "Retry creating thread" }));
    await waitFor(() =>
      expect(folderThreadClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.create,
          access: "auto-accept-edits",
        }),
      ),
    );
  });

  it("starts a folder thread with No Project in a scratch folder, surfaces a non-blocking warning, and hides the scratch Project from pickers", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const activeProjects: ProjectBootstrap["active"][number][] = [workProjectSummary({})];
    const scratchWarning = "Scratch root sits inside a Git repository; Work will ignore Git here.";
    const createScratchProject = vi.fn(
      async (input: {
        readonly projectId: ProjectId;
        readonly title: string;
      }): Promise<{ readonly project: FolderProject; readonly warning: string }> => {
        const scratchSummary = workProjectSummary({
          id: input.projectId,
          name: input.title,
          origin: "scratch",
          rank: "0/2" as ProjectBootstrap["active"][number]["rank"],
          binding: { canonicalRoot: "/Users/example/Octant/Work/2026-12-11-plan-offsite" },
          bindingRevisionId: scratchBindingRevisionId,
        });
        activeProjects.push(scratchSummary);
        return {
          project: {
            id: input.projectId,
            type: "work",
            name: input.title,
            origin: "scratch",
            lifecycle: "active",
            pinned: false,
            rank: scratchSummary.rank,
            version: 1 as AggregateVersion,
            createdAt: scratchSummary.createdAt,
            updatedAt: scratchSummary.updatedAt,
            binding: { canonicalRoot: "/Users/example/Octant/Work/2026-12-11-plan-offsite" },
            bindingHistory: [
              {
                revisionId: scratchBindingRevisionId,
                revision: 1,
                currentBinding: {
                  canonicalRoot: "/Users/example/Octant/Work/2026-12-11-plan-offsite",
                },
                actor: {
                  kind: "local-user",
                  actorId: "00000000-0000-4000-8000-000000000812" as never,
                },
                changedAt: scratchSummary.createdAt,
              },
            ],
          },
          warning: scratchWarning,
        };
      },
    );
    const baseProjects = folderProjects();
    const projectClient: ProjectClient = {
      ...baseProjects,
      bootstrap: vi.fn(async () => ({
        active: [...activeProjects],
        archived: [],
        availability: activeProjects.map((project) => ({
          projectId: project.id,
          observedAt: project.updatedAt,
          status: "available" as const,
        })),
        memory: [],
      })),
      createScratchProject,
    };
    const { folderThreadClient, folderTurnClient } = makeFolderThreadClients();

    render(
      <App
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectClient}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workUnboundShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
      />,
    );
    await act(() => vi.dynamicImportSettled());

    // Leave the folder from a folder draft so this still exercises Work's scratch path.
    await user.click(await screen.findByRole("button", { name: "New thread in Strategy Docs" }));
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "Project: Strategy Docs" }));
    const options = await screen.findByRole("listbox", { name: "Project options" });
    await user.click(within(options).getByRole("option", { name: /No Project/ }));
    await screen.findByRole("button", { name: "Project: No Project" });

    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Plan offsite agenda");
    await user.click(screen.getByRole("button", { name: "Create thread" }));

    await waitFor(() => expect(createScratchProject).toHaveBeenCalledOnce());
    const scratchArg = createScratchProject.mock.calls[0]?.[0];
    expect(scratchArg?.title).toBe("Plan offsite agenda");
    expect(projectClient.executeProject).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "ensure-default-project" }),
    );
    await waitFor(() =>
      expect(folderThreadClient.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: THREAD_COMMAND.folder.create,
          projectId: scratchArg?.projectId,
          bindingRevisionId: scratchBindingRevisionId,
          title: "Plan offsite agenda",
        }),
      ),
    );
    await waitFor(() => expect(folderTurnClient.startFirstTurn).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect([...disk.recovered.values()].some((record) => record.firstSend)).toBe(false),
    );

    // The first folder thread loads its composer on demand.
    await act(() => vi.dynamicImportSettled());
    expect(await screen.findByText(scratchWarning, {}, { timeout: 8000 })).toBeVisible();

    // The scratch Project stays hidden from New thread's Project picker.
    await pressCompose(user, "New thread");
    const nextDialog = await screen.findByRole("dialog", { name: "Start a thread in" });
    expect(within(nextDialog).getByRole("option", { name: /Strategy Docs/ })).toBeVisible();
    expect(within(nextDialog).queryByRole("option", { name: /Plan offsite agenda/ })).toBeNull();
  });

  it("groups scratch-Project threads under No Project, keeps default-folder Projects intact, promotes via Turn into Project with Git, and surfaces promotion refusals without mutating state", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const defaultFolderProject = workProjectSummary({
      id: defaultWorkProjectId,
      name: "Work",
      origin: "default-folder",
      rank: "0/1" as ProjectBootstrap["active"][number]["rank"],
      binding: { canonicalRoot: "/Users/example/Octant/Work" },
    });
    const scratchSummary = workProjectSummary({
      id: scratchProjectId,
      name: "Draft Q3 launch brief",
      origin: "scratch",
      pinned: false,
      rank: "0/2" as ProjectBootstrap["active"][number]["rank"],
      binding: { canonicalRoot: "/Users/example/Octant/Work/2026-12-11-draft-q3-launch-brief" },
      bindingRevisionId: scratchBindingRevisionId,
    });
    const activeProjects: ProjectBootstrap["active"][number][] = [
      defaultFolderProject,
      scratchSummary,
    ];
    let shouldRefusePromote = true;
    const executedCommands: ProjectCommand[] = [];
    const promoteScratchProject = vi.fn(
      async (input: {
        readonly projectId: ProjectId;
        readonly expectedVersion: AggregateVersion;
        readonly name: string;
        readonly initializeGit?: true;
      }): Promise<FolderProject> => {
        if (shouldRefusePromote) {
          throw new ProjectClientFailure({
            category: "invalid",
            message: "git init failed: directory is read-only.",
          });
        }
        const index = activeProjects.findIndex(
          (candidate) => String(candidate.id) === String(input.projectId),
        );
        const promotedSummary = workProjectSummary({
          id: input.projectId,
          name: input.name,
          version: 2 as AggregateVersion,
          rank: "0/2" as ProjectBootstrap["active"][number]["rank"],
          binding: { canonicalRoot: "/Users/example/Octant/Work/2026-12-11-draft-q3-launch-brief" },
          bindingRevisionId: scratchBindingRevisionId,
        });
        if (index >= 0) activeProjects[index] = promotedSummary;
        return {
          id: input.projectId,
          type: "work",
          name: input.name,
          lifecycle: "active",
          pinned: false,
          rank: promotedSummary.rank,
          version: 2 as AggregateVersion,
          createdAt: promotedSummary.createdAt,
          updatedAt: promotedSummary.updatedAt,
          binding: promotedSummary.binding,
          bindingHistory: [
            {
              revisionId: scratchBindingRevisionId,
              revision: 1,
              currentBinding: promotedSummary.binding,
              actor: {
                kind: "local-user",
                actorId: "00000000-0000-4000-8000-000000000812" as never,
              },
              changedAt: promotedSummary.createdAt,
            },
          ],
        };
      },
    );
    const baseProjects = folderProjects();
    const projectClient: ProjectClient = {
      ...baseProjects,
      bootstrap: vi.fn(async () => ({
        active: [...activeProjects],
        archived: [],
        availability: activeProjects.map((project) => ({
          projectId: project.id,
          observedAt: project.updatedAt,
          status: "available" as const,
        })),
        memory: [],
      })),
      executeProject: vi.fn(async (command: ProjectCommand): Promise<ProjectCommandResult> => {
        executedCommands.push(command);
        if (command.kind === "change-work-project-developer-tools") {
          const index = activeProjects.findIndex(
            (candidate) => String(candidate.id) === String(command.projectId),
          );
          const current = index >= 0 ? activeProjects[index] : undefined;
          if (current?.type === "work") {
            const developerTools = {
              enabled: command.enabled,
              changedBy: {
                kind: "local-user" as const,
                actorId: "00000000-0000-4000-8000-000000000812" as never,
              },
              changedAt: current.updatedAt,
            };
            activeProjects[index] = {
              ...current,
              version: 3 as AggregateVersion,
              developerTools,
            };
            return {
              kind: "work-project-developer-tools-changed",
              project: {
                id: current.id,
                type: "work",
                name: current.name,
                lifecycle: "active",
                pinned: current.pinned,
                rank: current.rank,
                version: 3 as AggregateVersion,
                createdAt: current.createdAt,
                updatedAt: current.updatedAt,
                developerTools,
                binding: current.binding,
                bindingHistory: [
                  {
                    revisionId: scratchBindingRevisionId,
                    revision: 1,
                    currentBinding: current.binding,
                    actor: {
                      kind: "local-user",
                      actorId: "00000000-0000-4000-8000-000000000812" as never,
                    },
                    changedAt: current.createdAt,
                  },
                ],
              },
            };
          }
        }
        return baseProjects.executeProject(command);
      }),
      promoteScratchProject,
    };
    const { folderThreadClient, folderTurnClient } = makeFolderThreadClients([
      makeFolderThread(existingDefaultThreadId, defaultWorkProjectId, "Existing default thread"),
      makeFolderThread(scratchThreadId, scratchProjectId, "Draft Q3 launch brief"),
    ]);

    render(
      <App
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectClient}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(workUnboundShellBootstrap())}
        folderThreadClient={folderThreadClient as never}
        folderTurnClient={folderTurnClient as never}
      />,
    );
    await act(() => vi.dynamicImportSettled());

    // Existing default-folder folder Project stays intact; scratch thread groups under No Project.
    const sidebar = await screen.findByRole("complementary");
    expect(await within(sidebar).findByRole("button", { name: /Collapse Work/ })).toBeVisible();
    const defaultThreadButton = within(sidebar).getByRole("button", {
      name: /^Existing default thread/,
    });
    expect(defaultThreadButton).toBeVisible();
    expect(within(sidebar).getByRole("button", { name: /Collapse No Project/ })).toBeVisible();
    const scratchThreadButton = within(sidebar).getByRole("button", {
      name: /^Draft Q3 launch brief/,
    });
    expect(scratchThreadButton).toBeVisible();

    // Ordinary folder Project thread does not offer Turn into Project.
    const defaultRow = defaultThreadButton.closest(".sidebar-navigation__thread-row");
    if (!(defaultRow instanceof HTMLElement)) throw new Error("Expected default thread row");
    await user.click(within(defaultRow).getByRole("button", { name: "Thread actions" }));
    expect(screen.queryByRole("menuitem", { name: "Turn into Project…" })).toBeNull();
    await user.keyboard("{Escape}");

    // Scratch thread offers Turn into Project.
    const scratchRow = scratchThreadButton.closest(".sidebar-navigation__thread-row");
    if (!(scratchRow instanceof HTMLElement)) throw new Error("Expected scratch thread row");
    await user.click(within(scratchRow).getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Turn into Project…" }));
    await act(() => vi.dynamicImportSettled());

    const dialog = await screen.findByRole("dialog", { name: "Turn into Project" });
    const nameInput = within(dialog).getByLabelText("Project name");
    expect(nameInput).toHaveValue("Draft Q3 launch brief");
    const gitCheckbox = within(dialog).getByRole("checkbox", { name: "Initialise Git" });
    expect(gitCheckbox).not.toBeChecked();

    await user.clear(nameInput);
    await user.type(nameInput, "Q3 Launch");
    await user.click(gitCheckbox);
    await user.click(within(dialog).getByRole("button", { name: "Turn into Project" }));

    // Refusal is surfaced inline without closing the dialog or mutating sidebar grouping.
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "git init failed: directory is read-only.",
    );
    expect(within(sidebar).queryByRole("button", { name: /Collapse Q3 Launch/ })).toBeNull();

    // Retry succeeds: promotes the scratch Project, enables Developer tools at the promoted version,
    // and moves the thread into the new named folder Project out of No Project.
    shouldRefusePromote = false;
    await user.click(within(dialog).getByRole("button", { name: "Turn into Project" }));

    await waitFor(() =>
      expect(promoteScratchProject).toHaveBeenLastCalledWith({
        projectId: scratchProjectId,
        expectedVersion: 1,
        name: "Q3 Launch",
        initializeGit: true,
      }),
    );
    await waitFor(() =>
      expect(executedCommands).toContainEqual({
        kind: "change-work-project-developer-tools",
        projectId: scratchProjectId,
        expectedVersion: 2,
        enabled: true,
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Turn into Project" })).toBeNull(),
    );
    expect(
      await within(sidebar).findByRole("button", { name: /Collapse Q3 Launch/ }),
    ).toBeVisible();
    expect(within(sidebar).queryByRole("button", { name: /Collapse No Project/ })).toBeNull();
    expect(within(sidebar).getByRole("button", { name: /^Draft Q3 launch brief/ })).toBeVisible();
  });

  it("leaves a newer draft's text, error state and submission count intact when an earlier slow Chat create fails late", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const folderlessApi = chats();
    let rejectFirstCreate: ((reason?: unknown) => void) | undefined;
    let createCalls = 0;
    const originalExecute = folderlessApi.execute;
    folderlessApi.execute = vi.fn<typeof originalExecute>(async (command) => {
      if (command.kind === THREAD_COMMAND.text.create) {
        createCalls += 1;
        if (createCalls === 1) {
          return new Promise((_, reject) => {
            rejectFirstCreate = reject;
          });
        }
      }
      return originalExecute(command);
    });

    render(
      <App
        folderlessThreadClient={folderlessApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoMemoryProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());

    await user.click(await screen.findByRole("button", { name: "New thread in Planning" }));
    await act(() => vi.dynamicImportSettled());
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "First slow prompt");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(createCalls).toBe(1));

    // Start a brand-new draft in another Project while the first create is still pending.
    await user.click(screen.getByRole("button", { name: "New thread in Site" }));
    const newerPrompt = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(newerPrompt).toHaveValue(""));
    await user.type(newerPrompt, "Second fresher prompt");
    expect(newerPrompt).toHaveValue("Second fresher prompt");

    // The earlier slow create now rejects late: it must not overwrite the newer
    // draft's text, surface a stale refusal over it, or trigger a second send.
    await act(async () => {
      rejectFirstCreate?.(
        new FolderlessThreadClientFailure({ category: "invalid", message: "Stale create refused" }),
      );
      await Promise.resolve();
    });

    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
      "Second fresher prompt",
    );
    expect(screen.queryByText(/Stale create refused/)).toBeNull();
    expect(createCalls).toBe(1);
  });

  it("drops coordinator state from a later ordinary Code draft so its create payload stays ordinary", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const codeApi = codesRecordingCreates();
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    // Open a coordinator draft in Octant and type into it.
    await user.keyboard("{Control>}{Alt>}c{/Alt}{/Control}");
    await user.click(
      within(await screen.findByRole("dialog", { name: /Start a coordinator in/ })).getByRole(
        "option",
        { name: /Octant/ },
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Coordinator words",
    );

    // Start an ordinary draft in Octant: coordinator must reset and stay off on send.
    await user.click(await screen.findByRole("button", { name: "New thread in Octant" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
        "aria-pressed",
        "false",
      ),
    );
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Ordinary task payload",
    );
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(
        codeApi.execute.mock.calls.some(
          ([command]) =>
            command.kind === THREAD_COMMAND.checkout.create ||
            command.kind === THREAD_COMMAND.checkout.createManaged,
        ),
      ).toBe(true),
    );
    expect(
      codeApi.execute.mock.calls.some(
        ([command]) => command.kind === "set-code-thread-coordinator",
      ),
    ).toBe(false);
    expect([...disk.saved.values()].map((entry) => entry.draft.text)).toContain(
      "Coordinator words",
    );
  });

  it("preserves unsent text and file attachments across supersession during keep and window reload", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const baseProjects = projectBootstrap();
    const octant = baseProjects.active[0];
    if (octant === undefined) throw new Error("Missing fixture project");
    const twoCodeProjects: ProjectBootstrap = {
      ...baseProjects,
      active: [
        octant,
        {
          ...octant,
          id: otherProjectId,
          name: "Site",
          pinned: true,
        },
      ] as ProjectBootstrap["active"],
      availability: [],
    };
    const shell = client(checkoutDraftShellBootstrap(projectId));
    const codeApi = codesRecordingCreates();
    const projectApi = projects(twoCodeProjects);
    const first = render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shell}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());

    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Draft with attachment");
    const attachment = new File(["spec-notes"], "diagram.md", { type: "text/markdown" });
    await user.upload(screen.getByLabelText("Choose attachment file"), attachment);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remove diagram.md" })).toBeVisible(),
    );
    await waitFor(() =>
      expect(
        [...disk.recovered.values()].some(
          (record) =>
            record.draft.text === "Draft with attachment" && record.draft.files.length === 1,
        ),
      ).toBe(true),
    );

    // Pause keep right after it commits to saved drafts and deletes open recovery.
    let notifyCommitted!: () => void;
    let releaseKeep!: () => void;
    const committed = new Promise<void>((resolve) => {
      notifyCommitted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseKeep = resolve;
    });
    disk.holdNextKeep = { onCommitted: notifyCommitted, gate };

    // Start a transition that triggers keep on Octant's draft.
    await user.click(await screen.findByRole("button", { name: "New thread in Site" }));
    await committed;
    expect(disk.saved.size).toBe(1);
    expect(disk.recovered.size).toBe(0);

    // Supersede the in-flight keep with a Project switch in the composer
    // (advances transition ownership without writing a replacement keep or
    // recovery record), then settle the delayed keep.
    await user.click(screen.getByRole("button", { name: "Project: Octant" }));
    await user.click(
      within(await screen.findByRole("listbox", { name: "Project options" })).getByRole("option", {
        name: /^Site/,
      }),
    );
    await act(async () => {
      releaseKeep();
      await Promise.resolve();
    });
    // Keep deleted open recovery, so the committed saved entry must survive.
    expect(disk.saved.size).toBe(1);
    expect(disk.recovered.size).toBe(0);

    // Reload the window with a fresh windowId: the draft text AND attachment
    // must still be durably saved and restorable from Saved drafts.
    first.unmount();
    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{
          serverUrl: "http://127.0.0.1:13773",
          windowId: decodeWindowId("00000000-0000-4000-8000-000000000699"),
        }}
        projectClient={projectApi}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shell}
      />,
    );
    await act(() => vi.dynamicImportSettled());

    const keptRow = await within(
      await screen.findByRole("region", { name: "Saved drafts" }),
    ).findByRole("button", { name: /^Draft: Draft with attachment/ });
    await user.click(keptRow);
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue(
        "Draft with attachment",
      ),
    );
    expect(await screen.findByRole("button", { name: "Remove diagram.md" })).toBeVisible();
  });

  it("keeps a new coordinator draft's metadata intact when an earlier delayed start-and-stay Code create resolves", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const baseCode = codesRecordingCreates();
    let releaseFirstCreate!: () => void;
    const firstCreateGate = new Promise<void>((resolve) => {
      releaseFirstCreate = resolve;
    });
    let createCalls = 0;
    let createdThread: Record<string, unknown> | undefined;
    const execute = vi.fn(async (command: { readonly kind: string } & Record<string, unknown>) => {
      if (command.kind === THREAD_COMMAND.checkout.create) {
        createCalls += 1;
        if (createCalls === 1) {
          await firstCreateGate;
        }
        createdThread = command.thread as Record<string, unknown>;
        return { kind: "thread-created", thread: command.thread } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.createManaged) {
        createCalls += 1;
        if (createCalls === 1) {
          await firstCreateGate;
        }
        const thread = {
          id: command.threadId,
          projectId: command.projectId,
          bindingRevisionId: "30000000-0000-4000-8000-000000000099",
          repositoryId: `repo_${"a".repeat(64)}`,
          checkoutId: "40000000-0000-4000-8000-000000000001",
          title: command.title,
          lifecycle: "active",
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          executionPolicy: command.executionPolicy,
          permissionPersistence: command.permissionPersistence,
          deliveryTarget: {
            branchIntent: "development",
            remoteName: "origin",
            proposedBaseRepository: "local/Octant",
            proposedBaseBranch: "development",
            outcomeKind: "local-implementation",
            confirmedAt: "2026-07-21T12:00:00.000Z",
          },
          version: 1,
          createdAt: "2026-07-21T12:00:00.000Z",
          updatedAt: "2026-07-21T12:00:00.000Z",
        };
        createdThread = thread;
        return {
          kind: "managed-thread-created",
          thread,
          checkout: {
            id: "40000000-0000-4000-8000-000000000001",
            repositoryId: `repo_${"a".repeat(64)}`,
            kind: "managed-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-07-21T12:00:00.000Z",
          },
        } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.setCoordinator) {
        return {
          kind: "thread-updated",
          thread: { ...(createdThread ?? {}), coordinator: true, version: 2 },
        } as never;
      }
      return baseCode.execute(command as never);
    });
    const codeApi = {
      ...baseCode,
      execute,
    } as unknown as import("@octant/client-runtime/checkout-thread-client").CheckoutThreadClient & {
      readonly execute: typeof execute;
    };

    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());

    // Start a coordinator draft and submit it in the background with start-and-stay (⌘↩).
    const coordinatorButton = await screen.findByRole("button", { name: "Coordinator" });
    await user.click(coordinatorButton);
    expect(coordinatorButton).toHaveAttribute("aria-pressed", "true");
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Background coordinator start");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(createCalls).toBe(1));

    // Before the delayed background create resolves, open a brand-new coordinator draft.
    await user.keyboard("{Control>}{Alt>}c{/Alt}{/Control}");
    await user.click(
      within(await screen.findByRole("dialog", { name: /Start a coordinator in/ })).getByRole(
        "option",
        { name: /Octant/ },
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );

    // Now let the earlier delayed background create resolve.
    await act(async () => {
      releaseFirstCreate();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(codeApi.execute.mock.calls.map(([command]) => command.kind)).toContain(
        THREAD_COMMAND.checkout.setCoordinator,
      ),
    );

    // The newly opened coordinator draft MUST still have Coordinator enabled.
    expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it.each([
    { name: "sends the places after the role and before the first message", refuses: false },
    { name: "keeps the first message when the host refuses the places", refuses: true },
  ])("starts a coordinator across Projects: $name", async ({ refuses }) => {
    const user = userEvent.setup();
    const base = codesRecordingCreates();
    const startTurn = vi.fn(async () => ({ kind: "accepted" }));
    let thread: Record<string, unknown> = {};
    const execute = vi.fn(async (command: { readonly kind: string } & Record<string, unknown>) => {
      if (
        command.kind === THREAD_COMMAND.checkout.create ||
        command.kind === THREAD_COMMAND.checkout.createManaged
      ) {
        if (command.kind === THREAD_COMMAND.checkout.create) {
          thread = command.thread as Record<string, unknown>;
          return { kind: "thread-created", thread } as never;
        }
        const checkoutId = "40000000-0000-4000-8000-000000000001";
        const repositoryId = `repo_${"a".repeat(64)}`;
        thread = {
          id: command.threadId,
          projectId: command.projectId,
          bindingRevisionId: "30000000-0000-4000-8000-000000000099",
          repositoryId,
          checkoutId,
          title: command.title,
          lifecycle: "active",
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          executionPolicy: command.executionPolicy,
          permissionPersistence: command.permissionPersistence,
          version: 1,
          createdAt: "2026-07-21T12:00:00.000Z",
          updatedAt: "2026-07-21T12:00:00.000Z",
        };
        return {
          kind: "managed-thread-created",
          thread,
          checkout: {
            id: checkoutId,
            repositoryId,
            kind: "managed-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-07-21T12:00:00.000Z",
          },
        } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.setCoordinator) {
        thread = { ...thread, coordinator: true, version: 2 };
        return { kind: "thread-updated", thread } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.setCoordinatorScope) {
        if (refuses) throw { category: "invalid", message: "Site was archived." };
        thread = { ...thread, version: 3 };
        return { kind: "thread-updated", thread } as never;
      }
      return base.execute(command as never);
    });
    const [octant] = projectBootstrap().active;
    if (octant === undefined) throw new Error("The fixture lists no Project.");
    const active = [
      octant,
      { ...octant, id: siteProjectId, name: "Site", pinned: false },
    ] as ProjectBootstrap["active"];
    render(
      <App
        checkoutThreadClient={
          {
            ...base,
            execute,
            putEvidence: vi.fn(async () => ({ digest: "d".repeat(64) })),
            executeOperation: startTurn,
            thread: vi.fn(async () => ({
              thread,
              checkout: { id: thread.checkoutId },
              lastSequence: 0,
            })),
          } as unknown as typeof base
        }
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), active, availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "Coordinator" }));
    await user.click(await screen.findByRole("button", { name: "Projects & folders" }));
    await act(() => vi.dynamicImportSettled());
    const dialog = await screen.findByRole("dialog", { name: "Projects & folders" });
    await user.click(within(dialog).getByRole("checkbox", { name: "Site" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the release",
    );
    // The turn is the only operation this start sends, and it comes last.
    await user.keyboard("{Enter}");

    const sent = () => execute.mock.calls.map(([command]) => command);
    await waitFor(() =>
      expect(sent().map((command) => command.kind)).toContain(
        THREAD_COMMAND.checkout.setCoordinatorScope,
      ),
    );
    const kinds = sent().map((command) => command.kind);
    expect(kinds.indexOf(THREAD_COMMAND.checkout.setCoordinator)).toBeLessThan(
      kinds.indexOf(THREAD_COMMAND.checkout.setCoordinatorScope),
    );
    expect(
      sent().find((command) => command.kind === THREAD_COMMAND.checkout.setCoordinatorScope),
    ).toMatchObject({
      expectedVersion: 2,
      places: { projectIds: [siteProjectId], folders: [] },
    });
    if (refuses) {
      expect(
        await screen.findAllByText(/The coordinator was created for its home Project only/),
      ).not.toHaveLength(0);
      expect(startTurn).not.toHaveBeenCalled();
      // The words go back into that thread's draft, and still nothing is sent.
      await user.click(await screen.findByRole("button", { name: "Restore draft" }));
      await waitFor(() =>
        expect(
          [...disk.recovered.values()].map(({ draft, firstSend, location }) => [
            draft.text,
            location.threadId,
            firstSend,
          ]),
        ).toContainEqual(["Plan the release", thread.id, undefined]),
      );
      expect(startTurn).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(startTurn).toHaveBeenCalledOnce());
    }
  });

  it("ignores a late Project selection binding once a newer draft replaces the initiating draft", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const baseProjects = projectBootstrap();
    const octant = baseProjects.active[0];
    if (octant === undefined) throw new Error("Missing fixture project");
    const twoCodeProjects: ProjectBootstrap = {
      ...baseProjects,
      active: [
        octant,
        {
          ...octant,
          id: otherProjectId,
          name: "Site",
          pinned: true,
        },
      ] as ProjectBootstrap["active"],
      availability: [],
    };
    const shell = client(checkoutDraftShellBootstrap(projectId));
    let releaseSlowProjectBind!: () => void;
    const slowProjectBindGate = new Promise<void>((resolve) => {
      releaseSlowProjectBind = resolve;
    });
    let delayedSiteBind = false;
    const originalExecute = shell.execute;
    shell.execute = vi.fn(async (command) => {
      if (
        command.kind === "apply-workspace-operation" &&
        (command.operation.kind === "open-surface" ||
          command.operation.kind === "switch-project-surface") &&
        command.operation.surface.kind === "draft-thread" &&
        command.operation.surface.projectId === otherProjectId &&
        !delayedSiteBind
      ) {
        delayedSiteBind = true;
        await slowProjectBindGate;
      }
      return originalExecute(command);
    });

    render(
      <App
        checkoutThreadClient={codesRecordingCreates()}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoCodeProjects)}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={shell}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());

    // Choose Site from the composer's Project menu while its openDraftThread binding stalls.
    await user.click(await screen.findByRole("button", { name: "Project: Octant" }));
    await user.click(
      within(await screen.findByRole("listbox", { name: "Project options" })).getByRole("option", {
        name: /^Site/,
      }),
    );
    await waitFor(() => expect(delayedSiteBind).toBe(true));

    // Replace the draft with a fresh coordinator draft in Octant before Site's binding finishes.
    await user.keyboard("{Control>}{Alt>}c{/Alt}{/Control}");
    await user.click(
      within(await screen.findByRole("dialog", { name: /Start a coordinator in/ })).getByRole(
        "option",
        { name: /Octant/ },
      ),
    );

    // Release the stale Site binding: it must NOT overwrite Octant or mutate coordinator state
    // once the queued Octant coordinator draft finishes opening.
    await act(async () => {
      releaseSlowProjectBind();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Project: Octant" })).toBeVisible(),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
  });

  it("preserves coordinator limits edited in the same composer while a background start-and-stay create resolves", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const baseCode = codesRecordingCreates();
    let releaseFirstCreate!: () => void;
    const firstCreateGate = new Promise<void>((resolve) => {
      releaseFirstCreate = resolve;
    });
    let createCalls = 0;
    let createdThread: Record<string, unknown> | undefined;
    const execute = vi.fn(async (command: { readonly kind: string } & Record<string, unknown>) => {
      if (command.kind === THREAD_COMMAND.checkout.create) {
        createCalls += 1;
        if (createCalls === 1) {
          await firstCreateGate;
        }
        createdThread = command.thread as Record<string, unknown>;
        return { kind: "thread-created", thread: command.thread } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.createManaged) {
        createCalls += 1;
        if (createCalls === 1) {
          await firstCreateGate;
        }
        const thread = {
          id: command.threadId,
          projectId: command.projectId,
          bindingRevisionId: "30000000-0000-4000-8000-000000000099",
          repositoryId: `repo_${"a".repeat(64)}`,
          checkoutId: "40000000-0000-4000-8000-000000000001",
          title: command.title,
          lifecycle: "active",
          providerInstanceId: command.providerInstanceId,
          modelId: command.modelId,
          executionPolicy: command.executionPolicy,
          permissionPersistence: command.permissionPersistence,
          deliveryTarget: {
            branchIntent: "development",
            remoteName: "origin",
            proposedBaseRepository: "local/Octant",
            proposedBaseBranch: "development",
            outcomeKind: "local-implementation",
            confirmedAt: "2026-07-21T12:00:00.000Z",
          },
          version: 1,
          createdAt: "2026-07-21T12:00:00.000Z",
          updatedAt: "2026-07-21T12:00:00.000Z",
        };
        createdThread = thread;
        return {
          kind: "managed-thread-created",
          thread,
          checkout: {
            id: "40000000-0000-4000-8000-000000000001",
            repositoryId: `repo_${"a".repeat(64)}`,
            kind: "managed-worktree",
            availability: "available",
            head: { kind: "branch", name: "development", oid: "a".repeat(40) },
            observedAt: "2026-07-21T12:00:00.000Z",
          },
        } as never;
      }
      if (command.kind === THREAD_COMMAND.checkout.setCoordinator) {
        return {
          kind: "thread-updated",
          thread: { ...(createdThread ?? {}), coordinator: true, version: 2 },
        } as never;
      }
      return baseCode.execute(command as never);
    });
    const codeApi = {
      ...baseCode,
      execute,
    } as unknown as import("@octant/client-runtime/checkout-thread-client").CheckoutThreadClient & {
      readonly execute: typeof execute;
    };

    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutDraftShellBootstrap(projectId))}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());

    // Start a coordinator draft and submit it in the background with start-and-stay (⌘↩).
    const coordinatorButton = await screen.findByRole("button", { name: "Coordinator" });
    await user.click(coordinatorButton);
    expect(coordinatorButton).toHaveAttribute("aria-pressed", "true");
    const prompt = await screen.findByRole("textbox", { name: "First message" });
    await user.type(prompt, "Background coordinator start");
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(createCalls).toBe(1));

    // Stay in the same composer and edit coordinator limits while the background create is in flight.
    await user.click(await screen.findByRole("button", { name: "Limits" }));
    await act(() => vi.dynamicImportSettled());
    const limitsDialog = await screen.findByRole("dialog", { name: "Coordinator limits" });
    await user.click(
      within(limitsDialog).getByRole("button", { name: "Increase Check-ins an hour" }),
    );
    await user.click(within(limitsDialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Limits" })).toHaveAttribute(
        "title",
        expect.stringContaining("31 check-ins an hour"),
      ),
    );

    // Release the delayed background create: it must NOT clear Coordinator or the newly edited limits.
    await act(async () => {
      releaseFirstCreate();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(codeApi.execute.mock.calls.map(([command]) => command.kind)).toContain(
        THREAD_COMMAND.checkout.setCoordinator,
      ),
    );

    expect(screen.getByRole("button", { name: "Coordinator" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Limits" })).toHaveAttribute(
      "title",
      expect.stringContaining("31 check-ins an hour"),
    );
  });

  it("delivers a pull request question from Code into Chat's draft while keeping Code's draft clean", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    const baseCode = codes();
    const prQuery = {
      projectId,
      repositoryOwner: "octant",
      repositoryName: "octant",
      number: 12,
    };
    const prListView = decodeCodeProjectPullRequestView({
      version: 1,
      query: { version: 1 },
      projects: [
        {
          kind: "connected",
          projectId,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          host: "github.com",
        },
      ],
      rows: [
        {
          projectId,
          projectName: "Octant",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 12,
          title: "List active pull requests",
          draft: false,
          state: "open",
          mergeability: "mergeable",
          author: "octocat",
          headBranch: "feature/manual-refresh",
          baseBranch: "development",
          updatedAt: "2026-08-22T07:00:00.000Z",
          checks: "passing",
          review: "approved",
          linkedThreads: [],
        },
      ],
      repositoriesTruncated: false,
      pullRequestsTruncated: false,
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const prDetailView = decodeCodeProjectPullRequestDetailView({
      version: 1,
      query: prQuery,
      detail: {
        state: "observed",
        freshness: "fresh",
        ambiguous: false,
        staleSections: [],
        number: 12,
        url: "https://github.com/octant/octant/pull/12",
        title: "List active pull requests",
        pullRequestState: "open",
        baseRepository: "octant/octant",
        baseBranch: "development",
        headRepository: "octant/octant",
        headBranch: "feature/manual-refresh",
        headSha: "9".repeat(40),
        author: "octocat",
        mergeability: "mergeable",
        matchesDeliveryBranch: false,
        description: "Adds manual refresh.",
        diff: "diff --git a/README.md b/README.md",
        diffTruncated: false,
        commits: [{ oid: "a".repeat(40), messageHeadline: "Refresh by hand", author: "octocat" }],
        files: [{ path: "src/refresh.ts", additions: 12, deletions: 3 }],
        checks: [{ name: "lint", state: "success" }],
        reviews: [{ author: "reviewer", state: "approved", body: "" }],
        comments: [],
      },
      freshness: { status: "fresh", lastSuccessfulRefreshAt: "2026-08-22T08:00:00.000Z" },
      linkedThreads: [],
      generatedAt: "2026-08-22T08:00:00.000Z",
    });
    const codeApi = {
      ...baseCode,
      queryProjectPullRequests: vi.fn(async () => prListView),
      queryProjectPullRequestDetail: vi.fn(async () => prDetailView),
    };

    render(
      <App
        checkoutThreadClient={codeApi}
        contextClient={contextClient()}
        folderlessThreadClient={chats()}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providersWithToolModel()}
        shellClient={client(checkoutShellBootstrap())}
      />,
    );
    await screen.findByRole("region", { name: "Workspace pane: Controller foundation" });

    // Open Pull requests while Code is active, open PR #12, and ask a question in Chat.
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: "Pull requests" }));
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByText("List active pull requests"));
    await act(() => vi.dynamicImportSettled());
    const askInput = await screen.findByRole("textbox", { name: "Ask about this pull request" });
    await user.type(askInput, "Does this touch auth middleware?{Enter}");
    await act(() => vi.dynamicImportSettled());

    // Chat must open with the PR question seeded in its composer.
    const chatPrompt = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() =>
      expect(chatPrompt).toHaveValue(
        [
          "Does this touch auth middleware?",
          "Pull request #12: List active pull requests",
          "https://github.com/octant/octant/pull/12",
        ].join("\n"),
      ),
    );

    // Returning to a Code draft must show a clean Code composer, not the PR question.
    await user.click(await screen.findByRole("button", { name: "New thread in Octant" }));
    await act(() => vi.dynamicImportSettled());
    const codePrompt = await screen.findByRole("textbox", { name: "First message" });
    expect(codePrompt).toHaveValue("");
  });

  it("ignores a delayed Tools off refusal after a newer Code draft submission produces its own error", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "all");
    let rejectToolsOff!: (error: unknown) => void;
    const toolsOffGate = new Promise<never>((_resolve, reject) => {
      rejectToolsOff = reject;
    });
    const folderlessApi = chats();
    let toolsOffCalls = 0;
    vi.mocked(folderlessApi.execute).mockImplementation(async (command) => {
      if (command.kind === THREAD_COMMAND.text.createToolsOff) {
        toolsOffCalls += 1;
        return toolsOffGate;
      }
      return chats().execute(command);
    });
    const baseCode = codes();
    const baseCodeBootstrap = baseCode.bootstrap;
    const codeApi = {
      ...baseCode,
      bootstrap: vi.fn(async () => {
        const value = await baseCodeBootstrap();
        return { ...value, settings: { ...value.settings, requireGitRepository: false } };
      }),
      execute: vi.fn(async () => {
        throw new CheckoutThreadClientFailure({
          category: "unavailable",
          message: "New code draft refusal",
        });
      }),
    };
    const { client: baseProviderApi } = troubleshootingAccount();
    const toolProviders = providersWithToolModel();
    const toolInstanceId = "90000000-0000-4000-8000-000000000002" as never;
    const providerApi = {
      ...baseProviderApi,
      bootstrap: vi.fn(async () => {
        const [direct, tool] = await Promise.all([
          baseProviderApi.bootstrap(),
          toolProviders.bootstrap(),
        ]);
        return {
          ...direct,
          instances: [
            ...direct.instances,
            ...tool.instances.map((item) => ({ ...item, id: toolInstanceId })),
          ],
          observedStates: [
            ...direct.observedStates,
            ...tool.observedStates.map((item) => ({ ...item, instanceId: toolInstanceId })),
          ],
        };
      }),
    };
    const shell = checkoutDraftShellBootstrap(projectId);

    render(
      <App
        checkoutThreadClient={codeApi as never}
        contextClient={contextClient()}
        folderlessThreadClient={folderlessApi}
        hostClient={hostClient() as never}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects({ ...projectBootstrap(), availability: [] })}
        projectWindowCapability={projectWindowCapability}
        providerClient={providerApi}
        shellClient={client({
          ...shell,
          settings: { ...shell.settings, textThreadsEnabled: true },
        })}
      />,
    );
    await backFromLaunchHome(user);
    await act(() => vi.dynamicImportSettled());

    // Switch to No Project so Tools off is available in the draft plus menu,
    // turn Tools off, and submit (deferred).
    await user.click(await screen.findByRole("button", { name: "Project: Octant" }));
    await user.click(
      within(await screen.findByRole("listbox", { name: "Project options" })).getByRole("option", {
        name: /^No Project/,
      }),
    );
    await screen.findByRole("button", { name: "Project: No Project" });
    await chooseFromPlus(user, "Turn tools off");
    await screen.findByRole("button", { name: "Tools off, turn tools on" });
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "First tools-off prompt",
    );
    await user.click(await screen.findByRole("button", { name: "Create thread" }));
    await waitFor(() => expect(toolsOffCalls).toBe(1));

    // Starting another thread while Tools off is still pending refuses until the
    // Tools off draft is turned off or discarded, then starting a fresh Code draft
    // in Octant supersedes the pending Tools off submission and records its own error.
    const sidebar = within(await screen.findByRole("complementary", { name: "Octant sidebar" }));
    await user.click(await sidebar.findByRole("button", { name: "New thread in Octant" }));
    await waitFor(() =>
      expect(shownNotice()).toHaveTextContent(
        "Send or discard your Tools off draft before starting another thread.",
      ),
    );
    await user.click(await screen.findByRole("button", { name: "Tools off, turn tools on" }));
    await user.click(await sidebar.findByRole("button", { name: "New thread in Octant" }));
    await act(() => vi.dynamicImportSettled());
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Replacement code prompt",
    );
    await user.click(await screen.findByRole("button", { name: "Create thread" }));
    await waitFor(() => expect(shownNotice()).toHaveTextContent("New code draft refusal"));

    // Resolve the stale Tools off refusal: it must NOT overwrite the newer Code draft's error.
    await act(async () => {
      rejectToolsOff(
        new FolderlessThreadClientFailure({
          category: "unavailable",
          message: "Old tools-off refusal",
        }),
      );
      await Promise.resolve();
    });
    expect(shownNotice()).toHaveTextContent("New code draft refusal");
    expect(shownNotice()).not.toHaveTextContent("Old tools-off refusal");
  });
});
