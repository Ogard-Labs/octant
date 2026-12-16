import { ThreadViewsContext } from "./useThreadViews";
import { useContext, useEffect, useState } from "react";
import { SectionList, View } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { GroupHeading } from "../ui/GroupHeading";
import { IconButton } from "../ui/IconButton";
import { ListRow } from "../ui/NativeChrome";
import { useMobileThreads } from "./MobileThreadsContext";
import { threadPullRequestStatus } from "./threadRowState";
import { threadModeLabel, threadRowInk } from "./threadRowPresentation";

const title = "Since you were away";
const groups = [
  ["decision", "Needs a decision"],
  ["failed", "Failed"],
  ["finished", "Finished"],
] as const;

export function AwayRecap(props: { readonly onOpenThread: (row: MobileInboxRow) => void }) {
  const { colors } = useTheme();
  const { recap: all, dismissRecap, hostLabel } = useMobileThreads();
  const focus = useContext(ThreadViewsContext)?.focus;
  const recap = focus?.restricted
    ? all.filter(({ row }) =>
        focus.rows.some(
          (r) => r.hostId === row.hostId && r.mode === row.mode && r.threadId === row.threadId,
        ),
      )
    : all;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (recap.length === 0) setOpen(false);
  }, [recap.length]);
  if (recap.length === 0) return null;
  const decisions = recap.filter((entry) => entry.kind === "decision").length;
  const failures = recap.filter((entry) => entry.kind === "failed").length;
  const count = [
    recap.length === 1 ? "1 thread" : `${recap.length} threads`,
    decisions ? `${decisions} ${decisions === 1 ? "decision" : "decisions"}` : undefined,
    failures ? `${failures} failed` : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1 }}>
          <ListRow
            label={title}
            detail={focus?.restricted ? count : `${MOBILE_COPY.allHosts} · ${count}`}
            onPress={() => setOpen(true)}
            testID="mobile-away-recap"
            last
          />
        </View>
        <IconButton
          accessibilityLabel="Dismiss recap"
          name="close"
          onPress={dismissRecap}
          size={48}
          iconSize={18}
          variant="ghost"
          testID="mobile-away-recap-dismiss"
        />
      </View>
      <BottomSheet
        visible={open}
        title={title}
        size={recap.length > 2 ? "full" : "half"}
        onClose={() => setOpen(false)}
        testID="mobile-away-recap-sheet"
      >
        <SectionList
          sections={groups.flatMap(([kind, label]) => {
            const data = recap.filter((entry) => entry.kind === kind);
            return data.length === 0 ? [] : [{ title: `${label} · ${data.length}`, data }];
          })}
          stickySectionHeadersEnabled={false}
          keyExtractor={({ row }) => `${row.hostId}:${row.mode}:${row.threadId}`}
          renderSectionHeader={({ section }) => <GroupHeading label={section.title} />}
          renderItem={({ item: { row, kind }, index, section }) => (
            <ListRow
              label={formatScreenshotSafeLabel(row.title)}
              icon={
                kind === "decision"
                  ? "help-circle-outline"
                  : kind === "failed"
                    ? "close-circle-outline"
                    : "checkmark-circle-outline"
              }
              iconTone={threadRowInk(kind === "decision" ? "asking" : kind, colors)}
              detail={formatScreenshotSafeLabel(
                [
                  hostLabel(row.hostId),
                  threadModeLabel(row.mode),
                  row.waitingAsk?.label ??
                    (row.reviewState === "changes-requested" ? "Changes requested" : undefined),
                  row.pullRequests ? threadPullRequestStatus(row.pullRequests) : undefined,
                ]
                  .filter(Boolean)
                  .join(" · "),
              )}
              last={index === section.data.length - 1}
              onPress={() => {
                setOpen(false);
                props.onOpenThread(row);
              }}
              testID={`mobile-away-recap-${row.hostId}-${row.mode}-${row.threadId}`}
            />
          )}
        />
      </BottomSheet>
    </>
  );
}
