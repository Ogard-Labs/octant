import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "./xtermRuntime";
import type { XtermAdapterSession } from "./XtermTerminalAdapter";

const enabled = { enabled: true, identities: ["Ame\u0301lie", "東京"] };
let session: XtermAdapterSession;

// The parser, scrollback, grapheme widths, row factory and selection are
// xterm's own. jsdom supplies neither font metrics nor a GPU.
function openTerminal(output = "", masked = true) {
  const host = document.createElement("div");
  document.body.append(host);
  const open = vi.spyOn(Terminal.prototype, "open");
  const onData = vi.fn();
  session = mount(host, {
    displayMask: masked ? enabled : undefined,
    interactive: true,
    onData,
    onResize: vi.fn(),
    output,
  });
  const terminal = open.mock.contexts[0];
  if (!(terminal instanceof Terminal)) throw new Error("Terminal did not open");
  const text = () => host.querySelector(".xterm-rows")?.textContent?.trimEnd();
  const raw = () => {
    const buffer = terminal.buffer.active;
    return Array.from({ length: buffer.length }, (_, row) =>
      buffer.getLine(row)?.translateToString(true),
    ).join("");
  };
  return { host, terminal, text, raw, onData };
}

describe("terminal display masking", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }));
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(8 * 32);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
    vi.spyOn(WebglAddon.prototype, "activate").mockImplementation(() => {});
  });

  afterEach(() => {
    session?.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  it("maps UTF-16 spans across wraps and colour runs without changing cells or input", async () => {
    const { host, terminal, raw, text, onData } = openTerminal();
    terminal.resize(12, 8);
    const token = "ghp_abcdefghijklmnopqrst";
    const start = "😀e\u0301 Ame\u0301lie 東京 ";
    const printed: string[] = [];
    const observe = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) printed.push(node.textContent ?? "");
      }
    });
    observe.observe(host, { childList: true, subtree: true });
    session.appendOutput?.(start + token.slice(0, 11), "live");
    await vi.waitFor(() => expect(text()).toMatch(/^•+$/u));
    session.appendOutput?.("\u001b[31;44m" + token.slice(11) + "\u001b[0m ok\r\n", "live");
    const expected = "😀e\u0301 •••••• •••• " + "•".repeat(token.length) + " ok";
    await vi.waitFor(() => expect(text()).toBe(expected));
    expect(host.querySelector(".xterm-bg-4")?.textContent).toMatch(/^•+$/u);
    expect(printed.join("")).not.toMatch(/ghp_|abcd|mnop|東京|Ame/u);
    observe.disconnect();
    expect(WebglAddon.prototype.activate).not.toHaveBeenCalled();
    expect(raw()).toBe(start + token + " ok");
    session.paste?.(token);
    expect(onData).toHaveBeenCalledExactlyOnceWith(token);
    session.setDisplayMask?.(undefined);
    await vi.waitFor(() => expect(text()).toBe(raw()));
    expect(WebglAddon.prototype.activate).toHaveBeenCalledOnce();
  });

  it("recomputes earlier wraps after cursor edits, reflow and identity changes", async () => {
    const { terminal, text, raw } = openTerminal();
    terminal.resize(11, 6);
    session.appendOutput?.("see name#example.test ok\r\n");
    await vi.waitFor(() => expect(text()).toContain("see name#"));
    session.appendOutput?.("\u001b[1;9H@\u001b[4;1H");
    await vi.waitFor(() => expect(text()).toBe("see " + "•".repeat(17) + " ok"));
    terminal.resize(14, 6);
    expect(text()).toBe("see " + "•".repeat(17) + " ok");
    session.setDisplayMask?.({ enabled: true, identities: ["see"] });
    expect(text()).toBe("••• " + "•".repeat(17) + " ok");
    expect(raw()).toBe("see name@example.test ok");
    session.replaceOutput?.("safe replacement\r\n");
    await vi.waitFor(() => expect(text()).toBe("safe replacement"));
  });

  it("distinguishes an erased wrap boundary from the padding before a wide glyph", async () => {
    const { terminal, text } = openTerminal();
    terminal.resize(10, 8);
    session.setDisplayMask?.({ enabled: true, identities: ["A東京"] });
    const token = "ghp_abcdefghijklmnopqrst";
    // Erasing X leaves a real word boundary before the token. The empty
    // last column after A exists only because 東 needs two columns.
    session.appendOutput?.(
      "123456789X" + token + "\r\n1234567 A東京\r\n\u001b[1;10H\u001b[X\u001b[8;1H",
    );
    await vi.waitFor(() => expect(text()).toBe("123456789" + "•".repeat(24) + "1234567 •••••"));
  });

  it("classifies the active screen again when a full-screen program returns to the shell", async () => {
    const { terminal, text, raw } = openTerminal("shell 192.0.2.1\r\n");
    await vi.waitFor(() => expect(text()).toBe("shell " + "•".repeat(9)));
    session.appendOutput?.("\u001b[?1049h\u001b[Happ user@machine\r\n", "live");
    await vi.waitFor(() => expect(text()).toBe("app " + "•".repeat(12)));
    expect(terminal.buffer.active.type).toBe("alternate");
    expect(raw()).toBe("app user@machine");
    session.appendOutput?.("\u001b[?1049l", "live");
    await vi.waitFor(() => expect(text()).toBe("shell " + "•".repeat(9)));
    expect(terminal.buffer.active.type).toBe("normal");
    expect(raw()).toBe("shell 192.0.2.1");
  });

  it("protects even the synchronous resize when WebGL hands the screen back to xterm", async () => {
    // Model the addon's disposal contract with the real DOM renderer. The
    // resize draws before disposal returns, so cleaning up afterwards leaks.
    const canvas = document.createElement("canvas");
    vi.spyOn(WebglAddon.prototype, "dispose").mockImplementationOnce(() => {
      const core = (
        terminal as Terminal & {
          readonly _core: {
            readonly _createRenderer: () => unknown;
            readonly _renderService: {
              readonly setRenderer: (renderer: unknown) => void;
              readonly handleResize: (columns: number, rows: number) => void;
            };
          };
        }
      )._core;
      canvas.remove();
      core._renderService.setRenderer(core._createRenderer());
      core._renderService.handleResize(terminal.cols, terminal.rows);
    });
    const { host, terminal, text } = openTerminal("ok user@machine\r\n", false);
    await vi.waitFor(() => expect(text()).toBe("ok user@machine"));
    host.querySelector(".xterm-screen")?.append(canvas);
    const observe = new MutationObserver(() => {});
    observe.observe(host, { childList: true, subtree: true });
    session.setDisplayMask?.(enabled);
    expect(host.querySelector("canvas")).toBeNull();
    expect(text()).toBe("ok " + "•".repeat(12));
    for (const record of observe.takeRecords()) {
      for (const node of record.addedNodes) expect(node.textContent).not.toContain("user@machine");
    }
    observe.disconnect();
  });

  it("keeps OSC link destinations out of titles and masks direct hover repaints", async () => {
    const uri = "https://machine.test/private";
    const { host, text } = openTerminal(
      "\u001b]8;;" + uri + "\u0007user@machine\u001b]8;;\u0007\r\n",
      false,
    );
    const screen = host.querySelector(".xterm-screen");
    const hover = () =>
      screen?.dispatchEvent(new MouseEvent("mousemove", { clientX: 12, clientY: 8 }));
    await vi.waitFor(() => expect(text()).toBe("user@machine"));
    hover();
    expect(host.title).toBe(uri);
    session.setDisplayMask?.(enabled);
    expect(host.title).toBe("");
    screen?.dispatchEvent(new MouseEvent("mouseleave"));
    hover();
    expect(host.title).toBe("");
    expect(text()).toBe("•".repeat(12));
  });

  it("withholds a screen if releasing the renderer left a canvas behind", async () => {
    const { host, text, raw } = openTerminal("user@machine\r\n", false);
    await vi.waitFor(() => expect(text()).toBe("user@machine"));
    host.querySelector(".xterm-screen")?.append(document.createElement("canvas"));
    session.setDisplayMask?.(enabled);
    expect(host.querySelector("canvas")).toBeNull();
    expect(host.textContent).toBe("••••");
    session.appendOutput?.("ok\r\n");
    await vi.waitFor(() => expect(raw()).toBe("user@machineok"));
    session.setDisplayMask?.(undefined);
    await vi.waitFor(() => expect(text()).toBe(raw()));
  });

  it("projects the retained buffer before scrolling and keeps the selection and history", async () => {
    const { host, terminal, text, raw } = openTerminal("", false);
    terminal.resize(20, 3);
    const lines = [
      "before",
      "-----BEGIN PRIVATE KEY-----",
      "private payload",
      "-----END PRIVATE KEY-----",
      "after",
      "user@machine",
      "done",
    ];
    session.appendOutput?.(lines.join("\r\n") + "\r\n", "history");
    await vi.waitFor(() => expect(text()).toContain("user@machine"));
    const original = raw();
    terminal.select(0, terminal.buffer.active.viewportY, 12);
    expect(session.readSelection?.()).toBe("user@machine");
    host.title = "https://machine.test";
    session.setDisplayMask?.(enabled);
    expect(host.title).toBe("");
    expect(text()).toBe("•".repeat(12) + "done");
    expect(session.readSelection?.()).toBe("user@machine");
    terminal.scrollToLine(3);
    await vi.waitFor(() => expect(text()).toBe("•".repeat(40)));
    terminal.scrollToTop();
    await vi.waitFor(() => expect(text()).toBe("before" + "•".repeat(27)));
    session.setDisplayMask?.({ enabled: false });
    await vi.waitFor(() => expect(text()).toBe(lines.slice(0, 2).join("")));
    expect(terminal.buffer.active.viewportY).toBe(0);
    expect(raw()).toBe(original);
  });

  it("withholds a wrapped prefix lost to scrollback trimming and an over-budget buffer", async () => {
    const { terminal, raw, text } = openTerminal();
    terminal.resize(12, 3);
    session.setScrollback?.(0);
    session.appendOutput?.("token=123456sensitive\r\nend\r\n");
    await vi.waitFor(() => expect(raw()).toBe("sensitiveend"));
    await vi.waitFor(() => expect(text()).toBe("•".repeat(9) + "end"));
    session.setScrollback?.(15_000);
    session.replaceOutput?.("x".repeat(131_073) + "\r\ntail\r\n");
    await vi.waitFor(() => expect(raw().endsWith("tail")).toBe(true));
    await vi.waitFor(() => expect(text()).toBe("•".repeat(12)));
    session.setDisplayMask?.(undefined);
    await vi.waitFor(() => expect(text()).toContain("tail"));
  });

  it("withholds wrapped tokens whose boundary is an invisible character", async () => {
    const { terminal, text, raw } = openTerminal();
    terminal.resize(14, 5);
    session.appendOutput?.("\x1b[8mX\x1b[28mghp_abcdefghijklmnopqrst\r\nsafe\r\n");
    await vi.waitFor(() => expect(text()).toContain("safe"));
    expect(text()).not.toMatch(/ghp_|abcd|mnop/u);
    expect(raw()).toBe("Xghp_abcdefghijklmnopqrstsafe");
  });

  it.each([
    ["normal", "-----BEGIN PRIVATE KEY-----", "-----END PRIVATE KEY-----"],
    ["alternate", "-----BEGIN OPENSSH PRIVATE KEY-----", "-----END OPENSSH PRIVATE KEY-----"],
    ["normal", "PuTTY-User-Key-File-3: test", "Private-MAC: projected"],
  ])(
    "remembers unfinished key blocks after trimming on the %s screen (%s)",
    async (screen, start, end) => {
      const { terminal, text, raw } = openTerminal();
      const mode = screen === "alternate" ? "\x1b[?1049h\x1b[H" : "";
      if (!mode) {
        terminal.resize(40, 4);
        session.setScrollback?.(0);
      }
      session.appendOutput?.(
        mode +
          start +
          "\r\n".repeat(terminal.rows - 3) +
          "first payload\r\nsecond payload\r\nthird payload\r\n",
        "live",
      );
      await vi.waitFor(() => expect(raw()).toBe("first payloadsecond payloadthird payload"));
      await vi.waitFor(() => expect(text()).toContain("••••"));
      expect(text()).not.toContain("payload");
      session.setDisplayMask?.(undefined);
      await vi.waitFor(() => expect(text()).toContain("first payload"));
      session.setDisplayMask?.(enabled);
      expect(text()).not.toContain("payload");
      session.appendOutput?.(end + "\r\nafter\r\n", "live");
      await vi.waitFor(() => expect(text()).toContain("after"));
      expect(text()).not.toMatch(/payload|projected/);
    },
  );

  it.each([
    [12, "\r\n", "-----BEGIN PRIVATE KEY-----"],
    [40, "\x1bE", "-----BEGIN PRIVATE KEY-----"],
    [40, "\r\x1bD", "-----BEGIN PRIVATE KEY-----"],
    [40, "\r\n", "-----BEGIN\x1b[8mX\x1b[28mPRIVATE KEY-----"],
  ] as const)("tracks a key across a %i-column screen with %j", async (width, newline, header) => {
    const { terminal, text, raw } = openTerminal();
    terminal.resize(width, 3);
    session.setScrollback?.(0);
    session.appendOutput?.([header, "payload", "more", ""].join(newline), "live");
    await vi.waitFor(() => expect(raw()).toBe("payloadmore"));
    await vi.waitFor(() => expect(text()).toContain("••••"));
    expect(text()).not.toMatch(/payload|more/);
    // Expand so the entire closing delimiter can be read unambiguously.
    if (width < 40) terminal.resize(40, 4);
    session.appendOutput?.("-----END PRIVATE KEY-----\r\nafter\r\n");
    await vi.waitFor(() => expect(text()).toContain("after"));
    expect(text()).not.toContain("payload");
  });

  it("keeps the tail of a private key hidden after its header scrolls out of retention", async () => {
    const { terminal, text, raw } = openTerminal();
    terminal.resize(40, 4);
    session.setScrollback?.(0);
    session.appendOutput?.(
      "-----BEGIN PRIVATE KEY-----\r\npayload\r\n-----END PRIVATE KEY-----\r\n",
    );
    await vi.waitFor(() => expect(text()).toBe("•".repeat(59)));
    session.appendOutput?.("done\r\n");
    await vi.waitFor(() => expect(raw()).toBe("payload-----END PRIVATE KEY-----done"));
    await vi.waitFor(() => expect(text()).toBe("•".repeat(32) + "done"));
  });
});
