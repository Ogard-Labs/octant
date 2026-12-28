import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import {
  readMobilePushStatus,
  saveMobileTaskFollow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { ThreadRoute, TaskFollowCondition } from "@octant/contracts";
import { space } from "../../design-system";
import { mobileNotificationPort } from "../notifications/mobileNotificationPort";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ToolButton } from "../ui/ToolButton";
import { t, tShared } from "../language/translate";

const choices = [
  ["completion", t("Work finishes")],
  ["failure", t("Work fails")],
  ["input", t("Input or approval is needed")],
  ["merge-ready", t("A PR is ready to merge")],
  ["elapsed", t("Still running after…")],
] as const;

export function TaskFollowSheet(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly onClose: () => void;
}) {
  const { transport, threadId, mode, onClose } = props;
  const [revision, setRevision] = useState<string>();
  const [active, setActive] = useState<TaskFollowCondition>();
  const [choice, setChoice] = useState<TaskFollowCondition["kind"]>("completion");
  const [minutes, setMinutes] = useState(15);
  const [notice, setNotice] = useState<string>();
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    let current = true;
    void Promise.all([
      readMobilePushStatus(transport),
      mobileNotificationPort.getStatus().catch(() => "undetermined"),
    ]).then(([result, permission]) => {
      if (!current) return;
      if (
        result.status === "update-host" ||
        (result.status === "ready" && result.push.taskFollows === undefined)
      ) {
        setNotice(t("Update Octant on this computer to follow a task."));
        return;
      }
      if (result.status !== "ready") {
        setNotice(t("Reconnect to this computer and check your access."));
        return;
      }
      const { push } = result;
      const follows = push.taskFollows;
      if (follows) {
        const condition = follows.entries.find((entry) => entry.threadId === threadId)?.condition;
        setRevision(follows.updatedAt);
        setActive(condition);
        if (condition) setChoice(condition.kind);
        if (condition?.kind === "elapsed") setMinutes(condition.minutes);
      }
      if (!mobileNotificationPort.available)
        setNotice(t("This build can’t receive phone notifications."));
      else if (
        !follows ||
        push.status !== "available" ||
        push.platforms?.[mobileNotificationPort.platform] === false
      )
        setNotice(t("Turn on phone notifications for this computer in Settings first."));
      else if (permission !== "granted")
        setNotice(t("Allow notifications for Octant on this phone first."));
    });
    return () => {
      current = false;
    };
  }, [transport, threadId]);

  const unchanged =
    active?.kind === choice && (active.kind !== "elapsed" || active.minutes === minutes);
  async function save(condition: TaskFollowCondition | null) {
    if (!revision || pending) return;
    setPending(true);
    try {
      await saveMobileTaskFollow(transport, revision, threadId, condition);
      setVisible(false);
    } catch {
      setNotice(
        t("Couldn’t confirm this change. Reopen Follow a task to check the latest choice."),
      );
      setRevision(undefined);
      setPending(false);
    }
  }
  const showChoices = revision && !notice;
  return (
    <BottomSheet
      title={t("Follow a task")}
      visible={visible}
      dismissible={!pending}
      onClose={() => setVisible(false)}
      onGone={onClose}
      size="fitted"
      testID="mobile-task-follow"
    >
      <ScrollView contentContainerStyle={{ paddingTop: space.sm, paddingBottom: space.md }}>
        {showChoices ? (
          <ListSection
            title={t("Notify this phone when")}
            footer={
              mode === THREAD_ROUTE.checkout
                ? t`This phone will only alert for your choice on this thread. Normal alerts resume after the first match. Your notification settings still apply. PR checks and readiness update when the computer refreshes linked PRs.`
                : t`This phone will only alert for your choice on this thread. Normal alerts resume after the first match. Your notification settings still apply.`
            }
          >
            {choices.map(([kind, label]) =>
              kind === "merge-ready" && mode !== THREAD_ROUTE.checkout ? null : (
                <ListRow
                  key={kind}
                  label={
                    kind === "failure" && mode === THREAD_ROUTE.checkout
                      ? t("Work, tests or PR checks fail")
                      : label
                  }
                  testID={`mobile-follow-${kind}`}
                  disabled={pending}
                  onPress={() => setChoice(kind)}
                  accessory={choice === kind ? "check" : "none"}
                  last={kind === "elapsed"}
                />
              ),
            )}
            {choice === "elapsed" ? (
              <View style={{ paddingBottom: space.md, paddingHorizontal: space.md }}>
                <SegmentedControl
                  options={[5, 15, 30, 60].map((value) => ({
                    id: String(value),
                    label: t`${value} min`,
                  }))}
                  selected={String(minutes)}
                  onSelect={(id) => {
                    if (!pending) setMinutes(Number(id));
                  }}
                  testID="mobile-follow-duration"
                  optionTestID={(id) => `mobile-follow-${id}`}
                />
              </View>
            ) : null}
          </ListSection>
        ) : (
          <ListNote text={tShared(notice) ?? t("Checking phone notifications…")} last />
        )}
        <View
          style={{
            flexDirection: "row",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            gap: space.sm,
            paddingHorizontal: space.md,
          }}
        >
          {active && revision ? (
            <ToolButton
              label={t("Stop following")}
              onPress={() => void save(null)}
              disabled={pending}
              testID="mobile-follow-stop"
            />
          ) : null}
          {showChoices ? (
            <ToolButton
              primary
              label={active ? t("Save change") : t("Follow")}
              disabled={pending || unchanged}
              onPress={() =>
                void save(choice === "elapsed" ? { kind: choice, minutes } : { kind: choice })
              }
              testID="mobile-follow-save"
            />
          ) : null}
        </View>
      </ScrollView>
    </BottomSheet>
  );
}
