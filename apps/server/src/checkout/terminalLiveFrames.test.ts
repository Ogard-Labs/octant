import { MAX_CODE_TERMINAL_LIVE_FRAME_BYTES, type CodeTerminalId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { liveFramesOf, splitByUtf8Bytes } from "./terminalLiveFrames";
import { TerminalService } from "./terminalService";

const terminalId = "55555555-5555-4555-8555-555555555555" as CodeTerminalId;
const bytes = (value: string) => Buffer.byteLength(value, "utf8");

describe("live terminal frames", () => {
  it.each([
    ["ASCII", "a", 1],
    ["CJK", "界", 3],
    ["emoji", "😀", 4],
  ])("splits %s output at the byte bound without cutting a character", (_name, unit, width) => {
    // One character more than fits, so the boundary lands exactly on a split.
    const count = Math.floor(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES / width) + 1;
    const text = unit.repeat(count);

    const pieces = splitByUtf8Bytes(text, MAX_CODE_TERMINAL_LIVE_FRAME_BYTES);

    expect(pieces.length).toBe(2);
    expect(pieces.join("")).toBe(text);
    for (const piece of pieces) {
      expect(bytes(piece)).toBeLessThanOrEqual(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES);
      expect(Buffer.from(piece, "utf8").toString("utf8")).toBe(piece);
    }
  });

  it("keeps a surrogate pair whole when it straddles the bound", () => {
    const text = `ab${"😀".repeat(3)}c`;

    const pieces = splitByUtf8Bytes(text, 7);

    // Two ASCII bytes and one emoji fill 6 of 7; no second emoji fits after it.
    expect(pieces).toEqual(["ab😀", "😀", "😀c"]);
    expect(pieces.every((piece) => !/[\ud800-\udbff]$/.test(piece))).toBe(true);
  });

  it("numbers each frame by where it ends so a window can resume after any of them", () => {
    const text = "界".repeat(50_000);
    const end = 1_000 + text.length;

    const frames = liveFramesOf({
      terminalId,
      text,
      replace: true,
      characters: end,
      state: "exited",
      exitCode: 4,
    });

    expect(frames.length).toBe(3);
    expect(frames.map((frame) => frame.replace)).toEqual([true, false, false]);
    expect(frames.every((frame) => bytes(frame.text) <= MAX_CODE_TERMINAL_LIVE_FRAME_BYTES)).toBe(
      true,
    );
    expect(frames.map((frame) => frame.text).join("")).toBe(text);
    let position = end - text.length;
    for (const frame of frames) {
      position += frame.text.length;
      expect(frame.characters).toBe(position);
    }
    expect(frames.at(-1)?.characters).toBe(end);
    // Only the last frame says the shell ended; a window stops reading there.
    expect(frames.map((frame) => frame.state)).toEqual(["running", "running", "exited"]);
    expect(frames.at(-1)?.exitCode).toBe(4);
    expect(frames[0]).not.toHaveProperty("exitCode");
  });

  it("keeps every piece of catch-up, replacement and final output ineligible for live actions", () => {
    const text = "x".repeat(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES + 1);
    for (const flags of [
      { live: false, replace: false, state: "running" },
      { live: true, replace: true, state: "running" },
      { live: true, replace: false, state: "exited" },
    ] as const) {
      const frames = liveFramesOf({ terminalId, text, characters: text.length, ...flags });
      expect(frames.map((frame) => frame.live)).toEqual([undefined, undefined]);
    }
  });

  it("does not count the truncation notice it prepends toward the offsets", () => {
    const notice = "[Octant terminal output truncated]\n";
    const real = "界".repeat(50_000);
    const end = 5_000_000;

    const frames = liveFramesOf({
      terminalId,
      text: notice + real,
      replace: true,
      characters: end,
      state: "running",
    });

    // The notice is not the terminal's output, so the first frame has consumed
    // only the real characters it carries.
    const consumed = (frames[0]?.text.length ?? 0) - notice.length;
    expect(frames[0]?.characters).toBe(end - real.length + consumed);
    expect(frames.at(-1)?.characters).toBe(end);
  });

  it("still sends one frame for a publish that carries only a state change", () => {
    expect(
      liveFramesOf({ terminalId, text: "", replace: false, characters: 9, state: "interrupted" }),
    ).toEqual([{ terminalId, text: "", replace: false, characters: 9, state: "interrupted" }]);
  });

  it("a live frame names the running program and not the shell", async () => {
    vi.useFakeTimers();
    try {
      let foreground = "zsh";
      const service = new TerminalService({
        port: {
          start: () => ({
            write: vi.fn(),
            resize: vi.fn(),
            close: vi.fn(async () => undefined),
            onData: () => () => undefined,
            onExit: () => () => undefined,
            pause: vi.fn(),
            resume: vi.fn(),
            receiptReady: Promise.resolve(),
            runningProgram: () => foreground,
          }),
        },
        inheritedEnvironment: {},
        credentials: { resolve: async () => "" },
      });
      await service.launch({
        terminalId: "terminal-1",
        shell: "/bin/zsh",
        cwd: "/repo",
        stateScope: "repo_test",
        columns: 80,
        rows: 24,
        credentialReferences: [],
      });
      const frames = () =>
        liveFramesOf({
          terminalId,
          text: "x".repeat(MAX_CODE_TERMINAL_LIVE_FRAME_BYTES + 1),
          replace: false,
          characters: MAX_CODE_TERMINAL_LIVE_FRAME_BYTES + 1,
          state: "running",
          runningProgram: service.runningProgram("terminal-1"),
        });

      // At the prompt the shell is in the foreground, so nothing is named.
      expect(frames().map((frame) => frame.runningProgram)).toEqual([undefined, undefined]);

      foreground = "/opt/homebrew/bin/vim";
      vi.advanceTimersByTime(1_000);
      expect(frames().map((frame) => frame.runningProgram)).toEqual(["vim", "vim"]);

      // A frame that says the shell ended names nothing.
      expect(
        liveFramesOf({
          terminalId,
          text: "",
          replace: false,
          characters: 0,
          state: "exited",
          exitCode: 0,
          runningProgram: "vim",
        })[0]?.runningProgram,
      ).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
