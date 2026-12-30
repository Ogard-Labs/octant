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
  // Show the reason the person came here first. Leave each thread's actual
  // delivery order, and the relative order of equally urgent groups, alone.
  return [...groups.values()].sort(
    (a, b) => Number(b[0]?.refused !== undefined) - Number(a[0]?.refused !== undefined),
  );
}

/**
 * The phone's queue spans all computers, regardless of the current list filter.
 * Inbox lists what waits on the person, so there it stands only while a message
 * may need them: a message that will go by itself is "To send" on its thread,
 * and Activity has the whole queue.
 */
export function OutboxEntry(props: {
  readonly place?: "inbox" | "activity";
  /** In the workbench's sidebar, where rows stand further in. */
  readonly inset?: boolean | undefined;
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { messages, openAt, showAt, unsaved } = useOutbox();
  const { colors } = useTheme();
  const { health } = useMobileSession();
  const place = props.place ?? "inbox";
  const needed =
    place === "activity" ||
    openAt === place ||
    unsaved ||
    messages.some(
      ({ attempted, hostId, refused, start }) =>
        refused !== undefined ||
        attempted ||
        // A first message has no thread yet to say that it waits.
        start !== undefined ||
        // A computer to pair again or update takes nothing until the person has.
        health.some(
          (entry) =>
            entry.hostId === hostId &&
            (entry.kind === "unauthorized" || entry.kind === "incompatible"),
        ),
    );
  if (messages.length === 0 || !needed) return null;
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
        inset={props.inset}
        last={props.inset === true}
        value={detail === undefined ? String(messages.length) : tShared(detail)}
        valueTone={unsaved || blocked ? colors.danger : undefined}
        onPress={() => showAt(place)}
        testID="mobile-open-outbox"
      />
      <BottomSheet
        visible={openAt === place}
        size={blocked > 0 ? "full" : "half"}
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
  const {
    editStart,
    messages,
    progress,
    discard,
    deleting,
    undoDiscard,
    tryAgain,
    repairFile,
    unsaved,
  } = useOutbox();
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
              detail={computer}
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
              deleting={deleting}
              onUndo={undoDiscard}
              onDelete={discard}
              onRepair={canRetry && host?.keyId === first.pairing.keyId ? repairFile : undefined}
              onTryAgain={canRetry ? tryAgain : undefined}
            />
          </ListSection>
        );
      })}
    </ScrollView>
  );
}
