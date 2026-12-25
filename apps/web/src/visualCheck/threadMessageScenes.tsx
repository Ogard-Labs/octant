import {
  agentThreadMessageHeader,
  agentThreadMessageWakePrompt,
  parseAgentThreadMessage,
} from "@octant/domain/agent-thread-message";
import { AgentThreadMessageCard } from "../agents/AgentThreadMessageCard";
import { ChatRichText } from "../chat/ChatRichText";
import {
  ThreadReferencesContext,
  type ThreadReferenceLists,
} from "../threadReferences/ThreadReferences";
import { drawn } from "./surfaceScenes";

/**
 * One thread taking over what two others held, as its transcript shows it: a
 * message from a listed thread, one from another computer, the turn a waiting
 * message started, and the reply that names each thread by its link.
 */

const RELEASE = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
const DOCS = "8a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
const PROJECT = "33333333-3333-4333-8333-333333333333";

const LISTS: ThreadReferenceLists = {
  chat: [],
  work: [],
  code: [
    { threadId: RELEASE, title: "Prepare the release", projectId: PROJECT },
    { threadId: DOCS, title: "Rewrite the install guide", projectId: PROJECT },
  ],
  projects: [{ id: PROJECT, name: "octant" }],
  withProviderMark: (thread) => thread,
  onOpen: () => undefined,
};

function received(body: string, over: { fromComputer?: string; hostNote?: string } = {}) {
  const header = agentThreadMessageHeader({
    senderThreadId: RELEASE,
    senderProjectId: PROJECT,
    targetProjectId: PROJECT,
    fromComputer: over.fromComputer,
    sentAt: "2026-12-08T10:00:00.000Z",
  });
  const note = over.hostNote === undefined ? "" : `\n${over.hostNote}`;
  return `${header}\n<<<OCTANT_EXTERNAL_DATA origin="external-content" source="agent-message">>>\n${body}\n<<<END_OCTANT_EXTERNAL_DATA>>>${note}`;
}

const MESSAGES = [
  received(
    "Understood: you prepare the release and I stop here.\n\n- `fix/updater` is committed and pushed.\n- I no longer watch its pull request.",
  ),
  received("The install guide needs a new screenshot.", {
    fromComputer: "Studio",
    hostNote: "Submit your final structured result.",
  }),
  agentThreadMessageWakePrompt(DOCS),
];

const REPLY = `I merged both threads into this one.

| Thread | What moved | Left there |
| --- | --- | --- |
| [Prepare the release](octant:thread/${RELEASE}) | \`fix/updater\` and its pull request | Nothing, it can be closed |
| [Rewrite the install guide](octant:thread/${DOCS}) | The first two chapters | One screenshot |`;

function ThreadMessagesScene() {
  return (
    <ThreadReferencesContext.Provider value={LISTS}>
      <div className="visual-check__pane visual-check__pane--padded">
        {MESSAGES.map((text) => {
          const message = parseAgentThreadMessage(text);
          return message === undefined ? null : (
            <article className="turn-child-result" key={text}>
              <AgentThreadMessageCard message={message} />
            </article>
          );
        })}
        <article className="turn-agent">
          <ChatRichText body={REPLY} />
        </article>
      </div>
    </ThreadReferencesContext.Provider>
  );
}

export const THREAD_MESSAGE_RENDERERS = [
  {
    id: "thread-agent-messages",
    render: () => <ThreadMessagesScene />,
    settled: drawn(".inline-reference"),
  },
];
