import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  decodeImageGenerationScopeId,
  decodeProviderInstance,
  decodeProviderModelId,
  decodeWindowId,
  SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES,
  type ServiceOffer,
} from "@octant/contracts";
import { resolveSpeechEndpoint } from "@octant/domain";
import type { ServiceOfferAnswer } from "../offers/serviceOfferDecision";
import { ServiceOfferService } from "../offers/serviceOfferService";
import { makeOpenAiCompatibleSpeechAdapter } from "./speechAdapter";
import { createSpeechGates } from "./speechGates";
import { ThreadTranscription } from "./transcriptionTool";

let dir = "";
let folder = "";
const audio = Buffer.alloc(2 * 1024 * 1024);
audio.write("ftypM4A ", 4);
const path = "recording.m4a";
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "octant-speech-")));
  folder = join(dir, "folder");
  await mkdir(folder);
  await writeFile(join(folder, path), audio);
});
afterEach(() => rm(dir, { force: true, recursive: true }));

function fixture(
  kind: "thread.folder" | "thread.checkout" = "thread.folder",
  transcript = "abcdefghij".repeat(10_000),
) {
  const windowId = decodeWindowId(randomUUID());
  const scopeId = decodeImageGenerationScopeId(randomUUID());
  const offers = new ServiceOfferService<ServiceOffer, ServiceOfferAnswer>(8, {
    uuid: randomUUID,
    now: Date.now,
  });
  const settings = {
    allowed: true,
    inPlan: false,
    strict: undefined as boolean | undefined,
    ready: true,
    root: folder,
    address: "http://127.0.0.1:7401/v1",
    model: "meeting-model",
    preferences: {} as { readonly language?: string; readonly dictionary?: ReadonlyArray<string> },
  };
  const toolConstraints: string[] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    Response.json({ text: transcript }),
  );
  const record = vi.fn(() => ({
    kind: "recorded" as const,
    taint: { externalContentIngested: true, ingestedSources: ["octant_transcribe"] },
  }));
  const service = new ThreadTranscription();
  const gates = createSpeechGates();
  const tool = (thread = scopeId) =>
    service.forTurn({
      windowId,
      threadKind: kind,
      scopeId: thread,
      ...(kind === "thread.checkout" ? { toolConstraints: () => toolConstraints } : {}),
      inPlan: () => settings.inPlan,
      ...(settings.strict === undefined ? {} : { strict: () => settings.strict === true }),
      offers,
      gates,
      allowed: () => settings.allowed,
      root: async () => settings.root,
      uuid: randomUUID,
      recordExternalContentIngestion: record,
      endpoint: () => {
        const instance = decodeProviderInstance({
          id: "00000000-0000-4000-8000-00000000c001",
          displayName: "Studio",
          driverKind: "openai-compatible",
          configuration: {
            kind: "openai-compatible-http",
            baseUrl: settings.address,
            authentication: "none",
            protocol: "auto",
            manualModelIds: [],
          },
          enabled: true,
          environmentPolicy: "inherit-host",
          version: 1,
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
        });
        return resolveSpeechEndpoint(
          settings.ready
            ? { providerInstanceId: instance.id, modelId: decodeProviderModelId(settings.model) }
            : undefined,
          [instance],
        );
      },
      preferences: () => settings.preferences,
      adapter: (ready, preferences) =>
        makeOpenAiCompatibleSpeechAdapter({
          instance: ready.instance,
          fetch,
          transcriptionPreferences: preferences,
        }),
    });
  const call = (args: Record<string, unknown> = {}, thread = scopeId) => {
    const t = tool(thread);
    if (!t) throw new Error("tool not offered");
    return t.execute({
      name: "octant_transcribe",
      inputJson: JSON.stringify({ relativePath: path, language: "nb", ...args }),
    });
  };
  const waiting = async () => {
    await vi.waitFor(() => expect(offers.listForWindow(windowId)).toHaveLength(1));
    const [view] = offers.listForWindow(windowId);
    if (!view) throw new Error("no pending offer");
    return view;
  };
  const answer = async (rememberForThread = false, cancel = false) => {
    const view = await waiting();
    offers
      .claim(windowId, view.offerId)
      ?.settle(cancel ? { status: "cancelled" } : { status: "transcribe", rememberForThread });
  };
  return {
    windowId,
    scopeId,
    settings,
    toolConstraints,
    offers,
    gates,
    service,
    tool,
    call,
    record,
    waiting,
    answer,
    fetch,
    transcript,
  };
}

it.each(["thread.folder", "thread.checkout"] as const)(
  "transcribes a confined recording only after approval and pages it without a second charge in %s",
  async (kind) => {
    const f = fixture(kind);
    const pending = f.call();
    expect(await f.waiting()).toMatchObject({
      kind: "transcribe",
      threadKind: kind,
      relativePath: path,
      sizeBytes: audio.length,
      endpointName: "Studio",
      modelId: f.settings.model,
    });
    expect(f.fetch).not.toHaveBeenCalled();
    await f.answer();
    const offsets = [0, 32_000, 64_000, 96_000];
    for (const offset of offsets) {
      const { result, outsideContent } = offset === 0 ? await pending : await f.call({ offset });
      expect(result).toEqual({
        status: "transcribed",
        characters: 100_000,
        text: f.transcript.slice(offset, offset + 32_000),
        truncated: offset < 96_000,
        ...(offset < 96_000 ? { nextOffset: offset + 32_000 } : {}),
      });
      expect(outsideContent).toBeDefined();
    }
    expect(f.record).toHaveBeenCalledTimes(4);
    expect(f.fetch).toHaveBeenCalledTimes(1);
    const [url, request] = f.fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(f.settings.address + "/audio/transcriptions");
    const form = request?.body;
    if (!(form instanceof FormData)) throw new Error("expected a multipart request");
    expect(form.get("file")).toMatchObject({ size: audio.length, type: "audio/mp4" });
    expect(form.get("language")).toBe("nb");
  },
);

it("withholds transcription under a restricted Code profile and rechecks it after approval", async () => {
  const f = fixture("thread.checkout");
  f.toolConstraints.push("octant_canvas");
  expect(f.tool()).toBeUndefined();
  f.toolConstraints.push("octant_transcribe");
  const pending = f.call();
  await f.waiting();
  f.toolConstraints.pop();
  await f.answer(true);
  expect((await pending).isError).toBe(true);
  expect(f.fetch).not.toHaveBeenCalled();
});

it("delivers every page of multilingual and escaped text within the Code answer limit", async () => {
  const text = ("字".repeat(3) + "\u0001𐍈").repeat(16_000);
  const f = fixture("thread.checkout", text);
  let pending = f.call();
  await f.answer();
  let received = "";
  for (;;) {
    const { result } = await pending;
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(
      MAX_PROVIDER_TOOL_RESULT_BYTES,
    );
    if (
      !result ||
      typeof result !== "object" ||
      !("text" in result) ||
      typeof result.text !== "string"
    )
      throw new Error("Expected a transcript page");
    expect(result.text).not.toMatch(/[\uD800-\uDBFF]$/u);
    received += result.text;
    if (!("nextOffset" in result)) break;
    expect(result.nextOffset).toBe(received.length);
    pending = f.call({ offset: result.nextOffset });
  }
  expect(received).toBe(text);
  expect(f.fetch).toHaveBeenCalledTimes(1);
});

it.each(["address", "model", "thread"] as const)(
  "remembers consent only within the approved destination and thread: %s",
  async (change) => {
    const f = fixture();
    const pending = f.call();
    await f.answer(true);
    await pending;
    const changed = Buffer.from(audio);
    changed[100] = 1;
    await writeFile(join(folder, path), changed);
    expect((await f.call()).result).toMatchObject({ status: "transcribed" });
    if (change === "model") f.settings.model = "new-model";
    if (change === "address") f.settings.address = "http://127.0.0.1:7402/v1";
    const next = f.call(
      {},
      change === "thread" ? decodeImageGenerationScopeId(randomUUID()) : f.scopeId,
    );
    await f.answer(false, true);
    expect((await next).isError).toBe(true);
    expect(f.fetch).toHaveBeenCalledTimes(2);
  },
);

it.each(["destination", "model", "access", "folder", "file", "stopped"] as const)(
  "sends nothing when %s changes while the offer waits",
  async (change) => {
    const f = fixture();
    const t = f.tool();
    if (!t) throw new Error("expected tool");
    const pending = t.execute({
      name: "octant_transcribe",
      inputJson: JSON.stringify({ relativePath: path }),
    });
    await f.waiting();
    if (change === "destination") f.settings.address += "/other";
    if (change === "model") f.settings.model = "replacement";
    if (change === "access") f.settings.allowed = false;
    if (change === "folder") f.settings.root = dir;
    if (change === "file") await writeFile(join(folder, path), Buffer.from("OggS different audio"));
    if (change === "stopped") await t.close?.();
    else await f.answer(true);
    expect((await pending).isError).toBe(true);
    expect(f.fetch).not.toHaveBeenCalled();
    expect(f.record).not.toHaveBeenCalled();
  },
);

it("refuses unsupported, oversized and out-of-folder reads before asking, and hides an unconfigured endpoint", async () => {
  const f = fixture();
  await writeFile(join(dir, "outside"), audio);
  await symlink(join(dir, "outside"), join(folder, "link"));
  await writeFile(join(folder, "text"), "this is not a recording");
  await writeFile(join(folder, "long"), Buffer.alloc(SPEECH_TRANSCRIPTION_MAX_AUDIO_BYTES + 1));
  for (const relativePath of [
    "../outside",
    join(dir, "outside"),
    "link",
    "text",
    "long",
    "C:/Windows/file.wav",
  ]) {
    const result = await f.call({ relativePath });
    expect(result).toMatchObject({
      isError: true,
      result: {
        status: "refused",
        reason: relativePath === "long" ? expect.stringMatching(/split/) : expect.any(String),
      },
    });
  }
  expect(f.offers.listForWindow(f.windowId)).toEqual([]);
  expect(f.fetch).not.toHaveBeenCalled();
  const offered = f.tool();
  if (!offered) throw new Error("expected tool");
  f.settings.ready = false;
  expect(f.tool()).toBeUndefined();
  expect(
    await offered.execute({
      name: "octant_transcribe",
      inputJson: JSON.stringify({ relativePath: path }),
    }),
  ).toMatchObject({
    isError: true,
    result: {
      status: "refused",
      reason:
        "Choose a provider's model under Transcribe with in Settings › Voice, images & video first.",
    },
  });
});

it("refuses a busy shared slot and preserves a provider failure without marking the thread", async () => {
  const f = fixture();
  const release = f.gates.transcription.tryAcquire("shared");
  const pending = f.call();
  await f.answer();
  expect((await pending).result).toMatchObject({ status: "busy" });
  expect(f.fetch).not.toHaveBeenCalled();
  release?.();
  f.fetch.mockResolvedValueOnce(new Response(null, { status: 429 }));
  const again = f.call();
  await f.answer();
  expect((await again).result).toMatchObject({ status: "failed", reason: expect.any(String) });
  expect(f.record).not.toHaveBeenCalled();
});

it("withholds the tool in Plan and refuses an already offered tool after switching to Plan", async () => {
  const f = fixture("thread.checkout");
  const tool = f.tool();
  if (!tool) throw new Error("expected tool");
  f.settings.inPlan = true;
  expect(f.tool()).toBeUndefined();
  expect(
    await tool.execute({
      name: "octant_transcribe",
      inputJson: JSON.stringify({ relativePath: path }),
    }),
  ).toMatchObject({ isError: true, result: { status: "refused" } });
  expect(f.fetch).not.toHaveBeenCalled();
  expect(f.offers.listForWindow(f.windowId)).toEqual([]);
});

it.each(["archive", "window"] as const)(
  "forgets pages and approval on a thread or window revocation: %s",
  async (loss) => {
    const f = fixture();
    const first = f.call();
    await f.answer(true);
    await first;
    if (loss === "archive") f.service.forget(String(f.scopeId));
    else f.service.revokeWindow(f.windowId);
    expect((await f.call({ offset: 32_000 })).result).toMatchObject({ status: "refused" });
    const again = f.call();
    await f.answer(false, true);
    await again;
    expect(f.fetch).toHaveBeenCalledTimes(1);
  },
);

it("evicts the oldest of eight transcripts and never charges for a missing continuation", async () => {
  const f = fixture();
  const first = f.call();
  await f.answer(true);
  await first;
  for (let i = 1; i <= 8; i++) {
    await writeFile(join(folder, path), Buffer.from("fLaC recording " + String(i)));
    expect((await f.call()).result).toMatchObject({ status: "transcribed" });
  }
  await writeFile(join(folder, path), audio);
  expect((await f.call({ offset: 32_000 })).result).toMatchObject({ status: "refused" });
  expect(f.fetch).toHaveBeenCalledTimes(9);
});

it("transcribes with no card at Ask first when Strict is off, and asks under Strict", async () => {
  const f = fixture("thread.folder", "short transcript");
  f.settings.strict = false;
  expect((await f.call()).result).toMatchObject({ status: "transcribed" });
  expect(f.offers.listForWindow(f.windowId)).toEqual([]);
  expect(f.fetch).toHaveBeenCalledOnce();

  const strict = fixture("thread.folder", "short transcript");
  strict.settings.strict = true;
  const pending = strict.call();
  expect(await strict.waiting()).toMatchObject({ kind: "transcribe" });
  await strict.answer();
  expect((await pending).result).toMatchObject({ status: "transcribed" });
});

it("asks the provider again when the Voice dictionary changes instead of reusing the old transcript", async () => {
  const f = fixture();
  const first = f.call();
  await f.answer(true);
  expect((await first).result).toMatchObject({ status: "transcribed" });
  expect((await f.call()).result).toMatchObject({ status: "transcribed" });
  expect(f.fetch).toHaveBeenCalledTimes(1);

  f.settings.preferences = { dictionary: ["Octant"] };
  expect((await f.call()).result).toMatchObject({ status: "transcribed" });
  expect(f.fetch).toHaveBeenCalledTimes(2);
  const form = f.fetch.mock.calls[1]?.[1]?.body;
  if (!(form instanceof FormData)) throw new Error("expected a multipart request");
  expect(form.get("prompt")).toBe("Octant");
});

it("keeps reusing the paid transcript when a Voice change does not alter what the provider is sent", async () => {
  const f = fixture();
  const first = f.call();
  await f.answer(true);
  expect((await first).result).toMatchObject({ status: "transcribed" });

  // The call names its own language, so a new Voice default changes nothing sent.
  f.settings.preferences = { language: "en" };
  expect((await f.call({ offset: 32_000 })).result).toMatchObject({ status: "transcribed" });
  expect((await f.call()).result).toMatchObject({ status: "transcribed" });
  expect(f.fetch).toHaveBeenCalledTimes(1);
});

it("keys OpenAI gpt-transcribe cache on bilingual languages and keywords, refuses retired models across cutoff, and never retries a quota failure", async () => {
  let clock = Date.parse("2027-02-25T23:59:59.000Z");
  const windowId = decodeWindowId(randomUUID());
  const scopeId = decodeImageGenerationScopeId(randomUUID());
  const offers = new ServiceOfferService<ServiceOffer, ServiceOfferAnswer>(8, {
    uuid: randomUUID,
    now: () => clock,
  });
  let model = "gpt-transcribe";
  let preferences: {
    readonly language?: string;
    readonly languages?: ReadonlyArray<string>;
    readonly dictionary?: ReadonlyArray<string>;
  } = { language: "nb-NO", languages: ["nb-NO", "en-US"], dictionary: ["Octant", "<bad>"] };
  let failQuota = false;
  const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    if (failQuota) {
      return new Response(JSON.stringify({ error: { message: "quota exceeded" } }), {
        status: 429,
      });
    }
    return Response.json({ text: "abcdefghij".repeat(4_000) });
  });
  const service = new ThreadTranscription();
  const gates = createSpeechGates();
  const openAiInstance = decodeProviderInstance({
    id: "00000000-0000-4000-8000-00000000c009",
    displayName: "OpenAI",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  });
  const credentialResolver = { has: async () => true, resolve: async () => "sk-test" };
  const makeTool = () =>
    service.forTurn({
      windowId,
      threadKind: "thread.folder",
      scopeId,
      inPlan: () => false,
      strict: () => false,
      offers,
      gates,
      allowed: () => true,
      root: async () => folder,
      uuid: randomUUID,
      recordExternalContentIngestion: () => ({
        kind: "recorded" as const,
        taint: { externalContentIngested: true, ingestedSources: ["octant_transcribe"] },
      }),
      endpoint: () =>
        resolveSpeechEndpoint(
          { providerInstanceId: openAiInstance.id, modelId: decodeProviderModelId(model) },
          [openAiInstance],
          { now: clock },
        ),
      preferences: () => preferences as never,
      adapter: (ready, prefs) =>
        makeOpenAiCompatibleSpeechAdapter({
          instance: ready.instance,
          fetch,
          credentialResolver,
          transcriptionPreferences: prefs,
          now: () => clock,
        }),
    });

  // 1. Bilingual gpt-transcribe call sends languages[] + valid keywords[], and paging uses cache (1 fetch total).
  const t1 = makeTool()!;
  const page1 = await t1.execute({
    name: "octant_transcribe",
    inputJson: JSON.stringify({ relativePath: path }),
  });
  expect(page1.result).toMatchObject({
    status: "transcribed",
    truncated: true,
    nextOffset: 32_000,
  });
  const page2 = await t1.execute({
    name: "octant_transcribe",
    inputJson: JSON.stringify({ relativePath: path, offset: 32_000 }),
  });
  expect(page2.result).toMatchObject({ status: "transcribed", truncated: false });
  expect(fetch).toHaveBeenCalledTimes(1);
  const firstForm = fetch.mock.calls[0]?.[1]?.body as FormData;
  expect(firstForm.get("language")).toBeNull();
  expect(firstForm.getAll("languages[]")).toEqual(["no", "en"]);
  expect(firstForm.getAll("keywords[]")).toEqual(["Octant"]);

  // 2. Changing bilingual languages triggers a fresh paid call (fetch #2).
  preferences = { language: "nb-NO", dictionary: ["Octant"] };
  const changed = await makeTool()!.execute({
    name: "octant_transcribe",
    inputJson: JSON.stringify({ relativePath: path }),
  });
  expect(changed.result).toMatchObject({ status: "transcribed" });
  expect(fetch).toHaveBeenCalledTimes(2);
  const secondForm = fetch.mock.calls[1]?.[1]?.body;
  if (!(secondForm instanceof FormData)) throw new Error("expected a multipart request");
  expect(secondForm.getAll("languages[]")).toEqual(["no"]);

  // 3. Quota failure (429) triggers exactly one request and never retries automatically (fetch #3).
  failQuota = true;
  preferences = { language: "sv", dictionary: ["Octant"] };
  const quotaRes = await makeTool()!.execute({
    name: "octant_transcribe",
    inputJson: JSON.stringify({ relativePath: path }),
  });
  expect(quotaRes.isError).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(3);

  // 4. Crossing Feb 26 cutoff with a retiring model refuses locally with zero outbound calls.
  failQuota = false;
  model = "whisper-1";
  clock = Date.parse("2027-02-26T00:00:00.000Z");
  expect(makeTool()).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("refuses with the OpenAI retirement reason and zero outbound requests when an offer is approved after the cutoff", async () => {
  let clock = Date.parse("2027-02-25T23:59:59.000Z");
  const windowId = decodeWindowId(randomUUID());
  const scopeId = decodeImageGenerationScopeId(randomUUID());
  const offers = new ServiceOfferService<ServiceOffer, ServiceOfferAnswer>(8, {
    uuid: randomUUID,
    now: () => clock,
  });
  const fetch = vi.fn(async () => Response.json({ text: "should never run" }));
  const service = new ThreadTranscription();
  const gates = createSpeechGates();
  const openAiInstance = decodeProviderInstance({
    id: "00000000-0000-4000-8000-00000000c010",
    displayName: "OpenAI",
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  });
  const tool = service.forTurn({
    windowId,
    threadKind: "thread.folder",
    scopeId,
    inPlan: () => false,
    strict: () => true,
    offers,
    gates,
    allowed: () => true,
    root: async () => folder,
    uuid: randomUUID,
    recordExternalContentIngestion: () => ({
      kind: "recorded" as const,
      taint: { externalContentIngested: true, ingestedSources: ["octant_transcribe"] },
    }),
    endpoint: () =>
      resolveSpeechEndpoint(
        { providerInstanceId: openAiInstance.id, modelId: decodeProviderModelId("whisper-1") },
        [openAiInstance],
        { now: clock },
      ),
    adapter: (ready, prefs) =>
      makeOpenAiCompatibleSpeechAdapter({
        instance: ready.instance,
        fetch,
        credentialResolver: { has: async () => true, resolve: async () => "sk-test" },
        transcriptionPreferences: prefs,
        now: () => clock,
      }),
  });
  if (!tool) throw new Error("expected tool before cutoff");

  const pending = tool.execute({
    name: "octant_transcribe",
    inputJson: JSON.stringify({ relativePath: path }),
  });
  await vi.waitFor(() => expect(offers.listForWindow(windowId)).toHaveLength(1));
  const [offer] = offers.listForWindow(windowId);
  if (!offer) throw new Error("expected pending offer");
  expect(fetch).not.toHaveBeenCalled();

  // Advance clock across the February 26, 2027 UTC cutoff before answering the card.
  clock = Date.parse("2027-02-26T00:00:00.000Z");
  offers.claim(windowId, offer.offerId)?.settle({ status: "transcribe", rememberForThread: true });

  const settled = await pending;
  expect(settled).toMatchObject({
    isError: true,
    result: {
      status: "refused",
      reason: expect.stringMatching(/OpenAI retired whisper-1 on February 26, 2027/i),
    },
  });
  expect(fetch).not.toHaveBeenCalled();
});
