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
import { useReportOutsideContentBusy } from "./OutsideContentNotice";
import {
  Fragment,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  lazy,
  Suspense,
} from "react";
import { ArrowUp, Square } from "../ui/icons";
import { useComposerCompacting } from "../context/composerContextMeterScope";
import type { PickerGroup } from "@octant/domain";
import { ComposerPlanUsage } from "../usage/ComposerPlanUsage";
import {
  PendingHandoffAnnouncement,
  TranscriptHandoff,
  type TranscriptHandoffEntry,
} from "../transcript/TranscriptHandoff";
import "./composer-plan-usage.css";
import { ComposerMenuActionProvider } from "./ComposerMenuActions";
import { sideWithRoom } from "../ui/base/popupSide";
import { OctantButton } from "../ui/base/OctantButton";
import { ComposerStashControls } from "./ComposerStashControls";
import { hasComposerStashContent } from "./composerStashDraft";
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
/** One row with its 12px above and under is a 44px box; this leaves room for rounding. */
const COMPOSER_ONE_ROW_MAX_HEIGHT = 52;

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
  // The host refuses a turn while the session compacts, so send waits too, and
  // says why under the row.
  const compacting = useComposerCompacting();
  const compactingNoteId = useId();
  const regionFallbackId = useId();
  const regionId = props.statusId ?? regionFallbackId;
  const noticeIdPrefix = useId();
  const surfaceRef = useRef<HTMLDivElement>(null);
  const activeDropKey = useActiveComposerThreadDropKey();
  const dropKey = props.threadDropKey;
  const dropActive = dropKey !== undefined && activeDropKey === dropKey;
  const baseClassName = props.className === undefined ? "composer" : `composer ${props.className}`;
  const followUp = props.presentation === "follow-up";
  useReportOutsideContentBusy(props.threadBusy === true);
  const frameClassName = `${baseClassName} composer--carded${followUp ? " composer--follow-up" : ""}`;
  // How much of the plan is left is one quiet line above a start screen's
  // box, at its right edge. It is a fact about the provider, not a control,
  // so it stays out of the row of controls under the box.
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
  const all = [...(props.notices ?? []), ...published.values()];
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
    const added = [regionId, ...alertIds].filter((id) => !own.includes(id));
    const nextValue = [...own, ...added].join(" ");
    const nextManaged = added.join(" ");
    if (prompt.getAttribute("aria-describedby") !== nextValue) {
      prompt.setAttribute("aria-describedby", nextValue);
    }
    if (prompt.dataset["composerDescribed"] !== nextManaged) {
      prompt.dataset["composerDescribed"] = nextManaged;
    }
  }, [regionId, alertIdsKey]);
  // The box holds one row until it grows (a longer message, chips above the
  // prompt). Then the prompt takes the full width on top and the
  // controls stand in a row along the bottom; the corner stays the same. The
  // prompt's own height decides, not the box's: the grown layout is wider for
  // the text and taller for the row, so reading the box would flip the shape
  // back and forth. A grown box returns to one row only once the prompt is
  // empty. The stylesheet reads data-shape ("pill" is the one-row layout).
  const applyComposerShape = () => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    const prompt = surface.querySelector<HTMLElement>(".composer-input");
    const field = surface.querySelector<HTMLElement>(".composer-field");
    const empty = prompt !== null && "value" in prompt && prompt.value === "";
    const wasBox = surface.dataset["shape"] === "box";
    // Already expanded into box shape with non-empty text: cannot shrink back to
    // pill, so avoid reading `prompt.offsetHeight` (forced synchronous layout) on every keystroke.
    if (wasBox && !empty) return;
    let prev = field?.previousElementSibling ?? null;
    while (prev !== null && prev.classList.contains("composer-thread-drop-cue")) {
      prev = prev.previousElementSibling;
    }
    const crowded = prev !== null;
    const nextShape =
      crowded || (prompt !== null && prompt.offsetHeight > COMPOSER_ONE_ROW_MAX_HEIGHT)
        ? "box"
        : "pill";
    if (surface.dataset["shape"] !== nextShape) {
      surface.dataset["shape"] = nextShape;
    }
  };
  const hasChips = props.chips !== undefined && props.chips !== null && props.chips !== false;
  useLayoutEffect(applyComposerShape, [hasChips, props.held]);
  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (surface === null) return;
    applyComposerShape();
    surface.addEventListener("input", applyComposerShape);
    if (typeof ResizeObserver === "undefined") {
      return () => surface.removeEventListener("input", applyComposerShape);
    }
    const observer = new ResizeObserver(applyComposerShape);
    observer.observe(surface);
    const prompt = surface.querySelector<HTMLElement>(".composer-input");
    if (prompt !== null) observer.observe(prompt);
    return () => {
      surface.removeEventListener("input", applyComposerShape);
      observer.disconnect();
    };
  }, [props.held]);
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
  // The box holds what acts on the message being written and nothing else:
  // attach, the prompt, the microphone and send. With the model, the access
  // level and the context ring in a toolbar inside it, it was a third taller
  // than its prompt and read as a form; those describe the thread, so they
  // stand on the page under the box with the thread's other facts. What the
  // thread still holds (its waiting line, a saved session, the messages the
  // host accepted) stands on the page above the box for the same reason:
  // inside it, three queued messages and their controls made the box a panel
  // five rows tall with the prompt as its last line (maintainer request,
  // 2026-11-30).
  const message = (
    <>
      {props.chips}
      <div className="composer-field">
        {props.stash === undefined ? null : (
          <ComposerStashControls binding={props.stash} surface={surfaceRef} />
        )}
        {props.row.attach !== undefined ? (
          <div className="composer-field__attach">{props.row.attach}</div>
        ) : props.startContext === undefined || props.stash !== undefined ? null : (
          // A start surface that cannot attach (Chat) keeps the button's cell,
          // so choosing a folder does not shift the prompt sideways.
          <div aria-hidden="true" className="composer-field__attach composer-field__attach--held" />
        )}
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
        <ComposerSendCell
          actions={props.row.actions}
          compactingNoteId={compacting ? compactingNoteId : undefined}
          dictate={props.row.dictate}
          saveDraft={
            props.stash?.newThreadDraft === undefined ? undefined : (
              // New thread's Save draft, by Send: it keeps this draft in the
              // sidebar's Drafts and leaves the composer as the next one.
              <OctantButton
                className="composer-field__save-draft"
                disabled={
                  !hasComposerStashContent(props.stash.draft) ||
                  props.stash.unavailable !== undefined
                }
                onClick={() => props.stash?.newThreadDraft?.save.current?.()}
                size="sm"
                type="button"
                variant="ghost"
              >
                Save draft
              </OctantButton>
            )
          }
        />
      </div>
      {props.typeahead}
    </>
  );
  // Every child keeps its place whether or not the thread is held: only what
  // is drawn in each place changes, so the info panel is never remounted.
  const { held } = props;
  const trailingClassName =
    props.row.actions.kind === "send-or-stop"
      ? `composer-actions ${props.row.actions.cellClassName}`
      : "composer-actions";
  // One row under the box, on the box's own columns: at the trailing end the
  // model's name, the approval control (with the outside-content mark's icon
  // before it, while that applies) and the context ring, the last two in cells
  // as wide as send so the ring stands under it. Where the thread runs (Project,
  // branch, folder, pull requests) and its plan usage are in the Environment
  // panel, and its info and plan proposal are items of the + menu. Only the
  // surface's controls are inside `.composer-row`: the row restyles every
  // control in it to one quiet treatment, which the info panel's fields and
  // a server thread's Git actions must not take.
  //
  // On a start screen the same row also says where the new thread runs: the
  // Project, its branch and "Create from…" lead it, the model and the mode end
  // it. Above the box those chips and the model below it were two loose rows
  // around one prompt (maintainer request, 2026-11-29).
  const under = (
    <div
      className="composer-under"
      {...(props.startContext === undefined || held ? {} : { "data-start": "true" })}
    >
      {held || followUp ? null : props.startContext}
      {held || !followUp || props.context === undefined ? null : (
        <div className="thread-composer__context">{props.context}</div>
      )}
      {followUp ? props.info : null}
      {held ? null : (
        <div
          {...(props.row.ariaLabel === undefined ? {} : { "aria-label": props.row.ariaLabel })}
          className={
            props.row.className === undefined
              ? "composer-row"
              : `composer-row ${props.row.className}`
          }
          {...(props.row.toolbar === true ? { role: "toolbar" } : {})}
        >
          {props.row.leading}
          <div className={trailingClassName}>
            {props.row.trailing}
            {props.row.approval}
            <Suspense fallback={null}>
              <ComposerContextMeter />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  );
  // Suggested tasks stand above the composer, as the last thing in the
  // thread; inside the surface they made the box read as one tall composer.
  // The stats line stands under the composer, where a person reads the last
  // turn's figures after sending.
  //
  // The frame groups the start row, the box and the line under it, and
  // draws nothing: the box is the one raised thing and the rows are quiet
  // lines on the page. A held thread has no box; the frame stays in the tree
  // so the info panel in the line is never remounted.
  const body = (
    <>
      {held ? null : <ComposerFollowUpSuggestions />}
      <div className={held ? "composer-frame composer-frame--held" : "composer-frame"}>
        {held ? null : startRow}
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
              {props.pendingHandoff === undefined ? null : (
                <>
                  <PendingHandoffAnnouncement {...props.pendingHandoff} />{" "}
                </>
              )}
              {props.description}
              {spoken.map((card) => (
                <Fragment key={card.key}> {card.text}</Fragment>
              ))}
            </span>
          </div>
        )}
        {held || props.pendingHandoff === undefined ? null : (
          <div aria-hidden="true" className="composer-handoff">
            <TranscriptHandoff {...props.pendingHandoff} />
          </div>
        )}
        {held ? null : props.queue}
        {held ? null : noticeCard}
        {held ? null : (
          <div className="thread-composer__surface" ref={surfaceRef}>
            {dropActive ? <ComposerThreadDropCue /> : null}
            {message}
          </div>
        )}
        {under}
      </div>
    </>
  );
  const frame =
    props.ariaLabel === undefined ? (
      <div
        className={frameClassName}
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
        {frame}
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
 * response streams.
 */
function ComposerSendCell(props: {
  readonly actions: ThreadComposerActions;
  /** Set while the session compacts: send is held, and this note says why. */
  readonly compactingNoteId: string | undefined;
  readonly dictate: ReactNode;
  readonly saveDraft?: ReactNode;
}) {
  const refused = sendRefused(props.actions.send, props.compactingNoteId);
  if (props.actions.kind === "send") {
    const { send } = props.actions;
    return (
      <div className="composer-field__actions">
        {props.dictate}
        {props.saveDraft}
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
  return (
    <div className="composer-field__actions">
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
          variant="secondary"
        >
          <Square aria-hidden="true" fill="currentColor" size={12} />
        </OctantButton>
      ) : null}
      <OctantButton
        aria-describedby={props.compactingNoteId}
        aria-label={send.ariaLabel}
        disabled={refused}
        {...(send.onSend === undefined ? {} : { onClick: send.onSend })}
        size="icon"
        type="button"
        variant="default"
      >
        <ArrowUp aria-hidden="true" size={16} />
      </OctantButton>
    </div>
  );
}
