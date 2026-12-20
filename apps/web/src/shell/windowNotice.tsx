import { Component, createContext, type ReactNode } from "react";
import type { OctantToastAction } from "../ui/base/OctantToast";

/**
 * What the window's notice stack says about something that belongs to the app
 * or the window rather than to one thread: a title that names it, one
 * sentence, and a tone (a failure is a warning or danger, a done thing is
 * success, a plain fact is neutral).
 */
export interface WindowNotice {
  readonly title: string;
  readonly detail: string;
  readonly tone?: "neutral" | "success" | "warning" | "danger";
  /** Where the person goes to change it, as the notice's one button. */
  readonly action?: OctantToastAction;
}

/** A refusal or failure of something the person asked for. */
export function couldNotDo(detail: string): WindowNotice {
  return { title: "Couldn't do that", detail, tone: "warning" };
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

/** The sentence for a part of the window that could not be loaded. */
export function couldNotLoad(what: string): string {
  return `Couldn't load ${what}. Reload the window to try again.`;
}

/** The notice for a part of the window that could not be loaded. */
export function couldNotLoadNotice(what: string): WindowNotice {
  return { title: "Part of the window did not load", detail: couldNotLoad(what), tone: "warning" };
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
  { readonly children: ReactNode; readonly what: string; readonly asked?: number },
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
