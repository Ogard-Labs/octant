import { NavigatorAvatar } from "../bots/BotAvatar";
import {
  messageHostNote,
  messageSenderFirstWords,
  messageSenderIsAgent,
  messageSenderLabel,
  messageSenderMeta,
  messageSenderText,
  messageSenderThreadId,
  OUTSIDE_CONTENT_SENTENCE,
  SENDER_TEXT_NOT_KEPT,
  sentMessageState,
  sentMessageTitle,
  steeredMessageSender,
} from "@octant/client-runtime/message-sender-words";
import type { ThreadMessageSteeredIntoTurn } from "@octant/contracts";
import type {
  MessageSender,
  MessageSenderKind,
  ThreadSentMessageReceipt,
} from "@octant/contracts/message-sender";
import { useContext, useId, useState, type ReactNode } from "react";
import { ResultDisclosure } from "../agents/AgentRunResults";
import { FolderlessRichText } from "../folderless/FolderlessRichText";
import { StaticMarkdown } from "../markdown/Markdown";
import { ProjectMark } from "../projects/ProjectMark";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { OctantButton } from "../ui/base/OctantButton";
import {
  AlarmClock,
  CalendarClock,
  ChevronDown,
  Copy,
  MessagesSquare,
  Monitor,
  OutsideContent,
  Plug,
  Users,
  type IconComponent,
} from "../ui/icons";
import { useTranscriptDisplayMask, useTranscriptMarkdown } from "./displayMask";
import {
  listedMessageThread,
  ReadingThreadContext,
  senderPlace,
  useMessageSenderTitle,
  type MessageThread,
} from "./messageSenders";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import type { SenderMessageProps, SentMessageLinesProps } from "./SenderMessage";
import { copyText } from "./TurnActionMenu";
import { turnTimeLabel } from "./TurnHeader";
import "../agents/agent-hierarchy.css";
import "./sender-line.css";

/** A sender that is a thread with a Project wears the Project's mark instead. */
const KIND_ICONS: Readonly<Record<MessageSenderKind, IconComponent<16>>> = {
  thread: MessagesSquare,
  coordinator: Users,
  worker: Users,
  navigator: NavigatorAvatar,
  automation: CalendarClock,
  computer: Monitor,
  "outside-agent": Plug,
  wake: AlarmClock,
};

/** The mark at the start of a line: the thread's Project, else the kind's glyph. */
function LineMark(props: { readonly from: MessageThread; readonly icon: IconComponent<16> }) {
  const thread = listedMessageThread(useThreadReferences(), props.from)?.thread;
  if (thread?.projectName !== undefined && thread.projectId !== undefined) {
    return <ProjectMark name={thread.projectName} projectId={thread.projectId} />;
  }
  return <props.icon aria-hidden="true" className="sender-line__glyph" size={16} />;
}

/** The thread's own Open control, only while this window can open it and is not reading it. */
function OpenThread(props: { readonly from: MessageThread }) {
  const listed = listedMessageThread(useThreadReferences(), props.from);
  const reading = useContext(ReadingThreadContext);
  if (listed?.open === undefined || props.from.threadId === reading) return null;
  return (
    <OctantButton onClick={listed.open.run} size="sm" type="button" variant="ghost">
      {listed.open.label}
    </OctantButton>
  );
}

/** One pill line that opens in place. Focus stays on it when it closes. */
function Line(props: {
  readonly label: string;
  readonly mark: ReactNode;
  readonly name: string;
  readonly words: string | undefined;
  /** An agent wrote the message; the mark for it never gives way to the words. */
  readonly outside?: boolean;
  /** What became of a sent message, in a word. */
  readonly state?: { readonly text: string; readonly refused: boolean } | undefined;
  readonly children: ReactNode;
}) {
  const id = useId();
  const [opened, setOpened] = useState(false);
  // Find reads what is drawn, so every line stands open while it searches.
  const open = useContext(RevealHiddenStepsContext) || opened;
  return (
    <div className="sender-line">
      <OctantButton
        aria-controls={id}
        aria-expanded={open}
        aria-label={props.label}
        className="sender-line__pill"
        onClick={() => setOpened(!open)}
        type="button"
        variant="bare"
      >
        {props.mark}
        <span className="sender-line__said" title={props.name}>
          <span className="sender-line__name">{props.name}</span>
          {props.words === undefined ? null : open ? (
            // The message is read under the line; its first words only hold the line's width.
            <span className="sender-line__words" data-words={props.words} />
          ) : (
            <span className="sender-line__words">{props.words}</span>
          )}
        </span>
        {props.state === undefined ? null : (
          <span className="sender-line__state" data-refused={props.state.refused}>
            {props.state.text}
          </span>
        )}
        {props.outside === true ? (
          <span className="sender-line__outside" title={OUTSIDE_CONTENT_SENTENCE}>
            <OutsideContent aria-hidden="true" size={16} />
          </span>
        ) : null}
        <ChevronDown aria-hidden="true" className="sender-line__chevron" size={16} />
      </OctantButton>
      {open ? (
        <div className="sender-line__body" id={id}>
          {props.children}
        </div>
      ) : null}
    </div>
  );
}

/** The thread a received message came from; a routine, an outside agent and Navigator are none. */
function senderThread(sender: MessageSender): MessageThread {
  return { kind: sender.kind, threadId: messageSenderThreadId(sender) };
}

/** What stands under an opened message: who wrote it and when, Copy, and Open thread. */
function Foot(props: {
  readonly meta: string;
  readonly copy: string | undefined;
  readonly from: MessageThread;
}) {
  const { copy } = props;
  return (
    <div className="sender-line__foot">
      <span className="oct-meta sender-line__meta">{props.meta}</span>
      {copy === undefined ? null : (
        <OctantButton onClick={() => void copyText(copy)} size="sm" type="button" variant="ghost">
          <Copy aria-hidden="true" size={16} />
          Copy
        </OctantButton>
      )}
      <OpenThread from={props.from} />
    </div>
  );
}

/**
 * A message this thread received from a thread, an agent or Octant itself. An
 * agent's words are Markdown, as in any reply; a routine's are what the person
 * typed and stay as they typed them.
 */
export function SenderLine(props: SenderMessageProps) {
  const { sender } = props;
  const title = useMessageSenderTitle()(sender);
  const mask = useTranscriptDisplayMask();
  const timestampFormat = useTimestampFormat();
  const written = messageSenderText(sender, props.prompt);
  const display = useTranscriptMarkdown(messageSenderIsAgent(sender) ? written : undefined);
  const text = written === undefined ? undefined : (display?.text ?? mask?.(written) ?? written);
  const words = messageSenderFirstWords(sender, text);
  const note = messageHostNote(sender, props.prompt);
  const label = messageSenderLabel(sender, title, words);
  const meta = messageSenderMeta(sender, turnTimeLabel(props.at, timestampFormat));
  return (
    <Line
      label={props.arrived === undefined ? label : `${label} Sent ${props.arrived}.`}
      mark={<LineMark from={senderThread(sender)} icon={KIND_ICONS[sender.kind]} />}
      name={title}
      outside={messageSenderIsAgent(sender)}
      words={words}
    >
      {text === undefined || text.trim() === "" ? (
        <p className="sender-line__missing">
          {sender.textNotKept === true
            ? SENDER_TEXT_NOT_KEPT
            : props.children === undefined || props.children === null
              ? "Message content is unavailable."
              : "Sent without words."}
        </p>
      ) : messageSenderIsAgent(sender) ? (
        <div className="sender-line__reply">
          {display ? (
            <StaticMarkdown tree={display.tree} className="thread-rich-text" />
          ) : (
            <FolderlessRichText body={text} />
          )}
        </div>
      ) : (
        <p className="sender-line__text">{text}</p>
      )}
      {props.children}
      {note === undefined ? null : (
        <div className="sender-line__note">
          <ResultDisclosure label="Added by Octant">
            <p className="sender-line__text">{note}</p>
          </ResultDisclosure>
        </div>
      )}
      <Foot
        copy={display?.source ?? text}
        meta={props.arrived === undefined ? meta : `${meta} · Sent ${props.arrived}`}
        from={senderThread(sender)}
      />
    </Line>
  );
}

const ARRIVED = "while the turn ran";

/** Messages one sender put into one running turn, folded under how many there are. */
export function SenderRun(props: {
  readonly sender: MessageSender;
  readonly entries: ReadonlyArray<ThreadMessageSteeredIntoTurn>;
}) {
  const { entries, sender } = props;
  const title = useMessageSenderTitle()(sender);
  const outside = messageSenderIsAgent(sender);
  const name = `${String(entries.length)} messages from ${title}`;
  return (
    <Line
      label={outside ? `${name}, written by an agent. Outside content.` : name}
      mark={<LineMark from={senderThread(sender)} icon={KIND_ICONS[sender.kind]} />}
      name={name}
      outside={outside}
      words={undefined}
    >
      {entries.map((entry) => (
        <SenderLine
          arrived={ARRIVED}
          at={entry.steeredAt}
          key={entry.messageId}
          prompt={entry.body}
          sender={steeredMessageSender(entry) ?? sender}
        />
      ))}
    </Line>
  );
}

function SentLine(props: { readonly receipt: ThreadSentMessageReceipt }) {
  const { receipt } = props;
  const references = useThreadReferences();
  const reading = useContext(ReadingThreadContext);
  const mask = useTranscriptDisplayMask();
  const shown = (text: string) => mask?.(text) ?? text;
  const to: MessageThread = {
    kind: "thread",
    threadId: receipt.computer === undefined ? receipt.threadId : undefined,
  };
  const title = shown(sentMessageTitle(receipt, senderPlace(references, to, reading)));
  const state = sentMessageState(receipt);
  const words = receipt.firstWords === undefined ? undefined : shown(receipt.firstWords);
  const reason = receipt.reason === undefined ? undefined : shown(receipt.reason);
  return (
    <Line
      label={[`${title}.`, `${state}.`, reason, words].filter(Boolean).join(" ")}
      mark={<LineMark from={to} icon={MessagesSquare} />}
      name={title}
      state={{ text: state, refused: receipt.state === "refused" }}
      words={reason ?? words}
    >
      {reason === undefined ? null : <p className="sender-line__text">{reason}</p>}
      {words === undefined ? (
        <p className="sender-line__missing">Octant does not keep the text of this message.</p>
      ) : (
        <p className="sender-line__text">{words}</p>
      )}
      <Foot copy={words} from={to} meta={`${state} · Written by this thread's agent`} />
    </Line>
  );
}

/** What a turn's tool calls sent to other threads, at the transcript's left edge. */
export function SentMessageLines(props: SentMessageLinesProps) {
  return (
    <ul aria-label="Messages this thread sent" className="sender-line-list">
      {props.receipts.map(({ key, receipt }) => (
        <li key={key}>
          <SentLine receipt={receipt} />
        </li>
      ))}
    </ul>
  );
}
