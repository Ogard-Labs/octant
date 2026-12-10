import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatClientFailure } from "@octant/client-runtime/chat-client";
import { applyWorkspaceOperation } from "@octant/domain";
import { decodeProjectId, type ProjectBootstrap } from "@octant/contracts/projects";
import type { ShellBootstrap } from "@octant/contracts/shell";
import { decodeWindowId } from "@octant/contracts/shell";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import {
  bootstrap,
  chatShellBootstrap,
  chats,
  client,
  codes,
  credentialHostOperations,
  projectBootstrap,
  projectId,
  projectWindowCapability,
  projects,
  providers,
  windowId,
  workProjects,
  workShellBootstrap,
} from "./App.test-fixtures";
import type { ComposerStashDraft, ComposerStashLocation } from "./composer/composerStashDraft";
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
const disk = vi.hoisted(() => ({
  saved: new Map<string, SavedComposerDraft>(),
  recovered: new Map<string, ComposerDraftRecovery>(),
  openWindows: new Set<string>(),
  listeners: new Set<() => void>(),
}));

vi.mock("./composer/composerStashStore", async () => {
  const { composerStashRecoveryKey, emptyComposerStashDraft, hasComposerStashContent } =
    await vi.importActual<typeof import("./composer/composerStashDraft")>(
      "./composer/composerStashDraft",
    );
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
    keep: async (location: ComposerStashLocation, draft: ComposerStashDraft) => {
      const entry = save(location, draft);
      disk.recovered.delete(composerStashRecoveryKey(location));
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
  return {
    createComposerStashStore: () => store,
    subscribeSavedComposerDrafts: (listener: () => void) => {
      disk.listeners.add(listener);
      return () => {
        disk.listeners.delete(listener);
      };
    },
    removePurgedComposerDrafts: async () => undefined,
    reconcileComposerStashPurges: async () => undefined,
    connectComposerStashWindow: (id: string, _client: unknown, signal: AbortSignal) => {
      disk.openWindows.add(id);
      signal.addEventListener("abort", () => disk.openWindows.delete(id), { once: true });
    },
    discardComposerNewTaskRecovery: (composerId: string, id?: string) =>
      store.discardNewTaskRecovery(composerId, id),
  };
});

// The sidebar's Drafts load on demand. Loaded first from inside a render, the
// module was handed the real store rather than this file's stand-in (seen with
// vitest 4.1), and listed nothing; loading it here, before any render, binds
// it to the stand-in like every other reader.
beforeAll(async () => {
  await import("./shell/SidebarDrafts");
});

beforeEach(() => {
  vi.stubGlobal("indexedDB", {});
});

afterEach(() => {
  cleanup();
  disk.saved.clear();
  disk.recovered.clear();
  disk.openWindows.clear();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

/** Code with nothing open: its start screen, where New thread lists the one Code Project. */
function codeHomeShellBootstrap(): ShellBootstrap {
  const value = bootstrap();
  return {
    ...value,
    workspace: applyWorkspaceOperation(value.workspace, { kind: "set-active-mode", mode: "code" }),
  };
}

const planningProjectId = decodeProjectId("00000000-0000-4000-8000-000000000808");
const siteProjectId = decodeProjectId("00000000-0000-4000-8000-000000000809");

/** Two Chat Projects, Planning and Site, each a row in the sidebar. */
function twoChatProjects(): ProjectBootstrap {
  const chatProject = (id: typeof siteProjectId, name: string, rank: string) =>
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
      chatProject(planningProjectId, "Planning", "0/1"),
      chatProject(siteProjectId, "Site", "0/2"),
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
  return screen.queryByRole("region", { name: "Drafts" });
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
  it("keeps a draft and lists it until it is sent", async () => {
    const user = userEvent.setup();
    const shell = client(chatShellBootstrap());
    const chatApi = chats();
    const first = render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={shell}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New chat");
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the offsite",
    );
    // The open draft is listed while it holds words.
    expect(
      await within(await screen.findByRole("region", { name: "Drafts" })).findByRole("button", {
        name: "Draft: Plan the offsite",
      }),
    ).toBeVisible();

    // The window closes and another opens: the draft is still listed there.
    await waitFor(() => expect(disk.recovered.size).toBe(1));
    first.unmount();
    render(
      <App
        chatClient={chatApi}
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
    const kept = await within(await screen.findByRole("region", { name: "Drafts" })).findByRole(
      "button",
      { name: "Draft: Plan the offsite" },
    );
    await user.click(kept);
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await waitFor(() => expect(composer).toHaveValue("Plan the offsite"));

    // Sent, it is a thread, and no longer a draft.
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        vi
          .mocked(chatApi.execute)
          .mock.calls.some(([command]) => command.kind === "create-chat-thread"),
      ).toBe(true),
    );
    await waitFor(() => expect(draftsSection()).toBeNull());
    expect(disk.saved.size).toBe(0);
  });

  it("keeps the draft when Chat refuses to create its thread, so it can be sent again", async () => {
    const user = userEvent.setup();
    const base = chats();
    const chatApi = {
      ...base,
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === "create-chat-thread") {
          throw new ChatClientFailure({ category: "unavailable", message: "Chat is busy." }, 503);
        }
        return base.execute(command);
      }),
    };
    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New chat");
    const composer = await screen.findByRole("textbox", { name: "First message" });
    await user.type(composer, "Plan the offsite");
    await waitFor(() => expect(disk.recovered.size).toBe(1));

    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        chatApi.execute.mock.calls.some(([command]) => command.kind === "create-chat-thread"),
      ).toBe(true),
    );

    // No thread was made, so the words, their row and their record all stay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Plan the offsite");
    expect(
      within(screen.getByRole("region", { name: "Drafts" })).getByRole("button", {
        name: "Draft: Plan the offsite",
      }),
    ).toBeVisible();
    expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toEqual([
      "Plan the offsite",
    ]);
  });

  it("keeps a newer draft started while an earlier Chat send is still in flight", async () => {
    const user = userEvent.setup();
    writeThreadArrangement("projects", undefined, globalThis, "work");
    const base = chats();
    let resolveCreate: (() => void) | undefined;
    const chatApi = {
      ...base,
      execute: vi.fn<typeof base.execute>(async (command) => {
        if (command.kind === "create-chat-thread") {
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
        chatClient={chatApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoChatProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New chat");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Planning/,
      }),
    );
    await user.type(await screen.findByRole("textbox", { name: "First message" }), "First prompt");
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toContain("First prompt"),
    );

    // Start creating the first thread, leaving its host answer pending.
    await user.keyboard("{Enter}");
    await waitFor(() => expect(resolveCreate).toBeDefined());

    // While the first create is pending, start a fresh draft from another Project's row.
    await user.click(screen.getByRole("button", { name: "New chat in Site" }));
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
      within(screen.getByRole("region", { name: "Drafts" })).getByRole("button", {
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

    await user.click(screen.getByRole("button", { name: "Save draft" }));

    await waitFor(() => expect(composer).toHaveValue(""));
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
    expect(
      await within(await screen.findByRole("region", { name: "Drafts" })).findByRole("button", {
        name: "Draft: Fix the parser, in Octant",
      }),
    ).toBeVisible();

    // Mod+S in the new draft's composer keeps that one too.
    await user.type(composer, "Tidy the README");
    await user.keyboard("{Control>}s{/Control}");
    await waitFor(() => expect(composer).toHaveValue(""));
    const drafts = within(screen.getByRole("region", { name: "Drafts" }));
    expect(
      await drafts.findByRole("button", { name: "Draft: Tidy the README, in Octant" }),
    ).toBeVisible();
    expect(drafts.getByRole("button", { name: "Draft: Fix the parser, in Octant" })).toBeVisible();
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
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(composer).toHaveValue(""));
    await user.type(composer, "Tidy the README");
    // The open draft is followed on this client before another is opened.
    await waitFor(() =>
      expect([...disk.recovered.values()].map(({ draft }) => draft.text)).toEqual([
        "Tidy the README",
      ]),
    );

    await user.click(
      await within(screen.getByRole("region", { name: "Drafts" })).findByRole("button", {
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
      within(screen.getByRole("region", { name: "Drafts" })).getAllByRole("button", {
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

    const sentBefore = vi.mocked(shell.execute).mock.calls.length;
    await user.click(environment);
    expect(await screen.findByRole("region", { name: "Environment details" })).toBeVisible();
    expect(environment).toHaveAttribute("aria-pressed", "true");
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
    expect(screen.getByRole("heading", { name: "What should we build in Octant?" })).toBeVisible();
  });

  it("opens a coordinator's draft from New coordinator while an ordinary draft holds words, and keeps those words as a saved draft", async () => {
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
    const pickOctant = async () =>
      user.click(
        within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole(
          "option",
          { name: /Octant/ },
        ),
      );
    await pressCompose(user, "New thread");
    await pickOctant();
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Ordinary words",
    );
    expect(screen.queryByRole("heading", { name: "New coordinator" })).toBeNull();

    const sidebar = screen.getByRole("complementary", { name: "Octant sidebar" });
    await user.click(
      within(within(sidebar).getByRole("group", { name: "Workspace mode" })).getByRole("button", {
        name: "Orchestrator",
      }),
    );
    await user.click(await within(sidebar).findByRole("button", { name: "New coordinator" }));
    await pickOctant();

    expect(await screen.findByRole("heading", { name: "New coordinator" })).toBeVisible();
    expect(screen.queryByDisplayValue("Ordinary words")).toBeNull();
    expect([...disk.saved.values()].map((entry) => entry.draft.text)).toContain("Ordinary words");
  });

  it("keeps a draft started from a Project's row in that Project", async () => {
    const user = userEvent.setup();
    // The sidebar lists its Projects as rows, each with its own New chat (Chat
    // keeps its arrangement with Work's).
    writeThreadArrangement("projects", undefined, globalThis, "work");
    render(
      <App
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects(twoChatProjects())}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    // An earlier draft was started in Planning from the list.
    await pressCompose(user, "New chat");
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /Planning/,
      }),
    );
    await screen.findByRole("heading", { name: "What should we build in Planning?" });

    await user.click(await screen.findByRole("button", { name: "New chat in Site" }));
    await screen.findByRole("heading", { name: "What should we build in Site?" });
    await user.type(screen.getByRole("textbox", { name: "First message" }), "Fix X");

    // Listed in the Project it was started in.
    expect(
      await within(await screen.findByRole("region", { name: "Drafts" })).findByRole("button", {
        name: "Draft: Fix X, in Site",
      }),
    ).toBeVisible();

    // New thread goes back to it in that Project.
    await user.click(screen.getByRole("button", { name: "Home" }));
    await screen.findByRole("region", { name: "Home" });
    await user.keyboard("{Control>}n{/Control}");
    expect(
      await screen.findByRole("heading", { name: "What should we build in Site?" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toHaveValue("Fix X");

    // Leaving it for another Project's row keeps it under its own.
    await user.click(screen.getByRole("button", { name: "New chat in Planning" }));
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
        chatClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New chat");
    await user.type(
      await screen.findByRole("textbox", { name: "First message" }),
      "Plan the offsite",
    );
    // Closing the draft's pane keeps the draft; the window shows Chat's welcome.
    await user.keyboard("{Escape}");
    const welcome = await screen.findByRole("region", { name: "Chat welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Hello");

    const drafts = await screen.findByRole("region", { name: "Drafts" });
    await user.click(
      within(drafts).getByRole("button", { name: "More for Draft: Plan the offsite" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Discard this draft?" })).getByRole(
        "button",
        { name: "Discard" },
      ),
    );

    await waitFor(() => expect(draftsSection()).toBeNull());
    expect(
      within(screen.getByRole("region", { name: "Chat welcome" })).getByRole("textbox", {
        name: "First message",
      }),
    ).toHaveValue("Hello");
  });

  it("keeps the window's draft when a Chat welcome sends its own words", async () => {
    const user = userEvent.setup();
    const chatApi = chats();
    render(
      <App
        chatClient={chatApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(chatShellBootstrap())}
      />,
    );
    await act(() => vi.dynamicImportSettled());
    await pressCompose(user, "New chat");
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
    const welcome = await screen.findByRole("region", { name: "Chat welcome" });
    await user.type(within(welcome).getByRole("textbox", { name: "First message" }), "Hello");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(
        vi
          .mocked(chatApi.execute)
          .mock.calls.some(
            ([command]) => command.kind === "create-chat-thread" && command.title === "Hello",
          ),
      ).toBe(true),
    );

    // The welcome sent "Hello"; the draft was never sent, so it stays a draft.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(
      within(screen.getByRole("region", { name: "Drafts" })).getByRole("button", {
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
  ] as const)("takes No project from the question in place in %s", async (mode, projectName) => {
    const user = userEvent.setup();
    const codeApi = codes();
    const codeBootstrap = codeApi.bootstrap;
    codeApi.bootstrap = vi.fn(async () => {
      const value = await codeBootstrap();
      return { ...value, settings: { ...value.settings, requireGitRepository: false } };
    });
    render(
      <App
        codeClient={codeApi}
        isNarrow={false}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={
          mode === "Work" ? workProjects() : projects({ ...projectBootstrap(), availability: [] })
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
    await user.type(composer, "Half a thought");

    await user.click(
      await screen.findByRole("button", {
        name: `Start in another Project, now ${projectName}`,
      }),
    );
    await user.click(
      within(await screen.findByRole("dialog", { name: "Start a thread in" })).getByRole("option", {
        name: /No project/,
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "What are we building today?" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "First message" })).toBe(composer);
    expect(composer).toHaveValue("Half a thought");
    expect(
      await within(await screen.findByRole("region", { name: "Drafts" })).findByRole("button", {
        name: "Draft: Half a thought",
      }),
    ).toBeVisible();
  });

  it("sends nothing to the host before Send: not the words, a thread or a worktree", async () => {
    const user = userEvent.setup();
    const shell = client(codeHomeShellBootstrap());
    const projectApi = projects({ ...projectBootstrap(), availability: [] });
    const codeApi = codes();
    const chatApi = chats();
    const providerApi = providers();
    render(
      <App
        chatClient={chatApi}
        codeClient={codeApi}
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
    await user.click(screen.getByRole("button", { name: "Environment" }));
    expect(await screen.findByRole("region", { name: "Environment details" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(composer).toHaveValue(""));
    await user.type(composer, "Another secret");
    await user.click(screen.getByRole("button", { name: "Home" }));
    await user.click(composeButton("New thread"));
    await screen.findByRole("textbox", { name: "First message" });

    const clients = [shell, projectApi, codeApi, chatApi, providerApi];
    expect(everythingSent(clients)).not.toMatch(/Secret plan|Another secret/);
    // No thread, worktree or checkout was asked for: Code was only read from
    // (the branches and remotes the composer's Where offers).
    for (const [command] of vi.mocked(codeApi.execute).mock.calls) {
      expect(command.kind).toMatch(/^(list|get)-/);
    }
    expect(vi.mocked(chatApi.execute)).not.toHaveBeenCalled();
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
      await within(await screen.findByRole("region", { name: "Drafts" })).findByRole("button", {
        name: "Draft: My own draft, in Octant",
      }),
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
    const drafts = await screen.findByRole("region", { name: "Drafts" });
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
