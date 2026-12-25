import type {
  ProjectTerminalCommand,
  ProjectTerminalResult,
} from "@octant/contracts/project-terminals";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProjectFileViewContext } from "../code/projectFileView";
import { TerminalEditorContext } from "../code/terminalEditor";
import { describe, expect, it, vi } from "vitest";
import type { XtermAdapterRuntime } from "../code/XtermTerminalAdapter";
import { ZenProjectTerminalCard } from "./ZenProjectTerminalCard";

const projectId = "00000000-0000-4000-8000-000000000091" as never;
const terminalId = "00000000-0000-4000-8000-000000000092" as never;

function running(text?: string, afterCharacters = 0): ProjectTerminalResult {
  return {
    kind: "project-terminal",
    terminal: { projectId, terminalId, state: "running", posture: "approval-gated" },
    ...(text === undefined
      ? {}
      : { output: { text, replace: false, characters: afterCharacters + text.length } }),
  };
}

function client(answer: (command: ProjectTerminalCommand) => ProjectTerminalResult) {
  return { execute: vi.fn(async (command: ProjectTerminalCommand) => answer(command)) };
}

function xtermRuntime() {
  let options: Parameters<XtermAdapterRuntime["mount"]>[1] | undefined;
  const setOutput = vi.fn();
  const loadRuntime = vi.fn(
    async (): Promise<XtermAdapterRuntime> => ({
      mount: (_element, value) => {
        options = value;
        return {
          dispose: vi.fn(),
          focus: vi.fn(),
          readSelection: () => "",
          setInteractive: vi.fn(),
          setOutput,
        };
      },
    }),
  );
  return {
    loadRuntime,
    setOutput,
    get options() {
      return options;
    },
  };
}

const CURSOR_QUESTION = "\u001b[6n";
const CURSOR_ANSWER = "\u001b[24;1R";
const ATTRIBUTES_QUESTION = "\u001b[c";
const ATTRIBUTES_ANSWER = "\u001b[?1;2c";

/**
 * Draws as the terminal engine does where it matters here: each question in
 * what it draws is answered through onData, as typed input, while the
 * terminal takes input.
 */
function answeringRuntime() {
  let options: Parameters<XtermAdapterRuntime["mount"]>[1] | undefined;
  let interactive = false;
  let drawn = "";
  let mounts = 0;
  // As the terminal does: output written again is a replay, and only live
  // output, or the opening of a shell the view started, is answered.
  const draw = (text: string, live: boolean) => {
    drawn += text;
    if (!live) return;
    for (const [question, answer] of [
      [CURSOR_QUESTION, CURSOR_ANSWER],
      [ATTRIBUTES_QUESTION, ATTRIBUTES_ANSWER],
    ] as const) {
      for (let at = text.indexOf(question); at !== -1; at = text.indexOf(question, at + 1)) {
        if (interactive) options?.onData(answer);
      }
    }
  };
  const appendOutput = vi.fn((chunk: string) => draw(chunk, true));
  const loadRuntime = async (): Promise<XtermAdapterRuntime> => ({
    mount: (_element, value) => {
      options = value;
      interactive = value.interactive;
      mounts += 1;
      drawn = "";
      draw(value.output, value.outputIsOpening === true);
      return {
        appendOutput,
        replaceOutput: (next, opening) => {
          drawn = "";
          draw(next, opening === true);
        },
        dispose: () => undefined,
        focus: () => undefined,
        readSelection: () => "",
        setInteractive: (next) => {
          interactive = next;
        },
        setOutput: (next) => {
          if (next.startsWith(drawn)) draw(next.slice(drawn.length), true);
          else {
            drawn = "";
            draw(next, false);
          }
        },
      };
    },
  });
  return {
    appendOutput,
    loadRuntime,
    get drawn() {
      return drawn;
    },
    get mounts() {
      return mounts;
    },
  };
}

function writesOf(shell: ReturnType<typeof client>): ReadonlyArray<string> {
  return shell.execute.mock.calls.flatMap(([command]) =>
    command.kind === "write" ? [command.data] : [],
  );
}

describe("ZenProjectTerminalCard", () => {
  it("draws a picked-up shell's recent output without answering its questions, and answers the ones asked after", async () => {
    let asks = false;
    const shell = client((command) => {
      if (command.kind === "attach") return running(`% ${ATTRIBUTES_QUESTION}ls`);
      if (command.kind !== "read-output") return running();
      const question = asks ? CURSOR_QUESTION : "";
      asks = false;
      return {
        kind: "project-terminal",
        terminal: { projectId, terminalId, state: "running", posture: "approval-gated" },
        output: {
          text: question,
          replace: false,
          characters: command.afterCharacters + question.length,
        },
      };
    });
    const runtime = answeringRuntime();
    render(
      <ZenProjectTerminalCard
        client={shell}
        live
        loadRuntime={runtime.loadRuntime}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );
    await waitFor(() => expect(runtime.drawn).toContain("ls"));

    asks = true;
    await waitFor(() => expect(writesOf(shell)).toContain(CURSOR_ANSWER), { timeout: 5000 });
    // The question in the past output went unanswered; the live one, once.
    expect(writesOf(shell)).toEqual([CURSOR_ANSWER]);
    expect(runtime.appendOutput).toHaveBeenCalledExactlyOnceWith(CURSOR_QUESTION, "live");
  });

  it("preserves a split copy through idle polls but drops it across an empty reconnect", async () => {
    const prefix = "\u001b]52;c;YQ==";
    const suffix = "\u0007";
    const reads = [prefix, "", suffix, prefix, new Error("offline"), "", suffix];
    const runtime = answeringRuntime();
    const shell = client((command) => {
      if (command.kind !== "read-output") return running();
      const chunk = runtime.mounts === 0 ? "" : (reads.shift() ?? "");
      if (chunk instanceof Error) throw chunk;
      return running(chunk, command.afterCharacters);
    });

    vi.useFakeTimers();
    const view = render(
      <ZenProjectTerminalCard
        client={shell}
        live
        loadRuntime={runtime.loadRuntime}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );
    try {
      await act(async () => vi.advanceTimersByTimeAsync(0));
      await act(async () => vi.advanceTimersByTimeAsync(4_000));
      expect(runtime.appendOutput.mock.calls).toEqual([
        [prefix, "live"],
        [suffix, "live"],
        [prefix, "live"],
        ["", "history"],
        [suffix, "live"],
      ]);
      expect(runtime.drawn).toBe((prefix + suffix).repeat(2));
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("answers the start-up question of a shell it was told it started", async () => {
    const shell = client((command) =>
      command.kind === "attach" ? running(`${ATTRIBUTES_QUESTION}Welcome to fish`) : running(""),
    );
    const runtime = answeringRuntime();
    render(
      <ZenProjectTerminalCard
        client={shell}
        live
        loadRuntime={runtime.loadRuntime}
        projectId={projectId}
        startedHere
        terminalId={terminalId}
      />,
    );

    await waitFor(() => expect(writesOf(shell)).toEqual([ATTRIBUTES_ANSWER]));
  });

  it("does not answer a shell's start-up question again when it returns to its slot", async () => {
    let asks = false;
    const shell = client((command) => {
      if (command.kind === "attach") return running(`${ATTRIBUTES_QUESTION}Welcome to fish`);
      if (command.kind !== "read-output") return running();
      const question = asks ? CURSOR_QUESTION : "";
      asks = false;
      return {
        kind: "project-terminal",
        terminal: { projectId, terminalId, state: "running", posture: "approval-gated" },
        output: {
          text: question,
          replace: false,
          characters: command.afterCharacters + question.length,
        },
      };
    });
    const runtime = answeringRuntime();
    const card = (live: boolean) => (
      <ZenProjectTerminalCard
        client={shell}
        live={live}
        loadRuntime={runtime.loadRuntime}
        projectId={projectId}
        startedHere
        terminalId={terminalId}
      />
    );
    const view = render(card(true));
    await waitFor(() => expect(writesOf(shell)).toEqual([ATTRIBUTES_ANSWER]));

    view.rerender(card(false));
    expect(await screen.findByText(/paused while this card is out of view/i)).toBeVisible();
    view.rerender(card(true));
    await waitFor(() => expect(runtime.mounts).toBe(2));
    await waitFor(() =>
      expect(
        shell.execute.mock.calls.filter(([command]) => command.kind === "attach"),
      ).toHaveLength(2),
    );
    await waitFor(() => expect(runtime.drawn).toContain("Welcome to fish"));

    // A question asked after the return is still answered, and is the only
    // answer since the first.
    asks = true;
    await waitFor(() => expect(writesOf(shell)).toContain(CURSOR_ANSWER), { timeout: 5000 });
    expect(writesOf(shell)).toEqual([ATTRIBUTES_ANSWER, CURSOR_ANSWER]);
  });

  it("offers Restart when a shell it was following is ended by a host restart, and starts only one replacement", async () => {
    let restarted = false;
    const shell = client((command) =>
      command.kind === "attach"
        ? running("% ")
        : !restarted
          ? running("")
          : {
              kind: "project-terminal-refused",
              reason: "host-restarted",
              message: "This terminal ended when Octant restarted.",
            },
    );
    const onRestart = vi.fn(async () => true);
    const runtime = xtermRuntime();
    render(
      <ZenProjectTerminalCard
        client={shell}
        live
        loadRuntime={runtime.loadRuntime}
        onRestart={onRestart}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );
    await waitFor(() => expect(runtime.options).toBeDefined());
    restarted = true;

    const button = await screen.findByRole(
      "button",
      { name: "Restart terminal" },
      { timeout: 5000 },
    );
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    fireEvent.click(button);
    expect(onRestart).toHaveBeenCalledTimes(1);
  });

  it("offers a shell a host restart ended back in one click, and only that shell", async () => {
    const ended = client(() => ({
      kind: "project-terminal-refused",
      reason: "host-restarted",
      message: "This terminal ended when Octant restarted.",
    }));
    const onRestart = vi.fn(async () => true);
    const { unmount } = render(
      <ZenProjectTerminalCard
        client={ended}
        live
        onRestart={onRestart}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );

    expect(await screen.findByText("This terminal ended when Octant restarted.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Restart terminal" }));
    expect(onRestart).toHaveBeenCalledTimes(1);
    // The card never starts a shell itself; the new one is the ordinary start.
    expect(ended.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start" }),
      expect.anything(),
    );
    unmount();

    const gone = client(() => ({
      kind: "project-terminal-refused",
      reason: "unavailable",
      message: "This terminal is not running on this host.",
    }));
    render(
      <ZenProjectTerminalCard
        client={gone}
        live
        onRestart={onRestart}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );
    expect(await screen.findByText("This terminal is not running on this host.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Restart terminal" })).not.toBeInTheDocument();
  });

  it("attaches to the Project's shell it was pinned to and sends what the person types", async () => {
    const shell = client((command) =>
      command.kind === "attach"
        ? running("% ")
        : running(command.kind === "write" ? undefined : ""),
    );
    const runtime = xtermRuntime();
    render(
      <ZenProjectTerminalCard
        client={shell}
        live
        loadRuntime={runtime.loadRuntime}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );

    await waitFor(() => expect(runtime.options).toBeDefined());
    expect(shell.execute).toHaveBeenCalledWith(
      { kind: "attach", projectId, terminalId, replayLines: 10_000 },
      expect.anything(),
    );
    // A pinned card is a window onto a shell, never a way to open one.
    expect(shell.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start" }),
      expect.anything(),
    );

    runtime.options?.onData("ls\r");
    await waitFor(() =>
      expect(shell.execute).toHaveBeenCalledWith(
        { kind: "write", projectId, terminalId, data: "ls\r" },
        undefined,
      ),
    );
  });

  it("where no editor can be launched, a path in a Work Project terminal opens in Octant's file view", async () => {
    const shell = client((command) => running(command.kind === "attach" ? "% " : ""));
    const fileView = vi.fn(async () => undefined);
    const editor = vi.fn(async () => undefined);
    const card = (withEditor: boolean) => {
      const runtime = xtermRuntime();
      const view = render(
        <TerminalEditorContext value={withEditor ? editor : undefined}>
          <ProjectFileViewContext value={fileView}>
            <ZenProjectTerminalCard
              client={shell}
              live
              loadRuntime={runtime.loadRuntime}
              projectId={projectId}
              terminalId={terminalId}
            />
          </ProjectFileViewContext>
        </TerminalEditorContext>,
      );
      return { runtime, view };
    };
    const file = { path: "notes/plan.md", line: 3 };

    const browserTab = card(false);
    await waitFor(() => expect(browserTab.runtime.options?.onLink).toBeDefined());
    await act(async () => browserTab.runtime.options?.onLink?.({ kind: "path", file }, false));
    // The card names itself, so the host reads a relative path from the
    // folder this shell started in.
    expect(fileView).toHaveBeenCalledExactlyOnceWith(projectId, file, String(terminalId));
    browserTab.view.unmount();

    // The desktop app with an editor opens it there, on a plain click.
    const desktop = card(true);
    await waitFor(() => expect(desktop.runtime.options?.onLink).toBeDefined());
    await act(async () => desktop.runtime.options?.onLink?.({ kind: "path", file }, false));
    expect(editor).toHaveBeenCalledExactlyOnceWith(
      { kind: "project", projectId, terminalId: String(terminalId) },
      file,
    );
    expect(fileView).toHaveBeenCalledOnce();
  });

  it("says what the host said when the Project's shell was ended", async () => {
    const revoked = client(() => ({
      kind: "project-terminal-refused",
      reason: "authority-revoked",
      message: "This Project is archived, so its terminal ended.",
    }));
    render(
      <ZenProjectTerminalCard
        client={revoked}
        live
        loadRuntime={xtermRuntime().loadRuntime}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "This Project is archived, so its terminal ended.",
      ),
    );
  });

  it("stops reading the shell while the card is out of view", () => {
    const paused = client(() => running(""));
    render(
      <ZenProjectTerminalCard
        client={paused}
        live={false}
        loadRuntime={xtermRuntime().loadRuntime}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(/paused while this card is out of view/i);
    expect(paused.execute).not.toHaveBeenCalled();
  });

  it("offers to open the Work task's provider in a terminal of its own, without starting it here", async () => {
    const shell = client(() => running(""));
    const open = vi.fn();
    const runtime = xtermRuntime();
    render(
      <ZenProjectTerminalCard
        client={shell}
        live
        loadRuntime={runtime.loadRuntime}
        onOpenProviderTerminal={{ name: "Google Antigravity", open }}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );

    // The menu's trigger appears with the shell's first read, before the
    // terminal finishes loading; twice in merge-queue runs a click landing in
    // that gap left the trigger at aria-expanded="false" and drew no menu.
    // Wait until the terminal is mounted, then click once.
    const trigger = await screen.findByRole("button", { name: "More terminal actions" });
    await waitFor(() => expect(runtime.options).toBeDefined());
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open Google Antigravity terminal" }),
    );
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(shell.execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start" }),
      expect.anything(),
    );
  });

  it("says a Work task's provider program runs outside the task's record, and a shell's card does not", async () => {
    const { unmount } = render(
      <ZenProjectTerminalCard
        client={client(() => running(""))}
        live
        loadRuntime={xtermRuntime().loadRuntime}
        projectId={projectId}
        providerProgramName="Gemini CLI"
        terminalId={terminalId}
      />,
    );
    expect(
      await screen.findByText(/Gemini CLI runs here on its own, with its own approvals/),
    ).toHaveTextContent("outside this thread's record and usage");
    unmount();

    render(
      <ZenProjectTerminalCard
        client={client(() => running(""))}
        live
        loadRuntime={xtermRuntime().loadRuntime}
        projectId={projectId}
        terminalId={terminalId}
      />,
    );
    await screen.findByRole("button", { name: "More terminal actions" });
    expect(screen.queryByText(/runs here on its own/)).toBeNull();
  });
});
