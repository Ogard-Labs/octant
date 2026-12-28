// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppState, type AppStateStatus } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { expect, it, vi } from "vitest";
import { type ComposerVoice, useVoiceDictation } from "./useVoiceDictation";
import { appendTranscript } from "./voiceDictation";

const recorder = vi.hoisted(() => ({
  available: true,
  start: vi.fn(async () => ({ status: "recording" as "recording" | "denied" })),
  discard: vi.fn(async () => undefined),
}));
vi.mock("./expoVoiceRecorder", () => ({ useExpoVoiceRecorder: () => recorder }));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ hosts: [{ hostId: "studio", label: "Studio" }] }),
}));

it("keeps an unsent reply across denied access, interruption and a changed voice on return", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const listeners = new Set<(state: AppStateStatus) => void>();
  let current: AppStateStatus = "active";
  vi.spyOn(AppState, "currentState", "get").mockImplementation(() => current);
  vi.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  const change = (state: AppStateStatus) =>
    act(async () => {
      current = state;
      listeners.forEach((listener) => listener(state));
    });
  const ready = { status: "ready", engine: "apple-speech" };
  let transcription: unknown = ready;
  const transport: MobileRemoteTransport = {
    hostId: "studio",
    authenticatedFetch: async (request) => {
      expect(request.method).toBe("GET");
      expect(request.path).toBe("/api/speech/status");
      return Response.json({
        transcription,
        synthesis: {
          status: "unconfigured",
          settingsTarget: { section: "voice", setting: "synthesis" },
        },
      });
    },
  };
  let draft = "Keep this unsent";
  let voice: ComposerVoice | undefined;
  function Composer() {
    voice = useVoiceDictation({
      transport,
      editable: true,
      appendToDraft: (text) => {
        draft = appendTranscript("thread:test", draft, text);
      },
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(async () => root.render(createElement(Composer)));
    expect(voice?.source).toBe("Studio · Apple Speech");
    await act(async () => voice?.onShowSource?.());
    expect(voice?.notice).toContain("Studio · Apple Speech");
    expect(recorder.start).not.toHaveBeenCalled();
    recorder.start.mockResolvedValueOnce({ status: "denied" });
    await act(async () => voice?.onPress());
    expect(voice?.notice).toContain("Allow microphone access");
    expect(draft).toBe("Keep this unsent");
    await act(async () => voice?.onPress());
    expect(voice?.state).toBe("recording");
    await change("background");
    expect(recorder.discard).toHaveBeenCalledOnce();
    await change("active");
    expect(voice?.notice).toContain("Dictation interrupted");
    expect(draft).toBe("Keep this unsent");
    await change("inactive");
    transcription = {
      status: "unavailable",
      reason: "Voice was disabled.",
      settingsTarget: { section: "voice", setting: "transcription" },
    };
    await change("active");
    expect(voice?.unavailable).toBe(true);
    expect(voice?.notice).toContain("Studio · Voice was disabled.");
    await act(async () => voice?.onPress());
    expect(recorder.start).toHaveBeenCalledTimes(2);
    expect(draft).toBe("Keep this unsent");
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
