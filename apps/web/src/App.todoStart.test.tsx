import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { useFirstSendDisk } from "./composer/firstSend.test-fixtures";
import type { TodoClient, TodoListHostClient } from "@octant/client-runtime/todo-client";
import { decodeProjectSummary } from "@octant/contracts/projects";
import {
  decodeTodoListHostView,
  decodeTodoListView,
  type TodoCommand,
  type TodoResult,
} from "@octant/contracts/todos";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import * as composerStashStorage from "./composer/composerStashStore";
import { fakeNoteHost, fixtureNote } from "./todos/savedNotes.test-fixtures";
import { writeThreadArrangement } from "./shell/activityViewModel";
import {
  folderlessShellBootstrap,
  openMoreDestination,
  chats,
  client,
  createdFolderlessThreadId,
  folderThreadId,
  projectId,
  projectWindowCapability,
  projects,
  providers,
  windowId,
} from "./App.test-fixtures";

useFirstSendDisk(createdFolderlessThreadId, folderThreadId);
const HOST = "11111111-1111-4111-8111-111111111111";
const TODO = "00000000-0000-4000-8000-0000000000c1";
const AT = "2026-11-14T10:00:00.000Z";

const list = decodeTodoListView({
  kind: "todo-list",
  hostId: HOST,
  todos: [
    {
      id: TODO,
      title: "Draft the launch post",
      notes: "Keep it short.",
      projects: [],
      tags: [],
      state: "open",
      threads: [],
      rank: 0,
      version: 1,
      createdAt: AT,
      updatedAt: AT,
    },
  ],
});

/** This computer keeps the list, as an unchanged host answers. */
const thisHostKeepsList: TodoListHostClient = {
  readListHost: async () =>
    decodeTodoListHostView({
      kind: "todo-list-host",
      thisHostId: HOST,
      choice: { kind: "this-host" },
      ownListEmpty: false,
    }),
  chooseListHost: async () => {
    throw new Error("Not used here.");
  },
};

function todoClient() {
  const change = vi.fn(async (_command: TodoCommand): Promise<TodoResult> => list);
  const todos: TodoClient = { read: vi.fn(async () => list), change };
  return { todos, change };
}

/** A memory Project still opens a folderless draft from its own row. */
function memoryProjects() {
  writeThreadArrangement("projects", undefined, globalThis, "all");
  return projects({
    active: [
      decodeProjectSummary({
        id: projectId,
        type: "chat",
        name: "Launch",
        lifecycle: "active",
        pinned: false,
        rank: "0/1",
        version: 1,
        createdAt: AT,
        updatedAt: AT,
      }),
    ],
    archived: [],
    availability: [],
    memory: [],
  });
}

async function openUnfiledFolderlessDraft(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "New thread in Launch" }));
  await act(() => vi.dynamicImportSettled());
  await user.click(await screen.findByRole("button", { name: "Project: Launch" }));
  const options = await screen.findByRole("listbox", { name: "Project options" });
  await user.click(within(options).getByRole("option", { name: /No Project/ }));
  await screen.findByRole("button", { name: "Project: No Project" });
}

/**
 * Start through the whole shell, because the link is made where the draft
 * becomes a thread: the To-dos page opens the ordinary draft, and the create
 * path that the host answers is the one that knows the new thread's id.
 */
describe("starting a thread from a to-do", () => {
  it("replaces the unchanged local to-do starter with its saved draft", async () => {
    const user = userEvent.setup();
    const { todos } = todoClient();
    const prompt = "Review the edited launch post.";
    const saved: composerStashStorage.SavedComposerDraft = {
      id: "saved-todo-draft",
      source: { host: "local", mode: "chat", projectId: null, composerId: "draft", threadId: null },
      savedAt: Date.now(),
      draft: {
        text: prompt,
        caret: prompt.length,
        files: [],
        context: [
          {
            kind: "todo",
            value: { todoId: TODO, title: "Draft the launch post", listHostId: HOST },
          },
        ],
      },
    };
    vi.stubGlobal("indexedDB", {});
    const store = composerStashStorage.createComposerStashStore(indexedDB);
    const storage = vi.spyOn(composerStashStorage, "createComposerStashStore").mockReturnValue({
      ...store,
      list: async () => [saved],
      readRecovery: async () => undefined,
      restore: async (_id, move, draft) => ({
        location: move.location,
        revision: "restored-draft",
        beforeText: move.beforeText,
        draft,
      }),
      revise: async (record) => record,
    });
    const connect = vi.spyOn(composerStashStorage, "connectComposerStashWindow");
    connect.mockImplementation(() => undefined);
    try {
      render(
        <App
          folderlessThreadClient={chats()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessShellBootstrap())}
          todoClient={todos}
          todoListHostClient={thisHostKeepsList}
        />,
      );
      // The To-dos page, the draft and its Draft actions load on demand. This
      // test runs first in its file, so each import is cold and can outlast
      // findBy's one-second wait on a loaded runner; under CPU load 13 of 30
      // runs failed that way. Wait for each import itself instead.
      await openMoreDestination(user, "Notebook");
      await act(() => vi.dynamicImportSettled());
      await user.click(await screen.findByRole("button", { name: "Start Draft the launch post" }));
      await user.click(await screen.findByRole("menuitem", { name: "No Project" }));
      await act(() => vi.dynamicImportSettled());
      const draft = await screen.findByRole("region", { name: "New thread" });
      const input = within(draft).getByRole("textbox", { name: "First message" });
      await waitFor(() => expect(input).toHaveValue("Draft the launch post\n\nKeep it short."));
      await act(() => vi.dynamicImportSettled());
      await user.click(await within(draft).findByRole("button", { name: "Draft actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Saved drafts" }));
      const list = await screen.findByRole("dialog", { name: "Saved drafts" });
      await user.click(
        within(list).getByRole("button", { name: /^Restore .*Review the edited launch post/ }),
      );
      await waitFor(() => expect(input).toHaveValue(prompt));
      expect(await within(draft).findByText("From to-do")).toBeVisible();
    } finally {
      connect.mockRestore();
      storage.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.each(["saved", "refused"] as const)(
    "waits for a %s link answer before starting the first turn",
    async (linkOutcome) => {
      const user = userEvent.setup();
      const { todos, change } = todoClient();
      let finishLink: ((result: TodoResult) => void) | undefined;
      change.mockImplementation(
        () =>
          new Promise<TodoResult>((resolve) => {
            finishLink = resolve;
          }),
      );
      const folderlessApi = chats();
      render(
        <App
          folderlessThreadClient={folderlessApi}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={projects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessShellBootstrap())}
          todoClient={todos}
          todoListHostClient={thisHostKeepsList}
        />,
      );

      await openMoreDestination(user, "Notebook");
      await act(() => vi.dynamicImportSettled());
      await user.click(await screen.findByRole("button", { name: "Start Draft the launch post" }));
      await user.click(await screen.findByRole("menuitem", { name: "No Project" }));

      const draft = await screen.findByRole("region", { name: "New thread" });
      expect(within(draft).getByText("From to-do")).toBeVisible();
      const prompt = within(draft).getByRole("textbox", { name: "First message" });
      await waitFor(() => expect(prompt).toHaveValue("Draft the launch post\n\nKeep it short."));
      await user.click(within(draft).getByRole("button", { name: "Create thread" }));

      await waitFor(() =>
        expect(change).toHaveBeenCalledWith({
          kind: "link-todo-thread",
          todoId: TODO,
          thread: { hostId: HOST, threadId: createdFolderlessThreadId, mode: "chat" },
        }),
      );
      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.create }),
      );
      expect(folderlessApi.execute).not.toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
      );
      finishLink?.(
        linkOutcome === "saved"
          ? list
          : { kind: "todo-refused", reason: "not-found", message: "That to-do was removed." },
      );
      await waitFor(() =>
        expect(folderlessApi.execute).toHaveBeenCalledWith(
          expect.objectContaining({ kind: THREAD_COMMAND.text.sendTurn }),
        ),
      );
    },
  );

  it("links nothing when the person removes the label or leaves for another draft before sending", async () => {
    const user = userEvent.setup();
    const { todos, change } = todoClient();
    const folderlessApi = chats();
    render(
      <App
        folderlessThreadClient={folderlessApi}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={memoryProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
        todoClient={todos}
        todoListHostClient={thisHostKeepsList}
      />,
    );
    const startIntoChat = async () => {
      await openMoreDestination(user, "Notebook");
      await user.click(await screen.findByRole("button", { name: "Start Draft the launch post" }));
      await user.click(await screen.findByRole("menuitem", { name: "No Project" }));
      return screen.findByRole("region", { name: "New thread" });
    };

    let draft = await startIntoChat();
    await user.click(
      within(draft).getByRole("button", { name: "Do not link this thread to the to-do" }),
    );
    expect(within(draft).queryByText("From to-do")).toBeNull();
    // Without draft storage, an unsent draft stays in place rather than being
    // overwritten by a new to-do starter; clear it before starting again.
    await user.clear(within(draft).getByRole("textbox", { name: "First message" }));

    draft = await startIntoChat();
    expect(within(draft).getByText("From to-do")).toBeVisible();
    // New thread returns to an unsent draft as it stands, so the person
    // leaves it for another by discarding it first.
    await user.keyboard("{Control>}n{/Control}");
    draft = await screen.findByRole("region", { name: "New thread" });
    expect(within(draft).getByText("From to-do")).toBeVisible();
    await user.click(await within(draft).findByRole("button", { name: "Draft actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Discard draft" }));
    await user.click(
      within(await screen.findByRole("dialog", { name: "Discard this draft?" })).getByRole(
        "button",
        { name: "Discard draft" },
      ),
    );
    await waitFor(() => expect(screen.queryByText("From to-do")).toBeNull());
    await openUnfiledFolderlessDraft(user);
    await act(() => vi.dynamicImportSettled());
    draft = await screen.findByRole("region", { name: "New thread" });
    await user.type(within(draft).getByRole("textbox", { name: "First message" }), "Unrelated");
    await user.click(within(draft).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(folderlessApi.execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: THREAD_COMMAND.text.create }),
      ),
    );
    expect(change).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "link-todo-thread" }));
  });

  it("links the thread when Start reuses a folderless draft that was already open", async () => {
    const user = userEvent.setup();
    const { todos, change } = todoClient();
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={memoryProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
        todoClient={todos}
        todoListHostClient={thisHostKeepsList}
      />,
    );
    await openUnfiledFolderlessDraft(user);
    await screen.findByRole("region", { name: "New thread" });

    await openMoreDestination(user, "Notebook");
    await user.click(await screen.findByRole("button", { name: "Start Draft the launch post" }));
    await user.click(await screen.findByRole("menuitem", { name: "No Project" }));
    const draft = await screen.findByRole("region", { name: "New thread" });
    expect(await within(draft).findByText("From to-do")).toBeVisible();
    await user.click(within(draft).getByRole("button", { name: "Create thread" }));

    await waitFor(() =>
      expect(change).toHaveBeenCalledWith(expect.objectContaining({ kind: "link-todo-thread" })),
    );
  });

  it("keeps the open draft intact and does not replace it with a to-do seed when draft storage is unavailable", async () => {
    const user = userEvent.setup();
    const { todos } = todoClient();
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={memoryProjects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
        todoClient={todos}
        todoListHostClient={thisHostKeepsList}
      />,
    );
    await openUnfiledFolderlessDraft(user);
    const draft = await screen.findByRole("region", { name: "New thread" });
    await user.type(within(draft).getByRole("textbox", { name: "First message" }), "Unsent notes");

    await openMoreDestination(user, "Notebook");
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "Start Draft the launch post" }));
    await user.click(await screen.findByRole("menuitem", { name: "No Project" }));

    const keptDraft = await screen.findByRole("region", { name: "New thread" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(within(keptDraft).getByRole("textbox", { name: "First message" })).toHaveValue(
      "Unsent notes",
    );
    expect(within(keptDraft).queryByText("From to-do")).toBeNull();
    expect(await screen.findByText(/cannot keep drafts/i)).toBeVisible();
  });

  it("keeps the open draft intact and does not replace it with a to-do seed when saving the draft fails", async () => {
    const user = userEvent.setup();
    const { todos } = todoClient();
    vi.stubGlobal("indexedDB", {});
    const store = composerStashStorage.createComposerStashStore(indexedDB);
    const storage = vi.spyOn(composerStashStorage, "createComposerStashStore").mockReturnValue({
      ...store,
      list: async () => [],
      readRecovery: async () => undefined,
      track: async (location, draft) => ({
        location,
        revision: "1",
        updatedAt: 1,
        beforeText: "",
        draft,
      }),
      revise: async (previous, draft, beforeText, location = previous.location) => ({
        ...previous,
        location,
        revision: "2",
        beforeText,
        draft,
      }),
      keep: async () => {
        throw new Error("IndexedDB transaction aborted.");
      },
    });
    const connect = vi.spyOn(composerStashStorage, "connectComposerStashWindow");
    connect.mockImplementation(() => undefined);
    try {
      render(
        <App
          folderlessThreadClient={chats()}
          launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
          projectClient={memoryProjects()}
          projectWindowCapability={projectWindowCapability}
          providerClient={providers()}
          shellClient={client(folderlessShellBootstrap())}
          todoClient={todos}
          todoListHostClient={thisHostKeepsList}
        />,
      );
      await openUnfiledFolderlessDraft(user);
      const draft = await screen.findByRole("region", { name: "New thread" });
      await user.type(
        within(draft).getByRole("textbox", { name: "First message" }),
        "Unsent notes",
      );

      await openMoreDestination(user, "Notebook");
      await act(() => vi.dynamicImportSettled());
      await user.click(await screen.findByRole("button", { name: "Start Draft the launch post" }));
      await user.click(await screen.findByRole("menuitem", { name: "No Project" }));

      const keptDraft = await screen.findByRole("region", { name: "New thread" });
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(within(keptDraft).getByRole("textbox", { name: "First message" })).toHaveValue(
        "Unsent notes",
      );
      expect(within(keptDraft).queryByText("From to-do")).toBeNull();
      expect(await screen.findByText(/could not be saved/i)).toBeVisible();
    } finally {
      connect.mockRestore();
      storage.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});

describe("a list kept on another computer", () => {
  it("never shows this computer's list when the list lives on a computer this window cannot reach", async () => {
    const user = userEvent.setup();
    const { todos } = todoClient();
    const listHost: TodoListHostClient = {
      readListHost: vi.fn(async () =>
        decodeTodoListHostView({
          kind: "todo-list-host",
          thisHostId: HOST,
          choice: {
            kind: "other-host",
            hostId: "22222222-2222-4222-8222-222222222222",
            name: "Studio Mac",
          },
          ownListEmpty: true,
        }),
      ),
      chooseListHost: vi.fn(),
    };
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
        todoClient={todos}
        todoListHostClient={listHost}
      />,
    );

    await openMoreDestination(user, "Notebook");
    expect(
      await screen.findByText("Studio Mac keeps the list, and this window is not paired with it."),
    ).toBeVisible();
    expect(screen.queryByText("Draft the launch post")).toBeNull();
    expect(todos.read).not.toHaveBeenCalled();
  });

  it("shows no list and sends nothing when where the list lives cannot be read", async () => {
    const user = userEvent.setup();
    const { todos } = todoClient();
    const listHost: TodoListHostClient = {
      readListHost: vi.fn(async () => {
        throw new Error("The host did not answer.");
      }),
      chooseListHost: vi.fn(),
    };
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        shellClient={client(folderlessShellBootstrap())}
        todoClient={todos}
        todoListHostClient={listHost}
      />,
    );

    await openMoreDestination(user, "Notebook");
    expect(await screen.findByText(/Where the to-do list is kept could not be read/)).toBeVisible();
    expect(todos.read).not.toHaveBeenCalled();
  });

  it("starts from a prompt with its text, and without a to-do as its source", async () => {
    const user = userEvent.setup();
    const { todos } = todoClient();
    const host = fakeNoteHost([
      fixtureNote(1, { kind: "prompt", title: "Review", text: "Read the whole change." }),
    ]);
    render(
      <App
        folderlessThreadClient={chats()}
        launch={{ serverUrl: "http://127.0.0.1:13773", windowId }}
        projectClient={projects()}
        projectWindowCapability={projectWindowCapability}
        providerClient={providers()}
        savedNoteClient={host.client}
        shellClient={client(folderlessShellBootstrap())}
        todoClient={todos}
        todoListHostClient={thisHostKeepsList}
      />,
    );
    await openMoreDestination(user, "Notebook");
    await act(() => vi.dynamicImportSettled());
    expect(host.client.read).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Prompts" }));
    await user.click(await screen.findByRole("button", { name: "Use Review" }));
    await user.click(await screen.findByRole("menuitem", { name: "No Project" }));
    const draft = await screen.findByRole("region", { name: "New thread" });
    await waitFor(() =>
      expect(within(draft).getByRole("textbox", { name: "First message" })).toHaveValue(
        "Read the whole change.",
      ),
    );
    expect(within(draft).queryByText("From to-do")).toBeNull();

    // The page opens again on the view it was left in.
    await openMoreDestination(user, "Notebook");
    expect(await screen.findByRole("button", { name: "Use Review" })).toBeVisible();

    // So it does from the command palette, which also has each view by its name.
    for (const [typed, view] of [
      ["to-dos", "To-dos"],
      ["notes", "Notes"],
      ["notebook", "Notes"],
    ] as const) {
      await user.keyboard("{Control>}k{/Control}");
      const search = await screen.findByRole("combobox", {
        name: "Search threads, Projects and commands",
      });
      await waitFor(() => expect(search).toHaveFocus());
      await user.keyboard(`${typed}{Enter}`);
      const page = await screen.findByRole("region", { name: view });
      expect(within(page).getByRole("heading", { level: 1, name: "Notebook" })).toBeVisible();
    }
  });
});
