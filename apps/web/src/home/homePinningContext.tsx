import type { CanvasBlockId, CanvasId } from "@octant/contracts/canvas";
import type { HomeWidgetGlyph, HomeWidgetSize } from "@octant/contracts/home-widgets";
import type { HomeCardCustomization } from "@octant/contracts/shell";
import { findPinnedCanvasBlockWidget, saveCustomHomeWidget } from "@octant/domain/home-board";
import { createContext, useContext, useMemo, useRef, useState } from "react";

const EMPTY_HOME_CUSTOMIZATION: HomeCardCustomization = { order: [], visibility: [] };

export interface HomePinCanvasBlockRequest {
  readonly canvasId: CanvasId;
  readonly blockId: CanvasBlockId;
  readonly title: string;
  readonly sourceLabel?: string;
  readonly icon: HomeWidgetGlyph;
  readonly sizes: ReadonlyArray<HomeWidgetSize>;
  readonly defaultSize: HomeWidgetSize;
}

export type HomePinCanvasBlockOutcome =
  | { readonly status: "pinned"; readonly placed: boolean; readonly updated: boolean }
  | { readonly status: "refused"; readonly reason: "limit-reached" };

export interface HomePinningPort {
  readonly isPinned: (canvasId: CanvasId, blockId: CanvasBlockId) => boolean;
  readonly pinCanvasBlock: (request: HomePinCanvasBlockRequest) => HomePinCanvasBlockOutcome;
}

export const HomePinningContext = createContext<HomePinningPort | undefined>(undefined);

export function useHomePinning(): HomePinningPort | undefined {
  return useContext(HomePinningContext);
}

/**
 * Stateful Home pinning bridge backed by `homeCards` shell settings. Tracks
 * the person's latest pin optimistically so rapid pins on multiple blocks
 * never overwrite each other before settings round-trip from the host.
 */
export function useHomePinningPort(options: {
  readonly customization: HomeCardCustomization | undefined;
  readonly continuesHandovers: boolean;
  readonly onCustomizationChange: (next: HomeCardCustomization) => void;
}): HomePinningPort {
  const [local, setLocal] = useState<HomeCardCustomization | undefined>(options.customization);
  const [seen, setSeen] = useState<HomeCardCustomization | undefined>(options.customization);
  if (seen !== options.customization) {
    setSeen(options.customization);
    setLocal(options.customization);
  }
  const latestRef = useRef<HomeCardCustomization | undefined>(local);
  latestRef.current = local;
  const onChangeRef = useRef(options.onCustomizationChange);
  onChangeRef.current = options.onCustomizationChange;
  const continuesHandovers = options.continuesHandovers;

  return useMemo<HomePinningPort>(
    () => ({
      isPinned: (canvasId, blockId) =>
        findPinnedCanvasBlockWidget(local, String(canvasId), String(blockId)) !== undefined,
      pinCanvasBlock: (request) => {
        const base = latestRef.current ?? EMPTY_HOME_CUSTOMIZATION;
        const result = saveCustomHomeWidget(
          base,
          { continuesHandovers },
          {
            id: `custom:${globalThis.crypto.randomUUID()}`,
            kind: "canvas-block",
            title: request.title,
            canvasId: request.canvasId,
            blockId: request.blockId,
            ...(request.sourceLabel === undefined ? {} : { sourceLabel: request.sourceLabel }),
            icon: request.icon,
            sizes: [...request.sizes],
            defaultSize: request.defaultSize,
          },
        );
        if (result.status !== "saved") {
          return { status: "refused", reason: result.reason };
        }
        latestRef.current = result.customization;
        setLocal(result.customization);
        onChangeRef.current(result.customization);
        return { status: "pinned", placed: result.placed, updated: result.updated };
      },
    }),
    [continuesHandovers, local],
  );
}
