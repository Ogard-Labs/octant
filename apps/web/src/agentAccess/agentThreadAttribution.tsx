import type { AgentGrantClient } from "@octant/client-runtime/agent-grant-client";
import { messageSenderOf } from "@octant/client-runtime/message-sender-words";
import type { MessageSender } from "@octant/contracts/message-sender";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";

/**
 * Thread id to the name of the outside agent that started it, and a thread's
 * turn id (the id its turn record keeps) to the agent that sent that turn.
 */
interface AgentNames {
  readonly threads: ReadonlyMap<string, string>;
  readonly turns: ReadonlyMap<string, string>;
  /** The same turns by turn id alone, for prompts copied into a Chat branch. */
  readonly turnKeys: ReadonlyMap<string, string>;
}

const NO_NAMES: AgentNames = { threads: new Map(), turns: new Map(), turnKeys: new Map() };
const AgentThreadNamesContext = createContext<AgentNames>(NO_NAMES);

const turnName = (threadId: string, turnKey: string) => `${threadId}\u0000${turnKey}`;

/**
 * A thread an outside agent starts lands without warning while the person
 * works, so the list is read again every half minute while the window is in
 * view. It is a few rows: one per agent-started thread.
 */
const REFRESH_MS = 30_000;

/**
 * Holds which threads outside agents started, for "Started by" on sidebar
 * rows and pane headers and for the agent's name on Needs you rows. A host
 * that cannot answer (an older one, or a read that failed) leaves the last
 * names in place, and with none every thread reads as the person's own.
 */
export function AgentThreadAttributionProvider(props: {
  readonly client: AgentGrantClient | undefined;
  readonly children: ReactNode;
}) {
  const [names, setNames] = useState<AgentNames>(NO_NAMES);
  const client = props.client;
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client === undefined) return;
      const answer = await client.threads(signal);
      const next: AgentNames = {
        threads: new Map(answer.threads.map((thread) => [thread.threadId, thread.agentName])),
        turns: new Map(
          (answer.turns ?? []).map((turn) => [
            turnName(turn.threadId, turn.turnKey),
            turn.agentName,
          ]),
        ),
        turnKeys: new Map((answer.turns ?? []).map((turn) => [turn.turnKey, turn.agentName])),
      };
      setNames((previous) =>
        sameNames(previous.threads, next.threads) && sameNames(previous.turns, next.turns)
          ? previous
          : next,
      );
    },
    [client],
  );
  useVisibleRefresh(refresh, undefined, REFRESH_MS);
  return (
    <AgentThreadNamesContext.Provider value={names}>
      {props.children}
    </AgentThreadNamesContext.Provider>
  );
}

/** The name of the outside agent that started this thread, if one did. */
export function useAgentThreadName(threadId: string | undefined): string | undefined {
  const names = useContext(AgentThreadNamesContext);
  return threadId === undefined ? undefined : names.threads.get(threadId);
}

function sameNames(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>): boolean {
  if (left.size !== right.size) return false;
  for (const [threadId, name] of right) if (left.get(threadId) !== name) return false;
  return true;
}

/**
 * Who sent a turn when it was not the person: the sender its record keeps, with
 * an outside agent named as its grant is now. A turn from before turns kept a
 * sender has the grant list's word, else what the host wrote round its
 * `prompt`. The list knows a turn by its thread
 * and the id the turn's record keeps (a Code operation id, a Chat submission
 * id, a folder turn id). Read once in a transcript and used for every turn in it;
 * a fork's inherited turns are looked up under the thread that ran them.
 *
 * A prompt copied into a Chat branch keeps its submission id but not the
 * thread it was sent in (a branch of a branch names only its direct source),
 * so a `copied` turn is matched by its id alone. Ids are random UUIDs, and the
 * worst a match can do is name an agent under a prompt, never hide one.
 */
export function useTurnSenders(): (
  recorded: MessageSender | undefined,
  threadId: string | undefined,
  turnKey: string | undefined,
  prompt: string | undefined,
  copied?: boolean,
) => MessageSender | undefined {
  const names = useContext(AgentThreadNamesContext);
  return useCallback(
    (recorded, threadId, turnKey, prompt, copied = false) => {
      if (recorded !== undefined && recorded.kind !== "outside-agent") return recorded;
      const name =
        turnKey === undefined
          ? undefined
          : copied
            ? names.turnKeys.get(turnKey)
            : threadId === undefined
              ? undefined
              : names.turns.get(turnName(threadId, turnKey));
      return name === undefined
        ? messageSenderOf(recorded, prompt)
        : { ...recorded, kind: "outside-agent", name };
    },
    [names],
  );
}
