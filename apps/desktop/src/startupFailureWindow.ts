/**
 * The window that says why Octant did not start. It replaces the error box:
 * every native alert that has no parent window runs a nested modal loop on
 * macOS (`-[NSAlert runModal]`, which Electron's `showErrorBox`, the sync
 * message box and the async message box without a window all end in), and a
 * packaged launch sat in that loop with a SIGTERM waiting behind it. An
 * ordinary window leaves the main loop running, so a signal, the Quit menu
 * item or closing the window all still end the app.
 *
 * The page is a static document built here: it needs no renderer bundle, no
 * host and no network, carries no script, and its one button is a link the
 * window intercepts. Only the window itself measures it from outside, in a
 * world of its own, to be as tall as the page.
 */

import type { StartupFailureByHand } from "./startupFailureCopy";

/** Navigating here is the Quit button; the window intercepts it and loads nothing. */
export const STARTUP_FAILURE_QUIT_URL = "octant-startup-failure://quit";
/** Navigating here is the failure's second way forward, the solid button after Quit. */
export const STARTUP_FAILURE_ALTERNATIVE_URL = "octant-startup-failure://alternative";
/** Navigating here is a notice's Close button; it closes that window only. */
export const NOTICE_CLOSE_URL = "octant-startup-failure://close";

const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/**
 * The app's fold chevron, drawn here because the page loads nothing: it points
 * at the fold's words and turns down when the fold is open, where the native
 * disclosure triangle was another control's mark.
 */
const CHEVRON =
  '<svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/**
 * The page: a heading, the reason in its own scrolling block, and its button,
 * with an optional second way forward before it. The window cannot be
 * resized, so the reason is bounded: however long it is, the heading and the
 * buttons stay in view.
 *
 * The buttons stand as a dialog's do, on a bar from edge to edge under one
 * hairline: the way out first and in words alone, and the one `primary` names,
 * the way forward, solid and last. A fix the person can make themselves (`byHand`) is
 * folded between the reason and the buttons, in the reason's ink, so a shell
 * command never sits in the running text and opening it moves the buttons
 * down with the window's foot. Under the buttons in a grey 12px line it read
 * as a footnote, and opening it pushed nothing.
 */
export function startupFailureDocument(input: {
  readonly title: string;
  readonly message: string;
  readonly action?: { readonly label: string; readonly url: string };
  readonly alternative?: { readonly label: string; readonly url: string };
  readonly primary?: "action" | "alternative";
  readonly byHand?: { readonly text: string; readonly command: string };
}): string {
  const action = input.action ?? { label: "Quit", url: STARTUP_FAILURE_QUIT_URL };
  const link = (
    button: { readonly label: string; readonly url: string },
    look: "primary" | "quiet" | undefined,
    focus: boolean,
  ) =>
    `<a class="action${look === undefined ? "" : ` ${look}`}" href="${button.url}"${focus ? " autofocus" : ""}>${escapeHtml(button.label)}</a>`;
  const actionLink = link(
    action,
    input.primary === "action"
      ? "primary"
      : input.primary === "alternative" && input.alternative !== undefined
        ? "quiet"
        : undefined,
    true,
  );
  const alternativeLink =
    input.alternative === undefined
      ? undefined
      : link(input.alternative, input.primary === "alternative" ? "primary" : undefined, false);
  const buttons =
    alternativeLink === undefined
      ? [actionLink]
      : input.primary === "alternative"
        ? [actionLink, alternativeLink]
        : [alternativeLink, actionLink];
  const byHand =
    input.byHand === undefined
      ? ""
      : `<details>\n<summary>${CHEVRON}Fix it by hand</summary>\n<p>${escapeHtml(input.byHand.text)}</p>\n<code>${escapeHtml(input.byHand.command)}</code>\n</details>\n`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escapeHtml(input.title)}</title>
<style>
  :root { color-scheme: light dark; --page: #fdfcf9; --ink: #1c1b18; }
  @media (prefers-color-scheme: dark) { :root { --page: #1e1f24; --ink: #f4f3f0; } }
  body { font: 13px/1.45 -apple-system, "Segoe UI", system-ui, sans-serif; margin: 0;
    background: var(--page); color: var(--ink); }
  h1 { font-size: 15px; font-weight: 600; line-height: 20px; margin: 0; padding: 16px 16px 8px; }
  .reason { margin: 0; padding: 0 16px 16px; max-height: 120px; overflow-y: auto; white-space: pre-wrap;
    overflow-wrap: anywhere; user-select: text; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; padding: 8px;
    border-top: 1px solid color-mix(in srgb, var(--ink) 10%, transparent);
    background: color-mix(in srgb, var(--ink) 3%, transparent); }
  a.action { display: inline-flex; align-items: center; box-sizing: border-box; height: 28px;
    padding: 0 12px; border-radius: 6px;
    background: color-mix(in srgb, var(--ink) 8%, transparent); color: inherit; font-weight: 500; text-decoration: none; }
  a.action.quiet { background: transparent; }
  a.action.primary { background: var(--ink); color: var(--page); }
  /* The app's one focus edge: 2px of the ink at 62%, inside the button, the
     solid one's in the page colour. The system ring was the accent, orange in
     light and blue in dark. */
  a.action:focus-visible, summary:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--ink) 62%, transparent); outline-offset: -2px; }
  a.action.primary:focus-visible { outline-color: var(--page); }
  summary:focus-visible { outline-offset: 2px; border-radius: 4px; }
  /* As in the app, the edge shows once focus moves by keyboard: on the
     window's first focus Quit drew it before any key was pressed. Only a
     window that hears the keys waits for one; a window that runs nothing in
     this page keeps the edge from the start. */
  html[data-listens]:not([data-keys]) :focus-visible { outline: none; }
  details { margin: 0; padding: 0 16px 16px; }
  summary { display: flex; align-items: center; gap: 4px; width: max-content; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary svg { flex: none; transition: transform 150ms; }
  details[open] summary svg { transform: rotate(90deg); }
  @media (prefers-reduced-motion: reduce) { summary svg { transition: none; } }
  details p { margin: 6px 0; }
  code { display: block; padding: 4px 8px; border-radius: 6px; color: var(--ink);
    background: color-mix(in srgb, var(--ink) 6%, transparent);
    font: 12px/1.45 ui-monospace, Menlo, monospace; overflow-wrap: anywhere; user-select: all; }
</style>
</head>
<body>
<h1>${escapeHtml(input.title)}</h1>
<div class="reason">${escapeHtml(input.message)}</div>
${byHand}<div class="actions">${buttons.join("\n")}</div>
</body>
</html>`;
}

/** Navigating here asks the window to fit its page again: the fold opened or closed. */
export const STARTUP_FAILURE_FIT_URL = "octant-startup-failure://fit";

/** The window's height until it has measured its page, and wherever it cannot. */
export const STARTUP_FAILURE_WINDOW_HEIGHT = 260;

/**
 * What the window runs in an isolated world of its page (the page's own
 * script stays off): the page's height, once per fold a listener that asks
 * for another fit when the fold opens or closes, and once a listener that
 * marks the page when a key is pressed, so the focus edge waits for the keys.
 */
export const STARTUP_FAILURE_MEASURE = `(() => {
  const root = document.documentElement;
  if (root.dataset.listens !== "") {
    root.dataset.listens = "";
    document.addEventListener("keydown", () => { root.dataset.keys = ""; }, true);
  }
  for (const fold of document.querySelectorAll("details")) {
    if (fold.dataset.fits === "") continue;
    fold.dataset.fits = "";
    fold.addEventListener("toggle", () => { location.href = "${STARTUP_FAILURE_FIT_URL}"; });
  }
  return Math.ceil(document.body.getBoundingClientRect().bottom);
})()`;

/**
 * The window's content height for a page `measured` pixels tall: the page's
 * own height, so no empty band stands under the closed fold and opening it
 * grows the window, within bounds that keep a short page a window and a long
 * one on screen (the reason scrolls in its own block past 120px).
 */
export function startupFailureContentHeight(measured: number): number {
  return Math.round(Math.min(Math.max(measured, 120), 480));
}

const documentUrl = (document: string): string =>
  `data:text/html;charset=utf-8,${encodeURIComponent(document)}`;

/**
 * A failure's second way forward beside Quit. It may answer with a refusal: a
 * sentence the window adds under its message, after which the button works
 * again. Answering nothing (or nothing yet) leaves the window as it is.
 */
export interface StartupFailureAlternative {
  readonly label: string;
  readonly run: () => void | Promise<string | undefined>;
}

/** The slice of a window these views need; startupFailureElectron adapts a BrowserWindow to it. */
export interface StartupFailureWindow {
  /** Loads the document. Only programmatic loads are allowed; page navigations are refused. */
  readonly load: (url: string) => Promise<void>;
  readonly show: () => void;
  /** Called for every navigation the page starts; `preventDefault` refuses it. */
  readonly onNavigate: (listener: (url: string, preventDefault: () => void) => void) => void;
  readonly onClosed: (listener: () => void) => void;
  readonly close: () => void;
  /** Removes the window at once, without waiting for it to agree to close. */
  readonly destroy: () => void;
}

/**
 * Shows the failure in a window and returns once it is on screen. `quit` runs
 * for the Quit button and for closing the window; the caller makes it end the
 * app once. A quit requested while the app was becoming ready creates no window.
 */
export async function showStartupFailureWindow(options: {
  readonly ready: () => Promise<void>;
  readonly quitRequested: () => boolean;
  readonly createWindow: (title: string) => StartupFailureWindow;
  readonly title: string;
  readonly message: string;
  readonly quit: () => void;
  /** A second way forward beside Quit; it runs once unless it answers with a refusal. */
  readonly alternative?: StartupFailureAlternative;
  /** A fix the person can make themselves, folded under the buttons. */
  readonly byHand?: StartupFailureByHand;
  /** Receives the window as soon as it exists, so a quit can remove it. */
  readonly onCreated?: (window: StartupFailureWindow) => void;
}): Promise<void> {
  await options.ready();
  if (options.quitRequested()) return;
  const window = options.createWindow(options.title);
  const page = (message: string) =>
    documentUrl(
      startupFailureDocument({
        title: options.title,
        message,
        ...(options.alternative === undefined
          ? {}
          : {
              alternative: {
                label: options.alternative.label,
                url: STARTUP_FAILURE_ALTERNATIVE_URL,
              },
              primary: "alternative" as const,
            }),
        ...(options.byHand === undefined ? {} : { byHand: options.byHand }),
      }),
    );
  let alternativeTaken = false;
  let closed = false;
  window.onNavigate((url, preventDefault) => {
    preventDefault();
    if (url === STARTUP_FAILURE_QUIT_URL) options.quit();
    if (url === STARTUP_FAILURE_ALTERNATIVE_URL && options.alternative !== undefined) {
      if (alternativeTaken) return;
      alternativeTaken = true;
      const answer = options.alternative.run();
      if (answer === undefined) return;
      void answer.then(
        (refusal) => {
          if (refusal === undefined || closed || options.quitRequested()) return;
          alternativeTaken = false;
          void window.load(page(`${options.message}\n\n${refusal}`)).catch(() => undefined);
        },
        () => {
          alternativeTaken = false;
        },
      );
    }
  });
  window.onClosed(() => {
    closed = true;
    options.quit();
  });
  options.onCreated?.(window);
  try {
    await window.load(page(options.message));
  } catch (error) {
    // A quit removes a window that is still loading, which rejects the load:
    // that is the app leaving, not a failure to show.
    if (closed || options.quitRequested()) return;
    throw error;
  }
  if (closed || options.quitRequested()) return;
  window.show();
}

/** What a notice needs to know about the window that might carry its sheet. */
export interface NoticeOwner {
  readonly isDestroyed: () => boolean;
  readonly isVisible: () => boolean;
  readonly isMinimized: () => boolean;
}

/**
 * Tells a person something went wrong while the app keeps running, without a
 * blocking call. A sheet needs a window the person can see: Electron's async
 * message box attaches a sheet to whatever parent it is given with no
 * visibility check, and a sheet on a hidden or minimised window waits for that
 * window to come back. Otherwise the notice is a small window of its own, at
 * most one at a time (a newer notice replaces its text), whose Close button
 * closes that window and never quits the app.
 */
export function createNotices<Owner extends NoticeOwner>(options: {
  readonly createWindow: (title: string) => StartupFailureWindow;
  readonly showSheet: (owner: Owner, title: string, message: string) => void;
}) {
  let current: StartupFailureWindow | undefined;
  const showWindow = async (title: string, message: string): Promise<void> => {
    if (current === undefined) {
      const window = options.createWindow(title);
      current = window;
      window.onNavigate((url, preventDefault) => {
        preventDefault();
        if (url === NOTICE_CLOSE_URL) window.close();
      });
      window.onClosed(() => {
        if (current === window) current = undefined;
      });
    }
    await current.load(
      documentUrl(
        startupFailureDocument({
          title,
          message,
          action: { label: "Close", url: NOTICE_CLOSE_URL },
        }),
      ),
    );
    current.show();
  };
  return {
    notify: async (owner: Owner | undefined, title: string, message: string): Promise<void> => {
      if (
        owner !== undefined &&
        !owner.isDestroyed() &&
        owner.isVisible() &&
        !owner.isMinimized()
      ) {
        options.showSheet(owner, title, message);
        return;
      }
      await showWindow(title, message);
    },
  };
}
