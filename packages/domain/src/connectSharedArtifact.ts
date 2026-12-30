// What of an artifact goes along when it is shared with other people, and what
// comes back when one of them has changed it. Each id and path that points home
// leaves as a name that says nothing, and the owner's own stands there again
// when it returns. docs/design/connect-shared-artifacts.md, "What goes along",
// owns the rules.

import {
  CANVAS_MAX_SOURCE_ENTRIES,
  isCanvasShareSafeText,
  THREAD_ROUTE,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDesignAssetSource,
  type CanvasDesignFont,
  type CanvasSourceId,
} from "@octant/contracts";
import {
  decodeConnectSharedArtifact,
  type ConnectSharedArtifact,
} from "@octant/contracts/connect-shared-version";
import { canvasPlainInlineReferences } from "./canvasDocumentPolicy";
import { CanvasPolicyRejected, sourceIdsForBlock, validateCanvasDefinition } from "./canvasPolicy";
import { sharedIdOf, sharedPlaceText, type ConnectSharedPlaceKind } from "./connectSharedForms";

/** Which artifact is shared as what, and how a digest is made: SHA-256 in lowercase hex. */
export interface ConnectSharedPlaces {
  readonly share: string;
  readonly canvasId: string;
  readonly digestOf: (text: string) => string;
}

/** The kinds that have a path for a name, and so an ending that says how to read them. */
const PATHS: ReadonlySet<ConnectSharedPlaceKind> = new Set(["file", "project-file"]);

/** The name that stands for something that points home. It is always the same for the same place. */
export function connectSharedPlaceName(
  places: ConnectSharedPlaces,
  kind: ConnectSharedPlaceKind,
  name: string,
): string {
  const digest = places.digestOf(sharedPlaceText(places, kind, name));
  if (!PATHS.has(kind)) return sharedIdOf(digest);
  return `${digest.slice(0, 16)}${/\.[A-Za-z0-9]{1,8}$/u.exec(name)?.[0] ?? ""}`;
}

/** What a picture, video or font is called in the share, by what the artifact calls it. */
export function connectSharedNameOf(places: ConnectSharedPlaces, enclosure: string): string {
  const at = enclosure.indexOf(":");
  const kind = enclosure.slice(0, at);
  switch (kind) {
    case "generated-image":
    case "browser-capture":
    case "video":
    case "project-file":
      return `${kind}:${connectSharedPlaceName(places, kind, enclosure.slice(at + 1))}`;
    default:
      // A Google font, and a picture that is named by its content.
      return enclosure;
  }
}

interface Swap {
  /** The other name of something, or nothing when there is none. */
  readonly known: (kind: ConnectSharedPlaceKind, name: string) => string | undefined;
  /** The same where a name has to stand. */
  readonly always: (kind: ConnectSharedPlaceKind, name: string) => string;
  /** For a picture that is named by its content. */
  readonly kept: (sha256: string) => string;
}

const asItIs = (name: string): string => name;

/** What a block says when what it points to is unknown. */
function asWords(block: CanvasBlock, words: ReadonlyArray<string | undefined>): CanvasBlock {
  const { blockId, schemaVersion } = block;
  const text = words.filter((each) => each !== undefined && each.trim() !== "").join("\n\n");
  return { blockId, schemaVersion, kind: "rich-text", text: text === "" ? "–" : text };
}

/** Swaps an optional source id, and leaves it out when it is unknown. */
function sourceSwapped<T extends { readonly sourceId?: CanvasSourceId | undefined }>(
  holder: T,
  { known }: Swap,
): T {
  const { sourceId, ...rest } = holder;
  if (sourceId === undefined) return holder;
  const other = known("source", sourceId);
  // The rest of it has every field but the one that may be left out.
  return (other === undefined ? rest : { ...holder, sourceId: other }) as T;
}

function pictureSwapped(
  source: CanvasDesignAssetSource,
  { always, kept }: Swap,
): CanvasDesignAssetSource {
  switch (source.kind) {
    case "generated-image": {
      const imageId = always(source.kind, source.imageId) as typeof source.imageId;
      return { ...source, imageId };
    }
    case "browser-capture": {
      const captureId = always(source.kind, source.captureId) as typeof source.captureId;
      return { ...source, captureId };
    }
    case "project-file":
      return { ...source, path: always(source.kind, source.path) };
    case "kept-image":
      return { ...source, sha256: kept(source.sha256) as typeof source.sha256 };
  }
}

const fontsSwapped = (
  fonts: ReadonlyArray<CanvasDesignFont>,
  { always }: Swap,
): ReadonlyArray<CanvasDesignFont> =>
  fonts.map((font) =>
    font.source.kind === "project-file"
      ? { ...font, source: { ...font.source, path: always("project-file", font.source.path) } }
      : font,
  );

function fieldsSwapped(block: CanvasBlock, swap: Swap): CanvasBlock {
  const { always, kept, known } = swap;
  switch (block.kind) {
    case "citation":
    case "source-reference":
    case "artifact-reference":
    case "file-reference":
    case "preview-reference":
    case "browser-reference":
    case "evidence-reference": {
      const sourceId = known("source", block.sourceId);
      if (sourceId !== undefined) return { ...block, sourceId: sourceId as CanvasSourceId };
      return asWords(block, [block.label, block.kind === "citation" ? block.quote : block.detail]);
    }
    case "code-excerpt":
    case "diff":
      return sourceSwapped(block, swap);
    case "image": {
      if (block.sourceId !== undefined) {
        const swapped = sourceSwapped(block, swap);
        return swapped.sourceId === undefined
          ? asWords(block, [block.title, block.alt, block.caption])
          : swapped;
      }
      const { browserCaptureId, generatedImageId, keptImage } = block;
      if (generatedImageId !== undefined) {
        const id = always("generated-image", generatedImageId) as typeof generatedImageId;
        return { ...block, generatedImageId: id };
      }
      if (browserCaptureId !== undefined) {
        const id = always("browser-capture", browserCaptureId) as typeof browserCaptureId;
        return { ...block, browserCaptureId: id };
      }
      if (keptImage === undefined) return block;
      const sha256 = kept(keptImage.sha256) as typeof keptImage.sha256;
      return { ...block, keptImage: { ...keptImage, sha256 } };
    }
    case "video": {
      const { generatedVideoJobId } = block;
      const id = always("video", generatedVideoJobId) as typeof generatedVideoJobId;
      return { ...block, generatedVideoJobId: id };
    }
    case "plan":
      return {
        ...block,
        tasks: block.tasks.map(({ sourceIds, ...task }) => {
          const others = sourceIds?.flatMap((id) => known("source", id) ?? []);
          return others === undefined || (others.length === 0 && sourceIds?.length !== 0)
            ? task
            : { ...task, sourceIds: others.map((id) => id as CanvasSourceId) };
        }),
      };
    case "treemap":
      return { ...block, nodes: block.nodes.map((node) => sourceSwapped(node, swap)) };
    case "bar-list": {
      const [first, ...others] = block.rows;
      return {
        ...block,
        rows: [sourceSwapped(first, swap), ...others.map((row) => sourceSwapped(row, swap))],
      };
    }
    case "choice": {
      const { candidates, ...rest } = block;
      const others = candidates?.flatMap((candidate) => {
        const id = known("canvas", candidate.canvasId);
        return id === undefined
          ? []
          : [{ ...candidate, canvasId: id as typeof candidate.canvasId }];
      });
      return others === undefined || others.length === 0 ? rest : { ...rest, candidates: others };
    }
    case "design":
      return {
        ...block,
        ...(block.assets === undefined
          ? {}
          : {
              assets: block.assets.map((asset) => ({
                ...asset,
                source: pictureSwapped(asset.source, swap),
              })),
            }),
        ...(block.fonts === undefined ? {} : { fonts: fontsSwapped(block.fonts, swap) }),
      };
    default:
      return block;
  }
}

const SEGMENT = "(?:[A-Za-z0-9._~-]|%[0-9A-F]{2})+";
/** Every address of an artifact, a thread or a file, wherever it stands in a text. */
const ADDRESS = new RegExp(
  `(octant:)(?:(canvas|thread)/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})|(file)/(${SEGMENT}(?:/${SEGMENT})*))`,
  "giu",
);

function addressesSwapped(text: string, { always, known }: Swap): string {
  if (!/octant:/iu.test(text)) return text;
  const placeOf = (
    kind: string | undefined,
    id: string,
    path: string,
  ): readonly [ConnectSharedPlaceKind, string] =>
    kind === undefined
      ? ["file", path]
      : [kind.toLowerCase() === "thread" ? "thread" : "canvas", id];
  // A link that leads nowhere here is its words. Any other address says nothing.
  const kept = canvasPlainInlineReferences(text, (href) => {
    const [, , kind, id = "", , path = ""] = new RegExp(ADDRESS.source, "iu").exec(href) ?? [];
    return known(...placeOf(kind, id, path)) !== undefined;
  });
  return kept.replace(
    ADDRESS,
    (
      _whole,
      scheme: string,
      kind: string | undefined,
      id: string | undefined,
      file: string | undefined,
      path: string | undefined,
    ) => {
      const place = placeOf(kind, id ?? "", path ?? "");
      return `${scheme}${kind ?? file ?? ""}/${known(...place) ?? always(...place)}`;
    },
  );
}

/** The same value with each text in it changed, and with whatever has not changed as it was. */
function textsMapped<T>(value: T, map: (text: string) => string): T;
function textsMapped(value: unknown, map: (text: string) => string): unknown {
  if (typeof value === "string") return map(value);
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => textsMapped(item, map));
    return items.some((item, at) => item !== value[at]) ? items : value;
  }
  const entries = Object.entries(value).map(
    ([key, item]) => [key, textsMapped(item, map)] as const,
  );
  return entries.some(([key, item]) => item !== (value as Record<string, unknown>)[key])
    ? Object.fromEntries(entries)
    : value;
}

type Shared = Pick<
  CanvasDefinition,
  "schemaVersion" | "title" | "designSystem" | "document" | "directions" | "blocks"
>;

function swapped(artifact: Shared, swap: Swap): Shared {
  const { blocks, designSystem, directions, document, schemaVersion, title } = artifact;
  const fonts = designSystem?.fonts;
  const whole: Shared = {
    schemaVersion,
    title,
    ...(designSystem === undefined
      ? {}
      : {
          designSystem: {
            ...designSystem,
            ...(fonts === undefined ? {} : { fonts: fontsSwapped(fonts, swap) }),
          },
        }),
    ...(document === undefined ? {} : { document }),
    ...(directions === undefined ? {} : { directions }),
    blocks: blocks.map((block) => fieldsSwapped(block, swap)),
  };
  return textsMapped(whole, (text) => addressesSwapped(text, swap));
}

/** What others see differently from the owner. */
export interface ConnectSharedLeftOut {
  /** Sources that it names. Others see the words, and not where they lead. */
  readonly sources: number;
  /** Links to other artifacts, threads and files in the text of it. */
  readonly links: number;
}

export type ConnectSharedDeparture =
  | {
      readonly kind: "ready";
      readonly artifact: ConnectSharedArtifact;
      readonly leftOut: ConnectSharedLeftOut;
    }
  | {
      readonly kind: "held-back";
      /**
       * It would act, it holds something that looks like a secret or a path on
       * this computer, or it is no artifact that others could read.
       */
      readonly reason: "acts" | "private-text" | "refused";
      readonly blockId?: CanvasBlock["blockId"];
    };

/** The first text in something that the share filter stops. */
const isPrivate = (value: unknown): boolean => {
  if (typeof value === "string") return !isCanvasShareSafeText(value);
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(isPrivate);
};

/** The artifact as it leaves its owner's computer, or what keeps it there. */
export function connectSharedDeparture(
  definition: CanvasDefinition,
  places: ConnectSharedPlaces,
): ConnectSharedDeparture {
  const acting = definition.blocks.find(({ kind }) => kind === "action");
  if (acting !== undefined) {
    return { kind: "held-back", reason: "acts", blockId: acting.blockId };
  }
  const links = new Set<string>();
  const place = (kind: ConnectSharedPlaceKind, name: string): string => {
    if (kind === "canvas" || kind === "thread" || kind === "file") links.add(`${kind}:${name}`);
    return connectSharedPlaceName(places, kind, name);
  };
  const { blocks, designSystem, directions, ...rest } = swapped(definition, {
    known: place,
    always: place,
    kept: asItIs,
  });
  const { source: _source, ...look } = designSystem ?? {};
  const artifact = {
    ...rest,
    ...(designSystem === undefined ? {} : { designSystem: look }),
    ...(directions === undefined
      ? {}
      : {
          directions: directions.map((direction) => ({
            ...direction,
            origin: {
              ...direction.origin,
              versionId: connectSharedPlaceName(places, "version", direction.origin.versionId),
              sequence: 1,
            },
          })),
        }),
    blocks,
  };
  const stopped = blocks.find(isPrivate);
  if (stopped !== undefined || isPrivate({ ...artifact, blocks: [] })) {
    return {
      kind: "held-back",
      reason: "private-text",
      ...(stopped === undefined ? {} : { blockId: stopped.blockId }),
    };
  }
  const leaving = decoded(artifact);
  if (leaving === undefined || readConnectSharedArtifact(leaving) === undefined) {
    return { kind: "held-back", reason: "refused" };
  }
  const sources = new Set(definition.blocks.flatMap(sourceIdsForBlock)).size;
  return { kind: "ready", artifact: leaving, leftOut: { sources, links: links.size } };
}

/** Nothing when the format has no place for it, such as a text that has grown too long. */
function decoded(artifact: object): ConnectSharedArtifact | undefined {
  try {
    return decodeConnectSharedArtifact(JSON.parse(JSON.stringify(artifact)));
  } catch {
    return undefined;
  }
}

const NOBODY = "00000000-0000-4000-8000-000000000000";
const NO_TIME = "1970-01-01T00:00:00.000Z";

/**
 * A shared artifact as something that Octant can draw and check, with nothing
 * in it about where it was made. Nothing when it is not whole, or has something
 * in it that does not go along.
 */
export function readConnectSharedArtifact(
  artifact: ConnectSharedArtifact,
): CanvasDefinition | undefined {
  if (artifact.blocks.some(({ kind }) => kind === "action")) return undefined;
  if (artifact.designSystem?.source !== undefined) return undefined;
  const sources = [...new Set(artifact.blocks.flatMap(sourceIdsForBlock))];
  if (sources.length > CANVAS_MAX_SOURCE_ENTRIES) return undefined;
  const { blocks, designSystem, directions, document, schemaVersion, title } = artifact;
  try {
    return validateCanvasDefinition({
      schemaVersion,
      title,
      provenance: {
        // Where everything that an artifact can hold may stand.
        mode: THREAD_ROUTE.folder,
        hostId: NOBODY,
        projectId: NOBODY,
        threadId: NOBODY,
        actor: { kind: "local-user", actorId: NOBODY },
        providerInstanceId: NOBODY,
        modelId: "shared",
        createdAt: NO_TIME,
      },
      sourceManifest: sources.map((sourceId) => ({
        sourceId,
        kind: "file",
        hostId: NOBODY,
        projectId: NOBODY,
        opaqueRef: "shared",
        displayName: "Not shared",
      })),
      ...(designSystem === undefined ? {} : { designSystem }),
      ...(document === undefined ? {} : { document }),
      ...(directions === undefined ? {} : { directions }),
      blocks,
    });
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) return undefined;
    throw error;
  }
}

/**
 * What somebody else wrote, as a version of the owner's own artifact. The
 * owner's ids and paths come back wherever they stand by now, and what was
 * taken out comes back from the owner's last version before it. Only what that
 * one names is ever put back, and what others that were shared before it do,
 * since somebody may go back to one of those. Nobody can write a path of the
 * owner's in, or which picture it is, and have that go along with the next
 * version. Nothing when the owner's artifact cannot take it.
 */
export function connectSharedReturn(
  artifact: ConnectSharedArtifact,
  own: CanvasDefinition,
  places: ConnectSharedPlaces,
  /** Those before it, the last one first. */
  earlier: ReadonlyArray<CanvasDefinition> = [],
): CanvasDefinition | undefined {
  const home = new Map<string, string>();
  const rememberAll = (definition: CanvasDefinition): void => {
    const remember = (kind: ConnectSharedPlaceKind, name: string): string => {
      const other = connectSharedPlaceName(places, kind, name);
      home.set(`${kind}:${other}`, name);
      return other;
    };
    const kept = (sha256: string): string => {
      home.set(`kept-image:${sha256}`, sha256);
      return sha256;
    };
    swapped(definition, { known: remember, always: remember, kept });
  };
  let isAllKnown = true;
  const known = (kind: ConnectSharedPlaceKind, name: string): string | undefined => {
    const found = home.get(`${kind}:${name}`);
    if (found === undefined) isAllKnown = false;
    return found;
  };
  const swappedBack = (): Shared =>
    swapped(artifact, {
      known,
      always: (kind, name) => known(kind, name) ?? connectSharedPlaceName(places, kind, name),
      kept: (sha256) =>
        known("kept-image", sha256) ??
        places.digestOf(sharedPlaceText(places, "kept-image", sha256)),
    });
  rememberAll(own);
  let back = swappedBack();
  if (!isAllKnown && earlier.length > 0) {
    earlier.forEach(rememberAll);
    back = swappedBack();
  }
  const { agentEdits, presentation, provenance } = own;
  const source = own.designSystem?.source;
  const origins = new Map(
    [own, ...earlier]
      .toReversed()
      .flatMap(({ directions = [] }) =>
        directions.map(({ directionId, origin }) => [String(directionId), origin] as const),
      ),
  );
  try {
    return validateCanvasDefinition({
      ...back,
      provenance,
      sourceManifest: connectSharedSources(back.blocks, own, earlier),
      ...(presentation === undefined ? {} : { presentation }),
      ...(back.designSystem === undefined
        ? {}
        : {
            designSystem: { ...back.designSystem, ...(source === undefined ? {} : { source }) },
          }),
      ...(back.directions === undefined
        ? {}
        : {
            directions: back.directions.map((direction) => {
              const origin = origins.get(String(direction.directionId));
              if (origin === undefined) return direction;
              const { sequence, versionId } = origin;
              return { ...direction, origin: { ...direction.origin, versionId, sequence } };
            }),
          }),
      ...(agentEdits === undefined ? {} : { agentEdits }),
    });
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) return undefined;
    throw error;
  }
}

/** The sources of a version, and those of others that its blocks name as well. */
export function connectSharedSources(
  blocks: ReadonlyArray<CanvasBlock>,
  { sourceManifest }: Pick<CanvasDefinition, "sourceManifest">,
  others: ReadonlyArray<Pick<CanvasDefinition, "sourceManifest">>,
): CanvasDefinition["sourceManifest"] {
  const there = new Set(sourceManifest.map(({ sourceId }) => sourceId));
  const lacking = new Set(blocks.flatMap(sourceIdsForBlock).filter((id) => !there.has(id)));
  if (lacking.size === 0) return sourceManifest;
  const found = others.flatMap((other) =>
    other.sourceManifest.filter(({ sourceId }) => lacking.delete(sourceId)),
  );
  return [...sourceManifest, ...found];
}

/**
 * What somebody it is shared with has written, as it leaves. An address in it
 * that was not there before leads to something of theirs, and goes as its words.
 */
export function connectSharedReply(
  artifact: ConnectSharedArtifact,
  before: ConnectSharedArtifact,
  places: Pick<ConnectSharedPlaces, "digestOf" | "share">,
): ConnectSharedArtifact | undefined {
  const there = new Set<string>();
  const note = (kind: ConnectSharedPlaceKind, name: string): string => {
    there.add(`${kind}:${name}`);
    return name;
  };
  swapped(before, { known: note, always: note, kept: asItIs });
  const known = (kind: ConnectSharedPlaceKind, name: string) =>
    there.has(`${kind}:${name}`) ? name : undefined;
  const reply = swapped(artifact, {
    known,
    always: (kind, name) =>
      known(kind, name) ?? connectSharedPlaceName({ ...places, canvasId: "" }, kind, name),
    kept: asItIs,
  });
  return decoded(reply);
}
