import { createContext, useContext } from "react";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import type { StudioSystemComponent } from "./studioAgentPrompts";
import type { StudioMark, StudioPick } from "./studioTypes";

/**
 * What the Canvas around a Design Studio lends it: the Canvas's other designs
 * as pages, and the ways Studio reaches the agent of the Canvas's owning
 * thread. Every agent action is a message to that thread through its own
 * queue, so it runs under the thread's own authority and mode; Studio holds
 * no authority of its own. A capability the host leaves out is not offered.
 *
 * This module holds types and a context only, so the window's first load
 * never takes the Canvas contract through it.
 */
export interface DesignStudioPage {
  readonly blockId: string;
  readonly title: string;
  readonly runsScript: boolean;
}

export type DesignStudioAgentOutcome =
  | { readonly status: "sent" }
  | {
      readonly status: "refused";
      readonly message: string;
      /** The host never answered; a retry of the same request is the same turn. */
      readonly unconfirmed?: true;
    };

export interface DesignStudioAskRequest {
  /**
   * Names one ask from the press that sent it until the host answers it:
   * every retry of the same words, picks and marks carries the same id.
   */
  readonly askId: string;
  readonly blockId: string;
  readonly prompt: string;
  readonly picks: ReadonlyArray<StudioPick>;
  readonly marks: ReadonlyArray<StudioMark>;
}

export interface DesignStudioExploreBrief {
  readonly name: string;
  readonly brief: string;
  /** Absent: the thread's own routing picks the provider. */
  readonly providerInstanceId?: ProviderInstanceId;
  readonly modelId?: ProviderModelId;
  readonly modelLabel?: string;
}

/** A picture the agent recreates as editable layers. */
export type DesignStudioStartSource =
  | { readonly kind: "project-file"; readonly path: string }
  | { readonly kind: "browser-capture"; readonly captureId: string };

export interface DesignStudioHost {
  readonly pages?: {
    readonly list: ReadonlyArray<DesignStudioPage>;
    readonly activeBlockId: string;
    readonly onSelect: (blockId: string) => void;
    /** Adds a page as a new design block. Absent on a read-only Canvas. */
    readonly onAdd?: () => void;
  };
  readonly ask?: (request: DesignStudioAskRequest) => Promise<DesignStudioAgentOutcome>;
  /**
   * Lets go of an ask the host never answered, when the person closes it or
   * asks something else: the message held for its retry and the pictures it
   * staged are dropped.
   */
  readonly forgetAsk?: (askId: string) => void;
  readonly critique?: (request: {
    readonly blockId: string;
    readonly frameIds: ReadonlyArray<string>;
  }) => Promise<DesignStudioAgentOutcome>;
  /** Work and Code only: directions run as child threads of the owning thread. */
  readonly explore?: {
    readonly providerGroups: ReadonlyArray<PickerGroup>;
    readonly start: (request: {
      readonly blockId: string;
      readonly briefs: ReadonlyArray<DesignStudioExploreBrief>;
    }) => Promise<DesignStudioAgentOutcome>;
  };
  /** Work and Code only: a Project picture or a Browser capture of this thread. */
  readonly startFrom?: (request: {
    readonly blockId: string;
    readonly source: DesignStudioStartSource;
    readonly note: string;
  }) => Promise<DesignStudioAgentOutcome>;
  /** Asks the thread's image generator for a picture and to place it in a layer. */
  readonly generateImage?: (request: {
    readonly blockId: string;
    readonly frameId: string;
    readonly layerId: string;
    readonly prompt: string;
  }) => Promise<DesignStudioAgentOutcome>;
  /** Opens a checkout thread draft in the Canvas's Project with the design attached. */
  readonly buildInCode?: (request: {
    readonly blockId: string;
    readonly frameIds: ReadonlyArray<string>;
  }) => void;
  /** The address the phone app opens the owning thread at. */
  readonly phoneLink?: string;
  /**
   * Offers this design to a phone already paired with this computer, which
   * opens it under its own pairing. Absent where no paired phone can be asked.
   */
  readonly sendToPhone?: (request: { readonly blockId: string }) => void;
  /**
   * Opens the Canvas's Export for these frames of a design alone, as PNGs or
   * one PDF, approved like any export. Absent where the Canvas cannot export.
   */
  readonly exportFrames?: (request: {
    readonly blockId: string;
    readonly frameIds: ReadonlyArray<string>;
  }) => void;
  /** Copies one frame as a PNG the host draws; answers what happened. */
  readonly copyFrame?: (request: {
    readonly blockId: string;
    readonly frameId: string;
  }) => Promise<string>;
  /**
   * The Project design system's component catalog, which the agent builds
   * into the design on request: the catalog names components, not markup.
   */
  readonly systemComponents?: {
    readonly systemName: string;
    readonly components: ReadonlyArray<StudioSystemComponent>;
    readonly add?: (request: {
      readonly blockId: string;
      readonly frameId: string;
      readonly componentId: string;
      readonly afterLayerId?: string;
    }) => Promise<DesignStudioAgentOutcome>;
  };
}

export const DesignStudioHostContext = createContext<DesignStudioHost | undefined>(undefined);

export function useDesignStudioHost(): DesignStudioHost | undefined {
  return useContext(DesignStudioHostContext);
}
