import { Component, createContext, useEffect, useRef, type ReactNode } from "react";
import type { OctantToastAction } from "../ui/base/OctantToast";
import { windowRecovery } from "./windowRecovery";

/**
 * What the window's notice stack says about something that belongs to the app
 * or the window rather than to one thread: a title that names it, one
 * sentence, and a tone (a failure is danger, a done thing is
 * success, a plain fact is neutral).
 */
export interface WindowNotice {
  readonly title: string;
  readonly detail: string;
  readonly tone?: "neutral" | "success" | "warning" | "danger";
  /** Where the person goes to change it, as the notice's one button. */
  readonly action?: OctantToastAction;
  /** It is about the page in view, so it goes when the person leaves that page. */
  readonly leavesWithPage?: true;
}

/**
 * Something the person asked for did not happen. The title names the act
 * ("Couldn't pin the thread"), never a shared heading, and `action` is the
 * remedy wherever `detail` names one. The notice goes with the page it was
 * said on: a failure that followed the person around stood over pages it had
 * nothing to do with.
 */
export function couldNot(act: string, detail: string, action?: OctantToastAction): WindowNotice {
  return {
    title: `Couldn't ${act}`,
    detail,
    tone: "danger",
    leavesWithPage: true,
    ...(action === undefined ? {} : { action }),
  };
}

/**
 * Takes a page's failure away once the person has left that page. `page` names
 * what the window shows, and is undefined while the window has no page yet; the
 * page a notice belongs to is the one it was first drawn on, since a failed
 * open is said after the page has changed.
 */
export function useNoticeLeavesWithPage(
  notice: WindowNotice | undefined,
  page: string | undefined,
  dismiss: () => void,
): void {
  const drawn = useRef<{ readonly notice: WindowNotice; readonly page: string }>(undefined);
  const leave = useRef(dismiss);
  leave.current = dismiss;
  useEffect(() => {
    if (notice === undefined || page === undefined) return;
    if (drawn.current?.notice !== notice) drawn.current = { notice, page };
    else if (notice.leavesWithPage && drawn.current.page !== page) leave.current();
  }, [notice, page]);
}

/** Says a notice where this window's notices appear. Parts that load on first use report a load failure through it. */
export const WindowNoticeContext = createContext<((notice: WindowNotice) => void) | undefined>(
  undefined,
);

/**
 * The window's one notice stack. A part of the window that has an alert of the
 * app's own to show with its own actions draws a notice into it, so nothing
 * stands over it in a second stack. `null` where no stack is mounted (a test
 * double); the part then draws the notice where it stands.
 */
export const WindowNoticeStackContext = createContext<HTMLElement | null>(null);

/** The notice for a part of the window that could not be loaded. It stays: the part is missing on every page. */
export function couldNotLoadNotice(what: string): WindowNotice {
  const { message, action } = windowRecovery("Reload the window to try again.");
  return {
    title: `Couldn't load ${what}`,
    detail: message,
    tone: "danger",
    ...(action === undefined
      ? {}
      : { action: { label: "Reload", inPlace: true, onSelect: action.onClick } }),
  };
}

/**
 * Holds a part that loads on first use, such as a menu's items or the Undo
 * notice. If it cannot load or draw, it draws nothing in place and says so
 * in the window's notice stack; the rest of the window stays usable. `asked`
 * counts the times the person asked for the part (a menu opened): each new
 * ask after a failure says so again, or a reopened menu would show nothing
 * and say nothing once the first notice was dismissed.
 */
export class LazyPartBoundary extends Component<
  {
    readonly children: ReactNode;
    readonly what: string;
    readonly asked?: number;
    /** For a part whose opener holds something, such as the keyboard, until it is drawn. */
    readonly onFailed?: () => void;
  },
  { readonly failed: boolean }
> {
  static override contextType = WindowNoticeContext;
  declare context: React.ContextType<typeof WindowNoticeContext>;
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.context?.(couldNotLoadNotice(this.props.what));
    this.props.onFailed?.();
  }
  override componentDidUpdate(previous: { readonly asked?: number }) {
    if (this.state.failed && previous.asked !== this.props.asked) {
      this.context?.(couldNotLoadNotice(this.props.what));
    }
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * The passing ⌘Q hint, drawn at the window's true centre. It asks nothing and
 * has no button, so it takes no press.
 */
export function QuitHint() {
  return (
    <div className="quit-hint">
      <div className="toast" role="status">
        Press ⌘Q again to quit Octant
      </div>
    </div>
  );
}
