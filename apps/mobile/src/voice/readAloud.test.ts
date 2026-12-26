import type { MobileSynthesisResult } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import { ReadAloud, type ReadAloudView } from "./readAloud";
import type { ReadAloudPlayerPort, ReadAloudPlayback } from "./readAloudPlayerPort";

type Play = {
  readonly audio: Uint8Array;
  readonly started: () => void;
  readonly finish: (result: ReadAloudPlayback) => void;
};

/** Two sentence-sized paragraphs that together need two requests. */
const longReply =
  `${"First part reads on. ".repeat(130)}${"Second part reads on. ".repeat(130)}`.trim();

function fixture(
  options: {
    readonly synthesize?: (text: string, signal: AbortSignal) => Promise<MobileSynthesisResult>;
    readonly available?: boolean;
    readonly speed?: () => number;
  } = {},
) {
  const plays: Play[] = [];
  const player: ReadAloudPlayerPort = {
    available: options.available ?? true,
    play: vi.fn(
      (audio, _mediaType, onStarted) =>
        new Promise<ReadAloudPlayback>((resolve) => {
          plays.push({ audio, started: onStarted, finish: resolve });
        }),
    ),
    stop: vi.fn(async () => {
      for (const play of plays.splice(0)) play.finish("stopped");
    }),
  };
  const asked: Array<{ text: string; signal: AbortSignal }> = [];
  const synthesize = vi.fn(async (text: string, signal: AbortSignal) => {
    asked.push({ text, signal });
    return options.synthesize === undefined
      ? ({
          status: "audio",
          audio: Uint8Array.from([asked.length]),
          mediaType: "audio/mpeg",
        } as const)
      : options.synthesize(text, signal);
  });
  const views: ReadAloudView[] = [];
  const notices: Array<string | undefined> = [];
  const readAloud = new ReadAloud({
    player,
    speed: options.speed ?? (() => 1),
    synthesize,
    onChange: (view, notice) => {
      views.push(view);
      notices.push(notice);
    },
  });
  return { readAloud, player, plays, asked, views, notices, synthesize };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reading a reply aloud on the phone", () => {
  it("plays a reply's pieces in order, asking for the next only once the previous plays", async () => {
    const { readAloud, plays, asked, views } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", `**${longReply}**`);
    await tick();
    expect(asked).toHaveLength(1);
    expect(views.at(-1)).toEqual({ kind: "loading", messageKey: "reply-1" });
    // Nothing more is asked for while the first piece is still being fetched.
    expect(plays).toHaveLength(1);

    plays[0]?.started();
    await tick();
    expect(views.at(-1)).toEqual({ kind: "speaking", messageKey: "reply-1" });
    expect(asked).toHaveLength(2);
    expect(plays).toHaveLength(1);
    for (const piece of asked) {
      expect(piece.text.length).toBeLessThanOrEqual(4_096);
      expect(piece.text).not.toContain("*");
    }

    plays[0]?.finish("ended");
    await tick();
    expect(plays).toHaveLength(2);
    expect(Array.from(plays[1]?.audio ?? [])).toEqual([2]);
    plays[1]?.started();
    plays[1]?.finish("ended");
    await tick();
    expect(asked).toHaveLength(2);
    expect(views.at(-1)).toEqual({ kind: "idle" });
  });

  it("ends a piece where a paragraph of the reply ends rather than mid-paragraph", async () => {
    const first = "The first paragraph reads on. ".repeat(50).trim();
    const second = "The second paragraph reads on. ".repeat(120).trim();
    const { readAloud, asked } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", `${first}\n\n${second}`);
    await tick();
    expect(asked[0]?.text).toBe(first);
  });

  it("stops playback and the pending request on Stop and when the app leaves the foreground", async () => {
    let release: (result: MobileSynthesisResult) => void = () => undefined;
    const { readAloud, player, plays, asked, views } = fixture({
      synthesize: () =>
        new Promise<MobileSynthesisResult>((resolve) => {
          release = resolve;
        }),
    });
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "A short reply.");
    await tick();
    expect(asked).toHaveLength(1);
    await readAloud.stop();
    expect(asked[0]?.signal.aborted).toBe(true);
    expect(player.stop).toHaveBeenCalled();
    release({ status: "audio", audio: Uint8Array.from([1]), mediaType: "audio/mpeg" });
    await tick();
    expect(plays).toHaveLength(0);
    expect(views.at(-1)).toEqual({ kind: "idle" });

    // While a reply plays, the host going not-ready (as on leaving the
    // foreground) stops it and offers nothing.
    const playing = fixture();
    playing.readAloud.setReady(true);
    void playing.readAloud.speak("reply-2", "Another reply.");
    await tick();
    playing.plays[0]?.started();
    await tick();
    playing.readAloud.setReady(false);
    await tick();
    expect(playing.player.stop).toHaveBeenCalled();
    expect(playing.views.at(-1)).toEqual({ kind: "hidden" });
  });

  it("offers nothing and refuses to start while held, and a hold stops the reply playing", async () => {
    // Held while the microphone records (one audio session) or a page covers
    // the thread (no Stop in sight).
    const { readAloud, player, plays, asked, views } = fixture();
    readAloud.setReady(true);
    readAloud.setHeld(true);
    expect(views.at(-1)).toEqual({ kind: "hidden" });
    await readAloud.speak("reply-1", "A short reply.");
    expect(asked).toHaveLength(0);
    expect(plays).toHaveLength(0);
    readAloud.setHeld(false);
    expect(views.at(-1)).toEqual({ kind: "idle" });

    void readAloud.speak("reply-2", "Another reply.");
    await tick();
    plays[0]?.started();
    await tick();
    expect(views.at(-1)).toEqual({ kind: "speaking", messageKey: "reply-2" });
    readAloud.setHeld(true);
    await tick();
    expect(player.stop).toHaveBeenCalled();
    expect(views.at(-1)).toEqual({ kind: "hidden" });

    // Dictation starting while a new reply is still being set up.
    readAloud.setHeld(false);
    const before = asked.length;
    void readAloud.speak("reply-3", "A third reply.");
    readAloud.setHeld(true);
    await tick();
    expect(asked).toHaveLength(before);
    expect(views.at(-1)).toEqual({ kind: "hidden" });
  });

  it("shows the computer's refusal and plays nothing", async () => {
    const { readAloud, plays, views, notices } = fixture({
      synthesize: async () => ({
        status: "refused",
        category: "rate-limited",
        message: "This device has used its read-aloud allowance for now. Try again later.",
        retryAfterMs: 600_000,
      }),
    });
    readAloud.setReady(true);
    await readAloud.speak("reply-1", "Please read this.");
    expect(plays).toHaveLength(0);
    expect(views.at(-1)).toEqual({ kind: "idle" });
    expect(notices.at(-1)).toBe(
      "This device has used its read-aloud allowance for now. Try again later. You can listen again in about 10 minutes.",
    );
  });

  it("says when the audio could not be played and goes quiet", async () => {
    const { readAloud, plays, views, notices } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "Please read this.");
    await tick();
    plays[0]?.finish("failed");
    await tick();
    expect(views.at(-1)).toEqual({ kind: "idle" });
    expect(notices.at(-1)).toBe("The audio could not be played.");
  });

  it("abandons the request for the next piece when a piece cannot be played", async () => {
    const { readAloud, plays, asked } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", longReply);
    await tick();
    plays[0]?.started();
    await tick();
    expect(asked).toHaveLength(2);
    expect(asked[1]?.signal.aborted).toBe(false);
    plays[0]?.finish("failed");
    await tick();
    expect(asked[1]?.signal.aborted).toBe(true);
  });

  it("reads each piece at the speed chosen when it starts", async () => {
    let speed = 1.25;
    const { player, plays, readAloud } = fixture({ speed: () => speed });
    readAloud.setReady(true);
    void readAloud.speak("reply-1", longReply);
    await tick();
    speed = 2;
    plays[0]?.started();
    plays[0]?.finish("ended");
    await tick();
    expect(vi.mocked(player.play).mock.calls.map((call) => call[3])).toEqual([1.25, 2]);
  });

  it("offers nothing while the host does not report read-aloud ready", async () => {
    const { readAloud, synthesize } = fixture();
    expect(readAloud.view()).toEqual({ kind: "hidden" });
    await readAloud.speak("reply-1", "Please read this.");
    expect(synthesize).not.toHaveBeenCalled();
    readAloud.setReady(true);
    expect(readAloud.view()).toEqual({ kind: "idle" });

    const noPlayer = fixture({ available: false });
    noPlayer.readAloud.setReady(true);
    expect(noPlayer.readAloud.view()).toEqual({ kind: "hidden" });
  });
});
