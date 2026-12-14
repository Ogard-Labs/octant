import type { ContextClient } from "@octant/client-runtime/context-client";
import type { ProviderContextBreakdown, ProviderUsageReporting } from "@octant/contracts";
import type { ContextEntryId } from "@octant/contracts/context";
import type { ContextInspectorSnapshot } from "@octant/contracts/context-rpc";
import type { CodeProviderLimit } from "@octant/contracts/code-operations";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { CompactionNames } from "./sessionCompactionPresentation";
import type { ContextControllerStatus } from "./useContextController";
import type { SessionCompactionController } from "./useSessionCompaction";
import {
  NO_RETURN_COMPACTION,
  useReturnCompaction,
  type ComposerReturnCompaction,
} from "./returnCompaction";

/** The thread's Compact session control, as the host answered it, and the names it shows. */
export interface ComposerCompaction {
  readonly controller: SessionCompactionController;
  /** Reads any thread's compaction state, so a pane that is not active still shows its own. */
  readonly client?: ContextClient;
  readonly names: CompactionNames;
}

export interface ComposerContextMeterScopeValue {
  readonly busy: boolean;
  /** Absent where the window has no way to ask the host about compaction. */
  readonly compaction?: ComposerCompaction;
  /** The offer to compact before the next message, once the cache has probably expired. */
  readonly returnCompaction: ComposerReturnCompaction;
  /**
   * Opens the host's usage surface. Absent where none is reachable, and then
   * the meter offers no way there rather than a control that does nothing.
   */
  readonly openUsage?: () => void;
  readonly openNonce: number;
  /** Counts requests to open the composer's model picker; the picker opens on each change. */
  readonly modelPickerNonce: number;
  /**
   * Opens the composer's model picker, from outside it (the limit notice).
   * Absent where no composer is in scope to answer.
   */
  readonly requestModelPicker?: () => void;
  readonly rebuild: () => void;
  readonly requestOpen: () => void;
  readonly setExcluded: (entryId: ContextEntryId, excluded: boolean) => void;
  readonly setPinned: (entryId: ContextEntryId, pinned: boolean) => void;
  readonly snapshot?: ContextInspectorSnapshot;
  readonly fallback?: ComposerContextUsageFallback;
  readonly status: ContextControllerStatus;
  readonly subjectKey?: string;
  /**
   * Whether the thread's runtime reports usage at all, as the host's last
   * connection check described it. `not-reported` (an ACP agent) means no
   * figure will ever arrive, which an empty meter must not present as one
   * that simply has not arrived yet. It belongs to the thread's runtime, not
   * to a usage report, so a Work or Chat thread whose context Octant plans
   * carries it too.
   */
  readonly usageReporting?: ProviderUsageReporting;
  readonly visible: boolean;
}

export interface ComposerContextUsageFallback {
  readonly costUsd?: number;
  readonly inputTokens?: number;
  readonly limits: ReadonlyArray<CodeProviderLimit>;
  readonly outputTokens?: number;
  /** The provider's own account of its window, when it reported one. */
  readonly contextWindow?: number;
  readonly contextTokens?: number;
  /**
   * Where the provider's runtime compacts the session by itself, in tokens of
   * the window it reported. Present only when the runtime said so: it is what
   * makes this thread's compaction `automatic`, and no one derives it from the
   * window.
   */
  readonly autoCompactThreshold?: number;
  /**
   * What the window held, as the runtime reported its categories or as Octant
   * counted the parts it adds; absent when neither is known.
   */
  readonly contextBreakdown?: ProviderContextBreakdown;
  /**
   * The window the selected model declares, when the provider's usage report
   * did not name one. A driver that lists a model's context limit already
   * attested it; the meter may divide the reported occupancy by it, but the
   * popover says whose number it is.
   */
  readonly modelContextWindow?: number;
}

function ignoredRebuild(): void {}
function ignoredOverride(_entryId: ContextEntryId, _enabled: boolean): void {}

const ComposerContextMeterDataContext = createContext<
  Omit<ComposerContextMeterScopeValue, "visible">
>({
  busy: false,
  openNonce: 0,
  modelPickerNonce: 0,
  returnCompaction: NO_RETURN_COMPACTION,
  rebuild: ignoredRebuild,
  requestOpen: () => undefined,
  setExcluded: ignoredOverride,
  setPinned: ignoredOverride,
  status: "idle",
});

const ComposerContextMeterVisibleContext = createContext(false);

export interface ComposerContextMeterProviderProps {
  readonly busy?: boolean;
  readonly children: ReactNode;
  readonly compaction?: ComposerCompaction;
  readonly onOpenUsage?: () => void;
  readonly onRebuild?: () => void;
  readonly onSetExcluded?: (entryId: ContextEntryId, excluded: boolean) => void;
  readonly onSetPinned?: (entryId: ContextEntryId, pinned: boolean) => void;
  readonly snapshot?: ContextInspectorSnapshot;
  readonly fallback?: ComposerContextUsageFallback;
  readonly status: ContextControllerStatus;
  readonly subjectKey?: string;
  readonly usageReporting?: ProviderUsageReporting;
}

export function ComposerContextMeterProvider(props: ComposerContextMeterProviderProps) {
  const [openNonce, setOpenNonce] = useState(0);
  const requestOpen = useCallback(() => {
    setOpenNonce((current) => current + 1);
  }, []);
  const [modelPickerNonce, setModelPickerNonce] = useState(0);
  const requestModelPicker = useCallback(() => {
    setModelPickerNonce((current) => current + 1);
  }, []);
  const rebuild = props.onRebuild ?? ignoredRebuild;
  const setExcluded = props.onSetExcluded ?? ignoredOverride;
  const setPinned = props.onSetPinned ?? ignoredOverride;
  const returnCompaction = useReturnCompaction(props.compaction, props.subjectKey);
  const value = useMemo(
    () => ({
      busy: props.busy === true,
      returnCompaction,
      openNonce,
      modelPickerNonce,
      requestModelPicker,
      rebuild,
      requestOpen,
      setExcluded,
      setPinned,
      status: props.status,
      ...(props.compaction === undefined ? {} : { compaction: props.compaction }),
      ...(props.onOpenUsage === undefined ? {} : { openUsage: props.onOpenUsage }),
      ...(props.snapshot === undefined ? {} : { snapshot: props.snapshot }),
      ...(props.fallback === undefined ? {} : { fallback: props.fallback }),
      ...(props.subjectKey === undefined ? {} : { subjectKey: props.subjectKey }),
      ...(props.usageReporting === undefined ? {} : { usageReporting: props.usageReporting }),
    }),
    [
      props.busy,
      props.compaction,
      props.onOpenUsage,
      openNonce,
      modelPickerNonce,
      requestModelPicker,
      props.snapshot,
      props.fallback,
      props.status,
      props.subjectKey,
      props.usageReporting,
      rebuild,
      requestOpen,
      returnCompaction,
      setExcluded,
      setPinned,
    ],
  );
  return (
    <ComposerContextMeterDataContext.Provider value={value}>
      {props.children}
    </ComposerContextMeterDataContext.Provider>
  );
}

export function ComposerContextMeterGate(props: {
  readonly children: ReactNode;
  readonly enabled: boolean;
}) {
  return (
    <ComposerContextMeterVisibleContext.Provider value={props.enabled}>
      {props.children}
    </ComposerContextMeterVisibleContext.Provider>
  );
}

export function useComposerContextMeterScope(): ComposerContextMeterScopeValue {
  const data = useContext(ComposerContextMeterDataContext);
  const visible = useContext(ComposerContextMeterVisibleContext);
  return { ...data, visible };
}

/**
 * The host has a compaction running on the thread this composer writes to.
 * The host refuses a turn meanwhile; the composer holds send rather than
 * offering one it would refuse.
 */
export function useComposerCompacting(): boolean {
  const scope = useComposerContextMeterScope();
  return (
    scope.visible && scope.compaction?.controller.state?.latestCompaction?.status === "running"
  );
}

/**
 * The offer to compact the thread this composer writes to before the next
 * message. Only the visible pane's composer offers it.
 */
export function useComposerReturnCompaction(): ComposerReturnCompaction {
  const scope = useComposerContextMeterScope();
  return scope.visible ? scope.returnCompaction : NO_RETURN_COMPACTION;
}
