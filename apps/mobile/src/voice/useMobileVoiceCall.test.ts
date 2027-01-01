// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { AppState, type AppStateStatus } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it, vi } from "vitest";
import {
  useMobileVoiceCall,
  type MobileCommittedReply,
  type MobileThreadVoiceCall,
} from "./useMobileVoiceCall";
import type { MobileVoiceRecorderPort } from "./voiceRecorderPort";

const mockPlayer = vi.hoisted(() => ({
  available: true,
  play: vi.fn(async (_audio: Uint8Array, _mediaType: string, onStarted: () => void) => {
    onStarted();
    return "ended" as const;
  }),
  pause: vi.fn(),
  resume: vi.fn(),
  name: vi.fn(),
  stop: vi.fn(async () => undefined),
}));

vi.mock("./expoReadAloudPlayer", () => ({
  createExpoReadAloudPlayer: () => mockPlayer,
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => ({ hosts: [{ hostId: "studio", label: "Studio" }] }),
}));

describe("useMobileVoiceCall hook", () => {
  it("speaks newly committed replies without replaying prior history, guards pending decisions, and tears down on background", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const listeners = new Set<(state: AppStateStatus) => void>();
    let currentState: AppStateStatus = "active";
    vi.spyOn(AppState, "currentState", "get").mockImplementation(() => currentState);
    vi.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });

    const synthesizeCalls: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "studio",
      authenticatedFetch: async (request) => {
        if (request.path === "/api/speech/status") {
          return Response.json({
            transcription: {
              status: "ready",
              providerInstanceId: "11111111-1111-4111-8111-111111111111",
              modelId: "voxtral-mini-transcribe-3-0",
            },
            synthesis: {
              status: "ready",
              providerInstanceId: "11111111-1111-4111-8111-111111111111",
              modelId: "voxtral-mini-tts-3-0",
              voice: "voice_3134",
            },
          });
        }
        if (request.path === "/api/speech/synthesis") {
          const body = JSON.parse(String(request.body ?? "{}")) as { text?: string };
          synthesizeCalls.push(body.text ?? "");
          return new Response(Uint8Array.from([1, 2, 3, 4]), {
            status: 200,
            headers: { "content-type": "audio/mpeg" },
          });
        }
        return new Response("not found", { status: 404 });
      },
    };

    const recorder: MobileVoiceRecorderPort = {
      available: true,
      start: vi.fn(async () => ({ status: "recording" as const })),
      stop: vi.fn(async () => ({
        status: "recorded" as const,
        clip: { audio: Uint8Array.from([0, 1, 2, 3]), mediaType: "audio/mp4" },
      })),
      discard: vi.fn(async () => undefined),
    };

    let call: MobileThreadVoiceCall | undefined;
    function Harness(props: {
      readonly pendingDecisions: number;
      readonly latestCommittedReply: MobileCommittedReply | undefined;
    }) {
      call = useMobileVoiceCall({
        transport,
        hostLabel: "Studio",
        threadTitle: "Release checks",
        actsAsHostPerson: true,
        permittedThread: true,
        onScreen: true,
        pendingDecisions: props.pendingDecisions,
        latestCommittedReply: props.latestCommittedReply,
        recorder,
        onSubmitTurn: async () => ({ status: "queued" }),
      });
      return null;
    }

    const root = createRoot(document.createElement("div"));
    try {
      // Mount with an already-existing reply in history.
      await act(async () => {
        root.render(
          createElement(Harness, {
            pendingDecisions: 0,
            latestCommittedReply: { key: "text:old-1", text: "Older history reply." },
          }),
        );
      });
      expect(call?.view.kind).toBe("idle");

      // Starting a call must NOT speak the pre-existing reply.
      await act(async () => {
        call?.startCall();
      });
      expect(call?.view.active).toBe(true);
      expect(synthesizeCalls).toEqual([]);

      // A newly committed reply arrives while the call is active -> spoken automatically!
      await act(async () => {
        root.render(
          createElement(Harness, {
            pendingDecisions: 0,
            latestCommittedReply: { key: "text:new-2", text: "All tests passed." },
          }),
        );
      });
      expect(synthesizeCalls).toEqual(["All tests passed."]);
      expect(mockPlayer.play).toHaveBeenCalledTimes(1);

      // An approval/question card arrives -> transitions to needs-you and blocks mic.
      await act(async () => {
        root.render(
          createElement(Harness, {
            pendingDecisions: 1,
            latestCommittedReply: { key: "text:new-2", text: "All tests passed." },
          }),
        );
      });
      expect(call?.view.kind).toBe("needs-you");
      await act(async () => {
        call?.startTurn();
      });
      expect(recorder.start).not.toHaveBeenCalled();

      // Backgrounding ends the call immediately with no auto-resume.
      await act(async () => {
        currentState = "background";
        listeners.forEach((listener) => listener("background"));
      });
      expect(call?.view.active).toBe(false);
      expect(mockPlayer.stop).toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
