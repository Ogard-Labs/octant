import {
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  setNativeSurfaceEnvironmentCard,
  signalNativeSurfaceLayoutChange,
} from "../browser/useNativeBrowserSurface";
import { useTypographyProjection } from "../theme/TypographyProvider";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { markHolds } from "../ui/holds";
import { ChevronLeft, Pin, X } from "../ui/icons";
import {
  ENVIRONMENT_DISMISS_EVENT,
  escapeStaysInForm,
  PANE_TOOL_OPENED_EVENT,
  PANEL_TOOL_OPENED_EVENT,
  useEnvironmentCardHost,
} from "./environmentCardHost";
import { useEnvironmentPinned, writeEnvironmentPinned } from "./environmentPinned";
import { holdEnvironmentPictureSlot } from "./environmentPictureSlot";
import { IconButton } from "./IconButton";
import { PaneDockToolsContext } from "./PaneDockTools";
import { holdPanelToggleSlot } from "./panelToggleSlot";
import { ENVIRONMENT_CARD_INSET, environmentWidths } from "./rightUtilityDockModel";
import { useBehindSettings } from "./SettingsStage";
import { useComposerClearance } from "./useComposerClearance";
import { useSidebarDrawerViewport } from "./useShellPresentation";

/** The least room between the conversation and a card in the margin beside it. */
const MARGIN_CARD_GAP = 24;

/** What the thread's live cards keep between them and the card beside them. */
const LIVE_CARD_GAP = 8;

/** What stands at a thread's foot, as wide as the conversation over it. */
const CONVERSATION_FOOT = ".thread-composer, .composer-notices--alone";

const paneOf = (card: HTMLElement): Element | null => card.closest(".workspace-pane");

/** The surfaces that show a thread itself, which the Back row calls "thread". */
const THREAD_SURFACE_KINDS: ReadonlySet<string> = new Set(["thread"]);

/**
 * What the Back row returns to when the card takes the stage: the thread, or
 * the page the active pane shows (Git, a pull request). Narrowing the window
 * over the Git page once offered "Back to thread" and led back to Git.
 */
function returnName(host: HTMLElement | null): string {
  const pane =
    host?.closest(".workspace-pane") ??
    host?.querySelector('.workspace-pane[data-active="true"]') ??
    null;
  const kind = pane?.getAttribute("data-surface-kind");
  const title = pane?.getAttribute("data-pane-title");
  return kind === null ||
    kind === undefined ||
    THREAD_SURFACE_KINDS.has(kind) ||
    title === null ||
    title === undefined ||
    title.trim() === ""
    ? "thread"
    : title;
}

/** A split can be much narrower than the window. Observe the whole pane,
 * whose width does not change when the inspector takes a column inside it. */
function usePaneFits(host: HTMLElement | null, minimum: number) {
  const pane = host?.closest(".workspace-pane, .workspace-layer");
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    if (!pane) return;
    const measure = () => {
      const width = pane.getBoundingClientRect().width;
      // A pane out of sight says nothing: what fitted before still does.
      if (width > 0) setFits(width >= minimum);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [pane, minimum]);
  return fits;
}

/**
 * Whether the empty margin beside a centred conversation holds the card. It is
 * read from the conversation's width, which is the same with and without a
 * column beside it wherever the margin is this wide, so the answer never turns
 * on the place the card has. A pane with another page in the thread's place
 * shows no conversation, and has no margin to lend.
 */
function useMarginHolds(host: HTMLElement | null, room: number, active: boolean) {
  const pane = active ? (host?.closest(".workspace-pane") ?? null) : null;
  const [holds, setHolds] = useState(false);
  useLayoutEffect(() => {
    if (pane === null) {
      setHolds(false);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const width = pane.getBoundingClientRect().width;
      if (width === 0) return;
      const conversation = Math.max(
        0,
        ...Array.from(
          pane.querySelectorAll(CONVERSATION_FOOT),
          (foot) => foot.getBoundingClientRect().width,
        ),
      );
      setHolds(conversation > 0 && (width - conversation) / 2 >= room);
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    measure();
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(schedule);
    resize?.observe(pane);
    // The conversation can arrive after the card, and another page can take its place.
    const mutations =
      typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule);
    mutations?.observe(pane, { childList: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutations?.disconnect();
    };
  }, [pane, room]);
  return holds;
}

/**
 * How Environment stands to the side panel: apart from it, in its empty column
 * while the thread's pane has room of its own ("lent"), or in place of the
 * tools because the pane has none ("covering").
 */
export type EnvironmentStand = "apart" | "lent" | "covering";

export interface FloatingEnvironmentProps {
  /** What the card holds: Environment's panel. */
  readonly children: ReactNode;
  /** One quiet line at the card's foot, such as a draft's that nothing has started. */
  readonly note?: string | undefined;
  /** An open side column can lend its space without closing any tool. */
  readonly tools?: "empty" | "busy" | undefined;
  /** Tells the panel when Environment takes its column, and when it leaves it. */
  readonly onStand?: (stand: EnvironmentStand) => void;
  /** Closes Environment: its Close button, and Escape while focus is inside the card. */
  readonly onClose: () => void;
}

/**
 * Environment, under a head that names it and holds Pin and Close wherever it
 * stands. Unpinned it is a card under the thread's header, only as tall as what
 * it holds, so the header's buttons stay where they were pressed. It floats in
 * the margin beside the conversation where that holds it, so opening it moves
 * nothing, and has a track of its own where it does not. While the side panel
 * holds a tool it floats over the thread, which keeps its width. Pinned it is a
 * column of the pane, from the window's top row to its foot.
 * Pin and Close stay mounted outside the scroll area while the thread's
 * details arrive or change, so they keep the keyboard and stay within reach on
 * a short pane.
 */
export function FloatingEnvironment(props: FloatingEnvironmentProps) {
  const covered = useBehindSettings();
  const place = useEnvironmentCardHost();
  // Home still uses the shell's floating slot for its gallery. An inspector
  // without a pane of its own belongs in the stage grid instead.
  const host = place?.classList.contains("shell-frame__environment")
    ? (place.closest(".shell-frame")?.querySelector<HTMLElement>(":scope > .workspace-layer") ??
      place)
    : place;
  const [card, setCard] = useState<HTMLElement | null>(null);
  const pinned = useEnvironmentPinned();
  const canPin = host?.classList.contains("workspace-pane__environment") === true;
  const pinnedHere = pinned && canPin;
  const widths = environmentWidths(useTypographyProjection("ui").fontSize);
  const fits = usePaneFits(host, widths.minimum);
  const panels = useContext(PaneDockToolsContext);
  const maximized = panels?.sidePanelMaximized === true;
  // An empty panel already on screen is free space. A panel explicitly
  // opened during inspection is a request for the tool picker.
  const [openedBesidePicker] = useState(props.tools === "empty");
  const lendsPicker = props.tools === "empty" && openedBesidePicker;
  const useTools =
    !maximized &&
    props.tools !== undefined &&
    (host?.classList.contains("workspace-layer") || (canPin && lendsPicker));
  // Beside a tool a column of its own would narrow the thread a second time,
  // so the card floats over it there. A pin asks for the column by name.
  const floats =
    canPin && !maximized && props.tools !== undefined && !lendsPicker && !(pinned && fits);
  const margin = useMarginHolds(
    host,
    widths.card + ENVIRONMENT_CARD_INSET + MARGIN_CARD_GAP,
    canPin && !pinnedHere && !useTools && !floats && fits,
  );
  const placement = useTools
    ? "tools"
    : floats
      ? "over"
      : margin
        ? "margin"
        : fits
          ? "column"
          : "thread";
  const stand: EnvironmentStand = !useTools ? "apart" : canPin && fits ? "lent" : "covering";
  const { onStand } = props;
  useLayoutEffect(() => {
    onStand?.(stand);
    return () => onStand?.("apart");
  }, [stand, onStand]);
  // Where the thread cannot spare a column, Environment is the narrow side
  // panel's sheet: docked to the pane's right edge, ending above the composer
  // and above a card that asks over it, so an open ask can still be answered.
  const sheet =
    placement === "thread" && host?.classList.contains("workspace-pane__environment") === true;
  // The thread's live cards float in the corner this card takes: the pane says
  // how much of it is taken, and they stand beside it (styles.css).
  const overThread = floats || placement === "margin";
  useLayoutEffect(() => {
    const pane = overThread ? host?.closest<HTMLElement>(".workspace-pane") : null;
    if (!pane) return;
    pane.style.setProperty(
      "--octant-environment-over-width",
      `${String(widths.card + LIVE_CARD_GAP)}px`,
    );
    return () => {
      pane.style.removeProperty("--octant-environment-over-width");
    };
  }, [overThread, host, widths.card]);
  const phone = useSidebarDrawerViewport();
  const cardRef = useRef<HTMLElement | null>(null);
  const clearance = useComposerClearance(cardRef, sheet || floats, paneOf);
  const back = useRef<HTMLButtonElement>(null);
  const [returnsTo, setReturnsTo] = useState("thread");
  useLayoutEffect(() => {
    if (placement !== "thread" || host === null) {
      setReturnsTo("thread");
      return;
    }
    const read = () => setReturnsTo(returnName(host));
    read();
    if (typeof MutationObserver === "undefined") return;
    // The pane can show another page while the card holds its place: the row
    // then names that page, not the one the card opened over.
    const observer = new MutationObserver(read);
    observer.observe(host.closest(".workspace-pane") ?? host, {
      attributes: true,
      attributeFilter: ["data-active", "data-pane-title", "data-surface-kind"],
      subtree: true,
    });
    return () => observer.disconnect();
  }, [host, placement]);
  const closeButton = useRef<HTMLButtonElement>(null);
  const previousPlacement = useRef(placement);
  const previousFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const current = document.activeElement;
    previousFocus.current =
      current instanceof HTMLElement && current !== document.body ? current : null;
  }, [host]);
  useLayoutEffect(() => {
    // Only the view that takes the thread's place has a Back row. Elsewhere
    // Close takes focus. Beside the thread, and floating over it, the card
    // leaves focus where the person has it.
    const beside = placement === "column" || placement === "margin" || placement === "over";
    if (!maximized && !beside)
      (back.current ?? closeButton.current)?.focus({ preventScroll: true });
    // A resize can remove Back while it holds focus. Keep Escape available.
    if (
      !maximized &&
      beside &&
      previousPlacement.current !== placement &&
      document.activeElement === document.body
    )
      closeButton.current?.focus({ preventScroll: true });
    previousPlacement.current = placement;
  }, [placement, maximized, host]);
  function close() {
    const target = previousFocus.current;
    props.onClose();
    // Let the thread (or the tool) become focusable again before restoring
    // the exact control that had focus, including a draft opened by shortcut.
    queueMicrotask(() => {
      if (target?.isConnected) target.focus({ preventScroll: true });
    });
  }
  const dismiss = useEffectEvent(close);
  useEffect(() => {
    if (card === null) return;
    const onDismiss = () => dismiss();
    card.addEventListener(ENVIRONMENT_DISMISS_EVENT, onDismiss);
    return () => card.removeEventListener(ENVIRONMENT_DISMISS_EVENT, onDismiss);
  }, [card]);
  const onClose = props.onClose;
  useEffect(() => {
    if (placement !== "thread" && placement !== "over") return;
    window.addEventListener(PANE_TOOL_OPENED_EVENT, onClose);
    return () => window.removeEventListener(PANE_TOOL_OPENED_EVENT, onClose);
  }, [placement, onClose]);
  useEffect(() => {
    if (stand !== "covering") return;
    window.addEventListener(PANEL_TOOL_OPENED_EVENT, onClose);
    return () => window.removeEventListener(PANEL_TOOL_OPENED_EVENT, onClose);
  }, [stand, onClose]);
  const pending = panels?.pendingCount ?? (host?.dataset.waiting === "true" ? 1 : 0);
  useEffect(() => {
    if (card === null) return;
    if ((pinnedHere && placement === "column") || maximized) {
      setNativeSurfaceEnvironmentCard(undefined);
      signalNativeSurfaceLayoutChange();
      return () => {
        signalNativeSurfaceLayoutChange();
      };
    }
    setNativeSurfaceEnvironmentCard(card);
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(() => signalNativeSurfaceLayoutChange());
    observer?.observe(card);
    return () => {
      observer?.disconnect();
      setNativeSurfaceEnvironmentCard(undefined);
    };
  }, [card, host, pinnedHere, placement, maximized]);

  // A card has the floating material and ends on a row of its own: what the
  // thread can be given.
  const standsAsCard = overThread || (placement === "column" && !pinnedHere);
  const pinLabel = pinnedHere ? "Unpin Environment" : "Pin Environment to thread";
  const note =
    props.note === undefined ? null : <p className="floating-environment__note">{props.note}</p>;
  // Beside the thread, the foot of Environment's column is where the thread's
  // Browser picture-in-picture cards dock, always in view: inside the pinned
  // column, under its sections, and under the unpinned card at its width.
  const pictures =
    canPin && (placement === "column" || placement === "margin") ? (
      <div
        className="floating-environment__pictures"
        ref={holdEnvironmentPictureSlot}
        style={pinnedHere ? undefined : { width: widths.card }}
      />
    ) : null;
  const element = (
    <section
      aria-label="Environment"
      className={
        standsAsCard ? "floating-environment floating-environment--card" : "floating-environment"
      }
      data-pinned={pinnedHere && !floats ? "true" : undefined}
      data-placement={placement}
      hidden={covered || undefined}
      ref={(node) => {
        cardRef.current = node;
        setCard(node);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        // A menu or a dialog opened from the card is portalled out of it but
        // still bubbles through React: its Escape is its own to handle.
        if (!(event.target instanceof Element)) return;
        if (!event.currentTarget.contains(event.target) || escapeStaysInForm(event.target)) return;
        event.preventDefault();
        // Restoring a sheet can reinstall its document listener during this keydown.
        event.stopPropagation();
        close();
      }}
      style={
        {
          ...(sheet || floats ? { "--octant-side-sheet-clearance": `${clearance}px` } : {}),
          // The sheet takes its width from its own rules.
          ...(sheet
            ? {}
            : {
                width: standsAsCard ? widths.card : placement === "column" ? widths.column : "100%",
              }),
        } as CSSProperties
      }
    >
      <header className="floating-environment__controls">
        <h2 className="floating-environment__title">Environment</h2>
        {canPin ? (
          <OctantTooltip label={pinLabel}>
            <IconButton
              aria-pressed={pinnedHere}
              className="floating-environment__control text-muted-foreground"
              icon={Pin}
              label={pinLabel}
              onClick={() => writeEnvironmentPinned(!pinned)}
              title=""
            />
          </OctantTooltip>
        ) : null}
        {sheet && phone ? null : (
          <IconButton
            className="floating-environment__control text-muted-foreground"
            icon={X}
            label="Close Environment"
            ref={closeButton}
            onClick={close}
          />
        )}
        {/* The header draws the panel toggles here while the side panel is hidden. */}
        {pinnedHere && placement === "column" ? (
          <span className="floating-environment__toggles" ref={holdPanelToggleSlot} />
        ) : null}
      </header>
      {/* The sheet leaves the thread in view beside it, except on a phone,
          where it is as wide as the window and Back stands in for the header's
          Close. The side panel keeps its tabs over Environment. There the
          header's Close is the way back, and a Back row would be a second one. */}
      {placement !== "thread" || (sheet && !phone) ? null : (
        <div className="floating-environment__return">
          <OctantButton onClick={close} ref={back} size="sm" variant="ghost">
            <ChevronLeft aria-hidden="true" size={16} />
            Back to {returnsTo}
          </OctantButton>
          <span role="status">{pending > 0 ? `${String(pending)} pending` : null}</span>
        </div>
      )}
      <div className="floating-environment__body">
        {props.children}
        {standsAsCard ? null : note}
      </div>
      {!standsAsCard ? null : (
        <footer className="floating-environment__foot">
          {/* ThreadEnvironmentPanel draws its Add menu here. */}
          <div data-octant-environment-foot ref={markHolds} />
          {note}
        </footer>
      )}
      {pinnedHere ? pictures : null}
    </section>
  );
  if (host === null || useTools) return element;
  return createPortal(
    <>
      {element}
      {pinnedHere ? null : pictures}
    </>,
    host,
  );
}
