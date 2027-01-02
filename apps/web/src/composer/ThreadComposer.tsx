import { useSandboxRestrictionsNotice } from "../checkout/SandboxRestrictionsNotice";
import { ComposerFollowUpSuggestions } from "../followUps/FollowUpSuggestionChips";
import {
  ComposerNoticeSinkProvider,
  useComposerNotice,
  type ComposerNoticeItem,
  type ComposerProgress,
} from "./ComposerNotice";
import { ComposerNoticePill } from "./ComposerNoticePill";
import { isQuietLine, noticeItemId, noticeRole } from "./noticeOrder";
import { useFrozenBar } from "./frozenBarScope";
import { ComposerSubagents } from "./ComposerSubagents";
import { CardFootProvider, useCardFoot } from "./cardFoot";
import { ComposerRestContext, ComposerRestMarks, useComposerRest } from "./composerRest";
import { ComposerOutsideContentMark, useReportOutsideContentBusy } from "./OutsideContentNotice";
import {
  Fragment,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  lazy,
  Suspense,
} from "react";
import { markHolds } from "../ui/holds";
import { ArrowUp, Stop } from "../ui/icons";
import {
  useComposerCompacting,
  useComposerCompactionSend,
} from "../context/composerContextMeterScope";
import { returnCompactionNotice } from "../context/ReturnCompactionNotice";
import { useComposerReturnCompaction } from "../context/returnCompaction";
import type { PickerGroup } from "@octant/domain";
import { useSpentPlanNotice } from "../usage/spentPlanNotice";
import {
  PendingHandoffAnnouncement,
  TranscriptHandoff,
  type TranscriptHandoffEntry,
} from "../transcript/TranscriptHandoff";
import { ComposerAttachButton } from "./ComposerAttachButton";
import { ComposerMenuActionProvider } from "./ComposerMenuActions";
import {
  ComposerControlProvider,
  useComposerControl,
  useComposerControlRegistry,
} from "./composerControlShortcuts";
import { sideWithRoom } from "../ui/base/popupSide";
import { OctantButton } from "../ui/base/OctantButton";
import { ComposerStashControls } from "./ComposerStashControls";
import { ComposerStartChoices } from "./ComposerStartChoices";
import { ThreadInfoTriggerSlot } from "./threadInfoSlot";
import type { ComposerStashBinding } from "./useComposerStash";
import {
  ComposerDictationContext,
  DictationPill,
  dictationHoldsSend,
  type ComposerDictation,
} from "../voice/composerDictation";
import {
  focusComposerThreadDrop,
  useActiveComposerThreadDropKey,
} from "../folderless/composerThreadDrop";

const ComposerContextMeter = lazy(() =>
  import("../context/ComposerContextMeter").then((module) => ({
    default: module.ComposerContextMeter,
  })),
);

/**
 * The trailing send control. Sending is refused while `disabled` is true or a
 * `disabledReason` stands; the reason's words are the caller's to surface (the
 * status line under the row), so the control itself only refuses.
 */
export interface ThreadComposerSend {
  readonly ariaLabel: string;
  readonly disabled?: boolean | undefined;
  readonly disabledReason?: string | undefined;
  /**
   * True while nothing is written: with a turn running, Stop then stands in
   * Send's place. A Send held for another reason (no durable queue, a message
   * still going out) stays where it is, named for what it will do.
   */
  readonly empty?: boolean | undefined;
  /**
   * Omitted when the enclosing `<form>` owns submission — the control then
   * renders as the form's submit button instead of calling back.
   */
  readonly onSend?: (() => void) | undefined;
}

export interface ThreadComposerStop {
  readonly ariaLabel: string;
  readonly disabledReason?: string | undefined;
  readonly onStop: () => void;
  /**
   * Offered beside Stop once a Stop did not end the turn. It kills the turn's
   * runtime process, which a normal Stop never does.
   */
  readonly forceStop?: { readonly onForceStop: () => void } | undefined;
}

/**
 * What the field's trailing edge does. A start screen has a single Send; a
 * thread swaps the same spot between Send and Stop while a response streams.
 * Send stays available throughout a running response so the surface can queue
 * a follow-up.
 */
export type ThreadComposerActions =
  | {
      readonly kind: "send";
      readonly send: ThreadComposerSend;
    }
  | {
      readonly kind: "send-or-stop";
      readonly sending: boolean;
      readonly send: ThreadComposerSend;
      readonly stop: ThreadComposerStop;
    };

/**
 * The visually hidden label naming the message field for assistive technology.
 * The composer renders it so the `<label>` is always a direct child of the
 * frame, which is what keeps `.composer > label { display: block }` applying.
 */
export interface ThreadComposerLabel {
  readonly className: string;
  readonly htmlFor?: string | undefined;
  readonly text: string;
  readonly textClassName: string;
}

export interface ThreadComposerRow {
  /**
   * The plus, before the prompt. A surface that takes no files leaves it out;
   * the composer then draws one for whatever its controls put in the menu.
   */
  readonly attach?: ReactNode;
  /**
   * Controls that live in the plus menu (image generation, the computer a tool
   * works on, web research): each registers its action there and draws a mark
   * in the row only while it is on.
   */
  readonly extras?: ReactNode;
  /** The model and its reasoning level, in the row. */
  readonly model?: ReactNode;
  /**
   * What else a new thread can be made as (a coordinator), at the end of a
   * start screen's line. A thread's own composer never takes it.
   */
  readonly startOptions?: ReactNode;
  /** What a start option opens on that line while it is on, such as a coordinator's limits. */
  readonly startDetails?: ReactNode;
  /** The access level with its word, after the model. */
  readonly access?: ReactNode;
  /**
   * The microphone, just before Send: it writes into the prompt, so it stands
   * with the other controls that act on the message. While it runs the pill's
   * place is its own and Send waits for the words.
   */
  readonly dictate?: ReactNode;
  readonly actions: ThreadComposerActions;
}

/** The boundary the thread's next message will cross, and the picker's names for its two ends. */
export interface ComposerPendingHandoff {
  readonly entry: TranscriptHandoffEntry;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
}

/**
 * The one composer frame Chat, Work and Code share. It owns the anatomy: the
 * `.composer` frame, and inside it the notice pill and the box: the message at
 * its full width over one row (the plus, the model, the access level, the
 * microphone and Send or Stop). Where a thread runs is in its header and its
 * Environment, so the box says it only for a thread this computer has no
 * checkout of. A start screen has nothing else to say it, so there it is a
 * quiet line under the box. In a pane of a split the person is not in, a
 * thread's box is one line (`composerRest.tsx`).
 * Every capability (chips, typeaheads, pickers, notices) is passed in by the
 * surface and rendered only when given. State, wiring and the message control
 * itself stay with the surface: the component takes over markup, not behaviour.
 */
export interface ThreadComposerProps {
  readonly presentation?: "follow-up";
  /** A watching device has no controls that change the thread. */
  readonly readOnly?: boolean;
  /** The server a thread runs on, beside the plus. A local thread has none. */
  readonly context?: ReactNode;
  /** The thread's info panel; its item in the + menu opens it. */
  readonly info?: ReactNode;
  /** Naming the frame promotes it to a `<section>` landmark (Chat). */
  readonly ariaLabel?: string | undefined;
  /** Appended after `composer`; positions the frame within the surface. */
  readonly className?: string | undefined;
  /**
   * Where a new thread will run (computer, folder or worktree, branch), leading
   * the line under a start screen's box. Giving it is what makes this a start
   * screen's composer. A thread's own never takes it: its place is already
   * fixed.
   */
  readonly startContext?: ReactNode;
  /**
   * The provider account a new thread will send to. The pill says when it is at
   * its plan's limit. A thread's own composer never takes it: its Environment
   * shows the plan.
   */
  readonly startAccount?: string | undefined;
  readonly queue?: ReactNode;
  /**
   * The boundary the next message will cross (a new session on another
   * provider, or a branch's first): the transcript's own hairline, drawn at
   * the head of the frame so it stands at the foot of the conversation, where
   * the recorded boundary will be once the message is sent. As a notice
   * it read as a warning about a choice the person had just made on purpose
   * (maintainer request, 2026-12-07). The status region says it, so the drawn
   * boundary is hidden from assistive technology and nothing is read twice.
   */
  readonly pendingHandoff?: ComposerPendingHandoff;
  /**
   * A turn is running or messages are queued on the thread around this
   * composer. The outside-content review cannot clear the thread's mark
   * meanwhile, and re-reads it when this changes.
   */
  readonly threadBusy?: boolean;
  /** Attachment and mention chips shown above the input. */
  readonly chips?: ReactNode;
  readonly label?: ThreadComposerLabel | undefined;
  /** The surface's message control (`.composer-input` textarea and wiring). */
  readonly input: ReactNode;
  /** Mention/command typeahead popovers anchored between input and row. */
  readonly typeahead?: ReactNode;
  readonly row: ThreadComposerRow;
  /**
   * What the surface has to say about its thread or about sending: a refusal,
   * a failure, a status, a hint. One pill at the box shows the most serious
   * and counts the rest, which stand in full in its popover.
   */
  readonly notices?: ReadonlyArray<ComposerNoticeItem>;
  /**
   * The one passing message (sending, a response streaming, a provider
   * check): a quiet line above the pill that takes no layout room, never a
   * pill itself. The newest wins; the surface picks it.
   */
  readonly progress?: ComposerProgress | undefined;
  /**
   * Text for the persistent status region that is the prompt's description
   * (why Send is held). Visually hidden and never in the box's height.
   */
  readonly description?: ReactNode;
  /** The region's element id, when the surface's prompt already names it. */
  readonly statusId?: string | undefined;
  /**
   * When set, a sidebar thread dropped on this frame attaches a mention
   * instead of opening a pane. The key matches the registered composer.
   */
  readonly threadDropKey?: string;
  readonly stash?: ComposerStashBinding | undefined;
}

/**
 * A thread's composer, or the frozen bar in its place while a move holds the
 * thread. The host refuses every command on a held thread anyway; the bar
 * says what holds it instead of offering a send that would be refused.
 */
export function ThreadComposer(props: ThreadComposerProps) {
  const frozenBar = useFrozenBar();
  if (props.readOnly === true) return null;
  const held = props.presentation === "follow-up" && frozenBar !== undefined;
  // A held thread takes no message, but its access level and a credential
  // command waiting for review are still the person's to read and answer. The
  // surface stays where it is and draws only the thread's info while held, so
  // a row of the info panel keeps what the person typed into it (a provider
  // cloud task under review) when a move starts and is then cancelled.
  return (
    <>
      <ComposerSurface {...props} held={held} />
      {held ? frozenBar : null}
    </>
  );
}

function ComposerSurface(props: ThreadComposerProps & { readonly held: boolean }) {
  const paneNotice = useComposerNotice();
  const sandboxNotice = useSandboxRestrictionsNotice();
  const spentPlan = useSpentPlanNotice(props.startAccount);
  // A control inside the box (the microphone) says its failure in the pill
  // too, instead of beside itself.
  const [published, setPublished] = useState<ReadonlyMap<string, ComposerNoticeItem>>(new Map());
  const publish = useCallback((item: ComposerNoticeItem | undefined, key: string) => {
    setPublished((current) => {
      if (item === undefined && !current.has(key)) return current;
      const next = new Map(current);
      if (item === undefined) next.delete(key);
      else next.set(key, item);
      return next;
    });
  }, []);
  const [dictation, setDictation] = useState<ComposerDictation>();
  // The host refuses a turn while the session compacts. A compaction the
  // person asked for holds Send and says why under the row; one a rule
  // started lets the message go to the queue.
  const compacting = useComposerCompacting();
  const sendHeld = useComposerCompactionSend() === "holds";
  const returnCompaction = useComposerReturnCompaction();
  const compactingNoteId = useId();
  const regionFallbackId = useId();
  const regionId = props.statusId ?? regionFallbackId;
  const handoffRegionId = useId();
  const handoffPending = props.pendingHandoff !== undefined;
  const noticeIdPrefix = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);
  // The pickers in this box join it, so a window chord opens them here.
  const controlRegistry = useComposerControlRegistry(surfaceRef);
  const activeDropKey = useActiveComposerThreadDropKey();
  const dropKey = props.threadDropKey;
  const dropActive = dropKey !== undefined && activeDropKey === dropKey;
  const baseClassName = props.className === undefined ? "composer" : `composer ${props.className}`;
  const followUp = props.presentation === "follow-up";
  useReportOutsideContentBusy(props.threadBusy === true);
  const frameClassName = `${baseClassName} composer--carded${followUp ? " composer--follow-up" : ""}`;
  // A thread's note field and queue line join the card that waits above.
  const frameRef = useRef<HTMLElement>(null);
  const cardFoot = useCardFoot(frameRef, followUp && !props.held);
  const rest = useContext(ComposerRestContext);
  const { resting, onFocus, onBlur } = useComposerRest(
    frameRef,
    surfaceRef,
    rest !== undefined && followUp && !props.held,
  );
  // The offer to compact before the next message, once the thread's prompt
  // cache has probably expired. Only a thread's own composer makes it.
  const returnNotice = followUp ? returnCompactionNotice(returnCompaction) : undefined;
  const all = [
    ...(props.notices ?? []),
    ...[returnNotice, sandboxNotice, spentPlan, paneNotice].filter(
      (notice) => notice !== undefined,
    ),
    ...published.values(),
  ];
  // The pill is for something the person must read or act on, or a fact that
  // stays until they do. A state that passes by itself is the quiet line.
  const said = all.filter((notice) => !isQuietLine(notice));
  const noted = all.filter(isQuietLine);
  // A session that compacts holds Send; that is progress, and it outranks the
  // surface's own passing message.
  const lastNote = noted.at(-1);
  const progress: ComposerProgress | undefined = compacting
    ? { text: "Compacting session" }
    : (props.progress ??
      (lastNote === undefined
        ? undefined
        : {
            text: lastNote.text,
            ...(lastNote.label === undefined ? {} : { label: lastNote.label }),
          }));
  // The region says every passing note even when only the newest is drawn.
  // A message that stays is read where it stands and is not repeated here.
  const spoken = noted.filter(
    (note) => note !== lastNote || props.progress !== undefined || compacting,
  );
  const alertIds = said
    .filter((notice) => noticeRole(notice) === "alert")
    .map((notice) => noticeItemId(noticeIdPrefix, notice));
  const alertIdsKey = alertIds.join(" ");
  // The prompt is described by the status region and by every refusal that
  // stands, so a pending refusal is heard again when it takes focus.
  // The prompt belongs to the surface, so the ids are merged into its own.
  useLayoutEffect(() => {
    const prompt = surfaceRef.current?.querySelector<HTMLElement>(".composer-input");
    if (prompt === null || prompt === undefined) return;
    const managed = new Set((prompt.dataset["composerDescribed"] ?? "").split(" "));
    const own = (prompt.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .filter((token) => token !== "" && !managed.has(token));
    const added = [regionId, ...(handoffPending ? [handoffRegionId] : []), ...alertIds].filter(
      (id) => !own.includes(id),
    );
    const nextValue = [...own, ...added].join(" ");
    const nextManaged = added.join(" ");
    if (prompt.getAttribute("aria-describedby") !== nextValue) {
      prompt.setAttribute("aria-describedby", nextValue);
    }
    if (prompt.dataset["composerDescribed"] !== nextManaged) {
      prompt.dataset["composerDescribed"] = nextManaged;
    }
  }, [regionId, handoffRegionId, handoffPending, alertIdsKey]);
  // A typeahead floats over the page rather than growing the box. It opens
  // above the box, over the transcript, unless the box stands in the upper half
  // of the window (a start screen with its cards below), where it opens below.
  // The side is settled when it opens and kept while it stays open.
  const hasTypeahead =
    props.typeahead !== undefined && props.typeahead !== null && props.typeahead !== false;
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    const open =
      hasTypeahead &&
      surface.querySelector(
        ":scope > :is(.folderless-composer__command-typeahead, .thread-mention__typeahead)",
      ) !== null;
    if (!open) {
      if ("typeaheadSide" in surface.dataset) delete surface.dataset["typeaheadSide"];
    } else if (surface.dataset["typeaheadSide"] === undefined) {
      surface.dataset["typeaheadSide"] = sideWithRoom("top", surface);
    }
  }, [hasTypeahead, props.typeahead]);
  const { held } = props;
  const isStart = props.startContext !== undefined;
  // One place in the frame, whatever it holds: straight above a thread's box,
  // and on a start screen under the line below the box, so what it says moves
  // neither of them.
  const noticePill = held ? null : (
    <ComposerNoticePill
      idPrefix={noticeIdPrefix}
      inPlace={dictation === undefined ? undefined : <DictationPill dictation={dictation} />}
      notices={said}
      start={isStart}
    />
  );
  const [stripNotes, setStripNotes] = useState<HTMLSpanElement | null>(null);
  const { row } = props;
  const sendCell = (
    <ComposerSendCell
      actions={row.actions}
      compactingNoteId={sendHeld ? compactingNoteId : undefined}
      dictate={row.dictate}
      dictation={dictation}
    />
  );
  // A composer whose surface has nothing to say about how the thread runs (a
  // subagent's) is the field alone.
  const hasStrip =
    isStart ||
    (followUp && props.context !== undefined) ||
    row.extras !== undefined ||
    row.model !== undefined ||
    row.access !== undefined;
  const message = (
    <>
      {props.chips}
      <div className="composer-field">
        {/* The drafts load after the box: their plus keeps its cell meanwhile,
            so the prompt does not step aside when it comes. */}
        <div
          className="composer-field__attach"
          {...(isStart || props.stash !== undefined ? { "data-held": "true" } : {})}
        >
          {row.attach ?? <ComposerAttachButton />}
        </div>
        <div className="composer-field__prompt">
          {props.label === undefined ? (
            props.input
          ) : (
            <label
              className={props.label.className}
              {...(props.label.htmlFor === undefined ? {} : { htmlFor: props.label.htmlFor })}
            >
              <span className={props.label.textClassName}>{props.label.text}</span>
              {props.input}
            </label>
          )}
        </div>
        {sendCell}
      </div>
      {props.stash === undefined ? null : (
        <ComposerStashControls binding={props.stash} surface={surfaceRef} />
      )}
      {hasStrip ? (
        <div aria-label="How the thread runs" className="composer-row" role="group">
          <div className="composer-row__where">
            {!isStart && followUp ? props.context : null}
            {row.extras}
            {isStart ? null : <ComposerOutsideContentMark />}
            <span className="composer-row__notes" ref={setStripNotes} />
          </div>
          <div className="composer-row__how">
            {row.model}
            {row.access}
            {isStart ? null : (
              <Suspense fallback={null}>
                <ComposerContextMeter />
              </Suspense>
            )}
          </div>
        </div>
      ) : null}
      {props.typeahead}
    </>
  );
  const startLine = isStart ? (
    <div aria-label="Where the thread runs" className="composer-row" data-start="true" role="group">
      <div className="composer-row__where">{props.startContext}</div>
      {row.startOptions === undefined ? null : (
        <ComposerStartChoices details={row.startDetails} options={row.startOptions} />
      )}
    </div>
  ) : null;
  const body = (
    <>
      {held ? null : <ComposerFollowUpSuggestions />}
      <div className={held ? "composer-frame composer-frame--held" : "composer-frame"}>
        {held ? null : (
          <div
            aria-live="polite"
            className="composer-progress"
            id={regionId}
            role="status"
            {...(progress?.label === undefined ? {} : { "aria-label": progress.label })}
          >
            {progress === undefined ? null : (
              <span
                className={progress.quiet === true ? "sr-only" : "composer-progress__line"}
                {...(compacting ? { id: compactingNoteId } : {})}
                title={progress.text}
              >
                {progress.text}
              </span>
            )}
            <span className="sr-only">
              {props.description}
              {spoken.map((note) => (
                <Fragment key={note.key}> {note.text}</Fragment>
              ))}
            </span>
          </div>
        )}
        {/*
          The boundary the next message will cross, said in a region of its
          own that is in the page before the boundary appears. The status
          region above is read whole on every change, so the sentence said
          there was heard again each time the prompt's own line changed
          ("Enter a message before sending." to "Ready to send."). The prompt
          names this region too while a handoff is pending, so it is heard on
          focus.
        */}
        {held ? null : (
          <span aria-live="polite" className="composer-handoff-said sr-only" id={handoffRegionId}>
            {props.pendingHandoff === undefined ? null : (
              <PendingHandoffAnnouncement {...props.pendingHandoff} />
            )}
          </span>
        )}
        {held || props.pendingHandoff === undefined ? null : (
          <div aria-hidden="true" className="composer-handoff">
            <TranscriptHandoff {...props.pendingHandoff} />
          </div>
        )}
        {held || props.queue === undefined ? null : (
          <div className="composer-pills" ref={markHolds}>
            {props.queue}
          </div>
        )}
        {isStart ? null : noticePill}
        {held ? null : (
          <div
            className="thread-composer__surface"
            ref={surfaceRef}
            {...(resting ? { onMouseDown: writeHere } : {})}
          >
            {dropActive ? <ComposerThreadDropCue /> : null}
            {message}
            {resting && rest !== undefined ? <ComposerRestMarks rest={rest} /> : null}
          </div>
        )}
        {held ? null : startLine}
        {isStart ? noticePill : null}
        {/* Keeps its place whether or not the thread is held, so the info
            panel is never remounted. Its "Review required" stands in the row
            while there is one. */}
        {followUp ? (
          <ThreadInfoTriggerSlot value={held ? null : stripNotes}>
            <div className="composer-info">{props.info}</div>
          </ThreadInfoTriggerSlot>
        ) : null}
      </div>
    </>
  );
  const Frame = props.ariaLabel === undefined ? "div" : "section";
  const frame = (
    <Frame
      {...(props.ariaLabel === undefined ? {} : { "aria-label": props.ariaLabel })}
      className={frameClassName}
      ref={(element: HTMLElement | null) => {
        frameRef.current = element;
      }}
      {...(dropKey === undefined ? {} : { "data-composer-thread-drop": dropKey })}
      {...(dropActive ? { "data-drop-target": "true" } : {})}
      {...(resting ? { "data-resting": "true" } : {})}
      onBlurCapture={(event) => onBlur(event.relatedTarget)}
      onFocusCapture={() => {
        if (dropKey !== undefined) focusComposerThreadDrop(dropKey);
        onFocus();
      }}
    >
      {held ? null : <ComposerSubagents />}
      {body}
    </Frame>
  );
  return (
    <ComposerNoticeSinkProvider set={publish}>
      <ComposerMenuActionProvider offered={!props.held}>
        <ComposerControlProvider value={controlRegistry}>
          <ComposerDictationContext.Provider value={setDictation}>
            <CardFootProvider value={cardFoot}>{frame}</CardFootProvider>
          </ComposerDictationContext.Provider>
        </ComposerControlProvider>
      </ComposerMenuActionProvider>
    </ComposerNoticeSinkProvider>
  );
}

/** A press anywhere on a resting box is a press on its prompt. */
function writeHere(event: MouseEvent<HTMLElement>) {
  if (event.button !== 0) return;
  const prompt = event.currentTarget.querySelector<HTMLElement>(".composer-input");
  if (prompt === null || (event.target instanceof Node && prompt.contains(event.target))) return;
  event.preventDefault();
  prompt.focus();
}

function ComposerThreadDropCue() {
  return (
    <div aria-hidden="true" className="composer-thread-drop-cue">
      <span>Attach as context</span>
    </div>
  );
}

/**
 * Send is the ink as a round fill with the page colour as its arrow, and it
 * rests at 20% while there is nothing to send. The stylesheet draws both from
 * the button's disabled state.
 */
function sendRefused(send: ThreadComposerSend, compactingNoteId: string | undefined): boolean {
  return (
    compactingNoteId !== undefined || send.disabled === true || send.disabledReason !== undefined
  );
}

/**
 * The field's trailing edge: the microphone, then Send, and Stop while a
 * response streams (in Send's place while there is nothing to send).
 */
function ComposerSendCell(props: {
  readonly actions: ThreadComposerActions;
  /** Set while the session compacts: send is held, and this note says why. */
  readonly compactingNoteId: string | undefined;
  readonly dictate: ReactNode;
  /** Set while one runs: Send waits until its words are in the prompt. */
  readonly dictation: ComposerDictation | undefined;
}) {
  const refused = sendRefused(props.actions.send, props.compactingNoteId);
  const { dictation } = props;
  // Held rather than disabled: it can still be pointed at and reached with the
  // keyboard, and says why it waits.
  const held =
    refused || dictation === undefined
      ? {}
      : {
          "aria-disabled": true,
          onClick: (event: MouseEvent) => {
            event.preventDefault();
            dictation.refuseSend();
          },
          title: dictationHoldsSend(dictation),
        };
  // The window's Stop chord reaches the turn this composer is stopping, through
  // the same handler as the button: the host's refusal applies unchanged.
  const stopping = props.actions.kind === "send-or-stop" && props.actions.sending;
  const stopAction = props.actions.kind === "send-or-stop" ? props.actions.stop : undefined;
  useComposerControl("stop", () => {
    if (!stopping || stopAction === undefined || stopAction.disabledReason !== undefined) {
      return false;
    }
    stopAction.onStop();
    return true;
  });
  // Send leaves while a turn runs and the prompt is empty, and Stop leaves when
  // the turn ends. A person who pressed either had the focus on it: the focus
  // goes back to the prompt, where the next message is typed, and not to the page.
  const cellRef = useRef<HTMLDivElement>(null);
  const heldFocus = useRef<"send" | "stop" | undefined>(undefined);
  const sendGone =
    props.actions.kind === "send-or-stop" &&
    props.actions.sending &&
    props.actions.send.empty === true;
  const stopGone = !(props.actions.kind === "send-or-stop" && props.actions.sending);
  useLayoutEffect(() => {
    const held = heldFocus.current;
    if (!(held === "send" ? sendGone : held === "stop" && stopGone)) return;
    heldFocus.current = undefined;
    cellRef.current
      ?.closest(".thread-composer__surface")
      ?.querySelector<HTMLElement>(".composer-input")
      ?.focus();
  }, [sendGone, stopGone]);
  const holdsFocus = (button: "send" | "stop") => ({
    onFocus: () => {
      heldFocus.current = button;
    },
    // A button that is disabled while its press is carried out loses the focus
    // to the page. The person has not gone anywhere.
    onBlur: (event: FocusEvent<HTMLButtonElement>) => {
      if (!event.currentTarget.disabled) heldFocus.current = undefined;
    },
  });
  if (props.actions.kind === "send") {
    const { send } = props.actions;
    return (
      <div className="composer-field__actions">
        {props.dictate}
        <OctantButton
          aria-describedby={props.compactingNoteId}
          aria-label={send.ariaLabel}
          disabled={refused}
          {...(send.onSend === undefined ? {} : { onClick: send.onSend })}
          size="icon"
          type={send.onSend === undefined ? "submit" : "button"}
          variant="default"
          {...held}
        >
          <ArrowUp aria-hidden="true" size={16} />
        </OctantButton>
      </div>
    );
  }
  const { sending, send, stop } = props.actions;
  // While a turn runs with nothing to send, Stop stands in Send's place in
  // Send's look: a filled stop beside a resting send read as two main
  // buttons. Once there is something to send, Send is back at the end and
  // Stop steps back to a quiet control beside it.
  const stopInPlace = sending && send.empty === true;
  return (
    <div className="composer-field__actions" ref={cellRef}>
      {props.dictate}
      {sending && stop.forceStop !== undefined ? (
        <OctantButton
          onClick={stop.forceStop.onForceStop}
          size="sm"
          title="Force-stop this response. Use it when Stop does not work."
          type="button"
          variant="secondary"
        >
          Force stop
        </OctantButton>
      ) : null}
      {sending ? (
        <OctantButton
          aria-label={stop.ariaLabel}
          disabled={stop.disabledReason !== undefined}
          {...holdsFocus("stop")}
          onClick={stop.onStop}
          size="icon"
          type="button"
          variant={stopInPlace ? "ink" : "ghost"}
        >
          <Stop aria-hidden="true" size={16} weight="fill" />
        </OctantButton>
      ) : null}
      {stopInPlace ? null : (
        <OctantButton
          aria-describedby={props.compactingNoteId}
          aria-label={send.ariaLabel}
          disabled={refused}
          {...holdsFocus("send")}
          {...(send.onSend === undefined ? {} : { onClick: send.onSend })}
          size="icon"
          type="button"
          variant="default"
          {...held}
        >
          <ArrowUp aria-hidden="true" size={16} />
        </OctantButton>
      )}
    </div>
  );
}
