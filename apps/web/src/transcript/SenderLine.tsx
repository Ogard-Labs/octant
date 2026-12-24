import {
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
import { ProjectMark } from "../projects/ProjectMark";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { useThreadReferences } from "../threadReferences/useThreadReferences";
import { OctantButton } from "../ui/base/OctantButton";
import {
  AlarmClock,
  CalendarClock,
  ChevronDown,
  Compass,
  Copy,
  MessagesSquare,
  Monitor,
  OutsideContent,
  Plug,
  Users,
  type IconComponent,
} from "../ui/icons";
import { useTranscriptDisplayMask } from "./displayMask";
import { ReadingThreadContext, senderPlace, useMessageSenderTitle } from "./messageSenders";
import { RevealHiddenStepsContext } from "./revealHiddenSteps";
import type { SenderMessageProps, SentMessageLinesProps } from "./SenderMessage";
import { copyText } from "./TurnActionMenu";
import { turnTimeLabel } from "./TurnHeader";
import "./sender-line.css";

/** A sender that is a thread with a Project wears the Project's mark instead. */
const KIND_ICONS: Readonly<Record<MessageSenderKind, IconComponent<16>>> = {
  thread: MessagesSquare,
  coordinator: Users,
  worker: Users,
  navigator: Compass,
  automation: CalendarClock,
  computer: Monitor,
  "outside-agent": Plug,
  wake: AlarmClock,
};

/** The mark at the start of a line: the thread's Project, else the kind's glyph. */
function LineMark(props: {
  readonly threadId: string | undefined;
  readonly icon: IconComponent<16>;
}) {
  const references = useThreadReferences();
  const reference = props.threadId === undefined ? undefined : references.find(props.threadId);
  if (reference?.projectName !== undefined && reference.thread.projectId !== undefined) {
    return <ProjectMark name={reference.projectName} projectId={reference.thread.projectId} />;
  }
  return <props.icon aria-hidden="true" className="sender-line__glyph" size={16} />;
}

/** The thread's own Open control, only while this window can open it and is not reading it. */
function OpenThread(props: { readonly threadId: string | undefined }) {
  const references = useThreadReferences();
  const reading = useContext(ReadingThreadContext);
  const reference =
    props.threadId === undefined || props.threadId === reading
      ? undefined
      : references.find(props.threadId);
  const open = references.open;
  if (reference === undefined || open === undefined) return null;
  return (
    <OctantButton onClick={() => open(reference)} size="sm" type="button" variant="ghost">
      Open thread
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
        <span className="sender-line__name">{props.name}</span>
        {open || props.words === undefined ? null : (
          <span className="sender-line__words">{props.words}</span>
        )}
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

/** What stands under an opened message: who wrote it and when, Copy, and Open thread. */
function Foot(props: {
  readonly meta: string;
  readonly copy: string | undefined;
  readonly threadId: string | undefined;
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
      <OpenThread threadId={props.threadId} />
    </div>
  );
}

/** A message this thread received from a thread, an agent or Octant itself. */
export function SenderLine(props: SenderMessageProps) {
  const { sender } = props;
  const title = useMessageSenderTitle()(sender);
  const mask = useTranscriptDisplayMask();
  const timestampFormat = useTimestampFormat();
  const written = messageSenderText(sender, props.prompt);
  const text = written === undefined ? undefined : (mask?.(written) ?? written);
  const words = messageSenderFirstWords(sender, text);
  const label = messageSenderLabel(sender, title, words);
  const meta = messageSenderMeta(sender, turnTimeLabel(props.at, timestampFormat));
  return (
    <Line
      label={props.arrived === undefined ? label : `${label} Sent ${props.arrived}.`}
      mark={<LineMark icon={KIND_ICONS[sender.kind]} threadId={messageSenderThreadId(sender)} />}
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
      ) : (
        <p className="sender-line__text">{text}</p>
      )}
      {props.children}
      <Foot
        copy={text}
        meta={props.arrived === undefined ? meta : `${meta} · Sent ${props.arrived}`}
        threadId={messageSenderThreadId(sender)}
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
      mark={<LineMark icon={KIND_ICONS[sender.kind]} threadId={messageSenderThreadId(sender)} />}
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
  const threadId = receipt.computer === undefined ? receipt.threadId : undefined;
  const title = shown(sentMessageTitle(receipt, senderPlace(references, threadId, reading)));
  const state = sentMessageState(receipt);
  const words = receipt.firstWords === undefined ? undefined : shown(receipt.firstWords);
  const reason = receipt.reason === undefined ? undefined : shown(receipt.reason);
  return (
    <Line
      label={[`${title}.`, `${state}.`, reason, words].filter(Boolean).join(" ")}
      mark={<LineMark icon={MessagesSquare} threadId={threadId} />}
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
      <Foot copy={words} meta={`${state} · Written by this thread's agent`} threadId={threadId} />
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
