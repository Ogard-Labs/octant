import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { StyleSheet, View } from "react-native";
import { space, typography, useTheme } from "../../../design-system";
import { t } from "../../language/translate";
import { IconButton } from "../../ui/IconButton";
import { Text, TextInput } from "../../ui/Text";
import { ToolButton } from "../../ui/ToolButton";
import type { ThreadTranscriptProps, TranscriptRow } from "./ThreadTranscript";
import type { TranscriptListRef } from "./transcriptListShape";
import { findThreadMatches } from "./findMatches";

interface FindInput {
  readonly scope: string | undefined;
  readonly rows: ReadonlyArray<TranscriptRow>;
  readonly list: RefObject<TranscriptListRef | null>;
  readonly top: RefObject<number>;
  readonly earlier: ThreadTranscriptProps["earlier"];
}

interface FindVisit {
  readonly scope: string;
  readonly anchor?: { readonly key: string; readonly offset: number };
}

/** A search must not replace the reading position or follow the live end while looking back. */
export function useFindInThread(input: FindInput) {
  const { scope, list, rows } = input;
  const [visit, change] = useState<FindVisit>();
  const restoring = useRef<FindVisit | undefined>(undefined);
  const open = visit !== undefined && scope === visit.scope;
  useLayoutEffect(() => {
    if (visit && visit.scope !== scope) change(undefined);
    if (visit || !restoring.current) return;
    const original = restoring.current;
    restoring.current = undefined;
    if (original.scope !== scope) return;
    const anchor = original.anchor;
    if (anchor && rows.some((row) => row.key === anchor.key)) {
      void list.current?.scrollToKey({
        key: anchor.key,
        viewPosition: 0,
        viewOffset: -anchor.offset,
        animated: false,
      });
    } else {
      void list.current?.scrollToEnd({ animated: false });
    }
  }, [scope, visit, list, rows]);

  const start = () => {
    if (!scope || !list.current || open) return;
    const anchor = list.current.getState().isWithinMaintainScrollAtEndThreshold
      ? undefined
      : list.current.anchorVisibleContent({ hold: false });
    change({
      scope,
      ...(anchor && Number.isFinite(anchor.offset)
        ? { anchor: { key: anchor.key, offset: anchor.offset } }
        : {}),
    });
  };
  const close = () => {
    restoring.current = visit;
    change(undefined);
  };
  return {
    open,
    start,
    available: !!scope && !open && rows.some((row) => row.findText !== undefined),
    bar: open ? <SearchBar {...input} close={close} /> : null,
  };
}

function SearchBar({
  rows,
  earlier,
  list,
  top,
  close,
}: FindInput & { readonly close: () => void }) {
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const deferred = useDeferredValue(query);
  const [selected, select] = useState<string>();
  const { matches, more } = useMemo(() => findThreadMatches(rows, deferred), [rows, deferred]);
  const index = Math.max(
    0,
    matches.findIndex((hit) => hit.id === selected),
  );
  const current = matches[index];
  const move = (direction: number) => {
    if (matches.length > 0)
      select(matches[(index + direction + matches.length) % matches.length]?.id);
  };
  const id = current?.id;
  const key = current?.rowKey;
  useEffect(() => {
    if (key === undefined || deferred !== query) return;
    void list.current?.scrollToKey({
      key,
      viewPosition: 0,
      viewOffset: top.current,
      animated: false,
    });
  }, [id, key, deferred, list, top, query]);
  const count = matches.length;
  const label = current ? t`${index + 1} of ${count}` : t("No matches in loaded messages");
  return (
    <View
      style={[styles.bar, { backgroundColor: colors.surfaceElevatedSolid }]}
      testID="mobile-find-thread"
    >
      <View style={styles.line}>
        <TextInput
          style={[styles.input, { color: colors.textPrimary }]}
          accessibilityLabel={t("Find in thread")}
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
          onChangeText={(value) => {
            setQuery(value);
            select(undefined);
          }}
          placeholder={t("Find in thread")}
          placeholderTextColor={colors.textSecondary}
          value={query}
          onSubmitEditing={() => move(1)}
          submitBehavior="submit"
          returnKeyType="next"
          testID="mobile-find-thread-input"
        />
        <IconButton
          name="chevron-up"
          size={48}
          variant="ghost"
          accessibilityLabel={t("Previous match")}
          disabled={count < 2}
          onPress={() => move(-1)}
          testID="mobile-find-thread-previous"
        />
        <IconButton
          name="chevron-down"
          size={48}
          variant="ghost"
          accessibilityLabel={t("Next match")}
          disabled={count < 2}
          onPress={() => move(1)}
          testID="mobile-find-thread-next"
        />
        <IconButton
          name="close"
          size={48}
          variant="ghost"
          accessibilityLabel={t("Close search and return to reading")}
          onPress={close}
          testID="mobile-find-thread-close"
        />
      </View>
      {deferred.trim() !== "" ? (
        <>
          <View style={styles.feedback}>
            <Text
              accessibilityLiveRegion="polite"
              style={{ ...typography.detail, flexShrink: 1, color: colors.textSecondary }}
            >
              {more ? t`${label} · Narrow your search` : label}
            </Text>
            {earlier ? (
              <ToolButton
                label={
                  earlier.state === "failed"
                    ? t("Retry earlier messages")
                    : t("Search earlier messages")
                }
                busy={earlier.state === "loading"}
                disabled={earlier.state === "loading"}
                onPress={() => {
                  select(undefined);
                  earlier.onLoad();
                }}
                testID="mobile-find-thread-earlier"
              />
            ) : null}
          </View>
          {current && (
            <Text style={{ ...typography.detail, color: colors.textPrimary }} numberOfLines={2}>
              {current.before}
              <Text style={{ color: colors.accent, fontWeight: "700" }}>{current.match}</Text>
              {current.after}
            </Text>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: space.md, paddingBottom: space.sm },
  line: { flexDirection: "row", alignItems: "center" },
  input: { flex: 1, minWidth: 0, minHeight: 48, ...typography.body },
  feedback: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: space.xs,
  },
});
