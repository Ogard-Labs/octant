import {
  decodeImageArtifactId,
  decodeImageJobId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeVideoClipId,
  decodeVideoJobId,
  MAX_VIDEO_PROMPT_CHARACTERS,
} from "@octant/contracts";
import type { MediaToolHostPort } from "@octant/plugin-api/media-tools";
import { describe, expect, it, vi } from "vitest";
import {
  BUILTIN_MEDIA_TOOL_NAMES,
  BUILTIN_MEDIA_TOOL_PLUGINS,
  CREATE_IMAGE_MEDIA_TOOL_PLUGIN,
  CREATE_IMAGE_TOOL_NAME,
  CREATE_VIDEO_MEDIA_TOOL_PLUGIN,
  CREATE_VIDEO_TOOL_NAME,
  LOOK_MEDIA_TOOL_PLUGIN,
  LOOK_TOOL_NAME,
  MEDIA_TOOL_HOST_LINES,
  NARRATE_MEDIA_TOOL_PLUGIN,
  NARRATE_TOOL_NAME,
  TRANSCRIBE_MEDIA_TOOL_PLUGIN,
  TRANSCRIBE_TOOL_NAME,
} from "./mediaTools";

function basePort(overrides: Partial<MediaToolHostPort> = {}): MediaToolHostPort {
  return {
    turn: {
      mode: "work",
      hasFolder: true,
      unattended: false,
      inPlan: () => false,
      allowed: () => true,
    },
    ...overrides,
  };
}

describe("public media tool host bridge and built-in plugins", () => {
  it("offers all five built-in tools from the host capabilities alone", async () => {
    const isAvailable = () => true;
    const port = basePort({
      transcription: { isAvailable, transcribe: vi.fn() },
      narration: { isAvailable, narrate: vi.fn() },
      imageDescription: { isAvailable, describeAttachment: vi.fn(), describeFolderImage: vi.fn() },
      imageGeneration: { isAvailable, generate: vi.fn() },
      videoGeneration: { isAvailable, generate: vi.fn(), describeModels: () => "Video" },
    });
    const names: string[] = [];
    for (const plugin of BUILTIN_MEDIA_TOOL_PLUGINS) {
      const tools = plugin.createTools(port);
      if (tools === undefined) throw new Error(`Missing built-in tool: ${plugin.id}`);
      names.push(...tools.definitions.map(({ name }) => name));
      await tools.close();
    }
    expect(names).toEqual([
      "octant_transcribe",
      "octant_narrate",
      "octant_look",
      "octant_create_image",
      "octant_create_video",
    ]);
  });

  it("runs the built-in transcription, look, and image generation plugins through MediaToolHostPort", async () => {
    for (const toolName of BUILTIN_MEDIA_TOOL_NAMES) {
      expect(MEDIA_TOOL_HOST_LINES[toolName]).toContain(toolName);
    }

    const transcribe = vi.fn(async () => ({
      status: "transcribed" as const,
      text: "a".repeat(32_005),
    }));
    const transcribeTools = TRANSCRIBE_MEDIA_TOOL_PLUGIN.createTools(
      basePort({ transcription: { isAvailable: () => true, transcribe } }),
    );
    expect(transcribeTools?.taintPolicy).toBe("outside-content");
    const firstPage = await transcribeTools?.execute({
      name: TRANSCRIBE_TOOL_NAME,
      inputJson: JSON.stringify({ relativePath: "voice.m4a" }),
    });
    expect(firstPage).toEqual({
      result: {
        status: "transcribed",
        text: "a".repeat(32_000),
        characters: 32_005,
        truncated: true,
        nextOffset: 32_000,
      },
    });

    const narrate = vi.fn(async () => ({
      status: "saved" as const,
      relativePath: "narration/intro.mp3",
      bytes: 256,
    }));
    const narrateTools = NARRATE_MEDIA_TOOL_PLUGIN.createTools(
      basePort({ narration: { isAvailable: () => true, narrate } }),
    );
    expect(narrateTools?.taintPolicy).toBe("none");
    expect(
      await narrateTools?.execute({
        name: NARRATE_TOOL_NAME,
        inputJson: JSON.stringify({
          text: "Hello world",
          relativePath: "narration/intro.wav",
          format: "mp3",
        }),
      }),
    ).toMatchObject({ isError: true, result: { status: "refused" } });
    expect(narrate).not.toHaveBeenCalled();
    expect(
      await narrateTools?.execute({
        name: NARRATE_TOOL_NAME,
        inputJson: JSON.stringify({
          text: "Hello world",
          relativePath: "narration/intro.mp3",
        }),
      }),
    ).toEqual({
      result: { status: "saved", relativePath: "narration/intro.mp3", bytes: 256 },
    });
    expect(narrate).toHaveBeenCalledOnce();

    const lookTools = LOOK_MEDIA_TOOL_PLUGIN.createTools(
      basePort({
        imageDescription: {
          isAvailable: () => true,
          describeAttachment: async () => ({ status: "not-found" }),
          describeFolderImage: async ({ relativePath, mediaType }) => ({
            status: "described",
            imageName: relativePath.split("/").at(-1) ?? relativePath,
            describedBy: { model: "Vision", provider: "Anthropic" },
            description: `Described ${mediaType}`,
          }),
        },
      }),
    );
    expect(lookTools?.taintPolicy).toBe("watcher-only");
    expect(
      await lookTools?.execute({
        name: LOOK_TOOL_NAME,
        inputJson: JSON.stringify({ image: "shots/ui.png", question: "Any error?" }),
      }),
    ).toEqual({
      result: {
        image: "ui.png",
        described_by: "Vision (Anthropic)",
        description: "Described image/png",
      },
    });

    const jobId = decodeImageJobId("10000000-0000-4000-8000-000000000111");
    const attachmentId = decodeImageArtifactId("10000000-0000-4000-8000-000000000222");
    const profileInstanceId = decodeProviderInstanceId("10000000-0000-4000-8000-000000000333");
    const modelId = decodeProviderModelId("gpt-image-1");
    const generate = vi.fn(async () => ({
      status: "completed" as const,
      jobId,
      modelId,
      profileInstanceId,
      artifacts: [{ attachmentId, mime: "image/png", size: 128 }],
      withheldCount: 0,
    }));
    const imageTools = CREATE_IMAGE_MEDIA_TOOL_PLUGIN.createTools(
      basePort({
        imageGeneration: {
          isAvailable: () => true,
          generate,
        },
      }),
    );
    expect(
      await imageTools?.execute({
        name: CREATE_IMAGE_TOOL_NAME,
        inputJson: JSON.stringify({ prompt: "A lighthouse", apiKey: "secret" }),
      }),
    ).toEqual({
      result: {
        error: "Image generation cannot take credentials, endpoints, or filesystem paths.",
      },
      isError: true,
    });
    expect(generate).not.toHaveBeenCalled();

    expect(
      await imageTools?.execute({
        name: CREATE_IMAGE_TOOL_NAME,
        inputJson: JSON.stringify({ prompt: "A lighthouse at dusk" }),
      }),
    ).toMatchObject({
      result: {
        status: "completed",
        jobId,
        modelId,
        profileInstanceId,
        images: [{ attachmentId, mime: "image/png", size: 128 }],
      },
    });
  });

  it("offers icon sets only where the host port can make them, inside the folder", async () => {
    const attachmentId = decodeImageArtifactId("10000000-0000-4000-8000-000000000222");
    const generate = vi.fn(async () => ({ status: "agent-draws" as const }));
    const iconSet = vi.fn(async () => ({
      status: "saved" as const,
      directory: "public",
      files: ["public/favicon-16.png"],
      snippets: { html: "<link>", manifestIcons: "[]" },
    }));
    const without = CREATE_IMAGE_MEDIA_TOOL_PLUGIN.createTools(
      basePort({ imageGeneration: { isAvailable: () => true, generate } }),
    );
    expect(JSON.stringify(without?.definitions)).not.toContain("icon-set");
    const offered = CREATE_IMAGE_MEDIA_TOOL_PLUGIN.createTools(
      basePort({ imageGeneration: { isAvailable: () => true, generate, iconSet } }),
    );
    expect(JSON.stringify(offered?.definitions)).toContain("icon-set");
    const run = (input: Record<string, unknown>) =>
      offered?.execute({ name: CREATE_IMAGE_TOOL_NAME, inputJson: JSON.stringify(input) });
    const request = { operation: "icon-set", attachmentId, target: "web", directory: "public/" };

    expect(await run({ ...request, directory: "../site" })).toMatchObject({ isError: true });
    expect(await run({ ...request, directory: "/abs" })).toMatchObject({ isError: true });
    expect(await run({ ...request, target: "windows" })).toMatchObject({ isError: true });
    expect(iconSet).not.toHaveBeenCalled();

    expect(await run(request)).toEqual({
      result: {
        status: "saved",
        directory: "public",
        files: ["public/favicon-16.png"],
        html: "<link>",
        manifestIcons: "[]",
        message:
          "Octant did not edit any HTML or manifest file. Place the link tags and manifest icons yourself.",
      },
    });
    expect(iconSet).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentId, target: "web", directory: "public" }),
    );
    await run({ ...request, directory: "./" });
    expect(iconSet).toHaveBeenLastCalledWith(expect.objectContaining({ directory: "." }));
  });
});

describe("octant_create_video", () => {
  const jobId = decodeVideoJobId("c5000000-0000-4000-8000-000000000001");
  const clipId = decodeVideoClipId("c5000000-0000-4000-8000-000000000002");
  const profileInstanceId = decodeProviderInstanceId("c5000000-0000-4000-8000-000000000003");
  const modelId = decodeProviderModelId("gemini-omni-1.2-flash");

  function videoPort(save = true) {
    const generate = vi.fn(async () => ({
      status: "completed" as const,
      jobId,
      clipId,
      modelId,
      profileInstanceId,
      durationSeconds: 8,
      resolution: "720p",
      sizeBytes: 1234,
    }));
    const saveClip = vi.fn(async (input: { readonly relativePath: string }) => ({
      status: "saved" as const,
      relativePath: input.relativePath,
    }));
    const port = basePort({
      videoGeneration: {
        isAvailable: () => true,
        describeModels: () => "Gemini Omni Flash: 3-15 s; 720p, 1080p.",
        generate,
        ...(save ? { save: saveClip } : {}),
      },
    });
    return { port, generate, saveClip };
  }

  it("is offered only where the host grants video generation, naming the ready models", () => {
    expect(CREATE_VIDEO_MEDIA_TOOL_PLUGIN.createTools(basePort())).toBeUndefined();
    const tools = CREATE_VIDEO_MEDIA_TOOL_PLUGIN.createTools(videoPort().port);
    expect(tools?.definitions[0]?.name).toBe(CREATE_VIDEO_TOOL_NAME);
    expect(tools?.definitions[0]?.description).toContain("Gemini Omni Flash: 3-15 s");
  });

  it("passes the agent's clip options to the host and reports the finished clip", async () => {
    const { port, generate } = videoPort();
    const tools = CREATE_VIDEO_MEDIA_TOOL_PLUGIN.createTools(port);
    const result = await tools?.execute({
      name: CREATE_VIDEO_TOOL_NAME,
      inputJson: JSON.stringify({
        prompt: "  A paper boat on a pond\n",
        durationSeconds: 8,
        resolution: "720p",
        firstFrame: { kind: "attachment" },
      }),
    });
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: "A paper boat on a pond",
        durationSeconds: 8,
        resolution: "720p",
        firstFrame: { kind: "attachment" },
        references: [],
      }),
    );
    expect(result?.result).toMatchObject({ status: "completed", clipId });
  });

  it("refuses credentials, fractional lengths, and saves that are not MP4 files in the folder", async () => {
    const { port, generate, saveClip } = videoPort();
    const tools = CREATE_VIDEO_MEDIA_TOOL_PLUGIN.createTools(port);
    for (const input of [
      { prompt: "x", apiKey: "secret" },
      { prompt: "x", durationSeconds: 2.5 },
      { operation: "save", clipId, relativePath: "clip.mov" },
      { operation: "save", clipId, relativePath: "../clip.mp4" },
    ]) {
      const result = await tools?.execute({
        name: CREATE_VIDEO_TOOL_NAME,
        inputJson: JSON.stringify(input),
      });
      expect(result?.isError).toBe(true);
    }
    expect(generate).not.toHaveBeenCalled();
    expect(saveClip).not.toHaveBeenCalled();
  });

  it("returns a refusal before quoting a prompt that exceeds the video limit after trimming", async () => {
    const { port, generate } = videoPort();
    const tools = CREATE_VIDEO_MEDIA_TOOL_PLUGIN.createTools(port);
    const prompt = "x".repeat(MAX_VIDEO_PROMPT_CHARACTERS);
    const oversized = await tools?.execute({
      name: CREATE_VIDEO_TOOL_NAME,
      inputJson: JSON.stringify({ prompt: ` ${prompt}x ` }),
    });
    expect(oversized?.isError).toBe(true);
    expect(generate).not.toHaveBeenCalled();

    await tools?.execute({
      name: CREATE_VIDEO_TOOL_NAME,
      inputJson: JSON.stringify({ prompt: ` ${prompt} ` }),
    });
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ prompt }));
  });

  it("explains that a Chat thread has no folder to save a clip into", async () => {
    const tools = CREATE_VIDEO_MEDIA_TOOL_PLUGIN.createTools(videoPort(false).port);
    const result = await tools?.execute({
      name: CREATE_VIDEO_TOOL_NAME,
      inputJson: JSON.stringify({ operation: "save", clipId, relativePath: "clips/boat.mp4" }),
    });
    expect(result).toMatchObject({ isError: true });
  });
});
