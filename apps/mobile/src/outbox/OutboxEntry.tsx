import { ScrollView } from "react-native";
import type { MobileInboxRow } from "@octant/client-runtime";
import { space, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { waitingStartTitle } from "../inbox/waitingNewThread";
import { threadEntryFocus } from "../notifications/threadEntryFocus";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import {
  conversationComposerAccess,
  listMobileThreadSurfaces,
} from "../surfaces/threadSurfacePresentation";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import type { WaitingMessage } from "./outbox";
import { useOutbox } from "./OutboxContext";
import { WaitingMessages } from "./WaitingMessages";
import { t, tShared } from "../language/translate";

function byThread(messages: ReadonlyArray<WaitingMessage>) {
  const groups = new Map<string, WaitingMessage[]>();
  for (const message of messages) {
    const { hostId, mode, threadId, pairing } = message;
    const id = JSON.stringify([hostId, mode, threadId, pairing.hostKeyFingerprint]);
    const group = groups.get(id);
    if (group) group.push(message);
    else groups.set(id, [message]);
  }
  return [...groups.values()];
}

/** The phone's queue spans all computers, regardless of the current list filter. */
export function OutboxEntry(props: {
  readonly place?: "inbox" | "activity";
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { messages, openAt, showAt, unsaved } = useOutbox();
  const { colors } = useTheme();
  if (!messages.length) return null;
  const place = props.place ?? "inbox";
  const blocked = messages.filter((message) => message.refused !== undefined).length;
  const detail = unsaved
    ? t("Changes not saved")
    : blocked
      ? t`${blocked} blocked`
      : messages.some((message) => message.attempted)
        ? t("Waiting for confirmation")
        : undefined;
  return (
    <>
      <ListRow
        label={t("Outbox")}
        icon="file-tray-outline"
        value={String(messages.length)}
        detail={tShared(detail)}
        detailTone={unsaved || blocked ? colors.danger : undefined}
        onPress={() => showAt(place)}
        testID="mobile-open-outbox"
      />
      <BottomSheet
        visible={openAt === place}
        onClose={() => showAt(undefined)}
        title={t("Outbox")}
        testID="mobile-outbox"
      >
        <OutboxMessages
          onEditStart={() => showAt(undefined)}
          onOpenThread={(row) => {
            showAt(undefined);
            // Editing stays beside the thread's existing draft.
            threadEntryFocus.note(row, "card");
            props.onOpenThread(row);
          }}
        />
      </BottomSheet>
    </>
  );
}

function OutboxMessages(props: {
  readonly onOpenThread: (row: MobileInboxRow) => void;
  readonly onEditStart: () => void;
}) {
  const { hosts, health } = useMobileSession();
  const { rows, hostLabel, lastStanding } = useMobileThreads();
  const { editStart, messages, progress, remove, tryAgain, unsaved } = useOutbox();
  const { colors } = useTheme();
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: space.lg }}>
      {unsaved ? (
        <ListNote
          icon="alert-circle-outline"
          text={MOBILE_COPY.outboxUnsaved}
          tone={colors.danger}
          last
        />
      ) : null}
      {byThread(messages).map((group) => {
        const first = group[0];
        if (!first) return null;
        const { hostId, mode, threadId } = first;
        const host = hosts.find((entry) => entry.hostId === hostId);
        const state = health.find((entry) => entry.hostId === hostId)?.kind;
        const sameComputer = host?.hostKeyFingerprint === first.pairing.hostKeyFingerprint;
        const row =
          sameComputer && state !== "unauthorized"
            ? rows.find(
                (entry) =>
                  entry.hostId === hostId && entry.mode === mode && entry.threadId === threadId,
              )
            : undefined;
        const session = lastStanding(hostId);
        const writable =
          !row?.toolsOff &&
          session &&
          conversationComposerAccess(listMobileThreadSurfaces({ mode, session })).editable;
        // A thread not made yet has no row to open or to ask about.
        const { start } = first;
        const canRetry =
          (row !== undefined || (start !== undefined && sameComputer)) &&
          state === "ready" &&
          writable;
        const issue = !sameComputer
          ? MOBILE_COPY.outboxOtherComputer
          : state === "unauthorized"
            ? t("This computer rejected the pairing.")
            : state === "incompatible"
              ? t("Update Octant on this computer to send messages.")
              : session && !writable
                ? start === undefined
                  ? t("This phone can only read this thread.")
                  : MOBILE_COPY.threadCreationWatchingOnly
                : host?.keyId !== first.pairing.keyId
                  ? MOBILE_COPY.outboxPairedAgain
                  : undefined;
        const title = row
          ? formatScreenshotSafeLabel(row.title)
          : start === undefined
            ? t("Thread unavailable")
            : formatScreenshotSafeLabel(waitingStartTitle(first));
        const computer = sameComputer
          ? formatScreenshotSafeLabel(hostLabel(hostId))
          : t("Previous computer");
        return (
          <ListSection key={first.id}>
            <ListRow
              label={title}
              accessibilityLabel={row ? t`Open ${title} on ${computer}` : undefined}
              detail={
                start?.ownFolder === true
                  ? computer
                  : `${computer} · ${MOBILE_COPY.outboxModes[mode]}`
              }
              last
              onPress={row ? () => props.onOpenThread(row) : undefined}
              testID={`mobile-outbox-open-${first.id}`}
            />
            {issue && issue !== first.refused ? (
              <ListNote text={issue} icon="alert-circle-outline" last />
            ) : null}
            <WaitingMessages
              preview
              messages={group}
              unsaved={false}
              progress={progress}
              onEdit={
                start === undefined || !sameComputer
                  ? undefined
                  : (message) => {
                      props.onEditStart();
                      editStart(message);
                    }
              }
              onDelete={(message) => remove(message.id)}
              onTryAgain={canRetry ? tryAgain : undefined}
            />
          </ListSection>
        );
      })}
    </ScrollView>
  );
}
