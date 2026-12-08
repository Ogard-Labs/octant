import {
  GEMINI_IMAGE_ASPECT_RATIOS,
  GEMINI_IMAGE_RESOLUTIONS,
  MAX_IMAGE_VARIANTS,
  OPENAI_IMAGE_QUALITIES,
  OPENAI_IMAGE_SIZES,
  type GeminiImageAspectRatio,
  type GeminiImageResolution,
  type ImageGenerationCustomSource,
  type ImageGenerationProfileView,
  type ImageJob,
  type OpenAiImageQuality,
  type OpenAiImageSize,
  type ProjectImageGenerationChoice,
  type OutsideImageProviderInstance,
  type OutsideProviderDriverListing,
  type OutsideVideoProviderInstance,
  type ProviderInstance,
  type ThreadExportAttachment,
} from "@octant/contracts";
import { isImageProfileDriverKind } from "./providerPolicy";
import { resolveImageCustomSource } from "./imageSourcePolicy";

export type ImageGenerationHonoredOptions =
  | {
      readonly kind: "openai-image-http";
      readonly qualities: ReadonlyArray<OpenAiImageQuality>;
      readonly sizes: ReadonlyArray<OpenAiImageSize>;
      readonly maxVariants: number;
      readonly supportsReferences: boolean;
    }
  | {
      readonly kind: "gemini-native-image-http";
      readonly aspectRatios: ReadonlyArray<GeminiImageAspectRatio>;
      readonly resolutions: ReadonlyArray<GeminiImageResolution>;
      readonly maxVariants: number;
      readonly supportsReferences: boolean;
    }
  | {
      readonly kind: "openai-compatible-http";
      readonly maxVariants: number;
      readonly supportsReferences: boolean;
    }
  | {
      readonly kind: "bfl-image-http";
      readonly maxVariants: number;
      readonly supportsReferences: boolean;
    }
  | {
      readonly kind: "ideogram-image-http";
      readonly maxVariants: number;
      readonly supportsReferences: boolean;
    }
  | {
      readonly kind: "outside-image";
      readonly maxVariants: number;
      readonly supportsReferences: boolean;
    };

// Matches ImageGenerationProfileView.displayName's own Schema.maxLength(120):
// a provider name can be longer than that and would otherwise fail to decode.
const MAX_PROFILE_DISPLAY_NAME_LENGTH = 120;

function boundedDisplayName(name: string): string {
  if (name.length <= MAX_PROFILE_DISPLAY_NAME_LENGTH) return name;
  return `${name.slice(0, MAX_PROFILE_DISPLAY_NAME_LENGTH - 1)}…`;
}

/**
 * Enabled Settings-configured custom image sources, as profile views. Only a
 * `"ready"` resolution is offered here — an `"unavailable"` custom source is
 * Settings' job to surface with its reason, not the picker's.
 *
 * `instanceId` is the real routing key a caller passes straight back to
 * `enqueue` — it cannot be a synthetic per-source identity. Two sources on
 * the same instance (different models) therefore fold into one profile with
 * a combined allowlist, never two profiles sharing one `instanceId`: a
 * second profile at the same id would be unreachable by
 * `profiles.find((p) => p.instanceId === id)` and its model silently
 * rejected against the first profile's one-model allowlist instead.
 *
 * The profile is named for the one source it holds, or for the provider when
 * it holds several; `sourceLabels` carries each source's own label so a job
 * is attributed to the source it ran on, never to a list of every source.
 */
export function listCustomImageProfiles(
  customSources: ReadonlyArray<ImageGenerationCustomSource>,
  instances: ReadonlyArray<ProviderInstance>,
): ReadonlyArray<ImageGenerationProfileView> {
  const byInstance = new Map<
    string,
    {
      readonly instanceId: ImageGenerationProfileView["instanceId"];
      readonly defaultModel: ImageGenerationProfileView["defaultModel"];
      readonly providerName: string;
      readonly sources: Array<{
        readonly modelId: ImageGenerationProfileView["defaultModel"];
        readonly label: string;
      }>;
    }
  >();
  for (const source of customSources) {
    const resolution = resolveImageCustomSource(source, instances);
    if (resolution.status !== "ready") continue;
    const key = String(resolution.instance.id);
    const group = byInstance.get(key);
    if (group === undefined) {
      byInstance.set(key, {
        instanceId: resolution.instance.id,
        defaultModel: resolution.modelId,
        providerName: resolution.instance.displayName,
        sources: [{ modelId: resolution.modelId, label: resolution.label }],
      });
      continue;
    }
    group.sources.push({ modelId: resolution.modelId, label: resolution.label });
  }
  return [...byInstance.values()].map((group) => ({
    instanceId: group.instanceId,
    displayName: boundedDisplayName(
      group.sources.length === 1
        ? (group.sources[0]?.label ?? group.providerName)
        : group.providerName,
    ),
    driverKind: "openai-compatible-image",
    modelAllowlist: group.sources.map((source) => source.modelId),
    defaultModel: group.defaultModel,
    sourceLabels: group.sources,
  }));
}

/**
 * Image generation is bound to enabled Settings profiles. Disabled or
 * non-image instances never appear as something a composer or agent can name.
 * An outside image profile appears only while the host admits its driver
 * package (installed, trusted and enabled at the digest it binds); with no
 * answer from the host it is left out.
 */
export function listEligibleImageProfiles(
  instances: ReadonlyArray<ProviderInstance>,
  customSources: ReadonlyArray<ImageGenerationCustomSource> = [],
  admitsOutsideDriver: (instance: OutsideImageProviderInstance) => boolean = () => false,
): ReadonlyArray<ImageGenerationProfileView> {
  const profiles: Array<ImageGenerationProfileView> = [];
  for (const instance of instances) {
    if (!instance.enabled) continue;
    if (!isImageProfileDriverKind(instance.driverKind)) continue;
    if (instance.driverKind === "outside-image") {
      if (!admitsOutsideDriver(instance)) continue;
      profiles.push({
        instanceId: instance.id,
        displayName: boundedDisplayName(instance.displayName),
        driverKind: "outside-image",
        modelAllowlist: instance.configuration.modelAllowlist,
        defaultModel: instance.configuration.defaultModel,
      });
      continue;
    }
    const configuration = instance.configuration;
    if (configuration.kind === "openai-image-http") {
      profiles.push({
        instanceId: instance.id,
        displayName: instance.displayName,
        driverKind: "openai-image",
        modelAllowlist: configuration.modelAllowlist,
        defaultModel: configuration.defaultModel,
        ...(configuration.quality === undefined ? {} : { quality: configuration.quality }),
        ...(configuration.size === undefined ? {} : { size: configuration.size }),
      });
      continue;
    }
    if (configuration.kind === "gemini-native-image-http") {
      profiles.push({
        instanceId: instance.id,
        displayName: instance.displayName,
        driverKind: "gemini-native-image",
        modelAllowlist: configuration.modelAllowlist,
        defaultModel: configuration.defaultModel,
        ...(configuration.aspectRatio === undefined
          ? {}
          : { aspectRatio: configuration.aspectRatio }),
        ...(configuration.resolution === undefined ? {} : { resolution: configuration.resolution }),
      });
      continue;
    }
    if (configuration.kind === "bfl-image-http") {
      profiles.push({
        instanceId: instance.id,
        displayName: instance.displayName,
        driverKind: "bfl-image",
        modelAllowlist: configuration.modelAllowlist,
        defaultModel: configuration.defaultModel,
      });
      continue;
    }
    if (configuration.kind === "ideogram-image-http") {
      profiles.push({
        instanceId: instance.id,
        displayName: instance.displayName,
        driverKind: "ideogram-image",
        modelAllowlist: configuration.modelAllowlist,
        defaultModel: configuration.defaultModel,
      });
    }
  }
  return [...profiles, ...listCustomImageProfiles(customSources, instances)];
}

/**
 * What an agent's image call does before anyone is asked. A choice the
 * Project keeps generates at every level. A kept choice the host can no
 * longer run is reported so the caller drops it, and the call asks rather
 * than swapping in another model, at Full access too: the person named that
 * model, not whichever is left. With nothing kept, Full access generates on
 * the profile Settings names, else the first ready one, on that profile's
 * default model: the agent's own model suggestion is not a person's choice.
 * Below Full access outside Strict nothing asks either, because Octant's own
 * tools show no card outside Strict (maintainer decision, 2026-12-07, which
 * also approved who is asked before money is spent): the agent's named ready
 * profile, else the kept choice, else the profile Settings names, else the
 * one ready profile; with several ready and none of those, the call is
 * refused with the list so the agent names one. A kept choice that cannot
 * run is dropped there too, not asked about. Plan is refused before this is
 * reached, and the spend ceiling still bounds what runs.
 */
export function imageGenerationWithoutAsking(input: {
  /** Video profiles pass the same three facts, so both media skip the card by one rule. */
  readonly profiles: ReadonlyArray<
    Pick<ImageGenerationProfileView, "instanceId" | "modelAllowlist" | "defaultModel">
  >;
  readonly kept: ProjectImageGenerationChoice | undefined;
  readonly fullAccess: boolean;
  /** The person chose Ask again, so the card comes back at Full access too. */
  readonly askAgain?: boolean | undefined;
  /** The image profile Settings names for Full access; absent means the first ready one. */
  readonly defaultProfileInstanceId?: string | undefined;
  /** The thread runs outside Strict; absent reads as Strict. */
  readonly outsideStrict?: boolean;
  /** The profile and model the agent named, used outside Strict below Full access. */
  readonly requested?: {
    readonly profileInstanceId?: string | undefined;
    readonly modelId?: string | undefined;
  };
}):
  | {
      readonly kind: "generate";
      readonly choice: ProjectImageGenerationChoice;
      readonly keptUnavailable?: true;
    }
  | { readonly kind: "ask"; readonly keptUnavailable: boolean }
  | { readonly kind: "choose"; readonly profileInstanceIds: ReadonlyArray<string> } {
  const { kept, profiles } = input;
  const decidesUnasked =
    input.outsideStrict === true && !input.fullAccess && input.askAgain !== true;
  const profileNamed = (id: string | undefined) =>
    id === undefined ? undefined : profiles.find((profile) => String(profile.instanceId) === id);
  const requested = decidesUnasked ? profileNamed(input.requested?.profileInstanceId) : undefined;
  if (requested !== undefined) {
    const modelId = requested.modelAllowlist.find((id) => String(id) === input.requested?.modelId);
    return {
      kind: "generate",
      choice: {
        profileInstanceId: requested.instanceId,
        modelId: modelId ?? requested.defaultModel,
      },
    };
  }
  let keptUnavailable = false;
  if (kept !== undefined) {
    const runnable = profiles.some(
      (profile) =>
        String(profile.instanceId) === String(kept.profileInstanceId) &&
        profile.modelAllowlist.some((id) => String(id) === String(kept.modelId)),
    );
    if (runnable) return { kind: "generate", choice: kept };
    if (!decidesUnasked) return { kind: "ask", keptUnavailable: true };
    keptUnavailable = true;
  }
  if (decidesUnasked) {
    const chosen =
      profileNamed(input.defaultProfileInstanceId) ??
      (profiles.length === 1 ? profiles[0] : undefined);
    if (chosen === undefined)
      return {
        kind: "choose",
        profileInstanceIds: profiles.map((profile) => String(profile.instanceId)),
      };
    return {
      kind: "generate",
      choice: { profileInstanceId: chosen.instanceId, modelId: chosen.defaultModel },
      ...(keptUnavailable ? { keptUnavailable: true as const } : {}),
    };
  }
  // At Full access the card is skipped: the profile the person named in
  // Settings when it is ready, else the first ready one, on its default model
  // (maintainer decision, 2026-11-16). Strict plugs in here: under Strict,
  // several ready profiles keep today's card.
  if (input.fullAccess && input.askAgain !== true) {
    const named =
      input.defaultProfileInstanceId === undefined
        ? undefined
        : profiles.find(
            (profile) => String(profile.instanceId) === String(input.defaultProfileInstanceId),
          );
    const chosen = named ?? profiles[0];
    if (chosen !== undefined) {
      return {
        kind: "generate",
        choice: { profileInstanceId: chosen.instanceId, modelId: chosen.defaultModel },
      };
    }
  }
  return { kind: "ask", keptUnavailable: false };
}

/**
 * The renderer's reading of which outside image profiles the host admits: the
 * host lists only the outside drivers it admits, so a profile is admitted
 * when an image listing names exactly the package, component, version and
 * digest it binds, and no crash-limit hold is journaled at that digest. The
 * host decides again before any job is reserved or sent.
 */
export function admitsListedOutsideImageDriver(
  listings: ReadonlyArray<OutsideProviderDriverListing> | undefined,
): (instance: OutsideImageProviderInstance) => boolean {
  return (instance) =>
    listsBoundDriver(
      instance,
      (listings ?? []).filter((listing) => listing.imageGeneration !== undefined),
    );
}

/** The same reading for an outside video profile. */
export function admitsListedOutsideVideoDriver(
  listings: ReadonlyArray<OutsideProviderDriverListing> | undefined,
): (instance: OutsideVideoProviderInstance) => boolean {
  return (instance) =>
    listsBoundDriver(
      instance,
      (listings ?? []).filter((listing) => listing.videoGeneration !== undefined),
    );
}

function listsBoundDriver(
  instance: OutsideImageProviderInstance | OutsideVideoProviderInstance,
  listings: ReadonlyArray<OutsideProviderDriverListing>,
): boolean {
  const bound = instance.configuration.driver;
  if (
    instance.driverQuarantine !== undefined &&
    String(instance.driverQuarantine.digest) === String(bound.digest)
  ) {
    return false;
  }
  return listings.some(
    (listing) =>
      String(listing.driver.extensionId) === String(bound.extensionId) &&
      String(listing.driver.packageId) === String(bound.packageId) &&
      String(listing.driver.componentId) === String(bound.componentId) &&
      String(listing.driver.version) === String(bound.version) &&
      String(listing.driver.digest) === String(bound.digest),
  );
}

export function hasEligibleImageProfile(
  instances: ReadonlyArray<ProviderInstance>,
  customSources: ReadonlyArray<ImageGenerationCustomSource> = [],
  admitsOutsideDriver?: (instance: OutsideImageProviderInstance) => boolean,
): boolean {
  return listEligibleImageProfiles(instances, customSources, admitsOutsideDriver).length > 0;
}

/**
 * Options a generation sheet may show for the selected profile kind. Gemini
 * never sees OpenAI quality/size, OpenAI never sees aspect ratio/resolution,
 * and a custom source sees neither — it has no Settings-configured quality or
 * size options of its own.
 */
export function honoredImageGenerationOptions(
  kind:
    | "openai-image-http"
    | "gemini-native-image-http"
    | "openai-compatible-http"
    | "bfl-image-http"
    | "ideogram-image-http"
    | "outside-image",
): ImageGenerationHonoredOptions {
  switch (kind) {
    case "openai-image-http":
      return {
        kind,
        qualities: OPENAI_IMAGE_QUALITIES,
        sizes: OPENAI_IMAGE_SIZES,
        maxVariants: MAX_IMAGE_VARIANTS,
        supportsReferences: true,
      };
    case "gemini-native-image-http":
      return {
        kind,
        aspectRatios: GEMINI_IMAGE_ASPECT_RATIOS,
        resolutions: GEMINI_IMAGE_RESOLUTIONS,
        maxVariants: MAX_IMAGE_VARIANTS,
        supportsReferences: true,
      };
    case "openai-compatible-http":
      return { kind, maxVariants: MAX_IMAGE_VARIANTS, supportsReferences: true };
    case "bfl-image-http":
      // BFL generates exactly one image per submit call: this is a real
      // constraint the provider enforces, not a placeholder ceiling.
      return { kind, maxVariants: 1, supportsReferences: false };
    case "ideogram-image-http":
      // Unlike BFL, Ideogram genuinely supports up to Octant's own variant
      // ceiling in one request; it has no per-call constraint below it.
      return { kind, maxVariants: MAX_IMAGE_VARIANTS, supportsReferences: false };
    case "outside-image":
      // An outside driver receives the references and the variant count; a
      // model that cannot honour them answers `unsupported`, which the job
      // records, rather than Octant guessing at a package's limits.
      return { kind, maxVariants: MAX_IMAGE_VARIANTS, supportsReferences: true };
  }
}

export function imageProfileSupportsReferences(
  profile: Pick<ImageGenerationProfileView, "driverKind">,
): boolean {
  return honoredImageGenerationOptions(imageGenerationConfigurationKind(profile.driverKind))
    .supportsReferences;
}

export function imageGenerationConfigurationKind(
  driverKind: ImageGenerationProfileView["driverKind"],
):
  | "openai-image-http"
  | "gemini-native-image-http"
  | "openai-compatible-http"
  | "bfl-image-http"
  | "ideogram-image-http"
  | "outside-image" {
  switch (driverKind) {
    case "openai-image":
      return "openai-image-http";
    case "gemini-native-image":
      return "gemini-native-image-http";
    case "openai-compatible-image":
      return "openai-compatible-http";
    case "bfl-image":
      return "bfl-image-http";
    case "ideogram-image":
      return "ideogram-image-http";
    case "outside-image":
      return "outside-image";
  }
}

/**
 * Completed generated images as export attachments. Bytes stay omitted; the
 * cut carries identity, media type, size, and generation provenance.
 */
export function generatedImageExportAttachments(
  jobs: ReadonlyArray<ImageJob>,
): ReadonlyArray<ThreadExportAttachment> {
  const attachments: Array<ThreadExportAttachment> = [];
  for (const job of jobs) {
    if (job.status !== "completed") continue;
    for (const [index, artifact] of job.artifacts.entries()) {
      const parent = artifact.evidence.parentArtifactRef;
      attachments.push({
        displayName: `generated-${String(job.id)}-${index + 1}.${imageFileExtension(artifact.mime)}`,
        mediaType: artifact.mime,
        byteLength: artifact.size,
        status: "finalized",
        generation: {
          jobId: job.id,
          profileInstanceId: artifact.evidence.profileInstanceId,
          modelId: artifact.evidence.modelId,
          promptHash: artifact.evidence.promptHash,
          ...(parent === undefined ? {} : { parentAttachmentId: parent.attachmentId }),
        },
      });
    }
  }
  return attachments;
}

export function imageFileExtension(mime: ImageJob["artifacts"][number]["mime"]): string {
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/webp") return "webp";
  if (mime === "image/gif") return "gif";
  return "png";
}
