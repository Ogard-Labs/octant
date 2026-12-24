import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FakeMediaRecorder,
  installFakeVoiceLevel,
  uninstallFakeMicrophone,
} from "./speechTestSupport";
import { useVoiceRecorder } from "./voiceRecorder";

afterEach(() => {
  uninstallFakeMicrophone();
});

/** A microphone whose permission prompt only settles when the test says so. */
function installDeferredMicrophone() {
  FakeMediaRecorder.instances = [];
  const stopTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
  let grant: () => void = () => undefined;
  const granted = new Promise<void>((resolve) => {
    grant = resolve;
  });
  const getUserMedia = vi.fn(async () => {
    await granted;
    return stream;
  });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  return { getUserMedia, stopTrack, grant: () => grant() };
}

function installMicrophone() {
  FakeMediaRecorder.instances = [];
  const stopTrack = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream;
  const getUserMedia = vi.fn(async () => stream);
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia },
  });
  return { getUserMedia, stopTrack };
}

describe("useVoiceRecorder", () => {
  it("opens one microphone when a second start arrives while permission is pending", async () => {
    const { getUserMedia, grant } = installDeferredMicrophone();
    const { result } = renderHook(() => useVoiceRecorder());

    await act(async () => {
      const first = result.current.start();
      const second = result.current.start();
      grant();
      await Promise.all([first, second]);
    });

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeMediaRecorder.instances).toHaveLength(1);
    expect(result.current.state.kind).toBe("recording");
  });

  it("releases a microphone that arrives after the recorder was cancelled", async () => {
    const { stopTrack, grant } = installDeferredMicrophone();
    const { result } = renderHook(() => useVoiceRecorder());

    await act(async () => {
      const pending = result.current.start();
      result.current.cancel();
      grant();
      await pending;
    });

    expect(FakeMediaRecorder.instances).toHaveLength(0);
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(result.current.state.kind).toBe("idle");
  });

  it("hands the same clip to both callers when stop is pressed twice", async () => {
    installMicrophone();
    const { result } = renderHook(() => useVoiceRecorder());
    await act(async () => {
      await result.current.start();
    });

    let clips: ReadonlyArray<unknown> = [];
    await act(async () => {
      clips = await Promise.all([result.current.stop(), result.current.stop()]);
    });

    expect(clips[0]).toBeDefined();
    expect(clips[1]).toBe(clips[0]);
    expect(result.current.state.kind).toBe("idle");
  });
});

describe("the level of a recording", () => {
  async function recordAndListen() {
    installMicrophone();
    const level = installFakeVoiceLevel();
    const hook = renderHook(() => useVoiceRecorder());
    await act(async () => {
      await hook.result.current.start();
    });
    hook.result.current.listen(vi.fn());
    expect(level.readers.map((reader) => reader.closed)).toEqual([false]);
    return { ...hook, level };
  }

  it("is read from the stream that is recorded, with no second microphone opened", async () => {
    const { getUserMedia } = installMicrophone();
    const level = installFakeVoiceLevel();
    const { result } = renderHook(() => useVoiceRecorder());
    expect(result.current.listen(vi.fn())).toBeUndefined();
    await act(async () => {
      await result.current.start();
    });
    result.current.listen(vi.fn());
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(level.readers[0]?.stream).toBe(FakeMediaRecorder.instances[0]?.stream);
  });

  it("stops being read when the recording stops, is cancelled or its composer goes away", async () => {
    const stopped = await recordAndListen();
    await act(async () => {
      await stopped.result.current.stop();
    });
    expect(stopped.level.readers.every((reader) => reader.closed)).toBe(true);

    const cancelled = await recordAndListen();
    act(() => cancelled.result.current.cancel());
    expect(cancelled.level.readers.every((reader) => reader.closed)).toBe(true);

    const left = await recordAndListen();
    left.unmount();
    expect(left.level.readers.every((reader) => reader.closed)).toBe(true);
  });
});

it("keeps what was said before the microphone was unplugged", async () => {
  installMicrophone();
  const { result } = renderHook(() => useVoiceRecorder());
  await act(async () => {
    await result.current.start();
  });
  // The encoder ends by itself, with nobody waiting for its clip.
  act(() => FakeMediaRecorder.instances[0]?.stop());

  let clip: Awaited<ReturnType<typeof result.current.stop>>;
  await act(async () => {
    clip = await result.current.stop();
  });
  expect(clip?.audio.size).toBe(5);
  expect(result.current.state.kind).toBe("idle");
});

describe("useVoiceRecorder with a chosen microphone", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("records from the chosen microphone", async () => {
    const { getUserMedia } = installMicrophone();
    localStorage.setItem("octant.voice-microphone.v1", "usb-headset");
    const { result } = renderHook(() => useVoiceRecorder());

    await act(async () => {
      await result.current.start();
    });

    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(getUserMedia.mock.calls[0]).toEqual([
      expect.objectContaining({
        audio: expect.objectContaining({ deviceId: { exact: "usb-headset" } }),
      }),
    ]);
    expect(result.current.state.kind).toBe("recording");
  });

  it("falls back to the system default when the chosen microphone is gone", async () => {
    const { getUserMedia } = installMicrophone();
    getUserMedia.mockImplementationOnce(async () => {
      const error = new Error("gone");
      error.name = "OverconstrainedError";
      throw error;
    });
    localStorage.setItem("octant.voice-microphone.v1", "unplugged");
    const { result } = renderHook(() => useVoiceRecorder());

    await act(async () => {
      await result.current.start();
    });

    expect(getUserMedia).toHaveBeenCalledTimes(2);
    const second = getUserMedia.mock.calls[1] as unknown as [MediaStreamConstraints];
    expect(second[0].audio).not.toHaveProperty("deviceId");
    expect(result.current.state.kind).toBe("recording");
  });
});
