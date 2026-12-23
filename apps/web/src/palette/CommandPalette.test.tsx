import { act, render, screen, waitFor } from "@testing-library/react";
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

function harness(commands: ReadonlyArray<OctantCommand>, needsYou?: NeedsYouSource) {
  return render(
    <OctantCommandProvider commands={commands}>
      <NeedsYouProvider projectNames={projectNames} source={needsYou}>
        <input aria-label="Opener" />
        <CommandPalette />
      </NeedsYouProvider>
    </OctantCommandProvider>,
  );
}

const newThread = vi.fn();
const openSettings = vi.fn();

function hostCommands(): ReadonlyArray<OctantCommand> {
  return [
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
  const search = await screen.findByRole("combobox", { name: "Search commands" });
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
    expect(screen.getByRole("status")).toHaveTextContent("1 matching command.");

    await user.keyboard("{Enter}");

    expect(openSettings).toHaveBeenCalledOnce();
    expect(screen.queryByRole("combobox", { name: "Search commands" })).not.toBeInTheDocument();
    // Focus goes back on a later frame too, for the same reason it arrived on one.
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("moves the active option with the arrow keys and dismisses with Escape", async () => {
    const user = userEvent.setup();
    harness(hostCommands());
    await openPalette(user);
    await user.keyboard("{ArrowDown}");

    expect(screen.getByRole("option", { name: /Open Settings/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("option", { name: /New thread/ })).toHaveAttribute(
      "aria-selected",
      "false",
    );

    await user.keyboard("{Escape}");

    expect(screen.queryByRole("combobox", { name: "Search commands" })).not.toBeInTheDocument();
    expect(newThread).not.toHaveBeenCalled();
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

    expect(screen.queryByRole("combobox", { name: "Search commands" })).not.toBeInTheDocument();
    expect(onApple.defaultPrevented).toBe(false);

    setPlatform("Win32");
    await user.keyboard("{Control>}k{/Control}");

    expect(screen.getByRole("combobox", { name: "Search commands" })).toBeVisible();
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
      expect(screen.queryByRole("combobox", { name: "Search commands" })).not.toBeInTheDocument();

      await user.keyboard("{Meta>}{Alt>}j{/Alt}{/Meta}");
      expect(screen.getByRole("combobox", { name: "Search commands" })).toBeVisible();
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
      expect(screen.getByRole("option", { name: /New thread/ })).toHaveTextContent("⌘⌥J");
      await user.keyboard("{Enter}");
      expect(newThread).toHaveBeenCalledOnce();
    } finally {
      window.localStorage.removeItem("octant.keybindings.v1");
    }
  });

  it("runs the row it marks active when grouping reorders the ranked results", async () => {
    const user = userEvent.setup();
    const openChatProject = vi.fn();
    const openTeamChatProject = vi.fn();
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
        action: { kind: "run", run: openChatProject },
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
        action: { kind: "run", run: openTeamChatProject },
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
    expect(openTeamChatProject).toHaveBeenCalledOnce();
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

    expect(screen.getByRole("option", { name: /Toggle Zen desk/ })).toHaveTextContent("⌘⌥E");
  });

  it("says a search matched nothing where the rows were, offers to clear it and drops Move", async () => {
    const user = userEvent.setup();
    harness(hostCommands());

    const search = await openPalette(user);
    await user.keyboard("zzzz");

    expect(screen.queryByRole("listbox", { name: "Command results" })).not.toBeInTheDocument();
    expect(screen.getByText(/^No commands match\./, { selector: "p:not([role])" })).toBeVisible();
    expect(screen.getByRole("contentinfo")).not.toHaveTextContent("Move");

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByRole("option", { name: /Open Settings/ })).toBeVisible();
    expect(screen.getByRole("contentinfo")).toHaveTextContent("↑↓Move");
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

    const row = screen.getByRole("option", { name: /Open Settings/ });
    const detail = row.querySelector(".command-palette__result-detail");
    expect(detail).toHaveTextContent("Every preference in one place");
    expect(detail?.parentElement).toHaveClass("command-palette__result-copy");
    expect(detail?.parentElement?.firstElementChild).toHaveTextContent("Open Settings");
    expect(detail?.querySelector(".project-mark")).toBeNull();
  });

  it("names a thread's Project behind the Project's mark", async () => {
    const user = userEvent.setup();
    harness([
      {
        id: "thread:code:t1",
        title: "Open Round prices",
        detail: "Harbor",
        projectId: "p-1",
        group: "Threads",
        action: { kind: "run", run: openSettings },
      },
    ]);

    await openPalette(user);

    const detail = screen
      .getByRole("option", { name: /Open Round prices/ })
      .querySelector(".command-palette__result-detail");
    expect(detail?.querySelector(".project-mark")).toHaveTextContent("HA");
    expect(detail).toHaveTextContent("Harbor");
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

    expect(screen.queryByRole("combobox", { name: "Search commands" })).not.toBeInTheDocument();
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
    expect(groups).toEqual(["Needs you", "Threads", "Settings"]);
    const row = screen.getByRole("option", { name: /^Fix the parser/ });
    expect(row).toHaveAttribute("aria-selected", "true");
    expect(row).toHaveTextContent("Library · waiting on approval and your answer");

    await user.keyboard("{Enter}");

    expect(onOpenThread).toHaveBeenCalledWith({
      threadId: pendingIds.codeThread,
      title: "Fix the parser",
      mode: "code",
      projectId: pendingIds.project,
    });
  });

  it("finds an approval by typing approve and answers it without opening the thread", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const onAnswerApproval = vi.fn();
    const request = codeApproval();
    harness(hostCommands(), {
      requests: [request],
      refresh: vi.fn(),
      onOpenThread,
      onAnswerApproval,
      onAnswerDecision: vi.fn(),
      onOpenSubagentRequest: vi.fn(),
    });

    await openPalette(user);
    await user.keyboard("approve{Enter}");

    expect(onAnswerApproval).toHaveBeenCalledWith(request, "approved");
    expect(onOpenThread).not.toHaveBeenCalled();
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
