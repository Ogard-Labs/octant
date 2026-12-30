import type { TurnMetricsSummary } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface ThreadStatsScopeValue {
  /** Absent until the host answers, and for a thread that has no recorded turn. */
  readonly summary: TurnMetricsSummary | undefined;
  /** The models the thread's composer offers, so a turn's model has the name it has there. */
  readonly modelGroups: ReadonlyArray<PickerGroup>;
  readonly detailOpen: boolean;
  readonly openDetail: () => void;
  readonly closeDetail: () => void;
}

const noop = () => undefined;

const NO_GROUPS: ReadonlyArray<PickerGroup> = [];

const ThreadStatsScopeContext = createContext<ThreadStatsScopeValue>({
  summary: undefined,
  modelGroups: NO_GROUPS,
  detailOpen: false,
  openDetail: noop,
  closeDetail: noop,
});

export interface ThreadStatsProviderProps {
  readonly children: ReactNode;
  readonly summary: TurnMetricsSummary | undefined;
  readonly modelGroups?: ReadonlyArray<PickerGroup> | undefined;
  /** Names the thread the figures belong to, so an open detail never follows a switch. */
  readonly subjectKey: string | undefined;
}

/**
 * One thread's turn figures for the Thread info panel and the detail that opens
 * from it or from the context meter. A composer with no
 * provider above it shows nothing, which is every start screen.
 */
export function ThreadStatsProvider(props: ThreadStatsProviderProps) {
  const [detailOpen, setDetailOpen] = useState(false);
  const { subjectKey, modelGroups = NO_GROUPS } = props;
  useEffect(() => {
    setDetailOpen(false);
  }, [subjectKey]);
  const openDetail = useCallback(() => setDetailOpen(true), []);
  const closeDetail = useCallback(() => setDetailOpen(false), []);
  const value = useMemo<ThreadStatsScopeValue>(
    () => ({
      summary: props.summary,
      modelGroups,
      detailOpen,
      openDetail,
      closeDetail,
    }),
    [closeDetail, detailOpen, modelGroups, openDetail, props.summary],
  );
  return (
    <ThreadStatsScopeContext.Provider value={value}>
      {props.children}
    </ThreadStatsScopeContext.Provider>
  );
}

export function useThreadStatsScope(): ThreadStatsScopeValue {
  return useContext(ThreadStatsScopeContext);
}

// The summary is visible in Thread info. Load the per-turn figures and
// formatting only when the person asks to inspect an individual turn.
const TurnStatistics = lazy(async () => ({
  default: (await import("./ThreadStatsDetail")).ThreadStatsDetail,
}));

export function ThreadStatsDetailDialog() {
  const { detailOpen, summary, modelGroups, closeDetail } = useThreadStatsScope();
  if (!detailOpen || summary === undefined) return null;
  return (
    <Suspense fallback={null}>
      <TurnStatistics modelGroups={modelGroups} onClose={closeDetail} summary={summary} />
    </Suspense>
  );
}
