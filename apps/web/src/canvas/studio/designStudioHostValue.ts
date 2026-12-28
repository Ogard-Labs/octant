import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  CANVAS_MAX_BLOCKS,
  decodeCanvasBlockId,
  type CanvasDefinition,
  type CanvasDesignBlock,
} from "@octant/contracts/canvas";
import { CanvasDesignFrameId } from "@octant/contracts/canvas-identity";
import { Schema } from "effect";
import {
  MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS,
  type CanvasContextSelection,
} from "@octant/contracts/canvasContext";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { PickerGroup } from "@octant/domain";
import type { CanvasSelectionWithoutId } from "../canvasCommentAgentTurn";
import type { DesignStudioAgentOutcome, DesignStudioHost } from "./designStudioHost";
import type { StudioMarksPictures } from "./studioMarksPicture";
import type { StudioMark } from "./studioTypes";
import {
  studioAskPrompt,
  studioBuildInCodePrompt,
  studioCritiquePrompt,
  studioExplorePrompt,
  studioGenerateImagePrompt,
  studioPickedLayers,
  studioStartFromPrompt,
  studioSystemComponentPrompt,
  type StudioPromptCanvas,
  type StudioSystemComponent,
} from "./studioAgentPrompts";

/** One turn Studio hands the owning thread, with the parts of the Canvas it points at. */
export interface DesignStudioTurn {
  readonly prompt: string;
  /** Names the send, so a retry of the same request is the same turn. */
  readonly attemptKey: string;
  readonly selections: ReadonlyArray<CanvasSelectionWithoutId>;
  /** Pictures already staged on the owning thread, which the turn carries. */
  readonly attachmentIds?: ReadonlyArray<string>;
}

/** An ask the host never answered: the message as it was sent, and the pictures it carries. */
export interface HeldStudioAsk {
  readonly turn: DesignStudioTurn;
  readonly pictures?: StudioMarksPictures;
}

/**
 * The most unanswered asks a window holds for a retry. Studio lets go of an
 * ask when the person closes it or asks something else, so more than one is
 * rare; past this, the oldest is dropped with its pictures.
 */
export const MAX_HELD_STUDIO_ASKS = 4;

/** A page of a Studio Canvas: every block is a design that is not a document. */
export function designStudioPages(
  definition: Pick<CanvasDefinition, "blocks">,
): ReadonlyArray<CanvasDesignBlock> | undefined {
  const pages = definition.blocks.filter(
    (block): block is CanvasDesignBlock => block.kind === "design" && block.size !== "document",
  );
  return pages.length === 0 || pages.length !== definition.blocks.length ? undefined : pages;
}

/** A display name the selection contract takes: trimmed, short, and free of path separators. */
export function designStudioSelectionLabel(text: string): string {
  const cleaned = text
    .replace(/[\\/]+/g, "-")
    .trim()
    .slice(0, 256)
    .trim();
  return cleaned === "" ? "Design" : cleaned;
}

function promptCanvas(
  definition: Pick<CanvasDefinition, "title">,
  canvasId: string,
  sequence: number,
  block: CanvasDesignBlock,
): StudioPromptCanvas {
  return {
    canvasTitle: definition.title,
    canvasId,
    sequence,
    block: {
      blockId: String(block.blockId),
      title: block.title,
      frames: block.frames.map((frame) => ({
        frameId: String(frame.frameId),
        title: frame.title,
      })),
    },
  };
}

/** The element ids a Canvas selection may name, as its contract reads them. */
const SELECTION_ELEMENT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * The Canvas parts a Studio turn carries as context: the design first, then
 * each picked frame or layer, within the composer's own limit.
 */
export function designStudioTurnSelections(input: {
  readonly canvasId: CanvasContextSelection["canvasId"];
  readonly versionId: CanvasContextSelection["versionId"];
  readonly sequence: number;
  readonly displayName: string;
  readonly block: CanvasDesignBlock;
  readonly targets: ReadonlyArray<{ readonly frameId: string; readonly layerId?: string }>;
}): ReadonlyArray<CanvasSelectionWithoutId> {
  const base = {
    canvasId: input.canvasId,
    versionId: input.versionId,
    sequence: input.sequence,
    displayName: designStudioSelectionLabel(input.displayName),
    scope: "element" as const,
  };
  const first: CanvasSelectionWithoutId = {
    ...base,
    target: {
      kind: "block" as const,
      blockId: input.block.blockId,
      label: designStudioSelectionLabel(input.block.title),
    },
  };
  const rest = input.targets
    .flatMap((target): ReadonlyArray<CanvasSelectionWithoutId> => {
      const frame = input.block.frames.find((entry) => String(entry.frameId) === target.frameId);
      if (frame === undefined) return [];
      // A layer id the selection cannot name points at its frame instead.
      const layerId =
        target.layerId !== undefined && SELECTION_ELEMENT_ID.test(target.layerId)
          ? target.layerId
          : undefined;
      return [
        {
          ...base,
          target: {
            kind: "frame",
            blockId: input.block.blockId,
            frameId: frame.frameId,
            ...(layerId === undefined ? {} : { elementId: layerId }),
            label: designStudioSelectionLabel(
              layerId === undefined ? frame.title : `${frame.title} #${layerId}`,
            ),
          },
        },
      ];
    })
    .slice(0, MAX_FOLDERLESS_TURN_CANVAS_SELECTIONS - 1);
  return [first, ...rest];
}

const NEW_PAGE_HTML =
  '<section data-octant-id="root" style="padding:32px;display:flex;flex-direction:column;gap:16px"><h1 data-octant-id="heading">New page</h1><p data-octant-id="body">Draw boxes and text, or insert a section from Assets.</p></section>';

/**
 * A new page after the one open: a static design in the same size, look,
 * styles, and fonts, with one frame. A running design's script and libraries
 * stay on their own page.
 */
export function designStudioNewPage(
  definition: Pick<CanvasDefinition, "blocks">,
  source: CanvasDesignBlock,
):
  | {
      readonly ok: true;
      readonly blocks: CanvasDefinition["blocks"];
      readonly page: CanvasDesignBlock;
    }
  | { readonly ok: false; readonly message: string } {
  if (definition.blocks.length >= CANVAS_MAX_BLOCKS) {
    return {
      ok: false,
      message: `An artifact holds at most ${String(CANVAS_MAX_BLOCKS)} blocks, so no page can be added.`,
    };
  }
  const taken = new Set(definition.blocks.map((block) => String(block.blockId)));
  let index = definition.blocks.length + 1;
  while (taken.has(`page-${String(index)}`)) index += 1;
  const frame = source.frames[0];
  const page: CanvasDesignBlock = {
    kind: "design",
    // The page takes its source's version, so the size, look, and fonts it
    // copies stay within the gates that version passed.
    schemaVersion: source.schemaVersion,
    blockId: decodeCanvasBlockId(`page-${String(index)}`),
    title: `Page ${String(index)}`,
    size: source.size,
    ...(source.theme === undefined ? {} : { theme: source.theme }),
    ...(source.brand === undefined ? {} : { brand: source.brand }),
    ...(source.styles === undefined ? {} : { styles: source.styles }),
    // The shared styles may name the source's declared images.
    ...(source.assets === undefined ? {} : { assets: source.assets }),
    ...(source.fonts === undefined ? {} : { fonts: source.fonts }),
    frames: [
      {
        frameId: Schema.decodeUnknownSync(CanvasDesignFrameId)("frame-1"),
        title: "Frame 1",
        html: NEW_PAGE_HTML,
        ...(frame?.customSize === undefined ? {} : { customSize: frame.customSize }),
      },
    ],
  };
  const at = definition.blocks.findIndex((block) => block.blockId === source.blockId);
  const blocks = [...definition.blocks];
  blocks.splice(at === -1 ? blocks.length : at + 1, 0, page);
  return { ok: true, blocks, page };
}

const STUDIO_DIRECTION_SLUG = /[^a-z0-9]+/g;

/** A direction id from its name, unique among the ones the Canvas already holds. */
export function designStudioDirectionId(name: string, taken: ReadonlySet<string>): string {
  const slug =
    name
      .toLowerCase()
      .replace(STUDIO_DIRECTION_SLUG, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "direction";
  let candidate = `dir-${slug}`;
  for (let index = 2; taken.has(candidate); index += 1) {
    candidate = `dir-${slug}-${String(index)}`;
  }
  return candidate;
}

export interface DesignStudioHostInput {
  readonly definition: CanvasDefinition;
  readonly canvasId: CanvasContextSelection["canvasId"];
  readonly versionId: CanvasContextSelection["versionId"];
  readonly sequence: number;
  readonly mode: ThreadRoute;
  readonly activeBlockId: string;
  readonly onSelectPage: (blockId: string) => void;
  /** Adds a page; absent where the Canvas cannot be edited. */
  readonly onAddPage?: () => void;
  /** Sends a turn to the Canvas's owning thread; absent where it cannot be reached. */
  readonly send?: (turn: DesignStudioTurn) => Promise<DesignStudioAgentOutcome>;
  /**
   * Saves what the person changed in Studio before a turn is sent, and answers
   * the version the agent will read. Absent where nothing can be edited.
   */
  readonly settle?: () => Promise<
    | {
        readonly ok: true;
        readonly versionId: CanvasContextSelection["versionId"];
        readonly sequence: number;
      }
    | { readonly ok: false; readonly message: string }
  >;
  /** The models a direction may run on; absent outside Work and Code. */
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  /**
   * Saves directions branched from a design and answers their ids and blocks,
   * or why it could not; absent where the Canvas cannot be edited.
   */
  readonly branchDirections?: (
    blockId: string,
    names: ReadonlyArray<{
      readonly directionId: string;
      readonly name: string;
      readonly brief: string;
    }>,
  ) => Promise<
    | {
        readonly ok: true;
        readonly directions: ReadonlyArray<{
          readonly directionId: string;
          readonly blockId: string;
        }>;
        readonly versionId: CanvasContextSelection["versionId"];
        readonly sequence: number;
      }
    | { readonly ok: false; readonly message: string }
  >;
  /**
   * Draws each marked frame of the version a turn names with the marks over
   * it, and stages the pictures on the owning thread. Absent, or answering
   * undefined, the marks travel as text alone.
   */
  readonly stageMarksPictures?: (request: {
    readonly versionId: CanvasContextSelection["versionId"];
    readonly block: CanvasDesignBlock;
    readonly marks: ReadonlyArray<StudioMark>;
  }) => Promise<StudioMarksPictures | undefined>;
  /**
   * Asks the host never confirmed, by ask id. The window keeps it across
   * renders, so every retry of an ask resends the message the first press
   * sent, with its pictures and the version it named, however far the head
   * has moved since.
   */
  readonly heldAsks?: Map<string, HeldStudioAsk>;
  /** Opens a checkout thread draft in the Canvas's Project; absent without one. */
  readonly startCheckoutThread?: (prompt: string) => void;
  readonly phoneLink?: string;
  readonly sendToPhone?: DesignStudioHost["sendToPhone"];
  readonly exportFrames?: DesignStudioHost["exportFrames"];
  readonly copyFrame?: DesignStudioHost["copyFrame"];
  readonly lookName?: string;
  /** The Project design system's component catalog, when it declares one. */
  readonly systemComponents?: {
    readonly systemName: string;
    readonly components: ReadonlyArray<StudioSystemComponent>;
  };
}

/** What Studio is given to reach its pages, the owning thread, and hand-off. */
export function buildDesignStudioHost(input: DesignStudioHostInput): DesignStudioHost {
  const pages = designStudioPages(input.definition) ?? [];
  const blockOf = (blockId: string) => pages.find((block) => String(block.blockId) === blockId);
  const missing: DesignStudioAgentOutcome = {
    status: "refused",
    message: "This design is no longer on the artifact.",
  };
  const send = input.send;
  const workLike = input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout;
  const host: {
    -readonly [Key in keyof DesignStudioHost]: DesignStudioHost[Key];
  } = {
    pages: {
      list: pages.map((block) => ({
        blockId: String(block.blockId),
        title: block.title,
        runsScript: block.runsScript === true,
      })),
      activeBlockId: input.activeBlockId,
      onSelect: input.onSelectPage,
      ...(input.onAddPage === undefined ? {} : { onAdd: input.onAddPage }),
    },
    ...(input.phoneLink === undefined ? {} : { phoneLink: input.phoneLink }),
    ...(input.sendToPhone === undefined ? {} : { sendToPhone: input.sendToPhone }),
    ...(input.exportFrames === undefined ? {} : { exportFrames: input.exportFrames }),
    ...(input.copyFrame === undefined ? {} : { copyFrame: input.copyFrame }),
    ...(input.systemComponents === undefined || input.systemComponents.components.length === 0
      ? {}
      : { systemComponents: input.systemComponents }),
  };
  if (send !== undefined) {
    // Each turn is made against the version the agent will read: what the
    // person changed in Studio is saved first, and the prompt and its
    // selections name the version that save made.
    type Head = {
      readonly versionId: CanvasContextSelection["versionId"];
      readonly sequence: number;
    };
    type Made = {
      readonly prompt: string;
      readonly targets: ReadonlyArray<{ readonly frameId: string; readonly layerId?: string }>;
      /**
       * Pictures staged for this turn, dropped again if the host refuses it,
       * and held for a retry if the host never answered.
       */
      readonly pictures?: StudioMarksPictures;
    };
    const heldAsks = input.heldAsks;
    const forget = (askId: string) => {
      const held = heldAsks?.get(askId);
      heldAsks?.delete(askId);
      // A picture the host already took stays with its message; the thread
      // refuses to discard it.
      void held?.pictures?.discard();
    };
    const hold = (askId: string, held: HeldStudioAsk) => {
      if (heldAsks === undefined) return;
      heldAsks.delete(askId);
      heldAsks.set(askId, held);
      for (const oldest of heldAsks.keys()) {
        if (heldAsks.size <= MAX_HELD_STUDIO_ASKS) break;
        forget(oldest);
      }
    };
    const sendAbout = async (
      kind: string,
      blockId: string,
      make: (
        canvas: StudioPromptCanvas,
        head: Head,
        block: CanvasDesignBlock,
      ) => Made | Promise<Made>,
      options: { readonly at?: Head; readonly askId?: string } = {},
    ): Promise<DesignStudioAgentOutcome> => {
      const block = blockOf(blockId);
      if (block === undefined) return missing;
      const { at, askId } = options;
      // A retry of an ask the host never answered resends that message as it
      // was, so the host answers it as the same turn even after the head
      // moved; a fresh one would queue the ask twice.
      const held = askId === undefined ? undefined : heldAsks?.get(askId);
      let turn = held?.turn;
      let pictures = held?.pictures;
      if (turn === undefined) {
        let head = at ?? { versionId: input.versionId, sequence: input.sequence };
        if (at === undefined && input.settle !== undefined) {
          const settled = await input.settle();
          if (!settled.ok) return { status: "refused", message: settled.message };
          head = settled;
        }
        const made = await make(
          promptCanvas(input.definition, String(input.canvasId), head.sequence, block),
          head,
          block,
        );
        pictures = made.pictures;
        turn = {
          prompt: made.prompt,
          attemptKey: (askId === undefined
            ? [kind, String(input.canvasId), String(head.sequence), made.prompt]
            : [kind, String(input.canvasId), askId]
          ).join("\n"),
          selections: designStudioTurnSelections({
            canvasId: input.canvasId,
            versionId: head.versionId,
            sequence: head.sequence,
            displayName: input.definition.title,
            block,
            targets: made.targets,
          }),
          ...(made.pictures === undefined ? {} : { attachmentIds: made.pictures.attachmentIds }),
        };
      }
      const outcome = await send(turn);
      // A send the host never answered may have been taken with its
      // pictures, so the message and its pictures are kept for its retry
      // rather than dropped.
      const unconfirmed = outcome.status === "refused" && outcome.unconfirmed === true;
      if (askId !== undefined) {
        if (unconfirmed) hold(askId, { turn, ...(pictures === undefined ? {} : { pictures }) });
        else heldAsks?.delete(askId);
      }
      if (outcome.status !== "sent" && !unconfirmed) await pictures?.discard();
      return outcome;
    };
    const stageMarksPictures = input.stageMarksPictures;
    host.ask = (request) =>
      sendAbout(
        "studio-ask",
        request.blockId,
        async (canvas, head, block) => {
          // The picture is drawn from the version the agent will read, which
          // holds what the person just changed in Studio.
          const pictures =
            request.marks.length === 0 || stageMarksPictures === undefined
              ? undefined
              : await stageMarksPictures({
                  versionId: head.versionId,
                  block,
                  marks: request.marks,
                }).catch(() => undefined);
          return {
            prompt: studioAskPrompt({
              canvas,
              prompt: request.prompt,
              picks: request.picks,
              marks: request.marks,
              ...(pictures === undefined ? {} : { picturedFrameIds: pictures.frameIds }),
            }),
            targets: studioPickedLayers(request.picks, request.marks),
            ...(pictures === undefined ? {} : { pictures }),
          };
        },
        { askId: request.askId },
      );
    host.forgetAsk = forget;
    host.critique = (request) =>
      sendAbout("studio-critique", request.blockId, (canvas) => ({
        prompt: studioCritiquePrompt({ canvas, frameIds: request.frameIds }),
        targets: request.frameIds.map((frameId) => ({ frameId })),
      }));
    const system = host.systemComponents;
    if (system !== undefined) {
      host.systemComponents = {
        ...system,
        add: (request) => {
          const component = system.components.find((entry) => entry.id === request.componentId);
          if (component === undefined) {
            return Promise.resolve({
              status: "refused",
              message: "The design system no longer lists that component.",
            });
          }
          return sendAbout("studio-system-component", request.blockId, (canvas) => ({
            prompt: studioSystemComponentPrompt({
              canvas,
              systemName: system.systemName,
              component,
              frameId: request.frameId,
              ...(request.afterLayerId === undefined ? {} : { afterLayerId: request.afterLayerId }),
            }),
            targets:
              request.afterLayerId === undefined
                ? [{ frameId: request.frameId }]
                : [{ frameId: request.frameId, layerId: request.afterLayerId }],
          }));
        },
      };
    }
    host.generateImage = (request) =>
      sendAbout("studio-image", request.blockId, (canvas) => ({
        prompt: studioGenerateImagePrompt({
          canvas,
          frameId: request.frameId,
          layerId: request.layerId,
          prompt: request.prompt,
        }),
        targets: [{ frameId: request.frameId, layerId: request.layerId }],
      }));
    if (workLike) {
      host.startFrom = (request) =>
        sendAbout("studio-start", request.blockId, (canvas) => ({
          prompt: studioStartFromPrompt({ canvas, source: request.source, note: request.note }),
          targets: [],
        }));
    }
    const branch = input.branchDirections;
    if (workLike && branch !== undefined && input.providerGroups !== undefined) {
      host.explore = {
        providerGroups: input.providerGroups,
        start: async (request) => {
          if (blockOf(request.blockId) === undefined) return missing;
          const taken = new Set(
            (input.definition.directions ?? []).map((direction) => String(direction.directionId)),
          );
          const named = request.briefs.map((brief) => {
            const directionId = designStudioDirectionId(brief.name, taken);
            taken.add(directionId);
            return { directionId, name: brief.name, brief: brief.brief };
          });
          const branched = await branch(request.blockId, named);
          if (!branched.ok) return { status: "refused", message: branched.message };
          // One group per Explore, within the 64 characters a delegate's
          // compare group may hold: the design and the version it branched at.
          const compareGroup = `explore-${request.blockId.slice(0, 32)}-${String(branched.sequence)}`;
          return sendAbout(
            "studio-explore",
            request.blockId,
            (canvas) => ({
              prompt: studioExplorePrompt({
                canvas,
                compareGroup,
                directions: branched.directions.flatMap((direction, index) => {
                  const brief = request.briefs[index];
                  return brief === undefined ? [] : [{ ...direction, brief }];
                }),
              }),
              targets: [],
            }),
            { at: branched },
          );
        },
      };
    }
  }
  const startCheckoutThread = input.startCheckoutThread;
  if (startCheckoutThread !== undefined) {
    host.buildInCode = (request) => {
      const block = blockOf(request.blockId);
      if (block === undefined) return;
      startCheckoutThread(
        studioBuildInCodePrompt({
          canvas: promptCanvas(input.definition, String(input.canvasId), input.sequence, block),
          frameIds: request.frameIds,
          lookName: input.lookName,
        }),
      );
    };
  }
  return host;
}
