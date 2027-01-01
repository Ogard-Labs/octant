import type { MobileSynthesisResult } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import { ReadAloud, type ReadAloudView } from "./readAloud";
import { voiceProblem } from "./voiceSource";
import { READ_ALOUD_COPY } from "./readAloudCopy";
import { awaitReadingClaim, claimReading, parkReading } from "./readAloudParking";
import type { ReadAloudPlayerPort, ReadAloudPlayback } from "./readAloudPlayerPort";

type Play = {
  readonly paused: (paused: boolean) => void;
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
    readonly title?: () => Promise<string>;
  } = {},
) {
  const plays: Play[] = [];
  const player: ReadAloudPlayerPort = {
    available: options.available ?? true,
    play: vi.fn(
      (audio, _mediaType, onStarted, _speed, onPaused) =>
        new Promise<ReadAloudPlayback>((resolve) => {
          plays.push({ audio, started: onStarted, paused: onPaused, finish: resolve });
        }),
    ),
    pause: vi.fn(() => plays.at(-1)?.paused(true)),
    resume: vi.fn(() => plays.at(-1)?.paused(false)),
    name: vi.fn(),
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
    ...(options.title === undefined ? {} : { title: options.title }),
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

  it("stops playback and the pending request on Stop, and reads on when the computer cannot be asked", async () => {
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

    // While a reply plays, the host going not-ready (as when the app's lock
    // ends the connection) leaves what is held to be read, and offers no more.
    const playing = fixture();
    playing.readAloud.setReady(true);
    void playing.readAloud.speak("reply-2", "Another reply.");
    await tick();
    playing.plays[0]?.started();
    await tick();
    playing.readAloud.setReady(false);
    await tick();
    expect(playing.views.at(-1)).toEqual({ kind: "speaking", messageKey: "reply-2" });
    playing.plays[0]?.finish("ended");
    await tick();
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

  it("pauses and resumes the piece being read, from the app or from the phone's own controls", async () => {
    const { readAloud, player, plays, views } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "A short reply.");
    await tick();
    // Nothing is heard yet, so there is nothing to pause.
    readAloud.pause();
    expect(player.pause).not.toHaveBeenCalled();
    plays[0]?.started();
    readAloud.pause();
    expect(player.pause).toHaveBeenCalledOnce();
    expect(views.at(-1)).toEqual({ kind: "paused", messageKey: "reply-1" });
    readAloud.resume();
    expect(player.resume).toHaveBeenCalledOnce();
    expect(views.at(-1)).toEqual({ kind: "speaking", messageKey: "reply-1" });
    // The lock screen acts on the player, which tells of it.
    plays[0]?.paused(true);
    expect(views.at(-1)).toEqual({ kind: "paused", messageKey: "reply-1" });
    await readAloud.stop();
    expect(views.at(-1)).toEqual({ kind: "idle" });
  });

  it("holds three pieces ahead, one request at a time, and says when they ran out behind the lock", async () => {
    let connected = true;
    let open = 0;
    let most = 0;
    const { readAloud, player, plays, asked, views, notices } = fixture({
      synthesize: async () => {
        open += 1;
        most = Math.max(most, open);
        await tick();
        open -= 1;
        return connected
          ? { status: "audio", audio: Uint8Array.from([1]), mediaType: "audio/mpeg" }
          : { status: "refused", category: "unavailable", message: "Not reached." };
      },
    });
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "One sentence reads on. ".repeat(1_200));
    await vi.waitFor(() => expect(plays).toHaveLength(1));
    expect(asked).toHaveLength(1);
    plays[0]?.started();
    await vi.waitFor(() => expect(asked).toHaveLength(4));
    await tick();
    await tick();
    expect(asked).toHaveLength(4);
    expect(most).toBe(1);

    connected = false;
    readAloud.setReady(false);
    readAloud.setAway(true);
    for (let piece = 0; piece < 4; piece += 1) {
      await vi.waitFor(() => expect(plays).toHaveLength(piece + 1));
      plays[piece]?.started();
      plays[piece]?.finish("ended");
    }
    await vi.waitFor(() => expect(views.at(-1)).toEqual({ kind: "hidden" }));
    expect(player.play).toHaveBeenCalledTimes(4);
    expect(notices.at(-1)).toBe(READ_ALOUD_COPY.ranOut);
  });

  it("asks again for a piece the lock kept from it once the computer is back", async () => {
    let connected = false;
    const { readAloud, plays, asked } = fixture({
      synthesize: async () =>
        connected || asked.length === 1
          ? { status: "audio", audio: Uint8Array.from([1]), mediaType: "audio/mpeg" }
          : { status: "refused", category: "unavailable", message: "Not reached." },
    });
    readAloud.setReady(true);
    void readAloud.speak("reply-1", longReply);
    await tick();
    readAloud.setReady(false);
    plays[0]?.started();
    await tick();
    expect(asked).toHaveLength(2);
    connected = true;
    readAloud.setReady(true);
    await tick();
    expect(asked).toHaveLength(3);
    plays[0]?.finish("ended");
    await tick();
    expect(plays).toHaveLength(2);
  });

  it("names the reading by the thread only once that is allowed, and generically until then", async () => {
    let allow: (title: string) => void = () => undefined;
    const { readAloud, player } = fixture({
      title: () => new Promise((resolve) => (allow = resolve)),
    });
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "Private words.");
    await tick();
    expect(vi.mocked(player.name).mock.calls).toEqual([[READ_ALOUD_COPY.lockScreenReply]]);
    allow("Harbour plan");
    await tick();
    expect(player.name).toHaveBeenLastCalledWith("Harbour plan");
    await readAloud.stop();
    allow("Too late");
    expect(player.name).toHaveBeenCalledTimes(2);
  });
});

describe("a reply still being read when the app locks", () => {
  it("is taken back by its own thread, with the notice it ended on", async () => {
    const { readAloud, plays, player } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "A short reply.");
    await tick();
    plays[0]?.started();
    readAloud.setReady(false);
    parkReading("mac:chat:1", readAloud, 1.5);
    expect(claimReading("mac:chat:2")).toBeUndefined();
    expect(player.stop).toHaveBeenCalledTimes(1);
    const claimed = claimReading("mac:chat:1");
    expect(claimed).toBe(readAloud);
    const onChange = vi.fn();
    claimed?.bind({ speed: () => 1, synthesize: vi.fn(), onChange });
    expect(onChange).toHaveBeenCalledWith({ kind: "speaking", messageKey: "reply-1" }, undefined);
    expect(claimReading("mac:chat:1")).toBeUndefined();
  });

  it("ends when no thread takes it back after the app is unlocked", async () => {
    const { readAloud, plays } = fixture();
    readAloud.setReady(true);
    void readAloud.speak("reply-1", "A short reply.");
    await tick();
    plays[0]?.started();
    parkReading("mac:chat:1", readAloud, 1);
    vi.useFakeTimers();
    try {
      awaitReadingClaim();
      await vi.advanceTimersByTimeAsync(5_000);
    } finally {
      vi.useRealTimers();
    }
    expect(readAloud.reading).toBe(false);
  });

  it("hides read-aloud and surfaces the host's retirement refusal without sending audio requests", async () => {
    const retiredReason =
      "OpenAI retired gpt-4o-mini-tts on January 6, 2027. Choose another voice in Settings › Voice, images & video.";
    expect(
      voiceProblem({
        status: "unavailable",
        reason: retiredReason,
        settingsTarget: { section: "voice", setting: "synthesis" as never },
      }),
    ).toContain("January 6, 2027");

    const { readAloud, asked, notices } = fixture({
      synthesize: async () => ({
        status: "refused",
        category: "unavailable",
        message: retiredReason,
      }),
    });
    // When host status reports unavailable, mobile keeps ReadAloud hidden and sends nothing.
    readAloud.setReady(false);
    expect(readAloud.view()).toEqual({ kind: "hidden" });
    await readAloud.speak("reply-1", "Must not send.");
    expect(asked).toHaveLength(0);

    // Even if a request raced with the cutoff, the host's 412 refusal surfaces cleanly and stops.
    readAloud.setReady(true);
    await readAloud.speak("reply-1", "Racing cutoff.");
    expect(asked).toHaveLength(1);
    expect(notices.at(-1)).toContain("January 6, 2027");
  });
});
