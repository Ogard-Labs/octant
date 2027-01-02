import {
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { StyleSheet, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useIsFocused } from "@react-navigation/native";
import type { MobileThreadDetail } from "@octant/contracts";
import type { MobileInboxRow } from "@octant/client-runtime";
import { GroupHeading } from "../ui/GroupHeading";
import { ListRow } from "../ui/NativeChrome";
import { MOBILE_COPY } from "../copy";
import { useTheme } from "../../design-system";
import { FolderMark } from "./FolderMark";
import { FolderSheet } from "./FolderSheet";
import type { JoinedThreadFolder } from "@octant/domain/thread-folder-catalog";
import { ThreadRow } from "./ThreadRow";
import { ThreadSelectionFooter, ThreadSelectionHeader } from "./ThreadSelectionBar";
import type { ThreadSelection } from "./useThreadSelection";
import { useSettleAll, useSettleableRows } from "./useSettleAll";
import { THREAD_SHELVES, type ThreadListItem } from "./threadArrangement";
import { WORKBENCH_FULL_HEIGHT } from "../navigation/columns";
import { footRoom, PageEdgeContext, PageFootContext } from "../navigation/pageFoot";
import { PageScenery } from "../navigation/pageScenery";
import { CLEARS, SHORE } from "../navigation/sceneryPlan";
import { usePageScroll } from "../navigation/pageScroll";
import {
  useKeptListScroll,
  type KeptListScroll,
  type PlaceList,
} from "../navigation/placeListState";
import { t } from "../language/translate";

/** Stretch the search action across the footer on web, as a native view does. */
const footerColumn: ViewStyle = { display: "flex", flexDirection: "column" };

/** How tall a virtualized list's contents are. It places its rows itself, so only it can say. */
function useContentHeight(
  list: RefObject<LegendListRef | null>,
  wanted: boolean,
): number | undefined {
  const [height, setHeight] = useState<number>();
  // Before the first picture, so the groups under the list do not jump to it.
  useLayoutEffect(() => {
    const state = wanted ? list.current?.getState() : undefined;
    if (state === undefined) return;
    const read = () => setHeight(list.current?.getState().contentLength);
    read();
    const stops = (["headerSize", "footerSize", "totalSize"] as const).map((part) =>
      state.listen(part, read),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [list, wanted]);
  return height;
}

/**
 * Threads, grouped or not, drawn by the virtualized list: with thousands of
 * active threads a list that mounts every row holds a swipe handler, an icon
 * subscription and an outbox lookup for each. What stands above the rows (the
 * pills, notices and search hits) is the list's header.
 *
 * While another screen covers it, the list draws what it last drew. A row
 * measures itself after each render, and a covered screen on the web is
 * hidden, so a covered list that redrew (opening a thread marks it read)
 * measured its rows at no height and went on to mount every one: all 607 rows
 * of a 600-thread list, and with 6,000 the thread never opened.
 */
export function ThreadList(props: {
  /** Whether its threads run on more than one computer, folded groups and all. */
  readonly namesComputer: boolean;
  readonly items: ReadonlyArray<ThreadListItem>;
  readonly selection: ThreadSelection;
  readonly onOpen: (row: MobileInboxRow) => void;
  readonly onToggleGroup?: ((groupId: string) => void) | undefined;
  /** Brings in the settled threads the computers held back. */
  readonly onShowOlderSettled?: (() => void) | undefined;
  readonly hideOlderCount?: boolean;
  readonly selectedKey?: string | undefined;
  readonly hiddenDetails?: ReadonlyMap<string, ReadonlyArray<MobileThreadDetail>> | undefined;
  readonly inset?: boolean | undefined;
  readonly header?: ReactElement | undefined;
  readonly footer?: ReactElement | undefined;
  readonly contentContainerStyle?: StyleProp<ViewStyle> | undefined;
  /** Where the list was, kept by its place so the next screen starts there. */
  readonly kept?: PlaceList<{ readonly scroll: KeptListScroll }> | undefined;
  /** Threads keeps the last three groups at the bottom with their own scroll. */
  readonly shelves?: PlaceList<{ readonly scroll: KeptListScroll }> | undefined;
  readonly testID?: string | undefined;
}) {
  const { inset, items, onOpen, onShowOlderSettled, onToggleGroup, selectedKey } = props;
  const { hiddenDetails, hideOlderCount, namesComputer, selection } = props;
  const { keys, toggle } = selection;
  const extraData = useMemo(
    () => ({ selectedKey, hiddenDetails, hideOlderCount, keys, namesComputer }),
    [selectedKey, hiddenDetails, hideOlderCount, keys, namesComputer],
  );
  const focused = useIsFocused();
  // On short windows and during selection, leave all the room to one list.
  const { height } = useWindowDimensions();
  const separate =
    props.shelves !== undefined && !selection.active && height >= WORKBENCH_FULL_HEIGHT;
  const [above, foot] = useMemo(() => {
    const start = separate
      ? items.findIndex((item) => item.kind === "heading" && THREAD_SHELVES.has(item.groupId))
      : -1;
    return start < 0
      ? ([items, []] as const)
      : ([items.slice(0, start), items.slice(start)] as const);
  }, [items, separate]);
  const scroll = useKeptListScroll(props.kept, () => above.map((item) => item.key));
  const shelfScroll = useKeptListScroll(props.shelves, () => foot.map((item) => item.key));
  const onScroll = usePageScroll(scroll.onScroll);
  const page = use(PageFootContext);
  const edge = use(PageEdgeContext).covered;
  const inList = useMemo(() => page && ({ ...page, list: true } as const), [page]);
  const content = useContentHeight(scroll.ref, page !== undefined);
  const [top, setTop] = useState(0);
  const [shelves, setShelves] = useState<number>();
  const settleAll = useSettleAll();
  const { colors } = useTheme();
  const [openFolder, setOpenFolder] = useState<JoinedThreadFolder>();
  const settleable = useSettleableRows();
  const drawn = useRef<ReactElement | undefined>(undefined);
  const renderItem = useCallback(
    ({ item }: { readonly item: ThreadListItem }) => {
      const settleRows =
        item.kind === "heading" && item.settleRows !== undefined ? settleable(item.settleRows) : [];
      const settles = keys === undefined && settleRows.length >= 2;
      if (item.kind === "heading" && item.folder !== undefined) {
        const { folder, needsYou, working } = item.folder;
        return (
          <GroupHeading
            count={item.count}
            folded={item.folded}
            inset={inset}
            label={item.label}
            mark={<FolderMark colour={folder.colour} icon={folder.icon} size={20} />}
            more={
              keys === undefined
                ? { label: t`Options for ${item.label}`, onPress: () => setOpenFolder(folder) }
                : undefined
            }
            // An open folder's rows each say how they stand.
            note={
              needsYou && item.folded
                ? { text: t("Needs you"), tone: colors.warning }
                : working
                  ? { text: t("Working"), tone: colors.progress }
                  : undefined
            }
            onToggle={onToggleGroup === undefined ? undefined : () => onToggleGroup(item.groupId)}
            testID={`mobile-home-group-${item.groupId}-toggle`}
          />
        );
      }
      return item.kind === "heading" ? (
        <GroupHeading
          // Settle all says how many, unless it would leave some of them.
          count={
            settles && !item.folded && settleRows.length === item.count ? undefined : item.count
          }
          folded={item.folded}
          inset={inset}
          shelf={THREAD_SHELVES.has(item.groupId)}
          label={item.label}
          action={
            settles && !item.folded
              ? {
                  label:
                    settleRows.length === item.count
                      ? t`Settle all ${settleRows.length}`
                      : t`Settle ${settleRows.length} eligible`,
                  onPress: () => settleAll(settleRows, item.settleRows),
                }
              : undefined
          }
          onToggle={
            item.foldable && onToggleGroup !== undefined
              ? () => onToggleGroup(item.groupId)
              : undefined
          }
          testID={item.foldable ? `mobile-home-group-${item.groupId}-toggle` : undefined}
        />
      ) : item.kind === "older-settled" ? (
        <ListRow
          icon="time-outline"
          inset={inset}
          label={MOBILE_COPY.showOlderSettled(hideOlderCount ? undefined : item.count)}
          last
          onPress={onShowOlderSettled}
          testID="mobile-threads-show-older-settled"
        />
      ) : (
        <ThreadRow
          inset={inset}
          last={item.last}
          checked={keys?.has(item.key)}
          onSelect={toggle}
          onOpen={onOpen}
          hidden={hiddenDetails?.get(item.row.hostId)}
          namesComputer={namesComputer}
          row={item.row}
          stateSaid={item.stateSaid}
          selected={selectedKey !== undefined && selectedKey === item.key}
        />
      );
    },
    [
      colors,
      hiddenDetails,
      hideOlderCount,
      inset,
      keys,
      namesComputer,
      toggle,
      onOpen,
      onShowOlderSettled,
      onToggleGroup,
      selectedKey,
      settleAll,
      settleable,
    ],
  );
  if (!focused && drawn.current !== undefined) return drawn.current;
  const common = {
    // Rows hold swipe and menu state, so never reuse one for another thread.
    recycleItems: false,
    estimatedItemSize: 64,
    extraData,
    getItemType: (item: ThreadListItem) => item.kind,
    keyboardDismissMode: "on-drag",
    // A tap while searching should open the row on the first try.
    keyboardShouldPersistTaps: "handled",
    keyExtractor: (item: ThreadListItem) => item.key,
    renderItem,
  } as const;
  const shelved = foot.length > 0;
  const leaves = StyleSheet.flatten(props.contentContainerStyle)?.paddingBottom;
  const own = typeof leaves === "number" ? leaves : 0;
  const under = shelved ? 0 : Math.max(own, footRoom(page));
  // Held to no height, a list would never place its rows, so it is held once it has.
  const placed = content !== undefined && (content > 0 || above.length === 0);
  const tall = placed ? edge + content - under : undefined;
  // Over the low picture the last group's rows go out of sight as a whole page's do.
  const fades = page?.tabs === true ? CLEARS : 0;
  const last = shelved ? shelves && shelves - fades : 0;
  const end = tall === undefined || last === undefined ? undefined : top + tall + last;
  const list = (
    <LegendList
      {...common}
      {...scroll}
      onScroll={onScroll}
      // Over the last groups its rows are all it holds. Stretched to the list's
      // own height, with what the bar covers on top, they scrolled with nowhere to go.
      contentContainerStyle={
        shelved ? undefined : [props.contentContainerStyle, { paddingBottom: under }]
      }
      contentInsetAdjustmentBehavior="automatic"
      data={above}
      onLayout={(event) => setTop(event.nativeEvent.layout.y)}
      // Over a landscape the last groups follow the rest, and the picture has
      // what is left of the page. Without one they stand at its foot. Its
      // height is a limit and not a `flexBasis`, since a phone lays a view out
      // from the first one it had: the list began at none, and never came up.
      style={shelved ? { flex: 1, maxHeight: page && tall } : undefined}
      ListFooterComponent={keys === undefined ? props.footer : undefined}
      ListFooterComponentStyle={footerColumn}
      ListHeaderComponent={
        keys === undefined && props.header !== undefined ? (
          <PageFootContext value={inList}>{props.header}</PageFootContext>
        ) : undefined
      }
      ListHeaderComponentStyle={footerColumn}
      testID={props.testID}
    />
  );
  drawn.current = (
    <>
      {selection.active ? (
        <ThreadSelectionHeader inset={inset === true} selection={selection} />
      ) : null}
      {list}
      {shelved ? (
        <LegendList
          {...common}
          {...shelfScroll}
          contentContainerStyle={{ paddingBottom: fades }}
          contentInsetAdjustmentBehavior="never"
          data={foot}
          onLayout={(event) => setShelves(event.nativeEvent.layout.height)}
          scrollsToTop={false}
          style={{
            borderTopColor: colors.hairline,
            borderTopWidth: StyleSheet.hairlineWidth,
            flexGrow: 0,
            flexShrink: 1,
            marginBottom: page?.tabs ? Math.max(own, page.covered + SHORE + CLEARS) - fades : own,
            maxHeight: above.length === 0 ? "70%" : "40%",
          }}
          testID="mobile-threads-shelves"
        />
      ) : null}
      {page === undefined ? null : <PageScenery end={end} foot={page} />}
      {selection.active ? (
        <ThreadSelectionFooter inset={inset === true} selection={selection} />
      ) : null}
      {openFolder === undefined ? null : (
        <FolderSheet
          folder={openFolder}
          key={openFolder.key}
          onClose={() => setOpenFolder(undefined)}
        />
      )}
    </>
  );
  return drawn.current;
}
