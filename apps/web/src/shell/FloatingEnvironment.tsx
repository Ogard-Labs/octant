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
import { ChevronLeft, EnvironmentCard, Pin, PinOff, X } from "../ui/icons";
import {
  ENVIRONMENT_DISMISS_EVENT,
  escapeStaysInForm,
  PANE_TOOL_OPENED_EVENT,
  useEnvironmentCardHost,
} from "./environmentCardHost";
import { holdEnvironmentPictureSlot } from "./environmentPictureSlot";
import { IconButton } from "./IconButton";
import { PaneDockToolsContext } from "./PaneDockTools";
import { environmentWidths } from "./rightUtilityDockModel";
import { useBehindSettings } from "./SettingsStage";
import { useComposerClearance } from "./useComposerClearance";
import { useSidebarDrawerViewport } from "./useShellPresentation";

/** Where this device remembers that Environment is pinned to the thread. */
const ENVIRONMENT_PINNED_STORAGE_KEY = "octant:environment-pinned";

/** Unpinned beside the thread, the card stands this far inside its track's
 * trailing edge (dock.css): the inset comes out of the card, so the thread
 * keeps the width the placement rules measured for it. */
const UNPINNED_CARD_INSET = 8;

const paneOf = (card: HTMLElement): Element | null => card.closest(".workspace-pane");

/** The surfaces that show a thread itself, which the Back row calls "thread". */
const THREAD_SURFACE_KINDS: ReadonlySet<string> = new Set([
  "chat-thread",
  "work-thread",
  "code-overview",
]);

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

function readEnvironmentPinned(): boolean {
  try {
    return globalThis.localStorage?.getItem(ENVIRONMENT_PINNED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeEnvironmentPinned(pinned: boolean): void {
  try {
    globalThis.localStorage?.setItem(ENVIRONMENT_PINNED_STORAGE_KEY, pinned ? "true" : "false");
  } catch {
    // Storage may be unavailable in restricted sandboxes.
  }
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
 * Environment's card. Beside the thread it is only as tall as what it holds
 * and draws no title bar: its own rows say what it is, and Pin and Close end
 * its last row, where the panel's Add menu stands. Pinned as a column, over
 * the thread and in the side panel it keeps the header every such panel has.
 * Either way Pin and Close stay mounted outside the scroll area while the
 * thread's details arrive or change, so they keep the keyboard and stay within
 * reach on a short pane.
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
  const [pinned, setPinned] = useState<boolean>(readEnvironmentPinned);
  const canPin = host?.classList.contains("workspace-pane__environment") === true;
  const pinnedHere = pinned && canPin;
  const { inspector, minimum } = environmentWidths(useTypographyProjection("ui").fontSize);
  const fits = usePaneFits(host, minimum);
  const panels = useContext(PaneDockToolsContext);
  const maximized = panels?.sidePanelMaximized === true;
  // An empty panel already on screen is free space. A panel explicitly
  // opened during inspection is a request for the tool picker.
  const [openedBesidePicker] = useState(props.tools === "empty");
  const useTools =
    !maximized &&
    props.tools !== undefined &&
    (host?.classList.contains("workspace-layer") ||
      (canPin && ((props.tools === "empty" && openedBesidePicker) || !fits)));
  const placement = useTools ? "tools" : fits ? "column" : "thread";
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
  const phone = useSidebarDrawerViewport();
  const cardRef = useRef<HTMLElement | null>(null);
  const clearance = useComposerClearance(cardRef, sheet, paneOf);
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
  const pinButton = useRef<HTMLButtonElement>(null);
  const pressedPin = useRef(false);
  const previousPlacement = useRef(placement);
  const previousFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const current = document.activeElement;
    previousFocus.current =
      current instanceof HTMLElement && current !== document.body ? current : null;
  }, [host]);
  useLayoutEffect(() => {
    // Only the view that takes the thread's place has a Back row. Elsewhere
    // Close takes focus.
    if (!maximized && placement !== "column")
      (back.current ?? closeButton.current)?.focus({ preventScroll: true });
    // A resize can remove Back while it holds focus. Keep Escape available.
    if (
      !maximized &&
      placement === "column" &&
      previousPlacement.current !== placement &&
      document.activeElement === document.body
    )
      closeButton.current?.focus({ preventScroll: true });
    previousPlacement.current = placement;
  }, [placement, maximized, host]);
  // Pinning moves Pin between the card's foot and its header; the press keeps
  // the keyboard on it.
  useLayoutEffect(() => {
    if (!pressedPin.current) return;
    pressedPin.current = false;
    pinButton.current?.focus({ preventScroll: true });
  }, [pinnedHere]);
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
    if (placement !== "thread") return;
    window.addEventListener(PANE_TOOL_OPENED_EVENT, onClose);
    return () => window.removeEventListener(PANE_TOOL_OPENED_EVENT, onClose);
  }, [placement, onClose]);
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

  const floating = placement === "column" && !pinnedHere;
  const pinLabel = pinnedHere ? "Unpin Environment" : "Pin Environment to thread";
  const controls = (
    <>
      {canPin ? (
        <OctantTooltip label={pinLabel}>
          <IconButton
            aria-pressed={pinnedHere}
            className="floating-environment__control text-muted-foreground"
            icon={pinnedHere ? PinOff : Pin}
            label={pinLabel}
            ref={pinButton}
            onClick={() => {
              pressedPin.current = true;
              setPinned((current) => {
                const next = !current;
                writeEnvironmentPinned(next);
                return next;
              });
            }}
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
    </>
  );
  const note =
    props.note === undefined ? null : <p className="floating-environment__note">{props.note}</p>;
  const element = (
    <section
      aria-label="Environment"
      className="floating-environment"
      data-pinned={pinnedHere ? "true" : undefined}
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
        sheet
          ? ({ "--octant-side-sheet-clearance": `${clearance}px` } as CSSProperties)
          : {
              width:
                placement === "column"
                  ? pinnedHere
                    ? inspector
                    : inspector - UNPINNED_CARD_INSET
                  : "100%",
            }
      }
    >
      {floating ? (
        <h2 className="visually-hidden">Environment</h2>
      ) : (
        <header className="floating-environment__controls">
          <h2 className="floating-environment__title">
            <EnvironmentCard aria-hidden="true" size={16} />
            Environment
          </h2>
          {controls}
        </header>
      )}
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
        {floating ? null : note}
      </div>
      {!floating ? null : (
        <footer className="floating-environment__foot">
          {/* ThreadEnvironmentPanel draws its Add menu here. */}
          <div data-octant-environment-foot />
          {note}
          {controls}
        </footer>
      )}
      {/* Pinned as the pane's column, the card is where the thread's Browser
          picture-in-picture cards dock, under the sections and always in view. */}
      {pinnedHere && placement === "column" ? (
        <div className="floating-environment__pictures" ref={holdEnvironmentPictureSlot} />
      ) : null}
    </section>
  );
  return host === null || useTools ? element : createPortal(element, host);
}
