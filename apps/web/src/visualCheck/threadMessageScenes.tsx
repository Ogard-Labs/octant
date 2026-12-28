import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { messageSenderOf } from "@octant/client-runtime/message-sender-words";
import {
  agentThreadMessageHeader,
  agentThreadMessageWakePrompt,
} from "@octant/domain/agent-thread-message";
import { FolderlessRichText } from "../folderless/FolderlessRichText";
import {
  ThreadReferencesContext,
  type ThreadReferenceLists,
} from "../threadReferences/ThreadReferences";
import { threadOnComputer } from "../threadReferences/threadReferenceLists.test-support";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import { drawn } from "./surfaceScenes";

/**
 * One thread taking over what others held, as its transcript shows it, stored
 * before turns kept their sender: a message from a listed thread, one from a
 * thread on another computer, the turn a waiting message started, and the reply
 * that names each thread by its link.
 */

const RELEASE = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
const DOCS = "8a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
const RUNNERS = "9a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
const PROJECT = "33333333-3333-4333-8333-333333333333";

const LISTS: ThreadReferenceLists = {
  [THREAD_ROUTE.text]: [],
  [THREAD_ROUTE.folder]: [],
  [THREAD_ROUTE.checkout]: [
    { threadId: RELEASE, title: "Prepare the release", projectId: PROJECT },
    { threadId: DOCS, title: "Rewrite the install guide", projectId: PROJECT },
  ],
  projects: [{ id: PROJECT, name: "octant" }],
  withProviderMark: (thread) => thread,
  onOpen: () => undefined,
  elsewhere: [
    threadOnComputer({
      hostId: "studio",
      computer: "Studio",
      threadId: RUNNERS,
      title: "Upgrade the build runners",
    }),
  ],
  onOpenElsewhere: () => undefined,
};

function received(body: string, over: { fromComputer?: string; hostNote?: string } = {}) {
  const header = agentThreadMessageHeader({
    senderThreadId: over.fromComputer === undefined ? RELEASE : RUNNERS,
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
  received("`fix/runners` is pushed. The Linux runner still needs a restart.", {
    fromComputer: "Studio",
    hostNote: "Submit your final structured result.",
  }),
  agentThreadMessageWakePrompt(DOCS),
];

const REPLY = `I merged the three threads into this one.

| Thread | What moved | Left there |
| --- | --- | --- |
| [Prepare the release](octant:thread/${RELEASE}) | \`fix/updater\` and its pull request | Nothing, it can be closed |
| [Rewrite the install guide](octant:thread/${DOCS}) | The first two chapters | One screenshot |
| [Upgrade the build runners](octant:thread/${RUNNERS}) | \`fix/runners\` | A restart on Studio |`;

function ThreadMessagesScene() {
  return (
    <ThreadReferencesContext.Provider value={LISTS}>
      <div className="visual-check__pane visual-check__pane--padded">
        {MESSAGES.map((text) => {
          const sender = messageSenderOf(undefined, text);
          return sender === undefined ? null : (
            <MessageArticle className="turn-sender" key={text} label="Your message" sender={sender}>
              <SenderMessage prompt={text} sender={sender} />
            </MessageArticle>
          );
        })}
        <article className="turn-agent">
          <FolderlessRichText body={REPLY} />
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
