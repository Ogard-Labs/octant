import type { TurnMetricsSummary } from "@octant/contracts";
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
  readonly detailOpen: boolean;
  readonly openDetail: () => void;
  readonly closeDetail: () => void;
}

const noop = () => undefined;

const ThreadStatsScopeContext = createContext<ThreadStatsScopeValue>({
  summary: undefined,
  detailOpen: false,
  openDetail: noop,
  closeDetail: noop,
});

export interface ThreadStatsProviderProps {
  readonly children: ReactNode;
  readonly summary: TurnMetricsSummary | undefined;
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
  const { subjectKey } = props;
  useEffect(() => {
    setDetailOpen(false);
  }, [subjectKey]);
  const openDetail = useCallback(() => setDetailOpen(true), []);
  const closeDetail = useCallback(() => setDetailOpen(false), []);
  const value = useMemo<ThreadStatsScopeValue>(
    () => ({
      summary: props.summary,
      detailOpen,
      openDetail,
      closeDetail,
    }),
    [closeDetail, detailOpen, openDetail, props.summary],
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
  const { detailOpen, summary, closeDetail } = useThreadStatsScope();
  if (!detailOpen || summary === undefined) return null;
  return (
    <Suspense fallback={null}>
      <TurnStatistics onClose={closeDetail} summary={summary} />
    </Suspense>
  );
}
