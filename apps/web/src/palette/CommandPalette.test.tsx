import { act, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import userEvent from "@testing-library/user-event";
import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { PendingRequestList } from "@octant/contracts/pending-requests";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workflowQuestionFixture } from "../automation/workflows/workflowTestFixtures";
import { CommandPalette } from "./CommandPalette";
import {
  NeedsYouProvider,
  OctantCommandProvider,
  useOctantCommands,
  type NeedsYouSource,
  type PaletteThread,
  type PaletteThreads,
} from "./CommandRegistry";
import type { OctantCommand } from "./commandModel";
import {
  codeApproval,
  codeDecision,
  codeQuestion,
  pendingIds,
} from "./pendingRequests.test-fixtures";
import { usePendingRequests } from "./usePendingRequests";

const projectNames = new Map([[pendingIds.project, "Library"]]);

function harness(
  commands: ReadonlyArray<OctantCommand>,
  needsYou?: NeedsYouSource,
  threads?: PaletteThreads,
) {
  return render(
    <OctantCommandProvider commands={commands} threads={threads}>
      <NeedsYouProvider projectNames={projectNames} source={needsYou}>
        <input aria-label="Opener" />
        <CommandPalette />
      </NeedsYouProvider>
    </OctantCommandProvider>,
  );
}

const newThread = vi.fn();
const openSettings = vi.fn();
const openHome = vi.fn();

function hostCommands(): ReadonlyArray<OctantCommand> {
  return [
    {
      id: "destination:home",
      title: "Home",
      group: "Go to",
      action: { kind: "run", run: openHome },
    },
    {
      id: "destination:inbox",
      title: "Inbox",
      group: "Go to",
      action: { kind: "run", run: vi.fn() },
    },
    {
      id: "thread:new",
      title: "New thread",
      group: "Threads",
      action: { kind: "run", run: newThread },
    },
    {
      id: "settings:open",
      title: "Open Settings",
      group: "Settings",
      action: { kind: "run", run: openSettings },
    },
    {
      id: "skill:writing",
      title: "Writing review",
      group: "Skills",
      action: { kind: "address", reference: "$writing" },
    },
  ];
}

/** The palette fed by the live pending list, as the shell wires it. */
function LivePendingPalette(props: {
  readonly client: PendingRequestClient;
  readonly openRun: NonNullable<NeedsYouSource["workflowRuns"]>["openRun"];
}) {
  const pending = usePendingRequests(props.client);
  return (
    <OctantCommandProvider commands={hostCommands()}>
      <NeedsYouProvider
        projectNames={projectNames}
        source={{
          requests: pending.requests,
          workflowQuestions: pending.workflowQuestions,
          refresh: pending.refresh,
          onOpenThread: vi.fn(),
          onAnswerApproval: vi.fn(),
          onAnswerDecision: vi.fn(),
          onOpenSubagentRequest: vi.fn(),
          workflowRuns: { openRun: props.openRun, answerQuestion: vi.fn() },
        }}
      >
        <CommandPalette />
      </NeedsYouProvider>
    </OctantCommandProvider>
  );
}

/**
 * The chord is platform-dependent, so every test says which platform it means
 * instead of inheriting whatever the test environment happens to report.
 */
function setPlatform(platform: string): void {
  Object.defineProperty(window.navigator, "platform", { value: platform, configurable: true });
}

/**
 * Press the chord and hand back the search field once focus has actually landed
 * in it. The dialog moves focus on a later animation frame, so a test that types
 * as soon as the chord returns can land its keystrokes on `<body>` instead —
 * the query stays empty, the arrow key never reaches the palette, and the row
 * the assertion reads is whichever one happened to start active.
 */
async function openPalette(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  await user.keyboard("{Meta>}k{/Meta}");
  const search = await screen.findByRole("combobox", {
    name: "Search threads, Projects and commands",
  });
  await waitFor(() => expect(search).toHaveFocus());
  return search;
}

describe("CommandPalette", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setPlatform("MacIntel");
  });
  afterEach(() => Reflect.deleteProperty(window.navigator, "platform"));

  it("opens on Cmd+K, searches and runs by keyboard alone, then restores focus", async () => {
    const user = userEvent.setup();
    harness(hostCommands());
    const opener = screen.getByRole("textbox", { name: "Opener" });
    opener.focus();

    const search = await openPalette(user);

    // An `address` command has no draft to write into here, so the palette must
    // not offer it at all rather than offering a row that would do nothing.
    expect(screen.queryByRole("option", { name: /Writing review/ })).not.toBeInTheDocument();

    await user.keyboard("open");
    const option = screen.getByRole("option", { name: /Open Settings/ });
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(search).toHaveAttribute("aria-activedescendant", option.id);
    expect(screen.getByRole("status")).toHaveTextContent("1 matching result.");

    await user.keyboard("{Enter}");

    expect(openSettings).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).not.toBeInTheDocument();
    // Focus goes back on a later frame too, for the same reason it arrived on one.
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("moves the active option with the arrow keys and dismisses with Escape", async () => {
    const user = userEvent.setup();
    harness(hostCommands());
    await openPalette(user);
    await user.keyboard("{ArrowDown}");

    expect(screen.getByRole("option", { name: /Inbox/ })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("option", { name: /Home/ })).toHaveAttribute("aria-selected", "false");

    await user.keyboard("{Escape}");

    expect(
      screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).not.toBeInTheDocument();
    expect(openHome).not.toHaveBeenCalled();
  });

  it("leaves Ctrl+K to macOS text editing and opens on Ctrl+K everywhere else", async () => {
    const user = userEvent.setup();
    harness(hostCommands());

    // `Ctrl+K` deletes to the end of the line on macOS. The palette must not
    // consume it, and — because the handler cancels what it consumes — must not
    // cancel it either, or every text field in the app loses the command.
    const onApple = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      key: "k",
    });
    act(() => window.dispatchEvent(onApple));

    expect(
      screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).not.toBeInTheDocument();
    expect(onApple.defaultPrevented).toBe(false);

    setPlatform("Win32");
    await user.keyboard("{Control>}k{/Control}");

    expect(
      await screen.findByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).toBeVisible();
  });

  it("answers the user's own chord instead of the default once one is bound", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "octant.keybindings.v1",
      JSON.stringify({ "command-palette": "Mod+Alt+J" }),
    );
    try {
      harness(hostCommands());

      // The default is no longer the palette's chord, so it must fall through.
      await user.keyboard("{Meta>}k{/Meta}");
      expect(
        screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
      ).not.toBeInTheDocument();

      await user.keyboard("{Meta>}{Alt>}j{/Alt}{/Meta}");
      expect(
        await screen.findByRole("combobox", { name: "Search threads, Projects and commands" }),
      ).toBeVisible();
    } finally {
      window.localStorage.removeItem("octant.keybindings.v1");
    }
  });

  it("shows the saved shortcut on New thread and runs its callback", async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      "octant.keybindings.v1",
      JSON.stringify({ "new-thread": "Mod+Alt+J" }),
    );
    try {
      harness(hostCommands());
      await openPalette(user);
      await user.keyboard("new thread");
      expect(screen.getByRole("option", { name: /New thread/ })).toHaveTextContent("⌘⌥J");
      await user.keyboard("{Enter}");
      expect(newThread).toHaveBeenCalledOnce();
    } finally {
      window.localStorage.removeItem("octant.keybindings.v1");
    }
  });

  it("runs the row it marks active when grouping reorders the ranked results", async () => {
    const user = userEvent.setup();
    const openMemoryProject = vi.fn();
    const openTeamMemoryProject = vi.fn();
    const openChatLog = vi.fn();
    const openChatArchive = vi.fn();
    // Ranked order interleaves the groups: the Project titled "Chat" wins on a
    // title prefix, the two thread rows match on a word start, and the second
    // Project ties with them but was built later. Grouping then lifts that
    // second Project above both thread rows.
    harness([
      {
        id: "project:chat",
        title: "Chat",
        group: "Projects",
        action: { kind: "run", run: openMemoryProject },
      },
      {
        id: "thread:log",
        title: "Open chat log",
        group: "Threads",
        action: { kind: "run", run: openChatLog },
      },
      {
        id: "thread:archive",
        title: "Open chat archive",
        group: "Threads",
        action: { kind: "run", run: openChatArchive },
      },
      {
        id: "project:team",
        title: "Team chat",
        group: "Projects",
        action: { kind: "run", run: openTeamMemoryProject },
      },
    ]);

    await openPalette(user);
    await user.keyboard("chat");
    await user.keyboard("{ArrowDown}");

    expect(screen.getByRole("option", { name: /Team chat/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.keyboard("{Enter}");

    // The row the palette drew as active is the command it ran.
    expect(openTeamMemoryProject).toHaveBeenCalledOnce();
    expect(openChatLog).not.toHaveBeenCalled();

    await openPalette(user);
    await user.keyboard("chat");
    await user.hover(screen.getByRole("option", { name: /Open chat log/ }));

    expect(screen.getByRole("option", { name: /Open chat log/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await user.keyboard("{Enter}");

    expect(openChatLog).toHaveBeenCalledOnce();
    expect(openChatArchive).not.toHaveBeenCalled();
  });

  it("shows the bound chord on a command that shares a keybinding", async () => {
    const user = userEvent.setup();
    harness([
      {
        id: "workspace:zen-mode",
        title: "Toggle Zen desk",
        group: "Workspace",
        action: { kind: "run", run: vi.fn() },
      },
    ]);

    await openPalette(user);
    await user.keyboard("zen");

    expect(screen.getByRole("option", { name: /Toggle Zen desk/ })).toHaveTextContent("⌘⌥E");
  });

  it("says a search matched nothing where the rows were, offers to clear it and drops Move", async () => {
    const user = userEvent.setup();
    harness(hostCommands());

    const search = await openPalette(user);
    await user.keyboard("zzzz");

    expect(screen.queryByRole("listbox", { name: "Command results" })).not.toBeInTheDocument();
    expect(screen.getByText(/^Nothing matches\./, { selector: "p:not([role])" })).toBeVisible();
    expect(screen.getByRole("contentinfo")).not.toHaveTextContent("Move");

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByRole("option", { name: /Inbox/ })).toBeVisible();
    expect(screen.getByRole("contentinfo")).toHaveTextContent("↑↓Move");
  });

  it("ends every search on the same words in every message, and hands them to the full search", async () => {
    const user = userEvent.setup();
    const searchMessages = vi.fn();
    harness([
      ...hostCommands(),
      {
        id: "thread:search",
        title: "Search threads",
        group: "Threads",
        action: { kind: "run", run: vi.fn(), search: searchMessages },
      },
    ]);
    await openPalette(user);
    expect(screen.queryByRole("option", { name: /Search messages/ })).toBeNull();

    await user.keyboard("open");
    expect(screen.getAllByRole("option").at(-1)).toHaveTextContent("Search messages for “open”");
    // The best match still answers Enter; with no match the search is the answer.
    expect(screen.getByRole("option", { name: /Open Settings/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.clear(screen.getByRole("combobox"));
    await user.keyboard("zzzz");
    // Nothing was found, said above the one row that can still look further.
    expect(screen.getByText("Nothing matches.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear search" })).toBeVisible();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await user.keyboard("{Enter}");
    expect(searchMessages).toHaveBeenCalledExactlyOnceWith("zzzz");
  });

  it("writes what a command does on the row's second line, leaving the end to its keys", async () => {
    const user = userEvent.setup();
    harness([
      {
        id: "settings:open",
        title: "Open Settings",
        detail: "Every preference in one place",
        group: "Settings",
        action: { kind: "run", run: openSettings },
      },
    ]);

    await openPalette(user);
    await user.keyboard("settings");

    const row = screen.getByRole("option", { name: /Open Settings/ });
    const detail = row.querySelector(".command-palette__result-detail");
    expect(detail).toHaveTextContent("Every preference in one place");
    expect(detail?.parentElement).toHaveClass("command-palette__result-copy");
    expect(detail?.parentElement?.firstElementChild).toHaveTextContent("Open Settings");
    expect(detail?.querySelector(".project-mark")).toBeNull();
  });

  it("opens on what needs the person, their recent threads, the thread in front, then the places", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const hour = 3_600_000;
    const at = (hours: number) => new Date(Date.now() - hours * hour).toISOString();
    const thread = (
      threadId: string,
      title: string,
      hours: number,
      extra: Partial<PaletteThread> = {},
    ): PaletteThread => ({
      mode: "code",
      threadId,
      title,
      projectId: pendingIds.project,
      updatedAt: at(hours),
      ...extra,
    });
    const front = (act: string, title: string): OctantCommand => ({
      id: `thread:front:${act}`,
      title,
      group: "Threads",
      action: { kind: "run", run: vi.fn() },
    });
    harness(
      [
        ...hostCommands(),
        front("pin", "Pin"),
        front("snooze:tomorrow", "Snooze · Tomorrow"),
        front("archive", "Archive this thread"),
      ],
      {
        requests: [codeApproval()],
        refresh: vi.fn(),
        onOpenThread: vi.fn(),
        onAnswerApproval: vi.fn(),
        onAnswerDecision: vi.fn(),
        onOpenSubagentRequest: vi.fn(),
      },
      {
        read: () => [
          thread("t-old", "Oldest", 90),
          thread("t-1", "Round prices", 2, { activity: "working" }),
          thread("t-2", "Import addresses", 3, { unread: true }),
          { mode: "chat", threadId: "t-3", title: "Notes", updatedAt: at(30) },
          thread("t-4", "Tidy the build", 5),
          thread("t-5", "Fix the footer", 4),
          thread("t-front", "On screen", 1),
          thread("t-done", "Put away", 1, { shelf: "completed" }),
          thread("t-server", "On a server", 100, { projectId: "server-project" }),
          thread(pendingIds.checkoutThread, "Fix the parser", 1),
        ],
        frontThreadId: "t-front",
        projectNames,
        onOpenThread,
      },
    );

    await openPalette(user);

    const rows = (name: string) =>
      within(screen.getByRole("group", { name }))
        .getAllByRole("option")
        .map((option) => option.querySelector(".command-palette__result-title")?.textContent);
    expect(screen.getAllByRole("group").map((group) => group.getAttribute("aria-label"))).toEqual([
      "Needs you",
      "Recent threads",
      "This thread",
      "Go to",
    ]);
    // Its Approve and Deny are found by their words, not listed here.
    expect(rows("Needs you")).toEqual(["Fix the parser"]);
    expect(rows("Recent threads")).toEqual([
      "Round prices",
      "Import addresses",
      "Fix the footer",
      "Tidy the build",
      "Notes",
    ]);
    expect(rows("This thread")).toEqual(["Pin", "Archive this thread"]);
    expect(rows("Go to")).toEqual(["Home", "Inbox"]);

    const running = screen.getByRole("option", { name: /Round prices/ });
    expect(running.querySelector(".project-mark[data-scene]")).not.toBeNull();
    expect(running).toHaveTextContent("Library · Working");
    expect(running.querySelector(".command-palette__age")).toHaveTextContent("2h");
    expect(screen.getByRole("option", { name: /Import addresses/ })).toHaveTextContent(
      "Library · Finished",
    );
    expect(
      screen.getByRole("option", { name: /Notes/ }).querySelector(".project-mark"),
    ).toHaveAttribute("data-neutral", "true");

    await user.keyboard("on a server");
    expect(screen.getByRole("option", { name: /On a server/ })).not.toHaveTextContent("No Project");
    await user.clear(screen.getByRole("combobox"));

    await user.keyboard("oldest");
    await user.click(screen.getByRole("option", { name: /Oldest/ }));
    expect(onOpenThread).toHaveBeenCalledWith({
      threadId: "t-old",
      title: "Oldest",
      mode: "code",
      projectId: pendingIds.project,
    });
  });

  it("takes a search typed before the list has loaded, and leaves the field behind alone", async () => {
    const user = userEvent.setup();
    harness(hostCommands());
    const opener = screen.getByRole("textbox", { name: "Opener" });
    opener.focus();

    await user.keyboard("{Meta>}k{/Meta}settings");

    expect(await screen.findByRole("option", { name: /Open Settings/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("combobox")).toHaveValue("settings");
    expect(opener).toHaveValue("");
  });

  it("runs the best match of a search typed before the list has loaded, not the row it opened on", async () => {
    const user = userEvent.setup();
    harness([
      {
        id: "destination:home",
        title: "Home",
        group: "Go to",
        keywords: ["settings"],
        action: { kind: "run", run: openHome },
      },
      ...hostCommands().filter((command) => command.id === "settings:open"),
    ]);

    await user.keyboard("{Meta>}k{/Meta}settings");

    const best = await screen.findByRole("option", { name: /Open Settings/ });
    expect(screen.getByRole("option", { name: /Home/ })).toBeVisible();
    expect(screen.getAllByRole("option")[0]).toBe(best);
    await waitFor(() => expect(best).toHaveAttribute("aria-selected", "true"));
    await user.keyboard("{Enter}");
    expect(openSettings).toHaveBeenCalledOnce();
    expect(openHome).not.toHaveBeenCalled();
  });

  it("drops the key caps and gives each row a control's height where a finger presses it", () => {
    const palette = readFileSync(join(import.meta.dirname, "..", "styles", "palette.css"), "utf8");
    const touch = palette.slice(palette.indexOf("@media (pointer: coarse), (max-width: 560px)"));
    expect(touch).toContain("--oct-menu-row-h: var(--oct-control-height)");
    expect(touch).toMatch(
      /command-palette__shortcut, \.command-palette__result-hint\),\s*\.command-palette__footer \{\s*display: none;/,
    );
  });

  it("cuts a long title at the row's end instead of widening the list", () => {
    const palette = readFileSync(join(import.meta.dirname, "..", "styles", "palette.css"), "utf8");
    expect(palette).toMatch(
      /\.command-palette__group \{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
    expect(palette).toMatch(
      /\.command-palette__result-title,\s*\.command-palette__result-detail \{[^}]*text-overflow: ellipsis;/,
    );
  });

  it("shows the keys that move and close in a quiet footer, without mechanism words", async () => {
    const user = userEvent.setup();
    harness(hostCommands());

    await openPalette(user);

    const footer = screen.getByRole("contentinfo");
    expect(footer).toHaveTextContent("↑↓Move");
    expect(footer).not.toHaveTextContent(/authority|from this computer/);
    expect(footer).toHaveTextContent("Esc");
    expect(footer).toHaveTextContent("Close");
  });

  it("stays inert when this host offers no runnable command", async () => {
    const user = userEvent.setup();
    harness([
      {
        id: "skill:writing",
        title: "Writing review",
        group: "Skills",
        action: { kind: "address", reference: "$writing" },
      },
    ]);

    await user.keyboard("{Meta>}k{/Meta}");

    expect(
      screen.queryByRole("combobox", { name: "Search threads, Projects and commands" }),
    ).not.toBeInTheDocument();
  });

  it("opens on the threads waiting for the person and Enter opens the first one", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const refresh = vi.fn();
    harness(hostCommands(), {
      requests: [codeApproval(), codeQuestion()],
      refresh,
      onOpenThread,
      onAnswerApproval: vi.fn(),
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });

    await openPalette(user);

    expect(refresh).toHaveBeenCalledOnce();
    const groups = screen.getAllByRole("group").map((group) => group.getAttribute("aria-label"));
    expect(groups).toEqual(["Needs you", "Go to"]);
    const row = screen.getByRole("option", { name: /^Fix the parser/ });
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(row).toHaveTextContent("Library · waiting on approval and your answer");

    await user.keyboard("{Enter}");

    expect(onOpenThread).toHaveBeenCalledWith({
      threadId: pendingIds.checkoutThread,
      title: "Fix the parser",
      mode: "code",
      projectId: pendingIds.project,
    });
  });

  it("finds an approval by typing approve and answers it without opening the thread", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const onAnswerApproval = vi.fn();
    const request = { ...codeApproval(), text: "Bash · bun test" };
    harness(hostCommands(), {
      requests: [request],
      refresh: vi.fn(),
      onOpenThread,
      onAnswerApproval,
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });

    await openPalette(user);
    await user.keyboard("approve");
    // Enter allows what this row says, so the row wraps it and never cuts it.
    const approve = screen.getByRole("option", { name: /^Approve: Fix the parser/ });
    expect(approve).toHaveTextContent("Library · Bash · bun test");
    expect(approve).toHaveAttribute("data-whole-detail");
    const palette = readFileSync(join(import.meta.dirname, "..", "styles", "palette.css"), "utf8");
    expect(palette).toMatch(
      /\[data-whole-detail\] \.command-palette__result-detail \{[^}]*overflow: visible;[^}]*white-space: normal;/,
    );
    await user.keyboard("{Enter}");

    expect(onAnswerApproval).toHaveBeenCalledWith(request, "approved");
    expect(onOpenThread).not.toHaveBeenCalled();
  });

  it("opens the thread and approves nothing on approve and Enter when the ask does not fit its row", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const onAnswerApproval = vi.fn();
    harness(hostCommands(), {
      requests: [{ ...codeApproval(), text: "Bash · # tidy\nrm -rf dist" }],
      refresh: vi.fn(),
      onOpenThread,
      onAnswerApproval,
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });

    await openPalette(user);
    await user.keyboard("approve{Enter}");

    expect(onOpenThread).toHaveBeenCalledOnce();
    expect(onAnswerApproval).not.toHaveBeenCalled();
  });

  it("lists a decision's row, opens its thread on Enter, and finds an option by its words", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const onAnswerDecision = vi.fn();
    const request = codeDecision();
    harness(hostCommands(), {
      requests: [request],
      refresh: vi.fn(),
      onOpenThread,
      onAnswerApproval: vi.fn(),
      onAnswerDecision,
      onOpenSubagentRequest: vi.fn(),
    });

    await openPalette(user);
    const row = screen.getByRole("option", { name: /^Fix the parser/ });
    expect(row).toHaveTextContent("Library · waiting on your decision");
    await user.keyboard("{Enter}");
    expect(onOpenThread).toHaveBeenCalledOnce();
    expect(onAnswerDecision).not.toHaveBeenCalled();

    await openPalette(user);
    await user.keyboard("open it{Enter}");
    expect(onAnswerDecision).toHaveBeenCalledWith(request, "Open it");
  });

  it("has no Needs you group when nothing is waiting or the host cannot list it", async () => {
    const user = userEvent.setup();
    const empty = harness(hostCommands(), {
      requests: [],
      refresh: vi.fn(),
      onOpenThread: vi.fn(),
      onAnswerApproval: vi.fn(),
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });

    await openPalette(user);
    expect(screen.queryByRole("group", { name: "Needs you" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    empty.unmount();

    harness(hostCommands());
    await openPalette(user);
    expect(screen.queryByRole("group", { name: "Needs you" })).not.toBeInTheDocument();
  });

  it("opens at once while the waiting list loads, then lists a workflow question that opens its run", async () => {
    const user = userEvent.setup();
    let answer: (list: PendingRequestList) => void = () => undefined;
    const client: PendingRequestClient = {
      list: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    const openRun = vi.fn();
    const question = workflowQuestionFixture();
    render(<LivePendingPalette client={client} openRun={openRun} />);

    await openPalette(user);
    expect(screen.queryByRole("group", { name: "Needs you" })).not.toBeInTheDocument();

    act(() => answer({ requests: [codeApproval(), question], truncated: false }));
    const row = await screen.findByRole("option", { name: /^triage asks: Send the reply\?/ });
    expect(screen.getByRole("option", { name: /^Fix the parser/ })).toBeInTheDocument();

    await user.click(row);
    expect(openRun).toHaveBeenCalledWith({
      runId: String(question.runId),
      projectId: String(question.projectId),
    });
  });

  it("keeps Enter on the first row when the waiting list arrives above it, and leaves a row the person moved to", async () => {
    const source = (requests: NeedsYouSource["requests"]): NeedsYouSource => ({
      requests,
      refresh: vi.fn(),
      onOpenThread: vi.fn(),
      onAnswerApproval: vi.fn(),
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });
    const palette = (requests: NeedsYouSource["requests"]) => (
      <OctantCommandProvider commands={hostCommands()}>
        <NeedsYouProvider projectNames={projectNames} source={source(requests)}>
          <CommandPalette />
        </NeedsYouProvider>
      </OctantCommandProvider>
    );
    const user = userEvent.setup();
    const { rerender } = render(palette([]));
    await openPalette(user);
    expect(screen.getByRole("option", { name: /Home/ })).toHaveAttribute("aria-selected", "true");

    rerender(palette([codeApproval()]));

    const waiting = screen.getByRole("option", { name: /^Fix the parser/ });
    expect(waiting).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowDown}{ArrowDown}");
    const inbox = screen.getByRole("option", { name: /Inbox/ });
    expect(inbox).toHaveAttribute("aria-selected", "true");
    rerender(palette([]));
    expect(screen.getByRole("option", { name: /Inbox/ })).toHaveAttribute("aria-selected", "true");
  });

  it("lists a waiting thread once under a search, with the mark its sidebar row wears", async () => {
    const user = userEvent.setup();
    const waiting: OctantCommand = {
      id: `thread:code:${pendingIds.checkoutThread}`,
      title: "Fix the parser",
      group: "Threads",
      action: { kind: "run", run: vi.fn() },
    };
    harness([...hostCommands(), waiting], {
      requests: [codeApproval()],
      refresh: vi.fn(),
      onOpenThread: vi.fn(),
      onAnswerApproval: vi.fn(),
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });
    await openPalette(user);
    await user.keyboard("parser");

    const rows = screen.getAllByRole("option", { name: /^Fix the parser/ });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector('[data-tone="held"] svg')).not.toBeNull();
    expect(screen.queryByRole("group", { name: "Threads" })).toBeNull();
  });

  it("still lists a thread's approval under Needs you when the workflow question code cannot load", async () => {
    const user = userEvent.setup();
    vi.doMock("./workflowQuestionCommands", () => {
      throw new Error("chunk failed to load");
    });
    try {
      const client: PendingRequestClient = {
        list: async () => ({
          requests: [codeApproval(), workflowQuestionFixture()],
          truncated: false,
        }),
      };
      render(<LivePendingPalette client={client} openRun={vi.fn()} />);

      await openPalette(user);
      expect(await screen.findByRole("option", { name: /^Fix the parser/ })).toBeInTheDocument();
      expect(screen.getByRole("group", { name: "Needs you" })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /^triage asks:/ })).not.toBeInTheDocument();
    } finally {
      vi.doUnmock("./workflowQuestionCommands");
    }
  });

  it("keeps the published command array reference stable across re-renders while running the latest closure", () => {
    const firstRun = vi.fn();
    const secondRun = vi.fn();
    const observed: Array<ReadonlyArray<OctantCommand>> = [];

    function Reader() {
      observed.push(useOctantCommands());
      return null;
    }

    const firstCommands: ReadonlyArray<OctantCommand> = [
      {
        id: "thread:new",
        title: "New thread",
        group: "Threads",
        action: { kind: "run", run: firstRun },
      },
    ];
    const secondCommands: ReadonlyArray<OctantCommand> = [
      {
        id: "thread:new",
        title: "New thread",
        group: "Threads",
        action: { kind: "run", run: secondRun },
      },
    ];

    const view = render(
      <OctantCommandProvider commands={firstCommands}>
        <Reader />
      </OctantCommandProvider>,
    );
    expect(observed).toHaveLength(1);

    view.rerender(
      <OctantCommandProvider commands={secondCommands}>
        <Reader />
      </OctantCommandProvider>,
    );
    expect(observed).toHaveLength(2);
    expect(observed[1]).toBe(observed[0]);

    const published = observed[1]?.[0];
    expect(published?.action.kind).toBe("run");
    if (published?.action.kind === "run") published.action.run();
    expect(firstRun).not.toHaveBeenCalled();
    expect(secondRun).toHaveBeenCalledOnce();
  });
});
