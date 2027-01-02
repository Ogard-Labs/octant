import { describe, expect, it, vi } from "vitest";
import { createSpeechClient, SpeechClientFailure } from "./speechClient";

const compatibleId = "00000000-0000-4000-8000-00000000c001";

describe("createSpeechClient", () => {
  it("reads status and sends a clip as multipart with the window capability", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/speech/status")) {
        return new Response(
          JSON.stringify({
            transcription: { status: "ready", providerInstanceId: compatibleId, modelId: "w" },
            synthesis: {
              status: "unconfigured",
              settingsTarget: { section: "voice", setting: "synthesis" },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      expect(form.get("language")).toBe("en");
      expect((form.get("audio") as Blob).size).toBe(3);
      return new Response(JSON.stringify({ text: "hello" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const status = await client.status();
    expect(status.transcription.status).toBe("ready");
    expect(status.synthesis.status).toBe("unconfigured");

    const transcript = await client.transcribe({
      audio: new Blob([Uint8Array.from([1, 2, 3])], { type: "audio/wav" }),
      language: "en",
    });
    expect(transcript.text).toBe("hello");
    for (const call of fetch.mock.calls) {
      const headers = (call[1]?.headers ?? {}) as Record<string, string>;
      expect(headers["x-octant-window-capability"]).toBe("cap");
    }
  });

  it("reads the on-device engine and asks for its model in the language shown", async () => {
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      Response.json(
        init?.method === "POST"
          ? { status: "downloading", language: "fr-FR", fraction: 0 }
          : { status: "not-downloaded", language: "fr-FR" },
      ),
    );
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });
    expect(await client.localEngine("fr")).toEqual({ status: "not-downloaded", language: "fr-FR" });
    expect(await client.downloadLocalModel()).toMatchObject({ status: "downloading" });
    expect(fetch.mock.calls.map(([url, init]) => [String(url), init?.method])).toEqual([
      ["http://127.0.0.1:3100/api/speech/local-engine?language=fr", "GET"],
      ["http://127.0.0.1:3100/api/speech/local-engine", "POST"],
    ]);
  });

  it("carries the host's refusal category and Settings link on a failure", async () => {
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: (async () =>
        new Response(
          JSON.stringify({
            error: "Transcription is not configured.",
            category: "unconfigured",
            settingsTarget: { section: "voice", setting: "transcription" },
          }),
          { status: 412, headers: { "content-type": "application/json" } },
        )) as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const failure = await client
      .transcribe({ audio: new Blob([Uint8Array.from([1])]) })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SpeechClientFailure);
    expect(failure).toMatchObject({
      status: 412,
      category: "unconfigured",
      message: "Transcription is not configured.",
      settingsTarget: { section: "voice", setting: "transcription" },
    });
  });

  it("returns synthesized audio as a blob and refuses a non-audio body", async () => {
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { text: string };
        return body.text === "html"
          ? new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } })
          : new Response(Uint8Array.from([1, 2]), {
              status: 200,
              headers: { "content-type": "audio/mpeg" },
            });
      }) as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const audio = await client.synthesize({ text: "Hello", format: "mp3" });
    expect(audio.mediaType).toBe("audio/mpeg");
    expect(audio.bytes.size).toBe(2);

    await expect(client.synthesize({ text: "html" })).rejects.toMatchObject({
      category: "protocol",
    });
  });

  it("calls /api/speech/expressive for opt-in expressive playback and enforces audio output and abort cancellation", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe("http://127.0.0.1:3100/api/speech/expressive");
      const body = JSON.parse(String(init?.body)) as { text: string };
      if (body.text === "bad-type") {
        return new Response("not-audio", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (body.text === "abort-me") {
        controller.abort();
        throw new DOMException("Aborted", "AbortError");
      }
      return new Response(Uint8Array.from([82, 73, 70, 70]), {
        status: 200,
        headers: { "content-type": "audio/wav" },
      });
    });
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const audio = await client.synthesizeExpressive!({ text: "Expressive hello" });
    expect(audio.mediaType).toBe("audio/wav");
    expect(audio.bytes.size).toBe(4);

    await expect(client.synthesizeExpressive!({ text: "bad-type" })).rejects.toMatchObject({
      category: "protocol",
    });
    await expect(
      client.synthesizeExpressive!({ text: "abort-me", signal: controller.signal }),
    ).rejects.toMatchObject({ category: "interrupted" });
  });
  it("names an abort during the transcript body a cancellation", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      return new Response(
        new ReadableStream({
          start(stream) {
            stream.error(new DOMException("Aborted", "AbortError"));
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    await expect(
      client.transcribe({ audio: new Blob(["a"]), signal: controller.signal }),
    ).rejects.toMatchObject({ category: "interrupted" });
  });

  it("names an abort during the synthesis body a cancellation", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      return new Response(
        new ReadableStream({
          start(stream) {
            stream.error(new DOMException("Aborted", "AbortError"));
          },
        }),
        { status: 200, headers: { "content-type": "audio/mpeg" } },
      );
    });
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    await expect(
      client.synthesize({ text: "hello", signal: controller.signal }),
    ).rejects.toMatchObject({ category: "interrupted" });
  });

  it("names an abort while reading a failure body a cancellation", async () => {
    const controller = new AbortController();
    const fetch = vi.fn(async () => {
      controller.abort();
      return new Response(
        new ReadableStream({
          start(stream) {
            stream.error(new DOMException("Aborted", "AbortError"));
          },
        }),
        { status: 502, headers: { "content-type": "application/json" } },
      );
    });
    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const failure = await client
      .transcribe({ audio: new Blob(["a"]), signal: controller.signal })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SpeechClientFailure);
    expect((failure as SpeechClientFailure).category).toBe("interrupted");
  });

  it("serializes streaming audio frames in sequence order, drains before finish, and surfaces upload failures", async () => {
    const order: Array<string> = [];
    let releaseFirstFrame!: () => void;
    const firstFrameGate = new Promise<void>((resolve) => {
      releaseFirstFrame = resolve;
    });
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/speech/transcriptions/streams")) {
        return Response.json(
          { sessionId: "s-ord", route: "cloud", captureRevision: 1 },
          { status: 201 },
        );
      }
      if (url.endsWith("/events")) {
        return new Response(new ReadableStream({ start() {} }), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }
      if (url.endsWith("/frames")) {
        const seq = ((init?.headers ?? {}) as Record<string, string>)["x-octant-frame-seq"];
        order.push(`start:${seq}`);
        if (seq === "1") await firstFrameGate;
        order.push(`done:${seq}`);
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/finish")) {
        order.push("finish");
        return Response.json({ text: "ordered transcript" }, { status: 200 });
      }
      return new Response(null, { status: 204 });
    });

    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const handle = await client.startTranscriptionStream!({
      captureRevision: 1,
      onEvent: () => undefined,
    });
    const f1 = handle.sendFrame(new Uint8Array([1, 2]));
    const f2 = handle.sendFrame(new Uint8Array([3, 4]));
    const finishing = handle.finish();

    await Promise.resolve();
    expect(order).toEqual(["start:1"]);
    releaseFirstFrame();
    await Promise.all([f1, f2]);
    const transcript = await finishing;
    expect(transcript).toEqual({ text: "ordered transcript" });
    expect(order).toEqual(["start:1", "done:1", "start:2", "done:2", "finish"]);
  });

  it("surfaces frame upload failures via onEvent and refuses to report finish as completed", async () => {
    const events: Array<string> = [];
    let deleteCalled = false;
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/speech/transcriptions/streams")) {
        return Response.json(
          { sessionId: "s-fail", route: "cloud", captureRevision: 1 },
          { status: 201 },
        );
      }
      if (url.endsWith("/events")) {
        return new Response(new ReadableStream({ start() {} }), {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }
      if (url.endsWith("/frames")) {
        return Response.json(
          { error: "Frame delivery failed.", category: "unavailable" },
          { status: 502 },
        );
      }
      if (init?.method === "DELETE") {
        deleteCalled = true;
        return new Response(null, { status: 204 });
      }
      return Response.json({ text: "should never finish" }, { status: 200 });
    });

    const client = createSpeechClient({
      baseUrl: "http://127.0.0.1:3100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    });

    const handle = await client.startTranscriptionStream!({
      captureRevision: 1,
      onEvent: (event) => events.push(event.kind),
    });

    await expect(handle.sendFrame(new Uint8Array([1, 2]))).rejects.toMatchObject({
      category: "unavailable",
    });
    await expect(handle.finish()).rejects.toMatchObject({ category: "unavailable" });
    expect(events).toContain("failed");
    expect(deleteCalled).toBe(true);
  });
});
