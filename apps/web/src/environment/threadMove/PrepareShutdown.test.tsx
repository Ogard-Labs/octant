import {
  decodePersonalMoveCommand,
  type PersonalMoveCommand as MoveCommand,
} from "@octant/contracts/thread-move-requests";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { PrepareShutdown } from "./PrepareShutdown";

type PersonalMoveCommand = Extract<MoveCommand, { threadId: string }>;
const chat = "11111111-1111-4111-8111-111111111111";
const code = "22222222-2222-4222-8222-222222222222";
const destination = "33333333-3333-4333-8333-333333333333";
const studio = "66666666-6666-4666-8666-666666666666";
const review = (threadId: string) => (threadId === chat ? "a" : "b").repeat(64);
const target = { destination, name: "Devbox" };

function open(
  move: (command: PersonalMoveCommand) => Response | Promise<Response>,
  available = [
    { memberId: destination, name: "Devbox" },
    { memberId: studio, name: "Studio" },
  ],
  chooseProject = false,
  phone = false,
) {
  const hold = { current: false };
  const onClose = vi.fn();
  const calls: Array<PersonalMoveCommand> = [];
  vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    const command = decodePersonalMoveCommand(JSON.parse(String(init?.body)));
    if (!("threadId" in command)) throw Error("Expected a thread action.");
    calls.push(command);
    if (command.kind === "inspect")
      return Response.json({
        status: "available",
        computers: available,
      });
    if (command.kind === "preview" && chooseProject && !command.projectChoice)
      return Response.json({
        status: "projects",
        ...target,
        projects: [
          { name: "Other", projectId: chat, bindingRevisionId: studio },
          { name: "Toolbox", projectId: code, bindingRevisionId: chat },
        ],
      });
    if (command.kind === "preview")
      return Response.json({
        status: "preview",
        projectChoice: command.projectChoice,
        ...(phone
          ? { phoneRequired: true, ...(command.askPhone ? { phoneRequestId: studio } : {}) }
          : {}),
        ...(command.destination === studio ? { destination: studio, name: "Studio" } : target),
        review: command.selectedUntracked?.length ? "c".repeat(64) : review(command.threadId),
        providerName: "Example",
        provider: destination,
        model: "Local model",
        turns: 2,
        bytes: 80,
        ...(command.threadId === code
          ? {
              ...(chooseProject
                ? { untracked: ["draft.md"], selectedUntracked: command.selectedUntracked ?? [] }
                : {}),
              workingChanges: [
                { path: "docs/intro.md", staged: false, unstaged: true, deleted: false },
                { path: "old.md", staged: false, unstaged: true, deleted: true },
              ],
              code: {
                project: { projectId: code, bindingRevisionId: chat, name: "Toolbox" },
                checkout: {
                  repository: "b".repeat(64),
                  branch: "feature/tool",
                  head: "c".repeat(40),
                  plan: false,
                },
              },
            }
          : {}),
      });
    return move(command);
  });
  render(
    <PrepareShutdown
      projectNames={new Map()}
      threads={[
        {
          mode: "chat",
          thread: { threadId: chat, title: "Trip", updatedAt: "2026-01-02T10:00:00.000Z" },
        },
        { mode: "chat", thread: { threadId: destination, title: "Active", activity: "working" } },
        {
          mode: "work",
          thread: {
            threadId: "44444444-4444-4444-8444-444444444444",
            title: "Outline",
            updatedAt: "2026-01-03T10:00:00.000Z",
          },
        },
        {
          mode: "work",
          thread: {
            threadId: "55555555-5555-4555-8555-555555555555",
            title: "Live terminal",
            runningTerminalCount: 1,
          },
        },
        {
          mode: "code",
          thread: { threadId: code, title: "Fix", lifecycle: "active", projectId: chat },
        },
      ]}
      baseUrl="http://localhost:4545"
      windowCapability="window"
      hold={hold}
      onClose={onClose}
    />,
  );
  return { hold, calls, onClose, user: userEvent.setup() };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows one list with blocked threads first and the latest idle threads together", () => {
  open(() => Response.json({ status: "refused", message: "Unavailable" }));
  const list = screen.getByRole("list", { name: "Threads on this computer" });
  expect(screen.getAllByRole("list")).toHaveLength(1);
  expect(screen.queryByRole("heading", { name: /^(Chat|Work|Code)$/ })).toBeNull();
  expect(
    within(list)
      .getAllByRole("listitem")
      .map((row) => row.textContent),
  ).toEqual([
    expect.stringContaining("Active"),
    expect.stringContaining("Live terminal"),
    "Outline",
    "Trip",
    "Fix",
  ]);
});

const dialogProps = {
  projectNames: new Map<string, string>(),
  baseUrl: "http://localhost:4545",
  windowCapability: "window",
  onClose: () => {},
};

it("keeps both histories visible but never offers to send an ambiguous ID", () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  render(
    <PrepareShutdown
      {...dialogProps}
      hold={{ current: false }}
      threads={[
        { mode: "chat", thread: { threadId: chat, title: "Planning" } },
        { mode: "work", thread: { threadId: chat, title: "Report" } },
      ]}
    />,
  );
  expect(screen.getByText("Planning")).toBeVisible();
  expect(screen.getByText("Report")).toBeVisible();
  expect(screen.getAllByText(/more than one saved thread/i)).toHaveLength(2);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("never transfers a selection to a different history on a live update", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn(async () =>
    Response.json({
      status: "available",
      computers: [{ memberId: destination, name: "Devbox" }],
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const hold = { current: false };
  const view = render(
    <PrepareShutdown
      {...dialogProps}
      hold={hold}
      threads={[{ mode: "work", thread: { threadId: chat, title: "Outline" } }]}
    />,
  );
  await user.click(screen.getByRole("checkbox", { name: "Select Outline" }));
  expect(await screen.findByRole("button", { name: "Review moves" })).toBeEnabled();
  view.rerender(
    <PrepareShutdown
      {...dialogProps}
      hold={hold}
      threads={[{ mode: "chat", thread: { threadId: chat, title: "Another thread" } }]}
    />,
  );
  expect(screen.getByText("Outline")).toBeVisible();
  expect(screen.queryByText("Another thread")).toBeNull();
  expect(screen.queryByRole("button", { name: "Review moves" })).toBeNull();
  expect(screen.getByRole("button", { name: "Leave here" })).toBeEnabled();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("keeps checkout follow-ups distinct from live questions and excludes ineligible rows", () => {
  render(
    <PrepareShutdown
      {...dialogProps}
      hold={{ current: false }}
      threads={[
        {
          mode: "code",
          thread: {
            threadId: chat,
            title: "Follow up",
            lifecycle: "active",
            activity: "attention",
            awaitingInput: false,
          },
        },
        {
          mode: "code",
          thread: {
            threadId: code,
            title: "Question",
            lifecycle: "active",
            activity: "attention",
            awaitingInput: true,
          },
        },
        {
          mode: "code",
          thread: { threadId: studio, title: "Interrupted", lifecycle: "interrupted" },
        },
        { mode: "chat", thread: { threadId: destination, title: "Private", toolsOff: true } },
      ]}
    />,
  );
  expect(screen.getByRole("checkbox", { name: "Select Follow up" })).toBeEnabled();
  expect(screen.getByText("Waiting for your answer")).toBeVisible();
  expect(screen.getByText(/threads with tools off stay/i)).toBeVisible();
  expect(screen.queryByText("Interrupted")).toBeNull();
  expect(screen.getAllByRole("checkbox")).toHaveLength(1);
});

it("distinguishes equal titles by Project and keeps rows in place as a turn finishes", () => {
  const projectNames = new Map([
    [studio, "Journal"],
    [destination, "Website"],
  ]);
  function batch(running: boolean) {
    return (
      <PrepareShutdown
        projectNames={projectNames}
        threads={[
          {
            mode: "chat",
            thread: {
              threadId: chat,
              title: "Notes",
              projectId: studio,
              updatedAt: "2026-01-03T10:00:00.000Z",
            },
          },
          {
            mode: "work",
            thread: {
              threadId: code,
              title: "Notes",
              projectId: destination,
              activity: running ? "working" : "idle",
            },
          },
        ]}
        baseUrl="http://localhost:4545"
        windowCapability="window"
        hold={{ current: false }}
        onOpen={vi.fn()}
        onClose={vi.fn()}
      />
    );
  }
  const { rerender } = render(batch(true));
  expect(screen.getByRole("button", { name: "Open Notes · Website" })).toBeVisible();
  const ready = screen.getByRole("checkbox", { name: "Select Notes · Journal" });
  expect(ready).toBeEnabled();
  rerender(batch(false));
  const nowIdle = screen.getByRole("checkbox", { name: "Select Notes · Website" });
  expect(nowIdle).toBeEnabled();
  expect(screen.getAllByRole("checkbox")).toEqual([nowIdle, ready]);
});

it("shows what is running, lets the person open the right Project, and offers review only after work stops", async () => {
  const user = userEvent.setup();
  const onOpen = vi.fn();
  const onClose = vi.fn();
  const thread = { threadId: chat, title: "Write the report", projectId: studio };
  function batch(working: boolean) {
    return (
      <PrepareShutdown
        projectNames={new Map()}
        threads={[{ mode: "work", thread: { ...thread, activity: working ? "working" : "idle" } }]}
        baseUrl="http://localhost:4545"
        windowCapability="window"
        hold={{ current: false }}
        onClose={onClose}
        onOpen={onOpen}
      />
    );
  }
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(batch(true));
  expect(screen.queryByRole("checkbox", { name: "Select Write the report" })).toBeNull();
  expect(screen.getByText(/running on this computer/i)).toBeVisible();
  const button = screen.getByRole("button", { name: "Open Write the report" });
  await user.click(button);
  expect(onOpen).toHaveBeenCalledWith({ ...thread, mode: "work" });
  expect(onClose).toHaveBeenCalledOnce();
  rerender(batch(false));
  expect(screen.getByRole("checkbox", { name: "Select Write the report" })).toBeEnabled();
  expect(fetch).not.toHaveBeenCalled();
});

it("requests the selected thread on the phone before batch confirmation", async () => {
  const { user, calls } = open(
    (command) =>
      Response.json({ status: "complete", ...target, destinationThreadId: command.threadId }),
    undefined,
    false,
    true,
  );
  await user.click(await screen.findByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  await user.click(await screen.findByRole("button", { name: "Ask phone" }));
  expect(calls.at(-1)).toMatchObject({ kind: "preview", threadId: chat, askPhone: review(chat) });
  await user.click(await screen.findByRole("button", { name: "Move 1 thread" }));
  expect(calls.at(-1)).toMatchObject({ kind: "confirm", threadId: chat, phoneRequestId: studio });
});

it("reviews each idle conversation and retries only the pending move before allowing quit", async () => {
  const first = Promise.withResolvers<Response>();
  const { user, calls, hold, onClose } = open((command) => {
    if (command.threadId === chat) return first.promise;
    return command.kind === "confirm"
      ? Response.json({ status: "pending", ...target, canCancel: false })
      : Response.json({ status: "complete", ...target, destinationThreadId: command.threadId });
  });
  expect(screen.queryByRole("checkbox", { name: "Select Active" })).toBeNull();
  expect(screen.getByRole("checkbox", { name: "Select Outline" })).toBeVisible();
  expect(screen.queryByRole("checkbox", { name: "Select Live terminal" })).toBeNull();
  await user.click(await screen.findByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Fix" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  expect(await screen.findByText(/feature\/tool/)).toBeVisible();
  const files = screen.getByRole("list", { name: "Tracked changes" });
  expect(files).toHaveTextContent("docs/intro.md · Unstaged edit");
  expect(files).toHaveTextContent("old.md · Unstaged deletion");
  expect(screen.getByText(/80 bytes total/)).toBeVisible();
  expect(screen.getByText(/original checkout and ignored files stay here/i)).toBeVisible();
  expect(calls.map(({ kind }) => kind)).toEqual(["inspect", "preview", "preview"]);
  await user.click(screen.getByRole("button", { name: "Move 2 threads" }));
  expect(hold.current).toBe(true);
  expect(calls.slice(3).map(({ threadId }) => threadId)).toEqual([chat]);
  first.resolve(Response.json({ status: "complete", ...target, destinationThreadId: chat }));
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(hold.current).toBe(true);
  expect(screen.queryByRole("button", { name: "Cancel move" })).toBeNull();
  await user.keyboard("{Escape}");
  expect(onClose).not.toHaveBeenCalled();
  await user.click(retry);
  expect(await screen.findByText(/2 of 2 moves confirmed/)).toBeVisible();
  expect(hold.current).toBe(false);
  expect(calls.slice(3)).toEqual([
    { kind: "confirm", threadId: chat, destination, review: review(chat) },
    { kind: "confirm", threadId: code, destination, review: review(code) },
    { kind: "retry", threadId: code },
  ]);
});

it("waits for a Project choice for an ambiguous shutdown move", async () => {
  const { user, calls } = open(
    () => Response.json({ status: "complete", ...target, destinationThreadId: code }),
    undefined,
    true,
  );
  await user.click(screen.getByRole("checkbox", { name: "Select Fix" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  await user.click(await screen.findByRole("combobox", { name: "Project on Devbox" }));
  await user.click(await screen.findByRole("option", { name: /Toolbox/ }));
  expect(await screen.findByRole("checkbox", { name: "draft.md" })).not.toBeChecked();
  await user.click(await screen.findByRole("button", { name: "Move 1 thread" }));
  expect(calls.at(-1)).toEqual({
    kind: "confirm",
    threadId: code,
    destination,
    projectChoice: { projectId: code, bindingRevisionId: chat },
    selectedUntracked: [],
    review: review(code),
  });
});

it("checks new files again for the chosen shutdown Project before confirming", async () => {
  const { user, calls } = open(
    () => Response.json({ status: "complete", ...target, destinationThreadId: code }),
    undefined,
    true,
  );
  await user.click(screen.getByRole("checkbox", { name: "Select Fix" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  await user.click(await screen.findByRole("combobox", { name: "Project on Devbox" }));
  await user.click(await screen.findByRole("option", { name: /Toolbox/ }));
  await user.click(await screen.findByRole("checkbox", { name: "draft.md" }));
  const selection = {
    threadId: code,
    destination,
    projectChoice: { projectId: code, bindingRevisionId: chat },
    selectedUntracked: ["draft.md"],
  };
  expect(calls.at(-1)).toEqual({ kind: "preview", ...selection });
  expect(await screen.findByRole("checkbox", { name: "draft.md" })).toBeChecked();
  await user.click(await screen.findByRole("button", { name: "Move 1 thread" }));
  expect(calls.at(-1)).toEqual({ kind: "confirm", ...selection, review: "c".repeat(64) });
});

it("reviews the new destination again and sends each thread to its own computer", async () => {
  const { user, calls } = open((command) =>
    Response.json({
      status: "complete",
      ...(command.threadId === code ? { destination: studio, name: "Studio" } : target),
      destinationThreadId: command.threadId,
    }),
  );
  await user.click(screen.getByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("checkbox", { name: "Select Fix" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  expect(await screen.findByRole("button", { name: "Move 2 threads" })).toBeEnabled();
  await user.click(screen.getByRole("combobox", { name: "Destination for Fix" }));
  await user.click(await screen.findByRole("option", { name: "Studio" }));
  expect(screen.queryByRole("button", { name: "Move 2 threads" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  expect(await screen.findByText(/Studio · Example/)).toBeVisible();
  expect(calls.at(-1)).toEqual({ kind: "preview", threadId: code, destination: studio });
  await user.click(screen.getByRole("button", { name: "Move 2 threads" }));
  expect(await screen.findByText(/2 of 2 moves confirmed/)).toBeVisible();
  expect(calls.filter((c) => c.kind === "confirm")).toEqual([
    { kind: "confirm", threadId: chat, destination, review: review(chat) },
    { kind: "confirm", threadId: code, destination: studio, review: review(code) },
  ]);
});

it("requires a fresh choice if the selected computer disappears during recovery", async () => {
  const available = [
    { memberId: destination, name: "Devbox" },
    { memberId: studio, name: "Studio" },
  ];
  const { user } = open(() => new Response(null, { status: 503 }), available);
  await user.click(screen.getByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  await user.click(await screen.findByRole("button", { name: "Move 1 thread" }));
  available.shift();
  await user.click(await screen.findByRole("button", { name: "Check move" }));
  expect(await screen.findByRole("button", { name: "Review moves" })).toBeDisabled();
  await user.click(screen.getByRole("combobox", { name: "Destination computer" }));
  await user.click(await screen.findByRole("option", { name: "Studio" }));
  expect(screen.getByRole("button", { name: "Review moves" })).toBeEnabled();
});

it("checks for a lost confirmation before offering a new review", async () => {
  const { user, calls, hold } = open(() => new Response(null, { status: 503 }));
  await user.click(await screen.findByRole("checkbox", { name: "Select Trip" }));
  await user.click(screen.getByRole("button", { name: "Review moves" }));
  await user.click(await screen.findByRole("button", { name: "Move 1 thread" }));
  const check = await screen.findByRole("button", { name: "Check move" });
  expect(hold.current).toBe(true);
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  await user.click(check);
  expect(await screen.findByRole("button", { name: "Review moves" })).toBeEnabled();
  expect(hold.current).toBe(false);
  expect(calls.map(({ kind }) => kind)).toEqual(["inspect", "preview", "confirm", "inspect"]);
});
