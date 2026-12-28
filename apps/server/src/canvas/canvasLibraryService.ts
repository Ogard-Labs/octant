import type { EventActor, UtcTimestamp } from "@octant/contracts";
import {
  canvasBrandScheme,
  type CanvasDefinition,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import {
  CANVAS_LIBRARY_AGGREGATE_TYPE,
  CANVAS_LIBRARY_LOOK_REMOVED,
  CANVAS_LIBRARY_LOOK_SAVED,
  CANVAS_LIBRARY_MAX_LOOKS,
  CANVAS_LIBRARY_MAX_TEMPLATES,
  CANVAS_LIBRARY_TEMPLATE_REMOVED,
  CANVAS_LIBRARY_TEMPLATE_SAVED,
  CanvasLibraryLookRemoved,
  CanvasLibraryLookSaved,
  CanvasLibraryTemplateRemoved,
  CanvasLibraryTemplateSaved,
  decodeCanvasLibraryResult,
  type CanvasLibraryListing,
  type CanvasLibraryLook,
  type CanvasLibraryRefusalReason,
  type CanvasLibraryResult,
  type CanvasLibraryTemplate,
  type CanvasTemplateOmission,
} from "@octant/contracts/canvas-library";
import {
  canvasLibraryLookFindings,
  canvasLookWithoutProjectFaces,
  canvasLibraryLookRefusal,
  canvasTemplateContents,
  readCanvasLookFile,
} from "@octant/domain/canvas-library-policy";
import { validateCanvasDefinition } from "@octant/domain";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";

/** The one aggregate the person's library of looks and templates lives in. */
const CANVAS_LIBRARY_AGGREGATE_ID = "00000000-0000-4000-8000-0000000000e1";

const decodeLookSaved = Schema.decodeUnknownSync(CanvasLibraryLookSaved);
const decodeLookRemoved = Schema.decodeUnknownSync(CanvasLibraryLookRemoved);
const decodeTemplateSaved = Schema.decodeUnknownSync(CanvasLibraryTemplateSaved);
const decodeTemplateRemoved = Schema.decodeUnknownSync(CanvasLibraryTemplateRemoved);

export function registerCanvasLibraryEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_LIBRARY_LOOK_SAVED, 1, CanvasLibraryLookSaved)
    .register(CANVAS_LIBRARY_LOOK_REMOVED, 1, CanvasLibraryLookRemoved)
    .register(CANVAS_LIBRARY_TEMPLATE_SAVED, 1, CanvasLibraryTemplateSaved)
    .register(CANVAS_LIBRARY_TEMPLATE_REMOVED, 1, CanvasLibraryTemplateRemoved);
}

export interface CanvasLibraryServiceDependencies {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
  /** The person on this computer; a paired device's changes name that device. */
  readonly actor: EventActor;
}

/** A Canvas's newest version as the person saving it reads it. */
export interface CanvasLibrarySaveSource {
  readonly definition: CanvasDefinition;
  /** The Canvas carries outside content, so a Canvas made from the template will too. */
  readonly outsideContent: boolean;
}

/**
 * The person's own looks and templates, kept on this computer. Every change
 * is journaled and the list is folded from the journal when the host starts,
 * so it rebuilds from the record alone. Only routes the person's window or a
 * device they paired calls reach it: no agent tool saves here, so an agent can
 * make a look or a template in a Canvas but never keep one on its own.
 */
export class CanvasLibraryService {
  readonly #dependencies: CanvasLibraryServiceDependencies;
  #looks: ReadonlyArray<CanvasLibraryLook> = [];
  #templates: ReadonlyArray<CanvasLibraryTemplate> = [];
  #version = 0;

  constructor(dependencies: CanvasLibraryServiceDependencies) {
    this.#dependencies = dependencies;
    this.#hydrate();
  }

  listing(): CanvasLibraryListing {
    return {
      looks: this.#looks,
      templates: this.#templates.map((template) => ({
        templateId: template.templateId,
        title: template.title,
        savedAt: template.savedAt,
        blockCount: template.blocks.length,
        ...(template.designSystem === undefined ? {} : { lookName: template.designSystem.name }),
        ...(template.outsideContent === true ? { outsideContent: true as const } : {}),
        omitted: template.omitted,
      })),
    };
  }

  look(lookId: string): CanvasLibraryLook | undefined {
    return this.#looks.find((look) => String(look.lookId) === lookId);
  }

  template(templateId: string): CanvasLibraryTemplate | undefined {
    return this.#templates.find((template) => String(template.templateId) === templateId);
  }

  /** Keep the look a Canvas wears, under its own name or the one the person typed. */
  saveLook(
    source: Pick<CanvasLibrarySaveSource, "definition">,
    name: string | undefined,
    actor?: EventActor,
  ): CanvasLibraryResult {
    const worn = source.definition.designSystem;
    if (worn === undefined || canvasBrandScheme(worn.brand) === undefined) {
      return refused(
        "not-a-look",
        "This artifact wears no look to save. Choose one under Look… first.",
      );
    }
    return this.#keepLook(
      {
        name: name ?? worn.name,
        brand: worn.brand,
        ...(worn.fonts === undefined || worn.fonts.length === 0 ? {} : { fonts: worn.fonts }),
      },
      actor,
    );
  }

  /** Keep a look read from a look file, once it passes the same checks. */
  importLook(text: string, actor?: EventActor): CanvasLibraryResult {
    const read = readCanvasLookFile(text);
    if (read.kind === "refused") return refused("not-a-look", read.message);
    return this.#keepLook(read.designSystem, actor);
  }

  /**
   * Keep a Canvas as a starting point. What resolves only under its own
   * Project or thread is left out and listed, and what is kept must still be a
   * Canvas the host would admit.
   */
  saveTemplate(
    source: CanvasLibrarySaveSource,
    title: string | undefined,
    actor?: EventActor,
  ): CanvasLibraryResult {
    if (this.#templates.length >= CANVAS_LIBRARY_MAX_TEMPLATES) {
      return refused(
        "full",
        `Your templates hold at most ${String(CANVAS_LIBRARY_MAX_TEMPLATES)}. Remove one first.`,
      );
    }
    const { definition } = source;
    const contents = canvasTemplateContents(definition);
    const { directions: _directions, designSystem: _designSystem, ...rest } = definition;
    try {
      validateCanvasDefinition({
        ...rest,
        sourceManifest: [],
        blocks: contents.blocks,
        ...(contents.designSystem === undefined ? {} : { designSystem: contents.designSystem }),
      });
    } catch (error) {
      return refused(
        "check-failed",
        `This artifact cannot be kept as a template: ${error instanceof Error ? error.message : "it does not pass Octant's checks."}`,
      );
    }
    const template: CanvasLibraryTemplate = {
      templateId: this.#dependencies.uuid() as never,
      title: title ?? definition.title,
      savedAt: this.#dependencies.clock(),
      schemaVersion: definition.schemaVersion,
      blocks: contents.blocks,
      ...(contents.presentation === undefined ? {} : { presentation: contents.presentation }),
      ...(contents.designSystem === undefined ? {} : { designSystem: contents.designSystem }),
      ...(source.outsideContent ? { outsideContent: true as const } : {}),
      omitted: contents.omitted,
    };
    return this.#commit(CANVAS_LIBRARY_TEMPLATE_SAVED, { template }, actor, contents.omitted);
  }

  removeLook(lookId: string, actor?: EventActor): CanvasLibraryResult {
    if (this.look(lookId) === undefined) {
      return refused("not-found", "That look is no longer in your library.");
    }
    return this.#commit(CANVAS_LIBRARY_LOOK_REMOVED, { lookId }, actor);
  }

  removeTemplate(templateId: string, actor?: EventActor): CanvasLibraryResult {
    if (this.template(templateId) === undefined) {
      return refused("not-found", "That template is no longer in your library.");
    }
    return this.#commit(CANVAS_LIBRARY_TEMPLATE_REMOVED, { templateId }, actor);
  }

  #keepLook(
    designSystem: Pick<CanvasDesignSystem, "name" | "brand" | "fonts">,
    actor: EventActor | undefined,
  ): CanvasLibraryResult {
    if (this.#looks.length >= CANVAS_LIBRARY_MAX_LOOKS) {
      return refused(
        "full",
        `Your looks hold at most ${String(CANVAS_LIBRARY_MAX_LOOKS)}. Remove one first.`,
      );
    }
    // A Project face resolves only under its Project, and the library is the
    // host's: the face is left out and named, and its stacks fall back.
    const portable = canvasLookWithoutProjectFaces(designSystem);
    const kept = portable.designSystem;
    const refusal = canvasLibraryLookRefusal(canvasLibraryLookFindings(kept));
    if (refusal !== undefined) return refused("check-failed", refusal);
    const look: CanvasLibraryLook = {
      lookId: this.#dependencies.uuid() as never,
      savedAt: this.#dependencies.clock(),
      designSystem: {
        name: kept.name,
        brand: kept.brand,
        ...(kept.fonts === undefined || kept.fonts.length === 0 ? {} : { fonts: kept.fonts }),
      },
    };
    return this.#commit(
      CANVAS_LIBRARY_LOOK_SAVED,
      { look },
      actor,
      portable.omitted.length === 0 ? undefined : portable.omitted,
    );
  }

  #commit(
    eventName: string,
    payload: unknown,
    actor: EventActor | undefined,
    omitted?: ReadonlyArray<CanvasTemplateOmission>,
  ): CanvasLibraryResult {
    try {
      this.#dependencies.journal.append({
        aggregate: {
          aggregateType: CANVAS_LIBRARY_AGGREGATE_TYPE,
          aggregateId: CANVAS_LIBRARY_AGGREGATE_ID,
        },
        expectedVersion: this.#version,
        events: [
          {
            eventId: this.#dependencies.uuid(),
            eventName,
            eventVersion: 1,
            correlationId: this.#dependencies.uuid(),
            actor: actor ?? this.#dependencies.actor,
            occurredAt: this.#dependencies.clock(),
            payload,
          },
        ],
      });
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        this.#hydrate();
        return refused("unavailable", "Your library changed while saving. Try again.");
      }
      throw error;
    }
    this.#apply(eventName, payload);
    this.#version += 1;
    return decodeCanvasLibraryResult({
      kind: "canvas-library",
      library: this.listing(),
      ...(omitted === undefined ? {} : { omitted }),
    });
  }

  #apply(eventName: string, payload: unknown): void {
    switch (eventName) {
      case CANVAS_LIBRARY_LOOK_SAVED: {
        const { look } = decodeLookSaved(payload);
        this.#looks = [
          ...this.#looks.filter((entry) => String(entry.lookId) !== String(look.lookId)),
          look,
        ];
        return;
      }
      case CANVAS_LIBRARY_LOOK_REMOVED: {
        const { lookId } = decodeLookRemoved(payload);
        this.#looks = this.#looks.filter((entry) => String(entry.lookId) !== String(lookId));
        return;
      }
      case CANVAS_LIBRARY_TEMPLATE_SAVED: {
        const { template } = decodeTemplateSaved(payload);
        this.#templates = [
          ...this.#templates.filter(
            (entry) => String(entry.templateId) !== String(template.templateId),
          ),
          template,
        ];
        return;
      }
      case CANVAS_LIBRARY_TEMPLATE_REMOVED: {
        const { templateId } = decodeTemplateRemoved(payload);
        this.#templates = this.#templates.filter(
          (entry) => String(entry.templateId) !== String(templateId),
        );
        return;
      }
    }
  }

  #hydrate(): void {
    this.#looks = [];
    this.#templates = [];
    this.#version = 0;
    for (const envelope of replayAggregateTypesInOrder(this.#dependencies.journal, [
      CANVAS_LIBRARY_AGGREGATE_TYPE,
    ])) {
      // A record this build cannot read is skipped, not fatal: the rest of the
      // library still opens.
      try {
        this.#apply(envelope.eventName, envelope.payload);
      } catch {
        // Skipped.
      }
      this.#version = envelope.aggregateVersion;
    }
  }
}

function refused(reason: CanvasLibraryRefusalReason, message: string): CanvasLibraryResult {
  return decodeCanvasLibraryResult({ kind: "canvas-library-refused", reason, message });
}
