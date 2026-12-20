import { SandboxRestrictionsNotice } from "../code/SandboxRestrictionsNotice";
import { ComposerFollowUpSuggestions } from "../followUps/FollowUpSuggestionChips";
import {
  ComposerNoticeSinkProvider,
  noticeRole,
  useComposerNotice,
  type ComposerNoticeItem,
  type ComposerProgress,
} from "./ComposerNotice";
import { ComposerNoticeCard, noticeCardId } from "./ComposerNoticeCard";
import { useFrozenBar } from "./frozenBarScope";
import { ComposerSubagents } from "./ComposerSubagents";
import { CardFootProvider, useCardFoot } from "./cardFoot";
import { ComposerOutsideContentMark, useReportOutsideContentBusy } from "./OutsideContentNotice";
import {
  Fragment,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  lazy,
  Suspense,
} from "react";
import { ArrowUp, Stop } from "../ui/icons";
import {
  useComposerCompacting,
  useComposerCompactionSend,
} from "../context/composerContextMeterScope";
import { returnCompactionNotice } from "../context/ReturnCompactionNotice";
import { useComposerReturnCompaction } from "../context/returnCompaction";
import type { PickerGroup } from "@octant/domain";
import { ComposerPlanUsage } from "../usage/ComposerPlanUsage";
import {
  PendingHandoffAnnouncement,
  TranscriptHandoff,
  type TranscriptHandoffEntry,
} from "../transcript/TranscriptHandoff";
import "./composer-plan-usage.css";
import { ComposerMenuActionProvider } from "./ComposerMenuActions";
import {
  ComposerControlProvider,
  useComposerControl,
  useComposerControlRegistry,
} from "./composerControlShortcuts";
import { sideWithRoom } from "../ui/base/popupSide";
import { OctantButton } from "../ui/base/OctantButton";
import { ComposerStashControls } from "./ComposerStashControls";
import type { ComposerStashBinding } from "./useComposerStash";
import {
  focusComposerThreadDrop,
  useActiveComposerThreadDropKey,
} from "../chat/composerThreadDrop";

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
 * What the row's trailing edge does. Most surfaces start or follow up with a
 * single send control pushed right by the flexible gap; Chat swaps the same
 * spot between send and stop while a response streams, in its own actions
 * cell (its bar lays cells out itself, so it carries no gap). Send stays
 * available throughout a running response so the surface can queue a follow-up.
 */
export type ThreadComposerActions =
  | {
      readonly kind: "send";
      readonly send: ThreadComposerSend;
    }
  | {
      readonly kind: "send-or-stop";
      readonly cellClassName: string;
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
  readonly ariaLabel?: string | undefined;
  /** Appended after `composer-row`; positions the row, never restyles it. */
  readonly className?: string | undefined;
  /** Chat announces its bar as a toolbar; other rows stay plain groups. */
  readonly toolbar?: boolean | undefined;
  /**
   * The attach control, at the leading edge of the card beside the prompt. It
   * is the one control besides send that acts on the message being written.
   */
  readonly attach?: ReactNode;
  /** Surface-specific controls: pickers, access policy, profile. */
  readonly leading?: ReactNode;
  /**
   * The model's name, at the row's trailing edge before the approval control
   * and the context ring.
   */
  readonly trailing?: ReactNode;
  /**
   * The approval mode as one icon-only control, between the model and the
   * context ring: the last two cells of the row are the same size as the
   * box's send control, so the ring stands under send.
   */
  readonly approval?: ReactNode;
  /**
   * The microphone, in the box just before send: it writes into the prompt,
   * so it stands with the two other controls that act on the message. In the
   * row under the box it read as a fact about the thread.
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
 * The one composer frame Chat, Work, and Code share. It owns the anatomy —
 * the `.composer` frame, and inside it the notice cards, the box (chips, then
 * attach, the block message label and send/stop on one line) and the
 * `.composer-row` of the surface's controls on the page under it — while every
 * capability (chips, typeaheads, pickers, notices) is passed in by the surface
 * and rendered only when given. State, wiring, and the message control itself stay with the
 * surface: the component takes over markup, not behavior.
 */
export interface ThreadComposerProps {
  readonly presentation?: "follow-up";
  /** A watching device has no controls that change the thread. */
  readonly readOnly?: boolean;
  /** Existing-thread checkout context, in the strip above the message surface. */
  readonly context?: ReactNode;
  /** The thread's info panel; its item in the + menu opens it. */
  readonly info?: ReactNode;
  /** Naming the frame promotes it to a `<section>` landmark (Chat). */
  readonly ariaLabel?: string | undefined;
  /** Appended after `composer`; positions the frame within the surface. */
  readonly className?: string | undefined;
  /**
   * Where a new thread will run (Project, branch, Environment, "Create
   * from…"), leading the row under a start screen's box, before the model and
   * the mode. A thread's own composer never takes it: its context is already
   * fixed.
   */
  readonly startContext?: ReactNode;
  /**
   * The provider a new thread will send to. Its remaining plan usage is one
   * quiet line above a start screen's box, at its right edge. A thread's own
   * composer never takes it: the Environment panel's Usage row says it.
   */
  readonly planUsage?: {
    readonly providerInstanceId: string | undefined;
  };
  readonly queue?: ReactNode;
  /**
   * The boundary the next message will cross (a new session on another
   * provider, or a branch's first): the transcript's own hairline, drawn at
   * the head of the frame so it stands at the foot of the conversation, where
   * the recorded boundary will be once the message is sent. As a notice card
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
   * a failure, a status, a hint. They are drawn as cards directly above the
   * box, most severe first, never inside it.
   */
  readonly notices?: ReadonlyArray<ComposerNoticeItem>;
  /**
   * The one passing message (sending, a response streaming, a provider
   * check): a quiet line above the notice group that takes no layout room,
   * never a card. The newest wins; the surface picks it.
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
  // surface stays where it is and draws only the strip's info while held, so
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
  const notice = useComposerNotice();
  // A control inside the box (the microphone) says its failure in the card
  // too, where it wraps, instead of beside itself where it was cut to fit.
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
  // Remaining plan usage renders as a calm centered pill strip below the
  // composer on start screens that pass `planUsage` directly.
  const startRow =
    props.startContext === undefined || props.planUsage === undefined ? null : (
      <div className="composer-start">
        <div className="composer-start__usage" data-slot="plan-usage">
          <ComposerPlanUsage providerInstanceId={props.planUsage.providerInstanceId} />
        </div>
      </div>
    );
  // One group of cards directly above the box, under the start row: what the
  // thread did or what sending refused, then the Project offer and the
  // outside-content mark.
  // The offer to compact before the next message, once the thread's prompt
  // cache has probably expired. Only a thread's own composer makes it.
  const returnNotice = followUp ? returnCompactionNotice(returnCompaction) : undefined;
  const all = [
    ...(props.notices ?? []),
    ...(returnNotice === undefined ? [] : [returnNotice]),
    ...published.values(),
  ];
  // A card is for something the person must read or act on, or a fact that
  // stays until they do. Only a state a surface marks as passing by itself
  // (and with text it can draw on one line) is the quiet line.
  const isLine = (card: ComposerNoticeItem) =>
    card.transient === true && card.action === undefined && typeof card.text === "string";
  const cards = all.filter((card) => !isLine(card));
  const noted = all.filter(isLine);
  // A session that compacts holds Send; that is progress, and it outranks the
  // surface's own passing message.
  const lastNote = noted.at(-1);
  const progress: ComposerProgress | undefined = compacting
    ? { text: "Compacting session" }
    : (props.progress ??
      (lastNote === undefined || typeof lastNote.text !== "string"
        ? undefined
        : {
            text: lastNote.text,
            ...(lastNote.label === undefined ? {} : { label: lastNote.label }),
          }));
  // The region says every passing note even when only the newest is drawn.
  // A card that stays is read where it stands and is not repeated here.
  const spoken = noted.filter(
    (card) => card !== lastNote || props.progress !== undefined || compacting,
  );
  const alertIds = cards
    .filter((card) => noticeRole(card) === "alert")
    .map((card) => noticeCardId(noticeIdPrefix, card));
  const alertIdsKey = alertIds.join(" ");
  // The prompt is described by the status region and by every refusal card
  // that is showing, so a pending refusal is heard again when it takes focus.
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
        ":scope > :is(.chat-composer__command-typeahead, .thread-mention__typeahead)",
      ) !== null;
    if (!open) {
      if ("typeaheadSide" in surface.dataset) delete surface.dataset["typeaheadSide"];
    } else if (surface.dataset["typeaheadSide"] === undefined) {
      surface.dataset["typeaheadSide"] = sideWithRoom("top", surface);
    }
  }, [hasTypeahead, props.typeahead]);
  const noticeCard = (
    <ComposerNoticeCard idPrefix={noticeIdPrefix} notices={cards}>
      <SandboxRestrictionsNotice />
      {notice}
    </ComposerNoticeCard>
  );
  const { held } = props;
  const isStart = props.startContext !== undefined;
  const [draftTools, setDraftTools] = useState<HTMLSpanElement | null>(null);
  const trailingClassName =
    props.row.actions.kind === "send-or-stop"
      ? `composer-actions ${props.row.actions.cellClassName}`
      : "composer-actions";
  const sendCell = (
    <ComposerSendCell
      actions={props.row.actions}
      compactingNoteId={sendHeld ? compactingNoteId : undefined}
      dictate={props.row.dictate}
      draftTools={
        props.stash !== undefined && (isStart || props.stash.newThreadDraft !== undefined) ? (
          <span className="composer-draft-tools" ref={setDraftTools} />
        ) : null
      }
    />
  );
  // Two-zone composer box: on start screens a hairline-divided top context
  // strip holds host/project/branch/worktree controls; below it the prompt
  // owns the full-width body and a balanced bottom toolbar anchors attach,
  // model, effort, and approvals on the left and status/send on the right.
  const message = (
    <>
      {isStart ? <div className="composer-top-context">{props.startContext}</div> : null}
      {props.chips}
      <div className="composer-field">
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
      </div>
      <div
        {...(props.row.ariaLabel === undefined ? {} : { "aria-label": props.row.ariaLabel })}
        className={
          props.row.className === undefined ? "composer-row" : `composer-row ${props.row.className}`
        }
        {...(isStart ? { "data-start": "true" } : {})}
        {...(props.row.toolbar === true ? { role: "toolbar" } : {})}
      >
        <div className="composer-row__leading">
          {props.stash === undefined ? null : (
            <ComposerStashControls
              binding={props.stash}
              surface={surfaceRef}
              draftTools={draftTools}
            />
          )}
          {props.row.attach !== undefined ? (
            <div className="composer-field__attach">{props.row.attach}</div>
          ) : props.startContext === undefined || props.stash !== undefined ? null : (
            // A start surface that cannot attach (Chat) keeps the button's cell,
            // so choosing a folder does not shift the controls sideways.
            <div
              aria-hidden="true"
              className="composer-field__attach composer-field__attach--held"
            />
          )}
          {props.row.leading}
          {props.row.trailing}
          {props.row.approval}
        </div>
        <div className={trailingClassName}>
          {isStart ? null : (
            <>
              <ComposerOutsideContentMark />
              <Suspense fallback={null}>
                <ComposerContextMeter />
              </Suspense>
            </>
          )}
          {sendCell}
        </div>
      </div>
      {props.typeahead}
    </>
  );
  // Every child keeps its place whether or not the thread is held: only what
  // is drawn in each place changes, so the info panel is never remounted.
  const under = (
    <div className="composer-under">
      {held || !followUp || props.context === undefined ? null : (
        <div className="thread-composer__context">{props.context}</div>
      )}
      {followUp ? props.info : null}
    </div>
  );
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
              {spoken.map((card) => (
                <Fragment key={card.key}> {card.text}</Fragment>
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
        {held ? null : props.queue}
        {held ? null : noticeCard}
        {held ? null : (
          <div className="thread-composer__surface" data-shape="box" ref={surfaceRef}>
            {dropActive ? <ComposerThreadDropCue /> : null}
            {message}
          </div>
        )}
        {under}
        {held ? null : startRow}
      </div>
    </>
  );
  const frame =
    props.ariaLabel === undefined ? (
      <div
        className={frameClassName}
        ref={(element) => {
          frameRef.current = element;
        }}
        {...(dropKey === undefined ? {} : { "data-composer-thread-drop": dropKey })}
        {...(dropActive ? { "data-drop-target": "true" } : {})}
        {...(dropKey === undefined
          ? {}
          : { onFocusCapture: () => focusComposerThreadDrop(dropKey) })}
      >
        {held ? null : <ComposerSubagents />}
        {body}
      </div>
    ) : (
      <section
        aria-label={props.ariaLabel}
        className={frameClassName}
        ref={frameRef}
        {...(dropKey === undefined ? {} : { "data-composer-thread-drop": dropKey })}
        {...(dropActive ? { "data-drop-target": "true" } : {})}
        {...(dropKey === undefined
          ? {}
          : { onFocusCapture: () => focusComposerThreadDrop(dropKey) })}
      >
        {held ? null : <ComposerSubagents />}
        {body}
      </section>
    );
  return (
    <ComposerNoticeSinkProvider set={publish}>
      <ComposerMenuActionProvider offered={!props.held && props.row.attach !== undefined}>
        <ComposerControlProvider value={controlRegistry}>
          <CardFootProvider value={cardFoot}>{frame}</CardFootProvider>
        </ComposerControlProvider>
      </ComposerMenuActionProvider>
    </ComposerNoticeSinkProvider>
  );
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
 * The box's trailing edge: the microphone, then Send, and Stop while a
 * response streams (in Send's place while there is nothing to send).
 */
function ComposerSendCell(props: {
  readonly actions: ThreadComposerActions;
  /** Set while the session compacts: send is held, and this note says why. */
  readonly compactingNoteId: string | undefined;
  readonly dictate: ReactNode;
  readonly draftTools?: ReactNode;
}) {
  const refused = sendRefused(props.actions.send, props.compactingNoteId);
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
  // Send leaves while a turn runs and the prompt is empty, and Stop takes its
  // place. A person who pressed Send had the focus on it: the focus goes back
  // to the prompt, where the next message is typed, and not to the page.
  const cellRef = useRef<HTMLDivElement>(null);
  const sendHeldFocus = useRef(false);
  const sendGone =
    props.actions.kind === "send-or-stop" &&
    props.actions.sending &&
    props.actions.send.empty === true;
  useLayoutEffect(() => {
    if (!sendGone || !sendHeldFocus.current) return;
    sendHeldFocus.current = false;
    cellRef.current
      ?.closest(".thread-composer__surface")
      ?.querySelector<HTMLElement>(".composer-input")
      ?.focus();
  }, [sendGone]);
  if (props.actions.kind === "send") {
    const { send } = props.actions;
    return (
      <div className="composer-field__actions">
        {props.dictate}
        {props.draftTools}
        <OctantButton
          aria-describedby={props.compactingNoteId}
          aria-label={send.ariaLabel}
          disabled={refused}
          {...(send.onSend === undefined ? {} : { onClick: send.onSend })}
          size="icon"
          type={send.onSend === undefined ? "submit" : "button"}
          variant="default"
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
          onClick={stop.onStop}
          size="icon"
          type="button"
          variant={stopInPlace ? "default" : "ghost"}
        >
          <Stop aria-hidden="true" size={16} weight="fill" />
        </OctantButton>
      ) : null}
      {stopInPlace ? null : (
        <OctantButton
          aria-describedby={props.compactingNoteId}
          aria-label={send.ariaLabel}
          disabled={refused}
          onBlur={() => {
            sendHeldFocus.current = false;
          }}
          {...(send.onSend === undefined ? {} : { onClick: send.onSend })}
          onFocus={() => {
            sendHeldFocus.current = true;
          }}
          size="icon"
          type="button"
          variant="default"
        >
          <ArrowUp aria-hidden="true" size={16} />
        </OctantButton>
      )}
    </div>
  );
}
