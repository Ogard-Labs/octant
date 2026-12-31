import { describe, expect, it, vi } from "vitest";
import { quitAfterStartupFailure } from "./quitShutdown";
import { HostRuntimePathError } from "@octant/host-runtime/paths";
import {
  desktopStartupFailureByHand,
  formatDesktopStartupFailure,
  startupTriageHint,
} from "./startupFailureCopy";
import { showStartupFailure } from "./startupFailureElectron";
import {
  NOTICE_CLOSE_URL,
  STARTUP_FAILURE_ALTERNATIVE_URL,
  STARTUP_FAILURE_FIT_URL,
  STARTUP_FAILURE_MEASURE,
  STARTUP_FAILURE_QUIT_URL,
  createNotices,
  showStartupFailureWindow,
  startupFailureDocument,
  type StartupFailureWindow,
} from "./startupFailureWindow";

const electron = vi.hoisted(() => {
  const calls: string[] = [];
  /** The app's other windows: here, the launch window. */
  const windows: Array<{
    readonly isDestroyed: () => boolean;
    readonly isVisible: () => boolean;
    readonly on: (event: string, listener: () => void) => void;
  }> = [];
  /** The page's height as the window measures it, its navigation listeners, and the heights it took. */
  const page = { height: 181 };
  const navigations: Array<(event: { preventDefault: () => void }, url: string) => void> = [];
  const heights: number[] = [];
  class FakeBrowserWindow {
    static getAllWindows = () => windows;
    #visible = false;
    #owner: unknown = null;
    #size = [520, 260];
    readonly webContents = {
      setWindowOpenHandler: () => undefined,
      on: (event: string, listener: (typeof navigations)[number]) => {
        if (event === "will-navigate") navigations.push(listener);
      },
      executeJavaScriptInIsolatedWorld: async () => page.height,
    };
    getContentSize = () => [...this.#size];
    setContentSize = (width: number, height: number) => {
      this.#size = [width, height];
      heights.push(height);
    };
    constructor() {
      calls.push("create");
    }
    isDestroyed = () => false;
    isVisible = () => this.#visible;
    getParentWindow = () => this.#owner;
    setParentWindow = (owner: unknown) => {
      this.#owner = owner;
      calls.push("owned by the launch window");
    };
    loadURL = async () => undefined;
    show = () => {
      this.#visible = true;
      calls.push("show");
    };
    moveTop = () => void calls.push("move to the top");
    focus = () => void calls.push("focus");
    on = () => undefined;
    once = () => undefined;
  }
  return { calls, windows, page, navigations, heights, FakeBrowserWindow };
});
vi.mock("electron", () => ({
  app: {
    whenReady: async () => undefined,
    focus: () => undefined,
    once: () => undefined,
    on: () => undefined,
    off: () => undefined,
  },
  BrowserWindow: electron.FakeBrowserWindow,
  dialog: { showMessageBox: async () => undefined },
}));

function fakeWindow() {
  const calls: string[] = [];
  let navigate: (url: string, preventDefault: () => void) => void = () => undefined;
  let closed: () => void = () => undefined;
  const window: StartupFailureWindow = {
    load: async (url) => void calls.push(`load ${decodeURIComponent(url)}`),
    show: () => void calls.push("show"),
    onNavigate: (listener) => {
      navigate = listener;
    },
    onClosed: (listener) => {
      closed = listener;
    },
    close: () => {
      calls.push("close");
      closed();
    },
    destroy: () => {
      calls.push("destroy");
      closed();
    },
  };
  return {
    calls,
    window,
    navigate: (url: string) => {
      const prevented = vi.fn();
      navigate(url, prevented);
      return prevented;
    },
    close: () => closed(),
  };
}

const show = (
  fake: ReturnType<typeof fakeWindow>,
  quit: () => void = () => undefined,
  quitRequested: () => boolean = () => false,
) =>
  showStartupFailureWindow({
    ready: async () => undefined,
    quitRequested,
    createWindow: () => fake.window,
    title: "Octant could not start",
    message: "The data folder belongs to another install.",
    quit,
  });

describe("the window that shows a failed start", () => {
  it("names only a CLI available for this build when startup fails before the host", () => {
    expect(startupTriageHint("octant", "darwin")).toContain("octant diagnostics triage");
    expect(startupTriageHint("octant", "linux")).toContain("octant diagnostics triage");
    expect(startupTriageHint("octant-nightly", "darwin")).toContain(
      "octant-nightly diagnostics triage",
    );
    expect(startupTriageHint("octant-nightly", "linux")).toBe("");
    expect(startupTriageHint("octant", "win32")).toBe("");
  });
  it("states what happened and the reason, offers one Quit button and names no log", () => {
    const html = startupFailureDocument({
      title: "Octant could not start",
      message: "The data folder belongs to another install.",
    });

    expect(html).toContain("Octant could not start");
    expect(html).toContain("The data folder belongs to another install.");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain(`href="${STARTUP_FAILURE_QUIT_URL}"`);
    expect(html).not.toMatch(/log/i);
  });

  it("keeps the heading and Quit in view by bounding the reason in its own scrolling block", () => {
    const html = startupFailureDocument({
      title: "Octant could not start",
      message: "line\n".repeat(200),
    });

    expect(html).toMatch(/\.reason\s*\{[^}]*max-height:\s*\d+px/);
    expect(html).toMatch(/\.reason\s*\{[^}]*overflow-y:\s*auto/);
    const reasonEnd = html.indexOf("</div>", html.indexOf('<div class="reason">'));
    expect(reasonEnd).toBeGreaterThan(-1);
    expect(html.indexOf('<a class="action"')).toBeGreaterThan(reasonEnd);
    expect(html.indexOf("<h1>")).toBeLessThan(html.indexOf('<div class="reason">'));
  });

  it("shows the reason as text, never as markup", () => {
    const html = startupFailureDocument({
      title: "Octant could not start",
      message: '<img src="https://example.test/x"> & "quoted"',
    });

    expect(html).not.toContain("<img");
    expect(html).toContain(
      "&lt;img src=&quot;https://example.test/x&quot;&gt; &amp; &quot;quoted&quot;",
    );
  });

  it("loads no remote content and runs no script", () => {
    const html = startupFailureDocument({ title: "Octant could not start", message: "reason" });

    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script|<link|<img|<iframe|src=|https?:\/\//);
  });

  it("holds the focus edge back until a key only where the window hears the keys", () => {
    const html = startupFailureDocument({ title: "Octant could not start", message: "reason" });

    // The window that moves the data folder shows this page and runs nothing
    // in it: held back on the page alone, its buttons never drew the edge.
    expect(html).toContain("html[data-listens]:not([data-keys]) :focus-visible { outline: none; }");
    expect(STARTUP_FAILURE_MEASURE).toContain('root.dataset.listens = "";');
    expect(STARTUP_FAILURE_MEASURE).toContain('root.dataset.keys = "";');
  });

  it("loads only the built document as a data URL, then shows the window", async () => {
    const fake = fakeWindow();
    await show(fake);

    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]).toMatch(/^load data:text\/html;charset=utf-8,/);
    expect(fake.calls[1]).toBe("show");
  });

  it("creates no window when a quit was requested while the app became ready", async () => {
    const createWindow = vi.fn(() => fakeWindow().window);
    await showStartupFailureWindow({
      ready: async () => undefined,
      quitRequested: () => true,
      createWindow,
      title: "Octant could not start",
      message: "reason",
      quit: vi.fn(),
    });

    expect(createWindow).not.toHaveBeenCalled();
  });

  it("ends the app when the person presses Quit and refuses the navigation", async () => {
    const fake = fakeWindow();
    const quit = vi.fn();
    await show(fake, quit);

    const prevented = fake.navigate(STARTUP_FAILURE_QUIT_URL);

    expect(prevented).toHaveBeenCalledOnce();
    expect(quit).toHaveBeenCalledOnce();
  });

  it("refuses any other navigation without quitting", async () => {
    const fake = fakeWindow();
    const quit = vi.fn();
    await show(fake, quit);

    const prevented = fake.navigate("https://example.test/");

    expect(prevented).toHaveBeenCalledOnce();
    expect(quit).not.toHaveBeenCalled();
  });

  it("offers a second way forward before Quit, and runs it once instead of quitting", async () => {
    const html = startupFailureDocument({
      title: "Octant Nightly",
      message: "Install Octant, or use Nightly's own data.",
      alternative: { label: "Use Nightly's own data", url: STARTUP_FAILURE_ALTERNATIVE_URL },
    });
    expect(html.match(/<a /g)).toHaveLength(2);
    expect(html.indexOf(STARTUP_FAILURE_ALTERNATIVE_URL)).toBeLessThan(
      html.indexOf(STARTUP_FAILURE_QUIT_URL),
    );

    const fake = fakeWindow();
    const quit = vi.fn();
    const alternative = vi.fn();
    await showStartupFailureWindow({
      ready: async () => undefined,
      quitRequested: () => false,
      createWindow: () => fake.window,
      title: "Octant Nightly",
      message: "reason",
      quit,
      alternative: { label: "Use Nightly's own data", run: alternative },
    });
    expect(fake.calls[0] ?? "").toContain(STARTUP_FAILURE_ALTERNATIVE_URL);

    expect(fake.navigate(STARTUP_FAILURE_ALTERNATIVE_URL)).toHaveBeenCalledOnce();
    fake.navigate(STARTUP_FAILURE_ALTERNATIVE_URL);
    expect(alternative).toHaveBeenCalledOnce();
    expect(quit).not.toHaveBeenCalled();
  });

  it("draws the way forward solid after a quiet Quit, with the fix by hand folded above them", async () => {
    const fake = fakeWindow();
    await showStartupFailureWindow({
      ready: async () => undefined,
      quitRequested: () => false,
      createWindow: () => fake.window,
      title: "Octant could not start",
      message: "Its permissions are different now.",
      quit: vi.fn(),
      alternative: { label: "Make it private", run: vi.fn() },
      byHand: { text: "In Terminal, run:", command: "chmod 700 '/Users/o'\\''neil/Octant'" },
    });
    const html = fake.calls[0] ?? "";

    const quit = html.indexOf(
      `<a class="action quiet" href="${STARTUP_FAILURE_QUIT_URL}" autofocus>`,
    );
    const forward = html.indexOf(
      `<a class="action primary" href="${STARTUP_FAILURE_ALTERNATIVE_URL}">Make it private</a>`,
    );
    expect(quit).toBeGreaterThan(-1);
    expect(forward).toBeGreaterThan(quit);
    const fold = html.search(
      /<summary><svg aria-hidden="true"[^>]*>.*?<\/svg>Fix it by hand<\/summary>/,
    );
    // Between the reason and the buttons, so opening it moves the buttons down.
    expect(fold).toBeGreaterThan(html.indexOf('<div class="reason">'));
    expect(fold).toBeLessThan(quit);
    // The app's chevron stands for the native triangle, which the page hides.
    expect(html).toContain("summary::-webkit-details-marker { display: none; }");
    expect(html).toContain("<code>chmod 700 '/Users/o'\\''neil/Octant'</code>");
    expect(html.indexOf("chmod")).toBeGreaterThan(fold);
    expect(html.indexOf("chmod")).toBeLessThan(quit);
    // The buttons stand at the app's 28px.
    expect(html).toMatch(/a\.action \{[^}]*height: 28px;/);
  });

  it("writes a data folder in the home folder from ~ in its words and in the manual fix alike", () => {
    const folder = "/Users/someone/Library/Application Support/Octant";
    const refusal = new HostRuntimePathError("unsafe-mode", "too open", folder);
    const message = formatDesktopStartupFailure(refusal, "darwin", "/Users/someone");
    expect(message).toContain("Octant keeps your data in ~/Library/Application Support/Octant and");
    expect(message).not.toContain("/Users/someone");
    // The `~/` stays outside the quotes, so the shell still expands it.
    expect(desktopStartupFailureByHand(refusal, "darwin", "/Users/someone")?.command).toBe(
      "chmod 700 ~/'Library/Application Support/Octant'",
    );
    // A folder outside the home folder is written whole, in both.
    expect(formatDesktopStartupFailure(refusal, "darwin", "/Users/another")).toContain(folder);
    expect(desktopStartupFailureByHand(refusal, "darwin", "/Users/another")?.command).toBe(
      `chmod 700 '${folder}'`,
    );
  });

  it("says why a refused second way forward did nothing, and lets it be pressed again", async () => {
    // A refusal that only reached the log left a live-looking button that did nothing.
    const fake = fakeWindow();
    const run = vi
      .fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce("Octant did not change the folder: it now belongs to another account.")
      .mockResolvedValueOnce(undefined);
    await showStartupFailureWindow({
      ready: async () => undefined,
      quitRequested: () => false,
      createWindow: () => fake.window,
      title: "Octant",
      message: "The data folder is open to other accounts.",
      quit: vi.fn(),
      alternative: { label: "Make it private", run },
    });

    fake.navigate(STARTUP_FAILURE_ALTERNATIVE_URL);
    await vi.waitFor(() =>
      expect(fake.calls.at(-1)).toContain("it now belongs to another account."),
    );
    expect(fake.calls.at(-1)).toContain("The data folder is open to other accounts.");

    fake.navigate(STARTUP_FAILURE_ALTERNATIVE_URL);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  });

  it("ignores the second way forward when the window offered none", async () => {
    const fake = fakeWindow();
    const quit = vi.fn();
    await show(fake, quit);

    fake.navigate(STARTUP_FAILURE_ALTERNATIVE_URL);

    expect(quit).not.toHaveBeenCalled();
    expect(fake.calls[0] ?? "").not.toContain(STARTUP_FAILURE_ALTERNATIVE_URL);
  });

  it("ends the app when the window is closed", async () => {
    const fake = fakeWindow();
    const quit = vi.fn();
    await show(fake, quit);

    fake.close();

    expect(quit).toHaveBeenCalledOnce();
  });
});

describe("telling a person about a failure while the app keeps running", () => {
  const owner = (state: { visible?: boolean; minimized?: boolean; destroyed?: boolean } = {}) => ({
    isDestroyed: () => state.destroyed ?? false,
    isVisible: () => state.visible ?? true,
    isMinimized: () => state.minimized ?? false,
  });
  const setup = () => {
    const windows: Array<ReturnType<typeof fakeWindow>> = [];
    const showSheet = vi.fn();
    const notices = createNotices({
      createWindow: () => {
        const fake = fakeWindow();
        windows.push(fake);
        return fake.window;
      },
      showSheet,
    });
    return { windows, showSheet, notices };
  };

  it("is a sheet on a visible main window", async () => {
    const { windows, showSheet, notices } = setup();
    const main = owner();

    await notices.notify(main, "Host action unavailable", "reason");

    expect(showSheet).toHaveBeenCalledWith(main, "Host action unavailable", "reason");
    expect(windows).toHaveLength(0);
  });

  it("is a small window with no blocking call when there is no main window, and closing it quits nothing", async () => {
    const { windows, showSheet, notices } = setup();

    await notices.notify(undefined, "Host action unavailable", "reason");

    expect(showSheet).not.toHaveBeenCalled();
    expect(windows).toHaveLength(1);
    expect(windows[0]?.calls.at(-1)).toBe("show");
    expect(windows[0]?.calls[0]).toContain("reason");
    expect(windows[0]?.calls[0]).toContain(NOTICE_CLOSE_URL);

    const prevented = windows[0]?.navigate(NOTICE_CLOSE_URL);
    expect(prevented).toHaveBeenCalledOnce();
    expect(windows[0]?.calls).toContain("close");
    // Nothing in a notice is wired to quit; closing reaches no quit callback.
  });

  it("uses the notice window for a main window that is hidden, minimised or gone", async () => {
    const { windows, showSheet, notices } = setup();

    await notices.notify(owner({ visible: false }), "A", "first");
    await notices.notify(owner({ minimized: true }), "A", "second");
    await notices.notify(owner({ destroyed: true }), "A", "third");

    expect(showSheet).not.toHaveBeenCalled();
    expect(windows).toHaveLength(1);
  });

  it("keeps one notice window and replaces its text with the newer notice", async () => {
    const { windows, notices } = setup();

    await notices.notify(undefined, "A", "first reason");
    await notices.notify(undefined, "A", "newer reason");

    expect(windows).toHaveLength(1);
    expect(windows[0]?.calls.filter((call) => call.startsWith("load"))).toHaveLength(2);
    expect(windows[0]?.calls.findLast((call) => call.startsWith("load"))).toContain("newer reason");
  });

  it("opens a fresh notice window after the previous one was closed", async () => {
    const { windows, notices } = setup();

    await notices.notify(undefined, "A", "first");
    windows[0]?.close();
    await notices.notify(undefined, "A", "second");

    expect(windows).toHaveLength(2);
  });
});

describe("a quit that arrives while the failure window is still loading", () => {
  it("ends the app once, says nothing about failing to show, and needs no deadline", async () => {
    const order: string[] = [];
    let rejectLoad: (error: Error) => void = () => undefined;
    let closed: () => void = () => undefined;
    let signal: () => void = () => undefined;
    const window: StartupFailureWindow = {
      load: () =>
        new Promise<void>((_resolve, reject) => {
          rejectLoad = reject;
        }),
      show: () => void order.push("show"),
      onNavigate: () => undefined,
      onClosed: (listener) => {
        closed = listener;
      },
      close: () => undefined,
      // Removing a window that is loading aborts its load.
      destroy: () => {
        order.push("destroy");
        rejectLoad(new Error("ERR_ABORTED (-3) loading 'data:text/html'"));
        closed();
      },
    };
    let created: StartupFailureWindow | undefined;
    const run = quitAfterStartupFailure({
      message: "reason",
      log: (message) => void order.push(`log: ${message}`),
      shutDown: async () => undefined,
      onQuitRequested: (quit) => {
        signal = quit;
      },
      showFailure: (message, control) =>
        showStartupFailureWindow({
          ready: async () => undefined,
          createWindow: () => window,
          onCreated: (made) => {
            created = made;
          },
          title: "Octant could not start",
          message,
          ...control,
        }),
      armDeadline: () => void order.push("deadline"),
      finish: () => {
        created?.destroy();
        order.push("finished");
      },
    });
    await vi.waitFor(() => expect(created).toBeDefined());

    signal();
    signal();
    await run;

    expect(order).toEqual([
      "log: Octant could not start: reason",
      "deadline",
      "destroy",
      "finished",
    ]);
  });

  it("does not show a window whose load finished after the app began to quit", async () => {
    const fake = fakeWindow();
    await showStartupFailureWindow({
      ready: async () => undefined,
      quitRequested: () => true,
      createWindow: () => fake.window,
      title: "Octant could not start",
      message: "reason",
      quit: vi.fn(),
    });

    expect(fake.calls).not.toContain("show");
  });

  it("still reports a load that failed for any other reason", async () => {
    const fake = fakeWindow();
    const failing = { ...fake.window, load: () => Promise.reject(new Error("ERR_FAILED")) };

    await expect(
      showStartupFailureWindow({
        ready: async () => undefined,
        quitRequested: () => false,
        createWindow: () => failing,
        title: "Octant could not start",
        message: "reason",
        quit: vi.fn(),
      }),
    ).rejects.toThrow("ERR_FAILED");
  });
});

describe("the failure window in the desktop app", () => {
  function launchWindow(visible: boolean) {
    const state = { visible };
    const shown: Array<() => void> = [];
    electron.windows.push({
      isDestroyed: () => false,
      isVisible: () => state.visible,
      on: (event, listener) => {
        if (event === "show") shown.push(listener);
      },
    });
    return {
      show: () => {
        state.visible = true;
        for (const listener of shown) listener();
      },
    };
  }

  async function failToStart() {
    electron.calls.length = 0;
    await showStartupFailure({
      title: "Octant could not start",
      message: "The data folder belongs to another install.",
      quit: vi.fn(),
      quitRequested: () => false,
    });
  }

  it("stands over the launch window and takes focus, so the reason is what a person sees", async () => {
    electron.windows.length = 0;
    launchWindow(true);

    await failToStart();

    expect(electron.calls).toEqual([
      "create",
      "show",
      "owned by the launch window",
      "move to the top",
      "focus",
    ]);
  });

  it("is as tall as its page, so nothing stands empty under the fold and opening it grows the window", async () => {
    electron.windows.length = 0;
    electron.heights.length = 0;
    electron.navigations.length = 0;
    electron.page.height = 181;
    await failToStart();
    // Fitted before it was shown.
    expect(electron.heights).toEqual([181]);

    const fold = async (height: number) => {
      electron.page.height = height;
      const prevented = vi.fn();
      for (const listener of electron.navigations) {
        listener({ preventDefault: prevented }, STARTUP_FAILURE_FIT_URL);
      }
      expect(prevented).toHaveBeenCalled();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await fold(238);
    await fold(181);
    await fold(2000);

    expect(electron.heights).toEqual([181, 238, 181, 480]);
  });

  it("goes back over a launch window that opens after it", async () => {
    electron.windows.length = 0;
    const launch = launchWindow(false);
    await failToStart();
    expect(electron.calls).toEqual(["create", "show", "move to the top", "focus"]);

    launch.show();

    expect(electron.calls.slice(4)).toEqual([
      "owned by the launch window",
      "move to the top",
      "focus",
    ]);
  });
});
