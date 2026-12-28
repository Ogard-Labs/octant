import {
  decodeWindowId,
  decodeThreadWithFolderGrant,
  decodeFolderTurnState,
  type ThreadWithFolderGrant,
  type FolderTurnState,
} from "@octant/contracts";
import { DecisionHistory, decisionKey, type DecisionHistoryRead } from "./decisionHistory";
import { describe, expect, it, vi } from "vitest";
import {
  listFolderTurnDecisions,
  folderTurnDecision,
  folderTurnDecisionHistory,
} from "./folderTurnDecisions";

const at = "2026-10-09T09:00:00.000Z";
const ended = "2026-10-09T09:05:00.000Z";
const windowId = decodeWindowId("00000000-0000-4000-8000-000000000b01");
const projectId = "00000000-0000-4000-8000-000000000b02";
const threadId = "00000000-0000-4000-8000-000000000b03";
const ask =
  '```octant-decision\n{"ask":"Which chart leads the summary?","options":[{"label":"Revenue","recommended":true},{"label":"Headcount"}]}\n```';

describe("Folder turn decisions", () => {
  it("raises the ask a finished turn closes with, answered as the thread's next turn", () => {
    const decision = folderTurnDecision(folderThread(), [
      turn(1, "completed", `Drafted.\n\n${ask}`),
    ]);
    expect(decision).toEqual({
      mode: "work",
      kind: "decision",
      projectId,
      threadId,
      threadTitle: "Quarterly report",
      requestedAt: ended,
      text: "Which chart leads the summary?",
      options: [
        { label: "Revenue", recommended: true },
        { label: "Headcount", recommended: false },
      ],
      askedBy: {
        providerInstanceId: "00000000-0000-4000-8000-000000000b04",
        modelId: "model-a",
      },
      answer: {
        threadId,
        turnId: "00000000-0000-4000-8000-000000000201",
        authority: {
          hostId: "local",
          projectId,
          bindingRevisionId: "00000000-0000-4000-8000-000000000b05",
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          // The thread moved to another model after the turn; the next turn uses it.
          providerInstanceId: "00000000-0000-4000-8000-000000000b06",
          modelId: "model-b",
        },
      },
    });
  });

  it("carries the why and urgency the block states onto the request", () => {
    const block =
      '```octant-decision\n{"ask":"Which chart leads?","why":"The board meets today.","urgent":true,"options":[{"label":"Revenue","recommended":true,"detail":"Matches last quarter"}]}\n```';
    expect(folderTurnDecision(folderThread(), [turn(1, "completed", block)])).toMatchObject({
      why: "The board meets today.",
      urgent: true,
      options: [{ label: "Revenue", recommended: true, detail: "Matches last quarter" }],
    });
  });

  it("raises nothing for a reply without an ask, a newer turn, or a turn that did not complete", () => {
    expect(
      folderTurnDecision(folderThread(), [turn(1, "completed", "Done, nothing needs you.")]),
    ).toBeUndefined();
    expect(
      folderTurnDecision(folderThread(), [turn(1, "completed", ask), turn(2, "running", "")]),
    ).toBeUndefined();
    expect(folderTurnDecision(folderThread(), [turn(1, "failed", ask)])).toBeUndefined();
  });

  it("raises nothing on an archived, completed, or snoozed thread", () => {
    const turns = [turn(1, "completed", ask)];
    expect(folderTurnDecision(folderThread({ lifecycle: "archived" }), turns)).toBeUndefined();
    expect(folderTurnDecision(folderThread({ completedAt: at }), turns)).toBeUndefined();
    expect(
      folderTurnDecision(
        folderThread({ snooze: { until: "2026-10-10T09:00:00.000Z", at } }),
        turns,
      ),
    ).toBeUndefined();
  });

  it("keeps marked Done threads out even when they remain on the sidebar", async () => {
    const turns = [turn(1, "completed", ask)];
    const sources = historySources(turns);
    for (const thread of [
      folderThread({ completionConfirmed: true }),
      folderThread({ markedDoneAt: at, completionConfirmed: true }),
    ]) {
      expect(folderTurnDecision(thread, turns)).toBeUndefined();
      const read = { history: new DecisionHistory(), suggestions: [] };
      expect(
        await listFolderTurnDecisions(
          { ...sources, threads: async () => ({ threads: [thread] }) },
          windowId,
          read,
        ),
      ).toEqual([]);
    }
    expect(sources.turns).not.toHaveBeenCalled();
  });

  it("keeps a quiet routine from hiding a Work choice until it is answered or resolved", () => {
    const first = turn(1, "completed", ask);
    const quiet = turn(2, "completed", "Nothing to do.");
    const turns = [first, quiet];
    const history = new DecisionHistory();
    const resolved = new Set<string>();
    const clear = () =>
      history.clearForSettlement(
        (read) => folderTurnDecisionHistory(folderThread(), turns, read),
        (key) => resolved.has(key),
      );
    expect(folderTurnDecision(folderThread(), turns)).toBeUndefined();
    expect(clear()).toBe(false);
    resolved.add(decisionKey("work", threadId, first.turnId));
    expect(clear()).toBe(true);
    resolved.clear();
    turns.push({
      ...turn(3, "completed", "Done."),
      prompt: "Regarding “Which chart leads the summary?”\n\nRevenue",
    });
    expect(clear()).toBe(true);
    turns.pop();
    expect(clear()).toBe(false);
  });

  it("retains several open choices past later turns and replaces only the named question", async () => {
    const next = ask.replace("Which chart leads the summary?", "Which date works?");
    const replacement = ask.replace(
      '"ask":"Which chart leads the summary?"',
      '"ask":"Which chart leads the report?","supersedes":"Which chart leads the summary?"',
    );
    const turns = [turn(1, "completed", ask), turn(2, "completed", next), turn(3, "failed", ask)];
    const history = new DecisionHistory();
    const read = () =>
      listFolderTurnDecisions(historySources(turns), windowId, { history, suggestions: [] });
    expect(await read()).toMatchObject([
      { text: "Which chart leads the summary?", historical: true },
      { text: "Which date works?", historical: true },
    ]);
    turns.push(turn(4, "completed", replacement));
    expect(await read()).toMatchObject([
      { text: "Which date works?", historical: true },
      { text: "Which chart leads the report?" },
    ]);
    turns.pop();
    expect(await read()).toHaveLength(2);
  });

  it("recognizes an immediate option reply from an older client, even with a note", async () => {
    const one = turn(1, "completed", ask);
    const answer = { ...turn(2, "running", ""), prompt: "Revenue\n\nPlease label both axes." };
    const sources = historySources([one, answer]);
    const read = { history: new DecisionHistory(), suggestions: [] };
    expect(await listFolderTurnDecisions(sources, windowId, read)).toEqual([]);
    // A client that also records the accepted answer can still identify its own source.
    expect(
      await listFolderTurnDecisions(sources, windowId, {
        ...read,
        answeringKey: decisionKey("work", threadId, one.turnId),
      }),
    ).toHaveLength(1);
  });

  it("recovers the specific earlier answer from the accepted message after a restart", async () => {
    const one = turn(1, "completed", ask);
    const two = turn(
      2,
      "completed",
      ask.replace("Which chart leads the summary?", "Which chart closes the report?"),
    );
    const reply = {
      ...turn(3, "completed", "Updated."),
      prompt: "Regarding “Which chart leads the summary?”\n\nRevenue\n\nUse the new figures.",
    };
    const read = (prompt: string) =>
      listFolderTurnDecisions(historySources([one, two, { ...reply, prompt }]), windowId, {
        history: new DecisionHistory(),
        suggestions: [],
      });
    expect(await read(reply.prompt)).toMatchObject([{ text: "Which chart closes the report?" }]);
    expect(await read(reply.prompt.replace("Revenue", "A different topic"))).toHaveLength(2);
    expect(await read(reply.prompt.replace("summary", "document"))).toHaveLength(2);
  });

  it("quotes the source of a suggestion across turns and checks current project access before reading", async () => {
    const question = "Should I update the guide?";
    const one = turn(1, "completed", "Done. " + question);
    const sources = historySources([one, turn(2, "running", "")]);
    const read: DecisionHistoryRead = { history: new DecisionHistory(), suggestions: [] };
    expect(await listFolderTurnDecisions(sources, windowId, read)).toEqual([]);
    expect(read.suggestions).toMatchObject([
      { mode: "work", threadId, sourceTurnId: one.turnId, sourceOffset: 6, text: question },
    ]);
    sources.turns.mockClear();
    const hidden = { ...read, suggestions: [] };
    await listFolderTurnDecisions(
      { ...sources, projects: async () => ({ active: [] }) },
      windowId,
      hidden,
    );
    await listFolderTurnDecisions(sources, windowId, { ...hidden, threadId: "another-thread" });
    expect(sources.turns).not.toHaveBeenCalled();
    expect(hidden.suggestions).toEqual([]);
  });

  it("lists a decision only on a thread in one of the window's folder Projects", async () => {
    const sources = (type: string) => ({
      projects: async () => ({ active: [{ id: projectId as never, type }] }),
      threads: async () => ({ threads: [folderThread()] }),
      turns: () => [turn(1, "completed", ask)],
    });
    expect(await listFolderTurnDecisions(sources("work"), windowId)).toHaveLength(1);
    expect(await listFolderTurnDecisions(sources("code"), windowId)).toEqual([]);
  });
});

function folderThread(overrides: Partial<Record<string, unknown>> = {}): ThreadWithFolderGrant {
  return decodeThreadWithFolderGrant({
    id: threadId,
    projectId,
    title: "Quarterly report",
    lifecycle: "active",
    providerInstanceId: "00000000-0000-4000-8000-000000000b06",
    modelId: "model-b",
    bindingRevisionId: "00000000-0000-4000-8000-000000000b05",
    version: 3,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  });
}

function turn(n: number, status: FolderTurnState["status"], response: string): FolderTurnState {
  return decodeFolderTurnState({
    requestId: `00000000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`,
    turnId: `00000000-0000-4000-8000-${String(200 + n).padStart(12, "0")}`,
    threadId,
    projectId,
    authority: {
      hostId: "local",
      projectId,
      bindingRevisionId: "00000000-0000-4000-8000-000000000b05",
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId: "00000000-0000-4000-8000-000000000b04",
      modelId: "model-a",
    },
    status,
    prompt: `question ${String(n)}`,
    ...(response === "" ? {} : { response }),
    transcript: [{ role: "user", text: `question ${String(n)}` }],
    capabilities: {
      workspace: "project-backed",
      confinement: "project-root-confined",
      shell: "denied",
      git: "denied",
      worktree: "denied",
      pullRequest: "denied",
      code: "denied",
    },
    version: 2,
    acceptedAt: at,
    updatedAt: ended,
  });
}

function historySources(turns: ReadonlyArray<FolderTurnState>) {
  const thread = folderThread();
  return {
    projects: async () => ({ active: [{ id: thread.projectId, type: "work" }] }),
    threads: async () => ({ threads: [thread] }),
    turns: vi.fn(() => turns),
  };
}
