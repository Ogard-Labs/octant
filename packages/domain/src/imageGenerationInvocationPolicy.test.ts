import type { ImageGenerationCustomSource, ImageJob, ProviderInstance } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  generatedImageExportAttachments,
  hasEligibleImageProfile,
  honoredImageGenerationOptions,
  imageGenerationConfigurationKind,
  imageGenerationWithoutAsking,
  listCustomImageProfiles,
  listEligibleImageProfiles,
  admitsListedOutsideImageDriver,
} from "./imageGenerationInvocationPolicy";

const timestamp = "2026-08-28T12:00:00.000Z";

function openAiImage(enabled = true): ProviderInstance {
  return {
    id: "a1000000-0000-4000-8000-000000000004" as ProviderInstance["id"],
    displayName: "OpenAI Image",
    enabled,
    environmentPolicy: "inherit-host",
    version: 1 as ProviderInstance["version"],
    createdAt: timestamp as ProviderInstance["createdAt"],
    updatedAt: timestamp as ProviderInstance["updatedAt"],
    driverKind: "openai-image",
    configuration: {
      kind: "openai-image-http",
      modelAllowlist: ["gpt-image-2" as never],
      defaultModel: "gpt-image-2" as never,
      quality: "high",
    },
  };
}

function geminiImage(): ProviderInstance {
  return {
    ...openAiImage(),
    id: "a1000000-0000-4000-8000-000000000005" as ProviderInstance["id"],
    displayName: "Gemini Image",
    driverKind: "gemini-native-image",
    configuration: {
      kind: "gemini-native-image-http",
      modelAllowlist: ["gemini-3.1-flash-image" as never],
      defaultModel: "gemini-3.1-flash-image" as never,
      aspectRatio: "16:9",
    },
  };
}

function bflImage(): ProviderInstance {
  return {
    ...openAiImage(),
    id: "a1000000-0000-4000-8000-000000000008" as ProviderInstance["id"],
    displayName: "FLUX",
    driverKind: "bfl-image",
    configuration: {
      kind: "bfl-image-http",
      modelAllowlist: ["flux-pro-1.1" as never],
      defaultModel: "flux-pro-1.1" as never,
    },
  };
}

function ideogramImage(): ProviderInstance {
  return {
    ...openAiImage(),
    id: "a1000000-0000-4000-8000-000000000009" as ProviderInstance["id"],
    displayName: "Ideogram",
    driverKind: "ideogram-image",
    configuration: {
      kind: "ideogram-image-http",
      modelAllowlist: ["ideogram-v3" as never],
      defaultModel: "ideogram-v3" as never,
    },
  };
}

function chatProvider(enabled = true): ProviderInstance {
  return {
    ...openAiImage(enabled),
    driverKind: "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "https://api.openai.com/v1",
      authentication: "bearer",
      protocol: "auto",
      manualModelIds: ["gpt-4o" as never],
    },
  };
}

function recraft(enabled = true): ProviderInstance {
  return { ...chatProvider(enabled), id: "a1000000-0000-4000-8000-000000000007" as never };
}

describe("eligible image profiles", () => {
  it("lists only enabled image profiles, never a chat driver", () => {
    const profiles = listEligibleImageProfiles([
      openAiImage(),
      geminiImage(),
      bflImage(),
      ideogramImage(),
      chatProvider(),
    ]);
    expect(profiles.map((profile) => profile.displayName)).toEqual([
      "OpenAI Image",
      "Gemini Image",
      "FLUX",
      "Ideogram",
    ]);
    expect(hasEligibleImageProfile([chatProvider(), openAiImage(false)])).toBe(false);
    expect(hasEligibleImageProfile([openAiImage()])).toBe(true);
  });

  it("lists an outside image profile only while the host admits its driver", () => {
    const outside = {
      ...openAiImage(),
      id: "a1000000-0000-4000-8000-000000000009" as ProviderInstance["id"],
      displayName: "Example images",
      driverKind: "outside-image",
      configuration: {
        kind: "outside-image",
        driver: {} as never,
        baseUrl: "https://images.example.test",
        modelAllowlist: ["example-image-1" as never],
        defaultModel: "example-image-1" as never,
      },
    } as ProviderInstance;
    // With no answer from the host, an outside profile is never offered.
    expect(listEligibleImageProfiles([outside])).toEqual([]);
    expect(listEligibleImageProfiles([outside], [], () => false)).toEqual([]);
    expect(listEligibleImageProfiles([outside], [], () => true)).toEqual([
      {
        instanceId: outside.id,
        displayName: "Example images",
        driverKind: "outside-image",
        modelAllowlist: ["example-image-1"],
        defaultModel: "example-image-1",
      },
    ]);
  });

  it("reads an outside image profile as admitted only when the host lists its exact driver and holds no crash limit there", () => {
    const driver = {
      extensionId: "a1000000-0000-4000-8000-000000000011",
      packageId: "a1000000-0000-4000-8000-000000000012",
      componentId: "images",
      version: "1.0.0",
      digest: `sha256:${"c".repeat(64)}`,
    };
    const profile = {
      ...openAiImage(),
      driverKind: "outside-image",
      configuration: {
        kind: "outside-image",
        driver,
        baseUrl: "https://images.example.test",
        modelAllowlist: ["example-image-1"],
        defaultModel: "example-image-1",
      },
    } as never;
    const listing = {
      driver,
      displayName: "Example images",
      source: "local-folder",
      installed: true,
      trusted: true,
      imageGeneration: { models: [{ modelId: "example-image-1" }] },
    } as never;
    expect(admitsListedOutsideImageDriver([listing])(profile)).toBe(true);
    expect(admitsListedOutsideImageDriver(undefined)(profile)).toBe(false);
    expect(
      admitsListedOutsideImageDriver([
        {
          ...(listing as object),
          driver: { ...driver, digest: `sha256:${"d".repeat(64)}` },
        } as never,
      ])(profile),
    ).toBe(false);
    expect(
      admitsListedOutsideImageDriver([
        { ...(listing as object), imageGeneration: undefined } as never,
      ])(profile),
    ).toBe(false);
    expect(
      admitsListedOutsideImageDriver([listing])({
        ...(profile as object),
        driverQuarantine: {
          reason: "crash-limit",
          digest: driver.digest,
          quarantinedAt: timestamp,
        },
      } as never),
    ).toBe(false);
  });

  it("lists a BFL image profile with no quality, size, or aspect ratio fields", () => {
    const profiles = listEligibleImageProfiles([bflImage()]);
    expect(profiles).toEqual([
      {
        instanceId: bflImage().id,
        displayName: "FLUX",
        driverKind: "bfl-image",
        modelAllowlist: ["flux-pro-1.1"],
        defaultModel: "flux-pro-1.1",
      },
    ]);
  });

  it("lists an Ideogram image profile with no quality, size, or aspect ratio fields", () => {
    const profiles = listEligibleImageProfiles([ideogramImage()]);
    expect(profiles).toEqual([
      {
        instanceId: ideogramImage().id,
        displayName: "Ideogram",
        driverKind: "ideogram-image",
        modelAllowlist: ["ideogram-v3"],
        defaultModel: "ideogram-v3",
      },
    ]);
  });

  it("omits a disabled image profile", () => {
    expect(listEligibleImageProfiles([openAiImage(false)])).toEqual([]);
  });

  it("appends ready custom sources after the fixed-kind profiles", () => {
    const instance = recraft();
    const customSources: ReadonlyArray<ImageGenerationCustomSource> = [
      { providerInstanceId: instance.id, modelId: "recraftv3" as never, label: "Recraft" },
    ];
    const profiles = listEligibleImageProfiles([openAiImage(), instance], customSources);
    expect(profiles.map((profile) => profile.displayName)).toEqual(["OpenAI Image", "Recraft"]);
    expect(profiles[1]).toMatchObject({
      driverKind: "openai-compatible-image",
      modelAllowlist: ["recraftv3"],
      defaultModel: "recraftv3",
    });
    expect(hasEligibleImageProfile([instance], customSources)).toBe(true);
    expect(hasEligibleImageProfile([instance])).toBe(false);
  });
});

describe("an agent's image generation before anyone is asked", () => {
  const one = listEligibleImageProfiles([openAiImage()]);
  const two = listEligibleImageProfiles([openAiImage(), geminiImage()]);
  const kept = { profileInstanceId: openAiImage().id, modelId: "gpt-image-2" } as never;

  it("generates with the choice the Project keeps, at every level", () => {
    for (const fullAccess of [false, true]) {
      expect(imageGenerationWithoutAsking({ profiles: two, kept, fullAccess })).toEqual({
        kind: "generate",
        choice: kept,
      });
    }
  });

  it("chooses in one order outside Strict at every level: the kept choice, Settings' profile, the agent's ready profile, then the first ready", () => {
    for (const fullAccess of [false, true]) {
      const outside = { fullAccess, outsideStrict: true } as const;
      const agentNamesGemini = {
        profileInstanceId: String(geminiImage().id),
        modelId: "gemini-3.1-flash-image",
      };
      // The person's kept choice comes before the agent's name.
      expect(
        imageGenerationWithoutAsking({
          ...outside,
          profiles: two,
          kept,
          requested: agentNamesGemini,
        }),
      ).toEqual({ kind: "generate", choice: kept });
      // So does the profile Settings names.
      expect(
        imageGenerationWithoutAsking({
          ...outside,
          profiles: two,
          kept: undefined,
          defaultProfileInstanceId: String(openAiImage().id),
          requested: agentNamesGemini,
        }),
      ).toEqual({
        kind: "generate",
        choice: { profileInstanceId: openAiImage().id, modelId: "gpt-image-2" },
      });
      // With no choice of the person's, the agent's ready profile replaces the first pick.
      expect(
        imageGenerationWithoutAsking({
          ...outside,
          profiles: two,
          kept: undefined,
          requested: agentNamesGemini,
        }),
      ).toEqual({
        kind: "generate",
        choice: { profileInstanceId: geminiImage().id, modelId: "gemini-3.1-flash-image" },
      });
      // Several ready and nothing named or kept: the first ready, never a refusal.
      expect(imageGenerationWithoutAsking({ ...outside, profiles: two, kept: undefined })).toEqual({
        kind: "generate",
        choice: { profileInstanceId: openAiImage().id, modelId: "gpt-image-2" },
      });
    }
  });

  it("uses the agent's profile on its default model when the named model is not on its list", () => {
    expect(
      imageGenerationWithoutAsking({
        profiles: two,
        kept: undefined,
        fullAccess: false,
        outsideStrict: true,
        requested: { profileInstanceId: String(geminiImage().id), modelId: "not-offered" },
      }),
    ).toEqual({
      kind: "generate",
      choice: { profileInstanceId: geminiImage().id, modelId: "gemini-3.1-flash-image" },
    });
  });

  it("asks below Full access under Strict, and wherever the person chose Ask again", () => {
    expect(
      imageGenerationWithoutAsking({ profiles: one, kept: undefined, fullAccess: false }),
    ).toEqual({ kind: "ask", keptUnavailable: false });
    expect(
      imageGenerationWithoutAsking({
        profiles: one,
        kept: undefined,
        fullAccess: false,
        outsideStrict: true,
        askAgain: true,
      }),
    ).toEqual({ kind: "ask", keptUnavailable: false });
  });

  it("weighs the agent's name only outside Strict, so Full access under Strict keeps its first ready pick", () => {
    expect(
      imageGenerationWithoutAsking({
        profiles: two,
        kept: undefined,
        fullAccess: true,
        requested: { profileInstanceId: String(geminiImage().id) },
      }),
    ).toEqual({
      kind: "generate",
      choice: { profileInstanceId: openAiImage().id, modelId: "gpt-image-2" },
    });
  });

  it("drops a kept choice the host can no longer run and asks, never swapping in another model", () => {
    const gone = { profileInstanceId: openAiImage().id, modelId: "retired-model" } as never;
    expect(imageGenerationWithoutAsking({ profiles: two, kept: gone, fullAccess: false })).toEqual({
      kind: "ask",
      keptUnavailable: true,
    });
    expect(imageGenerationWithoutAsking({ profiles: one, kept: gone, fullAccess: true })).toEqual({
      kind: "ask",
      keptUnavailable: true,
    });
    expect(
      imageGenerationWithoutAsking({
        profiles: one,
        kept: gone,
        fullAccess: false,
        outsideStrict: true,
      }),
    ).toEqual({ kind: "ask", keptUnavailable: true });
  });

  it("generates at Full access with the default model of the only ready profile", () => {
    expect(
      imageGenerationWithoutAsking({ profiles: one, kept: undefined, fullAccess: true }),
    ).toEqual({
      kind: "generate",
      choice: { profileInstanceId: openAiImage().id, modelId: "gpt-image-2" },
    });
  });

  it("asks at Full access again once the person chose Ask again", () => {
    expect(
      imageGenerationWithoutAsking({
        profiles: two,
        kept: undefined,
        fullAccess: true,
        askAgain: true,
      }),
    ).toEqual({ kind: "ask", keptUnavailable: false });
  });

  it("generates at Full access on the profile Settings names, else the first ready, and asks below it", () => {
    expect(
      imageGenerationWithoutAsking({ profiles: two, kept: undefined, fullAccess: true }),
    ).toEqual({
      kind: "generate",
      choice: { profileInstanceId: openAiImage().id, modelId: "gpt-image-2" },
    });
    expect(
      imageGenerationWithoutAsking({
        profiles: two,
        kept: undefined,
        fullAccess: true,
        defaultProfileInstanceId: String(geminiImage().id),
      }),
    ).toMatchObject({ kind: "generate", choice: { profileInstanceId: geminiImage().id } });
    // A named profile that is not ready falls back to the first ready one.
    expect(
      imageGenerationWithoutAsking({
        profiles: two,
        kept: undefined,
        fullAccess: true,
        defaultProfileInstanceId: "removed-profile",
      }),
    ).toMatchObject({ kind: "generate", choice: { profileInstanceId: openAiImage().id } });
    expect(
      imageGenerationWithoutAsking({ profiles: two, kept: undefined, fullAccess: false }),
    ).toEqual({ kind: "ask", keptUnavailable: false });
    expect(
      imageGenerationWithoutAsking({ profiles: one, kept: undefined, fullAccess: false }),
    ).toEqual({ kind: "ask", keptUnavailable: false });
  });
});

describe("custom image profiles", () => {
  it("lists a ready custom source and omits an unavailable one", () => {
    const ready = recraft();
    const customSources: ReadonlyArray<ImageGenerationCustomSource> = [
      { providerInstanceId: ready.id, modelId: "recraftv3" as never, label: "Recraft" },
      {
        providerInstanceId: "a1000000-0000-4000-8000-000000000fff" as never,
        modelId: "gone" as never,
        label: "Removed",
      },
    ];
    const profiles = listCustomImageProfiles(customSources, [ready]);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      instanceId: ready.id,
      displayName: "Recraft",
      driverKind: "openai-compatible-image",
      modelAllowlist: ["recraftv3"],
      defaultModel: "recraftv3",
    });
  });

  it("omits a custom source whose instance is disabled", () => {
    const disabled = recraft(false);
    const customSources: ReadonlyArray<ImageGenerationCustomSource> = [
      { providerInstanceId: disabled.id, modelId: "recraftv3" as never, label: "Recraft" },
    ];
    expect(listCustomImageProfiles(customSources, [disabled])).toEqual([]);
  });

  it("folds two models on the same instance into one profile, never two profiles at one instanceId", () => {
    const instance = recraft();
    const customSources: ReadonlyArray<ImageGenerationCustomSource> = [
      { providerInstanceId: instance.id, modelId: "recraftv3" as never, label: "Recraft square" },
      {
        providerInstanceId: instance.id,
        modelId: "recraftv3-vector" as never,
        label: "Recraft vector",
      },
    ];
    const profiles = listCustomImageProfiles(customSources, [instance]);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]).toMatchObject({
      instanceId: instance.id,
      driverKind: "openai-compatible-image",
      modelAllowlist: ["recraftv3", "recraftv3-vector"],
      defaultModel: "recraftv3",
      sourceLabels: [
        { modelId: "recraftv3", label: "Recraft square" },
        { modelId: "recraftv3-vector", label: "Recraft vector" },
      ],
    });
  });

  it("names the provider, never a list of every source on it, when several share one instance", () => {
    const instance = recraft();
    const customSources: ReadonlyArray<ImageGenerationCustomSource> = [
      { providerInstanceId: instance.id, modelId: "recraftv3" as never, label: "Recraft square" },
      {
        providerInstanceId: instance.id,
        modelId: "recraftv3-vector" as never,
        label: "Recraft vector",
      },
    ];
    const [profile] = listCustomImageProfiles(customSources, [instance]);
    expect(profile?.displayName).toBe(instance.displayName);
    expect(profile?.displayName).not.toContain("Recraft square");
  });

  it("bounds a long provider name to the profile contract's 120-character limit", () => {
    const instance = { ...recraft(), displayName: "a".repeat(200) };
    const label = "a".repeat(120);
    const customSources: ReadonlyArray<ImageGenerationCustomSource> = [
      { providerInstanceId: instance.id, modelId: "recraftv3" as never, label },
      { providerInstanceId: instance.id, modelId: "recraftv3-vector" as never, label },
    ];
    const profiles = listCustomImageProfiles(customSources, [instance]);
    expect(profiles).toHaveLength(1);
    expect(profiles[0]?.displayName.length).toBeLessThanOrEqual(120);
    expect(profiles[0]?.displayName.endsWith("…")).toBe(true);
  });
});

describe("generation options a selected model can honor", () => {
  it("shows OpenAI quality and size, not Gemini aspect ratio", () => {
    const options = honoredImageGenerationOptions("openai-image-http");
    expect(options.kind).toBe("openai-image-http");
    if (options.kind !== "openai-image-http") return;
    expect(options.qualities).toContain("high");
    expect(options.sizes).toContain("1024x1024");
    expect(options.maxVariants).toBe(4);
    expect("aspectRatios" in options).toBe(false);
  });

  it("shows Gemini aspect ratio and resolution, not OpenAI quality", () => {
    const options = honoredImageGenerationOptions("gemini-native-image-http");
    expect(options.kind).toBe("gemini-native-image-http");
    if (options.kind !== "gemini-native-image-http") return;
    expect(options.aspectRatios).toContain("16:9");
    expect(options.resolutions).toContain("1K");
    expect("qualities" in options).toBe(false);
  });

  it("shows neither quality nor aspect ratio for a custom source", () => {
    const options = honoredImageGenerationOptions("openai-compatible-http");
    expect(options).toEqual({
      kind: "openai-compatible-http",
      maxVariants: 4,
      supportsReferences: true,
    });
  });

  it("caps BFL at one variant and no reference support, a real provider constraint", () => {
    const options = honoredImageGenerationOptions("bfl-image-http");
    expect(options).toEqual({
      kind: "bfl-image-http",
      maxVariants: 1,
      supportsReferences: false,
    });
  });

  it("allows Ideogram up to Octant's own variant ceiling, unlike BFL's single-image constraint", () => {
    const options = honoredImageGenerationOptions("ideogram-image-http");
    expect(options).toEqual({
      kind: "ideogram-image-http",
      maxVariants: 4,
      supportsReferences: false,
    });
  });
});

describe("image generation configuration kind", () => {
  it("maps every driver kind to its configuration kind exhaustively", () => {
    expect(imageGenerationConfigurationKind("openai-image")).toBe("openai-image-http");
    expect(imageGenerationConfigurationKind("gemini-native-image")).toBe(
      "gemini-native-image-http",
    );
    expect(imageGenerationConfigurationKind("openai-compatible-image")).toBe(
      "openai-compatible-http",
    );
    expect(imageGenerationConfigurationKind("bfl-image")).toBe("bfl-image-http");
    expect(imageGenerationConfigurationKind("ideogram-image")).toBe("ideogram-image-http");
  });
});

describe("generated image export attachments", () => {
  it("includes completed artifacts with provenance and omits unfinished jobs", () => {
    const parent = {
      attachmentId:
        "a1000000-0000-4000-8000-000000000010" as ImageJob["artifacts"][number]["attachmentId"],
      hash: "b".repeat(64),
      size: 12,
      mime: "image/png" as const,
    };
    const completed: ImageJob = {
      id: "a1000000-0000-4000-8000-000000000001" as ImageJob["id"],
      status: "completed",
      threadKind: "chat-thread",
      scopeId: "a1000000-0000-4000-8000-000000000003" as ImageJob["scopeId"],
      profileInstanceId: openAiImage().id,
      modelId: "gpt-image-2" as ImageJob["modelId"],
      promptHash: "a".repeat(64),
      parentArtifactRef: parent,
      artifacts: [
        {
          attachmentId:
            "a1000000-0000-4000-8000-000000000002" as ImageJob["artifacts"][number]["attachmentId"],
          hash: "c".repeat(64),
          size: 48,
          mime: "image/png",
          evidence: {
            profileInstanceId: openAiImage().id,
            modelId: "gpt-image-2" as ImageJob["modelId"],
            promptHash: "a".repeat(64),
            jobId: "a1000000-0000-4000-8000-000000000001" as ImageJob["id"],
            parentArtifactRef: parent,
          },
        },
      ],
      version: 3 as ImageJob["version"],
      createdAt: timestamp as ImageJob["createdAt"],
      updatedAt: timestamp as ImageJob["updatedAt"],
    };
    const { parentArtifactRef: _parent, ...runningBase } = completed;
    const running: ImageJob = {
      ...runningBase,
      id: "a1000000-0000-4000-8000-000000000009" as ImageJob["id"],
      status: "running",
      artifacts: [],
      version: 2 as ImageJob["version"],
    };
    const attachments = generatedImageExportAttachments([completed, running]);
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({
      displayName: `generated-${String(completed.id)}-1.png`,
      mediaType: "image/png",
      byteLength: 48,
      status: "finalized",
      generation: {
        jobId: completed.id,
        modelId: "gpt-image-2",
        parentAttachmentId: parent.attachmentId,
      },
    });
  });

  it("names exported images from media type and job identity", () => {
    const jpegJob: ImageJob = {
      id: "a1000000-0000-4000-8000-000000000021" as ImageJob["id"],
      status: "completed",
      threadKind: "chat-thread",
      scopeId: "a1000000-0000-4000-8000-000000000003" as ImageJob["scopeId"],
      profileInstanceId: openAiImage().id,
      modelId: "gpt-image-2" as ImageJob["modelId"],
      promptHash: "a".repeat(64),
      artifacts: [
        {
          attachmentId:
            "a1000000-0000-4000-8000-000000000022" as ImageJob["artifacts"][number]["attachmentId"],
          hash: "c".repeat(64),
          size: 48,
          mime: "image/jpeg",
          evidence: {
            profileInstanceId: openAiImage().id,
            modelId: "gpt-image-2" as ImageJob["modelId"],
            promptHash: "a".repeat(64),
            jobId: "a1000000-0000-4000-8000-000000000021" as ImageJob["id"],
          },
        },
      ],
      version: 3 as ImageJob["version"],
      createdAt: timestamp as ImageJob["createdAt"],
      updatedAt: timestamp as ImageJob["updatedAt"],
    };
    expect(generatedImageExportAttachments([jpegJob])[0]?.displayName).toBe(
      `generated-${String(jpegJob.id)}-1.jpg`,
    );
  });
});
