import { Hash } from "../ui/icons";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { ThreadInfoTriggerSlotContext } from "./threadInfoSlot";
import { ThreadStatsBlock } from "../threadStats/ThreadStats";
import { ThreadNotesRows } from "../threadNotes/ThreadNotes";
import { ThreadInfoSubagents } from "../agents/ThreadInfoSubagents";

interface ThreadInfoPanel {
  /** Opens the panel, for a control elsewhere that leads to one of its rows. */
  readonly open: () => void;
  /** Marks the panel's button while a row needs the person. */
  readonly flag: (key: string, needsPerson: boolean) => void;
}

/** Popups a row opens. They are drawn outside the panel but belong to it. */
const ROW_POPUP = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

const ThreadInfoContext = createContext<ThreadInfoPanel | undefined>(undefined);

/** The thread's info panel, or undefined where a row renders outside one. */
export function useThreadInfoPanel(): ThreadInfoPanel | undefined {
  return useContext(ThreadInfoContext);
}

/**
 * Marks the panel's button while this row waits on the person. A row inside a
 * closed panel is out of sight, so a pending review must show on the button.
 */
export function useThreadInfoAttention(key: string, needsPerson: boolean): void {
  const panel = useContext(ThreadInfoContext);
  useEffect(() => {
    if (panel === undefined) return undefined;
    panel.flag(key, needsPerson);
    return () => panel.flag(key, false);
  }, [panel, key, needsPerson]);
}

/**
 * One home for what is true about a thread but is not part of the
 * conversation: its access level and where that came from, credential
 * commands, provider cloud sessions, and continuing elsewhere. Each of those
 * had been added to the thread page on its own, so they sat at four different
 * places and two of them outside the reading column.
 *
 * The rows stay mounted while the panel is closed: they read host state and
 * one of them holds a review, which must not restart each time the panel
 * opens.
 */
export function ThreadInfo(props: {
  readonly children: ReactNode;
  /**
   * The thread whose recap and notes the panel shows, and how a note goes
   * into this thread's composer. Absent where the panel has no host thread.
   */
  readonly notes?: {
    readonly threadId: string;
    readonly onInsert?: (text: string) => void;
  };
}) {
  const [open, setOpen] = useState(false);
  const [flags, setFlags] = useState<ReadonlySet<string>>(() => new Set());
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const slot = useContext(ThreadInfoTriggerSlotContext);
  const panelId = useId();
  const titleId = useId();
  const flag = useCallback((key: string, needsPerson: boolean) => {
    setFlags((current) => {
      if (current.has(key) === needsPerson) return current;
      const next = new Set(current);
      if (needsPerson) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  // In a thread's composer the panel is an item of the + menu, so the strip
  // holds no icon for it. Where nothing offers that menu (the panel on its
  // own) it keeps its own button.
  const inMenu = useRegisterComposerMenuAction("thread-info", {
    about: "thread",
    label: "Thread info",
    icon: <Hash aria-hidden="true" size={16} />,
    // The plus opened the panel, so the plus looks pressed while it is open.
    showing: open,
    onSelect: () => setOpen((value) => !value),
  });
  const panel = useMemo<ThreadInfoPanel>(() => ({ open: () => setOpen(true), flag }), [flag]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutsidePress = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || root.current?.contains(target) === true) return;
      if (trigger.current?.contains(target) === true) return;
      // A dialog or menu a row opened is drawn outside the panel but belongs
      // to it; pressing inside one must not close the panel under it.
      if (target.closest(ROW_POPUP)) return;
      setOpen(false);
    };
    // Opened from the + menu, focus is back on the plus, outside the panel:
    // Escape closes the panel from there too.
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target;
      if (target instanceof Element && target.closest(ROW_POPUP)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const waiting = flags.size > 0;
  // A row waiting on the person must be seen without opening the menu, so the
  // button comes back, in words, while one does.
  const triggerButton = (
    <OctantTooltip align="start" label="Thread info" side="top">
      <OctantButton
        aria-controls={panelId}
        aria-expanded={open}
        aria-label={waiting ? "Thread info, review required" : "Thread info"}
        className="thread-info__trigger"
        onClick={() => setOpen((value) => !value)}
        ref={trigger}
        size={waiting ? "sm" : "icon"}
        type="button"
        variant="ghost"
      >
        <Hash aria-hidden="true" size={16} />
        {waiting ? <span className="composer-mark__name">Review required</span> : null}
      </OctantButton>
    </OctantTooltip>
  );

  return (
    <ThreadInfoContext.Provider value={panel}>
      <div
        className="thread-info"
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !open) return;
          // Escape in a row's own menu or dialog closes that, not the panel:
          // React hands the key to this wrapper even from a portaled popup.
          if (event.target instanceof Element && event.target.closest(ROW_POPUP)) return;
          event.stopPropagation();
          setOpen(false);
          // Opened from the + menu there is no button of its own to go back
          // to, and the row that had focus is hidden with the panel.
          const plus = root.current
            ?.closest(".composer-frame")
            ?.querySelector<HTMLElement>(".composer-plus--showing");
          (trigger.current ?? plus)?.focus();
        }}
        ref={root}
      >
        {inMenu && flags.size === 0
          ? null
          : slot === null
            ? triggerButton
            : createPortal(triggerButton, slot)}
        <section
          aria-labelledby={titleId}
          className="thread-info__panel"
          hidden={!open}
          id={panelId}
        >
          <h2 className="oct-nav-group thread-info__title" id={titleId}>
            Thread info
          </h2>
          <ThreadStatsBlock />
          {props.children}
          <ThreadInfoSubagents />
          {props.notes === undefined ? null : (
            <ThreadNotesRows onInsert={props.notes.onInsert} threadId={props.notes.threadId} />
          )}
        </section>
      </div>
    </ThreadInfoContext.Provider>
  );
}
