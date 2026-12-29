import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeUtcTimestamp } from "@octant/contracts";
import type { MessageSender } from "@octant/contracts/message-sender";
import { SteeredMessages } from "../messageQueue/SteeredMessages";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { ReadingThreadContext } from "../transcript/messageSenders";
import { MessageArticle, SenderMessage } from "../transcript/SenderMessage";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { VISUAL_NOW } from "./fixtures";
import { drawn } from "./surfaceScenes";

const BUDGET = "22222222-2222-4222-8222-222222222222";
const READING = "44444444-4444-4444-8444-444444444444";
const LISTS = {
  [THREAD_ROUTE.text]: [],
  [THREAD_ROUTE.folder]: [
    { threadId: BUDGET, title: "Budget numbers", status: "", projectId: "project-1" },
    { threadId: READING, title: "Release notes", status: "", projectId: "project-1" },
  ],
  [THREAD_ROUTE.checkout]: [],
  projects: [{ id: "project-1", name: "Website" }],
  withProviderMark: <Thread,>(thread: Thread) => thread,
  onOpen: () => undefined,
};

const AT = decodeUtcTimestamp(new Date(VISUAL_NOW).toISOString());
const steered = (n: number, body: string, sender?: MessageSender) => ({
  messageId: `92000000-0000-4000-8000-00000000000${String(n)}`,
  body,
  steeredAt: AT,
  ...(sender === undefined ? {} : { sender }),
});
const RELEASE_BOT: MessageSender = { kind: "outside-agent", name: "Release bot" };

export function Received(props: { readonly sender: MessageSender }) {
  return (
    <MessageArticle
      className="checkout-workspace__message turn-sender"
      label="Your message"
      sender={props.sender}
    >
      <SenderMessage at={AT} prompt={undefined} sender={props.sender} />
    </MessageArticle>
  );
}

/**
 * Every way a transcript shows a message the person did not write: received
 * from a thread, an automation and a mailbox, sent to other threads, and
 * steered into a running turn, beside one of the person's own.
 */
function MessageSendersScene() {
  return (
    <ThreadReferencesContext.Provider value={LISTS}>
      <ReadingThreadContext.Provider value={READING}>
        <section aria-label="Thread conversation" className="checkout-workspace">
          <div className="checkout-workspace__conversation transcript-scroll">
            <div className="checkout-workspace__transcript thread-column">
              <Received
                sender={{
                  kind: "thread",
                  threadId: BUDGET,
                  text: "Use the rounded totals in the summary table.\n\nThe raw ones moved to the appendix, and the docs say so now.",
                }}
              />
              <article className="checkout-workspace__message turn-agent">
                <TurnActivityRows
                  activity={{
                    reasoning: "",
                    rows: [
                      {
                        kind: "tool",
                        id: "send-1",
                        toolName: "octant_threads",
                        state: "completed",
                        summary: "Sent",
                        sentMessages: [
                          {
                            threadId: BUDGET,
                            state: "delivered",
                            firstWords: "Are the totals in the appendix final?",
                          },
                          {
                            threadId: "33333333-3333-4333-8333-333333333333",
                            state: "refused",
                            reason: "That thread is archived.",
                          },
                        ],
                      },
                    ],
                  }}
                  running={false}
                />
                <p>The summary table uses the rounded totals.</p>
                <SteeredMessages
                  steered={[
                    steered(1, "Keep the old column order."),
                    steered(2, "The release is out.", RELEASE_BOT),
                  ]}
                />
              </article>
              <Received
                sender={{
                  kind: "automation",
                  name: "Nightly checks",
                  text: "Check the build again.",
                }}
              />
              <Received sender={{ kind: "wake", threadId: BUDGET, textNotKept: true }} />
            </div>
          </div>
        </section>
      </ReadingThreadContext.Provider>
    </ThreadReferencesContext.Provider>
  );
}

export const MESSAGE_SENDER_RENDERERS = [
  {
    id: "thread-message-senders",
    render: () => <MessageSendersScene />,
    settled: drawn(".sender-line__pill"),
  },
];
