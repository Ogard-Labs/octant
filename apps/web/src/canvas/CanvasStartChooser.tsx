import "../styles/canvas-forms.css";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type {
  CanvasContributedTemplateSummary,
  CanvasLibraryTemplateSummary,
} from "@octant/contracts/canvas-library";
import type { CanvasDocumentRecipe } from "@octant/contracts/canvas-skill";
import {
  CANVAS_QUICK_STARTS,
  canvasQuickStart,
  type CanvasQuickStartKind,
  type CanvasStart,
} from "@octant/domain/canvas-quick-starts";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useMediaQueryMatches } from "../theme/useMediaQueryMatches";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";
import { CanvasMiniature, KIND_BLOCKS, type MiniatureBlock } from "./CanvasMiniature";
import { groupCanvasStartOptions, libraryStartValue } from "./canvasRecipeGroups";

/** Everything a Canvas can start from beside the host's own quick starts. */
export interface CanvasStartSources {
  readonly recipes: ReadonlyArray<CanvasDocumentRecipe>;
  /** The templates the person kept in their library on this host. */
  readonly libraryTemplates: ReadonlyArray<CanvasLibraryTemplateSummary>;
  /** The templates trusted, enabled skills offer. */
  readonly skillTemplates: ReadonlyArray<CanvasContributedTemplateSummary>;
}

const NOTHING_OFFERED: CanvasStartSources = {
  recipes: [],
  libraryTemplates: [],
  skillTemplates: [],
};

/**
 * What the host offers to start a Canvas from. A host without the recipe or
 * the library route, or one whose list fails to load, still offers the quick
 * starts; the other groups do not appear.
 */
export function useCanvasStartSources(client: Pick<CanvasClient, "recipes" | "library">): {
  readonly sources: CanvasStartSources;
  readonly setLibraryTemplates: (templates: ReadonlyArray<CanvasLibraryTemplateSummary>) => void;
} {
  const [sources, setSources] = useState(NOTHING_OFFERED);
  useEffect(() => {
    let current = true;
    client.recipes?.().then(
      ({ recipes }) => {
        if (current) setSources((before) => ({ ...before, recipes }));
      },
      () => undefined,
    );
    client.library?.().then(
      (result) => {
        if (!current || result.kind !== "canvas-library") return;
        const { templates, contributed } = result.library;
        setSources((before) => ({
          ...before,
          libraryTemplates: templates,
          skillTemplates: contributed?.templates ?? [],
        }));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client]);
  return {
    sources,
    setLibraryTemplates: (libraryTemplates) =>
      setSources((before) => ({ ...before, libraryTemplates })),
  };
}

/** What a chooser opens on: an empty page, which every host offers. */
export const DEFAULT_CANVAS_START: string = CANVAS_QUICK_STARTS[0].templateId;

/** What each quick start opens as, for its drawing. */
export const QUICK_START_BLOCKS: Readonly<
  Record<CanvasQuickStartKind, ReadonlyArray<MiniatureBlock>>
> = {
  document: KIND_BLOCKS.document,
  sheet: KIND_BLOCKS.spreadsheet,
  presentation: KIND_BLOCKS.deck,
};

export function blockCount(count: number): string {
  return count === 1 ? "1 block" : `${String(count)} blocks`;
}

function templateLine(template: {
  readonly blockCount: number;
  readonly lookName?: string | undefined;
}): string {
  const look = template.lookName === undefined ? "" : `, in ${template.lookName}`;
  return `${blockCount(template.blockCount)}${look}`;
}

/**
 * Where a new Canvas starts: a quick start, one of the host's recipes, or a
 * template the person or a skill keeps.
 *
 * The groups are a short tab list; the open group's starting points are tiles,
 * each a drawing of what it opens with over its name; the chosen one's line
 * stands under the frame. Choosing a
 * group chooses its first tile, so what is chosen is always in view. Every
 * group's panel stands in the same grid cell of one fixed frame, so the dialog
 * keeps its size as the group changes; the panels not shown are inert and
 * hidden from assistive technology. The tiles stay one radio group with one
 * tab stop, and each tile's line is its accessible description.
 */
export function CanvasStartChooser(props: {
  readonly sources: CanvasStartSources;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  const { onChange, sources, value } = props;
  const idPrefix = useId();
  const stackRef = useRef<HTMLDivElement>(null);
  // Under about 640px the groups become a row above the tiles, and the arrow
  // keys that move along them follow.
  const narrow = useMediaQueryMatches("(max-width: 640px)");
  const groups = groupCanvasStartOptions(
    [
      ...CANVAS_QUICK_STARTS.map((start) => ({
        value: start.templateId,
        title: start.title,
        description: start.summary,
        blocks: QUICK_START_BLOCKS[start.kind],
      })),
      ...sources.recipes.map((recipe) => ({
        value: String(recipe.id),
        title: recipe.title,
        description: recipe.summary ?? recipe.whenToUse,
        blocks: recipe.skeleton,
      })),
    ],
    sources.libraryTemplates.map((template) => ({
      value: libraryStartValue(String(template.templateId)),
      title: template.title,
      description: templateLine(template),
      blocks: KIND_BLOCKS.mixed,
    })),
    sources.skillTemplates.map((template) => ({
      value: libraryStartValue(String(template.templateId)),
      title: template.title,
      description: `From ${template.skill}: ${template.summary ?? templateLine(template)}`,
      blocks: KIND_BLOCKS.mixed,
    })),
  );
  const shown =
    groups.find((group) => group.options.some((option) => option.value === value)) ?? groups[0];
  const chosen = shown?.options.find((option) => option.value === value);

  // The chosen tile clears the fade at the frame's edge when its group opens.
  useLayoutEffect(() => {
    stackRef.current
      ?.querySelector('[data-open="true"] [aria-checked="true"]')
      ?.scrollIntoView?.({ block: "nearest" });
  }, [value]);

  return (
    <div className="canvas-start-from">
      <OctantTabs
        className="canvas-start-from__frame"
        onValueChange={(next) => {
          const group = groups.find((candidate) => candidate.id === next);
          if (group !== undefined && group !== shown) onChange(group.options[0].value);
        }}
        orientation={narrow ? "horizontal" : "vertical"}
        value={shown?.id}
      >
        <OctantTabsList
          activateOnFocus
          aria-label="Template groups"
          className="canvas-start-from__groups"
        >
          {groups.map((group) => (
            <OctantTabsTab
              className="canvas-start-from__group"
              id={`${idPrefix}-tab-${group.id}`}
              key={group.id}
              value={group.id}
            >
              {group.label}
            </OctantTabsTab>
          ))}
        </OctantTabsList>
        <div className="canvas-start-from__stack" ref={stackRef}>
          {groups.map((group) => {
            const open = group === shown;
            return (
              <div
                aria-hidden={open ? undefined : true}
                aria-labelledby={`${idPrefix}-tab-${group.id}`}
                className="canvas-start-from__panel"
                data-open={open ? "true" : "false"}
                inert={!open}
                key={group.id}
                role="tabpanel"
              >
                <OctantRadioGroup
                  aria-label="Start from"
                  className="picture-tiles"
                  onValueChange={onChange}
                  value={value}
                >
                  {group.options.map((option) => {
                    const descriptionId = `${idPrefix}-${option.value}`;
                    return (
                      <OctantRadioGroupItem
                        aria-describedby={descriptionId}
                        aria-label={option.title}
                        className="picture-tile"
                        key={option.value}
                        value={option.value}
                      >
                        <span className="picture-tile__picture">
                          <CanvasMiniature blocks={option.blocks} />
                        </span>
                        <span className="picture-tile__words">
                          <span className="picture-tile__name">{option.title}</span>
                        </span>
                        <span className="sr-only" id={descriptionId}>
                          {option.description}
                        </span>
                      </OctantRadioGroupItem>
                    );
                  })}
                </OctantRadioGroup>
              </div>
            );
          })}
        </div>
      </OctantTabs>
      <p aria-hidden="true" className="canvas-start-from__note">
        {chosen?.description}
      </p>
    </div>
  );
}

/** The start a chooser's value names, or undefined when the host no longer offers it. */
export function chosenCanvasStart(
  value: string,
  sources: CanvasStartSources,
): CanvasStart | undefined {
  const quickStart = canvasQuickStart(value);
  if (quickStart !== undefined) return quickStart;
  const recipe = sources.recipes.find((candidate) => String(candidate.id) === value);
  if (recipe !== undefined) {
    return { templateId: String(recipe.id), title: recipe.title, untitled: recipe.title };
  }
  const kept = [...sources.libraryTemplates, ...sources.skillTemplates].find(
    (candidate) => libraryStartValue(String(candidate.templateId)) === value,
  );
  return kept === undefined
    ? undefined
    : {
        templateId: String(kept.templateId),
        title: kept.title,
        untitled: kept.title,
        kept: true,
      };
}
