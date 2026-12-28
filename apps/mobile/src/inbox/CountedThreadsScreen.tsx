import { useCallback, useMemo } from "react";
import { StyleSheet } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { space } from "../../design-system";
import type { CountedThreads } from "../navigation/routes";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { inboxCountedRows } from "./inboxWorkPresentation";
import { EmptyPlace } from "../ui/EmptyPlace";
import type { MobileIconName } from "../ui/symbols";
import { useOverviewThreads } from "./useOverviewThreads";
import { useMobileThreads } from "./MobileThreadsContext";
import { useFollowThreadList } from "./useFollowThreadList";
import { useMinute } from "./useMinute";
import { ThreadListNotices } from "./ThreadListNotices";
import { ThreadList } from "./ThreadList";
import { runsOnSeveralComputers } from "./threadRowPresentation";
import { useThreadSelection } from "./useThreadSelection";
import { ThreadUndo } from "./ThreadUndo";
import { flattenThreadGroups } from "./threadArrangement";
import { ScreenBody } from "../navigation/ScreenBody";

const COUNTED: Readonly<
  Record<
    CountedThreads,
    { readonly title: string; readonly empty: string; readonly icon: MobileIconName }
  >
> = {
  attention: {
    title: MOBILE_COPY.needsAttention,
    empty: MOBILE_COPY.countedNoneNeedsYou,
    icon: "file-tray-outline",
  },
  working: {
    title: MOBILE_COPY.working,
    empty: MOBILE_COPY.countedNoneWorking,
    icon: "play-outline",
  },
  review: {
    title: MOBILE_COPY.toReview,
    empty: MOBILE_COPY.countedNoneToReview,
    // Finished turns not yet read: the Ready state's tick in a circle.
    icon: "checkmark-circle-outline",
  },
};

/** What one of Home's counts counted, thread for thread. */
export function CountedThreadsScreen(props: {
  readonly view: CountedThreads;
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { loading, refreshIfStale } = useMobileThreads();
  const { rows, selected } = useOverviewThreads();
  useFollowThreadList();
  useFocusEffect(
    useCallback(() => {
      void refreshIfStale();
    }, [refreshIfStale]),
  );
  const now = useMinute();
  const counted = useMemo(() => inboxCountedRows(rows, props.view, now), [now, props.view, rows]);
  const items = useMemo(
    () => flattenThreadGroups([{ id: props.view, rows: counted, folded: false, foldable: false }]),
    [counted, props.view],
  );
  const styles = useMemo(
    () =>
      StyleSheet.create({
        content: { paddingTop: space.sm, paddingBottom: space.xl, flexGrow: 1 },
      }),
    [],
  );
  const selection = useThreadSelection(items);
  return (
    <ScreenBody style={{ flex: 1 }} testID="mobile-counted-threads">
      <ScreenHeader
        selection={selection}
        subtitle={selected?.label}
        title={COUNTED[props.view].title}
      />
      <ThreadList
        selection={selection}
        contentContainerStyle={styles.content}
        header={
          <>
            <ThreadListNotices />
            {counted.length === 0 && !loading ? (
              <EmptyPlace icon={COUNTED[props.view].icon} text={COUNTED[props.view].empty} />
            ) : null}
          </>
        }
        items={items}
        namesComputer={runsOnSeveralComputers(counted)}
        onOpen={props.onOpenThread}
      />
      <ThreadUndo />
    </ScreenBody>
  );
}
