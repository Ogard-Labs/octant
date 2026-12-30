import type { TodoClient } from "@octant/client-runtime/todo-client";
import { decodeProjectId, decodeUtcTimestamp } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  TODO_DELETED,
  decodeTodoCommand,
  decodeTodoListView,
  type TodoCommand,
  type TodoListView,
  type TodoResult,
} from "@octant/contracts/todos";
import {
  applyTodoEvent,
  decideTodoCommand,
  todosInOrder,
  type TodoRecord,
} from "@octant/domain/todo-policy";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  boardFixtureProject,
  boardSource,
  codeBoardCard,
  openPullRequest,
  workBoardCard,
} from "../threadBoard/boardCards.test-fixtures";
import type { ThreadBoardSource } from "../threadBoard/readThreadBoard";
import { FailedThreadsContext } from "../threadBoard/failedThreads";
import { TodoSuggestions } from "./TodoSuggestions";
import { TodosView, type TodoStartProps } from "./TodosView";
import { useTodoList, type TodoChangeOutcome } from "./useTodoList";

const HOST = decodeStableHostId("11111111-1111-4111-8111-111111111111");
const WEB = decodeProjectId("00000000-0000-4000-8000-0000000000a1");
const AT = decodeUtcTimestamp("2026-11-14T10:00:00.000Z");

/** A host that decides every change with the list host's own rules. */
function fakeHost() {
  const todos = new Map<string, TodoRecord>();
  const deleted = new Set<string>();
  const view = (): TodoListView =>
    decodeTodoListView({
      kind: "todo-list",
      hostId: HOST,
      todos: todosInOrder([...todos.values()].map((record) => record.todo)),
    });
  /** Takes a plain command, as another device would send it. */
  const apply = (input: unknown): TodoResult => {
    const command: TodoCommand = decodeTodoCommand(input);
    const decision = decideTodoCommand({ todos, deleted }, command);
    if (decision.kind === "refused") {
      return { kind: "todo-refused", reason: decision.reason, message: decision.message };
    }
    if (decision.kind === "append") {
      for (const { todoId, event } of decision.appends) {
        const id = String(todoId);
        const record = todos.get(id);
        const next = applyTodoEvent(record, event, {
          version: (record?.todo.version ?? 0) + 1,
          occurredAt: AT,
        });
        if (event.eventName === TODO_DELETED || next === undefined) {
          todos.delete(id);
          deleted.add(id);
        } else todos.set(id, next);
      }
    }
    return view();
  };
  const client: TodoClient = {
    read: async () => view(),
    change: async (command) => apply(command),
  };
  return { client, apply, view };
}

function Page(props: {
  readonly client: TodoClient;
  readonly start?: TodoStartProps;
  readonly revision?: number;
}) {
  const list = useTodoList(props.client, props.revision);
  return (
    <TodosView
      list={list}
      projects={[{ id: WEB, name: "Octant web" }]}
      {...(props.start === undefined ? {} : { start: props.start })}
    />
  );
}

function startProps(overrides: Partial<TodoStartProps> = {}): TodoStartProps {
  return {
    threadStates: new Map(),
    onStart: vi.fn(),
    onOpenThread: vi.fn(),
    unlinked: new Map(),
    onLink: vi.fn(),
    ...overrides,
  };
}

const THREAD = "00000000-0000-4000-8000-0000000000d1";

function rowTitles(): ReadonlyArray<string> {
  return screen
    .queryAllByRole("list", { name: /to-dos$/ })
    .flatMap((list) => within(list).getAllByRole("checkbox"))
    .map((check) => check.getAttribute("aria-label") ?? "");
}

describe("the To-dos page", () => {
  it("adds a to-do with its tags and Project from one line, newest on top", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    render(<Page client={host.client} />);
    const field = await screen.findByRole("textbox", { name: "New to-do" });

    await user.type(field, "Fix the login loop #bug @octantweb");
    const chips = screen.getByRole("list", { name: "Added with this to-do" });
    expect(within(chips).getByText("bug")).toBeVisible();
    expect(within(chips).getByText("Octant web")).toBeVisible();
    await user.keyboard("{Enter}");
    await user.type(field, "Seed staging data{Enter}");

    expect(rowTitles()).toEqual(["Seed staging data", "Fix the login loop"]);
    expect(host.view().todos[1]).toMatchObject({
      tags: ["bug"],
      projects: [{ hostId: HOST, projectId: WEB, name: "Octant web" }],
    });
    expect(field).toHaveValue("");
    expect(screen.getByText("2 open")).toBeVisible();
  });

  it("ticks a to-do off into the folded Done part, and opens that part", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Book the venue",
    });
    render(<Page client={host.client} />);

    await user.click(await screen.findByRole("checkbox", { name: "Book the venue" }));
    const done = await screen.findByRole("button", { name: "Done", expanded: false });
    expect(screen.queryByRole("checkbox", { name: "Book the venue" })).toBeNull();
    await user.click(done);
    expect(screen.getByRole("checkbox", { name: "Book the venue" })).toBeChecked();
  });

  it("keeps the person's text when another device changed it first, and saves it on the second try", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    const todoId = crypto.randomUUID();
    host.apply({ kind: "add-todo", todoId: todoId, title: "Draft" });
    render(<Page client={host.client} />);

    await user.click(await screen.findByRole("button", { name: "Draft" }));
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "Edited on the laptop");
    host.apply({
      kind: "edit-todo",
      todoId: todoId,
      expectedVersion: 1,
      title: "Edited on the phone",
      notes: "",
    });
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/It now reads “Edited on the phone”/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Edited on the laptop");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("checkbox", { name: "Edited on the laptop" })).toBeVisible();
    expect(host.view().todos[0]?.title).toBe("Edited on the laptop");
  });

  it("lets the person unlink a Project of this host that was removed, and keeps the field focused for the next to-do", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Old work",
      projects: [{ hostId: HOST, projectId: "00000000-0000-4000-8000-0000000000b9", name: "Gone" }],
    });
    render(<Page client={host.client} />);

    await user.click(await screen.findByRole("button", { name: /^Old work/ }));
    await user.click(screen.getByRole("checkbox", { name: "Project removed" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("checkbox", { name: "Old work" });
    expect(host.view().todos[0]?.projects).toEqual([]);

    const field = screen.getByRole("textbox", { name: "New to-do" });
    await user.click(field);
    await user.keyboard("One{Enter}");
    await screen.findByRole("checkbox", { name: "One" });
    expect(field).toHaveFocus();
  });

  it("adds a to-do once when the host saved it but its answer was lost", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    let lose = true;
    const client: TodoClient = {
      read: host.client.read,
      change: async (command) => {
        const answer = await host.client.change(command);
        if (lose) {
          lose = false;
          throw new Error("The to-do could not be saved.");
        }
        return answer;
      },
    };
    render(<Page client={client} />);
    const field = await screen.findByRole("textbox", { name: "New to-do" });

    await user.type(field, "Renew the passport{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be saved");
    await user.type(field, "{Enter}");

    await screen.findByRole("checkbox", { name: "Renew the passport" });
    expect(host.view().todos.map((todo) => todo.title)).toEqual(["Renew the passport"]);
  });

  it("keeps a tag that holds a comma when only the title is edited", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "Plan", tags: ["one,two"] });
    render(<Page client={host.client} />);

    await user.click(await screen.findByRole("button", { name: /^Plan/ }));
    await user.type(screen.getByRole("textbox", { name: "Title" }), " the trip");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByRole("checkbox", { name: "Plan the trip" });
    expect(host.view().todos[0]?.tags).toEqual(["one,two"]);
  });

  it("moves a to-do down from its menu", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    for (const title of ["Third", "Second", "First"]) {
      host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: title });
    }
    render(<Page client={host.client} />);
    await screen.findByRole("checkbox", { name: "First" });

    await user.click(screen.getByRole("button", { name: "Actions for First" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move down" }));

    await screen.findByText("Second");
    expect(host.view().todos.map((todo) => todo.title)).toEqual(["Second", "First", "Third"]);
    expect(rowTitles()).toEqual(["Second", "First", "Third"]);
  });
});

const PAUSED = { status: "waiting", statusReason: "interrupted", deliverySatisfaction: "pending" };

describe("what an empty list suggests", () => {
  function SuggestingPage(props: {
    readonly client: TodoClient;
    readonly boards: ThreadBoardSource;
    readonly readOnly?: boolean;
  }) {
    const list = useTodoList(props.client);
    return (
      <TodosView
        boards={props.boards}
        list={list}
        projects={[{ id: decodeProjectId(boardFixtureProject), name: "Octant web" }]}
        readOnly={props.readOnly === true}
      />
    );
  }
  const suggested = async () =>
    within(await screen.findByRole("region", { name: "Suggested to-dos" }))
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));

  it("offers three at most, from open pull requests and paused threads, newest first", async () => {
    const boards = boardSource(
      [
        codeBoardCard("01", "Login flow", {
          pullRequestSummaries: {
            items: [openPullRequest(12, "Fix the login flow")],
            hiddenCount: 0,
          },
          lastMeaningfulActivityAt: "2026-07-22T12:00:00.000Z",
        }),
        codeBoardCard("02", "Parser", {
          ...PAUSED,
          pullRequestSummaries: { items: [openPullRequest(9, "Faster parser")], hiddenCount: 0 },
          lastMeaningfulActivityAt: "2026-07-22T11:00:00.000Z",
        }),
        codeBoardCard("03", "Docs", {
          pullRequestSummaries: { items: [openPullRequest(7, "Write the docs")], hiddenCount: 0 },
        }),
        // Finished and waiting on an answer are not left lying: neither is offered.
        codeBoardCard("04", "Finished thread"),
        codeBoardCard("05", "Asks a question", { statusReason: "awaiting-input" }),
      ],
      [workBoardCard("06", "Quarterly brief", PAUSED)],
    );
    render(<SuggestingPage boards={boards} client={fakeHost().client} />);

    expect(await suggested()).toEqual([
      "Add Review pull request #12: Fix the login flow",
      "Add Review pull request #9: Faster parser",
      "Add Continue: Quarterly brief",
    ]);
    expect(screen.getByText("No to-dos yet")).toBeVisible();
  });

  it("calls a thread Failed where its sidebar row does, also once it fails while the page is up", async () => {
    const parser = codeBoardCard("01", "Parser", PAUSED);
    const boards = boardSource([parser], [workBoardCard("06", "Quarterly brief", PAUSED)]);
    const { client } = fakeHost();
    const page = (failed: ReadonlyArray<string>) => (
      <FailedThreadsContext value={new Set(failed)}>
        <SuggestingPage boards={boards} client={client} />
      </FailedThreadsContext>
    );
    const { rerender } = render(page([]));
    const region = await screen.findByRole("region", { name: "Suggested to-dos" });
    expect(region).not.toHaveTextContent("Failed thread");
    rerender(page([String(parser.threadId)]));
    expect(region).toHaveTextContent(/Continue: Parser.*Failed thread/);
    expect(region).toHaveTextContent(/Continue: Quarterly brief.*Paused thread/);
  });

  it("adds one in its Project and keeps the others within reach", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    const boards = boardSource(
      [codeBoardCard("01", "Parser", PAUSED)],
      [workBoardCard("06", "Quarterly brief", PAUSED)],
    );
    render(<SuggestingPage boards={boards} client={host.client} />);

    await user.click(await screen.findByRole("button", { name: "Add Continue: Parser" }));
    expect(await screen.findByRole("checkbox", { name: "Continue: Parser" })).toBeVisible();
    expect(host.view().todos[0]?.projects.map((project) => project.name)).toEqual(["Octant web"]);
    expect(await suggested()).toEqual(["Add Continue: Quarterly brief"]);
    expect(screen.getByRole("textbox", { name: "New to-do" })).toHaveFocus();
  });

  it("holds every Add while one is being saved, so a second press is never lost", async () => {
    const user = userEvent.setup();
    const saved = Promise.withResolvers<TodoChangeOutcome>();
    render(
      <TodoSuggestions
        onAdd={() => saved.promise}
        onAdded={vi.fn()}
        projects={[]}
        suggestions={["Parser", "Quarterly brief"].map((title) => ({
          key: title,
          title,
          reason: "Paused thread",
          projectId: boardFixtureProject,
        }))}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Add Parser" }));
    expect(screen.getByRole("button", { name: "Add Quarterly brief" })).toBeDisabled();
    saved.resolve({ status: "saved" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add Quarterly brief" })).toBeEnabled(),
    );
  });

  it("suggests nothing over a list that holds a to-do, or while its host is away", async () => {
    const host = fakeHost();
    const boards = boardSource([codeBoardCard("01", "Parser", PAUSED)]);
    const away = render(<SuggestingPage boards={boards} client={host.client} readOnly />);
    await screen.findByText("No to-dos yet");
    away.unmount();
    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "Book the venue" });
    render(<SuggestingPage boards={boards} client={host.client} />);
    await screen.findByRole("checkbox", { name: "Book the venue" });
    expect(boards.loadCheckout).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Suggested to-dos" })).toBeNull();
  });
});

describe("the To-dos page layout", () => {
  it("shows an empty list as a centred empty state with only the add field above it", async () => {
    const host = fakeHost();
    render(<Page client={host.client} />);

    expect(await screen.findByText("No to-dos yet")).toBeVisible();
    expect(screen.getByText("Hand a to-do to an agent when you are ready.")).toBeVisible();
    const field = screen.getByRole("textbox", { name: "New to-do" });
    expect(field).toBeVisible();
    // The add field is the way in: the empty state repeats it with no button.
    expect(screen.queryByRole("button", { name: "Write a to-do" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Filter/ })).toBeNull();
  });

  it("draws no toolbar while the first read is still out", () => {
    const client: TodoClient = {
      read: () => new Promise<TodoListView>(() => undefined),
      change: async () => {
        throw new Error("unused in this fixture");
      },
    };
    render(<Page client={client} />);

    expect(screen.getByText("Reading your to-dos…")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Filter/ })).toBeNull();
  });

  it("says nothing is open when every to-do is done, and says nothing beside the title of an empty list", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    const empty = render(<Page client={host.client} />);
    await screen.findByText("No to-dos yet");
    expect(screen.queryByText("Nothing is open.")).toBeNull();
    empty.unmount();

    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "Book the venue" });
    render(<Page client={host.client} />);
    await user.click(await screen.findByRole("checkbox", { name: "Book the venue" }));
    expect(await screen.findByText("Nothing is open.")).toBeVisible();
  });

  it("keeps Filter and says nothing matches when to-dos exist but the filters hide them", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Book the venue",
      projects: [{ hostId: HOST, projectId: WEB, name: "Octant web" }],
    });
    render(<Page client={host.client} />);
    await screen.findByRole("checkbox", { name: "Book the venue" });

    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "No Project" }));
    expect(await screen.findByText("No to-do matches these filters.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();
    expect(screen.queryByText("No to-dos yet")).toBeNull();
  });

  it("parts what is open from what an agent has, each with its count", async () => {
    const host = fakeHost();
    const started = crypto.randomUUID();
    host.apply({ kind: "add-todo", todoId: started, title: "Move the queue" });
    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "One" });
    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "Two" });
    host.apply({
      kind: "link-todo-thread",
      todoId: started,
      thread: { hostId: HOST, threadId: THREAD, mode: "code" },
    });
    render(<Page client={host.client} />);

    const open = await screen.findByRole("region", { name: "Open" });
    expect(open).toHaveTextContent(/^Open2/);
    expect(within(open).queryByText("Move the queue")).toBeNull();
    const withAgent = screen.getByRole("region", { name: "With an agent" });
    expect(within(withAgent).getByRole("checkbox", { name: "Move the queue" })).toBeVisible();
    expect(screen.getByText("2 open, 1 with an agent")).toBeVisible();
  });

  it("filters by Project, tag and Show dropped from one Filter menu, counts them and resets them", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Plain",
      tags: ["bug"],
    });
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "In the web Project",
      projects: [{ hostId: HOST, projectId: WEB, name: "Octant web" }],
    });
    render(<Page client={host.client} />);
    await screen.findByRole("checkbox", { name: "Plain" });

    await user.click(screen.getByRole("button", { name: "Filter" }));
    const menu = await screen.findByRole("menu", { name: "Filter" });
    expect(within(menu).getByText("Project")).toBeVisible();
    expect(within(menu).getByText("Tag")).toBeVisible();

    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Octant web" }));
    expect(rowTitles()).toEqual(["In the web Project"]);
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Octant web" }));
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "No Project" }));
    expect(rowTitles()).toEqual(["Plain"]);
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "bug" }));
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Show dropped" }));

    expect(screen.getByRole("button", { name: "Filter, 3 active" })).toBeVisible();
    await user.click(within(menu).getByRole("menuitem", { name: "Reset filters" }));

    expect(rowTitles()).toEqual(["In the web Project", "Plain"]);
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible();
  });
});

describe("starting from a to-do", () => {
  it("starts in the to-do's only Project at once, and offers No Project or a Project when it has none", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Loose end",
    });
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Web fix",
      projects: [{ hostId: HOST, projectId: WEB, name: "Octant web" }],
    });
    const start = startProps();
    render(<Page client={host.client} start={start} />);

    await user.click(await screen.findByRole("button", { name: "Start Web fix" }));
    expect(start.onStart).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Web fix" }), {
      kind: "project",
      projectId: String(WEB),
      name: "Octant web",
    });

    await user.click(screen.getByRole("button", { name: "Start Loose end" }));
    const choices = await screen.findAllByRole("menuitem");
    expect(choices.map((choice) => choice.textContent)).toEqual(["No Project", "Octant web"]);
    await user.click(choices[0] ?? document.body);
    expect(start.onStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Loose end" }),
      {
        kind: "chat",
      },
    );
  });

  it("starts on the linked computer when both computers have a Project with the same id", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    const other = "22222222-2222-4222-8222-222222222222";
    host.apply({
      kind: "add-todo",
      todoId: crypto.randomUUID(),
      title: "Remote fix",
      projects: [{ hostId: other, projectId: WEB, name: "Octant web" }],
    });
    const start = startProps({
      otherProjects: [
        { hostId: other, hostName: "Laptop", projectId: String(WEB), name: "Octant web" },
      ],
    });
    render(<Page client={host.client} start={start} />);
    await user.click(await screen.findByRole("button", { name: "Start Remote fix" }));
    expect(start.onStart).toHaveBeenCalledWith(expect.objectContaining({ title: "Remote fix" }), {
      kind: "project",
      hostId: other,
      projectId: String(WEB),
      name: "Octant web · Laptop",
    });
  });

  it("shows the newest thread's state, opens it, and offers Tick off once it is done", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    const todoId = crypto.randomUUID();
    host.apply({ kind: "add-todo", todoId, title: "Ship it" });
    host.apply({
      kind: "link-todo-thread",
      todoId,
      thread: { hostId: HOST, threadId: THREAD, mode: "code" },
    });
    const done = new Map([
      [
        `${HOST}:code:${THREAD}`,
        { phase: "done" as const, label: "Settled", title: "Ship the fix" },
      ],
    ]);
    const start = startProps({ threadStates: done });
    render(<Page client={host.client} start={start} />);

    await user.click(await screen.findByRole("button", { name: "Settled: open Ship the fix" }));
    expect(start.onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: THREAD, mode: "code" }),
      "Ship the fix",
    );
    await user.click(screen.getByRole("button", { name: "Tick off" }));
    expect(await screen.findByText("Nothing is open.")).toBeVisible();
    expect(host.view().todos[0]?.state).toBe("done");
  });

  it("says when a started thread was not linked, and links it again on request", async () => {
    const user = userEvent.setup();
    const host = fakeHost();
    const todoId = crypto.randomUUID();
    host.apply({ kind: "add-todo", todoId, title: "Write notes" });
    const start = startProps({ unlinked: new Map([[todoId, { threadId: THREAD, mode: "chat" }]]) });
    render(<Page client={host.client} start={start} />);

    expect(await screen.findByText("Thread started, not linked")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Link" }));
    expect(start.onLink).toHaveBeenCalledWith(todoId);
  });
});

describe("a change made elsewhere", () => {
  it("shows a to-do another device added as soon as the host says the list changed", async () => {
    const host = fakeHost();
    const view = render(<Page client={host.client} revision={0} />);
    expect(await screen.findByText(/Hand a to-do to an agent/)).toBeVisible();

    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "Added on the phone" });
    view.rerender(<Page client={host.client} revision={1} />);

    expect(await screen.findByRole("checkbox", { name: "Added on the phone" })).toBeVisible();
  });
});

describe("a list host that cannot be reached", () => {
  it("shows the last list read-only, keeps a quick add on this device, and sends it on request", async () => {
    globalThis.localStorage.clear();
    const user = userEvent.setup();
    const host = fakeHost();
    host.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "Already there" });
    function Unreachable(props: { readonly away: boolean }) {
      const list = useTodoList(host.client, undefined, {
        key: "other-host:studio",
        ...(props.away ? { unreachable: "Studio Mac cannot be reached." } : {}),
      });
      return <TodosView list={list} projects={[]} readOnly={props.away} />;
    }
    const view = render(<Unreachable away={false} />);
    await screen.findByRole("checkbox", { name: "Already there" });

    view.rerender(<Unreachable away />);
    expect(await screen.findByText(/^Studio Mac cannot be reached\./)).toBeVisible();
    expect(screen.getByRole("checkbox", { name: "Already there" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Actions for Already there" })).toBeNull();

    await user.type(screen.getByRole("textbox", { name: "New to-do" }), "Call the bank{Enter}");
    const held = screen.getByRole("region", { name: "Not sent" });
    expect(within(held).getByText("Call the bank")).toBeVisible();
    expect(within(held).getByRole("button", { name: "Send Call the bank" })).toBeDisabled();
    expect(host.view().todos.map((todo) => todo.title)).toEqual(["Already there"]);

    view.rerender(<Unreachable away={false} />);
    await user.click(within(held).getByRole("button", { name: "Send Call the bank" }));
    expect(await screen.findByRole("checkbox", { name: "Call the bank" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Not sent" })).toBeNull();
    expect(host.view().todos.map((todo) => todo.title)).toEqual(["Call the bank", "Already there"]);
  });

  it("shows the empty state, no toolbar and no promise of a list below when the last list read was empty", async () => {
    const host = fakeHost();
    function Unreachable(props: { readonly away: boolean }) {
      const list = useTodoList(host.client, undefined, {
        key: "other-host:studio",
        ...(props.away ? { unreachable: "Studio Mac cannot be reached." } : {}),
      });
      return <TodosView list={list} projects={[]} readOnly={props.away} />;
    }
    const view = render(<Unreachable away={false} />);
    await screen.findByText("No to-dos yet");

    view.rerender(<Unreachable away />);
    expect(await screen.findByText("Studio Mac cannot be reached.")).toBeVisible();
    expect(screen.queryByText(/The list below is the last one read/)).toBeNull();
    expect(screen.getByText("No to-dos yet")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Filter/ })).toBeNull();
  });

  it("draws nothing of the previous host's list after the list moves", async () => {
    const first = fakeHost();
    first.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "On this computer" });
    const second = fakeHost();
    second.apply({ kind: "add-todo", todoId: crypto.randomUUID(), title: "On the hub" });
    function Moving(props: { readonly onHub: boolean }) {
      const list = useTodoList(props.onHub ? second.client : first.client, undefined, {
        key: props.onHub ? "other-host:hub" : "this-host",
      });
      return <TodosView list={list} projects={[]} />;
    }
    const view = render(<Moving onHub={false} />);
    await screen.findByRole("checkbox", { name: "On this computer" });
    view.rerender(<Moving onHub />);
    expect(screen.queryByRole("checkbox", { name: "On this computer" })).toBeNull();
    expect(await screen.findByRole("checkbox", { name: "On the hub" })).toBeVisible();
  });
});

describe("unsent drafts", () => {
  it("belong to the list host they were written for", async () => {
    globalThis.localStorage.clear();
    const user = userEvent.setup();
    const host = fakeHost();
    function Held(props: { readonly listKey: string }) {
      const list = useTodoList(host.client, undefined, {
        key: props.listKey,
        unreachable: "That computer cannot be reached.",
      });
      return <TodosView list={list} listKey={props.listKey} projects={[]} readOnly />;
    }
    const view = render(<Held listKey="other-host:studio" />);
    await user.type(
      await screen.findByRole("textbox", { name: "New to-do" }),
      "For the studio{Enter}",
    );
    expect(screen.getByRole("region", { name: "Not sent" })).toBeVisible();

    view.rerender(<Held listKey="other-host:hub" />);
    expect(screen.queryByRole("region", { name: "Not sent" })).toBeNull();
    view.rerender(<Held listKey="other-host:studio" />);
    expect(await screen.findByText("For the studio")).toBeVisible();
  });
});

describe("unsent drafts in two windows", () => {
  it("keeps both windows' drafts for the same list", async () => {
    globalThis.localStorage.clear();
    const user = userEvent.setup();
    const host = fakeHost();
    function Window(props: { readonly label: string }) {
      const list = useTodoList(host.client, undefined, {
        key: "other-host:studio",
        unreachable: "That computer cannot be reached.",
      });
      return (
        <section aria-label={props.label}>
          <TodosView list={list} listKey="other-host:studio" projects={[]} readOnly />
        </section>
      );
    }
    render(
      <>
        <Window label="First window" />
        <Window label="Second window" />
      </>,
    );
    const first = screen.getByRole("region", { name: "First window" });
    const second = screen.getByRole("region", { name: "Second window" });
    await user.type(
      within(first).getByRole("textbox", { name: "New to-do" }),
      "From the first{Enter}",
    );
    await user.type(
      within(second).getByRole("textbox", { name: "New to-do" }),
      "From the second{Enter}",
    );

    const stored = JSON.parse(
      globalThis.localStorage.getItem("octant.todos.unsent.v1:other-host:studio") ?? "[]",
    ) as ReadonlyArray<{ readonly title: string }>;
    expect(stored.map((draft) => draft.title)).toEqual(["From the first", "From the second"]);
    expect(within(second).getByText("From the first")).toBeVisible();
  });
});
