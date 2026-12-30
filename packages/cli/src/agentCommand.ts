import { threadRouteOption } from "./threadBinding";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import {
  nativeHarnessApprovalSessionAnswer,
  nativeHarnessStatusLabel,
  nativeHarnessTaskLabel,
  withoutFollowUpBlocks,
} from "@octant/domain";
import {
  NativeHarnessSessionView,
  type ThreadRoute,
  NativeHarnessRoutingSettings,
  NativeHarnessFollowUpActivationResult,
  NativeHarnessFollowUpPreview,
  ProjectBootstrap,
  type Questionnaire,
  decodeHostAnswer,
} from "@octant/contracts";
import {
  approvalDecisionBody,
  approvalOutsideContentText,
  approvalText,
  chosenCommandHosts,
  commandHostLines,
  listAgentThreads,
  openAgentSideChat,
  preselectedCommandHosts,
  readAgentGoal,
  readCommandHostNumbers,
  reviseAgentGoal,
} from "./agentHost";
import {
  forkAgentThread,
  listAgentCheckpoints,
  markAgentCheckpoint,
  restoreAgentCheckpoint,
  type AgentBranchResult,
} from "./agentBranches";
import {
  childDetailLines,
  childListLines,
  childQuestion,
  listAgentChildren,
  pickAgentChild,
  readAgentChild,
  replyToAgentChild,
} from "./agentChildren";
import { AgentWake, followAgentThread } from "./agentLiveFeed";
import { askSiteApproval, listAgentSiteApprovals } from "./agentSiteApprovals";
import {
  attachAgentThread,
  agentThreadPort,
  openAgentThreadById,
  openFolderlessAgentThread,
  type AgentPendingQuestion,
  type AgentThreadPort,
  createAgentThread,
  isAgentSnapshotRunning,
  projectHolding,
} from "./agentThread";
import {
  stepWorkQuestionnaire,
  workQuestionnaireText,
  type AgentQuestionnaireAnswer,
} from "./agentWorkRequests";
import { openAndReadAgentThread, readActiveProjects, startAgentTurn } from "./agentStart";
import { runAgentTui } from "./agentTui";
import {
  defaultCheckpointLabel,
  describeAgentGoal,
  describeAgentGoalLedger,
  isTuiThemeId,
  type TuiThemeId,
} from "./agentTuiModel";
import { failureMessage, type OpenedLocalControlSession } from "./localControl";
import { addProject } from "./projectCommand";

export type AgentCliCommand =
  | {
      readonly action: "agent";
      /** `--prompt`: one turn, then exit, for scripts. */
      readonly prompt?: string;
      /** A bare prompt (`octant "fix the tests"`): the first turn of a session that stays open. */
      readonly openingPrompt?: string;
      readonly threadId?: string;
      readonly project?: string;
      readonly title?: string;
      readonly json: boolean;
      /** Line mode even on a terminal that could draw the full screen. */
      readonly plain: boolean;
      readonly theme?: TuiThemeId;
      /** Attach to the latest thread instead of creating one: this folder's checkout or folder Project first, else Chat. */
      readonly last: boolean;
      /** No desktop notification when a turn ends. */
      readonly quiet: boolean;
      /** `auto` follows the folder: a checkout or folder Project holding it, else Chat. */
      readonly mode: ThreadRoute | "auto";
      /** A model for a new thread: `model` or `account/model`. */
      readonly model?: string;
      /** The access a new folder or checkout thread starts at, as the composer's mode picker names it. */
      readonly access?: AgentAccessMode;
      /** Keep the OS sandbox and proxied network on at Full access (needs --access full-access). */
      readonly sandbox?: boolean;
      /**
       * `--full-access`: the person's per-run flag. This run's new thread alone
       * starts at Full access, journaled as the person's flag; the Project
       * keeps the level it had, unlike `--access full-access`.
       */
      readonly fullAccessRun?: true;
      /**
       * Start the prompt's turn and return once the host lists it, without
       * waiting for the reply; approvals and questions wait in Octant.
       */
      readonly detach?: true;
    }
  | { readonly action: "agent-status"; readonly threadId: string; readonly json: boolean }
  | { readonly action: "harness-slots"; readonly json: boolean }
  | { readonly action: "harness-session"; readonly threadId: string; readonly json: boolean }
  | {
      readonly action: "harness-agents";
      readonly threadId: string;
      /** A helper by list number or the start of its id; absent lists them all. */
      readonly child?: string;
      readonly json: boolean;
    };

const AGENT_ACCESS_MODES = ["ask-first", "accept-edits", "auto", "plan", "full-access"] as const;
export type AgentAccessMode = (typeof AGENT_ACCESS_MODES)[number];

/** Whether `--name` is one of `octant agent`'s own flags. */
export function isAgentFlag(name: string): boolean {
  return AGENT_FLAGS.includes(name);
}

/** Thread ids are UUIDs in every mode. */
function isThreadId(value: string | undefined): boolean {
  return (
    value !== undefined &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function isAgentAccessMode(value: string): value is AgentAccessMode {
  return (AGENT_ACCESS_MODES as ReadonlyArray<string>).includes(value);
}

/** `octant agent`'s flags that take no value, so the word after one stays in the prompt. */
export const AGENT_SWITCHES: ReadonlyArray<string> = [
  "json",
  "plain",
  "last",
  "quiet",
  "sandbox",
  "detach",
  "full-access",
];

const AGENT_FLAGS: ReadonlyArray<string> = [
  "prompt",
  "thread",
  "project",
  "title",
  "json",
  "plain",
  "theme",
  "last",
  "quiet",
  "mode",
  "model",
  "access",
  "sandbox",
  "detach",
  "full-access",
];

export function resolveAgentCliCommand(
  command: string,
  positional: readonly string[],
  flags: Readonly<Record<string, string | boolean>>,
): AgentCliCommand | undefined {
  // `octant agent status <thread-id>` only when the second word is a thread id;
  // any other words after `agent` are a prompt (`octant agent status of CI`).
  if (command === "agent" && positional[0] === "status" && isThreadId(positional[1])) {
    const threadId = positional[1] ?? "";
    if (positional.length !== 2) return undefined;
    if (Object.keys(flags).some((flag) => flag !== "json")) return undefined;
    return { action: "agent-status", threadId, json: flags.json === true };
  }
  if (command === "agent") {
    if (Object.keys(flags).some((flag) => !AGENT_FLAGS.includes(flag))) return undefined;
    // The argument parser never gives a switch a value, so the prompt's
    // words arrive in order around them; a value here is a caller's mistake.
    if (AGENT_SWITCHES.some((flag) => flags[flag] !== undefined && flags[flag] !== true)) {
      return undefined;
    }
    const openingPrompt = positional.join(" ").trim();
    const text = (flag: string) =>
      typeof flags[flag] === "string" ? String(flags[flag]) : undefined;
    const prompt = text("prompt");
    const threadId = text("thread");
    const project = text("project");
    const title = text("title");
    const theme = text("theme");
    const model = text("model");
    const access = text("access");
    if (theme !== undefined && !isTuiThemeId(theme)) return undefined;
    if (access !== undefined && !isAgentAccessMode(access)) return undefined;
    // The sandbox only exists at Full access, so asking for it with any other
    // level (or none) is refused rather than quietly ignored.
    // The per-run flag starts a new thread at Full access; it neither names
    // another level nor reaches a thread that already exists.
    const fullAccessRun = flags["full-access"] === true;
    if (
      fullAccessRun &&
      ((access !== undefined && access !== "full-access") ||
        threadId !== undefined ||
        flags.last === true)
    )
      return undefined;
    if (flags.sandbox === true && access !== "full-access" && !fullAccessRun) return undefined;
    // `--prompt` runs one turn and exits; a bare prompt opens the session with it.
    if (prompt !== undefined && openingPrompt.length > 0) return undefined;
    // Detaching starts one turn, so it needs the prompt to start it with.
    if (flags.detach !== undefined && (flags.detach !== true || prompt === undefined)) {
      return undefined;
    }
    const option = text("mode") ?? "auto";
    const mode = option === "auto" ? option : threadRouteOption(option);
    if (mode === undefined) return undefined;
    return {
      action: "agent",
      ...(prompt === undefined ? {} : { prompt }),
      ...(openingPrompt.length === 0 ? {} : { openingPrompt }),
      ...(threadId === undefined ? {} : { threadId }),
      ...(project === undefined ? {} : { project }),
      ...(title === undefined ? {} : { title }),
      ...(model === undefined ? {} : { model }),
      ...(fullAccessRun
        ? { access: "full-access" as const, fullAccessRun: true as const }
        : access === undefined
          ? {}
          : { access }),
      ...(flags.sandbox === true ? { sandbox: true } : {}),
      ...(flags.detach === true ? { detach: true as const } : {}),
      json: flags.json === true,
      plain: flags.plain === true,
      last: flags.last === true,
      quiet: flags.quiet === true,
      mode,
      ...(theme === undefined ? {} : { theme }),
    };
  }
  if (command === "harness") {
    const [action, threadId] = positional;
    if (Object.keys(flags).some((flag) => flag !== "json")) return undefined;
    if (action === "slots" && positional.length === 1) {
      return { action: "harness-slots", json: flags.json === true };
    }
    if (action === "session" && threadId !== undefined && positional.length === 2) {
      return { action: "harness-session", threadId, json: flags.json === true };
    }
    if (action === "agents" && threadId !== undefined && positional.length <= 3) {
      const child = positional[2];
      return {
        action: "harness-agents",
        threadId,
        ...(child === undefined ? {} : { child }),
        json: flags.json === true,
      };
    }
  }
  return undefined;
}

/** One reader over stdin shared by the prompt loop and the questions a turn asks. */
interface LineSource {
  /**
   * The next line, or undefined once stdin has ended. With a signal, aborting
   * it also resolves undefined and takes the wait back, so the line typed
   * afterwards is the next caller's and not swallowed by an abandoned prompt.
   */
  readonly next: (signal?: AbortSignal) => Promise<string | undefined>;
  readonly close: () => void;
}

export function lineSource(stdin: NodeJS.ReadableStream): LineSource {
  const lines = createInterface({ input: stdin, terminal: false });
  const queue: string[] = [];
  const waiters: Array<(line: string | undefined) => void> = [];
  let closed = false;
  lines.on("line", (line) => {
    const waiter = waiters.shift();
    if (waiter !== undefined) waiter(line);
    else queue.push(line);
  });
  lines.on("close", () => {
    closed = true;
    for (const waiter of waiters.splice(0)) waiter(undefined);
  });
  return {
    next: (signal) =>
      new Promise((resolve) => {
        const queued = queue.shift();
        if (queued !== undefined) resolve(queued);
        else if (closed || signal?.aborted === true) resolve(undefined);
        else {
          const waiter = (line: string | undefined) => {
            signal?.removeEventListener("abort", withdraw);
            resolve(line);
          };
          const withdraw = () => {
            const at = waiters.indexOf(waiter);
            if (at >= 0) waiters.splice(at, 1);
            resolve(undefined);
          };
          signal?.addEventListener("abort", withdraw, { once: true });
          waiters.push(waiter);
        }
      }),
    close: () => lines.close(),
  };
}

export interface RunAgentCliCommandInput {
  readonly command: AgentCliCommand;
  readonly session: OpenedLocalControlSession;
  readonly stdin: NodeJS.ReadableStream;
  readonly stdout: { readonly write: (chunk: string) => unknown };
  readonly stderr: { readonly write: (chunk: string) => unknown };
  readonly pollIntervalMs?: number;
  readonly signal?: AbortSignal;
  /** Whether stdout is a terminal that can draw the full screen. */
  readonly interactive?: boolean;
  /** The folder a new thread follows; the process's own when absent. */
  readonly cwd?: string;
}

/**
 * `octant agent`: a thread on this host, driven from the terminal.
 *
 * The CLI is an ordinary client of the same routes the app uses. It creates
 * or attaches to a text thread, sends each prompt as a turn, prints the reply
 * as it lands in the journal, and reads the thread's harness session for
 * `/session`. There is no private session store: everything it shows is what
 * the web and the phone would show for the same thread.
 */
export async function runAgentCliCommand(input: RunAgentCliCommandInput): Promise<number> {
  if (input.command.action === "harness-slots") {
    const response = await input.session.send({
      path: "/api/native-harness/routing",
      method: "GET",
    });
    if (response.status !== 200) {
      input.stderr.write(
        `${failureMessage(response, "Model roles are unavailable on this computer.")}\n`,
      );
      return 1;
    }
    const settings = decodeHostAnswer(NativeHarnessRoutingSettings)(
      (response.body as { settings: unknown }).settings,
    );
    if (input.command.json) {
      input.stdout.write(`${JSON.stringify(settings)}\n`);
      return 0;
    }
    if (settings.configuration.slots.length === 0) {
      input.stdout.write(
        "No model roles are set up yet. Set them up in Settings › Agents & limits › Model roles.\n",
      );
    }
    for (const slot of settings.configuration.slots) {
      input.stdout.write(`${slot.id}\n`);
      slot.candidates.forEach((candidate, index) => {
        input.stdout.write(
          `  ${index === 0 ? "primary " : "fallback"} ${String(candidate.modelId)} (${String(candidate.providerInstanceId)})\n`,
        );
      });
    }
    for (const binding of settings.configuration.jobSlots) {
      input.stdout.write(`${binding.job} → ${binding.slotId}\n`);
    }
    return 0;
  }
  if (input.command.action === "harness-session") {
    // The host answers a thread's session only to a window that has it open.
    const opened = await openAgentThreadById(input.session, input.command.threadId);
    if (opened.kind === "refused") {
      input.stderr.write(`${opened.message}\n`);
      return 1;
    }
    const view = await readSession(input, input.command.threadId);
    if (view === "unavailable") return 1;
    if (input.command.json) {
      input.stdout.write(`${JSON.stringify({ view })}\n`);
      return 0;
    }
    if (view === null) {
      input.stdout.write("This thread has no native harness session.\n");
      return 0;
    }
    printSession(view, input.stdout);
    return 0;
  }

  if (input.command.action === "harness-agents") {
    const opened = await openAgentThreadById(input.session, input.command.threadId);
    if (opened.kind === "refused") {
      input.stderr.write(`${opened.message}\n`);
      return 1;
    }
    return showAgentChildren(
      input,
      input.command.threadId,
      input.command.child,
      input.command.json,
    );
  }

  if (input.command.action === "agent-status") {
    return await showThreadState(input, input.command.threadId, input.command.json);
  }

  if (input.command.detach === true && (await detachWouldStartFolderless(input))) {
    input.stderr.write(DETACH_NEEDS_WORK_OR_CODE);
    return 1;
  }
  const threadId = await resolveThread(input);
  if (threadId === undefined) return 1;
  if (input.command.json) input.stdout.write(`${JSON.stringify({ kind: "thread", threadId })}\n`);
  else input.stdout.write(`Thread ${threadId}\n`);

  if (input.command.detach === true && input.command.prompt !== undefined) {
    return await startDetached(input, threadId, input.command.prompt);
  }

  if (
    input.command.prompt === undefined &&
    !input.command.json &&
    !input.command.plain &&
    input.interactive === true
  ) {
    const exit = await runAgentTui({
      session: input.session,
      threadId,
      ...(input.command.openingPrompt === undefined
        ? {}
        : { openingPrompt: input.command.openingPrompt }),
      themeId: input.command.theme,
      quiet: input.command.quiet,
      mode: modeOf(input.command),
      ...(input.pollIntervalMs === undefined ? {} : { pollIntervalMs: input.pollIntervalMs }),
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });
    if (exit !== "unavailable") return exit;
    input.stderr.write("The terminal UI is unavailable here; continuing in line mode.\n");
  }
  const lines = lineSource(input.stdin);
  try {
    if (input.command.prompt !== undefined) {
      return (await runTurn(input, threadId, input.command.prompt, lines)) ? 0 : 1;
    }
    if (input.command.openingPrompt !== undefined) {
      await runTurn(input, threadId, input.command.openingPrompt, lines);
    }
    input.stdout.write(
      "Type a prompt and press Enter. /session shows the harness session; /next N takes a suggested follow-up; /pause and /resume hold or release the run; /side asks Side Chat, which only reads; /goal shows the goal and /goal revise changes its objective; /agents lists the agents, /agent N shows one and /agent N <message> replies to it; /fork forks at the last reply; /checkpoint marks it, /checkpoints lists them, /restore N starts a thread from one; /quit exits.\n",
    );
    for (;;) {
      const line = await lines.next();
      if (line === undefined) break;
      const prompt = line.trim();
      if (prompt.length === 0) continue;
      if (prompt === "/quit" || prompt === "/exit") break;
      if (prompt === "/session") {
        const view = await readSession(input, threadId);
        if (view === null || view === "unavailable")
          input.stdout.write("No harness session yet.\n");
        else printSession(view, input.stdout);
        continue;
      }
      if (prompt === "/pause" || prompt === "/resume") {
        await pauseOrResume(input, threadId, prompt === "/pause" ? "pause" : "resume");
        continue;
      }
      if (prompt === "/next" || prompt.startsWith("/next ")) {
        await takeFollowUp(input, threadId, prompt.slice("/next".length).trim(), lines);
        continue;
      }
      if (prompt === "/side" || prompt.startsWith("/side ")) {
        await askSideChat(input, threadId, prompt.slice("/side".length).trim(), lines);
        continue;
      }
      if (prompt === "/goal" || prompt.startsWith("/goal ")) {
        await goalCommand(input, threadId, prompt.slice("/goal".length).trim());
        continue;
      }
      if (prompt === "/agents" || prompt === "/agent" || prompt.startsWith("/agent ")) {
        await agentChildCommand(input, threadId, prompt);
        continue;
      }
      if (
        prompt === "/fork" ||
        prompt === "/checkpoints" ||
        prompt === "/checkpoint" ||
        prompt.startsWith("/checkpoint ") ||
        prompt.startsWith("/restore")
      ) {
        await branchCommand(input, threadId, prompt);
        continue;
      }
      await runTurn(input, threadId, prompt, lines);
    }
    return 0;
  } finally {
    lines.close();
  }
}

const DETACH_NEEDS_WORK_OR_CODE =
  "--detach requires a thread with folder access. For a text conversation, omit --detach and wait for the reply.\n";

/**
 * Whether `--detach` would land on a text thread, decided before anything is
 * created: an explicit `--mode text`, or `auto` with no Project here or named.
 * An existing thread is checked once it is opened.
 */
async function detachWouldStartFolderless(input: RunAgentCliCommandInput): Promise<boolean> {
  if (input.command.action !== "agent") return false;
  if (input.command.mode === THREAD_ROUTE.text) return true;
  if (input.command.mode !== "auto") return false;
  if (input.command.threadId !== undefined || input.command.last) return false;
  if (input.command.project !== undefined) return false;
  const projects = await readActiveProjects(input.session);
  return projects.kind === "read" && projectHolding(projects.active, process.cwd()) === undefined;
}

/**
 * `--detach` waits for the host to list the turn and answer its start request.
 * The thread runs on the host. The person answers its approvals in Octant,
 * and `octant agent status` reads where it got to.
 */
async function startDetached(
  input: RunAgentCliCommandInput,
  threadId: string,
  prompt: string,
): Promise<number> {
  const mode = modeOf(input.command);
  if (mode === THREAD_ROUTE.text) {
    input.stderr.write(DETACH_NEEDS_WORK_OR_CODE);
    return 1;
  }
  const started = await startAgentTurn(
    agentThreadPort(input.session, mode, threadId),
    prompt,
    input.pollIntervalMs === undefined ? {} : { pollIntervalMs: input.pollIntervalMs },
  );
  const fail = (message: string) => {
    input.stderr.write(
      `${message} Check with \`octant agent status ${threadId}\` before resending.\n`,
    );
    return 1;
  };
  if (started.kind === "refused") return fail(started.message);
  const sent = await started.settled;
  if (sent.kind === "refused") return fail(sent.message);
  if (started.kind === "unconfirmed") return fail(started.message);
  if (input.command.json) {
    input.stdout.write(
      `${JSON.stringify({ kind: "started", ...(started.turnId === undefined ? {} : { turnId: started.turnId }) })}\n`,
    );
  } else {
    input.stdout.write(`Started. Follow it with: octant agent status ${threadId}\n`);
  }
  return 0;
}

/** `octant agent status <thread>`: where the thread got to and what it waits on. */
async function showThreadState(
  input: Pick<RunAgentCliCommandInput, "session" | "stdout" | "stderr">,
  threadId: string,
  json: boolean,
): Promise<number> {
  const read = await openAndReadAgentThread(input.session, threadId);
  if (read.kind === "refused") {
    input.stderr.write(`${read.message}\n`);
    return 1;
  }
  const { state } = read;
  if (json) {
    input.stdout.write(`${JSON.stringify({ kind: "thread-state", state })}\n`);
    return 0;
  }
  const where = state.projectName ? ` · ${state.projectName}` : "";
  input.stdout.write(`${state.title}${where} · ${state.status}\n`);
  const turn = state.turns.at(-1);
  if (turn !== undefined) {
    input.stdout.write(`> ${turn.prompt.split("\n")[0] ?? ""}\n`);
    const reply = withoutFollowUpBlocks(turn.reply, { streaming: state.status === "running" });
    if (reply.length > 0) input.stdout.write(`${reply}${reply.endsWith("\n") ? "" : "\n"}`);
    if (turn.outcome !== "completed" && state.status === "idle") {
      input.stdout.write(`Turn ended: ${turn.outcome}.\n`);
    }
  }
  for (const question of state.questions) {
    input.stdout.write(`? ${question.prompt}\n`);
    question.options.forEach((option, index) => input.stdout.write(`  ${index + 1}. ${option}\n`));
  }
  if (state.waitingIncomplete === true) {
    input.stdout.write("! Octant could not list everything waiting on you; check Octant.\n");
  }
  for (const request of state.waitingInOctant) {
    input.stdout.write(
      `! Waits on you in Octant: ${request.kind}${request.text === undefined ? "" : ` — ${request.text}`}\n`,
    );
  }
  return 0;
}

/**
 * Asks the thread's Side Chat and prints its answer. The question and answer
 * live in that separate, read-only Chat, never in the thread itself.
 */
async function askSideChat(
  input: RunAgentCliCommandInput,
  threadId: string,
  question: string,
  lines: LineSource,
): Promise<void> {
  if (question.length === 0) {
    input.stderr.write("Ask a question: /side what is it changing?\n");
    return;
  }
  const opened = await openAgentSideChat(input.session, threadId);
  if (opened.kind === "refused") {
    input.stderr.write(`${opened.message}\n`);
    return;
  }
  await runTurn(input, String(opened.sidecar.sidecarThreadId), question, lines, THREAD_ROUTE.text);
}

/**
 * Forks and checkpoints. Each one that creates a thread names it and how to
 * continue it; this session stays on the thread it was started with.
 */
async function branchCommand(
  input: RunAgentCliCommandInput,
  threadId: string,
  prompt: string,
): Promise<void> {
  const snapshot = await agentThreadPort(input.session, modeOf(input.command), threadId).read();
  if (snapshot === undefined) {
    input.stderr.write("The thread could not be read.\n");
    return;
  }
  const created = (result: AgentBranchResult) => {
    if (result.kind === "refused") input.stderr.write(`${result.message}\n`);
    else
      input.stdout.write(
        `Created thread ${result.threadId}. Continue it with: octant agent --thread ${result.threadId}\n`,
      );
  };
  if (prompt === "/fork") {
    created(await forkAgentThread(input.session, snapshot));
    return;
  }
  if (prompt === "/checkpoint" || prompt.startsWith("/checkpoint ")) {
    const label = prompt.slice("/checkpoint".length).trim() || defaultCheckpointLabel();
    const marked = await markAgentCheckpoint(input.session, snapshot, label);
    if (marked.kind === "refused") input.stderr.write(`${marked.message}\n`);
    else input.stdout.write(`Marked checkpoint "${marked.checkpoint.label}".\n`);
    return;
  }
  const listed = await listAgentCheckpoints(input.session, threadId);
  if (listed.kind === "refused") {
    input.stderr.write(`${listed.message}\n`);
    return;
  }
  if (prompt === "/checkpoints") {
    if (listed.checkpoints.length === 0)
      input.stdout.write("No checkpoints yet. /checkpoint marks the last reply.\n");
    listed.checkpoints.forEach((checkpoint, index) =>
      input.stdout.write(`  ${index + 1}. ${checkpoint.label} · ${checkpoint.markedAt}\n`),
    );
    return;
  }
  const picked = listed.checkpoints[Number(prompt.slice("/restore".length).trim()) - 1];
  if (picked === undefined) {
    input.stderr.write("Pick a checkpoint by number from /checkpoints: /restore 1\n");
    return;
  }
  created(
    await restoreAgentCheckpoint(input.session, picked, `${snapshot.title} (${picked.label})`),
  );
}

/**
 * `octant harness agents <thread> [n]`: the thread's helper agents, or one of
 * them. With `--json` the list is the host's own rows and one helper adds what
 * it said and what it waits on. Read-only; replies go through `octant agent`.
 */
async function showAgentChildren(
  input: Pick<RunAgentCliCommandInput, "session" | "stdout" | "stderr">,
  threadId: string,
  reference: string | undefined,
  json: boolean,
): Promise<number> {
  const listed = await listAgentChildren(input.session, threadId);
  if (listed.kind === "refused") {
    input.stderr.write(`${listed.message}\n`);
    return 1;
  }
  const session = await readSession(input, threadId, true);
  const now = Date.now();
  if (reference === undefined) {
    if (json) {
      input.stdout.write(`${JSON.stringify({ children: listed.children })}\n`);
      return 0;
    }
    const waiting = new Set(
      listed.children
        .filter((child) => childQuestion(session, child) !== undefined)
        .map((child) => String(child.runId)),
    );
    for (const line of childListLines(listed.children, now, waiting)) {
      input.stdout.write(`${line}\n`);
    }
    return 0;
  }
  const child = pickAgentChild(listed.children, reference);
  if (child === undefined) {
    input.stderr.write("No agent matches that. List them with: octant harness agents <thread>\n");
    return 1;
  }
  const read = await readAgentChild(input.session, child);
  const question = childQuestion(session, child);
  if (json) {
    input.stdout.write(
      `${JSON.stringify({ child, ...read, ...(question === undefined ? {} : { question }) })}\n`,
    );
    return 0;
  }
  for (const line of childDetailLines(child, read, question, now)) input.stdout.write(`${line}\n`);
  return 0;
}

/** `/agents` lists the helpers, `/agent N` shows one, `/agent N <message>` replies to it. */
async function agentChildCommand(
  input: RunAgentCliCommandInput,
  threadId: string,
  prompt: string,
): Promise<void> {
  if (prompt === "/agents") {
    await showAgentChildren(input, threadId, undefined, input.command.json);
    return;
  }
  const argument = prompt.slice("/agent".length).trim();
  const [reference = "", ...rest] = argument.split(/\s+/);
  const message = argument.slice(reference.length).trim();
  if (reference.length === 0) {
    input.stderr.write("Pick an agent by number from /agents: /agent 1\n");
    return;
  }
  if (rest.length === 0) {
    await showAgentChildren(input, threadId, reference, input.command.json);
    return;
  }
  const listed = await listAgentChildren(input.session, threadId);
  if (listed.kind === "refused") {
    input.stderr.write(`${listed.message}\n`);
    return;
  }
  const child = pickAgentChild(listed.children, reference);
  if (child === undefined) {
    input.stderr.write("No agent matches that. List them with /agents.\n");
    return;
  }
  const session = await readSession(input, threadId, true);
  const replied = await replyToAgentChild(
    input.session,
    threadId,
    child,
    message,
    childQuestion(session, child),
  );
  if (replied.kind === "refused") input.stderr.write(`${replied.message}\n`);
  else
    input.stdout.write(
      replied.how === "answered"
        ? "Answered.\n"
        : replied.how === "steered"
          ? "Sent to the agent; it reads it at its next step.\n"
          : "Sent to the agent; it picks the work back up.\n",
    );
}

/** Shows the goal, or revises its objective against the version just read. */
async function goalCommand(
  input: RunAgentCliCommandInput,
  threadId: string,
  argument: string,
): Promise<void> {
  const read = await readAgentGoal(input.session, threadId);
  if (read.kind === "refused") {
    input.stderr.write(`${read.message}\n`);
    return;
  }
  if (read.goal === null) {
    input.stdout.write("This thread has no goal.\n");
    return;
  }
  const revise = /^revise\s+(.+)$/s.exec(argument);
  if (revise === null) {
    if (argument.length > 0)
      input.stderr.write("Revise the objective with: /goal revise <new objective>\n");
    else input.stdout.write(`${describeAgentGoalLedger(read.goal).join("\n")}\n`);
    return;
  }
  const revised = await reviseAgentGoal(input.session, read.goal, (revise[1] ?? "").trim());
  if (revised.kind === "refused") input.stderr.write(`${revised.message}\n`);
  else if (revised.kind === "stale") {
    const now = await readAgentGoal(input.session, threadId);
    input.stderr.write(
      `The goal changed on another screen first; nothing was revised. Now: ${
        now.kind === "goal" && now.goal !== null ? describeAgentGoal(now.goal) : "unreadable"
      }\n`,
    );
  } else input.stdout.write("Goal revised.\n");
}

/** Holds or releases the harness session; a held session refuses the next turn. */
async function pauseOrResume(
  input: RunAgentCliCommandInput,
  threadId: string,
  action: "pause" | "resume",
): Promise<void> {
  const view = await readSession(input, threadId);
  if (view === null || view === "unavailable") {
    input.stdout.write("No harness session yet.\n");
    return;
  }
  const response = await input.session.send({
    path: `/api/native-harness/sessions/${encodeURIComponent(threadId)}/commands`,
    method: "POST",
    body: {
      kind: action === "pause" ? "pause-native-harness-session" : "resume-native-harness-session",
      sessionId: String(view.session.id),
      expectedVersion: view.session.version,
    },
  });
  if (response.status !== 200) {
    input.stderr.write(`${failureMessage(response, `The session could not be ${action}d.`)}\n`);
    return;
  }
  input.stdout.write(action === "pause" ? "Paused.\n" : "Resumed.\n");
}

/**
 * Takes one of the lead's suggested follow-ups: shows what it would create,
 * asks for a plain yes, and only then activates it. A same-thread follow-up
 * runs here at once; a new thread is created on the host and named so the
 * person can continue there.
 */
async function takeFollowUp(
  input: RunAgentCliCommandInput,
  threadId: string,
  argument: string,
  lines: LineSource,
): Promise<void> {
  const view = await readSession(input, threadId);
  if (view === null || view === "unavailable" || view.followUps === undefined) {
    input.stdout.write("No follow-ups have been suggested yet.\n");
    return;
  }
  const suggestion = /^\d+$/.test(argument)
    ? view.followUps.suggestions[Number(argument) - 1]
    : undefined;
  if (suggestion === undefined) {
    view.followUps.suggestions.forEach((entry, index) =>
      input.stdout.write(`  ${index + 1}. ${entry.title} [${entry.target}]\n`),
    );
    input.stdout.write("Pick one by number: /next 1\n");
    return;
  }
  const base = `/api/native-harness/sessions/${encodeURIComponent(threadId)}/follow-ups`;
  const previewed = await input.session.send({
    path: `${base}/preview`,
    method: "POST",
    body: { suggestionId: String(suggestion.id) },
  });
  if (previewed.status !== 200) {
    input.stderr.write(`${failureMessage(previewed, "The follow-up could not be previewed.")}\n`);
    return;
  }
  const preview = decodeHostAnswer(NativeHarnessFollowUpPreview)(
    (previewed.body as { preview?: unknown }).preview,
  );
  const target =
    preview.wouldCreate.kind === "same-thread"
      ? "continues in this thread"
      : preview.wouldCreate.kind === "new-thread"
        ? "starts a new thread"
        : "starts a new thread on its own worktree";
  input.stdout.write(`${suggestion.title} — ${target}\n${suggestion.prompt}\nGo ahead? [y/N] `);
  const answer = (await lines.next())?.trim() ?? "";
  if (!/^y(es)?$/i.test(answer)) {
    input.stdout.write("Left as a suggestion.\n");
    return;
  }
  const activated = await input.session.send({
    path: `${base}/activate`,
    method: "POST",
    body: {
      turnId: String(view.followUps.turnId),
      suggestionId: String(suggestion.id),
      confirmed: true,
    },
  });
  const result = decodeHostAnswer(NativeHarnessFollowUpActivationResult)(activated.body);
  if (result.kind !== "follow-up-activated") {
    input.stderr.write(`${result.message}\n`);
    return;
  }
  if (result.created.kind === "same-thread") {
    await runTurn(input, threadId, suggestion.prompt, lines);
    return;
  }
  if (input.command.json) {
    input.stdout.write(`${JSON.stringify({ kind: "follow-up", created: result.created })}\n`);
    return;
  }
  if (result.created.threadId === undefined) {
    input.stdout.write("Activated; the host created no thread to attach to.\n");
    return;
  }
  input.stdout.write(
    `Created thread ${result.created.threadId}. Continue there with:\n  octant agent --thread ${result.created.threadId} --prompt ${JSON.stringify(suggestion.prompt)}\n`,
  );
}

/**
 * A gated tool call is allowed or refused from the terminal: y, a (always this
 * session, only where that answer can be kept), or n. Any other answer, `a`
 * included when it is not offered, refuses the call. Where the answer can only
 * be kept, `y` is not offered and the host refuses it; it says why, and the
 * caller asks again.
 *
 * A marked thread's command lists the hosts it may reach, ticked as the host
 * preselected them. `y` sends the ticked ones, `y 1,3` exactly those, and
 * `y none` none; a list naming a number it does not have refuses the call.
 */
export async function decidePendingApproval(
  input: Pick<RunAgentCliCommandInput, "session" | "stdout" | "pollIntervalMs"> & {
    readonly command: { readonly json: boolean };
  },
  threadId: string,
  approval: NonNullable<NativeHarnessSessionView["approvals"]>[number],
  lines: Pick<LineSource, "next">,
  approvalAnswers?: NativeHarnessSessionView["approvalAnswers"],
): Promise<"answered" | "ask-again"> {
  const sessionAnswer = nativeHarnessApprovalSessionAnswer(approval, approvalAnswers);
  const hosts = approval.commandHosts;
  const { question, call, why } = approvalText(approval);
  const notes = [...why, ...approvalOutsideContentText(approval)]
    .map((line) => `  ${line}\n`)
    .join("");
  // A bar before each further line of the call, so none of it reads as the prompt's own.
  const asked = `\n! ${question}: ${call.replaceAll("\n", "\n  | ")}\n${notes}`;
  if (input.command.json) {
    input.stdout.write(
      `${JSON.stringify({
        kind: "approval",
        approval,
        ...(sessionAnswer === undefined ? {} : { sessionAnswer }),
      })}\n`,
    );
  } else if (hosts !== undefined && hosts.length > 0) {
    const listed = commandHostLines(approval, preselectedCommandHosts(approval))
      .map((line) => `    ${line}\n`)
      .join("");
    input.stdout.write(
      `${asked}  It may reach only the hosts you allow, for this command alone:\n${listed}  allow? [y]es with the ticked hosts / y 1,3 for those / y none / [n]o > `,
    );
  } else {
    input.stdout.write(
      `${asked}  allow? ${sessionAnswer === "only" ? "" : "[y]es / "}${sessionAnswer === undefined ? "" : "[a]lways this session / "}[n]o > `,
    );
  }
  // The same approval can be answered on the web or the phone while this
  // prompt waits. Once it has settled there is nothing left to decide here, and
  // an open prompt would swallow the next line typed.
  const answeredElsewhere = new AbortController();
  const stopWatching = watchApprovalSettled(input, threadId, approval, () =>
    answeredElsewhere.abort(),
  );
  const typed = await lines.next(answeredElsewhere.signal);
  stopWatching();
  if (typed === undefined && answeredElsewhere.signal.aborted) {
    if (input.command.json) {
      input.stdout.write(
        `${JSON.stringify({ kind: "approval-settled", approvalId: String(approval.id) })}\n`,
      );
    } else {
      input.stdout.write("\n(answered elsewhere)\n");
    }
    return "answered";
  }
  const line = typed?.trim().toLowerCase() ?? "";
  const [word = "", ...rest] = line.split(/\s+/);
  const named = rest.join(" ");
  const approves = word === "y" || word === "yes" || word === "approve";
  // Hosts are named only after an approval of a command that lists them.
  const ticked =
    named.length === 0
      ? preselectedCommandHosts(approval)
      : hosts === undefined
        ? undefined
        : readCommandHostNumbers(named, hosts.length);
  const decision =
    approves && ticked !== undefined
      ? "approve"
      : rest.length === 0 &&
          sessionAnswer !== undefined &&
          (word === "a" || word === "always" || word === "approve-always")
        ? "approve-always"
        : "deny";
  const { body } = await input.session.send({
    path: `/api/native-harness/sessions/${encodeURIComponent(threadId)}/approvals`,
    method: "POST",
    body: approvalDecisionBody(
      approval,
      decision,
      ticked === undefined ? [] : chosenCommandHosts(approval, ticked),
    ),
  });
  if (typeof body !== "object" || body === null) return "answered";
  const reply = body as { readonly kind?: unknown; readonly message?: unknown };
  if (reply.kind !== "approval-refused") return "answered";
  input.stdout.write(
    input.command.json ? `${JSON.stringify(reply)}\n` : `${String(reply.message)}\n`,
  );
  return "ask-again";
}

/**
 * Calls `onSettled` once the session no longer lists the approval as pending,
 * which is how an answer given on another surface reaches this terminal. A
 * session that cannot be read keeps the prompt open. Returns the way to stop.
 */
function watchApprovalSettled(
  input: Pick<RunAgentCliCommandInput, "session" | "pollIntervalMs">,
  threadId: string,
  approval: NonNullable<NativeHarnessSessionView["approvals"]>[number],
  onSettled: () => void,
): () => void {
  const interval = input.pollIntervalMs ?? 1_000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    const view = await readSession(input, threadId, true).catch(() => "unavailable" as const);
    if (stopped) return;
    if (
      view !== null &&
      view !== "unavailable" &&
      !(view.approvals ?? []).some(
        (entry) => String(entry.id) === String(approval.id) && entry.status === "pending",
      )
    ) {
      onSettled();
      return;
    }
    timer = setTimeout(() => void check(), interval);
  };
  timer = setTimeout(() => void check(), interval);
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}

/**
 * A pending question is answered from the same terminal the prompt came
 * from: the options are numbered so a digit picks one, and any other line is
 * the answer itself. In JSON mode the question is emitted as a line and the
 * answer is read the same way, so a script can answer too.
 *
 * Resolves with the answer, or says why there is none: `elsewhere` when
 * `settled` aborted the wait (the question was answered on another surface, so
 * the next typed line is not swallowed), `eof` when stdin ended, `empty` for a
 * blank line.
 */
type QuestionReading =
  | { readonly kind: "answer"; readonly text: string }
  | { readonly kind: "elsewhere" | "eof" | "empty" };

async function readQuestionAnswer(
  input: Pick<RunAgentCliCommandInput, "stdout"> & {
    readonly command: { readonly json: boolean };
  },
  question: {
    readonly id: string;
    readonly prompt: string;
    readonly options: ReadonlyArray<string>;
    readonly descriptions?: ReadonlyArray<string | undefined>;
  },
  shown: unknown,
  lines: Pick<LineSource, "next">,
  settled?: AbortSignal,
): Promise<QuestionReading> {
  if (input.command.json) {
    input.stdout.write(`${JSON.stringify({ kind: "question", question: shown })}\n`);
  } else {
    input.stdout.write(`\n? ${question.prompt}\n`);
    question.options.forEach((option, index) => {
      const meaning = question.descriptions?.[index];
      input.stdout.write(
        `  ${index + 1}. ${option}${meaning === undefined ? "" : ` — ${meaning}`}\n`,
      );
    });
    input.stdout.write("> ");
  }
  const line = await lines.next(settled);
  if (line === undefined) {
    if (settled?.aborted !== true) return { kind: "eof" };
    if (input.command.json) {
      input.stdout.write(
        `${JSON.stringify({ kind: "question-settled", questionId: question.id })}\n`,
      );
    } else {
      input.stdout.write("\n(answered elsewhere)\n");
    }
    return { kind: "elsewhere" };
  }
  const trimmed = line.trim();
  const picked = /^\d+$/.test(trimmed) ? question.options[Number(trimmed) - 1] : undefined;
  const answer = picked ?? trimmed;
  return answer.length === 0 ? { kind: "empty" } : { kind: "answer", text: answer };
}

async function readQuestionnaireAnswer(
  input: Pick<RunAgentCliCommandInput, "stdout">,
  title: string,
  questionnaire: Questionnaire,
  lines: Pick<LineSource, "next">,
  settled: AbortSignal,
): Promise<QuestionReading> {
  input.stdout.write(`\n? ${title}\n`);
  let answers: ReadonlyArray<AgentQuestionnaireAnswer> = [];
  for (;;) {
    input.stdout.write(`${workQuestionnaireText(questionnaire, answers)}\n> `);
    const line = await lines.next(settled);
    if (line === undefined) {
      if (!settled.aborted) return { kind: "eof" };
      input.stdout.write("\n(answered elsewhere)\n");
      return { kind: "elsewhere" };
    }
    // A blank line answers only the optional comment that closes the set.
    if (line.trim().length === 0 && answers.length < questionnaire.questions.length) continue;
    const step = stepWorkQuestionnaire(questionnaire, answers, line, THREAD_ROUTE.text);
    if (step.kind === "complete") return { kind: "answer", text: JSON.stringify(step.response) };
    if (step.note !== undefined) input.stdout.write(`${step.note}\n`);
    answers = step.answers;
  }
}

async function answerPendingQuestion(
  input: RunAgentCliCommandInput,
  threadId: string,
  question: NativeHarnessSessionView["questions"][number],
  lines: LineSource,
): Promise<void> {
  const answer = await readQuestionAnswer(
    input,
    { id: String(question.id), prompt: question.prompt, options: question.options },
    question,
    lines,
  );
  if (answer.kind !== "answer") return;
  await input.session.send({
    path: `/api/native-harness/sessions/${encodeURIComponent(threadId)}/questions`,
    method: "POST",
    body: { questionId: String(question.id), answer: answer.text },
  });
}

/**
 * The question a folderless turn is parked on lives on the turn, not in the harness
 * session, so the thread port reads and answers it. The prompt closes with a
 * note when the app answers first; a refused answer is printed, not dropped.
 */
async function answerThreadQuestion(
  input: RunAgentCliCommandInput,
  port: AgentThreadPort,
  question: AgentPendingQuestion,
  lines: LineSource,
): Promise<"settled" | "ask-again"> {
  const answeredElsewhere = new AbortController();
  const interval = input.pollIntervalMs ?? 1_000;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    const current = await port.read().catch(() => undefined);
    if (stopped) return;
    if (current !== undefined && current.pendingQuestion?.id !== question.id) {
      answeredElsewhere.abort();
      return;
    }
    timer = setTimeout(() => void check(), interval);
  };
  timer = setTimeout(() => void check(), interval);
  // A question set is asked one question at a time and sent as the one
  // response the host checks; --json prints the set and takes that response
  // (or, for one question, a typed answer) on one line.
  const answer =
    question.questionnaire !== undefined && !input.command.json
      ? await readQuestionnaireAnswer(
          input,
          question.prompt,
          question.questionnaire,
          lines,
          answeredElsewhere.signal,
        )
      : await readQuestionAnswer(
          input,
          question,
          {
            id: question.id,
            prompt: question.prompt,
            options: question.options,
            ...(question.descriptions === undefined ? {} : { descriptions: question.descriptions }),
            ...(question.questionnaire === undefined
              ? {}
              : { questionnaire: question.questionnaire }),
            status: "pending",
          },
          lines,
          answeredElsewhere.signal,
        );
  stopped = true;
  if (timer !== undefined) clearTimeout(timer);
  if (answer.kind !== "answer") {
    // A blank line answers nothing; ask again rather than leave it parked.
    if (answer.kind === "empty") return "ask-again";
    if (answer.kind === "eof") {
      // Nobody can answer from here any more, and the turn is parked on it, so
      // stop the turn rather than leave it waiting for an answer that cannot come.
      input.stderr.write("Input ended before the question was answered; stopping the turn.\n");
      await port.interrupt().catch(() => undefined);
    }
    return "settled";
  }
  const result = await port.answerQuestion?.(question, answer.text);
  if (result?.kind === "refused") input.stderr.write(`${result.message}\n`);
  return "settled";
}

async function readSession(
  input: Pick<RunAgentCliCommandInput, "session"> &
    Partial<Pick<RunAgentCliCommandInput, "stderr">>,
  threadId: string,
  quiet = false,
): Promise<NativeHarnessSessionView | null | "unavailable"> {
  const response = await input.session.send({
    path: `/api/native-harness/sessions/${encodeURIComponent(threadId)}`,
    method: "GET",
  });
  if (response.status !== 200) {
    if (!quiet) {
      input.stderr?.write(`${failureMessage(response, "The harness session is unavailable.")}\n`);
    }
    return "unavailable";
  }
  const view = (response.body as { view?: unknown }).view;
  return view === null || view === undefined
    ? null
    : decodeHostAnswer(NativeHarnessSessionView)(view);
}

async function resolveThread(input: RunAgentCliCommandInput): Promise<string | undefined> {
  if (input.command.action !== "agent") return undefined;
  if (
    input.command.model !== undefined &&
    (input.command.threadId !== undefined || input.command.last)
  ) {
    input.stderr.write(
      "--model selects a new thread. To change an existing thread's model, use its model picker.\n",
    );
    return undefined;
  }
  if (
    input.command.access !== undefined &&
    (input.command.threadId !== undefined || input.command.last)
  ) {
    // An existing thread keeps its own level; running this prompt at another
    // one than asked would be worse than refusing.
    input.stderr.write(
      "--access sets a new thread's level. To change an existing thread's level, use its Access menu.\n",
    );
    return undefined;
  }
  if (
    (input.command.threadId !== undefined || input.command.last) &&
    input.command.mode !== THREAD_ROUTE.text
  ) {
    // A folder or checkout thread is driven by what this terminal's window has
    // open, and its mode is the thread's own, never a guess from flags.
    const attached = await attachAgentThread(input.session, {
      threadId: input.command.threadId,
      mode: input.command.mode,
      projectName: input.command.project,
    });
    if (attached.kind === "refused") {
      input.stderr.write(`${attached.message}\n`);
      return undefined;
    }
    if (attached.kind === "attached") {
      resolvedMode = attached.mode;
      if (!input.command.json) {
        input.stdout.write(`Continuing thread in ${attached.projectName}.\n`);
      }
      return attached.threadId;
    }
    if (input.command.mode !== "auto") {
      input.stderr.write(
        input.command.threadId === undefined
          ? `There is no matching thread to continue in this folder's Project.\n`
          : `No matching thread ${input.command.threadId} on this host.\n`,
      );
      return undefined;
    }
  }
  if (input.command.threadId !== undefined) {
    resolvedMode = THREAD_ROUTE.text;
    return await openedFolderlessThread(input, input.command.threadId);
  }
  if (input.command.last) {
    const latest = (await listAgentThreads(input.session))[0];
    if (latest === undefined) {
      input.stderr.write("There is no text conversation to continue yet.\n");
      return undefined;
    }
    return await openedFolderlessThread(input, String(latest.id));
  }
  if (
    (input.command.mode === "auto" || input.command.mode === THREAD_ROUTE.checkout) &&
    input.command.project === undefined
  ) {
    const offered = await offerCheckoutAsProject(input);
    if (offered === "refused") return undefined;
  }
  const created = await createAgentThread(input.session, {
    cwd: input.cwd,
    mode: input.command.mode,
    title:
      input.command.title ?? `Agent ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
    projectName: input.command.project,
    model: input.command.model,
    ...(input.interactive === true && !input.command.json
      ? {
          chooseModel: async (models: readonly import("./agentHost").AgentModelChoice[]) => {
            if (models.length === 0) return undefined;
            input.stdout.write("Choose a provider/model:\n");
            models.forEach((model, index) =>
              input.stdout.write(`  ${index + 1}. ${model.endpoint}/${model.modelId}\n`),
            );
            const lines = lineSource(input.stdin);
            try {
              const answer = await lines.next(input.signal);
              return models[Number(answer) - 1];
            } finally {
              lines.close();
            }
          },
        }
      : {}),
    access: input.command.access,
    ...(input.command.fullAccessRun === true ? { fullAccessScope: "run" as const } : {}),
    sandbox: input.command.sandbox === true,
  });
  if (created.kind === "refused") {
    input.stderr.write(`${created.message}\n`);
    return undefined;
  }
  resolvedMode = created.mode;
  if (!input.command.json) {
    input.stdout.write(
      created.mode === THREAD_ROUTE.text
        ? "New thread without folder access.\n"
        : `New thread in ${created.projectName ?? "the Project"}.\n`,
    );
  }
  if (created.projectRemembersFullAccess === true) {
    // The flag saved Full access on the Project, not only on this thread, so
    // say so where the person can see it and undo it.
    input.stderr.write(
      `Project ${created.projectName ?? ""} now remembers Full access. New threads there start at Full access. To undo, run octant project access ${JSON.stringify(created.projectName ?? "")} approval-gated\n`,
    );
  }
  return created.threadId;
}

/**
 * Started inside a Git checkout that is not a Project yet, a person at the
 * terminal is asked whether to add it as a checkout Project, so `octant` in a
 * repository opens a checkout thread there instead of a text thread that cannot
 * touch the files. Adding is the same bind-and-create `octant project add`
 * sends and the host checks the folder before it binds. Nothing is asked
 * without a person to answer (no terminal, or `--json`), and a no keeps what
 * the folder gave before: a text thread, or `--mode checkout`'s refusal.
 */
async function offerCheckoutAsProject(
  input: RunAgentCliCommandInput,
): Promise<"unchanged" | "added" | "refused"> {
  if (input.command.action !== "agent" || input.command.json || input.interactive !== true) {
    return "unchanged";
  }
  const folder = input.cwd ?? process.cwd();
  const checkout = checkoutRoot(folder);
  if (checkout === undefined) return "unchanged";
  const projects = await input.session.send({ path: "/api/projects/bootstrap", method: "GET" });
  if (projects.status !== 200) return "unchanged";
  const active = decodeHostAnswer(ProjectBootstrap)(projects.body).active;
  if (projectHolding(active, folder) !== undefined) return "unchanged";
  input.stdout.write(`${checkout} is not an Octant Project yet. Add it as a Project? [Y/n] `);
  const lines = lineSource(input.stdin);
  const answer = await lines.next();
  lines.close();
  const yes = answer !== undefined && /^\s*(y|yes)?\s*$/i.test(answer);
  if (!yes) {
    if (input.command.mode === "auto")
      input.stdout.write("Starting a thread without folder access.\n");
    return "unchanged";
  }
  const added = await addProject(input.session, {
    path: checkout,
    projectType: THREAD_ROUTE.checkout,
  });
  if (added.kind === "refused") {
    input.stderr.write(`${added.message}\n`);
    return "refused";
  }
  input.stdout.write(
    added.kind === "already-added"
      ? `This folder is already Project ${added.name}.\n`
      : `Added Project ${added.name}.\n`,
  );
  return "added";
}

/** The top of the Git checkout holding the folder: the nearest folder with a `.git` entry. */
function checkoutRoot(folder: string): string | undefined {
  let here = resolve(folder);
  for (;;) {
    if (existsSync(join(here, ".git"))) return here;
    const parent = dirname(here);
    if (parent === here) return undefined;
    here = parent;
  }
}

/** A text thread's id once this terminal's window has it open, so its session answers. */
async function openedFolderlessThread(
  input: RunAgentCliCommandInput,
  threadId: string,
): Promise<string | undefined> {
  const opened = await openFolderlessAgentThread(input.session, threadId);
  if (opened.kind === "refused") {
    input.stderr.write(`${opened.message}\n`);
    return undefined;
  }
  return threadId;
}

/** The mode a thread created under `auto` turned out to be in. */
let resolvedMode: ThreadRoute | undefined;

function modeOf(command: AgentCliCommand): ThreadRoute {
  if (command.action !== "agent") return THREAD_ROUTE.text;
  // The thread's own mode, once known, wins over the flag that found it.
  if (resolvedMode !== undefined) return resolvedMode;
  if (command.mode !== "auto") return command.mode;
  return THREAD_ROUTE.text;
}

async function runTurn(
  input: RunAgentCliCommandInput,
  threadId: string,
  prompt: string,
  lines: LineSource,
  mode: ThreadRoute = modeOf(input.command),
): Promise<boolean> {
  const port = agentThreadPort(input.session, mode, threadId);
  // Follow the thread before sending so the first words of the reply wake
  // the read that prints them.
  const wake = new AgentWake();
  const feed = new AbortController();
  const stopFeed = () => feed.abort();
  input.signal?.addEventListener("abort", stopFeed, { once: true });
  followAgentThread(input.session, mode, threadId, wake, feed.signal);
  try {
    return await followTurn(input, threadId, prompt, lines, port, wake, feed.signal);
  } finally {
    input.signal?.removeEventListener("abort", stopFeed);
    feed.abort();
  }
}

async function followTurn(
  input: RunAgentCliCommandInput,
  threadId: string,
  prompt: string,
  lines: LineSource,
  port: AgentThreadPort,
  wake: AgentWake,
  signal: AbortSignal,
): Promise<boolean> {
  // A Chat send answers only once its turn has ended, so waiting on it would
  // hold the whole reply back. Send alongside the reads instead, and ignore
  // the thread's earlier turn until this one shows up.
  const baseline = await port.read();
  if (baseline === undefined) {
    input.stderr.write("The thread could not be read before sending. Try again.\n");
    return false;
  }
  const before = baseline.turns.at(-1)?.id;
  let sent: Awaited<ReturnType<AgentThreadPort["send"]>> | undefined;
  void port
    .send(prompt)
    .catch(() => ({ kind: "refused" as const, message: "The host refused the turn." }))
    .then((result) => {
      sent = result;
      wake.notify();
    });
  const reportSendRefusal = (): boolean => {
    if (sent?.kind !== "refused") return false;
    input.stderr.write(`${sent.message}\n`);
    return true;
  };
  let printed = "";
  // Harness questions and approvals have no stream; this is how long one can
  // wait unseen while the reply itself is quiet.
  const fallback = input.pollIntervalMs ?? 1_000;
  const answered = new Set<string>();
  for (;;) {
    if (input.signal?.aborted) return false;
    await wake.next(fallback, signal);
    if (input.signal?.aborted) return false;
    if (reportSendRefusal()) return false;
    let current = await port.read();
    if (reportSendRefusal()) return false;
    // Until a new turn appears, questions and approvals belong to earlier work.
    const observedTurn = current?.turns.at(-1);
    if (current === undefined || observedTurn === undefined || observedTurn.id === before) continue;
    const session = await readSession(input, threadId, true);
    if (reportSendRefusal()) return false;
    const pending =
      session === null || session === "unavailable"
        ? undefined
        : session.questions.find(
            (question) => question.status === "pending" && !answered.has(String(question.id)),
          );
    if (pending !== undefined) {
      answered.add(String(pending.id));
      await answerPendingQuestion(input, threadId, pending, lines);
      if (reportSendRefusal()) return false;
    }
    const approval =
      session === null || session === "unavailable"
        ? undefined
        : session.approvals?.find(
            (entry) => entry.status === "pending" && !answered.has(String(entry.id)),
          );
    if (approval !== undefined) {
      answered.add(String(approval.id));
      // A refused answer may leave the call waiting, as when the runtime takes
      // only a session answer; one that ended is no longer listed.
      const decided = await decidePendingApproval(
        input,
        threadId,
        approval,
        lines,
        session === null || session === "unavailable" ? undefined : session.approvalAnswers,
      );
      if (decided === "ask-again") answered.delete(String(approval.id));
      if (reportSendRefusal()) return false;
    }
    const sites = await listAgentSiteApprovals(input.session, port.mode, threadId).catch(() => []);
    if (reportSendRefusal()) return false;
    const site = sites.find((entry) => !answered.has(entry.id));
    if (site !== undefined) {
      answered.add(site.id);
      const outcome = await askSiteApproval({
        session: input.session,
        approval: site,
        json: input.command.json,
        readLine: () => lines.next(),
        stdout: input.stdout,
        stderr: input.stderr,
      });
      if (reportSendRefusal()) return false;
      if (outcome.kind === "refused") {
        input.stderr.write(`${outcome.message}\n`);
        // The ask may still be waiting (a transient host failure): ask again
        // on the next read rather than leave the turn waiting unseen. One that
        // ended is no longer listed, so it is not asked again.
        answered.delete(site.id);
      }
    }
    const asked = current.pendingQuestion;
    if (asked !== undefined && port.answerQuestion !== undefined && !answered.has(asked.id)) {
      answered.add(asked.id);
      if ((await answerThreadQuestion(input, port, asked, lines)) === "ask-again") {
        answered.delete(asked.id);
      }
      if (reportSendRefusal()) return false;
      current = (await port.read()) ?? current;
      if (reportSendRefusal()) return false;
    }
    const turn = current.turns.at(-1);
    if (turn?.id === before) continue;
    const reply = turn?.reply ?? "";
    // The suggested follow-ups are offered as their own list, as the app does,
    // so the block that carries them is not printed with the reply. A script
    // reading --json still gets the reply exactly as the model wrote it.
    const text = input.command.json
      ? reply
      : withoutFollowUpBlocks(reply, { streaming: isAgentSnapshotRunning(current) });
    if (text.length > printed.length && text.startsWith(printed)) {
      const delta = text.slice(printed.length);
      if (input.command.json)
        input.stdout.write(`${JSON.stringify({ kind: "delta", text: delta })}\n`);
      else input.stdout.write(delta);
      printed = text;
    }
    if (turn === undefined || sent === undefined || isAgentSnapshotRunning(current)) continue;
    if (input.command.json) {
      input.stdout.write(
        `${JSON.stringify({
          kind: "outcome",
          outcome: turn.outcome,
          ...(turn.failure === undefined ? {} : { failure: turn.failure }),
          text,
          ...(turn.inputTokens === undefined ? {} : { usage: { inputTokens: turn.inputTokens } }),
        })}\n`,
      );
    } else {
      if (!printed.endsWith("\n")) input.stdout.write("\n");
      if (turn.outcome !== "completed")
        input.stderr.write(
          `Turn ended: ${turn.outcome}.${turn.failure === undefined ? "" : ` ${turn.failure}`}\n`,
        );
    }
    return turn.outcome === "completed";
  }
}

function printSession(
  view: NativeHarnessSessionView,
  stdout: RunAgentCliCommandInput["stdout"],
): void {
  stdout.write(
    `Session ${nativeHarnessStatusLabel(view.session.status)} · lead ${String(view.session.lead.modelId)} on ${String(view.session.leadSlotId)} · ${view.session.turnsRun} turns · ${view.session.cutovers} context cuts\n`,
  );
  if (view.session.detail !== undefined) stdout.write(`  ${view.session.detail}\n`);
  for (const task of view.tasks ?? []) {
    stdout.write(`  task [${nativeHarnessTaskLabel(task.status)}] ${task.title}\n`);
  }
  for (const route of view.routes.slice(-5)) {
    const model = "candidate" in route ? String(route.candidate.modelId) : "—";
    stdout.write(
      `  route ${route.job} → ${route.kind === "inherited-parent" ? "parent" : route.slotId}: ${route.kind} (${model})\n`,
    );
  }
  for (const intervention of view.interventions.slice(-5)) {
    const detail =
      intervention.kind === "redirect"
        ? intervention.instruction
        : intervention.kind === "second-opinion"
          ? intervention.answer
          : intervention.reason;
    stdout.write(`  advisor ${intervention.kind}: ${detail}\n`);
  }
  if (view.followUps !== undefined && view.followUps.suggestions.length > 0) {
    stdout.write("  suggested next:\n");
    view.followUps.suggestions.forEach((suggestion, index) => {
      const done = view.activatedFollowUpIds.includes(suggestion.id) ? " (activated)" : "";
      stdout.write(`    ${index + 1}. ${suggestion.title} [${suggestion.target}]${done}\n`);
    });
  }
}
