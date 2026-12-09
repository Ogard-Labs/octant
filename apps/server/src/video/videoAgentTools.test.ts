import { access, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeImageGenerationScopeId,
  decodeProviderInstanceId,
  decodeVideoJob,
  decodeVideoModelCapabilities,
  type ImageGenerationSaveResult,
  type ProviderInstance,
  type VideoJob,
} from "@octant/contracts";
import { CREATE_VIDEO_TOOL_NAME } from "@octant/plugin-host/media-tools";
import { describe, expect, it, vi } from "vitest";
import type { ExternalContentIngestionResult } from "../context/externalContentIngestionStore";
import { writeConfinedNewFileUnder } from "../image/generatedImageSave";
import { applyProtectedFilesChoice, currentProtectedFilesChoice } from "../process/secretGuard";
import { createVideoAgentTools, type VideoAgentToolPort } from "./videoAgentTools";
import type { VideoQuote } from "./videoJobService";

const now = "2026-11-22T12:00:00.000Z";
// A PNG header is enough for the reference sniff: the content is never looked at.
const PNG_FIXTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const profileId = decodeProviderInstanceId("d4000000-0000-4000-8000-000000000001");
const scopeId = decodeImageGenerationScopeId("d4000000-0000-4000-8000-000000000002");
const clipId = "d4000000-0000-4000-8000-000000000004";
const model = decodeVideoModelCapabilities({
  modelId: "gemini-omni-1.2-flash",
  displayName: "Gemini Omni Flash",
  durations: { kind: "range", min: 3, max: 15 },
  defaultDuration: 10,
  resolutions: ["720p", "1080p"],
  aspectRatios: [{ ratio: "16:9" }],
  audio: "always",
  inputs: { firstFrame: true, lastFrame: false, maxReferenceImages: 2 },
  price: {
    kind: "per-token",
    outputTokensPerSecond: [{ resolution: "720p", tokens: 5792 }],
    outputUsdMicrosPerMillionTokens: 12_000_000,
  },
  job: { cancel: "running", removal: { kind: "delete" }, resumeWindowHours: 24 },
});
const instance: ProviderInstance = {
  id: profileId,
  displayName: "Gemini Video",
  enabled: true,
  environmentPolicy: "inherit-host",
  version: 1 as ProviderInstance["version"],
  createdAt: now as ProviderInstance["createdAt"],
  updatedAt: now as ProviderInstance["updatedAt"],
  driverKind: "gemini-video",
  configuration: {
    kind: "gemini-video-http",
    modelAllowlist: [model.modelId],
    defaultModel: model.modelId,
  },
};

const finished: VideoJob = decodeVideoJob({
  id: "d4000000-0000-4000-8000-000000000003",
  status: "completed",
  threadKind: "work-thread",
  scopeId,
  profileInstanceId: profileId,
  driverKind: "gemini-video",
  modelId: model.modelId,
  promptHash: "a".repeat(64),
  options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
  imageCount: 0,
  estimatedCostUsdMicros: 695_040,
  clip: {
    clipId,
    hash: "b".repeat(64),
    size: 2048,
    durationSeconds: 10,
    resolution: "720p",
    aspectRatio: "16:9",
  },
  providerCopy: "removed",
  version: 2,
  createdAt: now,
  updatedAt: now,
});

// The same job while the provider is still working on it, for a call that
// leaves its wait.
const running: VideoJob = decodeVideoJob({
  id: finished.id,
  status: "running",
  threadKind: "work-thread",
  scopeId,
  profileInstanceId: profileId,
  driverKind: "gemini-video",
  modelId: model.modelId,
  promptHash: "a".repeat(64),
  options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
  imageCount: 0,
  estimatedCostUsdMicros: 695_040,
  remoteId: "remote-1",
  providerCopy: "held",
  version: 1,
  createdAt: now,
  updatedAt: now,
});

function harness(options: {
  readonly threadKind?: VideoJob["threadKind"];
  readonly kept?: {
    readonly profileInstanceId: typeof profileId;
    readonly modelId: typeof model.modelId;
  };
  readonly fullAccess?: boolean;
  /** Absent reads as Strict, as the host's reader does. */
  readonly strict?: boolean;
  readonly asksAgain?: boolean;
  readonly posture?: "refuse" | "ask" | "allow";
  readonly answer?: Awaited<ReturnType<VideoAgentToolPort["askGenerate"]>>;
  readonly pending?: boolean;
  readonly profileName?: string;
  readonly listJobs?: () => ReadonlyArray<VideoJob>;
  readonly waitMs?: number;
  readonly refusal?: () => string | undefined;
  readonly frameRead?: () => Promise<Uint8Array | undefined>;
  readonly readClip?: () => Promise<Uint8Array>;
  readonly writeClip?: NonNullable<VideoAgentToolPort["save"]>["write"];
  readonly beforeQuote?: (signal: AbortSignal | undefined) => Promise<void>;
  /** The terms each quote in turn is made at. */
  readonly outsideTerms?: ReadonlyArray<string>;
}) {
  let quotes = 0;
  const quote = vi.fn(
    async (input: Parameters<VideoAgentToolPort["jobs"]["quote"]>[0]): Promise<VideoQuote> => {
      await options.beforeQuote?.(input.signal);
      const outsideTerms = options.outsideTerms?.[quotes++];
      return model.resolutions.includes(input.options.resolution)
        ? {
            status: "ready",
            driverKind: "gemini-video",
            profileName: options.profileName ?? "Gemini Video",
            providerName: "Google",
            model,
            estimate: { kind: "estimate", usdMicros: 695_040 },
            ...(outsideTerms === undefined ? {} : { outsideTerms }),
          }
        : {
            status: "refused",
            reason: `Gemini Omni Flash does not offer ${input.options.resolution}.`,
          };
    },
  );
  const enqueue = vi.fn(async () => (options.pending === true ? running : finished));
  const stop = vi.fn();
  const askGenerate = vi.fn(async () => options.answer ?? { status: "cancelled" as const });
  const askSave = vi.fn(async () => ({ status: "video-save" as const }));
  const write = vi.fn(
    options.writeClip ??
      (async (relativePath: string): Promise<ImageGenerationSaveResult> => ({
        status: "saved",
        relativePath,
      })),
  );
  const recordExternalContentIngestion = vi.fn(
    (): ExternalContentIngestionResult => ({
      kind: "recorded",
      taint: { externalContentIngested: true, ingestedSources: [CREATE_VIDEO_TOOL_NAME] },
    }),
  );
  const set = createVideoAgentTools({
    threadKind: options.threadKind ?? "work-thread",
    scopeId,
    recordExternalContentIngestion,
    port: {
      jobs: {
        readyProfilesNow: () => [{ instance, models: [model] }],
        quote,
        enqueue,
        stop,
        whenTerminal: options.pending === true ? () => new Promise(() => {}) : async () => finished,
        listByScope: options.listJobs ?? (() => [finished]),
        readClip: async () => (await options.readClip?.()) ?? new Uint8Array(2048),
      },
      ...(options.refusal === undefined ? {} : { refusal: options.refusal }),
      imageSources: {
        latestAttachments: () =>
          options.frameRead === undefined
            ? []
            : [
                {
                  label: "photo.png",
                  name: "photo.png",
                  size: PNG_FIXTURE.length,
                  read: options.frameRead,
                },
              ],
      },
      ...(options.waitMs === undefined ? {} : { waitMs: options.waitMs }),
      askGenerate,
      askSave,
      remembered: () => options.kept,
      asksAgain: () => options.asksAgain === true,
      forget: () => undefined,
      fullAccess: () => options.fullAccess === true,
      ...(options.strict === undefined ? {} : { strict: () => options.strict === true }),
      save: { posture: () => options.posture ?? "ask", write },
    },
  });
  if (set === undefined) throw new Error("The video tool was not offered.");
  const call = (input: Record<string, unknown>, signal?: AbortSignal) =>
    set.execute({
      name: CREATE_VIDEO_TOOL_NAME,
      inputJson: JSON.stringify(input),
      ...(signal === undefined ? {} : { signal }),
    });
  return {
    call,
    quote,
    enqueue,
    stop,
    askGenerate,
    askSave,
    write,
    recordExternalContentIngestion,
  };
}

describe("octant_create_video on the host", () => {
  it.each([1, 2])("returns cancelled when Stop interrupts quote %i", async (stopAt) => {
    const controller = new AbortController();
    const quoting = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let count = 0;
    const { call, askGenerate, enqueue } = harness({
      answer: { status: "video-generate", options: finished.options, rememberForThread: false },
      beforeQuote: async (signal) => {
        if (++count !== stopAt) return;
        quoting.resolve();
        signal?.addEventListener("abort", () => release.resolve(), { once: true });
        await release.promise;
      },
    });
    const settled = vi.fn();
    const outcome = call({ prompt: "A paper boat on a pond" }, controller.signal).then(settled);
    try {
      await quoting.promise;
      controller.abort();
      await vi.waitFor(() =>
        expect(settled).toHaveBeenCalledWith(
          expect.objectContaining({
            result: expect.objectContaining({ status: "cancelled" }),
          }),
        ),
      );
      expect(askGenerate).toHaveBeenCalledTimes(stopAt - 1);
      expect(enqueue).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      await outcome;
    }
  });

  it("asks on a card with the model's defaults and makes the clip with the person's choices", async () => {
    const chosen = { durationSeconds: 5, resolution: "1080p", aspectRatio: "16:9", audio: true };
    const { signal } = new AbortController();
    const { call, quote, askGenerate, enqueue } = harness({
      answer: { status: "video-generate", options: chosen, rememberForThread: false },
    });
    await call({ prompt: "A paper boat on a pond" }, signal);
    expect(quote).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        options: finished.options,
        signal: expect.any(AbortSignal),
      }),
    );
    expect(quote).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ options: chosen, signal: expect.any(AbortSignal) }),
    );
    expect(askGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "video-generate",
        profileInstanceId: profileId,
        options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
        canRemember: true,
        images: [],
      }),
      expect.any(AbortSignal),
    );
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        profileInstanceId: profileId,
        options: chosen,
        references: [],
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("queues the clip at the terms of the quote the card showed, and counts its images in it", async () => {
    const { call, quote, enqueue } = harness({
      outsideTerms: ["shown", "moved"],
      frameRead: async () => PNG_FIXTURE,
      answer: { status: "video-generate", options: finished.options, rememberForThread: false },
    });
    await call({
      prompt: "A paper boat on a pond",
      firstFrame: { kind: "attachment", name: "photo.png" },
    });
    expect(quote).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ imageBytes: PNG_FIXTURE.length }),
    );
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ outsideTerms: "shown" }));
  });

  it("starts without a card where the Project keeps a choice, and sends nothing a person declined", async () => {
    const kept = harness({ kept: { profileInstanceId: profileId, modelId: model.modelId } });
    await kept.call({ prompt: "A paper boat on a pond" });
    expect(kept.askGenerate).not.toHaveBeenCalled();
    expect(kept.enqueue).toHaveBeenCalledOnce();

    const declined = harness({});
    await declined.call({ prompt: "A paper boat on a pond" });
    expect(declined.askGenerate).toHaveBeenCalledOnce();
    expect(declined.enqueue).not.toHaveBeenCalled();
  });

  it.each(["chat-thread", "work-thread", "code-thread"] as const)(
    "records delivered clips and leaves pending or declined replies unmarked in %s",
    async (threadKind) => {
      const prompt = { prompt: "A paper boat on a pond" };
      const kept = { profileInstanceId: profileId, modelId: model.modelId };
      const completed = harness({ threadKind, kept });
      expect(await completed.call(prompt)).toMatchObject({
        result: { status: "completed", clipId },
        outsideContent: { labels: [] },
      });
      expect(completed.recordExternalContentIngestion).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          threadId: scopeId,
          provenance: { origin: "tool-result", sourceLabel: CREATE_VIDEO_TOOL_NAME },
          authorized: true,
        }),
      );

      const pending = harness({ threadKind, kept, pending: true, waitMs: 1 });
      const pendingResult = await pending.call(prompt);
      expect(pendingResult.result).toMatchObject({ status: "generating" });
      expect(pendingResult.outsideContent).toBeUndefined();
      expect(pending.recordExternalContentIngestion).not.toHaveBeenCalled();

      const declined = harness({ threadKind });
      const declinedResult = await declined.call(prompt);
      expect(declinedResult.result).toMatchObject({ status: "cancelled" });
      expect(declinedResult.outsideContent).toBeUndefined();
      expect(declined.recordExternalContentIngestion).not.toHaveBeenCalled();
    },
  );

  it("makes a clip with no card at Ask first when Strict is off, on the one ready profile, and asks under Strict or with Strict unread", async () => {
    const outside = harness({ strict: false });
    await outside.call({ prompt: "A paper boat on a pond" });
    expect(outside.askGenerate).not.toHaveBeenCalled();
    expect(outside.enqueue).toHaveBeenCalledOnce();

    for (const strict of [true, undefined]) {
      const asked = harness(strict === undefined ? {} : { strict });
      await asked.call({ prompt: "A paper boat on a pond" });
      expect(asked.askGenerate).toHaveBeenCalledOnce();
      expect(asked.enqueue).not.toHaveBeenCalled();
    }
  });

  it("makes a clip from a frame with no card outside Strict, and asks under Strict even at Full access", async () => {
    const frame = {
      prompt: "A paper boat on a pond",
      firstFrame: { kind: "attachment", name: "photo.png" },
    };
    const outside = harness({ strict: false, frameRead: async () => PNG_FIXTURE });
    await outside.call(frame);
    expect(outside.askGenerate).not.toHaveBeenCalled();
    expect(outside.enqueue).toHaveBeenCalledOnce();

    const underStrict = harness({
      strict: true,
      fullAccess: true,
      frameRead: async () => PNG_FIXTURE,
    });
    await underStrict.call(frame);
    expect(underStrict.askGenerate).toHaveBeenCalledOnce();
    expect(underStrict.enqueue).not.toHaveBeenCalled();
  });

  it("asks again at Full access after the Project drops its video choice", async () => {
    const { call, askGenerate, enqueue } = harness({ fullAccess: true, asksAgain: true });
    await call({ prompt: "A paper boat on a pond" });
    expect(askGenerate).toHaveBeenCalledOnce();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("refuses options the model does not declare before any card or job", async () => {
    const { call, askGenerate, enqueue } = harness({ fullAccess: true });
    await call({ prompt: "A paper boat on a pond", resolution: "4k" });
    expect(askGenerate).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("stops the clip a stopped turn was waiting on, while a timed-out wait leaves it running", async () => {
    const options = { durationSeconds: 5, resolution: "720p", aspectRatio: "16:9", audio: true };
    const stopped = harness({
      pending: true,
      answer: { status: "video-generate", options, rememberForThread: false },
    });
    const controller = new AbortController();
    const outcome = stopped.call({ prompt: "A paper boat on a pond" }, controller.signal);
    await vi.waitFor(() => expect(stopped.enqueue).toHaveBeenCalled());
    controller.abort();
    expect((await outcome).result).toMatchObject({ status: "generating" });
    expect(stopped.stop).toHaveBeenCalledWith(running.id);

    const slow = harness({
      pending: true,
      waitMs: 1,
      answer: { status: "video-generate", options, rememberForThread: false },
    });
    expect((await slow.call({ prompt: "A paper boat on a pond" })).result).toMatchObject({
      status: "generating",
    });
    expect(slow.stop).not.toHaveBeenCalled();
  });

  it("offers a long profile name within the card schema", async () => {
    const { call, askGenerate } = harness({ profileName: "Profile ".repeat(20).trim() });
    await call({ prompt: "A paper boat on a pond" });
    expect(askGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ profileName: "Profile ".repeat(15).trim() }),
      expect.any(AbortSignal),
    );
  });

  it("saves a slow clip by its returned job ID once the job completes", async () => {
    let job = running;
    const options = { durationSeconds: 5, resolution: "720p", aspectRatio: "16:9", audio: true };
    const slow = harness({
      pending: true,
      waitMs: 1,
      listJobs: () => [job],
      answer: { status: "video-generate", options, rememberForThread: false },
    });
    expect((await slow.call({ prompt: "A paper boat on a pond" })).result).toMatchObject({
      status: "generating",
      jobId: running.id,
    });
    const save = { operation: "save", jobId: running.id, relativePath: "media/boat.mp4" };
    expect((await slow.call(save)).isError).toBe(true);
    expect(slow.askSave).not.toHaveBeenCalled();
    job = { ...finished, threadKind: "code-thread" };
    expect((await slow.call(save)).isError).toBe(true);
    expect(slow.askSave).not.toHaveBeenCalled();
    job = finished;
    expect((await slow.call({ ...save, clipId })).isError).toBe(true);
    expect((await slow.call(save)).result).toEqual({
      status: "saved",
      relativePath: "media/boat.mp4",
    });
    expect(slow.askSave).toHaveBeenCalledWith(
      expect.objectContaining({ clipId, jobId: running.id }),
      expect.any(AbortSignal),
    );
  });

  it("saves a finished clip at the turn's level: asks first, and Plan refuses", async () => {
    const asking = harness({ posture: "ask" });
    await asking.call({ operation: "save", clipId, relativePath: "media/boat.mp4" });
    expect(asking.askSave).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "video-save",
        relativePath: "media/boat.mp4",
        sizeBytes: 2048,
      }),
      expect.any(AbortSignal),
    );
    expect(asking.write).toHaveBeenCalledWith("media/boat.mp4", expect.any(Uint8Array));

    const plan = harness({ posture: "refuse" });
    await plan.call({ operation: "save", clipId, relativePath: "media/boat.mp4" });
    expect(plan.write).not.toHaveBeenCalled();
  });

  it("refuses a protected video destination even when the turn can save without asking", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "octant-video-save-")));
    const previous = currentProtectedFilesChoice();
    try {
      const relativePath = "private/boat.mp4";
      applyProtectedFilesChoice({ ...previous, added: [...previous.added, join(root, "private")] });
      const { call, askSave } = harness({
        posture: "allow",
        writeClip: (path, bytes) => writeConfinedNewFileUnder({ root, relativePath: path, bytes }),
      });
      const save = { operation: "save", clipId };
      const protectedSave = await call({ ...save, relativePath });
      expect(protectedSave.isError).toBe(true);
      await expect(access(join(root, "private"))).rejects.toMatchObject({ code: "ENOENT" });
      expect((await call({ ...save, relativePath: "boat.mp4" })).result).toMatchObject({
        status: "saved",
      });
      expect((await call({ ...save, relativePath: "boat.mp4" })).isError).toBe(true);
      expect(askSave).not.toHaveBeenCalled();
    } finally {
      applyProtectedFilesChoice(previous);
      await rm(root, { recursive: true, force: true });
    }
  });

  it("writes nothing when the turn is stopped once the clip is read or the card answered", async () => {
    const stoppedWhileReading = harness({ posture: "allow" });
    const readController = new AbortController();
    readController.abort();
    const readOutcome = await stoppedWhileReading.call(
      { operation: "save", clipId, relativePath: "media/boat.mp4" },
      readController.signal,
    );
    expect(readOutcome.result).toMatchObject({ status: "not-saved" });
    expect(stoppedWhileReading.write).not.toHaveBeenCalled();

    const stoppedAtCard = harness({ posture: "ask" });
    const cardController = new AbortController();
    stoppedAtCard.askSave.mockImplementation(async () => {
      cardController.abort();
      return { status: "video-save" as const };
    });
    const cardOutcome = await stoppedAtCard.call(
      { operation: "save", clipId, relativePath: "media/boat.mp4" },
      cardController.signal,
    );
    expect(cardOutcome.result).toMatchObject({ status: "not-saved" });
    expect(stoppedAtCard.write).not.toHaveBeenCalled();
  });

  it("writes nothing when the turn stops while the clip is being read", async () => {
    let releaseRead: ((bytes: Uint8Array) => void) | undefined;
    const { call, write } = harness({
      posture: "allow",
      readClip: () =>
        new Promise((resolve) => {
          releaseRead = resolve;
        }),
    });
    const controller = new AbortController();
    const outcome = call(
      { operation: "save", clipId, relativePath: "media/boat.mp4" },
      controller.signal,
    );
    await vi.waitFor(() => expect(releaseRead).toBeDefined());
    controller.abort();
    releaseRead?.(new Uint8Array(2048));
    expect((await outcome).result).toMatchObject({ status: "not-saved" });
    expect(write).not.toHaveBeenCalled();
  });

  it("spends nothing when the thread moved to Plan while a frame was being read", async () => {
    let plan = false;
    const { call, enqueue } = harness({
      answer: {
        status: "video-generate",
        options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
        rememberForThread: false,
      },
      refusal: () => (plan ? "Plan mode cannot make videos." : undefined),
      frameRead: async () => {
        // The thread's standing dropped while the frame loaded.
        plan = true;
        return PNG_FIXTURE;
      },
    });
    const outcome = await call({
      prompt: "A paper boat on a pond",
      firstFrame: { kind: "attachment", name: "photo.png" },
    });
    expect(outcome.isError).toBe(true);
    expect(outcome.result).toMatchObject({ error: "Plan mode cannot make videos." });
    expect(enqueue).not.toHaveBeenCalled();
  });
});
